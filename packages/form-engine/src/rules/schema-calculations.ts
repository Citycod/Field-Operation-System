import type { FormSchemaV1 } from "../schema/form-schema";
import type { CalculationConfig, FieldDefinition } from "../schema/fields";
import type { AdvancedCalculation } from "../schema/calculation-contracts";
import type { ReusableFormulaCalculation } from "../schema/reusable-formulas";
import { evaluatePinnedFormula, validateFormulaPinSet } from './reusable-formulas';
import { evaluateCalculations } from "./calculation-evaluator";
import { extractFormulaFieldReferences } from "./formula-evaluator";
import {
  CalculationFailure,
  evaluateAdvancedExpression,
  parseAdvancedExpression,
  validCalculationName,
  validateDecimalPolicy,
} from "./advanced-expression";

export interface CalculationIssue {
  code: string;
  path: string;
  message: string;
}
export interface CalculationRow {
  id: string;
  values: Record<string, unknown>;
}
export interface SchemaCalculationResult {
  fields: Record<string, unknown>;
  details: Record<string, CalculationRow[]>;
  errors: CalculationIssue[];
}
export interface CodeCalculationRequest {
  version: import('../schema/reusable-formulas').FormulaVersionSnapshot;
  inputs: Record<string, unknown>;
}
const own = (value: object, key: string) =>
  Object.prototype.hasOwnProperty.call(value, key);
function error(code: string, message: string): never {
  throw new CalculationFailure(code, message);
}

export function calculationReferences(config: CalculationConfig): string[] {
  const execution = config.execution;
  if (!execution)
    return config.formula
      ? extractFormulaFieldReferences(config.formula)
      : (config.operands ?? []);
  if (execution.version !== 2)
    return error("VERSION", "Unsupported calculation version.");
  validateDecimalPolicy(execution.policy);
  if (execution.language === 'reusable') {
    if (!execution.formulaVersionId || !execution.inputs || typeof execution.inputs !== 'object' || Array.isArray(execution.inputs)) error('CONFIG', 'Reusable formula binding is invalid.');
    return Object.values(execution.inputs).filter(binding => binding?.kind === 'reference').map(binding => (binding as { ref: string }).ref);
  }
  if (execution.language !== "expression")
    return error(
      "RUNTIME_UNAVAILABLE",
      "Isolated code execution is unavailable in Stage 2.",
    );
  const variables = execution.variables ?? {};
  if (
    !variables ||
    typeof variables !== "object" ||
    Array.isArray(variables) ||
    Object.keys(variables).length > 64
  )
    return error("VARIABLE", "Invalid local variables.");
  const result = new Set<string>();
  const visiting = new Set<string>();
  const done = new Set<string>();
  function collect(source: string) {
    for (const ref of parseAdvancedExpression(source).references) {
      if (own(variables, ref)) visit(ref);
      else result.add(ref);
    }
  }
  function visit(name: string) {
    if (!validCalculationName(name))
      error("VARIABLE", `Invalid variable name ${name}.`);
    if (visiting.has(name))
      error("CIRCULAR_CALCULATION", `Circular variable dependency at ${name}.`);
    if (done.has(name)) return;
    visiting.add(name);
    collect(variables[name]);
    visiting.delete(name);
    done.add(name);
  }
  Object.keys(variables).forEach(visit);
  if (config.formula) collect(config.formula);
  else
    (config.operands ?? []).forEach((ref) => {
      if (own(variables, ref)) visit(ref);
      else result.add(ref);
    });
  return [...result];
}

export function validateCalculationExecution(
  config: CalculationConfig,
): string[] {
  try {
    if (config.execution !== undefined) {
      if (!config.execution || typeof config.execution !== "object")
        error("CONFIG", "Invalid execution contract.");
      calculationReferences(config);
      if (config.execution.language !== 'reusable' && !config.formula && !config.source && !config.operands?.length)
        error("CONFIG", "Calculation requires a formula, operands or source.");
    }
    return [];
  } catch (e) {
    return [e instanceof Error ? e.message : "Invalid execution contract."];
  }
}

