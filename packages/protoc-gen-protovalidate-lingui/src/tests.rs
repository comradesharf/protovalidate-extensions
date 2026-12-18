use super::*;
use buffa_descriptor::ReflectMessageMut;
use buffa_descriptor::generated::descriptor::{
    DescriptorProto, Edition, FieldDescriptorProto, FieldOptions, FileDescriptorProto,
    MessageOptions,
    descriptor_proto::ExtensionRange,
    field_descriptor_proto::{Label, Type},
};

fn field(name: &str, number: i32, type_name: Option<&str>, repeated: bool) -> FieldDescriptorProto {
    FieldDescriptorProto {
        name: Some(name.into()),
        number: Some(number),
        label: Some(if repeated {
            Label::LABEL_REPEATED
        } else {
            Label::LABEL_OPTIONAL
        }),
        r#type: Some(if type_name.is_some() {
            Type::TYPE_MESSAGE
        } else {
            Type::TYPE_STRING
        }),
        type_name: type_name.map(str::to_owned),
        ..Default::default()
    }
}

// A minimal schema keeps protocol tests independent of Buf, network access,
// generated application code, and checked-in binary descriptor fixtures.
fn schema() -> Vec<FileDescriptorProto> {
    let options = FileDescriptorProto {
        name: Some("options.proto".into()),
        package: Some("google.protobuf".into()),
        message_type: ["FieldOptions", "MessageOptions"]
            .map(|name| DescriptorProto {
                name: Some(name.into()),
                extension_range: vec![ExtensionRange {
                    start: Some(1000),
                    end: Some(2000),
                    ..Default::default()
                }],
                ..Default::default()
            })
            .to_vec(),
        ..Default::default()
    };
    let validation = FileDescriptorProto {
        name: Some("validate.proto".into()),
        package: Some("buf.validate".into()),
        dependency: vec!["options.proto".into()],
        message_type: vec![
            DescriptorProto {
                name: Some("Rule".into()),
                field: vec![
                    field("id", 1, None, false),
                    field("message", 2, None, false),
                ],
                ..Default::default()
            },
            DescriptorProto {
                name: Some("Rules".into()),
                field: vec![
                    field("cel", 1, Some(".buf.validate.Rule"), true),
                    field("items", 2, Some(".buf.validate.Rules"), false),
                ],
                ..Default::default()
            },
        ],
        extension: [
            ("field", ".google.protobuf.FieldOptions"),
            ("message", ".google.protobuf.MessageOptions"),
        ]
        .into_iter()
        .map(|(name, extendee)| FieldDescriptorProto {
            extendee: Some(extendee.into()),
            ..field(name, 1159, Some(".buf.validate.Rules"), false)
        })
        .collect(),
        ..Default::default()
    };
    vec![options, validation]
}

fn set(message: &mut DynamicMessage, name: &str, value: Value) {
    let pool = Arc::clone(message.pool());
    let field = pool
        .message_by_name(message.message_descriptor().full_name())
        .unwrap()
        .field_by_name(name)
        .unwrap();
    message.try_set(field, value).unwrap();
}

fn options(
    pool: &Arc<DescriptorPool>,
    kind: &str,
    id: &str,
    text: &str,
    nested: bool,
) -> DynamicMessage {
    let mut rule = DynamicMessage::new_by_name(Arc::clone(pool), "buf.validate.Rule").unwrap();
    set(&mut rule, "id", Value::String(id.into()));
    set(&mut rule, "message", Value::String(text.into()));
    let mut rules = DynamicMessage::new_by_name(Arc::clone(pool), "buf.validate.Rules").unwrap();
    set(&mut rules, "cel", Value::List(vec![Value::Message(rule)]));
    if nested {
        let mut outer =
            DynamicMessage::new_by_name(Arc::clone(pool), "buf.validate.Rules").unwrap();
        set(&mut outer, "items", Value::Message(rules));
        rules = outer;
    }
    let extension = pool
        .extension_by_name(&format!("buf.validate.{kind}"))
        .unwrap();
    let mut options = DynamicMessage::new_by_name(
        Arc::clone(pool),
        if kind == "field" {
            "google.protobuf.FieldOptions"
        } else {
            "google.protobuf.MessageOptions"
        },
    )
    .unwrap();
    options
        .try_set(extension.field(), Value::Message(rules))
        .unwrap();
    options
}

