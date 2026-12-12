import type { DescMessage, MessageInitShape } from "@bufbuild/protobuf";
import type { AnyFormApi, DeepKeys } from "@tanstack/form-core";
import type { FieldPathSegments, ValidationIssue } from "./violations.js";

export interface FormErrors<Desc extends DescMessage = DescMessage> {
  form?: ValidationIssue[];
  fields: Partial<Record<DeepKeys<MessageInitShape<Desc>>, ValidationIssue[]>>;
}

const adapterIssues = new WeakMap<object, WeakSet<object>>();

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
    const name = issue.target === "field" ? fieldName(issue.path) : undefined;
    if (name === undefined) form.push(issue);
    else (fields[name] ??= []).push(issue);
  }
  return {
    ...(form.length ? { form } : {}),
    fields: fields as FormErrors<Desc>["fields"],
  };
}

export { isValidationIssue } from "./violations.js";

interface ErrorForm {
  store: object;
  state: Pick<AnyFormApi["state"], "fieldMeta" | "errorMap">;
  getFieldMeta(
    ...args: Parameters<AnyFormApi["getFieldMeta"]>
  ): ReturnType<AnyFormApi["getFieldMeta"]>;
  setFieldMeta(
    ...args: Parameters<AnyFormApi["setFieldMeta"]>
  ): ReturnType<AnyFormApi["setFieldMeta"]>;
  setErrorMap(...args: Parameters<AnyFormApi["setErrorMap"]>): void;
}

const pendingSubmissions = new WeakMap<object, Promise<void>>();

class RejectedSubmission extends Error {
  #owner: object;
  #submission: Promise<void> | undefined;

  constructor(owner: object, submission: Promise<void> | undefined) {
    super("Submission rejected with server errors");
    this.name = "RejectedSubmission";
    // TanStack forwards caught errors to Devtools. Keep circular form state and
    // attempt references out of serialization, while retaining identity checks.
    this.#owner = owner;
    this.#submission = submission;
  }

  belongsTo(owner: object, submission: Promise<void>): boolean {
    return this.#owner === owner && this.#submission === submission;
  }
}

function appendIssues(
  previous: unknown,
  issues: readonly ValidationIssue[],
): unknown {
  if (!issues.length) return previous;
  const existing =
    previous === undefined
      ? []
      : Array.isArray(previous)
        ? previous
        : [previous];
  return [...existing, ...issues];
}

/** Apply server errors and reject the handler. Submit through submitWithFormErrors. */
export function rejectWithFormErrors<Desc extends DescMessage>(
  form: ErrorForm,
  errors: FormErrors<Desc>,
): never {
  // Include existing server errors because TanStack distributes a global error map
  // to every registered field, including fields absent from the new response.
  const owned = adapterIssues.get(form.store) ?? new WeakSet<object>();
  adapterIssues.set(form.store, owned);
  const fields: Record<string, unknown> = Object.create(null);
  const sources = new Map<string, "form" | "field" | undefined>();
  for (const name of Object.keys(form.state.fieldMeta)) {
    const meta = form.getFieldMeta(name);
    fields[name] = meta?.errorMap.onServer;
    if (fields[name] !== undefined)
      sources.set(name, meta?.errorSourceMap.onServer);
  }
  for (const [name, issues] of Object.entries(
    errors.fields as Record<string, ValidationIssue[] | undefined>,
  )) {
    if (!issues) continue;
    for (const issue of issues) owned.add(issue);
    fields[name] = appendIssues(fields[name], issues);
  }
  for (const issue of errors.form ?? []) owned.add(issue);
  form.setErrorMap({
    onServer: {
      fields,
      form: appendIssues(form.state.errorMap.onServer, errors.form ?? []),
    },
  });
  // Distribution labels all fields as form-sourced. Keep existing provenance
  // for unrelated server errors that were merged into this response.
  for (const [name, source] of sources) {
    form.setFieldMeta(name, (previous) => ({
      ...previous,
      errorSourceMap: { ...previous.errorSourceMap, onServer: source },
    }));
  }
  throw new RejectedSubmission(form.store, pendingSubmissions.get(form.store));
}

function withoutAdapterIssues(form: ErrorForm, error: unknown): unknown {
  const owned = adapterIssues.get(form.store);
  if (!Array.isArray(error)) return error;
  const remaining = error.filter(
    (issue: unknown) =>
      typeof issue !== "object" || issue === null || !owned?.has(issue),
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
  form: ErrorForm & {
    state: ErrorForm["state"] & Pick<AnyFormApi["state"], "isSubmitting">;
    handleSubmit(submitMeta?: SubmitMeta): Promise<void>;
  },
  submitMeta?: SubmitMeta,
): Promise<void> {
  // React useForm returns an extended wrapper around the callback's FormApi.
  // Both expose the same store, which is stable across React renders.
  const owner = form.store;
  const pending = pendingSubmissions.get(owner);
  if (pending) return pending;
  const submission = Promise.resolve()
    .then(async () => {
      if (form.state.isSubmitting) return;
      for (const name of Object.keys(form.state.fieldMeta)) {
        const meta = form.getFieldMeta(name);
        if (!meta) continue;
        const error = withoutAdapterIssues(form, meta.errorMap.onServer);
        if (error !== meta.errorMap.onServer) {
          form.setFieldMeta(name, (previous) => ({
            ...previous,
            errorMap: { ...previous.errorMap, onServer: error },
            errorSourceMap: {
              ...previous.errorSourceMap,
              onServer:
                error === undefined
                  ? undefined
                  : previous.errorSourceMap.onServer,
            },
          }));
        }
      }
      const error = withoutAdapterIssues(form, form.state.errorMap.onServer);
      if (error !== form.state.errorMap.onServer)
        form.setErrorMap({ onServer: error });
      try {
        await form.handleSubmit(submitMeta);
      } catch (error) {
        if (
          !(error instanceof RejectedSubmission) ||
          !error.belongsTo(owner, submission)
        )
          throw error;
      }
    })
    .finally(() => pendingSubmissions.delete(owner));
  pendingSubmissions.set(owner, submission);
  return submission;
}
