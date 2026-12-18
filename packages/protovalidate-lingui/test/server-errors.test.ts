import { describe, expect, expectTypeOf, test } from "bun:test";
import {
  clone,
  create,
  setExtension,
  toBinary,
  type Message,
  type MessageInitShape,
} from "@bufbuild/protobuf";
import { fileDesc, messageDesc } from "@bufbuild/protobuf/codegenv2";
import {
  file_google_protobuf_wrappers,
  file_google_protobuf_struct,
  FieldOptionsSchema,
  FileDescriptorProtoSchema,
  MessageOptionsSchema,
  OneofOptionsSchema,
} from "@bufbuild/protobuf/wkt";
import { createValidator, violationsToProto } from "@bufbuild/protovalidate";
import {
  field,
  FieldRulesSchema,
  file_buf_validate_validate,
  message,
  MessageRulesSchema,
  oneof,
  OneofRulesSchema,
  ViolationSchema,
  ViolationsSchema,
  type Violation,
  FieldPathSchema,
} from "@bufbuild/protovalidate/gen/buf/validate/validate_pb.js";
import { Code, ConnectError } from "@connectrpc/connect";
import { FieldApi, FormApi, getBy } from "@tanstack/form-core";
import { setupI18n } from "@lingui/core";
import { createStandardSchemaInit } from "../src/index.js";
import { connectErrorToIssues } from "../src/connect.js";
import { toFormErrors } from "../src/connect/tanstack-form.js";
import {
  toTanStackFormErrors,
  submitWithFormErrors,
  rejectWithFormErrors,
  isValidationIssue,
  type FormErrors,
} from "../src/tanstack-form.js";
import {
  violationsToIssues,
  type ViolationOptions,
  type ValidationIssue,
} from "../src/violations.js";

