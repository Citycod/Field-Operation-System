import Decimal from 'decimal.js';
import type { FormSchemaV1 } from '../schema/form-schema';
import type { CalculationConfig } from '../schema/fields';
import type { FormulaBinding, FormulaParameter, FormulaPinSet, FormulaValue, FormulaVersionSnapshot, FormulaValueType } from '../schema/reusable-formulas';
import { CalculationFailure, evaluateAdvancedExpression, parseAdvancedExpression, validCalculationName, validateDecimalPolicy } from './advanced-expression';

const modes = { 'half-up': Decimal.ROUND_HALF_UP, 'half-even': Decimal.ROUND_HALF_EVEN, down: Decimal.ROUND_DOWN, floor: Decimal.ROUND_FLOOR, ceil: Decimal.ROUND_CEIL } as const;
const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const fail = (code: string, message: string): never => { throw new CalculationFailure(code, message); };

export function schemaReusableFormulaVersionIds(schema: FormSchemaV1): string[] {
  const fields: Array<{ type: string; calculationConfig?: CalculationConfig }> = [
    ...schema.header.sections.flatMap(section => section.fields),
    ...schema.tabs.filter(tab => tab.type === 'form').flatMap(tab => tab.sections.flatMap(section => section.fields)),
    ...schema.tabs.filter(tab => tab.type === 'details').flatMap(tab => tab.configuration.columns),
  ];
  return [...new Set(fields.flatMap(field => field.type === 'calculated' && field.calculationConfig?.execution?.language === 'reusable'
    ? [field.calculationConfig.execution.formulaVersionId] : []))];
}
const decimal = (value: unknown, label: string) => {
  if (typeof value !== 'string' || value.length > 256 || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) fail('TYPE', `${label} must be a decimal string.`);
  return value;
};
function typed(value: unknown, type: FormulaValueType, label: string): FormulaValue {
  if (type === 'decimal') return decimal(value, label) as string;
  if (typeof value !== type) fail('TYPE', `${label} must be ${type}.`);
  return value as FormulaValue;
}
function checkBindings(bindings: Record<string, FormulaBinding>, parameters: FormulaParameter[], label: string) {
  if (!bindings || typeof bindings !== 'object' || Array.isArray(bindings)) fail('CONFIG', `${label} bindings are invalid.`);
  const names = new Set(parameters.map(p => p.key));
  for (const key of Object.keys(bindings)) {
    if (!names.has(key)) fail('REFERENCE', `${label} has unknown parameter ${key}.`);
    const binding = bindings[key];
    if (!binding || typeof binding !== 'object' || !['constant', 'reference'].includes(binding.kind)) fail('CONFIG', `${label}.${key} binding is invalid.`);
    if (binding.kind === 'reference' && !validCalculationName(binding.ref.replace(/^(fields|row)\./, ''))) fail('REFERENCE', `${label}.${key} reference is invalid.`);
    if (binding.kind === 'constant') typed(binding.value, parameters.find(p => p.key === key)!.type, `${label}.${key}`);
  }
  for (const p of parameters) if (p.required && !own(bindings, p.key) && p.defaultValue === undefined) fail('CONFIG', `${label}.${p.key} is required.`);
}

