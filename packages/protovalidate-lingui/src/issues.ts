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
    if (segment.kind !== "field" && segment.kind !== "oneof") continue;
    if (!first) scope = ownObject(field, "$fields");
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

/**
 * Convert a Violation to a StandardSchemaV1.Issue.
 */
export function violationToIssue(
  violation: { field: Path; ruleId: string },
  messages?: MessageOverrides,
): StandardSchemaV1.Issue {
  const path = [];
  for (const segment of violation.field) {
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
  if (path.length > 0) {
    return {
      message: overrideId(violation, messages),
      path: path,
    };
  }
  return {
    message: overrideId(violation, messages),
  };
}
