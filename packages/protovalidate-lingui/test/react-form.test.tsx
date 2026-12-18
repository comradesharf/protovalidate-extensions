import { afterEach, expect, spyOn, test } from "bun:test";
import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { useForm } from "@tanstack/react-form";
import { formEventClient, type AnyFormApi } from "@tanstack/form-core";
import { setupI18n } from "@lingui/core";
import {
  isValidationIssue,
  rejectWithFormErrors,
  submitWithFormErrors,
  toTanStackFormErrors,
} from "../src/tanstack-form.js";

// Exercise React's extended API at the boundary and the underlying API in onSubmit.
function useConsumer(options: {
  submit: (formApi: AnyFormApi, meta: string) => Promise<void>;
  invalid?: boolean;
}) {
  return useForm({
    defaultValues: { name: options.invalid ? "A" : "Alice", other: "Other" },
    onSubmitMeta: "default",
    validators: {
      onChange: ({ value }) =>
        value.name.length < 3 ? "local.invalid" : undefined,
    },
    onSubmit: async ({ formApi, meta }) => options.submit(formApi, meta),
  });
}

const roots: ReactTestRenderer[] = [];
afterEach(async () => {
  await act(async () => {
    for (const root of roots.splice(0)) {
      root.unmount();
    }
  });
});

async function mountConsumer(options: Parameters<typeof useConsumer>[0]) {
  let form!: ReturnType<typeof useConsumer>;
  function Consumer() {
    form = useConsumer(options);
    return (
      <form onSubmit={() => submitWithFormErrors(form, "boundary")}>
        <form.Field name="name">{() => null}</form.Field>
        <form.Field name="other">{() => null}</form.Field>
      </form>
    );
  }
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(createElement(Consumer));
  });
  roots.push(root);
  return {
    form,
    submit: (): Promise<void> => root.root.findByType("form").props.onSubmit(),
    rerender: async () => {
      await act(async () => {
        root.update(createElement(Consumer));
      });
    },
  };
}

const errors = () =>
  toTanStackFormErrors([
    { message: "name.taken", target: "field", path: ["name"] },
    { message: "submit.failed", target: "form" },
  ]);

// React's act environment flag is test infrastructure, not part of the consumer.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

test("React handled failures retain translatable issues and serialize through Devtools", async () => {
  let callbackApi: AnyFormApi | undefined;
  let calls = 0;
  let successes = 0;
  const metadata: string[] = [];
  const consumer = await mountConsumer({
    submit: async (formApi, meta) => {
      callbackApi = formApi;
      calls++;
      metadata.push(meta);
      if (calls <= 2) {
        const failure = errors();
        if (calls === 2) {
          failure.fields.other = failure.fields.name;
          delete failure.fields.name;
        }
        rejectWithFormErrors(formApi, failure);
      }
      successes++;
    },
  });
  const payloads: string[] = [];
  const emit = formEventClient.emit.bind(formEventClient);
  const observer = spyOn(formEventClient, "emit").mockImplementation(
    (...args) => {
      if (args[0] === "form-submission") {
        payloads.push(JSON.stringify(args[1]));
      }
      return emit(...args);
    },
  );
  try {
    await act(async () => {
      await consumer.form.validate("submit");
    });
    expect(calls).toBe(0);
    await act(async () => {
      await consumer.submit();
    });
    expect(callbackApi).not.toBe(consumer.form);
    expect(callbackApi?.store).toBe(consumer.form.store);
    expect(consumer.form.state.isSubmitting).toBe(false);
    expect(consumer.form.state.isSubmitSuccessful).toBe(false);
    expect(successes).toBe(0);
    expect(consumer.form.getFieldMeta("name")?.errorMap.onServer).toEqual(
      errors().fields.name,
    );
    expect<unknown>(consumer.form.state.errorMap.onServer).toEqual(
      errors().form,
    );
    const payload = JSON.parse(payloads[0]!);
    expect(payload).toMatchObject({
      successful: false,
      stage: "inflight",
      onError: { name: "RejectedSubmission" },
    });
    expect(Object.keys(payload.onError)).toEqual(["name"]);

    const stored: unknown = consumer.form.state.errorMap.onServer;
    const issues = Array.isArray(stored)
      ? stored.filter(isValidationIssue)
      : [];
    const i18n = setupI18n({
      locale: "en",
      messages: {
        en: { "submit.failed": "Failed" },
        ms: { "submit.failed": "Gagal" },
      },
    });
    expect(i18n._(issues[0]!.message)).toBe("Failed");
    i18n.activate("ms");
    expect(i18n._(issues[0]!.message)).toBe("Gagal");
    expect(calls).toBe(1);

    await consumer.rerender();
    await act(async () => {
      await consumer.submit();
    });
    expect(calls).toBe(2);
    expect(
      consumer.form.getFieldMeta("name")?.errorMap.onServer,
    ).toBeUndefined();
    expect(consumer.form.getFieldMeta("other")?.errorMap.onServer).toEqual(
      errors().fields.name,
    );
    expect<unknown>(consumer.form.state.errorMap.onServer).toEqual(
      errors().form,
    );
    await act(async () => {
      await consumer.submit();
    });
    expect(calls).toBe(3);
    expect(successes).toBe(1);
    expect(consumer.form.state.isSubmitSuccessful).toBe(true);
    expect(
      consumer.form.getFieldMeta("name")?.errorMap.onServer,
    ).toBeUndefined();
    expect(
      consumer.form.getFieldMeta("other")?.errorMap.onServer,
    ).toBeUndefined();
    expect(consumer.form.state.errorMap.onServer).toBeUndefined();
    expect(metadata).toEqual(["boundary", "boundary", "boundary"]);
    if (false) {
      // @ts-expect-error Submit metadata is inferred from the React form.
      submitWithFormErrors(consumer.form, 42);
    }
  } finally {
    observer.mockRestore();
  }
});

