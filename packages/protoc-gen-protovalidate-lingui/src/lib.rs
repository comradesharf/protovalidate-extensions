//! Protoc/Buf plugin generating extractable Lingui descriptors for custom CEL rules.

mod override_types;
mod paths;
#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write;

use anyhow::{Context, Result, ensure};
use std::sync::Arc;

use buffa::{Message, MessageName};
use buffa_descriptor::generated::compiler::code_generator_response::File as GeneratedFile;
pub use buffa_descriptor::generated::compiler::{CodeGeneratorRequest, CodeGeneratorResponse};
use buffa_descriptor::generated::descriptor::FileDescriptorSet;
use buffa_descriptor::{DescriptorPool, DynamicMessage, ReflectMessage, Value};

/// Generate a Lingui module beside each schema, or return a generation error.
#[must_use]
pub fn generate(request: CodeGeneratorRequest) -> CodeGeneratorResponse {
    let mut response = CodeGeneratorResponse {
        // FEATURE_PROTO3_OPTIONAL | FEATURE_SUPPORTS_EDITIONS.
        supported_features: Some(3),
        minimum_edition: Some(1000), // EDITION_2023
        maximum_edition: Some(1001), // EDITION_2024
        ..Default::default()
    };
    match generate_files(request) {
        Ok(files) => response.file = files,
        Err(error) => response.error = Some(format!("{error:#}")),
    }
    response
}

fn generate_files(request: CodeGeneratorRequest) -> Result<Vec<GeneratedFile>> {
    ensure!(
        request.parameter.as_deref().unwrap_or_default().is_empty(),
        "plugin options are not supported; output paths follow the source schema paths"
    );
    let pool = Arc::new(
        DescriptorPool::new(FileDescriptorSet {
            file: request.proto_file,
            ..Default::default()
        })
        .context("linking protobuf descriptors")?,
    );
    let selected: BTreeSet<_> = request.file_to_generate.into_iter().collect();
    for name in &selected {
        ensure!(
            pool.file_by_name(name).is_some(),
            "missing descriptor for {name}"
        );
    }
    let mut catalogs: BTreeMap<String, BTreeMap<String, String>> = BTreeMap::new();
    let mut roots: BTreeMap<String, Vec<String>> = BTreeMap::new();
    // The pool includes nested messages. Imports supply extension definitions
    // but contribute messages only when explicitly selected by Buf.
    for message in pool.messages() {
        let file = pool
            .file_containing_symbol(message.full_name())
            .context("message has no defining file")?;
        if !selected.contains(file.name.as_deref().unwrap_or_default()) {
            continue;
        }
        paths::validate(&pool, message).with_context(|| {
            format!(
                "{}: {}",
                file.name.as_deref().unwrap_or_default(),
                message.full_name()
            )
        })?;
        let filename = output_filename(file.name.as_deref().unwrap_or_default())?;
        roots
            .entry(filename.clone())
            .or_default()
            .push(message.full_name().to_owned());
        let messages = catalogs.entry(filename).or_default();
        if let Some(options) = message.options() {
            collect_options(&pool, options, "buf.validate.message", messages)
                .with_context(|| message.full_name().to_owned())?;
        }
        for field in message.fields() {
            if let Some(options) = field.options() {
                collect_options(&pool, options, "buf.validate.field", messages)
                    .with_context(|| format!("{}.{}", message.full_name(), field.name()))?;
            }
        }
    }
    let mut all_messages = BTreeMap::new();
    let mut files = Vec::new();
    for (filename, messages) in catalogs {
        for (id, text) in &messages {
            if let Some(previous) = all_messages.insert(id.clone(), text.clone()) {
                ensure!(
                    previous == *text,
                    "conflicting messages for rule id {id:?}: {previous:?} and {text:?}"
                );
            }
        }
        let content = format!(
            "{}{}",
            render(&messages)?,
            override_types::generate(&pool, &roots[&filename])?
        );
        files.push(GeneratedFile {
            name: Some(filename),
            content: Some(content),
            ..Default::default()
        });
    }
    Ok(files)
}

