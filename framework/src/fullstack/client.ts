import {
  errorDetailsSchema,
  type OperationContract,
  type BusinessError,
} from "../neutral/contracts.js";
import { ValidationError, type Infer, type Schema } from "../schema.js";
import { decodeInputScalar, isNumericInputType, isScalarInputType, type ScalarInputType } from "../neutral/input-scalar.js";
import { uuidPatternSource } from "../neutral/uuid-pattern.js";
import { formValue } from "../web/form-value.js";
import { withEventTrigger } from "../web/event-trigger.js";
import { reactiveAttribute } from "../web/jsx-runtime.js";
import {
  browserEvent,
  identity,
  silentTelemetry,
  type TraceToken,
  type WebTelemetry,
} from "../neutral/protocol.js";
import {
  action,
  captureResourceUpdate,
  captureResourceVariants,
  captureResourceRevalidation,
  webResource,
  type Action,
  type ActionContext,
  type ActionOptions,
  type CallableAction,
  type FormSubmission,
  type ResourceSnapshot,
  type WebResource,
} from "../web/async.js";
import {
  batch,
  currentWriteTrace,
  derive,
  graphNeeds,
  state,
  type Computed,
  type GraphNeeds,
  type Readable,
  type Signal,
  type Writable,
} from "../web/reactive.js";
import type { GraphDefinition } from "../neutral/graph.js";
export type RemoteResult<C extends OperationContract> =
  | { ok: true; kind: "success"; value: Infer<C["output"]> }
  | (BusinessError<C["errors"]> & { kind: "business_error" })
  | { ok: false; kind: "fault"; fault: { code: string; status: number } }
  | { ok: false; kind: "cancelled" };
export interface RemoteOptions {
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  telemetry?: WebTelemetry;
  signal?: AbortSignal;
  trace?: TraceToken;
  nodeId?: string;
}
export async function remoteCall<C extends OperationContract>(
  contract: C,
  input: Infer<C["input"]>,
  options: RemoteOptions = {},
): Promise<RemoteResult<C>> {
  const trace = options.trace ?? { traceId: identity() },
    spanId = identity(),
    telemetry = options.telemetry ?? silentTelemetry,
    node = options.nodeId ?? `remote:${contract.id}`,
    start = performance.now();
  let outcome: "ok" | "business_error" | "fault" | "cancelled" = "fault";
  browserEvent(telemetry, node, "remote.started", trace, { spanId });
  let response: Response | undefined;
  try {
    response = await (options.fetch ?? globalThis.fetch)(
      `${options.baseUrl ?? ""}/_arc/call/${encodeURIComponent(contract.id)}`,
      {
        method: "POST",
        credentials: "same-origin",
        signal: options.signal,
        headers: {
          "content-type": "application/json",
          "x-arc-trace-id": trace.traceId,
          "x-arc-parent-span": spanId,
        },
        body: JSON.stringify(input),
      },
    );
    const result = await response.json();
    if (result.ok === true) {
      const value = contract.output.parse(result.value);
      outcome = "ok";
      return { ok: true, kind: "success", value };
    }
    if (
      result.kind === "business_error" &&
      Object.hasOwn(contract.errors, result.error)
    ) {
      const details = errorDetailsSchema(contract.errors[result.error]);
      if (details) result.details = details.parse(result.details);
      outcome = "business_error";
      return result;
    }
    return {
      ok: false,
      kind: "fault",
      fault: {
        code:
          typeof result.fault?.code === "string"
            ? result.fault.code
            : "REMOTE_FAULT",
        status: response.status,
      },
    };
  } catch {
    if (options.signal?.aborted) {
      outcome = "cancelled";
      return { ok: false, kind: "cancelled" };
    }
    if (response && !response.ok) {
      return { ok: false, kind: "fault", fault: { code: "REMOTE_FAULT", status: response.status } };
    }
    return {
      ok: false,
      kind: "fault",
      fault: { code: "TRANSPORT_FAULT", status: 0 },
    };
  } finally {
    browserEvent(telemetry, node, "remote.finished", trace, {
      spanId,
      outcome,
      duration: performance.now() - start,
    });
  }
}
export function remoteClient<C extends OperationContract>(
  contract: C,
  options: { id: string; baseUrl?: string; fetch?: typeof globalThis.fetch },
) {
  let telemetry: WebTelemetry = silentTelemetry;
  return {
    id: options.id,
    kind: "remote-endpoint" as const,
    runtime: "browser" as const,
    relations: [{ to: contract, kind: "REMOTE_CALLS" as const }],
    activate(t: WebTelemetry) {
      telemetry = t;
    },
    call(
      input: Infer<C["input"]>,
      ctx: { signal?: AbortSignal; trace?: TraceToken } = {},
    ) {
      return remoteCall(contract, input, {
        ...options,
        ...ctx,
        nodeId: options.id,
        telemetry,
      });
    },
  } satisfies GraphDefinition & { call: unknown };
}

type FormField<T> =
  | (string extends T ? string : never)
  | { initial: string; parse: (value: string) => T };
type FormFields<T> = {
  readonly [K in Extract<keyof T, string>]-?: FormField<T[K]>;
};

export function textField(initial = "") {
  return { initial, parse: (value: string) => value.trim() };
}

export function integerField(initial: number) {
  return { initial: String(initial), parse: Number };
}

type UpdateErrorCode<C extends OperationContract> = {
  [Code in keyof C["errors"] & string]: C["errors"][Code] extends {
    details: Schema<infer Details>;
  } ? [Details] extends [Infer<C["output"]>] ? Code : never : never;
}[keyof C["errors"] & string];

type RemoteFormOptions<C extends OperationContract> = {
  id?: string;
  needs?: GraphNeeds;
  /** Reload these resources after a successful submission. */
  refresh?: WebResource<any, any> | readonly WebResource<any, any>[];
  /** @deprecated Use `refresh`. When both are present, `refresh` takes precedence. */
  invalidates?: WebResource<any, any> | readonly WebResource<any, any>[];
  /** Apply local state changes after a successful response, before refreshing resources. */
  onSuccess?: (value: Infer<C["output"]>, ctx: ActionContext) => void;
  /** Restore submitted fields to their initial values after success. Defaults to true. */
  resetOnSuccess?: boolean;
  update?: MutationUpdateTarget<Infer<C["output"]>> | readonly MutationUpdateTarget<Infer<C["output"]>>[];
  /** Apply individual fields of a confirmed response to their own update targets. */
  updateFrom?: ResponseUpdates<Infer<NoInfer<C>["output"]>>;
  /** Revalidate the partitions captured at submission after a successful result. */
  affects?: readonly Pick<RemoteQuery<OperationContract>, "revalidatePartition">[];
  /** Share revision checks for update targets across mutations that return the same entity. */
  entity?: EntityUpdates<Infer<C["output"]>>;
  /** Override the contract errors whose details can drive update. */
  updateOnError?: UpdateErrorCode<NoInfer<C>> | readonly UpdateErrorCode<NoInfer<C>>[];
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
};
type RemoteForm<C extends OperationContract, Field extends string> = {
  fields: Record<Field, Signal<string>>;
  submit: Action<void, RemoteResult<C>>;
};

type NamedSubmission = {
  values: Record<string, string | number | boolean | readonly (string | number | boolean)[]>;
  reset?(ctx: ActionContext): void;
};

type NamedFieldRules = {
  numericFields: ReadonlySet<string>;
  booleanFields: ReadonlyMap<string, boolean>;
  arrayFields: ReadonlyMap<string, ScalarInputType>;
  blankOptionalFields: ReadonlySet<string>;
  spacedLiterals: ReadonlyMap<string, string>;
};

function readNamedFormText(value: string, type: ScalarInputType, spacedLiteral?: string): string | number | boolean {
  if (value === spacedLiteral) return value;
  const text = value.trim();
  if (type === "boolean") return decodeInputScalar(text, type);
  return isNumericInputType(type) && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)
    ? Number(text)
    : text;
}

