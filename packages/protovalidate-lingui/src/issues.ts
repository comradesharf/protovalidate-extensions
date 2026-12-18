import {
  getOption,
  hasOption,
  type DescField,
  type DescMessage,
} from "@bufbuild/protobuf";
import { isWrapperDesc } from "@bufbuild/protobuf/wkt";
import { field, message } from "./gen/protovalidate/lingui/v1/options_pb.js";
import type { Path } from "@bufbuild/protobuf/reflect";
import type { StandardSchemaV1 } from "@standard-schema/spec";

/** Use the plugin-generated message type with `satisfies` for exact rule checks. */
export type MessageOverrides = Readonly<
  Record<string, Readonly<Record<string, unknown>> | undefined>
>;

function ownObject(
  value: unknown,
  key: string,
): Record<string, unknown> | undefined {
  if (
    typeof value !== "object" ||
    value === null ||
    !Object.hasOwn(value, key)
  ) {
    return undefined;
  }
  const child = (value as Record<string, unknown>)[key];
  return typeof child === "object" && child !== null
    ? (child as Record<string, unknown>)
    : undefined;
}

export function overrideId(
  violation: { field: Path; ruleId: string },
  messages?: MessageOverrides,
  messageScope = false,
): string {
  let scope: unknown = messages;
  let field: unknown;
  let first = true;
  for (const segment of violation.field) {
    if (segment.kind !== "field" && segment.kind !== "oneof") {
      continue;
    }
    if (!first) {
      scope = ownObject(field, "$fields");
    }
    first = false;
    // Escape reserved properties even for oneof members, where Protobuf-ES
    // keeps the unescaped name. Optional `constructor` keys conflict with
    // Object.constructor in TypeScript otherwise.
    const name = ["constructor", "toString", "toJSON", "valueOf"].includes(
      segment.localName,
    )
      ? `${segment.localName}$`
      : segment.localName;
    field = ownObject(scope, name);
  }
  const descriptor =
    violation.field.length === 0
      ? ownObject(ownObject(scope, "$message"), violation.ruleId)
      : ((!messageScope ? ownObject(field, violation.ruleId) : undefined) ??
        ownObject(
          ownObject(ownObject(field, "$fields"), "$message"),
          violation.ruleId,
        ));
  return typeof descriptor?.id === "string" && descriptor.id.length > 0
    ? descriptor.id
    : violation.ruleId;
}

export function initializerPath(fields: Path): (string | number)[] {
  const path = [];
  for (const segment of fields) {
    switch (segment.kind) {
      case "field":
        if (segment.oneof !== undefined) {
          path.push(segment.oneof.localName);
          path.push("value");
        } else {
          path.push(segment.localName);
        }
        continue;
      case "oneof":
        path.push(segment.localName);
        continue;
      case "list_sub":
        path.push(segment.index);
        continue;
      case "map_sub":
        const key = segment.key;
        if (typeof key === "string" || typeof key === "number") {
          path.push(key);
        } else {
          path.push(String(key));
        }
        continue;
      case "extension":
        // Extensions are represented as field names with brackets
        path.push(`[${segment.typeName}]`);
    }
  }
  return path;
}

type Source = { field: Path; ruleId: string };

type Scope = DescField | DescMessage;
type Target = (string | number)[];
const routes = new WeakMap<Scope, Map<string, Target[]>>();

// Compile relative paths once per declaration, never per collection instance.
function targets(scope: Scope, schema: DescMessage, id: string) {
  let byId = routes.get(scope);
  if (!byId) {
    const mappings =
      scope.kind === "field"
        ? hasOption(scope, field) && getOption(scope, field).violationPath
        : hasOption(scope, message) && getOption(scope, message).violationPath;
    byId = new Map();
    routes.set(scope, byId);
    if (mappings) {
      for (const mapping of mappings) {
        const paths = mapping.paths.map((name) =>
          initializerPath(relativePath(schema, name, scope)),
        );
        // Invalid or conflicting options from unchecked schemas stay unmapped.
        byId.set(
          mapping.ruleId,
          byId.has(mapping.ruleId) || paths.some((p) => !p.length) ? [] : paths,
        );
      }
    }
  }
  return byId.get(id);
}

function relativePath(schema: DescMessage, name: string, scope: Scope): Path {
  const path: Path = [];
  let parent: DescMessage | undefined = schema;
  let previous = scope.kind === "field" ? scope : undefined;
  for (const part of name.split(".")) {
    if (
      !parent ||
      (parent.typeName === "google.protobuf.Struct" &&
        previous &&
        previous.parent.typeName !== "google.protobuf.Value")
    ) {
      return [];
    }
    const target: DescField | undefined = parent.fields.find(
      (f) => f.name === part,
    );
    if (!target) {
      return [];
    }
    const unwrapped =
      previous?.fieldKind === "message" &&
      !previous.oneof &&
      isWrapperDesc(parent);
    if (!unwrapped) {
      path.push(target);
    }
    previous = target;
    parent = target.fieldKind === "message" ? target.message : undefined;
  }
  return path;
}

export function mappedIssues(
  scope: Scope | undefined,
  violation: Source,
  path: Target,
  messages?: MessageOverrides,
) {
  const schema = scope?.kind === "message" ? scope : scope?.message;
  if (!scope || !schema) {
    return;
  }
  const paths = targets(scope, schema, violation.ruleId);
  if (!paths?.length) {
    return;
  }
  const message = overrideId(violation, messages, scope.kind === "message");
  return paths.map((target) => ({
    message,
    path: [...path, ...target],
  }));
}

export function localIssues(
  root: DescMessage,
  violation: Source & { rule: Path; forKey: boolean },
  messages?: MessageOverrides,
): StandardSchemaV1.Issue[] {
  const end = violation.field.at(-1);
  const container =
    end?.kind === "list_sub" || end?.kind === "map_sub"
      ? violation.field.at(-2)
      : end;
  let scope: Scope | undefined;
  if (!end) {
    scope = root;
  } else if (
    container?.kind === "field" &&
    !violation.forKey &&
    (container !== end || container.fieldKind === "message")
  ) {
    // Local violations retain the rule descriptor. A nested message CEL
    // violation can have an empty rule path at the very same field.
    const rule = violation.rule[0];
    scope =
      rule?.kind === "field" &&
      rule.parent.typeName === "buf.validate.FieldRules"
        ? container
        : container.message;
  }
  const path = initializerPath(violation.field);
  const mapped = mappedIssues(scope, violation, path, messages);
  if (mapped) {
    return mapped;
  }
  const message = overrideId(violation, messages);
  return [path.length ? { message, path } : { message }];
}