fn request(id: &str, text: &str) -> CodeGeneratorRequest {
    let mut files = schema();
    let pool = Arc::new(
        DescriptorPool::new(FileDescriptorSet {
            file: files.clone(),
            ..Default::default()
        })
        .unwrap(),
    );
    let field_options: FieldOptions = options(&pool, "field", id, text, true)
        .to_message()
        .unwrap();
    let message_options: MessageOptions =
        options(&pool, "message", "message.rule", "Message error", false)
            .to_message()
            .unwrap();
    files.push(FileDescriptorProto {
        name: Some("example.proto".into()),
        package: Some("example".into()),
        syntax: Some("editions".into()),
        edition: Some(Edition::EDITION_2024),
        dependency: vec!["validate.proto".into()],
        message_type: vec![DescriptorProto {
            name: Some("Outer".into()),
            options: message_options.into(),
            nested_type: vec![DescriptorProto {
                name: Some("Inner".into()),
                field: vec![FieldDescriptorProto {
                    options: field_options.into(),
                    ..field("name", 1, None, false)
                }],
                ..Default::default()
            }],
            ..Default::default()
        }],
        ..Default::default()
    });
    CodeGeneratorRequest {
        file_to_generate: vec!["example.proto".into()],
        proto_file: files,
        ..Default::default()
    }
}

#[test]
fn protocol_round_trip_preserves_custom_options_and_editions() {
    let original = request("name.rule", "Enter a name.");
    let decoded = CodeGeneratorRequest::decode_from_slice(&original.encode_to_vec()).unwrap();
    let response = generate(decoded);
    assert!(response.error.is_none(), "{:?}", response.error);
    let decoded = CodeGeneratorResponse::decode_from_slice(&response.encode_to_vec()).unwrap();
    assert_eq!(decoded.file[0].name.as_deref(), Some("example_lingui.ts"));
    let output = decoded.file[0].content.as_deref().unwrap();
    assert!(output.contains("msg({ id: \"name.rule\", message: \"Enter a name.\" })"));
    assert!(output.contains("message.rule"));
    assert_eq!(decoded.supported_features, Some(3));
    assert_eq!(decoded.maximum_edition, Some(1001));
}

#[test]
fn rejects_conflicting_ids_but_deduplicates_identical_messages() {
    let conflicting = generate(request("message.rule", "Different text"));
    assert!(conflicting.error.unwrap().contains("conflicting messages"));
    assert_eq!(conflicting.file.len(), 0);
    let response = generate(request("message.rule", "Message error"));
    assert!(response.error.is_none());
    assert_eq!(
        response.file[0]
            .content
            .as_ref()
            .unwrap()
            .matches("msg({")
            .count(),
        1
    );
}

#[test]
fn excludes_imported_files_and_is_deterministic() {
    let mut input = request("name.rule", "Name error");
    input.proto_file.push(FileDescriptorProto {
        name: Some("empty.proto".into()),
        ..Default::default()
    });
    let first = generate(input.clone());
    input.proto_file.reverse();
    assert_eq!(first, generate(input.clone()));
    input.file_to_generate = vec!["empty.proto".into()];
    let empty = generate(input);
    assert!(empty.error.is_none());
    assert_eq!(empty.file.len(), 0);
}

#[test]
fn escapes_source_text_and_handles_special_dictionary_keys() {
    let response = generate(request("__proto__", "Say \"hello\"\n世界\u{2028}"));
    let text = response.file[0].content.as_ref().unwrap();
    assert!(text.contains("[\"__proto__\"]: msg("));
    assert!(text.contains("Say \\\"hello\\\"\\n世界\\u2028"));
    assert!(text.contains("Object.hasOwn(validationMessages, ruleId)"));
}

#[test]
fn skips_runtime_only_messages_and_rejects_missing_ids() {
    let response = generate(request("dynamic.rule", ""));
    assert!(
        !response.file[0]
            .content
            .as_ref()
            .unwrap()
            .contains("[\"dynamic.rule\"]: msg(")
    );
    let response = generate(request("", "Missing ID"));
    assert!(response.error.unwrap().contains("has no id"));
}

#[test]
fn validates_options_and_requested_files() {
    for parameter in [
        "unknown=x",
        "file=../escape.ts",
        "file=/absolute.ts",
        "file=x.js",
        "file=a.ts,file=b.ts",
    ] {
        let mut input = request("rule", "Text");
        input.parameter = Some(parameter.into());
        assert!(generate(input).error.is_some(), "{parameter}");
    }
    assert_eq!(
        output_filename("nested/example.proto").unwrap(),
        "nested/example_lingui.ts"
    );
    for source in ["../escape.proto", "/absolute.proto", "x.ts", "a/./b.proto"] {
        assert!(output_filename(source).is_err());
    }
    let mut input = request("rule", "Text");
    input.file_to_generate = vec!["missing.proto".into()];
    assert!(
        generate(input)
            .error
            .unwrap()
            .contains("missing descriptor")
    );
}