// Keep the test form type finite: TanStack DeepKeys cannot expand recursive TS types.
type Child = Message<"test.Child"> & {
  displayName: string;
  next?: { displayName: string };
};
type Envelope = Message<"test.Envelope"> & {
  displayName: string;
  tags: string[];
  child?: Child;
  children: Child[];
  labels: Record<string, Child>;
  signed: Record<string, Child>;
  booleans: Record<string, string>;
  unsigned: Record<string, string>;
  integers: Record<string, string>;
  constructor$: string;
  contact:
    | { case: "emailAddress"; value: string }
    | { case: "person"; value: Child }
    | { case: "toString"; value: string }
    | { case: undefined; value?: undefined };
};
function stringRules() {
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
function messageOptions(id: string) {
  const options = create(MessageOptionsSchema);
  setExtension(
    options,
    message,
    create(MessageRulesSchema, {
      cel: [
        {
          id,
          message: "Server English",
          expression: "this.display_name != 'bad'",
        },
      ],
    }),
  );
  return options;
}
const oneofOptions = create(OneofOptionsSchema);
setExtension(oneofOptions, oneof, create(OneofRulesSchema, { required: true }));
const proto = create(FileDescriptorProtoSchema, {
  name: "test/errors.proto",
  package: "test",
  syntax: "proto3",
  dependency: ["buf/validate/validate.proto"],
  messageType: [
    {
      name: "Child",
      options: messageOptions("child.invalid"),
      field: [
        {
          name: "display_name",
          jsonName: "customJSON",
          number: 1,
          type: 9,
          options: stringRules(),
        },
        { name: "next", number: 2, type: 11, typeName: ".test.Child" },
      ],
    },
    {
      name: "Envelope",
      options: messageOptions("envelope.invalid"),
      oneofDecl: [{ name: "contact", options: oneofOptions }],
      field: [
        {
          name: "display_name",
          jsonName: "different",
          number: 1,
          type: 9,
          options: stringRules(),
        },
        { name: "tags", number: 2, type: 9, label: 3 },
        { name: "child", number: 3, type: 11, typeName: ".test.Child" },
        {
          name: "children",
          number: 4,
          type: 11,
          typeName: ".test.Child",
          label: 3,
        },
        {
          name: "labels",
          number: 5,
          type: 11,
          typeName: ".test.Envelope.LabelsEntry",
          label: 3,
        },
        {
          name: "email_address",
          number: 6,
          type: 9,
          oneofIndex: 0,
          options: stringRules(),
        },
        {
          name: "person",
          number: 7,
          type: 11,
          typeName: ".test.Child",
          oneofIndex: 0,
        },
        {
          name: "signed",
          number: 8,
          type: 11,
          typeName: ".test.Envelope.SignedEntry",
          label: 3,
        },
        {
          name: "booleans",
          number: 9,
          type: 11,
          typeName: ".test.Envelope.BooleansEntry",
          label: 3,
        },
        {
          name: "unsigned",
          number: 10,
          type: 11,
          typeName: ".test.Envelope.UnsignedEntry",
          label: 3,
        },
        {
          name: "integers",
          number: 11,
          type: 11,
          typeName: ".test.Envelope.IntegersEntry",
          label: 3,
        },
        { name: "constructor", number: 12, type: 9 },
        { name: "to_string", number: 13, type: 9, oneofIndex: 0 },
      ],
      nestedType: [
        {
          name: "LabelsEntry",
          options: { mapEntry: true },
          field: [
            { name: "key", number: 1, type: 9 },
            { name: "value", number: 2, type: 11, typeName: ".test.Child" },
          ],
        },
        {
          name: "SignedEntry",
          options: { mapEntry: true },
          field: [
            { name: "key", number: 1, type: 3 },
            { name: "value", number: 2, type: 11, typeName: ".test.Child" },
          ],
        },
        {
          name: "BooleansEntry",
          options: { mapEntry: true },
          field: [
            { name: "key", number: 1, type: 8 },
            { name: "value", number: 2, type: 9 },
          ],
        },
        {
          name: "UnsignedEntry",
          options: { mapEntry: true },
          field: [
            { name: "key", number: 1, type: 4 },
            { name: "value", number: 2, type: 9 },
          ],
        },
        {
          name: "IntegersEntry",
          options: { mapEntry: true },
          field: [
            { name: "key", number: 1, type: 5 },
            { name: "value", number: 2, type: 9 },
          ],
        },
      ],
    },
  ],
});
const file = fileDesc(
  Buffer.from(toBinary(FileDescriptorProtoSchema, proto)).toString("base64"),
  [file_buf_validate_validate],
);
const schema = messageDesc<Envelope>(file, 1);
const options = {
  schema,
  fallback: { id: "submit.failed" },
  messages: {
    displayName: { "string.min_len": { id: "name.short" } },
    emailAddress: { "string.min_len": { id: "email.short" } },
    toString$: { required: { id: "reserved.member" } },
    contact: { required: { id: "contact.required" } },
    child: {
      $fields: {
        displayName: { "string.min_len": { id: "child.name" } },
        $message: { "child.invalid": { id: "child.message" } },
      },
    },
    $message: { "envelope.invalid": { id: "envelope.message" } },
  },
} satisfies ViolationOptions<typeof schema>;
const fallback = { message: "submit.failed", target: "form" } as const;
function violation(
  elements: MessageInitShape<typeof FieldPathSchema>["elements"] = [],
  ruleId = "string.min_len",
  forKey = false,
): Violation {
  return create(ViolationSchema, {
    ruleId,
    message: "Untranslated English must not be displayed",
    field: { elements },
    forKey,
  });
}
function wire(
  violations: Violation[],
  code = Code.InvalidArgument,
): ConnectError {
  const error = new ConnectError("English transport message", code);
  error.details = [
    {
      type: ViolationsSchema.typeName,
      value: toBinary(
        ViolationsSchema,
        create(ViolationsSchema, { violations }),
      ),
    },
  ];
  return error;
}
const index = (value: bigint) => ({ case: "index" as const, value });
const key = (value: string) => ({ case: "stringKey" as const, value });

const pathCases = [
  [[{ fieldNumber: 1 }], "displayName"],
  [[{ fieldName: "display_name" }], "displayName"],
  [[{ fieldNumber: 3 }, { fieldNumber: 1 }], "child.displayName"],
  [
    [{ fieldNumber: 3 }, { fieldNumber: 2 }, { fieldNumber: 1 }],
    "child.next.displayName",
  ],
  [[{ fieldNumber: 2, subscript: index(0n) }], "tags[0]"],
  [
    [{ fieldNumber: 4, subscript: index(2n) }, { fieldNumber: 1 }],
    "children[2].displayName",
  ],
  [
    [{ fieldNumber: 5, subscript: key("home") }, { fieldNumber: 1 }],
    "labels.home.displayName",
  ],
  [
    [{ fieldNumber: 5, subscript: key("001") }, { fieldNumber: 1 }],
    "labels.001.displayName",
  ],
  [[{ fieldNumber: 6 }], "contact.value"],
  [[{ fieldNumber: 7 }, { fieldNumber: 1 }], "contact.value.displayName"],
  [[{ fieldName: "contact" }], "contact"],
  [
    [
      {
        fieldNumber: 8,
        subscript: { case: "intKey", value: -9223372036854775808n },
      },
      { fieldNumber: 1 },
    ],
    "signed.-9223372036854775808.displayName",
  ],
  [
    [{ fieldNumber: 9, subscript: { case: "boolKey", value: false } }],
    "booleans.false",
  ],
  [
    [
      {
        fieldNumber: 10,
        subscript: { case: "uintKey", value: 18446744073709551615n },
      },
    ],
    "unsigned.18446744073709551615",
  ],
  [
    [{ fieldNumber: 11, subscript: { case: "intKey", value: -2147483648n } }],
    "integers.-2147483648",
  ],
  [[{ fieldNumber: 12 }], "constructor$"],
  [[{ fieldNumber: 13 }], "contact.value"],
] as const;

describe("server violation paths", () => {
  for (const [elements, expected] of pathCases) {
    test(expected, () => {
      const result = toFormErrors(wire([violation([...elements])]), options);
      expect(Object.keys(result.fields!)).toEqual([expected]);
      expect(result.form).toBeUndefined();
    });
  }
  test("matches local issues after a real validation and wire round trip", async () => {
    const value = create(schema, {
      displayName: "A",
      child: { displayName: "A" },
      contact: { case: "emailAddress", value: "A" },
    });
    const local = await createStandardSchemaInit(schema, {
      messages: options.messages,
    })["~standard"].validate(value);
    const validation = createValidator().validate(schema, value);
    expect(validation.kind).toBe("invalid");
    if (validation.kind !== "invalid") {
      throw new Error("expected violations");
    }
    const [detail] = violationsToProto(validation.violations);
    const issues = connectErrorToIssues(wire(detail.violations), options);
    expect<unknown>(issues.map(({ target, ...issue }) => issue)).toEqual(
      local.issues,
    );
  });
  test("preserves duplicate and distinct violations on a single field", () => {
    const first = violation([{ fieldNumber: 1 }]);
    const result = toFormErrors(
      wire([first, first, violation([{ fieldNumber: 1 }], "server.only")]),
      options,
    );
    expect(result.fields?.displayName?.map((i) => i.message)).toEqual([
      "name.short",
      "name.short",
      "server.only",
    ]);
  });
  test.each(["a.b", "a[b]", "", "__proto__", "constructor", "prototype"])(
    "promotes unrepresentable map key %s",
    (value) => {
      const result = toFormErrors(
        wire([
          violation([
            { fieldNumber: 5, subscript: key(value) },
            { fieldNumber: 1 },
          ]),
        ]),
        options,
      );
      expect(Object.keys(result.fields)).toEqual([]);
      expect(result.form?.[0]?.path).toEqual(["labels", value, "displayName"]);
      expect(result.form?.[0]?.message).toBe("string.min_len");
    },
  );
  test("map key errors remain form errors", () => {
    expect(
      toFormErrors(
        wire([
          violation(
            [{ fieldNumber: 5, subscript: key("home") }],
            "map.key",
            true,
          ),
        ]),
        options,
      ).form?.[0]?.message,
    ).toBe("map.key");
  });
  test("integer map keys round-trip through TanStack without losing precision", () => {
    const value = {
      unsigned: { "18446744073709551615": "value" },
      labels: { "001": { displayName: "name" } },
    };
    expect(getBy(value, "unsigned.18446744073709551615")).toBe("value");
    expect(getBy(value, "labels.001.displayName")).toBe("name");
  });
});

describe("fallbacks", () => {
  const invalidPaths = [
    [{ fieldNumber: 999 }],
    [{ fieldNumber: 1, fieldName: "tags" }],
    [{ fieldName: "different" }],
    [{ fieldNumber: 1, fieldType: 5 }],
    [{ fieldNumber: 1 }, { fieldNumber: 1 }],
    [{ fieldNumber: 4 }, { fieldNumber: 1 }],
    [{ fieldNumber: 4, subscript: index(4294967295n) }],
    [{ fieldNumber: 4, subscript: index(9007199254740993n) }],
    [{ fieldNumber: 1, subscript: index(0n) }],
    [{ fieldNumber: 5, subscript: index(0n) }],
    [{ fieldNumber: 9, subscript: key("false") }],
    [{ fieldNumber: 11, subscript: { case: "intKey", value: 2147483648n } }],
    [{ fieldName: "contact" }, { fieldNumber: 1 }],
  ] as const;
  for (const [i, elements] of invalidPaths.entries()) {
    test(`invalid path ${i}`, () => {
      expect(
        connectErrorToIssues(wire([violation([...elements])]), options),
      ).toEqual([fallback]);
    });
  }
  test.each([
    undefined,
    null,
    "oops",
    new Error("English"),
    new ConnectError("", Code.Unavailable),
    wire([], Code.Internal),
    new ConnectError("", Code.InvalidArgument),
    wire([]),
  ])("fallback for %p", (error) => {
    expect(connectErrorToIssues(error, options)).toEqual([fallback]);
  });
  test("missing rule ID falls back; unknown IDs stay untranslated", () => {
    expect(
      connectErrorToIssues(
        wire([violation([{ fieldNumber: 1 }], "")]),
        options,
      ),
    ).toEqual([fallback]);
    expect(
      connectErrorToIssues(
        wire([violation([{ fieldNumber: 1 }], "unknown.rule")]),
        options,
      )[0]?.message,
    ).toBe("unknown.rule");
  });
  test("preserves good siblings across multiple details with malformed and unrelated data", () => {
    const error = wire([violation([{ fieldNumber: 1 }])]);
    error.details.push(
      ...wire([violation([{ fieldNumber: 6 }])]).details,
      { type: ViolationsSchema.typeName, value: new Uint8Array([255]) },
      { type: "google.rpc.BadRequest", value: new Uint8Array([255]) },
    );
    const result = toFormErrors(error, options);
    expect(result.fields?.displayName?.[0]?.message).toBe("name.short");
    expect(result.fields?.["contact.value"]?.[0]?.message).toBe("email.short");
    expect(result.form).toEqual([fallback]);
  });
  test("supports outgoing in-process Connect details", () => {
    const error = new ConnectError("", Code.InvalidArgument, undefined, [
      {
        desc: ViolationsSchema,
        value: { violations: [violation([{ fieldNumber: 1 }])] },
      },
    ]);
    expect(toFormErrors(error, options).fields?.displayName?.[0]?.message).toBe(
      "name.short",
    );
  });
  test.each(["", { id: "" }, {}])(
    "rejects invalid fallback %p as configuration error",
    (fallback) => {
      expect(() => toFormErrors(new Error(), { ...options, fallback })).toThrow(
        TypeError,
      );
    },
  );
  test("does not use inherited message overrides", () => {
    const messages = Object.create({
      displayName: { "string.min_len": { id: "inherited" } },
    });
    expect(
      connectErrorToIssues(wire([violation([{ fieldNumber: 1 }])]), {
        ...options,
        messages,
      })[0]?.message,
    ).toBe("string.min_len");
  });
});

describe("message rules and localization", () => {
  test("root and nested message violations use the original scope", () => {
    const result = toFormErrors(
      wire([
        violation([], "envelope.invalid"),
        violation([{ fieldNumber: 3 }], "child.invalid"),
      ]),
      options,
    );
    expect(result.form?.map((i) => i.message)).toEqual([
      "envelope.message",
      "child.message",
    ]);
    expect(Object.keys(result.fields)).toEqual([]);
  });
  test("explicit routing retains instance paths and can target multiple fields", () => {
    const seen: string[] = [];
    const result = toFormErrors(
      wire([
        violation([{ fieldNumber: 4, subscript: index(2n) }], "child.invalid"),
        violation(
          [{ fieldNumber: 5, subscript: key("home") }],
          "child.invalid",
        ),
      ]),
      {
        ...options,
        messages: {
          children: {
            $fields: {
              $message: { "child.invalid": { id: "child.override" } },
            },
          },
        },
        mapMessageViolation: ({ messageType, ruleId, messagePath }) => {
          seen.push(`${messageType}:${ruleId}:${messagePath.join("/")}`);
          return { fields: [["displayName"], ["next", "displayName"]] };
        },
      },
    );
    expect(Object.keys(result.fields!)).toEqual([
      "children[2].displayName",
      "children[2].next.displayName",
      "labels.home.displayName",
      "labels.home.next.displayName",
    ]);
    expect(result.fields?.["children[2].displayName"]?.[0]?.message).toBe(
      "child.override",
    );
    expect(seen).toHaveLength(2);
  });
  test("an explicitly registered server-only message rule can route through a oneof", () => {
    const result = toFormErrors(wire([violation([], "server.only")]), {
      ...options,
      mapMessageViolation: () => ({
        fields: [["contact", "value", "displayName"]],
      }),
    });
    expect(result.fields?.["contact.value.displayName"]?.[0]?.message).toBe(
      "server.only",
    );
  });
  test.each([
    { fields: [] },
    { fields: [["unknown"]] },
    { fields: [["contact", "case"]] },
    { fields: [["displayName", "x"]] },
  ])("invalid explicit destinations fall back: %p", ({ fields }) => {
    expect(
      connectErrorToIssues(wire([violation([], "envelope.invalid")]), {
        ...options,
        mapMessageViolation: () => ({ fields }),
      }),
    ).toEqual([fallback]);
  });
  test("does not infer targets from IDs or human-readable messages", () => {
    const result = toFormErrors(
      wire([violation([], "displayName.required")]),
      options,
    );
    expect(result.form?.[0]?.message).toBe("displayName.required");
    expect(Object.keys(result.fields)).toEqual([]);
  });
  test("retained field, message, and fallback errors follow locale changes", () => {
    const result = toFormErrors(
      wire([
        violation([{ fieldNumber: 1 }]),
        violation([], "envelope.invalid"),
        violation([{ fieldNumber: 999 }]),
      ]),
      options,
    );
    const ids = [...result.fields!.displayName!, ...result.form!].map(
      (i) => i.message,
    );
    const i18n = setupI18n({
      locale: "en",
      messages: {
        en: {
          "name.short": "Longer name",
          "envelope.message": "Check project",
          "submit.failed": "Try again",
        },
        ms: {
          "name.short": "Nama panjang",
          "envelope.message": "Semak projek",
          "submit.failed": "Cuba lagi",
        },
      },
    });
    expect(ids.map((id) => i18n._(id))).toEqual([
      "Longer name",
      "Check project",
      "Try again",
    ]);
    i18n.activate("ms");
    expect(ids.map((id) => i18n._(id))).toEqual([
      "Nama panjang",
      "Semak projek",
      "Cuba lagi",
    ]);
    expect(ids).toEqual(["name.short", "envelope.message", "submit.failed"]);
  });
});

// Real TanStack state transitions, rather than a mock of its validation contract.
describe("submission retries", () => {
  for (const initialError of [
    wire([violation([{ fieldNumber: 1 }])]),
    new Error("network"),
  ]) {
    test(`retry ${initialError.message}`, async () => {
      let calls = 0;
      let submitted = 0;
      const form = new FormApi({
        defaultValues: { displayName: "Alice" } as MessageInitShape<
          typeof schema
        >,
        onSubmit: async ({ formApi }) => {
          calls++;
          if (calls === 1) {
            rejectWithFormErrors(formApi, toFormErrors(initialError, options));
          }
          submitted++;
        },
      });
      const unmount = form.mount();
      const field = new FieldApi({ form, name: "displayName" });
      const unmountField = field.mount();
      try {
        await submitWithFormErrors(form);
        expect(calls).toBe(1);
        expect(submitted).toBe(0);
        expect(form.state.isSubmitting).toBe(false);
        expect(form.state.isSubmitted).toBe(false);
        expect(form.state.isSubmitSuccessful).toBe(false);
        expect(form.state.errorMap.onSubmit).toBeUndefined();
        if (field.state.meta.errors.length) {
          expect(field.state.meta.errorMap.onServer).toHaveLength(1);
          expect(field.state.meta.errorMap.onSubmit).toBeUndefined();
        }
        await submitWithFormErrors(form);
        expect(calls).toBe(2);
        expect(submitted).toBe(1);
        expect(form.state.isSubmitSuccessful).toBe(true);
        expect(form.state.isValid).toBe(true);
        expect(field.state.meta.errors).toEqual([]);
      } finally {
        unmountField();
        unmount();
      }
    });
  }
  test("replacement failures remove obsolete field errors before a successful retry", async () => {
    let calls = 0;
    let submitted = 0;
    const form = new FormApi({
      defaultValues: {
        displayName: "Alice",
        contact: { case: "emailAddress", value: "alice@example.com" },
      } as MessageInitShape<typeof schema>,
      onSubmit: async ({ formApi }) => {
        calls++;
        if (calls < 3) {
          rejectWithFormErrors(
            formApi,
            toFormErrors(
              wire([violation([{ fieldNumber: calls === 1 ? 1 : 6 }])]),
              options,
            ),
          );
        }
        submitted++;
      },
    });
    const unmount = form.mount();
    const name = new FieldApi({ form, name: "displayName" });
    const email = new FieldApi({ form, name: "contact.value" });
    const unmountName = name.mount();
    const unmountEmail = email.mount();
    try {
      await submitWithFormErrors(form);
      expect(name.state.meta.errors).toHaveLength(1);
      name.handleChange("Alice edited");
      await submitWithFormErrors(form);
      expect(name.state.meta.errors).toEqual([]);
      expect(email.state.meta.errors).toHaveLength(1);
      await submitWithFormErrors(form);
      expect(email.state.meta.errors).toEqual([]);
      expect(submitted).toBe(1);
      expect(calls).toBe(3);
    } finally {
      unmountName();
      unmountEmail();
      unmount();
    }
  });
});

test("the public field map follows initializer field names", () => {
  const result = toFormErrors(new Error(), options);
  expectTypeOf(result).toEqualTypeOf<FormErrors<typeof schema>>();
  // @ts-expect-error Proto names are not initializer field names.
  result.fields?.display_name;
  // @ts-expect-error Unknown destinations are not statically advertised.
  result.fields?.unknownField;
  expect(toTanStackFormErrors(violationsToIssues([], options))).toEqual({
    form: [fallback],
    fields: {},
  });
});

test("ambiguous field and child message rules require explicit routing", () => {
  const copy = clone(FileDescriptorProtoSchema, proto);
  const fieldOptions = create(FieldOptionsSchema);
  setExtension(
    fieldOptions,
    field,
    create(FieldRulesSchema, {
      cel: [{ id: "child.invalid", expression: "false" }],
    }),
  );
  copy.messageType[1]!.field[2]!.options = fieldOptions;
  const desc = messageDesc<Envelope>(
    fileDesc(
      Buffer.from(toBinary(FileDescriptorProtoSchema, copy)).toString("base64"),
      [file_buf_validate_validate],
    ),
    1,
  );
  const error = wire([violation([{ fieldNumber: 3 }], "child.invalid")]);
  expect(connectErrorToIssues(error, { ...options, schema: desc })).toEqual([
    fallback,
  ]);
  const result = toFormErrors(error, {
    ...options,
    schema: desc,
    mapMessageViolation: () => ({ fields: [["displayName"]] }),
  });
  expect(result.fields["child.displayName"]?.[0]?.message).toBe(
    "child.message",
  );
});

test("one fallback covers mixed malformed details and unknown paths", () => {
  const error = wire([violation([{ fieldNumber: 999 }])]);
  error.details.push({
    type: ViolationsSchema.typeName,
    value: new Uint8Array([255]),
  });
  expect(connectErrorToIssues(error, options)).toEqual([fallback]);
});

test("concurrent submissions are coalesced and metadata is forwarded", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const metadata: string[] = [];
  const form = new FormApi({
    defaultValues: { displayName: "Alice" },
    onSubmitMeta: "default",
    onSubmit: async ({ meta }) => {
      calls++;
      await gate;
      metadata.push(meta);
    },
  });
  const unmount = form.mount();
  try {
    const first = submitWithFormErrors(form, "attempt");
    const second = submitWithFormErrors(form, "duplicate");
    expect(first).toBe(second);
    release();
    await Promise.all([first, second]);
    expect(calls).toBe(1);
    expect(metadata).toEqual(["attempt"]);
    if (false) {
      // @ts-expect-error Submit metadata keeps the form's type.
      submitWithFormErrors(form, 42);
    }
  } finally {
    unmount();
  }
});