test("React concurrent submissions coalesce across extended and callback APIs", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  let joined: Promise<void> | undefined;
  let started!: () => void;
  const start = new Promise<void>((resolve) => {
    started = resolve;
  });
  const consumer = await mountConsumer({
    submit: async (formApi) => {
      calls++;
      joined = submitWithFormErrors(formApi, "callback");
      started();
      await gate;
      rejectWithFormErrors(formApi, errors());
    },
  });
  await act(async () => {
    const first = consumer.submit();
    expect(submitWithFormErrors(consumer.form, "duplicate")).toBe(first);
    await start;
    expect(joined).toBe(first);
    release();
    await first;
  });
  expect(calls).toBe(1);
  expect(consumer.form.state.isSubmitSuccessful).toBe(false);
});

test("React retry clears only adapter-owned server issues before validation", async () => {
  let api!: AnyFormApi;
  const consumer = await mountConsumer({
    submit: async (formApi) => {
      api = formApi;
      rejectWithFormErrors(formApi, errors());
    },
  });
  await act(async () => {
    await consumer.submit();
  });
  const foreign = { message: "foreign", target: "field" as const };
  await act(async () => {
    consumer.form.setFieldMeta("name", (previous) => ({
      ...previous,
      errorMap: {
        ...previous.errorMap,
        onServer: [
          ...(Array.isArray(previous.errorMap.onServer)
            ? previous.errorMap.onServer
            : []),
          foreign,
        ],
        onSubmit: [foreign],
      },
      errorSourceMap: { ...previous.errorSourceMap, onSubmit: "field" },
    }));
    consumer.form.setFieldMeta("other", (previous) => ({
      ...previous,
      errorMap: { ...previous.errorMap, onServer: [foreign] },
      errorSourceMap: { ...previous.errorSourceMap, onServer: "field" },
    }));
    const stored: unknown = consumer.form.state.errorMap.onServer;
    api.setErrorMap({
      onServer: [...(Array.isArray(stored) ? stored : []), foreign],
    });
  });
  const original = consumer.form.handleSubmit;
  const observer = spyOn(consumer.form, "handleSubmit").mockImplementation(
    async () => {
      expect<unknown>(
        consumer.form.getFieldMeta("name")?.errorMap.onServer,
      ).toEqual([foreign]);
      expect<unknown>(
        consumer.form.getFieldMeta("name")?.errorMap.onSubmit,
      ).toEqual([foreign]);
      expect<unknown>(
        consumer.form.getFieldMeta("other")?.errorMap.onServer,
      ).toEqual([foreign]);
      expect(consumer.form.getFieldMeta("other")?.errorSourceMap.onServer).toBe(
        "field",
      );
      expect<unknown>(consumer.form.state.errorMap.onServer).toEqual([foreign]);
    },
  );
  try {
    await act(async () => {
      await consumer.submit();
    });
    expect(observer).toHaveBeenCalledTimes(1);
  } finally {
    observer.mockRestore();
    consumer.form.handleSubmit = original;
  }
});

test("React local validators prevent mutations", async () => {
  let calls = 0;
  const consumer = await mountConsumer({
    invalid: true,
    submit: async () => {
      calls++;
    },
  });
  await act(async () => {
    await consumer.submit();
  });
  expect(calls).toBe(0);
  expect(consumer.form.state.errorMap.onChange).toBe("local.invalid");
  await act(async () => {
    consumer.form.setFieldValue("name", "Alice");
    await consumer.submit();
  });
  expect(calls).toBe(1);
  expect(consumer.form.state.isSubmitSuccessful).toBe(true);
});

for (const stage of ["mutation", "navigation"] as const) {
  test(`React unexpected ${stage} errors reject and allow another attempt`, async () => {
    const failure = new Error(stage);
    let calls = 0;
    const mutate = async () => {
      calls++;
      if (stage === "mutation") {
        throw failure;
      }
    };
    const navigate = async () => {
      throw failure;
    };
    const consumer = await mountConsumer({
      submit: async () => {
        await mutate();
        await navigate();
      },
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      await act(async () => {
        await expect(consumer.submit()).rejects.toBe(failure);
      });
      expect(consumer.form.state.isSubmitSuccessful).toBe(false);
      expect(consumer.form.state.isSubmitting).toBe(false);
    }
    expect(calls).toBe(2);
  });
}

for (const source of [
  "another form",
  "previous attempt",
  "outside helper",
] as const) {
  test(`React does not swallow a signal from ${source}`, async () => {
    let signal: unknown;
    let capture = true;
    const other = await mountConsumer({
      submit: async (formApi) => {
        try {
          rejectWithFormErrors(formApi, errors());
        } catch (error) {
          signal = error;
          throw error;
        }
      },
    });
    const consumer = await mountConsumer({
      submit: async (formApi) => {
        if (capture && source !== "another form") {
          try {
            rejectWithFormErrors(formApi, errors());
          } catch (error) {
            signal = error;
            throw error;
          }
        }
        throw signal;
      },
    });
    await act(async () => {
      if (source === "another form") {
        await other.submit();
      } else if (source === "outside helper") {
        await expect(consumer.form.handleSubmit()).rejects.toBeDefined();
      } else {
        await consumer.submit();
      }
    });
    capture = false;
    expect(signal).toBeInstanceOf(Error);
    await act(async () => {
      await expect(consumer.submit()).rejects.toBe(signal);
    });
    expect(consumer.form.state.isSubmitSuccessful).toBe(false);
  });
}