function readNamedSubmission(
  form: HTMLFormElement,
  submitter: HTMLElement | null | undefined,
  { numericFields, booleanFields, arrayFields, blankOptionalFields, spacedLiterals }: NamedFieldRules,
  resetOnSuccess: boolean,
): NamedSubmission {
  const entries = new FormData(form, submitter ?? undefined);
  const controls = Array.from(form.elements).filter((element) => !element.matches(":disabled"));
  const values = Object.create(null) as NamedSubmission["values"];
  for (const [name, value] of entries) {
    const itemType = arrayFields.get(name);
    const spacedLiteral = spacedLiterals.get(name);
    if (itemType !== undefined) {
      if (typeof value !== "string")
        throw new TypeError(`Expected text values for form field ${name}`);
      const valuesForField =
        (values[name] as (string | number | boolean)[] | undefined) ?? [];
      valuesForField.push(readNamedFormText(value, itemType, spacedLiteral));
      values[name] = valuesForField;
      continue;
    }
    if (typeof value !== "string" || Object.hasOwn(values, name))
      throw new TypeError(`Expected one text value for form field ${name}`);
    values[name] = readNamedFormText(value, numericFields.has(name) ? "number" : "string", spacedLiteral);
  }

  for (const name of blankOptionalFields) {
    if (values[name] !== "") continue;
    const badInput = controls.some((control) =>
      control.localName === "input" && (control as HTMLInputElement).name === name &&
      (control as HTMLInputElement).validity?.badInput,
    );
    if (!badInput) delete values[name];
  }

  const checkboxes = controls.filter(
    (element): element is HTMLInputElement =>
      element.localName === "input" &&
      (element as HTMLInputElement).type === "checkbox" &&
      booleanFields.has((element as HTMLInputElement).name),
  );
  const checkboxNames = new Set<string>();
  for (const { name, checked } of checkboxes) {
    if (checkboxNames.has(name))
      throw new TypeError(`Expected one checkbox for form field ${name}`);
    checkboxNames.add(name);
    if (!checked && booleanFields.get(name)) delete values[name];
    else values[name] = checked;
  }
  for (const name of booleanFields.keys()) {
    const value = values[name];
    if (typeof value === "string") values[name] = decodeInputScalar(value, "boolean");
  }

  const arrayControls = controls.filter(
    (element): element is HTMLSelectElement | HTMLInputElement =>
      ((element.localName === "select" && (element as HTMLSelectElement).multiple) ||
        (element.localName === "input" && (element as HTMLInputElement).type === "checkbox")) &&
      arrayFields.has((element as HTMLInputElement).name),
  );
  for (const control of arrayControls) {
    if (!Object.hasOwn(values, control.name)) values[control.name] = [];
  }

  if (!resetOnSuccess) return { values };
  const fields = controls.filter(
    (element): element is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement =>
      element !== submitter &&
      (element.localName === "input" || element.localName === "textarea" ||
        element.localName === "select") &&
      (entries.has((element as HTMLInputElement).name) ||
        ((element as HTMLInputElement).type === "checkbox" &&
          (booleanFields.has((element as HTMLInputElement).name) ||
            arrayFields.has((element as HTMLInputElement).name))) ||
        ((element as HTMLInputElement).localName === "select" &&
          (element as HTMLSelectElement).multiple &&
          arrayFields.has((element as HTMLSelectElement).name))),
  );
  const snapshots = fields.map((field) => {
    const binding = formValue(field);
    return {
      field,
      value: field.value,
      checked:
        field.localName === "input"
          ? (field as HTMLInputElement).checked
          : undefined,
      selected:
        field.localName === "select" && (field as HTMLSelectElement).multiple
          ? Array.from((field as HTMLSelectElement).selectedOptions, (option) => option.value)
          : undefined,
      binding,
      stateValue: binding?.state.get(),
    };
  });
  return {
    values,
    reset(ctx) {
      for (const { field, value, checked, selected, binding, stateValue } of snapshots) {
        const isCheckedControl =
          field.localName === "input" &&
          ["checkbox", "radio"].includes((field as HTMLInputElement).type);
        const isMultipleSelect =
          field.localName === "select" && (field as HTMLSelectElement).multiple;
        const currentSelected = isMultipleSelect
          ? Array.from((field as HTMLSelectElement).selectedOptions, (option) => option.value)
          : undefined;
        if (
          field.form !== form ||
          field.value !== value ||
          (isCheckedControl && (field as HTMLInputElement).checked !== checked) ||
          (isMultipleSelect && JSON.stringify(currentSelected) !== JSON.stringify(selected)) ||
          (!isCheckedControl && !isMultipleSelect && entries.get(field.name) !== value) ||
          formValue(field) !== binding
        ) continue;
        if (binding) {
          if (binding.state.get() !== stateValue) continue;
          if (binding.kind === "value") {
            ctx.set(binding.state, binding.initial);
            field.value = binding.initial;
          } else if (binding.kind === "radio") {
            ctx.set(binding.state, binding.initial);
          } else if (binding.kind === "values") {
            ctx.set(binding.state, binding.initial);
          } else {
            ctx.set(binding.state, binding.initial);
            (field as HTMLInputElement).checked = binding.initial;
          }
        } else {
          if (isCheckedControl)
            (field as HTMLInputElement).checked =
              (field as HTMLInputElement).defaultChecked;
          else if (field.localName === "select")
            for (const option of (field as HTMLSelectElement).options)
              option.selected = option.defaultSelected;
          else {
            const textField = field as HTMLInputElement | HTMLTextAreaElement;
            textField.value = textField.defaultValue;
          }
        }
      }
    },
  };
}

type RemoteFormDefaults = {
  needs?: readonly GraphDefinition[];
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  writes?: ReadonlyMap<OperationContract, EntityWrite>;
};

type NamedFormOptions<C extends OperationContract> =
  RemoteFormOptions<C> & {
    fields?: never;
    input?: never;
    /** Supply contract fields from context, such as an ID from the page route. */
    params?: Partial<NoInfer<Infer<C["input"]>>>;
  };

type ReactiveFormOptions<C extends OperationContract> = RemoteFormOptions<C> & {
  fields: Infer<C["input"]> extends Record<string, unknown>
    ? FormFields<NoInfer<Infer<C["input"]>>>
    : never;
  input?: never;
};

type MappedFormOptions<C extends OperationContract, Field extends string> =
  RemoteFormOptions<C> & {
    fields: Readonly<Record<Field, string>>;
    input: (values: Readonly<Record<Field, string>>) => Infer<C["input"]>;
  };

type FormOptions<C extends OperationContract, Field extends string> =
  RemoteFormOptions<C> & {
    params?: Partial<Infer<C["input"]>>;
    fields?: Readonly<Record<Field, FormField<unknown>>>;
    input?: (values: Readonly<Record<Field, string>>) => Infer<C["input"]>;
  };

type MutationKey = string | number;
type MutationFieldErrors<C extends OperationContract> = {
  fieldErrors?: Partial<Record<
    InputField<NoInfer<C>>,
    keyof C["errors"] & string
  >>;
};
type KeyedMutationOptions<C extends OperationContract, Key extends MutationKey> = MutationFieldErrors<C> & {
  key?: (input: Infer<C["input"]>) => Key;
};

export type NamedMutationOptions<C extends OperationContract, Key extends MutationKey> =
  NamedFormOptions<C> & KeyedMutationOptions<C, Key>;

type MutationInput<C extends OperationContract> = Infer<C["input"]>;
export type MutationKeyField<C extends OperationContract> = RowKey<MutationInput<C>>;
export type MutationFieldKey<C extends OperationContract, Field extends MutationKeyField<C>> =
  Extract<MutationInput<C>[Field], MutationKey>;

export type FieldKeyMutationOptions<C extends OperationContract, Field extends MutationKeyField<C>> =
  NamedFormOptions<C> & MutationFieldErrors<C> & { key: Field };

type ScalarMutationInput<Input, Field extends keyof Input> = {
  [Name in Field]: Pick<Input, Name> extends Input ? never : Name;
}[Field] extends never ? Input[Field] : never;

type FormBindingArgs<C extends OperationContract> =
  | [params: Partial<MutationInput<C>>]
  | {
      [Name in InputField<C>]: [field: Name, value: MutationInput<C>[Name]];
    }[InputField<C>];

type BoundMutation<C extends OperationContract> = {
  run(): Promise<RemoteResult<C>>;
  pending(): boolean;
  outcome(): MutationOutcome<C> | undefined;
  failed(code: keyof C["errors"] & string): boolean;
  /** Wire an ARC button to this action and disable it while this row is pending. */
  buttonProps: {
    onClick: () => Promise<RemoteResult<C>>;
    disabled: ReturnType<typeof reactiveAttribute>;
    "aria-busy": ReturnType<typeof reactiveAttribute>;
  };
};

/** Field bindings that a shared form can use without depending on a specific operation. */
export type MutationFieldBindings<Input> = {
  field(name: InputFieldName<Input>): MutationField;
  fieldsFor<const Names extends readonly string[]>(
    ...selection: FieldSelection<Input, Names>
  ): Readonly<Record<Names[number], MutationField>>;
};

export type Mutation<
  C extends OperationContract,
  Field extends string = never,
  Key extends MutationKey = MutationKey,
  KeyField extends string = never,
> =
  CallableAction<void, RemoteResult<C>> & MutationFieldBindings<Infer<C["input"]>> & {
    fields: RemoteForm<C, Field>["fields"];
    failed(code: keyof C["errors"] & string, key?: Key): boolean;
    invalid(): boolean;
    invalid(field: InputField<C>): boolean;
    invalidField(field: InputField<C>): Computed<boolean>;
    run(input: Infer<C["input"]>): Promise<RemoteResult<C>>;
    for(input: MutationInput<C> | ScalarMutationInput<MutationInput<C>, KeyField & keyof MutationInput<C>>): BoundMutation<C>;
    with: [Field] extends [never]
      ? (...args: FormBindingArgs<C>) => FormSubmission
      : never;
    pending(key: Key): boolean;
    outcome(key: Key): MutationOutcome<C> | undefined;
  };

