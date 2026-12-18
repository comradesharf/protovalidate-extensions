---
name: protovalidate-lingui-tanstack-form
description: Integrate @protovalidate-extensions/protovalidate-lingui with TanStack Form for client validation, declarative CEL field binding, structured server errors, form error summaries with `getFormIssues`, Lingui rendering, and submission retries. Use when wiring or troubleshooting this package's TanStack integration, not general TanStack Router or Query work.
---

# Protovalidate Lingui with TanStack Form

Use the root Standard Schema adapter for local validation and optional integration entry points for server issues. Keep the application's existing framework and mutation tools.

## Select the entry points and input type

Inspect the installed exports, declarations, README, and peer versions. The integration targets TanStack Form v1, with retry behavior tested against React Form and Form Core 1.33.6; do not apply alpha APIs or assume a newer checkout's exports exist in an older installation. Keep React Form and Form Core versions aligned with the application's dependency setup.

- Root: `createStandardSchemaInit` for initializer inputs, or `createStandardSchema` for complete protobuf messages.
- `/connect/tanstack-form`: `toFormErrors`, `rejectWithFormErrors`, `getFormIssues`, `isValidationIssue`, and `submitWithFormErrors` for caught ConnectRPC failures.
- `/tanstack-form`: `toTanStackFormErrors`, `rejectWithFormErrors`, `getFormIssues`, `isValidationIssue`, and `submitWithFormErrors` for already normalized issues, without requiring ConnectRPC.

ConnectRPC and Form Core are optional peers. Do not add React, TanStack Query, or ConnectRPC when the requested use does not require them. The core adapter needs no form-library integration dependency.

```ts
import type { MessageInitShape } from "@bufbuild/protobuf";
import { createStandardSchemaInit } from "@protovalidate-extensions/protovalidate-lingui";
import {
  toFormErrors,
  rejectWithFormErrors,
  getFormIssues,
  submitWithFormErrors,
} from "@protovalidate-extensions/protovalidate-lingui/connect/tanstack-form";

const schema = createStandardSchemaInit(CreateProjectRequestSchema, {
  messages,
});
const defaultValues: MessageInitShape<typeof CreateProjectRequestSchema> = {
  displayName: "",
};

const form = useForm({
  defaultValues,
  validators: {
    onChange: schema,
  },
  onSubmit: async ({ value, formApi }) => {
    try {
      await mutation.mutateAsync(value);
    } catch (error) {
      rejectWithFormErrors(
        formApi,
        toFormErrors(error, {
          schema: CreateProjectRequestSchema,
          messages,
          fallback: submitErrorMessage,
        }),
      );
    }
    await navigate({ to: ".." });
  },
});
```

The descriptor, messages, mutation, and navigation above are application values. Check `messages` against the generated request message override type. Keep the schema instance stable when its descriptor and options are stable.

TanStack keeps the original initializer even though a successful Standard Schema result contains a constructed protobuf message. Do not assume validation transforms form values. Recursive descriptors work at runtime, but recursive TypeScript messages may require a finite application form type to avoid TanStack `DeepKeys` expansion limits.

## Bind and render errors

The server adapter returns `{ fields, form? }`. Keep `fields` even for a form-only failure: TanStack v1 uses that property to recognize this error structure. Each populated value is an array of issues, with a translation ID in `message`, an optional structured initializer `path`, and a `target`.

Bind controls to Protobuf-ES initializer names: `displayName`, `members[2].emailAddress`, `labels.home.displayName`, and `contact.value` for a oneof member. A required oneof targets its group, such as `contact`. Do not use proto snake-case or JSON names to bind controls, and do not join structured paths yourself.

Use the active Lingui instance from `useLingui()` in the rendering component:

```tsx
{
  field.state.meta.errors.map((issue, index) => (
    <p key={index}>{i18n._(issue.message)}</p>
  ));
}
```

For server-only arrays, narrow an unknown value with `Array.isArray(value)` and `value.filter(isValidationIssue)`. The guard requires `target`; Standard Schema client issues can lack it, so preserve their renderer rather than filtering every error through this guard. No dummy submit validator or consumer cast is needed.

### Choose a form error summary

Both TanStack entry points export `getFormIssues(state, options)` and the `GetFormIssuesOptions` type. The helper returns `StandardSchemaV1.Issue[]` with untranslated messages. Choose the scope to match the UI.

| Options                                        | Issues shown                                           |
| ---------------------------------------------- | ------------------------------------------------------ |
| Omitted                                        | Server form issues, including fallbacks                |
| `{ includeClient: true }`                      | Server and client form issues                          |
| `{ includeFields: true }`                      | Server form issues plus client and server field issues |
| `{ includeClient: true, includeFields: true }` | All form and field issues                              |