fn output_filename(source: &str) -> Result<String> {
    let stem = source
        .strip_suffix(".proto")
        .context("source filename must end in .proto")?;
    ensure!(
        !stem.contains(['\\', ':', '\0'])
            && stem
                .split('/')
                .all(|part| !part.is_empty() && part != "." && part != ".."),
        "source filename must be a relative path without empty, '.' or '..' components"
    );
    Ok(format!("{stem}_lingui.ts"))
}

fn collect_options<O: Message + MessageName>(
    pool: &Arc<DescriptorPool>,
    options: &O,
    extension_name: &str,
    messages: &mut BTreeMap<String, String>,
) -> Result<()> {
    let Some(extension) = pool.extension_by_name(extension_name) else {
        return Ok(());
    };
    let index = pool
        .message_index(O::FULL_NAME)
        .context("missing options descriptor")?;
    let options = DynamicMessage::decode(Arc::clone(pool), index, &options.encode_to_vec())
        .context("decoding validation options")?;
    if let Some(value) = options.field_by_number(extension.field().number()) {
        collect_value(value, messages)?;
    }
    Ok(())
}

fn collect_value(value: &Value, messages: &mut BTreeMap<String, String>) -> Result<()> {
    match value {
        Value::Message(message) => {
            if message.message_descriptor().full_name() == "buf.validate.Rule" {
                let id = string_field(message, "id");
                let text = string_field(message, "message");
                // CEL rules may return a dynamic string instead of using message.
                // Such runtime-only text cannot be extracted into a static catalog.
                if text.is_empty() {
                    return Ok(());
                }
                ensure!(
                    !id.trim().is_empty(),
                    "custom CEL rule with message {text:?} has no id"
                );
                if let Some(previous) = messages.get(&id) {
                    ensure!(
                        previous == &text,
                        "conflicting messages for rule id {id:?}: {previous:?} and {text:?}"
                    );
                } else {
                    messages.insert(id, text);
                }
            } else {
                for field in message.message_descriptor().fields() {
                    if let Some(value) = message.field_by_number(field.number()) {
                        collect_value(value, messages)?;
                    }
                }
            }
        }
        Value::List(values) => {
            for value in values {
                collect_value(value, messages)?;
            }
        }
        Value::Map(values) => {
            for (_, value) in values.iter() {
                collect_value(value, messages)?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn string_field(message: &DynamicMessage, name: &str) -> String {
    let Some(field) = message.message_descriptor().field_by_name(name) else {
        return String::new();
    };
    match message.field_by_number(field.number()) {
        Some(Value::String(value)) => value.clone(),
        _ => String::new(),
    }
}

fn render(messages: &BTreeMap<String, String>) -> Result<String> {
    let mut output = String::from(
        "// @generated by protoc-gen-protovalidate-lingui. DO NOT EDIT.\n\n\
         import type { MessageDescriptor } from \"@lingui/core\";\n\
         import { msg } from \"@lingui/core/macro\";\n\n\
         export const validationMessages: Readonly<Record<string, MessageDescriptor | undefined>> = {\n",
    );
    for (id, message) in messages {
        let id = js_string(id)?;
        let message = js_string(message)?;
        // Computed properties also make IDs such as __proto__ safe dictionary keys.
        writeln!(output, "  [{id}]: msg({{ id: {id}, message: {message} }}),")?;
    }
    output.push_str("};\n\n\
        export function getValidationMessage(ruleId: string): MessageDescriptor | undefined {\n\
        \x20 return Object.hasOwn(validationMessages, ruleId) ? validationMessages[ruleId] : undefined;\n\
        }\n");
    Ok(output)
}

fn js_string(value: &str) -> Result<String> {
    // JSON escaping is valid in TS string literals. Escape Unicode line separators
    // too, so source generation works across JS parsers and tooling versions.
    Ok(serde_json::to_string(value)?
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029"))
}