test("retry preserves unrelated errors and local validation still prevents the mutation", async () => {
  let calls = 0;
  const form = new FormApi({
    defaultValues: { displayName: "Alice" },
    onSubmit: async () => {
      calls++;
    },
  });
  const unmount = form.mount();
  const name = new FieldApi({
    form,
    name: "displayName",
    validators: { onChange: () => "local.invalid" },
  });
  const unmountName = name.mount();
  try {
    name.handleChange("A");
    expect(name.state.meta.errors).toContain("local.invalid");
    await submitWithFormErrors(form);
    expect(calls).toBe(0);
    expect(name.state.meta.errors).toContain("local.invalid");
  } finally {
    unmountName();
    unmount();
  }
});

test("a form-level fallback is stored as an issue array for render-time translation", async () => {
  const form = new FormApi({
    defaultValues: {},
    onSubmit: async ({ formApi }) => {
      rejectWithFormErrors(
        formApi,
        toFormErrors(new Error("network"), options),
      );
    },
  });
  const unmount = form.mount();
  try {
    await submitWithFormErrors(form);
    expect<unknown>(form.state.errorMap.onServer).toEqual([fallback]);
  } finally {
    unmount();
  }
});

test("the core runtime bundle contains no optional integration imports", async () => {
  const result = await Bun.build({
    entrypoints: [new URL("../src/index.ts", import.meta.url).pathname],
    target: "bun",
    packages: "external",
  });
  expect(result.success).toBe(true);
  const source = await result.outputs[0]!.text();
  expect(source).not.toContain("@connectrpc/");
  expect(source).not.toContain("@tanstack/");
  expect(source).not.toContain("@lingui/");
});

