---
name: protovalidate-lingui-connectrpc
description: Decode or troubleshoot canonical buf.validate.Violations details in ConnectRPC failures using @protovalidate-extensions/protovalidate-lingui, including declarative violation paths, message overrides, and fallbacks. Use for this package's transport integration; add TanStack handling only when the application uses it.
---

# Protovalidate Lingui with ConnectRPC

Separate decoding from form-library binding. Use canonical validation details and Protobuf-ES descriptors; avoid ad hoc JSON decoders, English-message parsing, and manual path traversal.

## Match the installed API and transport

Inspect the installed package's exports, declarations, peer versions, and README. The Connect integration is an optional peer dependency; the root Standard Schema adapter does not import it. Verify `/connect` exists before relying on a source checkout's new API.

The decoder processes `Code.InvalidArgument` errors containing `buf.validate.Violations`, using the canonical schema from `@bufbuild/protovalidate/gen/buf/validate/validate_pb.js`. It accepts caught `unknown` failures and produces issues or the required form fallback. Do not treat another status code as validation simply because it carries a detail with a familiar type name.

`google.rpc.BadRequest`, legacy display-path strings, and plain application JSON errors do not satisfy this contract. When the server's payload differs, establish whether changing that contract is in scope; otherwise retain explicit fallback handling.

## Choose the consumer layer

Without TanStack Form:

```ts
import { connectErrorToIssues } from "@protovalidate-extensions/protovalidate-lingui/connect";

const issues = connectErrorToIssues(error, {
  schema: CreateProjectRequestSchema,
  messages,
  fallback: submitErrorMessage,
});
```

For TanStack Form, use `toFormErrors(error, options)` from `/connect/tanstack-form` instead. Call `rejectWithFormErrors(formApi, toFormErrors(error, options))` in the mutation catch inside async `onSubmit`. That entry point also exports `submitWithFormErrors` for retries and handled failure signals. Use `getFormIssues(state)` from the same entry point to display server form issues, including the fallback. Server errors are registered under `onServer`; mutations do not belong in validators. See [the TanStack integration skill](../protovalidate-lingui-tanstack-form/SKILL.md), or [the migration skill](../protovalidate-lingui-tanstack-form-migration/SKILL.md) for older consumers. For already decoded canonical violation arrays, use `violationsToIssues` from `/violations`; do not manufacture a ConnectError solely to call the decoder.

Options require the request's descriptor and a fallback translation ID or static descriptor with a nonempty `id`. Reuse client-side `messages` checked with the generated request override type. Conversion returns IDs and never evaluates the request's rules again. Translate with the active Lingui instance during rendering, not in the catch handler.

## Keep the canonical server detail

When implementing a TypeScript Connect server already using Protovalidate, attach the actual validation result rather than rebuilding violations from English text:

```ts
import { Code, ConnectError } from "@connectrpc/connect";
import { violationsToProto } from "@bufbuild/protovalidate";

// Inside the existing validation-result branch:
if (result.kind === "invalid") {
  const [value, desc] = violationsToProto(result.violations);
  throw new ConnectError("Validation failed", Code.InvalidArgument, undefined, [
    { desc, value },
  ]);
}
```

For Rust or another server language, preserve its validation library and existing Connect stack. Send the same canonical `buf.validate.Violations` detail with structured field elements, rule IDs, and the correct status. Do not introduce a JavaScript validator or another validation pass into an existing backend.

Existing unannotated schemas keep their behavior. For declarative routes, run the Lingui plugin to check the mappings and regenerate Protobuf-ES descriptors with custom options intact. Keep canonical server details unchanged. The client resolves routes without a server-side Lingui dependency.

## Interpret paths and route message rules

The package resolves canonical `field.elements` against the descriptor, using field numbers when present and proto names when absent. It checks conflicting names/types and collection subscripts, then emits Protobuf-ES initializer names. JSON names are not wire-path aliases. Preserve numeric list indices and exact decimal map-key strings, including 64-bit keys. Oneof members bind through the group's `.value` shape.

For shared CEL routes, import `protovalidate/lingui/v1/options.proto` from the adapter’s `proto` directory. Put `(protovalidate.lingui.v1.field).violation_path` on the declaring field or `(protovalidate.lingui.v1.message).violation_path` on the declaring message. Match the original `rule_id` and supply relative protobuf names in `paths`. A field rule on `user` targeting `email` and a request rule targeting `user.email` reach the same control through different override scopes.

Reserve `mapMessageViolation` for intentional server overrides or server-only message rules. For example, a server-only availability check can target the display name.

```ts
mapMessageViolation: ({ messageType, ruleId }) => {
  if (
    messageType === CreateProjectRequestSchema.typeName &&
    ruleId === "project.name_available"
  ) {
    return { fields: [["displayName"]] };
  }
  return undefined;
};
```

The callback receives the message descriptor and instance path. Its destinations are relative initializer paths; the adapter applies enclosing list indices and map keys. Match actual message types and IDs rather than inferring fields from ID spelling or human-readable messages. A returned mapping takes precedence and selects message scope. Returning `undefined` allows declarative routing, then default placement. An invalid explicit destination uses the fallback.

Nested message rules resolve their original `$fields.$message` override before routing. Canonical details can leave a field CEL rule and a child message CEL rule with the same ID indistinguishable. Use distinct IDs when annotating. Unresolved collisions use the form fallback. Callback exceptions propagate.

## Preserve fallback behavior

- Known overrides return descriptor IDs; other nonempty rule IDs remain unchanged and need catalog entries.
- Missing/empty rule IDs, unknown fields, incompatible paths/subscripts, empty or malformed details, and non-validation failures leave visible form fallbacks.
- Every canonical detail is considered; unrelated detail types are ignored. Usable siblings survive malformed validation data, with a fallback alongside them.
- Multiple violations and their order within each field/form list are retained. Do not replace arrays with a last-error-wins dictionary.
- Map-key violations stay form-level. TanStack cannot safely encode empty map keys, path delimiters, or prototype-traversal segments; the integration promotes those issues to the form with the structured path retained.
- Singular scalar wrappers use unwrapped initializer fields. Internal protobuf paths inside `Struct` fields use fallback because their initializer is a JSON object.

Do not expose `ConnectError.message`, `rawMessage`, a violation's English text, or a pretranslated fallback as the validation message. Existing special application policies for authentication or cancellation can run before conversion; the package itself falls back for those failures.

## Verify the contract

Use real canonical messages serialized with Protobuf-ES in transport tests. Exercise incoming binary and outgoing in-process details, multiple matching details, malformed and unrelated details, wrong status codes, absent IDs, unknown fields/rules, and large integer map keys. Compare local and wire-round-tripped issue IDs and paths for the same invalid request. Confirm retained issues retranslate after a locale switch. For TanStack consumers, also verify an unchanged-value retry through `submitWithFormErrors` and success-only navigation.