export function validateSchemaCalculationGraph(
  schema: FormSchemaV1,
): CalculationIssue[] {
  const details = Object.fromEntries(
    schema.tabs
      .filter((t) => t.type === "details")
      .map((t) => [t.key, [{ id: "validation-row", values: {} }]]),
  );
  return evaluateSchemaCalculations(schema, {
    fields: {},
    details,
  }).errors.filter((issue) =>
    [
      "REFERENCE",
      "CIRCULAR_CALCULATION",
      "VERSION",
      "CONFIG",
      "POLICY",
      "VARIABLE",
      "SYNTAX",
      "RUNTIME_UNAVAILABLE",
    ].includes(issue.code),
  );
}

/** Shared by Preview and submission. Derived values are never trusted as input. */
function* evaluateSchemaCalculationsSteps(
  schema: FormSchemaV1,
  input: {
    fields: Record<string, unknown>;
    details?: Record<string, CalculationRow[]>;
  },
): Generator<CodeCalculationRequest, SchemaCalculationResult, string | boolean> {
  const result: SchemaCalculationResult = {
    fields: { ...input.fields },
    details: Object.create(null),
    errors: [],
  };
  const topFields = [
    ...schema.header.sections.flatMap((s) => s.fields),
    ...schema.tabs.flatMap((t) =>
      t.type === "form" ? t.sections.flatMap((s) => s.fields) : [],
    ),
  ];
  const top = new Map(
    topFields.flatMap(
      (f) =>
        [
          [f.key, f],
          [f.id, f],
        ] as const,
    ),
  );
  const grids = schema.tabs.filter((t) => t.type === "details");
  const nodes = new Map<
    string,
    {
      field: FieldDefinition;
      values: Record<string, unknown>;
      row?: { tab: string; index: number };
    }
  >();
  const pathFor = (field: FieldDefinition, tab?: string, index?: number) =>
    tab === undefined
      ? `fields.${field.key}`
      : `details.${tab}.${index}.${field.key}`;
  for (const field of topFields)
    if (field.type === "calculated") {
      result.fields[field.key] = null;
      delete result.fields[field.id];
      nodes.set(pathFor(field), { field, values: result.fields });
    }
  for (const tab of grids) {
    const raw =
      input.details && own(input.details, tab.key)
        ? input.details[tab.key]
        : input.details && own(input.details, tab.id)
          ? input.details[tab.id]
          : [];
    const rows = raw.map((row) => ({ id: row.id, values: { ...row.values } }));
    result.details[tab.key] = rows;
    rows.forEach((row, index) =>
      tab.configuration.columns.forEach((column) => {
        if (column.type !== "calculated") return;
        row.values[column.key] = null;
        delete row.values[column.id];
        nodes.set(pathFor(column as FieldDefinition, tab.key, index), {
          field: column as FieldDefinition,
          values: row.values,
          row: { tab: tab.key, index },
        });
      }),
    );
  }
  function reference(
    node: typeof nodes extends Map<string, infer N> ? N : never,
    ref: string,
  ): { path?: string; value: () => unknown } {
    const parts = ref.split(".");
    let field: FieldDefinition | undefined;
    if (node.row && (parts.length === 1 || parts[0] === "row")) {
      const tab = grids.find((t) => t.key === node.row!.tab)!;
      field = tab.configuration.columns.find(
        (c) =>
          c.key === parts[parts.length - 1] || c.id === parts[parts.length - 1],
      ) as FieldDefinition | undefined;
      if (field)
        return {
          path:
            field.type === "calculated"
              ? pathFor(field, tab.key, node.row.index)
              : undefined,
          value: () => node.values[field!.key],
        };
      if (parts[0] === "row")
        error("REFERENCE", `Unknown row reference ${ref}.`);
    }
    if (parts.length > 1 && parts[0] !== "fields")
      error("REFERENCE", `Unknown scope ${ref}.`);
    field = top.get(parts[parts.length - 1]);
    if (!field) error("REFERENCE", `Unknown field reference ${ref}.`);
    return {
      path: field!.type === "calculated" ? pathFor(field!) : undefined,
      value: () => result.fields[field!.key],
    };
  }
  function sourceRows(source: string) {
    const [tabKey, columnKey, extra] = source.split(".");
    const tab = grids.find((t) => t.key === tabKey || t.id === tabKey);
    const col = tab?.configuration.columns.find((c) => c.key === columnKey);
    if (!tab || !col || extra)
      return error("REFERENCE", `Invalid grid source ${source}.`);
    return { tab, col, rows: result.details[tab.key] };
  }
  const dependencies = new Map<string, string[]>();
  for (const [path, node] of nodes) {
    try {
      const config =
        node.field.type === "calculated"
          ? node.field.calculationConfig
          : undefined;
      if (!config) error("CONFIG", "Calculated field has no configuration.");
      const deps = calculationReferences(config!)
        .map((ref) => reference(node, ref).path)
        .filter((p): p is string => !!p);
      if (config!.source) {
        const { tab, col, rows } = sourceRows(config!.source);
        if (col.type === "calculated")
          rows.forEach((_, i) =>
            deps.push(pathFor(col as FieldDefinition, tab.key, i)),
          );
      }
      dependencies.set(path, deps);
    } catch (e) {
      addIssue(path, e);
    }
  }
  function addIssue(path: string, e: unknown) {
    result.errors.push({
      path,
      code: e instanceof CalculationFailure ? e.code : "CALCULATION",
      message: e instanceof Error ? e.message : "Calculation failed.",
    });
  }
  const sorted: string[] = [],
    active = new Set<string>(),
    done = new Set<string>();
  function visit(path: string) {
    if (active.has(path))
      error(
        "CIRCULAR_CALCULATION",
        `Circular calculation dependency at ${path}.`,
      );
    if (done.has(path)) return;
    active.add(path);
    for (const dep of dependencies.get(path) ?? []) visit(dep);
    active.delete(path);
    done.add(path);
    sorted.push(path);
  }
  try {
    nodes.forEach((_, path) => visit(path));
  } catch (e) {
    addIssue("calculations", e);
  }
  if (result.errors.length) return result;
  for (const path of sorted) {
    const node = nodes.get(path)!;
    const config = (
      node.field as Extract<FieldDefinition, { type: "calculated" }>
    ).calculationConfig;
    try {
      let computed: string | number | boolean | null;
      if (config.execution?.language === 'reusable') {
        const execution = config.execution as ReusableFormulaCalculation;
        const pin = schema.formulaPins?.find(pin => pin.rootVersionId === execution.formulaVersionId);
        if (!pin) error('REFERENCE', `Pinned formula ${execution.formulaVersionId} is missing from this form version.`);
        const root = validateFormulaPinSet(pin!).at(-1)!;
        if (root.output.roundingScope === 'per-row' && !node.row || root.output.roundingScope === 'form-result' && node.row)
          error('POLICY', `Formula ${root.id} rounding scope does not match its form or grid placement.`);
        const pinnedPolicy = root.output.policy;
        if (pinnedPolicy.id !== execution.policy.id || pinnedPolicy.scale !== execution.policy.scale ||
            pinnedPolicy.significantDigits !== execution.policy.significantDigits ||
            pinnedPolicy.rounding !== execution.policy.rounding || pinnedPolicy.roundingStage !== execution.policy.roundingStage)
          error('POLICY', 'Formula output policy differs from the pinned version.');
        if (root.engineVersion === 'quickjs-v1') {
          const inputs: Record<string, unknown> = {};
          for (const parameter of root.parameters) {
            const binding = execution.inputs[parameter.key];
            const value = binding?.kind === 'constant' ? binding.value : binding?.kind === 'reference' ? reference(node, binding.ref).value() : parameter.defaultValue;
            if (parameter.required && (value === undefined || value === null || value === '')) error('MISSING_VALUE', `Missing required formula input ${parameter.key}.`);
            if (value !== undefined) inputs[parameter.key] = value;
          }
          computed = yield { version: root, inputs };
        } else computed = evaluatePinnedFormula(pin!, execution.inputs, ref => reference(node, ref).value()) as string | boolean;
      } else if (config.execution) {
        const execution = config.execution as AdvancedCalculation;
        const variables = execution.variables ?? {};
        const cache = new Map<string, unknown>();
        const resolve = (ref: string): unknown => {
          if (own(variables, ref)) {
            if (!cache.has(ref))
              cache.set(
                ref,
                evaluateAdvancedExpression(
                  variables[ref],
                  resolve,
                  execution.policy,
                  true,
                ),
              );
            return cache.get(ref);
          }
          return reference(node, ref).value();
        };
        if (config.formula)
          computed = evaluateAdvancedExpression(
            config.formula,
            resolve,
            execution.policy,
          );
        else {
          const refs = config.operands ?? [];
          let values: unknown[] = refs.map(resolve);
          if (config.source) {
            const s = sourceRows(config.source);
            values = s.rows.map((row) => row.values[s.col.key]);
          }
          const names = values.map((_, i) => `value_${i}`);
          let expr: string;
          if (config.operation === "count") expr = String(values.length);
          else if (!values.length && ["sum", "add"].includes(config.operation))
            expr = "0";
          else if (!values.length)
            error("MISSING_VALUE", "Calculation requires numeric inputs.");
          else if (["sum", "min", "max"].includes(config.operation))
            expr = `${config.operation.toUpperCase()}(${names.join(",")})`;
          else {
            const op = (
              { add: "+", subtract: "-", multiply: "*", divide: "/" } as Record<
                string,
                string
              >
            )[config.operation];
            if (!op || (config.operation === "divide" && values.length !== 2))
              error("CONFIG", "Invalid operation or operand count.");
            expr = names.join(op!);
          }
          computed = evaluateAdvancedExpression(
            expr!,
            (ref) => values[Number(ref.slice(6))],
            execution.policy,
          );
        }
      } else {
        const values: Record<string, unknown> = {};
        const refs = calculationReferences(config);
        for (const ref of refs) values[ref] = reference(node, ref).value();
        const details: Record<string, Array<Record<string, unknown>>> = {};
        if (config.source) {
          const s = sourceRows(config.source);
          details[config.source.split(".")[0]] = s.rows.map(
            (row) => row.values,
          );
        }
        const legacy = evaluateCalculations([node.field], values, details);
        if (legacy.errors.length)
          error("CALCULATION", legacy.errors.join("; "));
        computed = legacy.values[node.field.key];
        if (computed === null || computed === undefined)
          error("MISSING_VALUE", `No result for ${node.field.label}.`);
      }
      node.values[node.field.key] = computed!;
    } catch (e) {
      addIssue(path, e);
    }
  }
  // Fail the evaluation as a whole, including dependent values. Never retain supplied/stale results.
  if (result.errors.length)
    nodes.forEach((node) => {
      node.values[node.field.key] = null;
    });
  return result;
}

/** Synchronous path used by existing expression formulas. Code formulas fail closed here. */
export function evaluateSchemaCalculations(schema: FormSchemaV1, input: { fields: Record<string, unknown>; details?: Record<string, CalculationRow[]> }): SchemaCalculationResult {
  const steps = evaluateSchemaCalculationsSteps(schema, input);
  let state = steps.next();
  while (!state.done) state = steps.throw(new CalculationFailure('ASYNC_REQUIRED', 'Code formula requires the isolated server runtime.'));
  return state.value;
}

/** Same dependency graph and value semantics, with isolated code execution injected by the host. */
export async function evaluateSchemaCalculationsAsync(schema: FormSchemaV1, input: { fields: Record<string, unknown>; details?: Record<string, CalculationRow[]> }, runCode: (request: CodeCalculationRequest) => Promise<string | boolean>): Promise<SchemaCalculationResult> {
  const steps = evaluateSchemaCalculationsSteps(schema, input);
  let state = steps.next();
  while (!state.done) {
    try { state = steps.next(await runCode(state.value)); }
    catch (error) { state = steps.throw(error); }
  }
  return state.value;
}
