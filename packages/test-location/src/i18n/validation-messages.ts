import { msg } from "@lingui/core/macro";

// Custom CEL messages are provided separately by the Protobuf plugin.
export const commonValidationMessages = [
  msg({
    id: "float.gte_lte",
    message: "Enter a value within the allowed range.",
  }),
];
