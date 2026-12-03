import { describe, expect, expectTypeOf, test } from "bun:test";
import { setupI18n } from "@lingui/core";
import {
  create,
  clone,
  setExtension,
  toBinary,
  type Message,
  type MessageInitShape,
  type MessageValidType,
} from "@bufbuild/protobuf";
import { fileDesc, messageDesc } from "@bufbuild/protobuf/codegenv2";
import {
  FieldOptionsSchema,
  DescriptorProtoSchema,
  FileDescriptorProtoSchema,
  MessageOptionsSchema,
} from "@bufbuild/protobuf/wkt";
import {
  field,
  FieldRulesSchema,
  file_buf_validate_validate,
  message as messageRules,
  MessageRulesSchema,
} from "@bufbuild/protovalidate/gen/buf/validate/validate_pb.js";
import {
  createStandardSchema,
  createStandardSchemaInit,
  type StandardSchemaV1,
} from "../src/index.js";
import { adapterMessages } from "../src/messages.js";

// Build a real descriptor with validation annotations, without requiring protoc.
function stringOptions() {
  const options = create(FieldOptionsSchema);
  setExtension(
    options,
    field,
    create(FieldRulesSchema, {
      type: { case: "string", value: { minLen: 3n } },
    }),
  );
  return options;
}

type User = Message<"test.User"> & {
  displayName: string;
  tags: string[];
  contact:
    | { case: "emailAddress"; value: string }
    | { case: undefined; value?: undefined };
};

const descriptor = create(FileDescriptorProtoSchema, {
  name: "test/user.proto",
  package: "test",
  syntax: "proto3",
  dependency: ["buf/validate/validate.proto"],
  messageType: [
    {
      name: "User",
      oneofDecl: [{ name: "contact" }],
      field: [
        { name: "display_name", number: 1, type: 9, options: stringOptions() },
        {
          name: "tags",
          number: 2,
          type: 9,
          label: 3,
          options: (() => {
            const options = create(FieldOptionsSchema);
            setExtension(
              options,
              field,
              create(FieldRulesSchema, {
                type: {
                  case: "repeated",
                  value: {
                    items: {
                      type: { case: "string", value: { minLen: 3n } },
                    },
                  },
                },
              }),
            );
            return options;
          })(),
        },
        {
          name: "email_address",
          number: 3,
          type: 9,
          oneofIndex: 0,
          options: stringOptions(),
        },
      ],
    },
  ],
});
const UserSchema = messageDesc<User>(
  fileDesc(
    Buffer.from(toBinary(FileDescriptorProtoSchema, descriptor)).toString(
      "base64",
    ),
    [file_buf_validate_validate],
  ),
  0,
);

function schemaWithMessageRule(expression: string) {
  const proto = clone(FileDescriptorProtoSchema, descriptor);
  const options = create(MessageOptionsSchema);
  setExtension(
    options,
    messageRules,
    create(MessageRulesSchema, {
      cel: [{ id: "user.invalid", message: "User is invalid", expression }],
    }),
  );
  proto.messageType[0]!.options = options;
  return messageDesc<User>(
    fileDesc(
      Buffer.from(toBinary(FileDescriptorProtoSchema, proto)).toString(
        "base64",
      ),
      [file_buf_validate_validate],
    ),
    0,
  );
}

