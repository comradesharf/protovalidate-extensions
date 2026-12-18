---
name: protovalidate-lingui
description: Integrate @protovalidate-extensions/protovalidate-lingui into TypeScript applications and Standard Schema forms, including declarative violation_path mappings for CEL rules, Lingui extraction, translation, and generated message overrides. Use when installing or troubleshooting the core adapter and localization setup; dedicated integration skills cover manual error migration, TanStack submission handling, and ConnectRPC details.
---

# Protovalidate Lingui

Use the package as a Standard Schema V1 adapter for Protobuf-ES descriptors. Validation returns translation IDs; the UI translates them when rendering. Keep the application's existing package manager, form library, code generation, and Lingui setup.

## Match the installed API

Inspect the installed package's version, exports, declarations, and README before changing an integration. This skill ships with the package, but generated code and application dependencies can be from different versions. Do not assume a newer source checkout's API is present in a published version.

The npm package is `@protovalidate-extensions/protovalidate-lingui`, not the unscoped name. Install it with `@bufbuild/protobuf` and `@bufbuild/protovalidate` using the application's package manager. Add `@lingui/core` when the UI translates messages; choose compatible versions from the package's peer declarations and existing application setup.

Use generated Protobuf-ES `DescMessage` values from schemas containing `buf.validate` annotations. The adapter does not generate descriptors, add validation rules, or accept Prost/Buffa message objects. Its main runtime entry point does not require Lingui.

## Choose the adapter

- `createStandardSchema(MessageSchema, options?)`: the inferred input is a complete Protobuf `MessageShape`, including `$typeName`.
- `createStandardSchemaInit(MessageSchema, options?)`: the inferred input is `MessageInitShape`; prefer this for plain form values without `$typeName` and with omitted fields.

Both return a constructed, validated `MessageValidType` on success, supply Protobuf defaults, and preserve the same issue paths and IDs. Keep schema instances around to reuse validator caches. These adapters construct Protobuf messages; they do not parse Protobuf JSON, and malformed construction can throw.

```ts
import { createStandardSchemaInit } from "@protovalidate-extensions/protovalidate-lingui";
import { UserSchema } from "./generated/user_pb.js";

const schema = createStandardSchemaInit(UserSchema, { failFast: true });
const result = await schema["~standard"].validate({ displayName: "A" });

if (result.issues) {
  // Use the application's active Lingui instance in the rendering layer.
  const errors = result.issues.map((issue) => ({
    path: issue.path,
    message: i18n._(issue.message),
  }));
} else {
  const message = result.value;
}
```

Connect `schema` directly to the existing Standard Schema consumer. For input/output types, use the exported `StandardSchemaV1.InferInput<typeof schema>` and `InferOutput` types.

`SchemaOptions` extends Protovalidate `ValidatorOptions` with `messages`; options such as `failFast`, `registry`, and `regexMatch` pass through. Do not invent an `i18n` option or translation callback.

## Keep translations reactive

Translate `issue.message` at render time with the active Lingui instance. In React, obtain it through `useLingui()` so locale changes update existing errors without revalidation. Do not translate when creating the schema or cache translated error strings.

Unmapped validation issues use `violation.ruleId`. Overrides return the descriptor's ID. Issues carry no English fallback, bound values, or interpolation values. Use static messages for overrides; do not promise interpolation support.

For field-specific wording or automatically generated translation IDs, use `msg` descriptors and the plugin-generated override type. Read [references/message-overrides.md](references/message-overrides.md) when adding overrides or configuring generation. `msg`/`defineMessage` returns a descriptor; `t` returns a translated string and is not an override descriptor.

Issue paths use JavaScript field names, numeric list indices, and map keys. Oneof member paths use `[oneofName, "value"]`. Unmapped root message issues omit the path. Nested message issues retain their instance prefix. Preserve these paths when wiring the form UI.

## Route CEL violations

For a shared client and server destination, use the protobuf `violation_path` option at the rule declaration. Read [references/violation-paths.md](references/violation-paths.md) for setup, field and message examples, repeated items, maps and diagnostics. Preserve the original rule ID and override scope. Each target gets an independent issue with the same resolved ID. Both Standard Schema adapters apply the mappings automatically.

## Supply extractable catalogs

The package owns three adapter error IDs:

- `protovalidate.expected_object`
- `protovalidate.compilation_error`
- `protovalidate.runtime_error`

Their static descriptors are exported as `adapterMessages` from `@protovalidate-extensions/protovalidate-lingui/messages`. This separate entry point contains plain descriptors marked `/* i18n */`, with no runtime imports or macro compilation requirement.

Include the actual published messages file in Lingui extraction. An import alone and `i18n._(issue.message)` cannot discover dynamic IDs. In an ESM Lingui configuration, resolve the installed export:

```ts
import { fileURLToPath } from "node:url";

const adapterMessagesPath = fileURLToPath(
  import.meta
    .resolve("@protovalidate-extensions/protovalidate-lingui/messages"),
);

// Merge into the application's existing catalog configuration.
catalogs: [
  {
    path: "<rootDir>/src/locales/{locale}/messages",
    include: ["<rootDir>/src", "<rootDir>/generated", adapterMessagesPath],
    exclude: [],
  },
];
```

Lingui normally excludes `node_modules`. Override exclusions only with narrowly scoped include paths so the explicitly included descriptor file is scanned. Adapt the configuration to the application's module system and actual generated directory.

The shared adapter descriptors do not cover built-in validation rules. For unmapped rule IDs, declare static messages with matching explicit IDs in application sources, for example `msg({ id: "string.min_len", message: "Please enter a longer value." })`. Alternatively, use a generated typed override with `msg` and no explicit ID. The Protobuf plugin supplies static descriptors for custom CEL messages; runtime-only CEL text is not extractable.

Run the application's extraction, translation, compilation, and catalog loading workflow. Files containing `msg` need the application's Lingui macro compiler. Do not import the plugin's macro-bearing module at runtime merely to access its types; use `import type`.

## Verify the integration

Run appropriate application typechecks and tests. Exercise valid input, an actual invalid built-in or custom rule, and null input. Check the reported IDs against the loaded catalog and check that the field paths reach the right form controls. When overrides change, verify that switching locale re-renders the same stored issues correctly without validating again.

If errors show IDs, first inspect catalog inclusion, extraction exclusions, compiled catalog loading, and the active locale. A missing `messages` export or unknown `messages` option can indicate an older installed package. Incorrect override keys can indicate stale generated types or a combined rule ID such as `float.gte_lte`.