test("singular wrapper values use their unwrapped initializer field", () => {
  const source = create(FileDescriptorProtoSchema, {
    name: "wrappers.proto",
    package: "wrappers",
    syntax: "proto3",
    dependency: [
      "google/protobuf/wrappers.proto",
      "google/protobuf/struct.proto",
    ],
    messageType: [
      {
        name: "Sample",
        field: [
          {
            name: "title",
            number: 1,
            type: 11,
            typeName: ".google.protobuf.StringValue",
          },
          {
            name: "metadata",
            number: 2,
            type: 11,
            typeName: ".google.protobuf.Struct",
          },
        ],
      },
    ],
  });
  const schema = messageDesc<
    Message<"wrappers.Sample"> & { title?: string; metadata?: { x?: string } }
  >(
    fileDesc(
      Buffer.from(toBinary(FileDescriptorProtoSchema, source)).toString(
        "base64",
      ),
      [file_google_protobuf_wrappers, file_google_protobuf_struct],
    ),
    0,
  );
  const result = toFormErrors(
    wire([violation([{ fieldNumber: 1 }, { fieldNumber: 1 }])]),
    {
      schema,
      fallback: "submit.failed",
      messages: { title: { "string.min_len": { id: "title.short" } } },
    },
  );
  expect(Object.keys(result.fields)).toEqual(["title"]);
  expect(result.fields.title?.[0]?.message).toBe("title.short");
  const internalStruct = toFormErrors(
    wire([
      violation([{ fieldNumber: 2 }, { fieldNumber: 1, subscript: key("x") }]),
    ]),
    { schema, fallback: "submit.failed" },
  );
  expect(internalStruct.form).toEqual([fallback]);
  expect(Object.keys(internalStruct.fields)).toEqual([]);
});