type MutationOutcome<C extends OperationContract> = {
  readonly result: RemoteResult<C> | undefined;
  readonly error: unknown;
};

const directInput = Symbol("ARC mutation input");
type DirectSubmission<C extends OperationContract> = { [directInput]: Infer<C["input"]> };

const formInput = Symbol("ARC named form input");
type BoundSubmission<C extends OperationContract> = {
  [formInput]: HTMLFormElement;
  submitter?: HTMLElement | null;
  params?: Partial<Infer<C["input"]>>;
};
type InputFieldName<Input> =
  [Input] extends [Record<string, unknown>]
    ? Extract<keyof Input, string>
    : never;
type InputField<C extends OperationContract> = InputFieldName<Infer<C["input"]>>;

type FieldSelection<Input, Names extends readonly string[]> =
  (Names & readonly InputFieldName<Input>[]) |
  [schema: Schema<unknown> & { readonly keys: Names & readonly InputFieldName<Input>[] }];

type FieldErrorMessages = {
  invalid?: string;
  failed?: string;
};

type MutationField = {
  input: FieldInputAttributes;
  invalid: Computed<boolean>;
  failed(): boolean;
  /** Read the message for the current field error, if one is supplied. */
  errorMessage(messages: string | FieldErrorMessages): string | undefined;
};

type FieldInputAttributes = {
  name: string;
  "aria-invalid": Computed<boolean>;
  type?: "text" | "email" | "number" | "checkbox";
  required?: boolean;
  minlength?: number;
  maxlength?: number;
  pattern?: string;
  min?: number;
  max?: number;
  step?: number | "any";
};

function requiresNonEmptyText(
  { minLength = 0, format, const: constant }: { minLength?: number; format?: string; const?: unknown },
): boolean {
  return minLength > 0 || format === "email" || format === "uuid" ||
    (typeof constant === "string" && constant !== "");
}

function trimAwarePattern(pattern: string): string {
  return `\\s*${pattern}\\s*`;
}

function literalTextPattern(value: string): string {
  const pattern = Array.from(value, (character) =>
    `\\u{${character.codePointAt(0)!.toString(16)}}`,
  ).join("");
  return value.trim() === value ? trimAwarePattern(pattern) : pattern;
}

function fieldInputAttributes(
  schema: Schema<unknown>, name: string, invalid: Computed<boolean>,
): FieldInputAttributes {
  const input = { name, "aria-invalid": invalid };
  const field = schema.json.properties?.[name];
  const required = Array.isArray(schema.json.required) && schema.json.required.includes(name);
  if (field?.type === "boolean") {
    return {
      ...input,
      type: "checkbox",
      ...(required && field.const === true ? { required: true } : {}),
    };
  }
  if (field?.type === "string") {
    const format = field.format;
    const pattern = format === "uuid" ? trimAwarePattern(uuidPatternSource)
      : typeof field.const === "string" ? literalTextPattern(field.const)
      : undefined;
    return {
      ...input,
      type: format === "email" ? "email" : "text",
      required: required && requiresNonEmptyText(field),
      minlength: field.minLength,
      maxlength: field.maxLength,
      ...(pattern ? { pattern } : {}),
    };
  }
  if (isNumericInputType(field?.type)) {
    const integer = field.type === "integer";
    const constant = typeof field.const === "number" ? field.const : undefined;
    const minimum = constant ?? field.minimum;
    const maximum = constant ?? field.maximum;
    return {
      ...input,
      type: "number",
      required,
      min: integer && minimum !== undefined ? Math.ceil(minimum) : minimum,
      max: integer && maximum !== undefined ? Math.floor(maximum) : maximum,
      step: integer ? 1 : "any",
    };
  }
  return input;
}

function buildRemoteForm<C extends OperationContract, Field extends string>(
  contract: C, options: FormOptions<C, Field>, defaults: RemoteFormDefaults, callable: true,
): RemoteForm<C, Field> & {
  submit: CallableAction<void | DirectSubmission<C> | BoundSubmission<C>, RemoteResult<C>>;
};
function buildRemoteForm<C extends OperationContract, Field extends string>(
  contract: C, options: FormOptions<C, Field>, defaults: RemoteFormDefaults,
): RemoteForm<C, Field>;
function buildRemoteForm<C extends OperationContract, Field extends string>(
  contract: C, options: FormOptions<C, Field>, defaults: RemoteFormDefaults, callable = false,
): RemoteForm<C, Field> {
  const {
    id = `${contract.id}.submit`,
    baseUrl = defaults.baseUrl,
    fetch = defaults.fetch,
    input,
    params,
    onSuccess,
    resetOnSuccess = true,
    updateOnError,
  } = options;
  const writeDefaults = defaults.writes?.get(contract);
  if (writeDefaults && options.entity && writeDefaults.entity !== options.entity)
    throw new TypeError(`Entity write already configured for ${contract.id}`);
  const entity = options.entity ?? writeDefaults?.entity;
  const refreshOption = options.refresh ?? options.invalidates;
  const refresh: readonly WebResource<any, any>[] = refreshOption === undefined
    ? []
    : Array.isArray(refreshOption)
      ? refreshOption
      : [refreshOption as WebResource<any, any>];
  const updateTargets: readonly MutationUpdateTarget<Infer<C["output"]>>[] = options.update === undefined
    ? []
    : Array.isArray(options.update)
      ? options.update
      : [options.update as MutationUpdateTarget<Infer<C["output"]>>];
  const updates = [
    ...[...(writeDefaults?.update ?? []), ...updateTargets]
      .map((target) => "capture" in target ? target : target.replace()),
  ];
  const responses = responseUpdates(options.updateFrom);
  const affected = [...new Set(options.affects)].map((query) => query.revalidatePartition());
  const updateErrors = new Set<string>(
    typeof updateOnError === "string" ? [updateOnError] : updateOnError ??
      Object.keys(contract.errors).filter((code) => {
        const definition = contract.errors[code];
        return typeof definition !== "number" && definition.updateFromDetails;
      }),
  );
  const fieldOptions = options.fields;
  const properties = callable && !fieldOptions ? contract.input.json.properties : undefined;
  const namedSchemas = Object.entries<{
    type?: string;
    items?: { type?: string; const?: unknown };
    optional?: boolean;
    format?: string;
    minLength?: number;
    const?: unknown;
  }>(properties ?? {});
  const numericFields = new Set<string>();
  const booleanFields = new Map<string, boolean>();
  const arrayFields = new Map<string, ScalarInputType>();
  const blankOptionalFields = new Set<string>();
  const spacedLiterals = new Map<string, string>();
  for (const [name, schema] of namedSchemas) {
    const numeric = isNumericInputType(schema.type);
    if (numeric) numericFields.add(name);
    if (schema.type === "boolean") booleanFields.set(name, schema.optional === true && schema.const === true);
    if (schema.type === "array") {
      const itemType = schema.items?.type;
      if (isScalarInputType(itemType)) arrayFields.set(name, itemType);
    }
    if (schema.optional && (numeric || (schema.type === "string" && requiresNonEmptyText(schema)))) {
      blankOptionalFields.add(name);
    }
    const constant = schema.type === "array" ? schema.items?.const : schema.const;
    if (typeof constant === "string" && constant.trim() !== constant) {
      spacedLiterals.set(name, constant);
    }
  }
  const namedFieldRules = { numericFields, booleanFields, arrayFields, blankOptionalFields, spacedLiterals };
  const names = Object.keys(fieldOptions ?? {}) as Field[];
  const definitions = names.map((name) => {
    const field = fieldOptions![name];
    return typeof field === "string"
      ? { name, initial: field }
      : { name, initial: field.initial, parse: field.parse };
  });
  const fields = Object.fromEntries(
    definitions.map(({ name, initial }) => [
      name,
      state({ id: `${id}.fields.${name}`, initial }),
    ]),
  ) as unknown as Record<Field, Signal<string>>;
  const client = remoteClient(contract, {
    id: `${id}.remote`,
    baseUrl,
    fetch,
  });
  let telemetry = silentTelemetry;
  const definition: ActionOptions<void | DirectSubmission<C> | BoundSubmission<C>, RemoteResult<C>> = {
    id,
    needs: Object.fromEntries(
      [
        client,
        ...names.map((name) => fields[name]),
        ...new Set([...(defaults.needs ?? []), ...graphNeeds(options.needs)]),
      ].map((node, index) => [index, node]),
    ),
    invalidates: refresh,
    async run(request, ctx) {
      const apply = updates.map((update) => update.capture());
      const captureResponses = responses.map(({ field, entity, updates }) => ({
        field,
        entity,
        apply: updates.map((update) => update.capture()),
      }));
      const revalidate = affected.map((target) => target.capture());
      async function execute(input: Infer<C["input"]>, reset?: () => void) {
        const write = entity?.[beginEntityUpdate]();
        const responseWrites = new Map<EntityUpdates<any>, ReturnType<EntityUpdates<any>[typeof beginEntityUpdate]>>();
        for (const { entity } of captureResponses) {
          if (entity && !responseWrites.has(entity)) responseWrites.set(entity, entity[beginEntityUpdate]());
        }
        function accepted(stale: ReturnType<NonNullable<typeof write>["confirm"]>) {
          if (!stale) return true;
          browserEvent(telemetry, id, "action.update", ctx.trace, {
            data: { applied: false, reason: "stale_revision", ...stale },
          });
          return false;
        }
        function applyConfirmed(value: Infer<C["output"]>) {
          if (!accepted(write?.confirm(value))) return;
          for (const update of apply) update(value, ctx.trace);
          for (const { field, entity, apply } of captureResponses) {
            if (!Object.hasOwn(value as object, field)) continue;
            const row = value[field];
            if (entity && !accepted(responseWrites.get(entity)?.confirm(row))) continue;
            for (const update of apply) update(row, ctx.trace);
          }
        }
        try {
          const result = await client.call(input, ctx);
          if (ctx.signal.aborted) return result;
          if (result.ok) {
            batch(() => {
              reset?.();
              applyConfirmed(result.value);
              for (const invalidate of revalidate) invalidate(undefined, ctx.trace);
              onSuccess?.(result.value, ctx);
            });
          } else if (result.kind === "business_error" && updateErrors.has(result.error)) {
            // The selected error codes declare details compatible with the output.
            batch(() => applyConfirmed(result.details as Infer<C["output"]>));
          }
          return result;
        } finally {
          write?.finish();
          for (const response of responseWrites.values()) response.finish();
        }
      }
      if (request && directInput in request) {
        return execute(contract.input.parse(request[directInput]));
      }
      const submission = request &&
        readNamedSubmission(request[formInput], request.submitter, namedFieldRules, resetOnSuccess);
      const values = Object.fromEntries(
        names.map((name) => [name, fields[name].get()]),
      ) as Record<Field, string>;
      if (!fieldOptions && !submission)
        throw new TypeError("Named-field forms must be submitted from an HTML form");
      const payload = submission && request
        ? { ...submission.values, ...params, ...request.params }
        : input
        ? input(values)
        : (Object.fromEntries(
            definitions.map(({ name, parse }) => [
              name,
              parse ? parse(values[name]) : values[name],
            ]),
          ) as Infer<C["input"]>);
      const validated = submission || callable ? contract.input.parse(payload) : payload;
      return execute(validated, resetOnSuccess ? () => {
        for (const { name, initial } of definitions) {
          if (fields[name].get() === values[name])
            ctx.set(fields[name], initial);
        }
        submission?.reset?.(ctx);
      } : undefined);
    },
  };
  const submit = callable ? action({ ...definition, callable: true }) : action(definition);
  const activate = submit.activate;
  submit.activate = (next) => {
    telemetry = next ?? silentTelemetry;
    client.activate(telemetry);
    activate(next);
  };
  const updateRelations = [...updates, ...responses.flatMap(({ updates }) => updates)];
  if (updateRelations.length || affected.length) submit.relations = [
    ...(submit.relations ?? []),
    ...updateRelations.map((update) => ({ to: update.target, kind: "UPDATES" as const })),
    ...affected.map((target) => ({ to: target.target, kind: "INVALIDATES" as const })),
  ];
  if (!fieldOptions) {
    submit.submitForm = (form, ctx) =>
      submit.execute({ [formInput]: form, submitter: ctx.submitter }, ctx);
  }
  return { fields, submit };
}

