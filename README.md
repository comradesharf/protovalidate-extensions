# Protovalidate extensions

Validate Protobuf messages through [Standard Schema](https://standardschema.dev/schema) and translate validation errors with [Lingui](https://lingui.dev).

| Package or plugin                                                                 | Purpose                                                                                             |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| [`@protovalidate-extensions/protovalidate-lingui`](packages/protovalidate-lingui) | TypeScript validation adapters that return translation IDs in `issue.message`.                      |
| [`protoc-gen-protovalidate-lingui`](packages/protoc-gen-protovalidate-lingui)     | Rust Protoc/Buf plugin that extracts custom CEL messages and generates types for message overrides. |

The npm adapter works with Protobuf-ES descriptors. The Lingui plugin runs alongside the Protobuf-ES generator; it does not generate your Protobuf message types or execute validation.

## Install

In your TypeScript application:

```sh
pnpm add @protovalidate-extensions/protovalidate-lingui @bufbuild/protobuf @bufbuild/protovalidate @lingui/core
```

Install the companion generator separately if you want extracted custom messages or schema-specific override types. From a checkout of this repository, with Rust/Cargo installed:

```sh
cargo install --locked --path packages/protoc-gen-protovalidate-lingui
```

Alternatively, install its source directly from GitHub:

```sh
cargo install --locked \
  --git https://github.com/comradesharf/protovalidate-extensions \
  protoc-gen-protovalidate-lingui
```

For reproducible builds, pin the Git installation with `--rev <commit>`. Ensure Cargo's binary directory is on `PATH`, and install the native [Buf CLI](https://buf.build/docs/cli/). The npm package does not include the Rust executable.

## Define validation rules

Here is a location schema with built-in bounds and a custom message-level CEL rule:

```proto
// proto/location/v1/location.proto
edition = "2024";

package location.v1;

import "buf/validate/validate.proto";

message Location {
  option (buf.validate.message).cel = {
    id: "location.coordinates"
    message: "Coordinates must be within geographic bounds."
    expression: "this.latitude >= -90 && this.latitude <= 90 && this.longitude >= -180 && this.longitude <= 180"
  };

  float latitude = 1 [
    (buf.validate.field).float.gte = -90,
    (buf.validate.field).float.lte = 90
  ];
  float longitude = 2 [
    (buf.validate.field).float.gte = -180,
    (buf.validate.field).float.lte = 180
  ];
}
```

Declare the Protovalidate dependency in `buf.yaml`:

```yaml
version: v2
modules:
  - path: proto
deps:
  - buf.build/bufbuild/protovalidate
```

## Generate Protobuf types and Lingui messages

Configure both generators in your application's `buf.gen.yaml`:

```yaml
version: v2
clean: true
inputs:
  - directory: proto
plugins:
  - remote: buf.build/bufbuild/es:v2.17.0
    out: src/generated
    include_imports: true
    opt:
      - target=ts
  - local: protoc-gen-protovalidate-lingui
    out: src/generated
```

Then resolve schema dependencies and generate:

```sh
buf dep update
buf generate
```

Commit `buf.lock` to pin schema dependencies. Buf runs Protobuf-ES remotely and the installed Lingui plugin locally. The Lingui plugin accepts no options and writes source-relative output paths.

For the example above, the generators produce:

```text
src/generated/location/v1/
├── location_pb.ts       # Location, LocationSchema
└── location_lingui.ts   # validationMessages, getValidationMessage, LocationMessages
```

The Lingui module contains static `msg({ id, message })` declarations for custom CEL rules and an override type for each message. Types are generated even when there are no static custom messages. Rules whose CEL expression returns runtime-only text have no extractable default message.

Run `cargo buf generate` in this repository to generate into [test-location](packages/test-location). The wrapper builds a Docker image containing Buf and the local Rust plugin, then runs generation inside that container. Only Cargo and Docker are required on the host; native Buf and plugin installation are unnecessary. Docker caches the plugin build until its sources or dependencies change. If you prefer native Buf, first install the plugin with `cargo install --path packages/protoc-gen-protovalidate-lingui`, then run `buf generate`.

## Validate and translate

Use `createStandardSchemaInit` for plain form values that omit Protobuf's `$typeName`:

```ts
// src/location-validation.ts
import { i18n } from "@lingui/core";
import { createStandardSchemaInit } from "@protovalidate-extensions/protovalidate-lingui";
import { LocationSchema } from "./generated/location/v1/location_pb.js";

const schema = createStandardSchemaInit(LocationSchema);
const result = await schema["~standard"].validate({
  latitude: 100,
  longitude: 0,
});

if (result.issues) {
  for (const issue of result.issues) {
    // A latitude bounds violation uses "float.gte_lte" and path ["latitude"].
    console.log(issue.path, i18n._(issue.message));
  }
} else {
  // A constructed, validated Protobuf message, including defaults.
  console.log(result.value);
}
```

Use `createStandardSchema` when the inferred input should be a complete Protobuf message:

```ts
import { create } from "@bufbuild/protobuf";
import { createStandardSchema } from "@protovalidate-extensions/protovalidate-lingui";
import { LocationSchema } from "./generated/location/v1/location_pb.js";

const schema = createStandardSchema(LocationSchema, { failFast: true });
const result = await schema["~standard"].validate(
  create(LocationSchema, { latitude: 3.14, longitude: 101.69 }),
);
```

Both adapters work with Standard Schema V1 consumers and accept the same validator and message override options. Keep schema instances around to reuse validator caches. Translate issues when rendering, after loading your compiled Lingui catalogs. In React, use the active instance from `useLingui()` so existing errors follow locale changes without revalidation.

## Customize messages with generated types

For structured server errors, see the adapter’s [ConnectRPC and TanStack Form integration](packages/protovalidate-lingui/README.md#connectrpc-errors-in-tanstack-form), including message routing, locale changes, and submission retries.

Keep the built-in validation rules and override their displayed messages with Lingui descriptors:

```ts
import { msg } from "@lingui/core/macro";
import { createStandardSchemaInit } from "@protovalidate-extensions/protovalidate-lingui";
import { LocationSchema } from "./generated/location/v1/location_pb.js";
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
```

`msg` generates translation IDs automatically. Rule keys such as `float.gte_lte` still identify the Protovalidate violation being overridden. The adapter returns the selected descriptor's ID in `issue.message`; continue rendering with `i18n._(issue.message)`.

Use `satisfies LocationMessages` or an explicit type annotation to check field names, rule IDs, and descriptor values. The adapter's general `messages` option alone cannot infer validation annotations. A pair of `gte`/`lte` bounds reports the combined `float.gte_lte` ID; regenerate the types after editing rules.

Use `$message` for message-level rules and `$fields` for a nested message's overrides. List and map overrides apply across all indices or keys. See the [package documentation](packages/protovalidate-lingui/README.md#override-messages-with-generated-types) for nested examples and naming details.

## Extract and load translations

There are three sources of catalog entries:

| Source                                                    | What it covers                                                                                                                   |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Application `msg` declarations                            | Field-specific overrides and any unmapped built-in rules.                                                                        |
| Generated `*_lingui.ts` files                             | Custom CEL rules with static messages.                                                                                           |
| `@protovalidate-extensions/protovalidate-lingui/messages` | The three adapter errors: `protovalidate.expected_object`, `protovalidate.compilation_error`, and `protovalidate.runtime_error`. |

Include all three in your existing Lingui configuration. For an ESM configuration:

```ts
// lingui.config.ts
import { fileURLToPath } from "node:url";

const adapterMessagesPath = fileURLToPath(
  import.meta
    .resolve("@protovalidate-extensions/protovalidate-lingui/messages"),
);

export default {
  locales: ["en", "ms"],
  sourceLocale: "en",
  catalogs: [
    {
      path: "<rootDir>/src/locales/{locale}/messages",
      include: ["<rootDir>/src", adapterMessagesPath],
      // Allow the explicitly included package file through node_modules filtering.
      exclude: [],
    },
  ],
};
```

This example generates into `src/generated`, which is covered by `src`. If your output directory is elsewhere, include it separately. Keep include paths narrow when overriding exclusions.

An import or `i18n._(issue.message)` does not discover dynamic IDs; Lingui must scan the declarations. Unmapped built-in rules need explicit catalog entries, for example:

```ts
import { msg } from "@lingui/core/macro";

export const rangeMessage = msg({
  id: "float.gte_lte",
  message: "Enter a value within the allowed range.",
});
```

With Lingui's CLI and macro compiler configured in your application:

```sh
pnpm exec lingui extract
# Translate the extracted entries.
pnpm exec lingui compile
```

Load the compiled catalogs and activate the desired locale using your application's Lingui setup. The shared `adapterMessages` entry point contains plain descriptors marked for extraction and needs no macro compilation. Application overrides and generated custom messages use macros and need your normal Lingui transform. Import generated override types with `import type`.

## Agent skills

The npm package includes [skills for general usage, migration, TanStack Form, and ConnectRPC](packages/protovalidate-lingui/README.md#agent-skills). With pnpm 12.11 or later, install the package and run `pnpm approve` to enable the skills you need. For a persisted consumer configuration:

```yaml
# pnpm-workspace.yaml
permissions:
  "@protovalidate-extensions/protovalidate-lingui":
    skills:
      - protovalidate-lingui
      - protovalidate-lingui-migration
      - protovalidate-lingui-tanstack-form
      - protovalidate-lingui-connectrpc
skills:
  dirs:
    - .agents/skills
```

Other package managers install the bundled skill files too; copy the desired folders from `node_modules/@protovalidate-extensions/protovalidate-lingui/skills/` into your agent's skill directory and refresh them when updating the package.

## Development

From this repository, use pnpm/Bun, the Rust toolchain in `rust-toolchain.toml`, and native Buf:

```sh
pnpm install
pnpm build
pnpm typecheck
pnpm test
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
buf lint
```

The [test-location integration tests](packages/test-location/test/plugin.test.ts) invoke the local Rust plugin through Buf, check generated override types with TypeScript, and validate message overrides. They require cached or reachable Buf schema dependencies, but do not run the remote Protobuf-ES generator.

## Releases

GitHub Actions uses [Release Please](https://github.com/googleapis/release-please) to maintain one release PR, one changelog, and one version for the npm adapter and native plugin. The first release is `1.0.0`; subsequent versions come from Conventional Commits:

| Commit                           | Version bump              |
| -------------------------------- | ------------------------- |
| `fix: correct validation paths`  | Patch (`1.0.0` → `1.0.1`) |
| `feat: add a validation adapter` | Minor (`1.0.0` → `1.1.0`) |
| `feat!: change the adapter API`  | Major (`1.0.0` → `2.0.0`) |

Use these messages for squash-merged PR titles, or for individual commits when merging without squashing. Routine `chore:` and `docs:` commits do not normally trigger a release.

After a push to `main`, [release.yml](.github/workflows/release.yml) runs the checks and opens or updates the release PR. Merge that PR when ready. The next workflow run creates the `vX.Y.Z` GitHub release, publishes `@protovalidate-extensions/protovalidate-lingui` to npm, and attaches plugin archives plus `SHA256SUMS` to the same release. No manual version edits or tags are needed.

Release Please updates the root `package.json`, adapter `package.json`, Cargo workspace version, and local package entries in `Cargo.lock`. The root npm project and `test-location` stay private, and the Buf development helper is not published. The empty `.release-please-manifest.json` is intentional: nothing has been released yet. Release Please populates it with the first release PR.

### One-time setup

1. Push this checkout to `comradesharf/protovalidate-extensions` on GitHub, using `main` as the default branch. Commit the release setup with a Conventional Commit such as `feat: automate releases` so Release Please can propose the initial release.
2. In GitHub **Settings → Actions → General → Workflow permissions**, enable **Allow GitHub Actions to create and approve pull requests**.
3. Create the `protovalidate-extensions` npm organization if needed, and ensure your npm account can publish to it. For the first publication through Actions, add a granular npm publishing token as the repository Actions secret `NPM_TOKEN`, with the required publishing access and permission to bypass 2FA for automation.
4. After the package exists, configure an [npm trusted publisher](https://docs.npmjs.com/trusted-publishers/) with owner `comradesharf`, repository `protovalidate-extensions`, and workflow filename `release.yml`. Leave the environment field empty; this workflow does not use a GitHub environment. Then remove `NPM_TOKEN` to use token-free OIDC publishing.

The default GitHub token can create release PRs, but its PR events do not start other workflows. Checks still run on the merged commit before releasing. If branch protection requires CI on release PRs, provide an Actions secret named `RELEASE_PLEASE_TOKEN` containing a GitHub App installation token or fine-grained PAT with repository Contents, Pull requests, and Issues write access. The workflow uses that token when present. Alternatively, manually run the CI workflow on the release PR branch.

### Plugin downloads

The release contains macOS ARM64 and Intel, Linux ARM64 and x86-64, and Windows x86-64 binaries. Linux offers both `*-unknown-linux-gnu` binaries (Ubuntu 24.04, glibc 2.39 or newer) and static `*-unknown-linux-musl` binaries for Alpine containers. macOS and Linux use `.tar.gz`; Windows uses `.zip`. Each archive contains the executable at its root. Download the archive for your platform, verify it against `SHA256SUMS`, and extract it into a directory on `PATH`.

For an Alpine-based Buf Docker image, replace the Rust build stage and its `COPY` with a release download:

```dockerfile
ARG PROTOVALIDATE_LINGUI_VERSION=1.0.0
ARG TARGETARCH

RUN set -eu; \
    case "${TARGETARCH}" in \
        amd64) LINGUI_TARGET="x86_64-unknown-linux-musl" ;; \
        arm64) LINGUI_TARGET="aarch64-unknown-linux-musl" ;; \
        *) echo "Unsupported architecture: ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    curl --fail --location --silent --show-error \
        "https://github.com/comradesharf/protovalidate-extensions/releases/download/v${PROTOVALIDATE_LINGUI_VERSION}/protoc-gen-protovalidate-lingui-${PROTOVALIDATE_LINGUI_VERSION}-${LINGUI_TARGET}.tar.gz" \
        --output /tmp/protovalidate-lingui.tar.gz; \
    tar -xzf /tmp/protovalidate-lingui.tar.gz -C /usr/local/bin protoc-gen-protovalidate-lingui; \
    chmod +x /usr/local/bin/protoc-gen-protovalidate-lingui; \
    rm /tmp/protovalidate-lingui.tar.gz
```

This snippet runs after installing `curl` in the final stage. The musl assets become available when a release containing this workflow change is published; earlier releases are not rebuilt automatically.

Publishing runs in the same workflow as Release Please because tags created with the default GitHub token do not trigger another workflow. If publishing or an asset upload fails after a release is created, use **Re-run failed jobs** on that workflow run to retain its release outputs. Re-running the entire workflow does not recreate an already-created release.