test("the retry helper preserves another validator's submit issues", async () => {
  let calls = 0;
  const form = new FormApi({
    defaultValues: { displayName: "Alice" } as MessageInitShape<typeof schema>,
    onSubmit: async ({ formApi }) => {
      calls++;
      rejectWithFormErrors(formApi, toFormErrors(new Error(), options));
    },
  });
  const unmount = form.mount();
  const name = new FieldApi({ form, name: "displayName" });
  const unmountName = name.mount();
  try {
    const foreign = { message: "other.validator", target: "field" as const };
    form.setFieldMeta("displayName", (previous) => ({
      ...previous,
      errorMap: { ...previous.errorMap, onSubmit: [foreign] },
      errorSourceMap: { ...previous.errorSourceMap, onSubmit: "form" },
    }));
    await submitWithFormErrors(form);
    expect<unknown>(name.state.meta.errors).toEqual([foreign]);
    expect(calls).toBe(0);
  } finally {
    unmountName();
    unmount();
  }
});

test("client schema errors prevent mutation and a corrected initializer can submit", async () => {
  let calls = 0;
  let submitted = 0;
  const form = new FormApi({
    defaultValues: create(schema, {
      displayName: "A",
      contact: { case: "emailAddress", value: "alice@example.com" },
    }) as MessageInitShape<typeof schema>,
    validators: {
      onChange: createStandardSchemaInit(schema, {
        messages: options.messages,
      }),
    },
    onSubmit: async () => {
      calls++;
      submitted++;
    },
  });
  const unmount = form.mount();
  const name = new FieldApi({ form, name: "displayName" });
  const unmountName = name.mount();
  try {
    await submitWithFormErrors(form);
    expect(calls).toBe(0);
    expect(name.state.meta.errors[0]?.message).toBe("name.short");
    name.handleChange("Alice");
    await submitWithFormErrors(form);
    expect(calls).toBe(1);
    expect(submitted).toBe(1);
  } finally {
    unmountName();
    unmount();
  }
});

