//! Derive override keys from linked validation options, including predefined CEL IDs.
use super::*;
use buffa_descriptor::{FieldKind, SingularKind};
use std::cmp::Ordering;

pub(super) fn option<O: Message + MessageName>(
    pool: &Arc<DescriptorPool>,
    options: &O,
    name: &str,
) -> Result<Option<Value>> {
    let Some(extension) = pool.extension_by_name(name) else {
        return Ok(None);
    };
    let index = pool
        .message_index(O::FULL_NAME)
        .context("missing options descriptor")?;
    let decoded = DynamicMessage::decode(Arc::clone(pool), index, &options.encode_to_vec())?;
    Ok(decoded.field_by_number(extension.field().number()).cloned())
}

pub(super) fn get<'a>(message: &'a DynamicMessage, name: &str) -> Option<&'a Value> {
    let field = message.message_descriptor().field_by_name(name)?;
    message.field_by_number(field.number())
}

fn compare(left: &Value, right: &Value) -> Option<Ordering> {
    match (left, right) {
        (Value::I32(a), Value::I32(b)) => a.partial_cmp(b),
        (Value::I64(a), Value::I64(b)) => a.partial_cmp(b),
        (Value::U32(a), Value::U32(b)) => a.partial_cmp(b),
        (Value::U64(a), Value::U64(b)) => a.partial_cmp(b),
        (Value::F32(a), Value::F32(b)) => a.partial_cmp(b),
        (Value::F64(a), Value::F64(b)) => a.partial_cmp(b),
        (Value::Message(a), Value::Message(b)) => {
            let seconds = |m: &DynamicMessage| match get(m, "seconds") {
                Some(Value::I64(v)) => *v,
                _ => 0,
            };
            let nanos = |m: &DynamicMessage| match get(m, "nanos") {
                Some(Value::I32(v)) => *v,
                _ => 0,
            };
            (seconds(a), nanos(a)).partial_cmp(&(seconds(b), nanos(b)))
        }
        _ => None,
    }
}

fn cel_ids(value: &Value, ids: &mut BTreeSet<String>) {
    match value {
        Value::Message(message)
            if message.message_descriptor().full_name() == "buf.validate.Rule" =>
        {
            let id = string_field(message, "id");
            if !id.is_empty() {
                ids.insert(id);
            }
        }
        Value::Message(message) => {
            if let Some(value) = get(message, "cel") {
                cel_ids(value, ids);
            }
        }
        Value::List(values) => {
            for value in values {
                cel_ids(value, ids);
            }
        }
        _ => {}
    }
}

fn rule_ids(pool: &Arc<DescriptorPool>, value: &Value, ids: &mut BTreeSet<String>) -> Result<()> {
    let Value::Message(message) = value else {
        if let Value::List(values) = value {
            for value in values {
                rule_ids(pool, value, ids)?;
            }
        }
        return Ok(());
    };
    let name = message.message_descriptor().full_name();
    if name == "buf.validate.Rule" {
        cel_ids(value, ids);
        return Ok(());
    }
    // IGNORE_ALWAYS disables all field validation.
    if name == "buf.validate.FieldRules"
        && matches!(get(message, "ignore"), Some(Value::EnumNumber(3)))
    {
        return Ok(());
    }
    let lower = ["gt", "gte"]
        .into_iter()
        .find_map(|key| get(message, key).map(|value| (key, value)));
    let upper = ["lt", "lte"]
        .into_iter()
        .find_map(|key| get(message, key).map(|value| (key, value)));
    for field in message.message_descriptor().fields() {
        let Some(value) = message.field_by_number(field.number()) else {
            continue;
        };
        if field.name() != "const" && matches!(value, Value::Bool(false)) {
            continue;
        }
        if field.name() == "required" && matches!(value, Value::Bool(true)) {
            ids.insert("required".into());
        }
        if name == "buf.validate.MessageRules"
            && field.name() == "oneof"
            && matches!(value, Value::List(values) if !values.is_empty())
        {
            ids.insert("message.oneof".into());
        }
        let mut predefined = BTreeSet::new();
        if let Some(options) = field.options()
            && let Some(value) = option(pool, options, "buf.validate.predefined")?
        {
            cel_ids(&value, &mut predefined);
        }
        if matches!(field.name(), "gt" | "gte" | "lt" | "lte") && !predefined.is_empty() {
            let prefix = predefined.first().unwrap().split('.').next().unwrap();
            let suffix = match (lower, upper) {
                (Some((lo, a)), Some((hi, b))) => {
                    if matches!(field.name(), "lt" | "lte") {
                        continue;
                    }
                    let reversed = compare(b, a) == Some(Ordering::Less);
                    format!("{lo}_{hi}{}", if reversed { "_exclusive" } else { "" })
                }
                (Some((lo, _)), None) => lo.to_owned(),
                (None, Some((hi, _))) => hi.to_owned(),
                _ => continue,
            };
            ids.insert(format!("{prefix}.{suffix}"));
        } else {
            ids.extend(predefined);
        }
        // These rules are evaluated natively, without predefined CEL metadata.
        if name == "buf.validate.EnumRules"
            && field.name() == "defined_only"
            && matches!(value, Value::Bool(true))
        {
            ids.insert("enum.defined_only".into());
        }
        if name == "buf.validate.AnyRules" && matches!(field.name(), "in" | "not_in") {
            ids.insert(format!("any.{}", field.name()));
        }
        rule_ids(pool, value, ids)?;
    }
    Ok(())
}

