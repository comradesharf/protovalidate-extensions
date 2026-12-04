import type { DescMessage, MessageInitShape } from "@bufbuild/protobuf";
import type { AnyFormApi, DeepKeys } from "@tanstack/form-core";
import type { FieldPathSegments, ValidationIssue } from "./violations.js";

export interface FormErrors<Desc extends DescMessage = DescMessage> {
  form?: ValidationIssue[];
  fields: Partial<Record<DeepKeys<MessageInitShape<Desc>>, ValidationIssue[]>>;
}

const adapterIssues = new WeakSet<object>();

function fieldName(path?: FieldPathSegments): string | undefined {
  if (!path?.length) return undefined;
  let name = "";
  for (const segment of path) {
    if (typeof segment === "number") {
      if (!Number.isInteger(segment) || segment < 0 || segment > 4294967294)
        return undefined;
      name += `[${segment}]`;
    } else {
      // TanStack has no escaping for path delimiters. Reject prototype traversal
      // keys too: its field metadata dictionaries are ordinary objects.
      if (
        !segment ||
        /[.\[\]]/.test(segment) ||
        ["__proto__", "constructor", "prototype"].includes(segment)
      )
        return undefined;
      name += (name ? "." : "") + segment;
    }
  }
  return name;
}

/** Group issues without mutating form state. Unrepresentable paths stay visible on the form. */
export function toTanStackFormErrors<Desc extends DescMessage = DescMessage>(
  issues: readonly ValidationIssue[],
): FormErrors<Desc> {
  const form: ValidationIssue[] = [];
  const fields: Record<string, ValidationIssue[]> = Object.create(null);
  for (const issue of issues) {
    adapterIssues.add(issue);
    const name = issue.target === "field" ? fieldName(issue.path) : undefined;
    if (name === undefined) form.push(issue);
    else (fields[name] ??= []).push(issue);
  }
  return {
    ...(form.length ? { form } : {}),
    fields: fields as FormErrors<Desc>["fields"],
  };
}

const pendingSubmissions = new WeakMap<object, Promise<void>>();

function withoutAdapterIssues(error: unknown): unknown {
  if (!Array.isArray(error)) return error;
  const remaining = error.filter(
    (issue: unknown) =>
      typeof issue !== "object" || issue === null || !adapterIssues.has(issue),
  );
  return remaining.length === error.length
    ? error
    : remaining.length
      ? remaining
      : undefined;
}

/**
 * Retry submissions without stale adapter errors blocking TanStack's field validation.
 * Preserves other validators' errors and coalesces concurrent calls for this form.
 */
export function submitWithFormErrors<SubmitMeta>(
  form: {
    state: Pick<AnyFormApi["state"], "isSubmitting" | "fieldMeta" | "errorMap">;
    getFieldMeta(
      ...args: Parameters<AnyFormApi["getFieldMeta"]>
    ): ReturnType<AnyFormApi["getFieldMeta"]>;
    setFieldMeta(
      ...args: Parameters<AnyFormApi["setFieldMeta"]>
    ): ReturnType<AnyFormApi["setFieldMeta"]>;
    setErrorMap(...args: Parameters<AnyFormApi["setErrorMap"]>): void;
    handleSubmit(submitMeta?: SubmitMeta): Promise<void>;
  },
  submitMeta?: SubmitMeta,
): Promise<void> {
  const pending = pendingSubmissions.get(form);
  if (pending) return pending;
  const submission = Promise.resolve()
    .then(async () => {
      if (form.state.isSubmitting) return;
      for (const name of Object.keys(form.state.fieldMeta)) {
        const meta = form.getFieldMeta(name);
        if (meta?.errorSourceMap.onSubmit !== "form") continue;
        const error = withoutAdapterIssues(meta.errorMap.onSubmit);
        if (error !== meta.errorMap.onSubmit) {
          form.setFieldMeta(name, (previous) => ({
            ...previous,
            errorMap: { ...previous.errorMap, onSubmit: error },
            errorSourceMap: {
              ...previous.errorSourceMap,
              onSubmit: error === undefined ? undefined : "form",
            },
          }));
        }
      }
      const error = withoutAdapterIssues(form.state.errorMap.onSubmit);
      if (error !== form.state.errorMap.onSubmit)
        form.setErrorMap({ onSubmit: error });
      await form.handleSubmit(submitMeta);
    })
    .finally(() => pendingSubmissions.delete(form));
  pendingSubmissions.set(form, submission);
  return submission;
}
