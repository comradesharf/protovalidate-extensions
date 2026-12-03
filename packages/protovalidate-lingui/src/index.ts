import {
  create,
  type DescMessage,
  type MessageInitShape,
  type MessageShape,
  type MessageValidType,
} from "@bufbuild/protobuf";
import {
  createValidator,
  CompilationError,
  type ValidatorOptions,
  type Violation,
} from "@bufbuild/protovalidate";
import type { StandardSchemaV1 } from "@standard-schema/spec";

export type { ValidatorOptions } from "@bufbuild/protovalidate";
export type { StandardSchemaV1 } from "@standard-schema/spec";

/** Use the plugin-generated message type with `satisfies` for exact rule checks. */
export type MessageOverrides = Readonly<
  Record<string, Readonly<Record<string, unknown>> | undefined>
>;

export interface SchemaOptions extends ValidatorOptions {
  messages?: MessageOverrides;
}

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

function overrideId(violation: Violation, messages?: MessageOverrides): string {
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
      : (ownObject(field, violation.ruleId) ??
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
function violationToIssue(
  violation: Violation,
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
/**
 * Create a Standard Schema validator whose issue messages are Lingui IDs.
 *
 * @param messageDesc - The Protobuf message descriptor
 * @param options - Optional validator configuration
 * @returns A StandardSchemaV1 compliant validator
 */
export function createStandardSchema<Desc extends DescMessage>(
  messageDesc: Desc,
  options?: SchemaOptions,
): StandardSchemaV1<MessageShape<Desc>, MessageValidType<Desc>> {
  const { messages, ...validatorOptions } = options ?? {};
  const validator = createValidator(validatorOptions);
  return {
    "~standard": {
      version: 1,
      vendor: "protovalidate-es",
      validate: (value) => {
        // Type guard to ensure value is an object
        if (typeof value !== "object" || value === null) {
          return {
            issues: [
              {
                message: "protovalidate.expected_object",
              },
            ],
          };
        }
        const result = validator.validate(
          messageDesc,
          create(messageDesc, value as MessageInitShape<Desc>),
        );
        switch (result.kind) {
          case "valid":
            return {
              value: result.message,
            };
          case "invalid":
            return {
              issues: result.violations.map((violation) =>
                violationToIssue(violation, messages),
              ),
            };
          case "error":
            return {
              issues: [
                {
                  message:
                    result.error instanceof CompilationError
                      ? "protovalidate.compilation_error"
                      : "protovalidate.runtime_error",
                },
              ],
            };
        }
      },
    },
  };
}

/**
 * Create a Standard Schema compliant validator for a Protobuf message type
 * that accepts the message's init shape as input.
 *
 * @param messageDesc - The Protobuf message descriptor
 * @param options - Optional validator configuration
 * @returns A StandardSchemaV1 compliant validator
 */
export function createStandardSchemaInit<Desc extends DescMessage>(
  messageDesc: Desc,
  options?: SchemaOptions,
): StandardSchemaV1<MessageInitShape<Desc>, MessageValidType<Desc>> {
  return createStandardSchema(messageDesc, options);
}