function bindRemoteForm(defaults: RemoteFormDefaults) {
  function form<C extends OperationContract>(
    contract: C, options?: NamedFormOptions<C>,
  ): RemoteForm<C, never>;
  function form<C extends OperationContract>(
    contract: C, options: ReactiveFormOptions<C>,
  ): RemoteForm<C, Extract<keyof Infer<C["input"]>, string>>;
  function form<C extends OperationContract, Field extends string>(
    contract: C, options: MappedFormOptions<C, Field>,
  ): RemoteForm<C, Field>;
  function form<C extends OperationContract, Field extends string>(
    contract: C, options: FormOptions<C, Field> = {},
  ): RemoteForm<C, Field> {
    return buildRemoteForm(contract, options, defaults);
  }
  return form;
}

function bindMutation<Allowed extends OperationContract = OperationContract>(defaults: RemoteFormDefaults) {
  function mutate<C extends Allowed, Field extends MutationKeyField<NoInfer<C>>>(
    contract: C, options: FieldKeyMutationOptions<NoInfer<C>, Field>,
  ): Mutation<C, never, MutationFieldKey<C, Field>, Field>;
  function mutate<C extends Allowed, Field extends MutationKeyField<NoInfer<C>>>(
    contract: C, options: ReactiveFormOptions<C> & MutationFieldErrors<C> & { key: Field },
  ): Mutation<C, Extract<keyof MutationInput<C>, string>, MutationFieldKey<C, Field>, Field>;
  function mutate<C extends Allowed, Field extends string, Name extends MutationKeyField<NoInfer<C>>>(
    contract: C, options: MappedFormOptions<C, Field> & MutationFieldErrors<C> & { key: Name },
  ): Mutation<C, Field, MutationFieldKey<C, Name>, Name>;
  function mutate<C extends Allowed, Key extends MutationKey = MutationKey>(
    contract: C, options?: NamedMutationOptions<C, Key>,
  ): Mutation<C, never, Key>;
  function mutate<C extends Allowed, Key extends MutationKey = MutationKey>(
    contract: C, options: ReactiveFormOptions<C> & KeyedMutationOptions<C, Key>,
  ): Mutation<C, Extract<keyof Infer<C["input"]>, string>, Key>;
  function mutate<C extends Allowed, Field extends string, Key extends MutationKey = MutationKey>(
    contract: C, options: MappedFormOptions<C, Field> & KeyedMutationOptions<C, Key>,
  ): Mutation<C, Field, Key>;
  function mutate<C extends Allowed, Field extends string, Key extends MutationKey>(
    contract: C,
    options: FormOptions<C, Field> & MutationFieldErrors<C> &
      { key?: ((input: MutationInput<C>) => Key) | MutationKeyField<C> } = {},
  ): Mutation<C, Field, Key> {
    const { fields, submit } = buildRemoteForm(contract, options, defaults, true);
    const key = options.key;
    const keyOf = typeof key === "string" ? (input: MutationInput<C>) => input[key] as Key : key;
    const requests = new Map<Key, Promise<RemoteResult<C>>>();
    const outcomes = new Map<Key, MutationOutcome<C>>();
    type ErrorCode = keyof C["errors"] & string;
    const fieldErrors = new Map<string, ErrorCode[]>();
    for (const [code, def] of Object.entries(contract.errors)) {
      if (typeof def === "number" || def.field === undefined) continue;
      const codes = fieldErrors.get(def.field);
      if (codes) codes.push(code as ErrorCode);
      else fieldErrors.set(def.field, [code as ErrorCode]);
    }
    for (const [name, code] of Object.entries(options.fieldErrors ?? {})) {
      if (code !== undefined) fieldErrors.set(name, [code as ErrorCode]);
    }
    const invalidFields = new Map<string, Computed<boolean>>();
    const revision = keyOf && state({ id: `${submit.id}.pending`, initial: 0 });
    let disposed = false;
    if (revision) {
      submit.dependencies = [...(submit.dependencies ?? []), revision];
    }
    const dispose = submit.dispose.bind(submit);
    submit.dispose = () => {
      if (disposed) return;
      disposed = true;
      for (const field of invalidFields.values()) field.dispose();
      invalidFields.clear();
      requests.clear();
      outcomes.clear();
      revision?.dispose();
      dispose();
    };
    const bindForm = (...args: FormBindingArgs<C>): FormSubmission => {
      const values = args.length === 2
        ? { [args[0]]: args[1] } as Partial<MutationInput<C>>
        : { ...args[0] };
      return {
        kind: "form-submission",
        action: submit,
        submit: (form, ctx) =>
          submit.execute({ [formInput]: form, submitter: ctx.submitter, params: values }, ctx),
      };
    };
    const mutation = Object.assign(submit, {
      fields,
      with: (options.fields ? undefined : bindForm) as Mutation<C, Field, Key>["with"],
      for(input: MutationInput<C> | MutationKey) {
        if (!keyOf) throw new TypeError("mutation.for requires a mutation key");
        const payload = (typeof key === "string" && (typeof input === "string" || typeof input === "number")
          ? { [key]: input }
          : input) as MutationInput<C>;
        const run = withEventTrigger(() => mutation.run(payload), submit);
        const pending = () => mutation.pending(keyOf(payload));
        const pendingAttribute = reactiveAttribute(pending, () => [revision]);
        return withEventTrigger({
          run,
          pending,
          outcome: () => mutation.outcome(keyOf(payload)),
          failed: (code: keyof C["errors"] & string) => mutation.failed(code, keyOf(payload)),
          buttonProps: { onClick: run, disabled: pendingAttribute, "aria-busy": pendingAttribute },
        }, submit);
      },
      run(payload: Infer<C["input"]>) {
        const trace = currentWriteTrace();
        if (!keyOf || !revision || disposed)
          return submit.execute({ [directInput]: payload }, { trace });
        const key = keyOf(payload);
        const existing = requests.get(key);
        if (existing) return existing;
        let start!: () => void;
        const request = new Promise<RemoteResult<C>>((resolve) => {
          start = () => resolve(submit.execute({ [directInput]: payload }, { trace }));
        }).then(
          (result) => {
            if (!disposed) outcomes.set(key, { result, error: result.ok ? undefined : result });
            return result;
          },
          (error: unknown) => {
            if (!disposed) outcomes.set(key, { result: undefined, error });
            throw error;
          },
        ).finally(() => {
          if (requests.delete(key)) revision.update((value) => value + 1);
        });
        outcomes.delete(key);
        requests.set(key, request);
        revision.update((value) => value + 1);
        start();
        return request;
      },
      pending(key: Key) {
        revision?.get();
        return requests.has(key);
      },
      outcome(key: Key) {
        revision?.get();
        return outcomes.get(key);
      },
      failed(code: keyof C["errors"] & string, key?: Key) {
        let result: RemoteResult<C> | undefined;
        if (key === undefined) {
          const snapshot = submit();
          result = snapshot.status === "error" ? snapshot.result : undefined;
        } else {
          revision?.get();
          result = outcomes.get(key)?.result;
        }
        return matchesBusinessError<C>(result, code);
      },
      invalid(field?: InputField<C>) {
        return invalidInput(submit.error(), field);
      },
      invalidField(field: InputField<C>) {
        if (disposed) throw new Error(`Disposed mutation: ${submit.id}`);
        const id = `${submit.id}.invalid.${field}`;
        let invalid = invalidFields.get(id);
        if (!invalid) {
          invalid = derive(id, submit.error, (error) => invalidInput(error, field));
          invalidFields.set(id, invalid);
        }
        return invalid;
      },
      fieldsFor<const Names extends readonly string[]>(
        ...selection: FieldSelection<Infer<C["input"]>, Names>
      ) {
        const first = selection[0];
        const fields: readonly InputField<C>[] =
          typeof first === "object" ? first.keys : selection as readonly InputField<C>[];
        return Object.fromEntries(fields.map((name) => [name, mutation.field(name)])) as
          Readonly<Record<Names[number], MutationField>>;
      },
      field(name: InputField<C>) {
        if (disposed) throw new Error(`Disposed mutation: ${submit.id}`);
        const codes = fieldErrors.get(name);
        const id = `${submit.id}.field.${name}.invalid`;
        let invalid = invalidFields.get(id);
        if (codes === undefined) {
          invalid = mutation.invalidField(name);
        } else if (!invalid) {
          invalid = derive(id, submit, ({ error, result, status }) =>
            invalidInput(error, name) ||
            (status === "error" && codes.some((code) => matchesBusinessError<C>(result, code))));
          invalidFields.set(id, invalid);
        }
        const failed = () => codes?.some((code) => mutation.failed(code)) ?? false;
        const invalidState = invalid;
        return {
          input: fieldInputAttributes(contract.input, name, invalidState),
          invalid: invalidState,
          failed,
          errorMessage(messages: string | FieldErrorMessages) {
            if (typeof messages === "string") return invalidState() ? messages : undefined;
            if (failed()) return messages.failed;
            return invalidState() ? messages.invalid : undefined;
          },
        };
      },
    });
    withEventTrigger(mutation.run, submit);
    return mutation;
  }
  return mutate;
}