test("explicit submit validation does not perform a mutation", async () => {
  let calls = 0;
  const form = new FormApi({
    defaultValues: { displayName: "Alice" },
    onSubmit: async () => {
      calls++;
    },
  });
  const unmount = form.mount();
  try {
    await form.validate("submit");
    expect(calls).toBe(0);
    await submitWithFormErrors(form);
    expect(calls).toBe(1);
  } finally {
    unmount();
  }
});

for (const stage of ["mutation", "navigation"] as const) {
  test(`unexpected ${stage} errors propagate and release the pending submission`, async () => {
    const failure = new Error(stage);
    let calls = 0;
    const form = new FormApi({
      defaultValues: {},
      onSubmit: async () => {
        calls++;
        if (stage === "mutation") {
          throw failure;
        }
        await Promise.resolve();
        throw failure;
      },
    });
    const unmount = form.mount();
    try {
      await expect(submitWithFormErrors(form)).rejects.toBe(failure);
      expect(form.state.isSubmitting).toBe(false);
      expect(form.state.isSubmitSuccessful).toBe(false);
      await expect(submitWithFormErrors(form)).rejects.toBe(failure);
      expect(calls).toBe(2);
    } finally {
      unmount();
    }
  });
}

test("direct handleSubmit rejects handled server failures", async () => {
  const form = new FormApi({
    defaultValues: {},
    onSubmit: async ({ formApi }) => {
      rejectWithFormErrors(formApi, toFormErrors(new Error(), options));
    },
  });
  const unmount = form.mount();
  try {
    await expect(form.handleSubmit()).rejects.toBeDefined();
    expect(form.state.isSubmitSuccessful).toBe(false);
    expect<unknown>(form.state.errorMap.onServer).toEqual([fallback]);
  } finally {
    unmount();
  }
});