#[test]
fn generates_separate_modules_beside_each_schema() {
    let mut input = request("name.rule", "Name error");
    let mut other = input.proto_file.last().unwrap().clone();
    other.name = Some("nested/other.proto".into());
    other.package = Some("other".into());
    // Keep only the message-level rule, so the two outputs have distinct content.
    other.message_type[0].nested_type.clear();
    input.file_to_generate.push("nested/other.proto".into());
    input.proto_file.push(other);
    let result = generate(input.clone());
    assert!(result.error.is_none(), "{:?}", result.error);
    assert_eq!(result.file.len(), 2);
    assert_eq!(result.file[0].name.as_deref(), Some("example_lingui.ts"));
    assert_eq!(
        result.file[1].name.as_deref(),
        Some("nested/other_lingui.ts")
    );
    assert!(
        result.file[0]
            .content
            .as_ref()
            .unwrap()
            .contains("name.rule")
    );
    assert!(
        !result.file[1]
            .content
            .as_ref()
            .unwrap()
            .contains("name.rule")
    );
    // Conflicts must still be caught across file boundaries.
    let pool = Arc::new(
        DescriptorPool::new(FileDescriptorSet {
            file: schema(),
            ..Default::default()
        })
        .unwrap(),
    );
    input.proto_file.last_mut().unwrap().message_type[0].options =
        options(&pool, "message", "name.rule", "Different text", false)
            .to_message::<MessageOptions>()
            .unwrap()
            .into();
    let conflict = generate(input);
    assert!(conflict.error.unwrap().contains("conflicting messages"));
    assert_eq!(conflict.file.len(), 0);
}

#[test]
fn generates_exact_custom_override_types_and_recursive_references() {
    let mut input = request("name.rule", "Name error");
    let outer = &mut input.proto_file.last_mut().unwrap().message_type[0];
    outer
        .field
        .push(field("next_record", 1, Some(".example.Outer"), false));
    let response = generate(input);
    assert!(response.error.is_none(), "{:?}", response.error);
    let output = response.file[0].content.as_deref().unwrap();
    assert!(
        output.contains("export type OuterMessages = ValidationMessagesByType[\"example.Outer\"]")
    );
    assert!(output.contains(
        "export type Outer_InnerMessages = ValidationMessagesByType[\"example.Outer.Inner\"]"
    ));
    assert!(output.contains("\"$message\"?: {\n      \"message.rule\"?: MessageDescriptor;"));
    assert!(output.contains("\"name\"?: {\n      \"name.rule\"?: MessageDescriptor;"));
    assert!(output.contains(
        "\"nextRecord\"?: {\n      \"$fields\"?: ValidationMessagesByType[\"example.Outer\"];"
    ));
}

#[test]
fn generates_override_types_even_without_extractable_messages() {
    let mut input = request("dynamic.rule", "");
    input.proto_file.last_mut().unwrap().message_type[0].options = Default::default();
    let response = generate(input);
    assert!(response.error.is_none(), "{:?}", response.error);
    assert_eq!(response.file.len(), 1);
    let output = response.file[0].content.as_deref().unwrap();
    assert!(output.contains("\"dynamic.rule\"?: MessageDescriptor;"));
    assert!(!output.contains("msg({"));
    // An empty message override type must reject arbitrary keys rather than allow {}.
    assert!(output.contains("readonly [field: string]: never;"));
}