export function validateFormulaPinSet(pin: FormulaPinSet): FormulaVersionSnapshot[] {
  if (!pin || !Array.isArray(pin.versions) || pin.versions.length < 1 || pin.versions.length > 64) fail('CONFIG', 'Formula pin closure is invalid.');
  const byId = new Map<string, FormulaVersionSnapshot>();
  for (const version of pin.versions) {
    if (!version || !version.id || !version.formulaId || !Number.isSafeInteger(version.version) || version.version < 1 || !['expression-v2', 'quickjs-v1'].includes(version.engineVersion) || byId.has(version.id)) fail('VERSION', 'Formula version identity is invalid or duplicated.');
    if (!version.output || !['decimal', 'boolean', 'string'].includes(version.output.type)) fail('TYPE', `Formula ${version.id} output type is invalid.`);
    if (version.output.type === 'decimal' && !['per-row', 'form-result'].includes(version.output.roundingScope ?? '')) fail('POLICY', `Formula ${version.id} must define whether rounding applies per grid row or to a form result.`);
    validateDecimalPolicy(version.output.policy);
    if (!Array.isArray(version.parameters) || version.parameters.length > 32 || !Array.isArray(version.dependencies) || version.dependencies.length > 32) fail('CONFIG', `Formula ${version.id} contract is too large or invalid.`);
    const names = new Set<string>();
    for (const p of version.parameters) {
      if (!p || !validCalculationName(p.key) || !['decimal', 'boolean', 'string'].includes(p.type) || typeof p.required !== 'boolean' || names.has(p.key)) fail('CONFIG', `Formula ${version.id} parameter is invalid or duplicated.`);
      if (p.defaultValue !== undefined) typed(p.defaultValue, p.type, p.key);
      names.add(p.key);
    }
    for (const dep of version.dependencies) {
      if (!dep || !validCalculationName(dep.alias) || names.has(dep.alias)) fail('CONFIG', `Formula ${version.id} dependency alias is invalid or duplicated.`);
      names.add(dep.alias);
    }
    if (version.engineVersion === 'expression-v2') {
      if (typeof version.expression !== 'string' || version.code !== undefined) fail('CONFIG', `Formula ${version.id} expression contract is invalid.`);
      for (const ref of parseAdvancedExpression(version.expression).references) if (!names.has(ref)) fail('REFERENCE', `Formula ${version.id} references unknown input ${ref}.`);
    } else if (typeof version.code !== 'string' || version.code.length < 1 || version.code.length > 32_000 || typeof version.compiledCode !== 'string' || version.compiledCode.length < 1 || version.compiledCode.length > 64_000 || !['javascript', 'typescript'].includes(version.codeLanguage ?? '') || version.dependencies.length > 0) {
      fail('CONFIG', `Formula ${version.id} isolated code contract is invalid or contains unsupported nested formulas.`);
    }
    byId.set(version.id, version);
  }
  const active = new Set<string>(), done = new Set<string>(), order: FormulaVersionSnapshot[] = [];
  function visit(id: string) {
    if (active.has(id)) fail('CIRCULAR_CALCULATION', `Circular formula dependency at ${id}.`);
    const version = byId.get(id) ?? fail('REFERENCE', `Pinned formula version ${id} is missing.`);
    if (done.has(id)) return;
    active.add(id);
    for (const dep of version.dependencies) {
      const child = byId.get(dep.formulaVersionId) ?? fail('REFERENCE', `Pinned nested formula ${dep.formulaVersionId} is missing.`);
      checkBindings(dep.inputs, child.parameters, dep.alias);
      for (const [key, binding] of Object.entries(dep.inputs)) if (binding.kind === 'reference') {
        const parent = version.parameters.find(p => p.key === binding.ref) ?? fail('REFERENCE', `Nested input ${binding.ref} is not a parent parameter.`);
        const childParameter = child.parameters.find(p => p.key === key)!;
        if (parent.type !== childParameter.type) fail('TYPE', `Nested input ${binding.ref} has incompatible type.`);
      }
      visit(dep.formulaVersionId);
    }
    active.delete(id); done.add(id); order.push(version);
  }
  visit(pin.rootVersionId);
  if (done.size !== byId.size) fail('CONFIG', 'Formula closure contains an unpinned or unrelated version.');
  return order;
}

export function validateReusableBindings(pin: FormulaPinSet, bindings: Record<string, FormulaBinding>): void {
  const versions = validateFormulaPinSet(pin);
  const root = versions.find(version => version.id === pin.rootVersionId)!;
  checkBindings(bindings, root.parameters, root.id);
}

export function evaluatePinnedFormula(pin: FormulaPinSet, bindings: Record<string, FormulaBinding>, resolveRef: (ref: string) => unknown): FormulaValue {
  const order = validateFormulaPinSet(pin);
  if (order.some(version => version.engineVersion !== 'expression-v2')) fail('RUNTIME_UNAVAILABLE', 'Custom code formulas require the isolated asynchronous runtime.');
  const byId = new Map(order.map(v => [v.id, v]));
  const root = byId.get(pin.rootVersionId)!;
  checkBindings(bindings, root.parameters, root.id);
  function run(version: FormulaVersionSnapshot, inputs: Record<string, FormulaBinding>, parent?: Record<string, FormulaValue>): FormulaValue {
    const values: Record<string, FormulaValue | undefined> = Object.create(null);
    for (const parameter of version.parameters) {
      const binding = inputs[parameter.key];
      const raw = binding?.kind === 'constant' ? binding.value : binding?.kind === 'reference' ? (parent ? parent[binding.ref] : resolveRef(binding.ref)) : parameter.defaultValue;
      if (parameter.required && (raw === undefined || raw === null || raw === '')) fail('MISSING_VALUE', `Missing required formula input ${parameter.key}.`);
      values[parameter.key] = raw === undefined ? undefined : typed(raw, parameter.type, parameter.key);
    }
    const dependencies = new Map(version.dependencies.map(dep => [dep.alias, dep]));
    const resolving = new Set<string>();
    const resolve = (ref: string): FormulaValue | undefined => {
      if (own(values, ref)) return values[ref];
      const dep = dependencies.get(ref) ?? fail('REFERENCE', `Unknown formula input ${ref}.`);
      if (resolving.has(ref)) fail('CIRCULAR_CALCULATION', `Circular formula alias ${ref}.`);
      resolving.add(ref);
      try { values[ref] = run(byId.get(dep.formulaVersionId)!, dep.inputs, values as Record<string, FormulaValue>); }
      finally { resolving.delete(ref); }
      return values[ref];
    };
    const output = evaluateAdvancedExpression(version.expression, resolve, version.output.policy, true);
    if (version.output.type === 'decimal') {
      if (!Decimal.isDecimal(output)) fail('TYPE', `Formula ${version.id} must return a decimal.`);
      return (output as Decimal).toFixed(version.output.policy.scale, modes[version.output.policy.rounding]);
    }
    return typed(output, version.output.type, `Formula ${version.id} output`);
  }
  return run(root, bindings);
}
