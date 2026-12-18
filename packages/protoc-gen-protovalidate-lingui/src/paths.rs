//! Validate the same declaration scopes that survive canonical violation encoding.
use super::*;
use buffa_descriptor::{FieldKind, MessageDescriptor, SingularKind};
use override_types::{get, option};

fn read<O: Message + MessageName>(
    pool: &Arc<DescriptorPool>,
    options: Option<&O>,
    name: &str,
) -> Result<Option<DynamicMessage>> {
    if let Some(opts) = options
        && let Some(Value::Message(value)) = option(pool, opts, name)?
    {
        return Ok(Some(value));
    }
    Ok(None)
}

fn child<'a>(parent: Option<&'a DynamicMessage>, name: &str) -> Option<&'a DynamicMessage> {
    match get(parent?, name)? {
        Value::Message(m) => Some(m),
        _ => None,
    }
}

fn list<'a>(parent: Option<&'a DynamicMessage>, name: &str) -> &'a [Value] {
    match parent.and_then(|m| get(m, name)) {
        Some(Value::List(items)) => items,
        _ => &[],
    }
}

fn count(rules: Option<&DynamicMessage>, id: &str) -> usize {
    list(rules, "cel")
        .iter()
        .filter(|v| matches!(v, Value::Message(rule) if string_field(rule, "id") == id))
        .count()
}

fn message_rules(
    pool: &Arc<DescriptorPool>,
    message: &MessageDescriptor,
) -> Result<Option<DynamicMessage>> {
    read(pool, message.options(), "buf.validate.message")
}

fn message_paths(
    pool: &Arc<DescriptorPool>,
    message: &MessageDescriptor,
) -> Result<Option<DynamicMessage>> {
    read(pool, message.options(), "protovalidate.lingui.v1.message")
}

pub(super) fn validate(pool: &Arc<DescriptorPool>, message: &MessageDescriptor) -> Result<()> {
    if pool
        .extension_by_name("protovalidate.lingui.v1.message")
        .is_none()
        && pool
            .extension_by_name("protovalidate.lingui.v1.field")
            .is_none()
    {
        return Ok(());
    }
    if let Some(paths) = message_paths(pool, message)? {
        let rules = message_rules(pool, message)?;
        check(pool, &paths, Some(message), rules.as_ref(), None)?;
    }
    for field in message.fields() {
        let Some(opts) = field.options() else {
            continue;
        };
        let paths = read(pool, Some(opts), "protovalidate.lingui.v1.field")?;
        let (target, collection) = match field.kind() {
            FieldKind::Singular(SingularKind::Message(i)) => (Some(pool.message(i)), None),
            FieldKind::List(SingularKind::Message(i)) => {
                (Some(pool.message(i)), Some(("repeated", "items")))
            }
            FieldKind::Map {
                value: SingularKind::Message(i),
                ..
            } => (Some(pool.message(i)), Some(("map", "values"))),
            _ => (None, None),
        };
        if paths.is_none() && target.is_none() {
            continue;
        }
        let rules = read(pool, Some(opts), "buf.validate.field")?;
        let source = match collection {
            Some((kind, member)) => child(child(rules.as_ref(), kind), member),
            None => rules.as_ref(),
        };
        if let Some(paths) = paths {
            let nested = target
                .map(|m| message_rules(pool, m))
                .transpose()?
                .flatten();
            check(pool, &paths, target, source, nested.as_ref())
                .with_context(|| format!("field {}", field.name()))?;
        }
        // A mapped child message may also be used under an unmapped field
        // with an identically named CEL rule.
        if let Some(target) = target
            && source.is_some()
            && let Some(paths) = message_paths(pool, target)?
        {
            for item in list(Some(&paths), "violation_path") {
                if let Value::Message(mapping) = item {
                    let id = string_field(mapping, "rule_id");
                    ensure!(
                        count(source, &id) == 0,
                        "field {}: ambiguous rule {id:?} also mapped on {}",
                        field.name(),
                        target.full_name()
                    );
                }
            }
        }
    }
    Ok(())
}

fn check(
    pool: &DescriptorPool,
    paths: &DynamicMessage,
    target: Option<&MessageDescriptor>,
    rules: Option<&DynamicMessage>,
    nested: Option<&DynamicMessage>,
) -> Result<()> {
    let mut seen = BTreeSet::new();
    for item in list(Some(paths), "violation_path") {
        let Value::Message(mapping) = item else {
            continue;
        };
        let id = string_field(mapping, "rule_id");
        let names = list(Some(mapping), "paths");
        ensure!(!id.trim().is_empty(), "empty violation_path rule_id");
        ensure!(seen.insert(id.clone()), "duplicate mapping for rule {id:?}");
        let matches = count(rules, &id);
        ensure!(
            matches > 0,
            "unknown CEL rule {id:?} in this declaration scope (collections require items or values rules)"
        );
        ensure!(
            matches == 1 && count(nested, &id) == 0,
            "ambiguous rule {id:?}"
        );
        ensure!(!names.is_empty(), "rule {id:?}: empty target paths");
        let mut unique = BTreeSet::new();
        for name in names {
            let Value::String(name) = name else { continue };
            ensure!(unique.insert(name), "rule {id:?}: duplicate path {name:?}");
            let mut parent = target;
            for part in name.split('.') {
                ensure!(
                    !part.trim().is_empty(),
                    "rule {id:?}: empty segment in path {name:?}"
                );
                let message = parent.with_context(|| {
                    format!("rule {id:?}: cannot traverse scalar, repeated or map field in path {name:?}")
                })?;
                let field = message.field_by_name(part).with_context(|| {
                    format!(
                        "rule {id:?}: unknown field {part:?} in path {name:?} on {}",
                        message.full_name()
                    )
                })?;
                parent = match field.kind() {
                    FieldKind::Singular(SingularKind::Message(i)) => Some(pool.message(i)),
                    _ => None,
                };
            }
        }
    }
    Ok(())
}