// Use the same minimal descriptor pool as the catalog tests, with an option
// number inside its synthetic extension range.
fn mapped_request(id: &str, paths: &[&str], duplicate: bool) -> CodeGeneratorRequest {
    let mut files = schema();
    files.push(FileDescriptorProto {
        name: Some("paths.proto".into()),
        package: Some("protovalidate.lingui.v1".into()),
        dependency: vec!["options.proto".into()],
        message_type: vec![
            DescriptorProto {
                name: Some("ViolationPath".into()),
                field: vec![
                    field("rule_id", 1, None, false),
                    field("paths", 2, None, true),
                ],
                ..Default::default()
            },
            DescriptorProto {
                name: Some("FieldOptions".into()),
                field: vec![field(
                    "violation_path",
                    1,
                    Some(".protovalidate.lingui.v1.ViolationPath"),
                    true,
                )],
                ..Default::default()
            },
        ],
        extension: vec![FieldDescriptorProto {
            extendee: Some(".google.protobuf.FieldOptions".into()),
            ..field(
                "field",
                1160,
                Some(".protovalidate.lingui.v1.FieldOptions"),
                false,
            )
        }],
        ..Default::default()
    });
    let pool = Arc::new(
        DescriptorPool::new(FileDescriptorSet {
            file: files.clone(),
            ..Default::default()
        })
        .unwrap(),
    );
    let mut mapping =
        DynamicMessage::new_by_name(pool.clone(), "protovalidate.lingui.v1.ViolationPath").unwrap();
    set(&mut mapping, "rule_id", Value::String(id.into()));
    set(
        &mut mapping,
        "paths",
        Value::List(paths.iter().map(|s| Value::String((*s).into())).collect()),
    );
    let mut routes =
        DynamicMessage::new_by_name(pool.clone(), "protovalidate.lingui.v1.FieldOptions").unwrap();
    set(
        &mut routes,
        "violation_path",
        Value::List(vec![Value::Message(mapping); if duplicate { 2 } else { 1 }]),
    );
    let mut opts = options(&pool, "field", "email", "Invalid email", false);
    opts.try_set(
        pool.extension_by_name("protovalidate.lingui.v1.field")
            .unwrap()
            .field(),
        Value::Message(routes),
    )
    .unwrap();
    let field_opts: FieldOptions = opts.to_message().unwrap();
    let message_opts: MessageOptions = options(&pool, "message", "other", "Other", false)
        .to_message()
        .unwrap();
    files.push(FileDescriptorProto {
        name: Some("request.proto".into()),
        package: Some("example".into()),
        dependency: vec!["validate.proto".into(), "paths.proto".into()],
        message_type: vec![
            DescriptorProto {
                name: Some("Request".into()),
                field: vec![FieldDescriptorProto {
                    options: field_opts.into(),
                    ..field("user", 1, Some(".example.User"), false)
                }],
                ..Default::default()
            },
            DescriptorProto {
                name: Some("User".into()),
                options: message_opts.into(),
                field: vec![
                    field("email", 1, None, false),
                    field("child", 2, Some(".example.User"), false),
                    field("children", 3, Some(".example.User"), true),
                    field("by_id", 4, Some(".example.User.ByIdEntry"), true),
                ],
                nested_type: vec![DescriptorProto {
                    name: Some("ByIdEntry".into()),
                    options: MessageOptions {
                        map_entry: Some(true),
                        ..Default::default()
                    }
                    .into(),
                    field: vec![
                        field("key", 1, None, false),
                        field("value", 2, Some(".example.User"), false),
                    ],
                    ..Default::default()
                }],
                ..Default::default()
            },
        ],
        ..Default::default()
    });
    CodeGeneratorRequest {
        file_to_generate: vec!["request.proto".into()],
        proto_file: files,
        ..Default::default()
    }
}

#[test]
fn mappings_validate_without_changing_generated_types_or_catalogs() {
    let single = generate(mapped_request("email", &["email"], false));
    let many = generate(mapped_request("email", &["child.email", "email"], false));
    assert_eq!(single.error, None);
    assert_eq!(many.error, None);
    assert_eq!(single.file[0].content, many.file[0].content);
}

#[test]
fn invalid_mappings_report_source_and_rule() {
    for (id, paths, duplicate, expected) in [
        ("other", vec!["email"], false, "unknown CEL rule"),
        ("email", vec![], false, "empty target"),
        ("email", vec![""], false, "empty segment"),
        ("email", vec!["child..email"], false, "empty segment"),
        ("email", vec!["child.typo"], false, "unknown field"),
        ("email", vec!["email.name"], false, "cannot traverse"),
        ("email", vec!["children.email"], false, "cannot traverse"),
        ("email", vec!["by_id.email"], false, "cannot traverse"),
        ("email", vec!["email", "email"], false, "duplicate path"),
        ("email", vec!["email"], true, "duplicate mapping"),
    ] {
        let response = generate(mapped_request(id, &paths, duplicate));
        assert!(response.file.is_empty());
        let error = response.error.unwrap();
        for part in [
            "request.proto",
            "example.Request",
            "field user",
            id,
            expected,
        ] {
            assert!(error.contains(part), "{error}");
        }
    }
}

#[test]
fn mapped_field_cannot_shadow_child_message_rule() {
    let mut req = mapped_request("email", &["email"], false);
    let pool = Arc::new(
        DescriptorPool::new(FileDescriptorSet {
            file: schema(),
            ..Default::default()
        })
        .unwrap(),
    );
    let opts: MessageOptions = options(&pool, "message", "email", "Invalid email", false)
        .to_message()
        .unwrap();
    req.proto_file.last_mut().unwrap().message_type[1].options = opts.into();
    assert!(generate(req).error.unwrap().contains("ambiguous rule"));
}
