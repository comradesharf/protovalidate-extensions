# @protovalidate-extensions/protovalidate-lingui

[Standard Schema](https://standardschema.dev/schema) adapters for Protovalidate that return Lingui message IDs in `issue.message`. Translation happens in your UI, so existing errors can follow locale changes without revalidation.

## Installation

```sh
pnpm add @protovalidate-extensions/protovalidate-lingui @bufbuild/protovalidate @bufbuild/protobuf
# In applications that render translations:
pnpm add @lingui/core
```

Use Protobuf-ES message descriptors generated from `.proto` files with `buf.validate` annotations. This package does not generate descriptors or add validation rules, and does not require Lingui at runtime.

## Agent skills

The npm package bundles five skills under `skills/`:

| Skill                                                                                                        | Use                                                                                   |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| [protovalidate-lingui](skills/protovalidate-lingui/SKILL.md)                                                 | Standard Schema, declarative CEL paths, typed overrides, and Lingui extraction        |
| [protovalidate-lingui-migration](skills/protovalidate-lingui-migration/SKILL.md)                             | Replace existing manual validation/error mapping while preserving submission behavior |
| [protovalidate-lingui-tanstack-form](skills/protovalidate-lingui-tanstack-form/SKILL.md)                     | Bind controls, render issues, and handle submission retries                           |
| [protovalidate-lingui-tanstack-form-migration](skills/protovalidate-lingui-tanstack-form-migration/SKILL.md) | Upgrade the previous submit-validator integration to async submit handlers            |
| [protovalidate-lingui-connectrpc](skills/protovalidate-lingui-connectrpc/SKILL.md)                           | Send and decode canonical validation details with explicit fallbacks                  |

With pnpm 12.11 or later, install the package normally, then run `pnpm approve` and select the skills you need. To persist that choice explicitly, merge these settings into the consuming project's `pnpm-workspace.yaml`:

```yaml
permissions:
  "@protovalidate-extensions/protovalidate-lingui":
    skills:
      - protovalidate-lingui
      - protovalidate-lingui-migration
      - protovalidate-lingui-tanstack-form
      - protovalidate-lingui-tanstack-form-migration
      - protovalidate-lingui-connectrpc
skills:
  dirs:
    - .agents/skills
```

Enable only the entries needed by your application. Subsequent installs link the approved skills automatically. See [pnpm agent skills](https://pnpm.io/agent-skills). Other package managers still install the bundled files; copy the desired folders from `node_modules/@protovalidate-extensions/protovalidate-lingui/skills/` into your agent's skill directory and refresh them when updating the package.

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

## Route CEL violations to fields

Import `protovalidate/lingui/v1/options.proto` from the npm package's `proto` directory. With protoc, add `-I node_modules/@protovalidate-extensions/protovalidate-lingui/proto` and generate Protobuf-ES code for the options file alongside your schemas. With Buf, copy the versioned package into your module, preserving the import path.

```sh
mkdir -p proto/protovalidate/lingui/v1
cp node_modules/@protovalidate-extensions/protovalidate-lingui/proto/protovalidate/lingui/v1/options.proto proto/protovalidate/lingui/v1/
```

Keep request-specific rules on the request. Each mapping references a CEL ID at the same declaration and lists one or more relative protobuf field paths.

```proto
import "buf/validate/validate.proto";
import "protovalidate/lingui/v1/options.proto";

message UpdateUserRequest {
  User user = 1 [
    (buf.validate.field).required = true,
    (buf.validate.field).cel = {
      id: "update_user_email"
      message: "Enter a valid email address."
      expression: "!has(this.email) || this.email.isEmail()"
    },
    (protovalidate.lingui.v1.field).violation_path = {
      rule_id: "update_user_email"
      paths: ["email"]
    },
    (buf.validate.field).cel = {
      id: "names"
      message: "Provide both names."
      expression: "this.first_name == '' || this.last_name != ''"
    },
    (protovalidate.lingui.v1.field).violation_path = {
      rule_id: "names"
      paths: ["first_name", "last_name"]
    }
  ];
}
```

Regenerate Protobuf-ES and Lingui modules. Both Standard Schema adapters now produce `{ message: "update_user_email", path: ["user", "email"] }` for an invalid email. TanStack Form binds this to `name="user.email"`. A missing user still fails `required` at `user`. The names rule produces two independent issues at `user.firstName` and `user.lastName`. Both use the same ID, including any override from `messages.user.names`. Translate that ID at render time as usual.

For a message CEL rule, start at the message instance. For example, inside a request with a `user` field:

```proto
option (buf.validate.message).cel = {
  id: "check_email"
  message: "Check the email address."
  expression: "!has(this.user) || this.user.email.isEmail()"
};
option (protovalidate.lingui.v1.message).violation_path = {
  rule_id: "check_email"
  paths: ["user.email"]
};
```

Use protobuf names such as `address.postal_code`. The adapter resolves local names and oneof initializer paths through descriptors. A path may end at a collection, but intermediate fields must be singular messages. For `repeated.items.cel` or `map.values.cel`, put the field option on the collection and start the path at the selected item or value. The original index or key stays in the prefix. Mapping `email` on item 2 of `users` yields `users[2].email`. Collection-wide rules and map keys cannot select a child this way.

The Lingui plugin checks rule scope, ambiguous IDs, missing or duplicate targets and invalid traversal. It emits the same static catalogs and override types. The runtime caches the paths from Protobuf-ES descriptors, so preserve custom options when generating those descriptors. Existing unannotated schemas and generated Lingui modules need no migration.

On the server adapters, a result from `mapMessageViolation` takes priority and explicitly selects message scope. Return `undefined` to use the annotation, then the usual unmapped behavior. To migrate an existing callback, add the annotation, regenerate and remove the matching callback branch. Standard Schema uses annotations directly. Avoid sharing a rule ID between a field and its child message at the same path. Canonical server details cannot reliably distinguish those scopes, so unresolved collisions use the form fallback.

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

## ConnectRPC errors in TanStack Form

The optional integrations decode `Code.InvalidArgument` errors containing canonical `buf.validate.Violations` details. They return translation IDs and preserve every violation, including multiple violations for one field. No server English text is displayed and no validation rules are evaluated again.

```sh
pnpm add @connectrpc/connect@^2.3.0 @tanstack/react-form@^1.33.6
```

Connect and `@tanstack/form-core` are optional peers. React Form supplies Form Core; use matching TanStack versions. The main entry point needs neither integration installed and has no Lingui runtime dependency.

```tsx
import type { MessageInitShape } from "@bufbuild/protobuf";
import { useForm } from "@tanstack/react-form";
import { useLingui } from "@lingui/react";
import { msg } from "@lingui/core/macro";
import { createStandardSchemaInit } from "@protovalidate-extensions/protovalidate-lingui";
import {
  toFormErrors,
  rejectWithFormErrors,
  submitWithFormErrors,
  getFormIssues,
} from "@protovalidate-extensions/protovalidate-lingui/connect/tanstack-form";

const defaultValues: MessageInitShape<typeof CreateProjectRequestSchema> = {
  displayName: "",
};
const submitErrorMessage = msg`We couldn't save the project. Please try again.`;
const schema = createStandardSchemaInit(CreateProjectRequestSchema, {
  messages,
});

// Inside the component, with the application's defaultValues, mutation and navigate:
const { i18n } = useLingui();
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
          mapMessageViolation: ({ messageType, ruleId }) => {
            if (
              messageType === CreateProjectRequestSchema.typeName &&
              ruleId === "project.name_available"
            ) {
              return { fields: [["displayName"]] };
            }
            return undefined;
          },
        }),
      );
    }
    await navigate({ to: ".." });
  },
});