function invalidInput(error: unknown, field?: string): boolean {
  return error instanceof ValidationError && (field === undefined || error.fields.includes(field));
}

function matchesBusinessError<C extends OperationContract>(
  result: RemoteResult<C> | undefined, code: string,
): boolean {
  return result?.kind === "business_error" && result.error === code;
}

/** @deprecated Use `mutation`; it provides the same fields and form submission API plus `run` for direct actions. */
export const remoteForm = bindRemoteForm({});
export const mutation = bindMutation({});

export type EntityMutation<Allowed extends OperationContract> = ReturnType<typeof bindMutation<Allowed>>;

type RemoteSources = Readable<unknown> | readonly Readable<unknown>[];
function sourceList(from: RemoteSources): readonly Readable<unknown>[] {
  return Array.isArray(from) ? from : [from as Readable<unknown>];
}

type SourceValues<Sources extends RemoteSources> = Sources extends Readable<infer Value>
  ? [Value]
  : Sources extends readonly Readable<unknown>[]
    ? { [K in keyof Sources]: Sources[K] extends Readable<infer Value> ? Value : never }
    : never;

function encodeCacheValue(value: unknown, ancestors = new Set<object>()): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "undefined": return "undefined";
    case "string": return `string:${JSON.stringify(value)}`;
    case "boolean": return `boolean:${value}`;
    case "number": return `number:${Object.is(value, -0) ? "-0" : String(value)}`;
    case "bigint": return `bigint:${value}`;
    case "symbol":
    case "function":
      throw new TypeError("Automatic query keys need JSON-like from values or an explicit key");
    case "object": {
      if (ancestors.has(value))
        throw new TypeError("Automatic query keys need acyclic from values or an explicit key");
      ancestors.add(value);
      try {
        if (Array.isArray(value))
          return `array:${JSON.stringify(value.map((item) => encodeCacheValue(item, ancestors)))}`;
        const prototype = Object.getPrototypeOf(value);
        if (prototype !== Object.prototype && prototype !== null)
          throw new TypeError("Automatic query keys need plain from values or an explicit key");
        const entries = Object.entries(value).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
        return `object:${JSON.stringify(entries.map(([key, item]) => [key, encodeCacheValue(item, ancestors)]))}`;
      } finally {
        ancestors.delete(value);
      }
    }
    default:
      throw new TypeError("Automatic query keys need JSON-like from values or an explicit key");
  }
}

function querySourceKey(values: readonly unknown[]) {
  return JSON.stringify(values.map((value) => encodeCacheValue(value)));
}

const beginEntityUpdate = Symbol("ARC entity update");
const entityWrite = Symbol("ARC entity write");
const entityResponse = Symbol("ARC entity response");
export type EntityResponse<Row> = {
  [entityResponse]: EntityUpdates<Row>;
  updates: readonly MutationUpdateTarget<Row>[];
};
export type EntityWrite<
  Read extends OperationContract | undefined = OperationContract | undefined,
  Contracts extends readonly OperationContract[] = readonly OperationContract[],
> = {
  [entityWrite]: true;
  contracts: Contracts;
  read: Read;
  entity: EntityUpdates<any>;
  update: readonly MutationUpdateTarget<any>[];
};

export type EntityUpdates<Row, Read extends OperationContract<unknown, Row> | undefined =
  OperationContract<unknown, Row> | undefined> = {
  /** Target a loaded record with the same identity and no newer revision. */
  record(query: Pick<RemoteQuery<OperationContract<unknown, Row>>, "merge">): MutationUpdate<Row>;
  /** Apply a response field using the entity revision and shared update targets. */
  fromResponse(...update: MutationUpdateTarget<Row>[]): EntityResponse<Row>;
  /** Declare the shared update targets for operations that return this entity. */
  writes<const Contracts extends readonly OperationContract<unknown, Row>[]>(
    contracts: Contracts,
    update: readonly MutationUpdateTarget<Row>[],
  ): EntityWrite<Read, Contracts>;
  [beginEntityUpdate](): {
    confirm(row: Row): { revision: number; confirmedRevision: number } | undefined;
    finish(): void;
  };
};

type EntityOptions<Row> = {
  /** Stable identity within the application, including the owner when identities are scoped. */
  key: (row: Row) => readonly (string | number)[];
  /** Server revision that increases each time this entity changes. */
  revision: (row: Row) => number;
  /** Update targets shared by every declared write. */
  update?: readonly MutationUpdateTarget<Row>[];
};

