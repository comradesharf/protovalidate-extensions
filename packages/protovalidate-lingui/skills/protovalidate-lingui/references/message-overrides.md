# Generated message overrides

Use the companion Rust plugin `protoc-gen-protovalidate-lingui` when precise override keys are needed. The npm adapter does not bundle this executable. Check the consumer's existing generation setup and installed binary before adding tooling.

## Generate from the same schemas

Append the local plugin to the existing `buf.gen.yaml`, preserving the Protobuf-ES plugin and its options:

```yaml
version: v2
plugins:
  # Existing Protobuf-ES plugin remains here.
  - local: protoc-gen-protovalidate-lingui
    out: generated
```

Inside the protovalidate-extensions Rust workspace, the local command can instead be `[cargo, run, --quiet, --package, protoc-gen-protovalidate-lingui, --]`. Do not use that workspace-specific command in an unrelated consumer repository. The plugin has no configuration parameters. Its output follows source-relative paths: `location/v1/location.proto` becomes `location/v1/location_lingui.ts`.

Regenerate Protobuf-ES bindings and override types from the same proto revision. The companion plugin implements the Protoc request/response protocol, so the source schemas can also be used by other generators; its JavaScript override types target this adapter and Protobuf-ES field names.

## Configure a typed override

Use the generated alias with `satisfies`, or annotate the override variable explicitly. The adapter's general `messages` option alone cannot infer rule annotations from Protobuf-ES types.

```ts
import { msg } from "@lingui/core/macro";
import { createStandardSchemaInit } from "@protovalidate-extensions/protovalidate-lingui";
import { LocationSchema } from "./generated/location/v1/location_pb.js";
import type { LocationMessages } from "./generated/location/v1/location_lingui.js";

const messages = {
  latitude: {
    "float.gte_lte": msg`Latitude must be between -90 and 90 degrees.`,
  },
  $message: {
    "location.coordinates": msg`Please check the coordinates.`,
  },
} satisfies LocationMessages;

const schema = createStandardSchemaInit(LocationSchema, { messages });
```

Adapt field names and rule keys to the generated type rather than assuming the example's rules exist. `createStandardSchema` accepts the same configuration. `msg` and `defineMessage` automatically generate translation IDs when no explicit ID is supplied. Rule keys such as `float.gte_lte` are Protovalidate IDs; the adapter replaces the returned issue ID with the descriptor's translation ID. Invalid/missing descriptor IDs fall back to the original rule ID.

Combined bounds can report one combined ID instead of separate `gte` and `lte` IDs. The plugin accounts for numeric and timestamp/duration ranges, including reversed ranges, without losing 64-bit integer precision. Built-in IDs come from declared predefined rule annotations plus native rules; a predefined annotation can expose several conditional IDs, such as `string.email` and `string.email_empty`.

Custom CEL IDs belong to their declaring fields or `$message`. The plugin emits extractable descriptors for static custom CEL messages and exposes custom IDs in override types when CEL produces runtime-only text. It generates types even for messages whose rules have no static catalog text. Nested message aliases join proto nesting names with `_`; `ValidationMessagesByType` indexes definitions by fully qualified Protobuf message name.

## Overrides for routed violations

Keep overrides at the declaration even when [violation paths](violation-paths.md) redirect issues. For a field CEL rule `names` on `user` targeting `first_name` and `last_name`, use one `messages.user.names` descriptor. Both controls receive its ID. Use the original CEL ID in `rule_id` even when Lingui generates a different ID.

## Nested and collection rules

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

- `$message` targets message-level rules at the current scope.
- `$fields` enters a nested message's overrides. Recursive message types are supported.
- List item and map key/value rule IDs share the containing field's mapping. The override applies to all indices/keys. Nested message elements use `$fields`.
- Oneof members use their member field names, even though their returned issue paths point through the group and `value`. Required-oneof rules use the group name.
- Reserved properties `constructor`, `toString`, `toJSON`, and `valueOf` have a `$` suffix in override keys, including oneof members.
- Well-known types use field-level mappings instead of `$fields`.

An override changes only the translation ID, not validation behavior or paths. Unmapped rules retain their original IDs. `messages` does not override the adapter's `protovalidate.*` errors; include the package's shared descriptors in extraction for those.

Use static descriptors. Standard Schema issues do not carry descriptor interpolation values or rule parameters. Keep translation in the rendering layer, and keep override declarations and generated custom messages within the application's extraction sources.
