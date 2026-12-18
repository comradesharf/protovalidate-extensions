import { expect, test } from "bun:test";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import { FieldApi, FormApi } from "@tanstack/form-core";
import {
  getFormIssues,
  rejectWithFormErrors,
} from "../src/connect/tanstack-form.js";

test("form summaries independently include client form issues and all field issues", async () => {
  const client = { message: "client.form" };
  const local = { message: "client.email", path: ["email"] };
  const server = { message: "server.form", target: "form" } as const;
  const remote = {
    message: "server.email",
    target: "field",
    path: ["email"],
  } as const;
  const schema: StandardSchemaV1<{ email: string }> = {
    "~standard": {
      version: 1,
      vendor: "test",
      validate: () => ({ issues: [client, local] }),
    },
  };
  const form = new FormApi({
    defaultValues: { email: "" },
    validators: { onChange: schema },
  });
  const unmount = form.mount();
  const email = new FieldApi({ form, name: "email" });
  const release = email.mount();
  try {
    expect(getFormIssues(form.state)).toEqual([]);
    await form.validate("change");
    expect(() =>
      rejectWithFormErrors(form, {
        form: [server],
        fields: { email: [remote] },
      }),
    ).toThrow("Submission rejected");
    expect(getFormIssues(form.state)).toEqual([server]);
    expect(getFormIssues(form.state, { includeClient: true })).toEqual([
      server,
      client,
    ]);
    expect(getFormIssues(form.state, { includeFields: true })).toEqual([
      server,
      local,
      remote,
    ]);
    expect(
      getFormIssues(form.state, { includeClient: true, includeFields: true }),
    ).toEqual([server, client, local, remote]);
  } finally {
    release();
    unmount();
  }
});
