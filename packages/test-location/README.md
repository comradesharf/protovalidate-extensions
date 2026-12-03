# Location plugin integration test

Run `pnpm --filter @protovalidate-extensions/test-location test` from the repository root, or run the workspace suite with `pnpm test`.

Requires Rust/Cargo and the native `buf` CLI on `PATH`. Install the workspace dependencies with `pnpm install`. Buf must be able to resolve the dependencies pinned in `buf.lock` (from its cache or the registry).

The test runs the Rust plugin through Buf against `proto/location/v1/location.proto`, using the real Protovalidate descriptors. It checks custom CEL extraction, exact override types (including TypeScript rejection cases), and validation with an automatically generated Lingui message ID. Output goes into a temporary directory and is removed after the test.

## Shared validation messages

`src/i18n/validation-messages.ts` declares the location schema's built-in range message (`float.gte_lte`). The three adapter error messages are provided by `@protovalidate-extensions/protovalidate-lingui/messages`; see that package's README for including its published descriptors in extraction. Add declarations here when the schema introduces other built-in rule IDs. Custom CEL messages come from the plugin-generated files.

Include both local directories in your application's Lingui catalog sources, alongside the adapter messages file:

```ts
catalogs: [
  {
    path: "<rootDir>/src/locales/{locale}/messages",
    include: ["<rootDir>/src", "<rootDir>/generated"],
  },
],
```

With Lingui's CLI and macro compiler configured in the consuming application, run `lingui extract` and `lingui compile`, then load the compiled catalogs. Translate adapter issues with `i18n._(issue.message)`. Importing or merging the exported collections is unnecessary for extraction. Run `pnpm typecheck` to check the shared descriptors' types.

## Typed overrides

`src/i18n/location-messages.ts` uses `satisfies LocationMessages` from the plugin-generated `generated/location/v1/location_lingui.ts`. Both range messages use `msg` without handwritten translation IDs. Pass `locationMessages` as the `messages` option to either adapter in an application configured to compile Lingui macros.

The root `buf.gen.yaml` runs both Protobuf-ES and the local Lingui plugin. The integration test invokes only the local plugin and builds descriptors with Buf, so it does not need to run the remote Protobuf-ES generator.
