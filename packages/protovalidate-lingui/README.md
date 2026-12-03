# @protovalidate-extensions/protovalidate-lingui

[Standard Schema](https://standardschema.dev/schema) adapters for Protovalidate that return Lingui message IDs in `issue.message`. Translation happens in your UI, so existing errors can follow locale changes without revalidation.

## Installation

```sh
pnpm add @protovalidate-extensions/protovalidate-lingui @bufbuild/protovalidate @bufbuild/protobuf
# In applications that render translations:
pnpm add @lingui/core
```

Use Protobuf-ES message descriptors generated from `.proto` files with `buf.validate` annotations. This package does not generate descriptors or add validation rules, and does not require Lingui at runtime.

## Agent skill

The npm package bundles the `protovalidate-lingui` usage skill under `skills/protovalidate-lingui/`. It covers schema adapters, typed message overrides, and Lingui extraction.

With pnpm 12.11 or later, install the package normally, then run `pnpm approve` and select its skill. To persist that choice explicitly, merge these settings into the consuming project's `pnpm-workspace.yaml`:

```yaml
permissions:
  "@protovalidate-extensions/protovalidate-lingui":
    skills: [protovalidate-lingui]
skills:
  dirs:
    - .agents/skills
```

Subsequent installs link the approved skill automatically. See [pnpm agent skills](https://pnpm.io/agent-skills). Other package managers still install the bundled files; copy `node_modules/@protovalidate-extensions/protovalidate-lingui/skills/protovalidate-lingui` into your agent's skill directory and refresh the copy when updating the package.

## Validate and translate

```ts
import { create } from "@bufbuild/protobuf";
import { i18n } from "@lingui/core";
import { createStandardSchema } from "@protovalidate-extensions/protovalidate-lingui";
import { UserSchema } from "./gen/user_pb.js";

const schema = createStandardSchema(UserSchema);
const result = await schema["~standard"].validate(
  create(UserSchema, { displayName: "A" }),
);

if (result.issues) {
  for (const issue of result.issues) {
    // issue: { message: "string.min_len", path: ["displayName"] }
    console.log(issue.path, i18n._(issue.message));
  }
} else {
  console.log(result.value);
}
```

Pass `schema` to any Standard Schema V1 consumer. Consumers display raw IDs unless your UI translates them. In React, use the active instance from `useLingui()` so rendering updates when the locale changes.

## Validate an initializer

Use `createStandardSchemaInit` when a consumer supplies a Protobuf initializer instead of a complete message. Its inferred input allows omitted fields and does not require `$typeName`; its output is a complete, validated Protobuf message.

```ts
import {
  createStandardSchemaInit,
  type StandardSchemaV1,
} from "@protovalidate-extensions/protovalidate-lingui";
import { UserSchema } from "./gen/user_pb.js";

const schema = createStandardSchemaInit(UserSchema, { failFast: true });
type Input = StandardSchemaV1.InferInput<typeof schema>;
type Output = StandardSchemaV1.InferOutput<typeof schema>;

const input: Input = { displayName: "Alice" };
const result = await schema["~standard"].validate(input);
```

Both factories return the same issue IDs and paths and accept the same validator and message override options.

## Override messages with generated types

Run `protoc-gen-protovalidate-lingui` alongside your Protobuf-ES plugin in `buf.gen.yaml`:

```yaml
plugins:
  # Keep your existing Protobuf-ES plugin here.
  - local: [cargo, run, --quiet, --package, protoc-gen-protovalidate-lingui, --]
    out: generated
```

The Cargo command above runs from this repository. Consumers who install the binary can use `local: protoc-gen-protovalidate-lingui` instead.

For each source schema, the plugin generates a `_lingui.ts` module containing custom CEL message descriptors and an override type for each declared message. For example, `location/v1/location.proto` produces `location/v1/location_lingui.ts` with `LocationMessages`:

```ts
import { msg } from "@lingui/core/macro";
import type { LocationMessages } from "./generated/location/v1/location_lingui.js";

const messages = {
  latitude: {
    "float.gte_lte": msg`Latitude must be between -90 and 90 degrees.`,
  },
  longitude: {
    "float.gte_lte": msg`Longitude must be between -180 and 180 degrees.`,
  },
  $message: {
    "location.coordinates": msg`Please check the coordinates.`,
  },
} satisfies LocationMessages;

const schema = createStandardSchemaInit(LocationSchema, { messages });
// createStandardSchema accepts the same options.
```

Use `satisfies` (or annotate the variable with the generated type) to reject unknown fields, incorrect rule IDs, and plain strings where a Lingui descriptor is expected. The adapter alone cannot infer validation annotations from Protobuf-ES's message types. `msg` generates the translation ID automatically; the rule keys remain the IDs reported by Protovalidate.

The types use JavaScript field names and include declared custom CEL IDs, including rules that produce dynamic messages. Built-in keys come from the predefined rule annotations in the compiled schema, plus native required, enum, and Any rules. Numeric and timestamp/duration range bounds are combined into their reported rule IDs, including reversed ranges. A predefined annotation can declare several conditional IDs (for example, `string.email` and `string.email_empty`); these are both valid override keys. Regenerate after editing validation annotations.

For nested messages, put the child's overrides inside its field's `$fields` property. Recursive message types are supported:

```ts
const messages = {
  address: {
    required: msg`Please provide an address.`,
    $fields: {
      city: { "string.min_len": msg`Please enter a city name.` },
      $message: { "address.valid": msg`Please check the address.` },
    },
  },
} satisfies CustomerMessages;
```

List item and map key/value rules share their parent field's rule mapping; nested message elements use `$fields`. Overrides apply across all indices/keys. Oneof member rules use the member's JavaScript name, while a required oneof uses the group name. Reserved property names (`constructor`, `toString`, `toJSON`, and `valueOf`) use a `$` suffix in override keys, including oneof members. Well-known types use their field-level rule mappings rather than `$fields`.

An override changes only the returned `issue.message` to the descriptor's ID. It preserves validation behavior and issue paths. Unmapped violations keep their original IDs. Translation still happens at render time with `i18n._(issue.message)`, so locale changes do not require revalidation. Use static messages: descriptor interpolation values are not carried in Standard Schema issues. Adapter errors continue using the shared `protovalidate.*` IDs.

## Message IDs

For validation violations without overrides, `issue.message` is exactly `violation.ruleId`: for example, `required`, `string.min_len`, or your custom CEL rule ID. It never contains the rule's English error text.

Adapter errors also use stable IDs:

| Condition                                 | Message ID                        |
| ----------------------------------------- | --------------------------------- |
| Input is null or is not an object         | `protovalidate.expected_object`   |
| A validation rule cannot be compiled      | `protovalidate.compilation_error` |
| A validation rule fails during evaluation | `protovalidate.runtime_error`     |

Define translations for these IDs and the rule IDs used by your schemas. Dynamic IDs are not automatically extracted by Lingui; add catalog entries explicitly or declare static messages with matching explicit IDs in your application's extraction sources. Load and compile the catalogs with your normal Lingui workflow.

Only the ID and field path are returned. English fallback text, rule parameters, and interpolation values are not included. Use translations that do not need those values, such as “Please enter a longer value” for `string.min_len`.

## Register messages for extraction

The package provides the three adapter error descriptors through a dedicated entry point:

```ts
import { adapterMessages } from "@protovalidate-extensions/protovalidate-lingui/messages";
```

These are plain descriptors marked with `/* i18n */` for extraction. They require no macro compilation and have no runtime imports. The main package entry point does not import them or depend on Lingui. If you need an English fallback before catalogs are loaded, find the descriptor by `issue.message` and pass it to `i18n._(descriptor)`.

Include the published messages file explicitly in your application's Lingui catalog sources, along with your own built-in rule messages and plugin-generated custom CEL messages:

```ts
import { fileURLToPath } from "node:url";

const adapterMessagesPath = fileURLToPath(
  import.meta.resolve("@protovalidate-extensions/protovalidate-lingui/messages"),
);

// Within your existing lingui.config.ts configuration:
catalogs: [
  {
    path: "<rootDir>/src/locales/{locale}/messages",
    include: ["<rootDir>/src", "<rootDir>/generated", adapterMessagesPath],
    // Override the default node_modules exclusion for the explicitly included file.
    exclude: [],
  },
],
```

Importing `adapterMessages` alone or calling `i18n._(issue.message)` does not discover dynamic IDs. The extractor must scan the file containing the declarations. Keep the `include` paths narrow when overriding exclusions.

Built-in validation rules are schema-specific and are not included in `adapterMessages`. Declare their messages in your application, for example:

```ts
// src/i18n/validation-messages.ts
import { msg } from "@lingui/core/macro";

export const validationMessages = [
  msg({ id: "required", message: "This field is required." }),
  msg({ id: "string.min_len", message: "Please enter a longer value." }),
];
```

The Protobuf plugin generates descriptors for custom CEL rules with static messages. Add declarations for any other rule IDs your schemas can return. Messages declared using `msg` require your application's normal Lingui macro setup.

Then extract, translate, compile, and load the catalogs with your normal Lingui workflow:

```sh
pnpm exec lingui extract
# Add translations to the extracted catalogs before compiling.
pnpm exec lingui compile
```

After loading the compiled catalog for the active locale, translate issues with `i18n._(issue.message)`. You do not need to merge the exported message collections. See Lingui's [message extraction](https://lingui.dev/guides/message-extraction) and [configuration](https://lingui.dev/ref/conf) documentation.

## Options and types

Both `createStandardSchema` and `createStandardSchemaInit` accept `SchemaOptions`, which extends Protovalidate `ValidatorOptions` with `messages`. Validator options include `failFast`, `registry`, and `regexMatch`. Keep schema instances around to reuse the underlying validator cache. There is no `i18n` instance or translation callback in the adapter options.

`createStandardSchema` infers `MessageShape` input; `createStandardSchemaInit` infers `MessageInitShape` input. Both infer `MessageValidType` output, including stronger required-field types when generated with Protobuf-ES valid types. The package exports `StandardSchemaV1`, `ValidatorOptions`, `SchemaOptions`, and `MessageOverrides` types. The adapters supply Protobuf defaults during construction; they do not parse Protobuf JSON. Malformed message construction can throw.

Issue paths use JavaScript field names, numeric list indices, map keys, and `[oneofName, "value"]` for oneof member fields. Message-level issues omit the path.