fn options_ids<O: Message + MessageName>(
    pool: &Arc<DescriptorPool>,
    options: Option<&O>,
    extension: &str,
) -> Result<BTreeSet<String>> {
    let mut ids = BTreeSet::new();
    if let Some(options) = options
        && let Some(value) = option(pool, options, extension)?
    {
        rule_ids(pool, &value, &mut ids)?;
    }
    Ok(ids)
}

fn rules(output: &mut String, ids: &BTreeSet<String>, indent: &str) -> Result<()> {
    for id in ids {
        writeln!(output, "{indent}{}?: MessageDescriptor;", js_string(id)?)?;
    }
    Ok(())
}

pub(super) fn generate(pool: &Arc<DescriptorPool>, roots: &[String]) -> Result<String> {
    let mut output = String::from(
        "\n/** Overrides use JavaScript field names; $message targets message-level rules. */\nexport type ValidationMessagesByType = {\n",
    );
    let mut pending: BTreeSet<String> = roots.iter().cloned().collect();
    let mut visited = BTreeSet::new();
    while let Some(name) = pending.pop_first() {
        if !visited.insert(name.clone()) {
            continue;
        }
        let message = pool
            .message_by_name(&name)
            .context("missing message descriptor")?;
        writeln!(output, "  {}: {{", js_string(&name)?)?;
        let body_start = output.len();
        let ids = options_ids(pool, message.options(), "buf.validate.message")?;
        if !ids.is_empty() {
            output.push_str("    \"$message\"?: {\n");
            rules(&mut output, &ids, "      ")?;
            output.push_str("    };\n");
        }
        for field in message.fields() {
            let mut ids = options_ids(pool, field.options(), "buf.validate.field")?;
            if field.presence() == buffa::editions::FieldPresence::LegacyRequired {
                ids.insert("legacy_required".into());
            }
            let child = match field.kind() {
                FieldKind::Singular(SingularKind::Message(index))
                | FieldKind::List(SingularKind::Message(index))
                | FieldKind::Map {
                    value: SingularKind::Message(index),
                    ..
                } => Some(pool.message(index).full_name()),
                _ => None,
            };
            // Well-known types have native scalar-like rules, not nested application overrides.
            let child = child.filter(|name| !name.starts_with("google.protobuf."));
            if ids.is_empty() && child.is_none() {
                continue;
            }
            let mut field_name = local_name(field.name());
            escape_name(&mut field_name);
            writeln!(output, "    {}?: {{", js_string(&field_name)?)?;
            rules(&mut output, &ids, "      ")?;
            if let Some(child) = child {
                pending.insert(child.to_owned());
                writeln!(
                    output,
                    "      \"$fields\"?: ValidationMessagesByType[{}];",
                    js_string(child)?
                )?;
            }
            output.push_str("    };\n");
        }
        // A required oneof reports its group name rather than a member field.
        for oneof in message.oneofs() {
            let ids = options_ids(pool, oneof.options(), "buf.validate.oneof")?;
            if !ids.is_empty() {
                let mut name = local_name(oneof.name());
                escape_name(&mut name);
                writeln!(output, "    {}?: {{", js_string(&name)?)?;
                rules(&mut output, &ids, "      ")?;
                output.push_str("    };\n");
            }
        }
        if output.len() == body_start {
            output.push_str("    readonly [field: string]: never;\n");
        }
        output.push_str("  };\n");
    }
    output.push_str("};\n");
    let mut aliases = BTreeSet::new();
    let mut roots = roots.to_vec();
    roots.sort();
    for name in roots {
        let file = pool
            .file_containing_symbol(&name)
            .context("missing message file")?;
        let prefix = format!("{}.", file.package.as_deref().unwrap_or_default());
        let local = name
            .strip_prefix(&prefix)
            .unwrap_or(&name)
            .replace('.', "_");
        let alias = format!("{local}Messages");
        ensure!(
            aliases.insert(alias.clone()),
            "duplicate generated type name {alias}"
        );
        writeln!(
            output,
            "\nexport type {alias} = ValidationMessagesByType[{}];",
            js_string(&name)?
        )?;
    }
    Ok(output)
}

// Protobuf-ES derives local names from the proto name, independently of json_name.
fn local_name(name: &str) -> String {
    let mut upper = false;
    let mut result = String::new();
    for ch in name.chars() {
        if ch == '_' {
            upper = true;
        } else {
            result.push(if upper { ch.to_ascii_uppercase() } else { ch });
            upper = false;
        }
    }
    result
}

fn escape_name(name: &mut String) {
    if matches!(
        name.as_str(),
        "constructor" | "toString" | "toJSON" | "valueOf"
    ) {
        name.push('$');
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_range_bounds_without_losing_64_bit_precision() {
        assert_eq!(
            compare(
                &Value::I64(9_007_199_254_740_992),
                &Value::I64(9_007_199_254_740_993)
            ),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare(&Value::U64(u64::MAX), &Value::U64(u64::MAX - 1)),
            Some(Ordering::Greater)
        );
        assert_eq!(
            compare(&Value::F32(-90.0), &Value::F32(90.0)),
            Some(Ordering::Less)
        );
    }

    #[test]
    fn follows_protobuf_es_local_names() {
        assert_eq!(local_name("display_name"), "displayName");
        assert_eq!(local_name("a_1_b"), "a1B");
        let mut name = local_name("to_string");
        escape_name(&mut name);
        assert_eq!(name, "toString$");
    }
}