describe.each([
  ["createStandardSchema", createStandardSchema],
  ["createStandardSchemaInit", createStandardSchemaInit],
] as const)("%s", (_name, createSchema) => {
  test("provides version, vendor, and a validated message", async () => {
    const schema = createSchema(UserSchema);
    expect(schema["~standard"].version).toBe(1);
    expect(schema["~standard"].vendor).toBe("protovalidate-es");
    const value = create(UserSchema, { displayName: "Alice" });
    expect(await schema["~standard"].validate(value)).toEqual({ value });
  });

  test("supplies Protobuf defaults during construction", async () => {
    const schema = createSchema(UserSchema);
    const result = await schema["~standard"].validate({ displayName: "Alice" });
    expect(result).toEqual({
      value: create(UserSchema, { displayName: "Alice" }),
    });
  });

  test("uses JavaScript field names, list indices, and oneof value paths", async () => {
    const result = await createSchema(UserSchema)["~standard"].validate({
      displayName: "A",
      tags: ["valid", "x"],
      contact: { case: "emailAddress", value: "x" },
    });
    expect(result.issues?.map((issue) => issue.path)).toEqual([
      ["displayName"],
      ["tags", 1],
      ["contact", "value"],
    ]);
    expect(result.issues?.map((issue) => issue.message)).toEqual([
      "string.min_len",
      "string.min_len",
      "string.min_len",
    ]);
  });

  test("passes validator options through", async () => {
    const result = await createSchema(UserSchema, {
      failFast: true,
    })["~standard"].validate({
      displayName: "A",
      tags: ["x"],
    });
    expect(result.issues).toHaveLength(1);
  });

  test("overrides field, list item, and oneof member messages without changing paths", async () => {
    const descriptor = { id: "validation.name" };
    const schema = createSchema(UserSchema, {
      messages: {
        displayName: { "string.min_len": descriptor },
        tags: { "string.min_len": { id: "validation.tag" } },
        emailAddress: { "string.min_len": { id: "validation.email" } },
      },
    });
    const result = await schema["~standard"].validate({
      displayName: "A",
      tags: ["x"],
      contact: { case: "emailAddress", value: "x" },
    });
    expect(result.issues).toEqual([
      { message: descriptor.id, path: ["displayName"] },
      { message: "validation.tag", path: ["tags", 0] },
      { message: "validation.email", path: ["contact", "value"] },
    ]);
    const i18n = setupI18n({
      locale: "en",
      messages: {
        en: { [descriptor.id]: "Enter a longer name." },
        ms: { [descriptor.id]: "Masukkan nama yang lebih panjang." },
      },
    });
    const issue = result.issues![0]!;
    expect(i18n._(issue.message)).toBe("Enter a longer name.");
    i18n.activate("ms");
    expect(i18n._(issue.message)).toBe("Masukkan nama yang lebih panjang.");
  });

  test("overrides message-level rules and preserves unmapped IDs", async () => {
    const result = await createSchema(schemaWithMessageRule("false"), {
      messages: { $message: { "user.invalid": { id: "validation.user" } } },
    })["~standard"].validate({ displayName: "A" });
    expect(result.issues).toContainEqual({ message: "validation.user" });
    expect(result.issues).toContainEqual({
      message: "string.min_len",
      path: ["displayName"],
    });
  });

  test("ignores inherited overrides and descriptors without an ID", async () => {
    const messages = Object.create({
      displayName: { "string.min_len": { id: "inherited" } },
    });
    const inherited = await createSchema(UserSchema, { messages })[
      "~standard"
    ].validate({ displayName: "A" });
    expect(inherited.issues).toEqual([
      { message: "string.min_len", path: ["displayName"] },
    ]);
    const missing = await createSchema(UserSchema, {
      messages: { displayName: { "string.min_len": { message: "No ID" } } },
    })["~standard"].validate({ displayName: "A" });
    expect(missing.issues).toEqual(inherited.issues);
  });

  test("looks up nested overrides within their parent scope", async () => {
    const proto = clone(FileDescriptorProtoSchema, descriptor);
    proto.messageType.push(
      create(DescriptorProtoSchema, {
        name: "Envelope",
        field: [
          { name: "child", number: 1, type: 11, typeName: ".test.User" },
          {
            name: "children",
            number: 2,
            type: 11,
            typeName: ".test.User",
            label: 3,
          },
          {
            name: "labels",
            number: 3,
            type: 11,
            typeName: ".test.Envelope.LabelsEntry",
            label: 3,
          },
        ],
        nestedType: [
          {
            name: "LabelsEntry",
            options: { mapEntry: true },
            field: [
              { name: "key", number: 1, type: 9 },
              { name: "value", number: 2, type: 11, typeName: ".test.User" },
            ],
          },
        ],
      }),
    );
    const nested = messageDesc(
      fileDesc(
        Buffer.from(toBinary(FileDescriptorProtoSchema, proto)).toString(
          "base64",
        ),
        [file_buf_validate_validate],
      ),
      1,
    );
    const input = {
      child: { displayName: "A" },
      children: [{ displayName: "A" }],
      labels: { home: { displayName: "A" } },
    };
    const result = await createSchema(nested, {
      messages: {
        displayName: { "string.min_len": { id: "wrong.root" } },
        child: {
          $fields: { displayName: { "string.min_len": { id: "nested.name" } } },
        },
        labels: {
          $fields: {
            displayName: { "string.min_len": { id: "nested.label" } },
          },
        },
      },
    })["~standard"].validate(input as never);
    expect(result.issues).toEqual([
      { message: "nested.name", path: ["child", "displayName"] },
      { message: "string.min_len", path: ["children", 0, "displayName"] },
      { message: "nested.label", path: ["labels", "home", "displayName"] },
    ]);

    const options = create(MessageOptionsSchema);
    setExtension(
      options,
      messageRules,
      create(MessageRulesSchema, {
        cel: [
          { id: "user.invalid", message: "Invalid user", expression: "false" },
        ],
      }),
    );
    proto.messageType[0]!.options = options;
    const withMessageRule = messageDesc(
      fileDesc(
        Buffer.from(toBinary(FileDescriptorProtoSchema, proto)).toString(
          "base64",
        ),
        [file_buf_validate_validate],
      ),
      1,
    );
    const childRules = { $message: { "user.invalid": { id: "nested.user" } } };
    const messageResult = await createSchema(withMessageRule, {
      messages: {
        child: { $fields: childRules },
        children: { $fields: childRules },
        labels: { $fields: childRules },
      },
    })["~standard"].validate({
      child: { displayName: "Alice" },
      children: [{ displayName: "Alice" }],
      labels: { home: { displayName: "Alice" } },
    } as never);
    expect(messageResult.issues).toEqual([
      { message: "nested.user", path: ["child"] },
      { message: "nested.user", path: ["children", 0] },
      { message: "nested.user", path: ["labels", "home"] },
    ]);
  });

  test.each([null, undefined, "Alice", 42, true])(
    "rejects non-object input %p",
    async (value) => {
      const result =
        await createSchema(UserSchema)["~standard"].validate(value);
      expect(result.issues).toEqual([
        { message: "protovalidate.expected_object" },
      ]);
    },
  );

  test("returns rule IDs and translates the same issues at render time", async () => {
    const schema = createSchema(UserSchema);
    const result = await schema["~standard"].validate(
      create(UserSchema, { displayName: "A" }),
    );
    expect(result.issues).toEqual([
      { message: "string.min_len", path: ["displayName"] },
    ]);
    const i18n = setupI18n({
      locale: "en",
      messages: {
        en: { "string.min_len": "Too short" },
        ms: { "string.min_len": "Terlalu pendek" },
      },
    });
    const issue = result.issues![0]!;
    expect(i18n._(issue.message)).toBe("Too short");
    i18n.activate("ms");
    expect(i18n._(issue.message)).toBe("Terlalu pendek");
    expect(issue.message).toBe("string.min_len");
  });

  test("returns custom message-level rule IDs without a field path", async () => {
    const result = await createSchema(schemaWithMessageRule("false"))[
      "~standard"
    ].validate({ displayName: "Alice" });
    expect(result.issues).toEqual([{ message: "user.invalid" }]);
  });

  test("returns a stable ID for compilation errors", async () => {
    const schema = createSchema(schemaWithMessageRule("("));
    const result = await schema["~standard"].validate({ displayName: "Alice" });
    expect(result.issues).toEqual([
      { message: "protovalidate.compilation_error" },
    ]);
  });

  test("returns a stable ID for evaluation errors", async () => {
    const schema = createSchema(
      schemaWithMessageRule("1 / size(this.tags) > 0"),
    );
    const result = await schema["~standard"].validate({ displayName: "Alice" });
    expect(result.issues).toEqual([{ message: "protovalidate.runtime_error" }]);
  });

  test("translates adapter errors with the shared message descriptors", async () => {
    const i18n = setupI18n({ locale: "en", messages: { en: {} } });
    const results = [
      await createSchema(UserSchema)["~standard"].validate(null as never),
      await createSchema(schemaWithMessageRule("("))["~standard"].validate({
        displayName: "Alice",
      }),
      await createSchema(schemaWithMessageRule("1 / size(this.tags) > 0"))[
        "~standard"
      ].validate({ displayName: "Alice" }),
    ];
    for (const result of results) {
      const issue = result.issues![0]!;
      const descriptor = adapterMessages.find(({ id }) => id === issue.message);
      expect(descriptor).toBeDefined();
      expect(i18n._(descriptor!)).toBe(descriptor!.message);
      i18n.load("ms", { [issue.message]: "Terjemahan ralat" });
      i18n.activate("ms");
      expect(i18n._(issue.message)).toBe("Terjemahan ralat");
      i18n.activate("en");
    }
  });
});

test("infers message input for createStandardSchema and initializer input for createStandardSchemaInit", () => {
  const message = createStandardSchema(UserSchema);
  const init = createStandardSchemaInit(UserSchema);
  expectTypeOf(message).toExtend<
    StandardSchemaV1<User, MessageValidType<typeof UserSchema>>
  >();
  expectTypeOf(init).toExtend<
    StandardSchemaV1<
      MessageInitShape<typeof UserSchema>,
      MessageValidType<typeof UserSchema>
    >
  >();
  expectTypeOf<
    StandardSchemaV1.InferInput<typeof message>
  >().toEqualTypeOf<User>();
  expectTypeOf<StandardSchemaV1.InferInput<typeof init>>().toEqualTypeOf<
    MessageInitShape<typeof UserSchema>
  >();
  expectTypeOf<StandardSchemaV1.InferOutput<typeof message>>().toEqualTypeOf<
    MessageValidType<typeof UserSchema>
  >();
  expectTypeOf<StandardSchemaV1.InferOutput<typeof init>>().toEqualTypeOf<
    MessageValidType<typeof UserSchema>
  >();

  const input: StandardSchemaV1.InferInput<typeof init> = {
    displayName: "Alice",
  };
  expect(input.displayName).toBe("Alice");
});