return (
  <form
    onSubmit={(event) => {
      event.preventDefault();
      event.stopPropagation();
      void submitWithFormErrors(form);
    }}
  >
    <form.Field name="displayName">
      {(field) => (
        <>
          <input
            value={field.state.value}
            onChange={(event) => field.handleChange(event.target.value)}
            onBlur={field.handleBlur}
          />
          {field.state.meta.errors.map((issue, index) => (
            <p key={index}>{i18n._(issue.message)}</p>
          ))}
        </>
      )}
    </form.Field>
    <form.Subscribe
      selector={(state) => [state.errorMap, state.fieldMeta] as const}
    >
      {([errorMap, fieldMeta]) =>
        getFormIssues({ errorMap, fieldMeta }, { includeClient: true }).map(
          (issue, index) => (
            <p role="alert" key={index}>
              {i18n._(issue.message)}
            </p>
          ),
        )
      }
    </form.Subscribe>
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
);
```

Keep `messages` checked with the existing generated `CreateProjectRequestMessages` type. `fallback` is required: pass a nonempty translation ID or a static Lingui descriptor with an ID. Do not translate it before conversion. Existing errors, including fallbacks, follow locale changes when rendered through the active `useLingui()` instance. The fallback descriptor and any unknown rule IDs still need normal Lingui extraction/catalog setup.

`toFormErrors` returns `{ fields, form? }`. `fields` is always present because TanStack v1 uses that property to recognize a form/field error result. Field values and `form` are arrays of `ValidationIssue` objects with `message` (an ID), optional initializer `path`, and `target`. Field names follow `MessageInitShape`: nested names such as `project.displayName`, arrays such as `members[2].emailAddress`, maps such as `labels.home.displayName`, and oneof members such as `contact.value`. The `target` describes the normalized issue; a field issue can also appear in `form` when TanStack cannot represent its path.

Use `submitWithFormErrors(form)` as the submission handler. On TanStack Form v1 (tested with React Form and Form Core 1.33.6), stale server field errors can block `handleSubmit()` before the submit handler runs, even when values are unchanged. The helper removes only this integration's previous `onServer` issues, preserves other validators' errors, and then lets TanStack validate the new attempt. It coalesces simultaneous helper calls and accepts the form's optional submit metadata as a second argument. Do not disable retry solely because `canSubmit` is false; disable while submission/validation is pending. The helper tracks the original issue objects in memory; it does not restore or clear serialized errors across processes or different copies of this integration.

Keep the mutation in async `onSubmit`, with success-only work after its narrowly scoped mutation catch. `rejectWithFormErrors(formApi, errors)` writes the grouped errors to TanStack's built-in `onServer` slot and throws a private failure signal. TanStack then leaves `isSubmitSuccessful` false; `submitWithFormErrors` consumes only that form's signal for the current attempt. Unexpected errors, including navigation failures, still reject and need the application's normal error handling at the submission boundary. Direct `handleSubmit()` rejects even handled server failures, so use the helper. Validation alone never executes the mutation.

Pass React's returned `useForm` object directly to `submitWithFormErrors` and the callback's `formApi` directly to `rejectWithFormErrors`, as shown above. They share a store even though they are different objects; the adapter uses that store for ownership, retry cleanup, and coalescing. Its private signal keeps store and attempt references out of serialization, so TanStack Devtools can serialize submission events without circular references. Signals from another form or attempt still reject.

`onServer` exists in Form Core 1.33.5; no server validator is required. The adapter handles its imperative setter typing. Use `getFormIssues(state)` for normalized server form issues. Set `includeClient: true` to add client form issues, including Standard Schema issues without a field path. Set `includeFields: true` to append both client and server field issues regardless of `includeClient`. Both options default to false. The example renders field issues separately, so it leaves `includeFields` off. TanStack's native validation may clear server errors on edits or later validation.

Standard Schema does not transform TanStack's stored values: the mutation receives the initializer, even though the schema's successful result is a complete protobuf message. Build a message explicitly if your mutation requires one. The helper prevents concurrent calls through itself; application/server idempotency remains appropriate for uncertain network outcomes. Transport cancellation, mutation retry policy, and edits during an in-flight request remain application concerns.

### Message rules and fallback policy

Message-level rules remain form errors unless explicitly mapped. Descriptor annotations identify nested message CEL rules and message-oneof rules. `mapMessageViolation` is also called at message-valued locations so callers can explicitly register a server-only message rule absent from the client descriptor. Match both `messageType` and `ruleId`; nothing is inferred from rule-ID spelling or English text.

Routing destinations are arrays of **relative initializer path segments**. A violation at `members[2]` mapped to `["displayName"]` becomes `members[2].displayName`; callers do not traverse the original path. Return several destinations to show the same issue on several fields. Message overrides resolve in their original `$message` scope before routing. An empty or invalid destination list uses the form fallback. The callback is application code; exceptions from it propagate as configuration/programming errors.

A field CEL rule and its child message CEL rule can share both location and ID. Canonical details cannot distinguish them. Without explicit routing, that ambiguity uses the form fallback. Avoid such collisions in schemas where possible.

| Condition                                                                                             | Result                                                     |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Known path and rule override                                                                          | Override descriptor's ID                                   |
| Nonempty unknown/unmapped rule ID                                                                     | Original rule ID, never server English                     |
| Root/nested message rule                                                                              | Form issue, unless explicitly routed                       |
| Map-key violation                                                                                     | Form issue; initializer objects have no separate key field |
| Missing/empty rule ID, unknown field, conflicting descriptor names/types, invalid traversal/subscript | Form fallback                                              |
| Missing, empty, or malformed validation details                                                       | Form fallback                                              |
| Non-`InvalidArgument` Connect error or any non-Connect failure                                        | Form fallback                                              |
| Mixed usable and unusable violations/details                                                          | Usable issues plus a form fallback                         |

All canonical details are processed. Other detail types are ignored. Order and duplicates are preserved within each field/form list. Invalid `fallback` configuration throws a `TypeError` rather than silently treating a failed submission as successful.

Field numbers are authoritative when present; proto names are accepted when numbers are absent. JSON names and guessed camel-case names are never used to resolve wire paths. Repeated indices must fit JavaScript array indices. Integer map keys retain exact decimal strings, including signed/unsigned 64-bit keys; boolean keys use `"true"`/`"false"`.

TanStack's string path syntax cannot escape map keys containing `.`, `[` or `]`, or empty keys. These violations are promoted to `form` with their structured path retained. Prototype-traversal keys are promoted too. Do not render the structured path as a TanStack field name yourself.

Singular well-known wrapper values use their unwrapped initializer field (for example, `title`, rather than `title.value`). Internal protobuf paths inside `google.protobuf.Struct` fields use the form fallback: those fields have JSON object initializer shapes rather than a protobuf `fields` map.

The adapter does not carry interpolation values, rule parameters, or dynamic English messages. It expects protobuf initializer shapes, not custom UI models or Protobuf JSON. Recursive descriptors work at runtime; TanStack's `DeepKeys` types may require a finite application form type for recursive TypeScript message types.

### Lower-level integrations and generator boundary

| Import suffix            | Export                                                                                                       | Purpose                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `/violations`            | `violationsToIssues`, `isValidationIssue`                                                                    | Convert decoded canonical violation arrays with descriptors and message overrides |
| `/connect`               | `connectErrorToIssues`                                                                                       | Decode a caught Connect failure into normalized issues                            |
| `/tanstack-form`         | `toTanStackFormErrors`, `rejectWithFormErrors`, `submitWithFormErrors`, `getFormIssues`, `isValidationIssue` | Group normalized issues and handle submit retries without Connect                 |
| `/connect/tanstack-form` | `toFormErrors`, `rejectWithFormErrors`, `submitWithFormErrors`, `getFormIssues`, `isValidationIssue`         | Combined consumer API                                                             |

The root adapter and these normalizers share message resolution and initializer-path conversion. Server conversion uses descriptor reflection; it does not instantiate a validator or evaluate CEL. A strict path walker handles collection shape checks, proto2 field presence, index bounds and signed 64-bit map keys that the installed upstream path converter does not fully handle. The protoc plugin validates routing options during generation. No generated routing tables, Connect dependencies, or TanStack dependencies are added to generated modules.

### Migrating a manually mapped form

For an existing submit validator with manual mapping:

```ts
// Before: app-specific decoding/mapping, one translated string per field.
catch (error) {
  const violations = decodeValidationDetails(error);
  const nameError = violations.find((v) => v.fieldName === "display_name");
  return {
    fields: { displayName: nameError ? i18n._(nameError.ruleId) : undefined },
    form: nameError ? undefined : i18n._(submitErrorMessage),
  };
}

// After: inside async onSubmit, keep IDs and reject with structured errors.
catch (error) {
  rejectWithFormErrors(formApi, toFormErrors(error, {
    schema: CreateProjectRequestSchema,
    messages,
    fallback: submitErrorMessage,
  }));
}
```

Move the mutation from `validators.onSubmitAsync` into async `onSubmit`. Replace manual error mapping with `rejectWithFormErrors(formApi, toFormErrors(error, options))`, and keep success-only navigation after that mutation catch. Use `submitWithFormErrors(form)` at the DOM boundary. Render server form errors from `onServer`, retaining all issue message IDs and client-error renderers. Use protobuf annotations for shared routes and `mapMessageViolation` for explicit server overrides.

For existing users of the older package integration, follow the bundled [TanStack migration skill](skills/protovalidate-lingui-tanstack-form-migration/SKILL.md).

The server must send canonical `buf.validate.Violations` as structured error details. `google.rpc.BadRequest`, legacy display-path strings, and plain JSON application errors are not decoded by this integration and use the fallback.