Both flags default to false. In a React form component, use the application's `useFormContext()` and subscribe to the state slices the helper reads. This example leaves field messages beside their controls.

```tsx
import { useStore } from "@tanstack/react-form";

function FormSummary() {
  const form = useFormContext();
  const { i18n } = useLingui();
  const errorMap = useStore(form.store, (state) => state.errorMap);
  const fieldMeta = useStore(form.store, (state) => state.fieldMeta);
  const issues = getFormIssues(
    { errorMap, fieldMeta },
    { includeClient: true },
  );

  return (
    <div role="alert">
      {issues.map((issue, index) => (
        <p key={index}>{i18n._(issue.message)}</p>
      ))}
    </div>
  );
}
```

Use the helper once per summary. It reads pathless Standard Schema issues from the empty path and takes field issues from field metadata. Concatenating `state.errors` can repeat field messages. Keep custom rendering for strings and other errors outside the issue contract.

Do not translate inside validators or keep only the first violation. Override descriptors and fallback descriptors must have IDs; their interpolation values are not carried. Supply catalog entries and normal extraction/loading for every displayed ID.

## Handle submit retries

Use this DOM boundary with the application's form instance:

```tsx
<form
  onSubmit={(event) => {
    event.preventDefault();
    event.stopPropagation();
    void submitWithFormErrors(form);
  }}
>
  {/* Existing controls and translated field/form issues. */}
  <form.Subscribe
    selector={(state) => state.isSubmitting || state.isValidating}
  >
    {(pending) => (
      <button type="submit" disabled={pending}>
        Save
      </button>
    )}
  </form.Subscribe>
</form>
```

Retained server field errors can stop plain `handleSubmit()` before the submit handler runs again. The helper clears only its own previous `onServer` issue objects, preserves other validators, forwards optional submit metadata, and coalesces concurrent calls. Avoid disabling retry solely through `!canSubmit`, resetting values, or clearing unrelated error maps.

Keep the mutation in async `onSubmit` and success-only work after its mutation catch. Validation alone must never run mutations. `rejectWithFormErrors` uses TanStack's built-in `onServer` slot, then throws a private signal so TanStack records `isSubmitSuccessful: false`. `submitWithFormErrors` consumes only that form's signal for its current attempt. Unexpected exceptions, including navigation errors, still reject; retain the application's normal boundary error handling. Direct `handleSubmit()` also rejects handled server failures. TanStack may clear `onServer` errors during edits or later validation. The helper does not manage serialized error state, cancellation, mutations submitted outside it, or network idempotency.

Pass the React `useForm` result directly to `submitWithFormErrors` and the callback's `formApi` directly to `rejectWithFormErrors`. The adapter identifies both through their shared store; no consumer wrapper, identity cast, or dummy validator is needed. Private signal ownership references stay out of serialization so TanStack Devtools can serialize submission failures. Only the current form attempt's signal is consumed.

## Handle unbound errors explicitly

Use protobuf `violation_path` mappings for shared client and server CEL destinations. A field annotation on `user` with `paths: ["first_name", "last_name"]` binds independent issues to `user.firstName` and `user.lastName`. Keep the override at the original rule. Bind each control normally and let the adapters distribute the issues.

For `repeated.items.cel` on `users`, a relative `email` target preserves the selected indices, including `teams[1].users[2].email`. An aggregate `.all()` failure cannot identify the failing entries. Do not scan form values to guess indices.

Use `mapMessageViolation` for explicit server message routes. Match the message type and rule ID, then return relative initializer path arrays. A result takes precedence over annotations. Return `undefined` to allow the annotation and then default routing.

Render form issues: missing/malformed details and non-validation failures use the required fallback; unknown nonempty rule IDs retain their IDs. Message rules remain at form level unless mapped. Map-key violations and paths containing unrepresentable map keys also stay visible there. Do not force them onto a guessed control.

## Verify behavior

Typecheck the real form. Use an actual React `useForm` regression consumer; Core-only `FormApi` tests cannot reproduce the wrapper identity difference. Serialize Devtools submission payloads and check cross-form/attempt isolation. Test client-invalid values preventing mutation, multiple server issues per field, form/fallback display, nested and oneof bindings, unchanged-value retry, corrected-value success, duplicate submit coalescing, and unrelated validators remaining effective. Confirm locale changes update stored errors without revalidation or a new request. Use mocked/disposable transport responses appropriate to the application's test setup.

For an existing submit-validator integration, follow [the dedicated migration skill](../protovalidate-lingui-tanstack-form-migration/SKILL.md).
