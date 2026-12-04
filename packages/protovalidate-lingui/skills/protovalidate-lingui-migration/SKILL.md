---
name: protovalidate-lingui-migration
description: Migrate existing TypeScript validation and manual server-error mapping to @protovalidate-extensions/protovalidate-lingui, preserving application behavior, Lingui messages, and form submission retries. Use for replacing ad hoc ConnectRPC/TanStack Form error handling, not unrelated framework or schema migrations.
---

# Migrate Protovalidate Lingui integrations

Replace application-owned error decoding and path traversal with the package adapters. Preserve the existing form library, mutation, navigation, validation rules, translations, and unrelated error handling.

## Inspect the installed contract

Read the installed package's exports, declarations, peer dependencies, and README. An older published version may lack `/connect/tanstack-form`, `toFormErrors`, or `submitWithFormErrors`; do not assume the source checkout's version number proves these exports exist. Upgrade only as needed for the requested migration and use the application's package manager.

Locate the request's Protobuf-ES descriptor, generated message override type, default-value type, validators, submit handler, field/form error rendering, and Lingui catalog sources. Identify manual `findDetails`, proto-name switches, path joining, `setFieldMeta`/`setErrorMap`, translated error strings, and submit-button guards. Distinguish validation handling from intentional authentication, authorization, or cancellation behavior before replacing a catch block.

## Replace the manual mapping

For a TanStack Form using ConnectRPC, import the combined optional integration:

```ts
import {
  toFormErrors,
  submitWithFormErrors,
} from "@protovalidate-extensions/protovalidate-lingui/connect/tanstack-form";

// In validators.onSubmitAsync, keep the application's mutation:
onSubmitAsync: async ({ value }) => {
  try {
    await mutation.mutateAsync(value);
    return undefined;
  } catch (error) {
    return toFormErrors(error, {
      schema: CreateProjectRequestSchema,
      messages,
      fallback: submitErrorMessage,
    });
  }
};
```

`fallback` must be a nonempty translation ID or static Lingui descriptor, not `i18n._(...)` or `t` output. Keep special application error branches where needed; the converter otherwise produces a fallback for non-validation failures.

Use `createStandardSchemaInit(RequestSchema, { messages })` for plain initializers. Explicitly type default values as `MessageInitShape<typeof RequestSchema>` or the schema's inferred input so TanStack and Standard Schema agree on the input type. Keep existing compatible client validators. A Standard Schema's validated output does not replace TanStack's stored initializer; construct a protobuf message explicitly if the mutation needs one.

Move success-only navigation to `onSubmit` when using this submission pattern. Remove the mutation from its former submit handler so it runs once per attempt. `onSubmitAsync` also runs on explicit submit validation; avoid adding additional calls that validate by executing the mutation.

## Preserve routing decisions and translations

Replace hardcoded message-rule switches with `mapMessageViolation`:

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

Use actual application rule IDs. Destinations are relative initializer paths; the package retains nested message, list-index, and map-key prefixes. Do not reconstruct them or infer a field from ID spelling or English messages. Returning `undefined` keeps a message rule at form level. Preserve wording through the existing generated `...Messages` type and scoped `$message`/`$fields` overrides.

Change renderers from a single translated string to arrays of issue objects. Translate each `issue.message` through the active `useLingui()` instance during rendering. Preserve every violation per field. Render server form errors from `state.errorMap.onSubmit`; they are issue arrays. Existing custom validators may return other error types, so preserve appropriate handling for those types rather than assuming all application errors have `.message`.

## Migrate the submission boundary

Replace the DOM handler's `form.handleSubmit()` call with `submitWithFormErrors(form)`, retaining `preventDefault` and the application's event handling. Pass existing submit metadata as the optional second argument.

TanStack v1 can stop a retry on stale server field errors before its async validator runs. The helper clears this integration's previous submit issues, preserves unrelated validators, and coalesces concurrent helper calls. Disable the submit button while `isSubmitting || isValidating`; an unconditional `!canSubmit` guard can prevent unchanged-value retries. Do not clear all errors or reset the form to force a retry.

The helper tracks original issue objects within one package instance. It does not manage serialized errors, transport retries, mutation cancellation, or server idempotency. Preserve existing policies for those concerns.

## Verify the migration

Typecheck the actual form and exercise: client-invalid input without a mutation; server field and form failures; multiple violations on one field; unchanged-value retry after field/fallback errors; corrected-value success with navigation once; and preservation of other validators. Switch locale with stored errors and confirm they retranslate without a request or revalidation.

Use canonical binary `buf.validate.Violations` details in transport tests. Missing/malformed details, unknown fields, and non-validation failures must leave a visible fallback. Unmapped nonempty rule IDs remain IDs and need catalog entries. Unrepresentable TanStack map keys and map-key violations appear at form level; do not restore guessed field paths to hide this limitation.
