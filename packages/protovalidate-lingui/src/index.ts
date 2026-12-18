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
} from "@bufbuild/protovalidate";
import type { StandardSchemaV1 } from "@standard-schema/spec";

import { localIssues, type MessageOverrides } from "./issues.js";

export type { ValidatorOptions } from "@bufbuild/protovalidate";
export type { StandardSchemaV1 } from "@standard-schema/spec";
export type { MessageOverrides } from "./issues.js";

export interface SchemaOptions extends ValidatorOptions {
  messages?: MessageOverrides;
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
              issues: result.violations.flatMap((violation) =>
                localIssues(messageDesc, violation, messages),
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
