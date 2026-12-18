import { expect, test } from "bun:test";
import {
  create,
  toBinary,
  type DescMessage,
  type MessageInitShape,
} from "@bufbuild/protobuf";
import { createValidator, violationsToProto } from "@bufbuild/protovalidate";
import { Code, ConnectError } from "@connectrpc/connect";
import { FieldApi, FormApi } from "@tanstack/form-core";
import {
  createStandardSchema,
  createStandardSchemaInit,
  type MessageOverrides,
} from "../src/index.js";
import { violationsToIssues } from "../src/violations.js";
import { connectErrorToIssues } from "../src/connect.js";
import {
  rejectWithFormErrors,
  submitWithFormErrors,
  toFormErrors,
} from "../src/connect/tanstack-form.js";
import {
  BatchSchema,
  CreateUserRequestSchema,
  UpdateUserRequestSchema,
} from "./routing_pb.js";

async function parity<D extends DescMessage>(
  schema: D,
  input: MessageInitShape<D>,
  messages?: MessageOverrides,
) {
  const value = create(schema, input);
  const result = createValidator().validate(schema, value);
  if (result.kind !== "invalid") {
    throw Error(result.kind);
  }
  const [batch, desc] = violationsToProto(result.violations);
  const bytes = toBinary(desc, batch);
  const error = new ConnectError("bad request", Code.InvalidArgument);
  error.details = [{ type: desc.typeName, value: bytes }];
  const options = { schema, messages, fallback: "failed" };
  const issues = violationsToIssues(batch.violations, options);
  expect(toBinary(desc, batch)).toEqual(bytes);
  expect(connectErrorToIssues(error, options)).toEqual(issues);
  const expected = issues.map(({ message, path }) => ({ message, path }));
  for (const adapter of [createStandardSchema, createStandardSchemaInit]) {
    const local = await adapter(schema, { messages })["~standard"].validate(
      value,
    );
    expect(local.issues).toEqual(expected);
  }
  return { issues, error, options };
}

test("field CEL routes to a nested TanStack field on both validation paths", async () => {
  const input = { user: { email: "bad" } };
  const { issues, error, options } = await parity(
    UpdateUserRequestSchema,
    input,
  );
  expect(issues).toEqual([
    { message: "update_user_email", path: ["user", "email"], target: "field" },
  ]);
  expect(toFormErrors(error, options).fields["user.email"]).toEqual(issues);
  const form = new FormApi({
    defaultValues: input as MessageInitShape<typeof UpdateUserRequestSchema>,
    validators: { onSubmit: createStandardSchemaInit(UpdateUserRequestSchema) },
  });
  const unmount = form.mount();
  const email = new FieldApi({ form, name: "user.email" });
  const release = email.mount();
  try {
    await form.validate("submit");
    expect(email.state.meta.errors).toEqual([
      { message: "update_user_email", path: ["user", "email"] },
    ]);
  } finally {
    release();
    unmount();
  }
});

test("overrides stay at their original scope across independent targets", async () => {
  const { issues } = await parity(
    UpdateUserRequestSchema,
    { user: { firstName: "A", address: {} } },
    {
      user: {
        names: { id: "both" },
        $fields: { $message: { postal: { id: "zip" } } },
      },
    },
  );
  expect(issues).toEqual([
    { message: "both", path: ["user", "firstName"], target: "field" },
    { message: "both", path: ["user", "lastName"], target: "field" },
    {
      message: "zip",
      path: ["user", "address", "postalCode"],
      target: "field",
    },
  ]);
  expect(issues[0].path).not.toBe(issues[1].path);
});

test("request-specific rules, root message oneof and explicit server override", async () => {
  const { issues, options, error } = await parity(
    CreateUserRequestSchema,
    { user: {} },
    { $message: { contact: { id: "phone" } } },
  );
  expect(issues).toContainEqual({
    message: "phone",
    path: ["user", "contact", "value"],
    target: "field",
  });
  expect(issues.filter((i) => i.message === "names")).toEqual([
    { message: "names", path: ["user", "firstName"], target: "field" },
  ]);
  const mapped = connectErrorToIssues(error, {
    ...options,
    mapMessageViolation: ({ ruleId }) =>
      ruleId === "contact" ? { fields: [["user", "email"]] } : undefined,
  });
  expect(mapped).toContainEqual({
    message: "phone",
    path: ["user", "email"],
    target: "field",
  });
  expect(mapped).toHaveLength(2);
});

test("collection item and value rules preserve indices and string keys", async () => {
  const { issues } = await parity(BatchSchema, {
    users: [{ email: "x" }, { email: "y" }, {}],
    byId: { "007": {} },
  });
  expect(issues).toEqual([
    { message: "item", path: ["users", 2, "email"], target: "field" },
    { message: "value", path: ["byId", "007", "email"], target: "field" },
  ]);
});

test("an unmapped required rule still targets the source field", async () => {
  const { issues } = await parity(UpdateUserRequestSchema, {});
  expect(issues).toEqual([
    { message: "required", path: ["user"], target: "field" },
  ]);
});

test("nested message routes retain collection prefixes and unsafe TanStack keys stay visible", async () => {
  const item = { email: "x", address: {} };
  const { issues, options, error } = await parity(BatchSchema, {
    users: [item],
    byId: { "a.b": item },
  });
  expect(issues.map((i) => i.path)).toEqual([
    ["users", 0, "address", "postalCode"],
    ["byId", "a.b", "address", "postalCode"],
  ]);
  const errors = toFormErrors(error, options);
  expect(errors.form).toEqual([issues[1]]);
  expect(errors.fields["users[0].address.postalCode"]).toEqual([issues[0]]);
});

test("retry clears every field populated by one canonical violation", async () => {
  const input = { user: { firstName: "A", lastName: "" } };
  const { error, options, issues } = await parity(
    UpdateUserRequestSchema,
    input,
  );
  let attempts = 0;
  const form = new FormApi({
    defaultValues: input,
    onSubmit: async ({ formApi }) => {
      if (++attempts === 1) {
        rejectWithFormErrors(formApi, toFormErrors(error, options));
      }
    },
  });
  const unmount = form.mount();
  const first = new FieldApi({ form, name: "user.firstName" });
  const last = new FieldApi({ form, name: "user.lastName" });
  const releaseFirst = first.mount();
  const releaseLast = last.mount();
  try {
    await submitWithFormErrors(form);
    expect<unknown>(first.state.meta.errors).toEqual([issues[0]]);
    expect<unknown>(last.state.meta.errors).toEqual([issues[1]]);
    await submitWithFormErrors(form);
    expect(attempts).toBe(2);
    expect(form.state.isSubmitSuccessful).toBe(true);
    expect(first.state.meta.errors).toEqual([]);
    expect(last.state.meta.errors).toEqual([]);
  } finally {
    releaseLast();
    releaseFirst();
    unmount();
  }
});
