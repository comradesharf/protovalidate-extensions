import type { DescMessage } from "@bufbuild/protobuf";
import { connectErrorToIssues } from "../connect.js";
import { toTanStackFormErrors, type FormErrors } from "../tanstack-form.js";
import type { ViolationOptions } from "../violations.js";

export {
  getFormIssues,
  submitWithFormErrors,
  rejectWithFormErrors,
  isValidationIssue,
} from "../tanstack-form.js";
export type { FormErrors, GetFormIssuesOptions } from "../tanstack-form.js";
export type {
  ViolationOptions,
  ValidationIssue,
  MessageViolationContext,
} from "../violations.js";

/** Return server validation errors or a required form fallback for any caught failure. */
export function toFormErrors<Desc extends DescMessage>(
  error: unknown,
  options: ViolationOptions<Desc>,
): FormErrors<Desc> {
  return toTanStackFormErrors<Desc>(connectErrorToIssues(error, options));
}