/** Coordinate cache updates from overlapping mutations using server revisions. */
export function entityUpdates<const Read extends OperationContract>(
  options: EntityOptions<Infer<Read["output"]>> & { read: Read },
): EntityUpdates<Infer<Read["output"]>, Read>;
export function entityUpdates<Row>(
  options: EntityOptions<Row> & { read?: undefined },
): EntityUpdates<Row, undefined>;
export function entityUpdates<Row>(
  options: EntityOptions<Row> & { read?: OperationContract<unknown, Row> },
): EntityUpdates<Row>;
export function entityUpdates<Row>({
  key,
  revision,
  read,
  update: sharedUpdates = [],
}: EntityOptions<Row> & { read?: OperationContract<unknown, Row> }): EntityUpdates<Row> {
  let pending = 0;
  const confirmed = new Map<string, number>();
  const identity = (row: Row) => querySourceKey(key(row));
  const entity: EntityUpdates<Row> = {
    record(query) {
      return query.merge((current, value) =>
        identity(current) === identity(value) && revision(current) <= revision(value) ? value : current);
    },
    fromResponse(...update) {
      return { [entityResponse]: entity, updates: [...sharedUpdates, ...update] };
    },
    writes(contracts, update) {
      return { [entityWrite]: true, contracts, read, entity, update: [...sharedUpdates, ...update] };
    },
    [beginEntityUpdate]() {
      pending++;
      return {
        confirm(row) {
          const id = identity(row);
          const next = revision(row);
          const latest = confirmed.get(id);
          if (latest !== undefined && next < latest)
            return { revision: next, confirmedRevision: latest };
          confirmed.set(id, next);
        },
        finish() {
          if (--pending === 0) confirmed.clear();
        },
      };
    },
  };
  return entity;
}

function bindQueryKey<Values extends readonly unknown[]>(
  key: true | ((...values: Values) => string | number) | undefined,
  sources: readonly Readable<unknown>[],
  cache?: boolean,
): (() => string | number) | undefined {
  if (key === undefined && !cache) return undefined;
  return () => {
    const values = sources.map((source) => source.get());
    return typeof key === "function" ? key(...values as unknown as Values) : querySourceKey(values);
  };
}

function bindQuerySource<Values extends readonly unknown[], Result>(
  project: ((...values: Values) => Result) | undefined,
  sources: readonly Readable<unknown>[],
): (() => Result) | undefined {
  if (project) return () => project(...sources.map((source) => source.get()) as unknown as Values);
}

export type QueryInputField<Input, Value> = {
  [Name in keyof Input & string]: Record<Name, Value> extends Input ? Name : never;
}[keyof Input & string];

type DirectQueryInput<C extends OperationContract, Sources extends RemoteSources> =
  [Sources] extends [Readable<infer Value>]
    ? {
        /** Use the single source as the complete input or wrap it in the named field. */
        input: ([Value] extends [NoInfer<Infer<C["input"]>>] ? true : never)
          | QueryInputField<NoInfer<Infer<C["input"]>>, Value>;
        params?: never;
      }
    : never;

function directQueryInput<Input>(
  from: RemoteSources | undefined,
  input: true | string,
): (value: unknown) => Input {
  if (from === undefined || Array.isArray(from)) {
    throw new TypeError("Direct query input requires a single signal");
  }
  return (value) => (input === true ? value : { [input]: value }) as Input;
}

type ClientQueryOptions<C extends OperationContract, Sources extends RemoteSources> = {
  id?: string;
  /** Skip reads while the source values do not describe an active query. */
  enabled?: (...values: SourceValues<Sources>) => boolean;
  /** Separate cache entries and reconciliation by a context such as the authenticated owner. */
  partition?: (...values: SourceValues<Sources>) => string | number;
  /** Override the cache context. By default, cached queries use all `from` values. */
  key?: true | ((...values: SourceValues<Sources>) => string | number);
  cache?: boolean;
  /** Revalidate on visibility changes while this option is true. */
  refreshOnVisible?: boolean | (() => boolean);
  /** Revalidate when this signal changes, independently of the query input and cache key. */
  refreshOn?: Readable<unknown>;
} & (DirectQueryInput<C, Sources> | ({} extends Infer<C["input"]>
  ? {
      input?: (...values: SourceValues<Sources>) => Infer<C["input"]>;
      params?: Infer<C["input"]>;
    }
  : {
      input: (...values: SourceValues<Sources>) => Infer<C["input"]>;
    } | {
      /** Use route parameters directly when they form the complete operation input. */
      params: Infer<C["input"]>;
    }));

type BearerOption<Sources extends RemoteSources> =
  | string
  | ((...values: SourceValues<Sources>) => string | undefined)
  | ([Sources] extends [Readable<string | undefined>] ? true : never);

type RemoteApiConfig<Sources extends RemoteSources, Writes extends readonly EntityWrite[]> = {
  headers?: HeadersInit | ((...values: SourceValues<Sources>) => HeadersInit);
  key?: true | ((...values: SourceValues<Sources>) => string | number);
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  writes?: Writes;
};

type RemoteApiOptions<Sources extends RemoteSources, Writes extends readonly EntityWrite[]> = RemoteApiConfig<Sources, Writes> & {
  from?: Sources;
  bearer?: BearerOption<Sources>;
} & (Sources extends readonly [] ? {} : { from: Sources });

type RemoteApiSetup<Sources extends RemoteSources, Writes extends readonly EntityWrite[]> = RemoteApiConfig<Sources, Writes> & {
  from?: Sources;
  bearer?: BearerOption<Sources> | Readable<string | undefined>;
};

/** Share request headers and their reactive dependencies between queries and forms. */
export function remoteApi<const Source extends Readable<string | undefined>, const Writes extends readonly EntityWrite[] = readonly []>(
  options: RemoteApiConfig<Source, Writes> & { bearer: Source; from?: never },
): ReturnType<typeof buildRemoteApi<Source, Writes>>;
export function remoteApi<const Sources extends RemoteSources = readonly [], const Writes extends readonly EntityWrite[] = readonly []>(
  options: RemoteApiOptions<Sources, Writes>,
): ReturnType<typeof buildRemoteApi<Sources, Writes>>;
export function remoteApi<const Sources extends RemoteSources, const Writes extends readonly EntityWrite[]>(
  options: RemoteApiSetup<Sources, Writes>,
) {
  return buildRemoteApi(options);
}

export type EntityReads<Client> = Client extends { entityWrites: infer Writes extends readonly EntityWrite[] | undefined }
  ? Exclude<NonNullable<Writes>[number]["read"], undefined>
  : never;
type WritesFor<Write extends EntityWrite, Read extends OperationContract> = Write extends EntityWrite
  ? Read extends NonNullable<Write["read"]> ? Write["contracts"][number] : never
  : never;
export type EntityWrites<Client, Read extends OperationContract> =
  Client extends { entityWrites: infer Writes extends readonly EntityWrite[] | undefined }
    ? WritesFor<NonNullable<Writes>[number], Read>
    : never;

function buildRemoteApi<const Sources extends RemoteSources, const Writes extends readonly EntityWrite[]>(
  options: RemoteApiSetup<Sources, Writes>,
) {
  const { bearer, headers, baseUrl } = options;
  const bearerSource = options.from === undefined && bearer &&
    (typeof bearer === "object" || typeof bearer === "function") && "get" in bearer
    ? bearer : undefined;
  const source = options.from ?? bearerSource;
  const from = source === undefined ? [] : sourceList(source);
  if (bearer === true && (source === undefined || Array.isArray(source))) {
    throw new TypeError("bearer: true requires a single token signal");
  }
  const directBearer = bearer === true || bearerSource !== undefined;
  const fetchWithHeaders: typeof globalThis.fetch | undefined =
    bearer === undefined && headers === undefined ? options.fetch : (url, init) => {
      const values = (typeof headers === "function" || typeof bearer === "function" || directBearer
        ? from.map((source) => source.get())
        : []) as SourceValues<Sources>;
      const common = typeof headers === "function" ? headers(...values) : headers;
      const merged = new Headers(common);
      new Headers(init?.headers).forEach((value, key) => merged.set(key, value));
      if (!merged.has("authorization")) {
        const token = directBearer ? values[0]
          : typeof bearer === "function" ? bearer(...values)
          : bearer;
        if (typeof token === "string" && token) merged.set("authorization", `Bearer ${token}`);
      }
      return (options.fetch ?? globalThis.fetch)(url, { ...init, headers: merged });
    };
  const writes = new Map<OperationContract, EntityWrite>();
  const registered = new Set<string>();
  for (const write of options.writes ?? []) {
    for (const contract of write.contracts) {
      if (registered.has(contract.id))
        throw new TypeError(`Duplicate entity write: ${contract.id}`);
      registered.add(contract.id);
      writes.set(contract, write);
    }
  }
  const defaults = { needs: from, baseUrl, fetch: fetchWithHeaders, writes };
  return {
    entityWrites: options.writes,
    query<C extends OperationContract>(
      contract: C,
      ...[query]: {} extends Infer<C["input"]>
        ? [options?: ClientQueryOptions<C, Sources>]
        : [options: ClientQueryOptions<C, Sources>]
    ): RemoteQuery<C> {
      const project = query && "input" in query ? query.input : undefined;
      return createRemoteResource(contract, {
        id: query?.id ?? `${contract.id}.query`,
        from,
        input: project === true || typeof project === "string"
          ? directQueryInput<Infer<C["input"]>>(source, project)
          : query && "input" in query ? project
          : query && "params" in query ? () => query.params as Infer<C["input"]>
          : undefined,
        key: bindQueryKey(query?.key ?? options.key, from, query?.cache),
        enabled: bindQuerySource(query?.enabled, from),
        partition: bindQuerySource(query?.partition, from),
        cache: query?.cache,
        refreshOnVisible: query?.refreshOnVisible,
        refreshOn: query?.refreshOn,
        baseUrl,
        fetch: fetchWithHeaders,
      }, true);
    },
    form: bindRemoteForm(defaults),
    mutation: bindMutation(defaults),
    entityUpdate(
      read: OperationContract,
      query: RemoteQuery<OperationContract>,
      write: OperationContract,
    ): MutationUpdate<unknown> {
      const registration = writes.get(write);
      if (!registration || registration.read !== read)
        throw new TypeError(`Entity read ${read.id} is not configured for write ${write.id}`);
      return registration.entity.record(query);
    },
  };
}

