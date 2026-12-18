import {
  getExtension,
  isFieldSet,
  ScalarType,
  type DescField,
  type DescMessage,
} from "@bufbuild/protobuf";
import { isWrapperDesc } from "@bufbuild/protobuf/wkt";
import type { Path } from "@bufbuild/protobuf/reflect";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import {
  message as messageRules,
  field as fieldRules,
  FieldPathElementSchema,
  type Violation,
  type FieldPath,
} from "@bufbuild/protovalidate/gen/buf/validate/validate_pb.js";
import {
  mappedIssues,
  overrideId,
  initializerPath,
  type MessageOverrides,
} from "./issues.js";

export type FieldPathSegments = readonly (string | number)[];
export type MessageId = string | { readonly id?: string };

/** An issue retains its translation ID and initializer path until rendering. */
export interface ValidationIssue extends StandardSchemaV1.Issue {
  readonly path?: FieldPathSegments;
  readonly target: "form" | "field";
}

/** Recognize normalized issues without assuming other validators use this shape. */
export function isValidationIssue(value: unknown): value is ValidationIssue {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const issue = value as Record<string, unknown>;
  return (
    typeof issue.message === "string" &&
    (issue.target === "form" || issue.target === "field") &&
    (issue.path === undefined ||
      (Array.isArray(issue.path) &&
        issue.path.every(
          (segment: unknown) =>
            typeof segment === "string" ||
            (typeof segment === "number" && Number.isFinite(segment)),
        )))
  );
}

export interface MessageViolationContext {
  readonly messageType: string;
  readonly schema: DescMessage;
  readonly ruleId: string;
  /** Path of this message instance, including collection indices and keys. */
  readonly messagePath: FieldPathSegments;
}

export interface ViolationOptions<Desc extends DescMessage = DescMessage> {
  schema: Desc;
  messages?: MessageOverrides;
  /** A translation ID or static Lingui descriptor, never translated text. */
  fallback: MessageId;
  /** Explicitly identify and route a message rule. Targets are relative initializer paths. */
  mapMessageViolation?: (
    context: MessageViolationContext,
  ) => { fields: readonly FieldPathSegments[] } | undefined;
}

export function fallbackIssue(fallback: MessageId): ValidationIssue {
  const id = typeof fallback === "string" ? fallback : fallback.id;
  if (typeof id !== "string" || id.trim().length === 0) {
    throw new TypeError("fallback must contain a nonempty translation ID");
  }
  return { message: id, target: "form" };
}

function mapKey(
  field: DescField & { fieldKind: "map" },
  sub: FieldPath["elements"][number]["subscript"],
): string {
  const key = field.mapKey;
  if (sub.case === "stringKey" && key === ScalarType.STRING) {
    return sub.value;
  }
  if (sub.case === "boolKey" && key === ScalarType.BOOL) {
    return String(sub.value);
  }
  const signed32 = [
    ScalarType.INT32,
    ScalarType.SINT32,
    ScalarType.SFIXED32,
  ].includes(key);
  const signed64 = [
    ScalarType.INT64,
    ScalarType.SINT64,
    ScalarType.SFIXED64,
  ].includes(key);
  const unsigned32 = [ScalarType.UINT32, ScalarType.FIXED32].includes(key);
  const unsigned64 = [ScalarType.UINT64, ScalarType.FIXED64].includes(key);
  if (
    (sub.case === "intKey" && (signed32 || signed64)) ||
    (sub.case === "uintKey" && (unsigned32 || unsigned64))
  ) {
    const min = signed32 ? -(2n ** 31n) : signed64 ? -(2n ** 63n) : 0n;
    const max = signed32
      ? 2n ** 31n - 1n
      : signed64
        ? 2n ** 63n - 1n
        : unsigned32
          ? 2n ** 32n - 1n
          : 2n ** 64n - 1n;
    if (sub.value >= min && sub.value <= max) {
      return String(sub.value);
    }
  }
  throw new Error("invalid map subscript");
}