test("native field validation clears onServer errors on edit", async () => {
  const form = new FormApi({
    defaultValues: { displayName: "Alice" } as MessageInitShape<typeof schema>,
    validators: {
      onChange: ({ value }) =>
        value.displayName && value.displayName.length >= 3
          ? undefined
          : "name.short",
    },
    onSubmit: async ({ formApi }) => {
      const errors = toFormErrors(
        wire([violation([{ fieldNumber: 1 }])]),
        options,
      );
      errors.form = [fallback];
      rejectWithFormErrors(formApi, errors);
    },
  });
  const unmount = form.mount();
  const field = new FieldApi({
    form,
    name: "displayName",
    validators: {
      onChange: ({ value }) =>
        value && value.length >= 3 ? undefined : "name.short",
    },
  });
  const unmountField = field.mount();
  try {
    await submitWithFormErrors(form);
    expect(field.state.meta.errorMap.onServer).toHaveLength(1);
    expect<unknown>(form.state.errorMap.onServer).toEqual([fallback]);
    field.handleChange("Alice edited");
    expect(field.state.meta.errorMap.onServer).toBeUndefined();
    expect(form.state.errorMap.onServer).toBeUndefined();
  } finally {
    unmountField();
    unmount();
  }
});

test("server registration and retry cleanup preserve foreign errors", async () => {
  const foreign = { message: "foreign", target: "field" as const };
  const form = new FormApi({
    defaultValues: { displayName: "Alice" } as MessageInitShape<typeof schema>,
  });
  const unmount = form.mount();
  const field = new FieldApi({ form, name: "displayName" });
  const unmountField = field.mount();
  try {
    form.setFieldMeta("displayName", (previous) => ({
      ...previous,
      errorMap: {
        ...previous.errorMap,
        onServer: [foreign],
        onSubmit: [foreign],
      },
      errorSourceMap: {
        ...previous.errorSourceMap,
        onServer: "field",
        onSubmit: "field",
      },
    }));
    const grouped = toFormErrors(
      wire([violation([{ fieldNumber: 1 }])]),
      options,
    );
    expect(() => rejectWithFormErrors(form, grouped)).toThrow();
    expect<unknown>(field.state.meta.errorMap.onServer).toEqual([
      foreign,
      ...grouped.fields.displayName!,
    ]);
    expect(field.state.meta.errorSourceMap.onServer).toBe("field");
    // Observe cleanup before TanStack's own validation lifecycle can clear errors.
    const originalSubmit = form.handleSubmit;
    form.handleSubmit = async () => {
      expect<unknown>(field.state.meta.errorMap.onServer).toEqual([foreign]);
      expect<unknown>(field.state.meta.errorMap.onSubmit).toEqual([foreign]);
    };
    await submitWithFormErrors(form);
    form.handleSubmit = originalSubmit;
  } finally {
    unmountField();
    unmount();
  }
});

test("the issue guard narrows normalized server issues and rejects other shapes", () => {
  const value: unknown = {
    message: "server.failed",
    target: "field",
    path: ["members", 2],
  };
  expect(isValidationIssue(value)).toBe(true);
  if (isValidationIssue(value)) {
    expectTypeOf(value).toEqualTypeOf<ValidationIssue>();
  }
  for (const invalid of [
    null,
    "error",
    {},
    { message: "client" },
    { message: 1, target: "form" },
    { message: "x", target: "other" },
    { message: "x", target: "field", path: [{}] },
    { message: "x", target: "field", path: [NaN] },
  ]) {
    expect(isValidationIssue(invalid)).toBe(false);
  }
});

test("a failure signal for another form is not swallowed", async () => {
  const other = new FormApi({ defaultValues: {} });
  const form = new FormApi({
    defaultValues: {},
    onSubmit: async () => {
      rejectWithFormErrors(other, toFormErrors(new Error(), options));
    },
  });
  const unmountOther = other.mount();
  const unmount = form.mount();
  try {
    await expect(submitWithFormErrors(form)).rejects.toBeInstanceOf(Error);
    expect(form.state.isSubmitSuccessful).toBe(false);
  } finally {
    unmount();
    unmountOther();
  }
});