export type RemoteResource<C extends OperationContract> = WebResource<
  Infer<C["output"]>,
  Infer<C["input"]>
> & {
  result: Computed<RemoteResult<C> | undefined>;
  /** Use a successful mutation response as the complete query value. */
  replace(): MutationUpdate<Infer<C["output"]>>;
};

type QueryItem<C extends OperationContract> =
  Infer<C["output"]> extends readonly (infer Row)[] ? Row : never;

type QueryRowId<Row> = [Row] extends [{ id: string | number }] ? Row["id"] : never;

type RowKey<Row> = [Row] extends [never] ? never : {
  [Key in keyof Row]-?: Row[Key] extends string | number ? Key : never;
}[keyof Row] & string;

type DefaultRowKeyArgument<Row> = [Row] extends [never]
  ? never
  : [Row] extends [{ id: string | number }] ? [] : never;

type RowKeyArgument<Row> = [field: RowKey<Row>] | DefaultRowKeyArgument<Row>;

type ReconcileOptions<C extends OperationContract> = {
  includes?: (row: QueryItem<C>, input: Infer<C["input"]>) => boolean;
  compare?: (left: QueryItem<C>, right: QueryItem<C>) => number;
  revision?: (row: QueryItem<C>) => number;
};

type MutationUpdate<Row> = {
  readonly target: GraphDefinition;
  capture(): (row: Row, trace: TraceToken) => void;
};

export type MutationUpdateTarget<Output> = MutationUpdate<Output> | (GraphDefinition & {
  replace(): MutationUpdate<Output>;
});

type ResponseUpdates<Output> = {
  [Field in keyof Output]?: EntityResponse<Output[Field]> |
    MutationUpdateTarget<Output[Field]> | readonly MutationUpdateTarget<Output[Field]>[];
};

function responseUpdates<Output>(fields: ResponseUpdates<Output> | undefined) {
  type Target = MutationUpdateTarget<Output[keyof Output]>;
  type Selection = EntityResponse<Output[keyof Output]> | Target | readonly Target[];
  const entries = Object.entries(fields ?? {}) as [keyof Output, Selection | undefined][];
  return entries.flatMap(([field, targets]) => {
    if (targets === undefined) return [];
    const selection = !Array.isArray(targets) && entityResponse in targets
      ? targets as EntityResponse<Output[keyof Output]> : undefined;
    const list = selection?.updates ?? (Array.isArray(targets) ? targets : [targets as Target]);
    return [{
      field,
      entity: selection?.[entityResponse],
      updates: list.map((target) => "capture" in target ? target : target.replace()),
    }];
  });
}

/** Set a writable value from a confirmed mutation response. */
export function setFrom<Output, Value>(
  target: Writable<Value>,
  select: (output: Output) => NoInfer<Value>,
): MutationUpdate<Output>;
export function setFrom<Value, const Field extends string>(
  target: Writable<Value>,
  field: string extends Field ? never : Field,
): MutationUpdate<Record<Field, Value>>;
export function setFrom<Output, Value, Field extends string>(
  target: Writable<Value>,
  select: ((output: Output) => Value) | Field,
): MutationUpdate<Output> {
  return {
    target,
    capture: () => (output, trace) => {
      const value = typeof select === "function"
        ? select(output)
        : (output as Record<Field, Value>)[select];
      target._trace = trace;
      target.set(value);
    },
  };
}

export type RemoteQuery<C extends OperationContract> =
  RemoteResource<C> & (() => ResourceSnapshot<Infer<C["output"]>>) & {
    /** Derive a value from the current query data, including when it is absent. */
    select<T>(compute: (data: Infer<C["output"]> | undefined) => T): Computed<T>;
    select<T>(name: string, compute: (data: Infer<C["output"]> | undefined) => T): Computed<T>;
    select<const Sources extends RemoteSources, T>(
      from: Sources,
      compute: (data: Infer<C["output"]> | undefined, ...values: SourceValues<Sources>) => T,
    ): Computed<T>;
    select<const Sources extends RemoteSources, T>(
      name: string,
      from: Sources,
      compute: (data: Infer<C["output"]> | undefined, ...values: SourceValues<Sources>) => T,
    ): Computed<T>;
    /** Derive the current query data, using a fallback when it is undefined. */
    dataOr(fallback: Exclude<Infer<C["output"]>, undefined>, name?: string): Computed<Exclude<Infer<C["output"]>, undefined>>;
    /** Find the current row for an ID or a signal containing an ID. */
    findById(id: QueryRowId<QueryItem<C>> | Readable<QueryRowId<QueryItem<C>>>): Computed<QueryItem<C> | undefined>;
    replaceBy(...[field]: RowKeyArgument<QueryItem<C>>): MutationUpdate<QueryItem<C>>;
    /** Append a confirmed new row to a loaded list, preserving any row with the same key. */
    insertBy(...[field]: RowKeyArgument<QueryItem<C>>): MutationUpdate<QueryItem<C>>;
    /** Reconcile a confirmed row with every loaded list in the captured cache partition. */
    reconcileBy<Field extends RowKey<QueryItem<C>>>(
      field: Field,
      options?: ReconcileOptions<C>,
    ): MutationUpdate<QueryItem<C>>;
    /** Discard cached variants in the captured partition and reread its active query. */
    revalidatePartition(): MutationUpdate<unknown>;
    /** Combine confirmed data with the snapshot captured when the mutation starts. */
    merge(combine: (current: Infer<C["output"]>, confirmed: Infer<C["output"]>) => Infer<C["output"]>):
      MutationUpdate<Infer<C["output"]>>;
  };

type RemoteResourceOptions<C extends OperationContract> = {
  id: string;
  from?: Readable<any> | readonly Readable<any>[];
  input?: (...values: any[]) => Infer<C["input"]>;
  key?: () => string | number;
  cache?: boolean;
  refreshOnVisible?: boolean | (() => boolean);
  refreshOn?: Readable<unknown>;
  enabled?: () => boolean;
  partition?: () => string | number;
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
};

// Preserve the existing input callback signature when callers provide only the contract type.
type QuerySourceValues<Sources extends RemoteSources> =
  RemoteSources extends Sources ? any[] : SourceValues<Sources>;

type QueryProjection<C extends OperationContract, Sources extends RemoteSources> = {
  input?: (...values: QuerySourceValues<Sources>) => Infer<C["input"]>;
};

type QueryOptions<C extends OperationContract, Sources extends RemoteSources> =
  Omit<RemoteResourceOptions<C>, "id" | "input" | "from" | "key" | "enabled" | "partition"> & {
    id?: string;
    from?: Sources;
    enabled?: (...values: QuerySourceValues<Sources>) => boolean;
    partition?: (...values: QuerySourceValues<Sources>) => string | number;
    /** Override the cache context. By default, cached queries use all `from` values. */
    key?: true | ((...values: QuerySourceValues<Sources>) => string | number);
  } & (
    | (
        ({} extends Infer<C["input"]>
          ? QueryProjection<C, Sources>
          : Required<QueryProjection<C, Sources>>) & { params?: never }
      )
    | {
        /** Use a fixed contract input on every read. */
        params: NoInfer<Infer<C["input"]>>;
        input?: never;
      }
    | (DirectQueryInput<C, Sources> & { from: Sources })
  );

/** Read the current state of a contract-backed query by calling it. */
export function query<
  C extends OperationContract,
  const Sources extends RemoteSources = RemoteSources,
>(
  contract: C,
  ...[options]: {} extends Infer<C["input"]>
    ? [options?: QueryOptions<C, Sources>]
    : [options: QueryOptions<C, Sources>]
): RemoteQuery<C> {
  const { params, input, key, from, enabled, partition, ...settings } = options ?? {};
  const sources = from === undefined ? [] : sourceList(from);
  const project = input === true || typeof input === "string"
    ? directQueryInput<Infer<C["input"]>>(from, input)
    : input;
  return createRemoteResource(contract, {
    ...settings,
    id: options?.id ?? `${contract.id}.query`,
    from: sources,
    input: project ?? (options && "params" in options ? () => params as Infer<C["input"]> : undefined),
    key: bindQueryKey(key, sources, options?.cache),
    enabled: bindQuerySource(enabled, sources),
    partition: bindQuerySource(partition, sources),
  }, true);
}