/** Strict reflection avoids name guessing, lossy indices, and upstream int64-key limitations. */
function resolvePath(
  schema: DescMessage,
  proto?: FieldPath,
): { path: Path; message?: DescMessage } {
  const path: Path = [];
  let parent: DescMessage | undefined = schema;
  for (const element of proto?.elements ?? []) {
    if (!parent) {
      throw new Error("path traverses a scalar or unselected collection");
    }
    const field: DescField | undefined =
      element.fieldNumber !== 0
        ? parent.fields.find((f) => f.number === element.fieldNumber)
        : parent.fields.find((f) => f.name === element.fieldName);
    if (!field) {
      const oneof =
        element.fieldNumber === 0
          ? parent.oneofs.find((o) => o.name === element.fieldName)
          : undefined;
      if (!oneof || element.subscript.case !== undefined) {
        throw new Error("unknown field");
      }
      path.push(oneof);
      parent = undefined;
      continue;
    }
    if (element.fieldName && element.fieldName !== field.name) {
      throw new Error("conflicting field name");
    }
    if (
      isFieldSet(element, FieldPathElementSchema.field.fieldType) &&
      element.fieldType !== field.proto.type
    ) {
      throw new Error("conflicting field type");
    }
    const previous = path[path.length - 1];
    const unwrapped =
      previous?.kind === "field" &&
      previous.fieldKind === "message" &&
      !previous.oneof &&
      isWrapperDesc(previous.message) &&
      field.parent === previous.message;
    // Struct is represented as JsonObject in fields, rather than its protobuf
    // fields map. Do not attach internal protobuf paths to fictitious UI fields.
    const previousField = [...path]
      .reverse()
      .find((segment) => segment.kind === "field");
    if (
      field.parent.typeName === "google.protobuf.Struct" &&
      previousField?.kind === "field" &&
      previousField.parent.typeName !== "google.protobuf.Value"
    ) {
      throw new Error("opaque Struct initializer");
    }
    if (!unwrapped) {
      path.push(field);
    }
    const sub = element.subscript;
    if (field.fieldKind === "list" && sub.case === "index") {
      if (sub.value < 0n || sub.value > 4294967294n) {
        throw new Error("invalid array index");
      }
      path.push({ kind: "list_sub", index: Number(sub.value) });
      parent = field.message;
    } else if (field.fieldKind === "map" && sub.case !== undefined) {
      path.push({ kind: "map_sub", key: mapKey(field, sub) });
      parent = field.message;
    } else {
      if (sub.case !== undefined) {
        throw new Error("invalid subscript");
      }
      parent = field.fieldKind === "message" ? field.message : undefined;
    }
  }
  return { path, message: parent };
}

/** Check explicit routing destinations against initializer shapes, including oneof value branches. */
function isInitializerPath(
  schema: DescMessage,
  path: FieldPathSegments,
): boolean {
  if (!path.length) {
    return false;
  }
  const [head, ...tail] = path;
  const oneof = schema.oneofs.find((o) => o.localName === head);
  if (oneof) {
    if (!tail.length) {
      return true;
    }
    if (tail[0] !== "value") {
      return false;
    }
    return (
      tail.length === 1 ||
      oneof.fields.some(
        (f) => f.message && isInitializerPath(f.message, tail.slice(1)),
      )
    );
  }
  const field = schema.fields.find((f) => !f.oneof && f.localName === head);
  if (!field) {
    return false;
  }
  if (!tail.length) {
    return true;
  }
  if (field.fieldKind === "list") {
    if (
      typeof tail[0] !== "number" ||
      !Number.isInteger(tail[0]) ||
      tail[0] < 0 ||
      tail[0] > 4294967294
    ) {
      return false;
    }
    return (
      tail.length === 1 ||
      (!!field.message && isInitializerPath(field.message, tail.slice(1)))
    );
  }
  if (field.fieldKind === "map") {
    if (typeof tail[0] !== "string") {
      return false;
    }
    const key = tail[0];
    if (field.mapKey === ScalarType.BOOL && key !== "true" && key !== "false") {
      return false;
    }
    if (
      field.mapKey !== ScalarType.STRING &&
      field.mapKey !== ScalarType.BOOL
    ) {
      const signed = [
        ScalarType.INT32,
        ScalarType.SINT32,
        ScalarType.SFIXED32,
        ScalarType.INT64,
        ScalarType.SINT64,
        ScalarType.SFIXED64,
      ].includes(field.mapKey);
      try {
        if (
          mapKey(field, {
            case: signed ? "intKey" : "uintKey",
            value: BigInt(key),
          }) !== key
        ) {
          return false;
        }
      } catch {
        return false;
      }
    }
    return (
      tail.length === 1 ||
      (!!field.message && isInitializerPath(field.message, tail.slice(1)))
    );
  }
  return (
    !!field.message &&
    !isWrapperDesc(field.message) &&
    isInitializerPath(field.message, tail)
  );
}

