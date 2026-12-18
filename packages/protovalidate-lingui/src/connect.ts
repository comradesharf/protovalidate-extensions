import type { DescMessage } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { ViolationsSchema } from "@bufbuild/protovalidate/gen/buf/validate/validate_pb.js";
import {
  fallbackIssue,
  violationsToIssues,
  type ValidationIssue,
  type ViolationOptions,
} from "./violations.js";

/** Decode only InvalidArgument errors with canonical buf.validate.Violations details. */
export function connectErrorToIssues<Desc extends DescMessage>(
  error: unknown,
  options: ViolationOptions<Desc>,
): ValidationIssue[] {
  const fallback = fallbackIssue(options.fallback);
  let malformed = false;
  const violations = [];
  try {
    const connect = ConnectError.from(error);
    if (connect.code !== Code.InvalidArgument) {
      return [fallback];
    }
    // Decode separately: findDetails silently skips malformed binary details. We
    // must preserve valid siblings and still report malformed validation data.
    for (const detail of connect.details) {
      const type = "desc" in detail ? detail.desc.typeName : detail.type;
      if (type !== ViolationsSchema.typeName) {
        continue;
      }
      try {
        const isolated = new ConnectError("", Code.InvalidArgument);
        isolated.details = [detail];
        const decoded = isolated.findDetails(ViolationsSchema);
        if (!decoded.length || !decoded[0].violations.length) {
          malformed = true;
        }
        for (const batch of decoded) {
          violations.push(...batch.violations);
        }
      } catch {
        malformed = true;
      }
    }
  } catch {
    return [fallback];
  }
  const issues = violationsToIssues(violations, options);
  if (
    malformed &&
    !issues.some(
      (issue) =>
        issue.target === "form" &&
        !issue.path &&
        issue.message === fallback.message,
    )
  ) {
    issues.push(fallback);
  }
  return issues;
}
