---
name: protovalidate-lingui-tanstack-form-migration
description: Upgrade an existing protovalidate-lingui TanStack Form integration from mutation-bearing submit validators and onSubmit server errors to async onSubmit handlers and onServer errors. Use for consumers of the older package integration; use the general migration skill for replacing manual decoding or unrelated validation adapters.
---

# Migrate the TanStack submission integration

Preserve the application's existing framework, mutation tools, validation rules, request shape, translations, and success actions. The new integration runs mutations in async `onSubmit`, registers server errors under TanStack's built-in `onServer`, and uses a boundary helper to preserve failed-submission status and retries.

## Inspect the installed contract

Read the installed package exports, declarations, peer dependencies, and README. Verify the chosen TanStack entry point exports `rejectWithFormErrors`, `submitWithFormErrors`, and `isValidationIssue`; a newer source checkout or skill does not prove an older installed package supports them. Upgrade the package with the application's package manager only as needed for this migration. Do not guess a minimum release number or upgrade unrelated dependencies. Keep React Form and Form Core compatible; this integration is tested on React Form and Form Core 1.33.6, not alpha APIs.

Find mutations inside `validators.onSubmitAsync`, returned `toFormErrors`/`toTanStackFormErrors` results, success-only submit handlers, server renderers using `errorMap.onSubmit`, and application-owned retry cleanup. Distinguish genuine local submit validators from server-error plumbing. Preserve intentional authentication, cancellation, transport retry, and other application error branches.

## Move mutation side effects into the handler

For ConnectRPC, use the combined entry point:

```ts
import {
  toFormErrors,
  rejectWithFormErrors,
  submitWithFormErrors,
  getFormIssues,
} from "@protovalidate-extensions/protovalidate-lingui/connect/tanstack-form";

const form = useForm({
  defaultValues,
  validators: { onChange: schema }, // Retain the application's local validators.
  onSubmit: async ({ value, formApi }) => {
    try {
      await mutation.mutateAsync(value);
    } catch (error) {
      // Keep intentional application error branches before conversion.
      rejectWithFormErrors(formApi, toFormErrors(error, options));
    }
    await navigate({ to: ".." }); // Existing success-only behavior.
  },
});
```

Remove the old mutation-bearing async validator; retain any genuine validation it also performed as validation-only logic. Keep the mutation exactly once per attempt. Preserve mutation results needed by success callbacks. Scope the catch to the mutation so navigation or programming errors do not become validation fallbacks. Keep existing descriptor, message overrides, fallback IDs, and message-rule routing options. Standard Schema does not transform TanStack's stored initializer into a protobuf message.

Without ConnectRPC, use `toTanStackFormErrors` with normalized issues from `/tanstack-form`, then pass that result to `rejectWithFormErrors`. Do not add a transport dependency solely for this migration.

## Preserve annotated destinations

Check the generated request descriptor for `violation_path` options before carrying over manual path rewrites. Both Standard Schema and the server adapters apply these routes. Keep explicit server-only `mapMessageViolation` decisions. A returned mapping takes precedence and selects message scope. Return `undefined` for rules that should follow the schema. Keep the original override scope even when a violation reaches several controls.

## Migrate error state and the submission boundary

`rejectWithFormErrors(formApi, errors)` applies grouped field/form errors to `onServer` and throws a private failure signal. This lets TanStack leave `isSubmitSuccessful` false. Do not catch and swallow that signal inside `onSubmit`.

Keep or introduce `submitWithFormErrors(form, optionalMeta)` at the form boundary, retaining event prevention and submit metadata. It clears only its own prior server issues, coalesces simultaneous calls, and consumes the current form attempt's private signal. Unexpected exceptions still reject; retain the application's normal boundary error handling. Direct `form.handleSubmit()` rejects even handled server failures.

Move server form selectors and any server-specific field selectors from `errorMap.onSubmit` to `errorMap.onServer`. Do not globally replace `onSubmit`: local submit validators and the submission callback keep that name. When the installed entry point exports `getFormIssues`, replace manual server form filtering with `getFormIssues(state)`. Pass the form state or its `{ errorMap, fieldMeta }` slices. Preserve the existing summary scope. Add `includeClient: true` for client form errors and `includeFields: true` for both client and server field errors. See [the summary example](../protovalidate-lingui-tanstack-form/SKILL.md#choose-a-form-error-summary).

For a server-only field renderer or an older install without the summary helper, import `isValidationIssue` and narrow server arrays directly.

```ts
function serverIssues(value: unknown) {
  return Array.isArray(value) ? value.filter(isValidationIssue) : [];
}
// serverIssues(form.state.errorMap.onServer)
// serverIssues(field.state.meta.errorMap.onServer)
```

Translate each retained `issue.message` with the active Lingui instance during rendering. Standard Schema client issues can lack `target` and will not pass this server guard; keep their existing renderer and other custom error paths. When rendering server errors separately, avoid displaying them twice through aggregate `meta.errors`.

Remove obsolete application-owned server cleanup when the helper replaces it; preserve unrelated cleanup. Disable submission while `isSubmitting || isValidating`, rather than relying solely on `!canSubmit`, which can block unchanged-value retries. Do not reset values, clear every error slot, or enable submission of invalid client values to force a retry. TanStack can clear `onServer` errors on edits or subsequent validation; this integration does not add persistence beyond that lifecycle.

Pass the React `useForm` result directly to `submitWithFormErrors` and the callback's `formApi` directly to `rejectWithFormErrors`. The adapter identifies both through their shared store; no consumer wrapper, identity cast, or dummy validator is needed. Private signal ownership references stay out of serialization so TanStack Devtools can serialize submission failures. Only the current form attempt's signal is consumed.

## Verify the migrated consumer

Typecheck the actual form without dummy submit validators or casts. Verify:

- Client-invalid input and explicit `validate("submit")` never invoke the mutation.
- Server field, form, and fallback issues use `onServer`; handled failures leave submission unsuccessful and stop success actions.
- For a multi-target rule, each bound control receives the same ID. Retry clears every stale adapter issue while preserving unrelated errors.
- An unchanged-value retry works, replacement failures remove obsolete adapter errors, and corrected input can succeed.
- Simultaneous helper calls send one mutation; submit metadata and unrelated validation remain intact.
- Unexpected and success-callback errors reach the application's normal error boundary.
- An actual React `useForm` consumer handles the extended/core identity difference, Devtools submission payloads serialize, and signals from another form or attempt still reject.
- The summary shows each pathless client issue once when enabled and retains server fallbacks. Field issues appear in the summary only when requested.
- Stored issue IDs retranslate after locale changes without another request.

Use the consumer's existing test tools and mocked/disposable transport. For broader manual mapping changes, see [the general migration skill](../protovalidate-lingui-migration/SKILL.md); for complete wiring, see [the integration skill](../protovalidate-lingui-tanstack-form/SKILL.md).
