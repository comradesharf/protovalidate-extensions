import { expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createFileRegistry, fromBinary } from "@bufbuild/protobuf";
import { FileDescriptorSetSchema } from "@bufbuild/protobuf/wkt";
import { msg } from "@lingui/core/runtime-macro";
import { setupI18n } from "@lingui/core";
import { createStandardSchemaInit } from "../../protovalidate-lingui/src/index.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));

test("generates Lingui messages from the location schema through Buf", async () => {
  // Keep TypeScript fixtures inside the package so dependency resolution is real.
  const output = await mkdtemp(
    join(root, "packages/test-location/.plugin-test-"),
  );
  try {
    const result = Bun.spawnSync(
      [
        "buf",
        "generate",
        "--template",
        JSON.stringify({
          version: "v2",
          inputs: [{ directory: "proto" }],
          plugins: [
            {
              local: [
                "cargo",
                "run",
                "--quiet",
                "--package",
                "protoc-gen-protovalidate-lingui",
                "--",
              ],
              out: output,
            },
          ],
        }),
      ],
      { cwd: root, stdout: "pipe", stderr: "pipe" },
    );
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    expect((await readdir(output, { recursive: true })).sort()).toEqual([
      "location",
      "location/v1",
      "location/v1/location_lingui.ts",
    ]);
    const source = await readFile(
      join(output, "location/v1/location_lingui.ts"),
      "utf8",
    );
    expect(source).toContain('import { msg } from "@lingui/core/macro";');
    expect(source).toContain(
      '["location.coordinates"]: msg({ id: "location.coordinates", message: "Coordinates must be within geographic bounds." }),',
    );
    expect(source).toContain(
      '["location.latitude"]: msg({ id: "location.latitude", message: "Latitude must be between -90 and 90 degrees." }),',
    );
    expect(source.match(/msg\(\{/g)).toHaveLength(2);
    expect(source).toContain("Object.hasOwn(validationMessages, ruleId)");
    expect(source).toContain(
      'export type LocationMessages = ValidationMessagesByType["location.v1.Location"]',
    );
    expect(source).toContain('"float.gte_lte"?: MessageDescriptor');
    expect(source).not.toContain('"float.gte"?: MessageDescriptor');
    expect(source).not.toContain('"float.lte"?: MessageDescriptor');

    await writeFile(
      join(output, "types.ts"),
      `
import { msg } from "@lingui/core/macro";
import type { DescMessage } from "@bufbuild/protobuf";
import type { LocationMessages } from "./location/v1/location_lingui.js";
import { createStandardSchemaInit } from "../../protovalidate-lingui/src/index.js";
declare const schema: DescMessage;
const messages = {
  latitude: { "float.gte_lte": msg\`Latitude is outside the range.\`, "location.latitude": msg\`Invalid latitude.\` },
  longitude: { "float.gte_lte": msg\`Invalid longitude.\` },
  $message: { "location.coordinates": msg\`Invalid coordinates.\` },
} satisfies LocationMessages;
createStandardSchemaInit(schema, { messages, failFast: true });
const badField = {
  // @ts-expect-error Unknown field.
  latitdue: {},
} satisfies LocationMessages;
const wrongRule = { latitude: {
  // @ts-expect-error String rule on a float field.
  "string.email": msg\`Invalid email.\`,
} } satisfies LocationMessages;
const inactiveRule = { latitude: {
  // @ts-expect-error Bounds are combined into float.gte_lte.
  "float.gte": msg\`Invalid latitude.\`,
} } satisfies LocationMessages;
const wrongValue = { latitude: {
  // @ts-expect-error Expected a Lingui descriptor.
  "float.gte_lte": "Invalid latitude.",
} } satisfies LocationMessages;
const wrongCustom = { longitude: {
  // @ts-expect-error This custom rule belongs to latitude.
  "location.latitude": msg\`Invalid latitude.\`,
} } satisfies LocationMessages;
const wrongMessage = { $message: {
  // @ts-expect-error This is a field-level rule.
  "location.latitude": msg\`Invalid latitude.\`,
} } satisfies LocationMessages;
`,
    );
    const typecheck = Bun.spawnSync(
      [
        join(root, "node_modules/.bin/tsc"),
        "--noEmit",
        "--skipLibCheck",
        "--strict",
        "--target",
        "ES2022",
        "--module",
        "NodeNext",
        "--moduleResolution",
        "NodeNext",
        join(output, "types.ts"),
      ],
      { cwd: root, stdout: "pipe", stderr: "pipe" },
    );
    expect(
      typecheck.exitCode,
      typecheck.stdout.toString() + typecheck.stderr.toString(),
    ).toBe(0);

    const descriptorPath = join(output, "location.binpb");
    const build = Bun.spawnSync(
      ["buf", "build", "--as-file-descriptor-set", "-o", descriptorPath],
      { cwd: root },
    );
    expect(build.exitCode, build.stderr.toString()).toBe(0);
    const registry = createFileRegistry(
      fromBinary(FileDescriptorSetSchema, await readFile(descriptorPath)),
    );
    const location = registry.getMessage("location.v1.Location")!;
    const range = msg`Latitude is outside the range.`;
    const schema = createStandardSchemaInit(location, {
      messages: { latitude: { "float.gte_lte": range } },
    });
    const validation = await schema["~standard"].validate({
      latitude: 100,
      longitude: 0,
    });
    expect(validation.issues).toContainEqual({
      message: range.id,
      path: ["latitude"],
    });
    expect(validation.issues).toContainEqual({
      message: "location.latitude",
      path: ["latitude"],
    });
    const i18n = setupI18n({
      locale: "en",
      messages: { en: { [range.id!]: "Latitude is outside the range." } },
    });
    expect(
      i18n._(
        validation.issues!.find((issue) => issue.message === range.id)!.message,
      ),
    ).toBe("Latitude is outside the range.");
  } finally {
    await rm(output, { recursive: true, force: true });
  }
}, 60_000);

test("generates built-in-only and recursive types from the actual rule annotations", async () => {
  const temporary = await mkdtemp(
    join(root, "packages/test-location/.plugin-test-"),
  );
  try {
    const input = join(temporary, "input");
    await mkdir(input);
    await writeFile(
      join(input, "buf.yaml"),
      "version: v2\nmodules:\n  - path: .\ndeps:\n  - buf.build/bufbuild/protovalidate\n",
    );
    await writeFile(
      join(input, "buf.lock"),
      await readFile(join(root, "buf.lock")),
    );
    await writeFile(
      join(input, "sample.proto"),
      `
syntax = "proto3";
package sample;
import "buf/validate/validate.proto";
message Sample {
  int64 reversed = 1 [(buf.validate.field).int64.gte = 9007199254740993, (buf.validate.field).int64.lt = 9007199254740992];
  string email_address = 2 [(buf.validate.field).string.email = true];
  repeated string tags = 3 [(buf.validate.field).repeated.items.string.min_len = 2];
  Sample child = 4;
  string display_name = 5 [json_name = "different", (buf.validate.field).string.min_len = 2];
  oneof contact {
    option (buf.validate.oneof).required = true;
    string constructor = 6 [(buf.validate.field).string.min_len = 2];
  }
}
`,
    );
    const result = Bun.spawnSync(
      [
        "buf",
        "generate",
        input,
        "--template",
        JSON.stringify({
          version: "v2",
          plugins: [
            {
              local: [
                "cargo",
                "run",
                "--quiet",
                "--manifest-path",
                join(root, "Cargo.toml"),
                "--package",
                "protoc-gen-protovalidate-lingui",
                "--",
              ],
              out: temporary,
            },
          ],
        }),
      ],
      { cwd: root, stdout: "pipe", stderr: "pipe" },
    );
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    const source = await readFile(join(temporary, "sample_lingui.ts"), "utf8");
    expect(source).not.toContain("msg({");
    expect(source).toContain('"int64.gte_lt_exclusive"?: MessageDescriptor');
    expect(source).not.toContain('"int64.gte_lt"?: MessageDescriptor');
    expect(source).toContain('"emailAddress"?: {');
    expect(source).toContain('"string.email_empty"?: MessageDescriptor');
    expect(source).toContain('"displayName"?: {');
    expect(source).not.toContain('"different"?: {');
    expect(source).toContain('"constructor$"?: {');
    expect(source).toContain(
      '"contact"?: {\n      "required"?: MessageDescriptor;',
    );
    expect(source).toContain(
      '"$fields"?: ValidationMessagesByType["sample.Sample"]',
    );
    await writeFile(
      join(temporary, "types.ts"),
      `
import { msg } from "@lingui/core/macro";
import type { SampleMessages } from "./sample_lingui.js";
const messages = {
  reversed: { "int64.gte_lt_exclusive": msg\`Out of range.\` },
  child: { $fields: { child: { $fields: { displayName: { "string.min_len": msg\`Too short.\` } } } } },
  tags: { "string.min_len": msg\`Tag is too short.\` },
  constructor$: { "string.min_len": msg\`Too short.\` },
  contact: { required: msg\`Choose a contact.\` },
} satisfies SampleMessages;
const badNested = { child: { $fields: {
  // @ts-expect-error Nested fields are checked too.
  unknown: {},
} } } satisfies SampleMessages;
`,
    );
    const typecheck = Bun.spawnSync(
      [
        join(root, "node_modules/.bin/tsc"),
        "--noEmit",
        "--skipLibCheck",
        "--strict",
        "--target",
        "ES2022",
        "--module",
        "NodeNext",
        "--moduleResolution",
        "NodeNext",
        join(temporary, "types.ts"),
      ],
      { cwd: root, stdout: "pipe", stderr: "pipe" },
    );
    expect(
      typecheck.exitCode,
      typecheck.stdout.toString() + typecheck.stderr.toString(),
    ).toBe(0);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}, 60_000);