/** Convert decoded canonical violations without evaluating any validation rules. */
export function violationsToIssues<Desc extends DescMessage>(
  violations: readonly Violation[],
  options: ViolationOptions<Desc>,
): ValidationIssue[] {
  const fallback = fallbackIssue(options.fallback);
  const issues: ValidationIssue[] = [];
  let unusable = violations.length === 0;
  for (const violation of violations) {
    let resolved: ReturnType<typeof resolvePath>;
    try {
      if (!violation.ruleId.trim()) {
        throw new Error("missing rule ID");
      }
      resolved = resolvePath(options.schema, violation.field);
    } catch {
      unusable = true;
      continue;
    }
    const source = { field: resolved.path, ruleId: violation.ruleId };
    const path = initializerPath(source.field);
    const mapping =
      resolved.message &&
      options.mapMessageViolation?.({
        messageType: resolved.message.typeName,
        schema: resolved.message,
        ruleId: violation.ruleId,
        messagePath: path,
      });
    const rules =
      resolved.message?.proto.options &&
      getExtension(resolved.message.proto.options, messageRules);
    const isMessageRule =
      path.length === 0 ||
      !!mapping ||
      (!!rules &&
        (rules.cel.some((rule) => rule.id === violation.ruleId) ||
          (violation.ruleId === "message.oneof" && rules.oneof.length > 0)));
    const lastField = [...resolved.path]
      .reverse()
      .find((segment) => segment.kind === "field");
    const containingRules =
      lastField?.kind === "field" && lastField.proto.options
        ? getExtension(lastField.proto.options, fieldRules)
        : undefined;
    const containers = [containingRules];
    if (containingRules?.type.case === "repeated") {
      containers.push(containingRules.type.value.items);
    }
    if (containingRules?.type.case === "map") {
      containers.push(containingRules.type.value.values);
    }
    if (
      !mapping &&
      isMessageRule &&
      containers.some((rules) =>
        rules?.cel.some((rule) => rule.id === violation.ruleId),
      )
    ) {
      // Canonical details cannot distinguish a field CEL rule from the child
      // message CEL rule at the same location with the same ID.
      unusable = true;
      continue;
    }
    if (!mapping && resolved.message && !violation.forKey) {
      const mapped = mappedIssues(
        isMessageRule ? resolved.message : lastField,
        source,
        path,
        options.messages,
      );
      if (mapped) {
        for (const issue of mapped) {
          issues.push({ ...issue, target: "field" });
        }
        continue;
      }
    }
    const message = overrideId(source, options.messages, isMessageRule);
    if (mapping) {
      if (
        !mapping.fields.length ||
        !mapping.fields.every((p) => isInitializerPath(resolved.message!, p))
      ) {
        unusable = true;
        continue;
      }
      for (const target of mapping.fields) {
        issues.push({ message, path: [...path, ...target], target: "field" });
      }
    } else {
      issues.push({
        message,
        ...(path.length ? { path } : {}),
        target: isMessageRule || violation.forKey ? "form" : "field",
      });
    }
  }
  if (unusable) {
    issues.push(fallback);
  }
  return issues;
}
