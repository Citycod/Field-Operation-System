import {
  evaluateRules,
  evaluateSchemaCalculations,
  evaluateSchemaCalculationsAsync,
  type CodeCalculationRequest,
  type FieldDefinition,
  type FormSchemaV1,
  type RuleEvaluationResult,
  type SchemaCalculationResult,
} from '@field/form-engine';
import { allFields } from './model';
import type { RendererValue } from './types';

/** Pure rendering preparation: no React updates, persistence or arithmetic implementation. */
export function evaluateRendererCalculations(
  schema: FormSchemaV1,
  input: RendererValue,
  definitions: readonly FieldDefinition[],
): { calculations: SchemaCalculationResult; ruleEffects: RuleEvaluationResult } {
  const formFields = allFields(schema);
  const derivedRefs = new Set(definitions.filter(f => f.type === 'calculated').flatMap(f => [f.id, f.key]));
  const base: Record<string, unknown> = { ...input.fields };
  for (const field of formFields) {
    if (field.type !== 'calculated') continue;
    base[field.key] = null;
    delete base[field.id];
  }
  const rules = schema.rules ?? [];
  const targets = formFields.filter(field => field.type !== 'calculated' && rules.some(rule =>
    rule.enabled !== false && (rule.actions ?? []).some(action => action.action === 'setValue' &&
      (action.targetFieldId === field.id || action.targetFieldId === field.key)),
  ));
  // Each pass uses the existing snapshot-based, later-matching-rule-wins evaluation.
  // Rebuild the overlay from raw inputs so an effect that stops matching is removed.
  function apply(effects: RuleEvaluationResult) {
    const next = { ...base };
    for (const field of targets) {
      const effect = effects.fieldStates[field.id] ?? effects.fieldStates[field.key];
      if (effect?.setValue !== undefined) {
        next[field.key] = effect.setValue;
        // Rules can reference IDs as well as keys; an existing alias must not
        // retain the previous input and conceal a cascading dependency.
        if (Object.hasOwn(next, field.id)) next[field.id] = effect.setValue;
      }
    }
    return next;
  }
  const same = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    targets.every(field => Object.is(a[field.key], b[field.key]));

  // Apply input-only effects before the first calculation; supplied calculated values
  // must never decide a rule. Conditions on calculated fields wait for recomputation.
  let fields = targets.length ? apply(evaluateRules(
    rules.filter(rule => (rule.conditions ?? []).every(condition => !derivedRefs.has(condition.fieldId))),
    base,
    definitions,
  )) : base;
  const seen = [fields];
  // An acyclic chain propagates at least one setValue target per pass. One final
  // pass confirms stability. Feedback that repeats or exceeds this bound fails closed.
  for (let pass = 0; ; pass++) {
    const calculations = evaluateSchemaCalculations(schema, { fields, details: input.details });
    const ruleEffects = evaluateRules(rules, calculations.fields, definitions);
    const next = apply(ruleEffects);
    if (same(fields, next)) return { calculations, ruleEffects };
    if (pass >= targets.length || seen.some(previous => same(previous, next))) {
      // The normal engine already clears all derived slots for arithmetic errors.
      // Rule instability must obey the same failure contract, including grid outputs.
      for (const field of formFields) {
        if (field.type === 'calculated') calculations.fields[field.key] = null;
      }
      for (const tab of schema.tabs) {
        if (tab.type !== 'details') continue;
        for (const row of calculations.details[tab.key]) {
          for (const column of tab.configuration.columns) {
            if (column.type === 'calculated') row.values[column.key] = null;
          }
        }
      }
      calculations.errors.push({
        code: 'UNSTABLE_RULE_CALCULATION', path: 'rules',
        message: 'Input-changing rules and calculations did not stabilize. Review their dependencies.',
      });
      return { calculations, ruleEffects: evaluateRules(rules, calculations.fields, definitions) };
    }
    fields = next;
    seen.push(fields);
  }
}
/** Pure rendering preparation: no React updates, persistence or arithmetic implementation. */
export async function evaluateRendererCalculationsAsync(
  schema: FormSchemaV1,
  input: RendererValue,
  definitions: readonly FieldDefinition[],
  runCode: (request: CodeCalculationRequest) => Promise<string | boolean>,
): Promise<{ calculations: SchemaCalculationResult; ruleEffects: RuleEvaluationResult }> {
  const formFields = allFields(schema);
  const derivedRefs = new Set(definitions.filter(f => f.type === 'calculated').flatMap(f => [f.id, f.key]));
  const base: Record<string, unknown> = { ...input.fields };
  for (const field of formFields) {
    if (field.type !== 'calculated') continue;
    base[field.key] = null;
    delete base[field.id];
  }
  const rules = schema.rules ?? [];
  const targets = formFields.filter(field => field.type !== 'calculated' && rules.some(rule =>
    rule.enabled !== false && (rule.actions ?? []).some(action => action.action === 'setValue' &&
      (action.targetFieldId === field.id || action.targetFieldId === field.key)),
  ));
  // Each pass uses the existing snapshot-based, later-matching-rule-wins evaluation.
  // Rebuild the overlay from raw inputs so an effect that stops matching is removed.
  function apply(effects: RuleEvaluationResult) {
    const next = { ...base };
    for (const field of targets) {
      const effect = effects.fieldStates[field.id] ?? effects.fieldStates[field.key];
      if (effect?.setValue !== undefined) {
        next[field.key] = effect.setValue;
        // Rules can reference IDs as well as keys; an existing alias must not
        // retain the previous input and conceal a cascading dependency.
        if (Object.hasOwn(next, field.id)) next[field.id] = effect.setValue;
      }
    }
    return next;
  }
  const same = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    targets.every(field => Object.is(a[field.key], b[field.key]));

  // Apply input-only effects before the first calculation; supplied calculated values
  // must never decide a rule. Conditions on calculated fields wait for recomputation.
  let fields = targets.length ? apply(evaluateRules(
    rules.filter(rule => (rule.conditions ?? []).every(condition => !derivedRefs.has(condition.fieldId))),
    base,
    definitions,
  )) : base;
  const seen = [fields];
  // An acyclic chain propagates at least one setValue target per pass. One final
  // pass confirms stability. Feedback that repeats or exceeds this bound fails closed.
  for (let pass = 0; ; pass++) {
    const calculations = await evaluateSchemaCalculationsAsync(schema, { fields, details: input.details }, runCode);
    const ruleEffects = evaluateRules(rules, calculations.fields, definitions);
    const next = apply(ruleEffects);
    if (same(fields, next)) return { calculations, ruleEffects };
    if (pass >= targets.length || seen.some(previous => same(previous, next))) {
      // The normal engine already clears all derived slots for arithmetic errors.
      // Rule instability must obey the same failure contract, including grid outputs.
      for (const field of formFields) {
        if (field.type === 'calculated') calculations.fields[field.key] = null;
      }
      for (const tab of schema.tabs) {
        if (tab.type !== 'details') continue;
        for (const row of calculations.details[tab.key]) {
          for (const column of tab.configuration.columns) {
            if (column.type === 'calculated') row.values[column.key] = null;
          }
        }
      }
      calculations.errors.push({
        code: 'UNSTABLE_RULE_CALCULATION', path: 'rules',
        message: 'Input-changing rules and calculations did not stabilize. Review their dependencies.',
      });
      return { calculations, ruleEffects: evaluateRules(rules, calculations.fields, definitions) };
    }
    fields = next;
    seen.push(fields);
  }
}