export function remote<C extends OperationContract>(
  contract: C,
  options: RemoteResourceOptions<C>,
): RemoteResource<C> {
  return createRemoteResource(contract, options, false);
}

function createRemoteResource<C extends OperationContract>(
  contract: C,
  options: RemoteResourceOptions<C>,
  callable: true,
): RemoteQuery<C>;
function createRemoteResource<C extends OperationContract>(
  contract: C,
  options: RemoteResourceOptions<C>,
  callable: false,
): RemoteResource<C>;
function createRemoteResource<C extends OperationContract>(
  contract: C,
  options: RemoteResourceOptions<C>,
  callable: boolean,
): RemoteResource<C> {
  const from: readonly Readable<any>[] = options.from === undefined
    ? []
    : Array.isArray(options.from)
      ? options.from
      : [options.from as Readable<any>];
  const client = remoteClient(contract, {
    ...options,
    id: options.id + ".remote",
  });
  const { key, partition } = options;
  const resource = {
    ...options,
    key: key && partition ? () => querySourceKey([partition(), key()]) : key,
    result: true,
    load: (input: Infer<C["input"]>, ctx: { signal: AbortSignal; trace: TraceToken }) =>
      client.call(input, ctx) as any,
  };
  const result = callable
    ? webResource<Infer<C["output"]>, Infer<C["input"]>>({ ...resource, callable: true })
    : webResource<Infer<C["output"]>, Infer<C["input"]>>(resource);
  result.dependencies = [...(result.dependencies ?? []), client];
  result.relations = [{ to: contract, kind: "REMOTE_CALLS" }];
  const activate = result.activate.bind(result);
  result.activate = (telemetry) => {
    client.activate(telemetry ?? silentTelemetry);
    activate(telemetry);
  };
  const projection = derive({
    id: options.id + ".result",
    from: options.key ? [result, ...from] : [result],
    compute: (snapshot) =>
      snapshot.outcome === "ok"
        ? ({
            ok: true,
            kind: "success",
            value: snapshot.data,
          } as RemoteResult<C>)
        : (snapshot.error as RemoteResult<C> | undefined),
  });
  const selections = new Map<string, Computed<unknown>>();
  let disposed = false;
  const dispose = result.dispose.bind(result);
  result.dispose = () => {
    disposed = true;
    for (const selection of selections.values()) selection.dispose();
    selections.clear();
    projection.dispose();
    dispose();
  };
  type Data = Infer<C["output"]> | undefined;
  function select<const Sources extends RemoteSources, T>(
    ...args:
      | [compute: (data: Data) => T]
      | [name: string, compute: (data: Data) => T]
      | [from: Sources, compute: (data: Data, ...values: SourceValues<Sources>) => T]
      | [name: string, from: Sources, compute: (data: Data, ...values: SourceValues<Sources>) => T]
  ): Computed<T> {
    if (disposed) throw new Error(`Disposed query: ${result.id}`);
    let name: string;
    if (typeof args[0] === "string") {
      name = args[0];
      if (selections.has(name)) throw new Error(`Duplicate query selection ${name} in ${result.id}`);
    } else {
      let index = selections.size;
      while (selections.has(String(index))) index++;
      name = String(index);
    }
    const id = `${result.id}.select.${name}`;
    const [first, second, third] = args;
    const compute = (third ?? second ?? first) as (data: Data, ...values: unknown[]) => T;
    const sources = args.length === 3
      ? args[1]
      : args.length === 2 && typeof args[0] !== "string" ? args[0] : undefined;
    const selection = derive(
      id,
      [result.data, ...(sources ? sourceList(sources) : [])],
      compute,
    );
    selections.set(name, selection);
    return selection;
  }
  return Object.assign(result, {
    result: projection,
    select,
    dataOr(fallback: Exclude<Data, undefined>, name?: string): Computed<Exclude<Data, undefined>> {
      const withFallback = (data: Data) => (data === undefined ? fallback : data) as Exclude<Data, undefined>;
      return name === undefined ? select(withFallback) : select(name, withFallback);
    },
    findById(
      id: QueryRowId<QueryItem<C>> | Readable<QueryRowId<QueryItem<C>>>,
    ): Computed<QueryItem<C> | undefined> {
      const find = (data: Data, key: unknown): QueryItem<C> | undefined => {
        const rows = data as readonly (QueryItem<C> & { id: string | number })[] | undefined;
        return rows?.find((row) => Object.is(row.id, key));
      };
      return typeof id === "string" || typeof id === "number"
        ? select((data) => find(data, id))
        : select<Readable<unknown>, QueryItem<C> | undefined>(id, find);
    },
    replace(): MutationUpdate<Infer<C["output"]>> {
      return {
        target: result,
        capture() {
          const apply = result[captureResourceUpdate]?.();
          return (value, trace) => apply?.(() => value, trace);
        },
      };
    },
    merge(combine: (current: Infer<C["output"]>, confirmed: Infer<C["output"]>) => Infer<C["output"]>):
      MutationUpdate<Infer<C["output"]>> {
      return {
        target: result,
        capture() {
          const apply = result[captureResourceUpdate]?.();
          return (confirmed, trace) => apply?.((current) => combine(current, confirmed), trace);
        },
      };
    },
    replaceBy(
      ...[field = "id" as RowKey<QueryItem<C>>]: RowKeyArgument<QueryItem<C>>
    ): MutationUpdate<QueryItem<C>> {
      return {
        target: result,
        capture() {
          const apply = result[captureResourceUpdate]?.();
          return (row, trace) => apply?.((data) => {
            if (!Array.isArray(data)) return data;
            const index = data.findIndex((item: QueryItem<C>) => Object.is(item[field], row[field]));
            if (index < 0) return data;
            const next = data.slice();
            next[index] = row;
            return next as Infer<C["output"]>;
          }, trace);
        },
      };
    },
    insertBy(
      ...[field = "id" as RowKey<QueryItem<C>>]: RowKeyArgument<QueryItem<C>>
    ): MutationUpdate<QueryItem<C>> {
      return {
        target: result,
        capture() {
          const apply = result[captureResourceUpdate]?.({ refreshWhenMissing: true });
          return (row, trace) => apply?.((data) => {
            if (!Array.isArray(data) ||
                data.some((item: QueryItem<C>) => Object.is(item[field], row[field])))
              return data;
            return [...data, row] as Infer<C["output"]>;
          }, trace);
        },
      };
    },
    reconcileBy<Field extends RowKey<QueryItem<C>>>(
      field: Field,
      { includes, compare, revision }: ReconcileOptions<C> = {},
    ): MutationUpdate<QueryItem<C>> {
      if (!options.cache || !options.partition)
        throw new TypeError("reconcileBy requires a cached query with a partition");
      return {
        target: result,
        capture() {
          const apply = result[captureResourceVariants]?.();
          return (row, trace) => apply?.((data, input) => {
            if (!Array.isArray(data)) return data;
            const index = data.findIndex((item: QueryItem<C>) => Object.is(item[field], row[field]));
            if (index >= 0 && revision && revision(data[index]) > revision(row)) return data;
            if (includes && !includes(row, input)) {
              if (index < 0) return data;
              const next = data.slice();
              next.splice(index, 1);
              return next as Infer<C["output"]>;
            }
            const next = data.slice();
            if (index < 0) next.push(row);
            else next[index] = row;
            if (compare) next.sort(compare);
            return next as Infer<C["output"]>;
          }, trace);
        },
      };
    },
    revalidatePartition(): MutationUpdate<unknown> {
      if (!options.cache || !options.partition)
        throw new TypeError("revalidatePartition requires a cached query with a partition");
      return {
        target: result,
        capture() {
          const revalidate = result[captureResourceRevalidation]?.();
          return (_output, trace) => revalidate?.(trace);
        },
      };
    },
  });
}
export function telemetryTransport(
  options: { url?: string; fetch?: typeof globalThis.fetch } = {},
): WebTelemetry & {
  flush(): Promise<void>;
  dispose(): Promise<void>;
  events: import("../neutral/protocol.js").BrowserEvent[];
} {
  const pending: import("../neutral/protocol.js").BrowserEvent[] = [],
    events: import("../neutral/protocol.js").BrowserEvent[] = [];
  let scheduled = false,
    disposed = false,
    chain = Promise.resolve();
  const flush = () => {
    scheduled = false;
    const batch = pending.splice(0, 100);
    if (!batch.length) return chain;
    chain = chain.then(async () => {
      try {
        await (options.fetch ?? globalThis.fetch)(
          options.url ?? "/_arc/telemetry",
          {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ events: batch }),
          },
        );
      } catch {
        /* Telemetry cannot fail user interactions. */
      }
    });
    if (pending.length) void flush();
    return chain;
  };
  return {
    events,
    emit(event) {
      if (disposed) return;
      events.push(event);
      if (events.length > 1000) events.shift();
      pending.push(event);
      if (!scheduled) {
        scheduled = true;
        queueMicrotask(() => void flush());
      }
    },
    flush,
    async dispose() {
      disposed = true;
      await flush();
    },
  };
}
