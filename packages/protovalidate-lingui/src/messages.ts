/** Extractable default messages for errors produced by the schema adapters. */
export const adapterMessages = [
  /* i18n */ {
    id: "protovalidate.expected_object",
    message: "Please provide a valid value.",
  },
  /* i18n */ {
    id: "protovalidate.compilation_error",
    message: "Validation is unavailable. Please try again later.",
  },
  /* i18n */ {
    id: "protovalidate.runtime_error",
    message: "We couldn't validate this value. Please try again.",
  },
] as const;
