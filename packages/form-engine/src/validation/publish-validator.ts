import { FormSchemaV1 } from '../schema/form-schema';
import { FieldDefinition } from '../schema/fields';
import { DetailsColumnDefinition } from '../schema/tabs';
import { extractFormulaFieldReferences } from '../rules/formula-evaluator';
import { validateDraftSchema } from './draft-validator';
import { ValidationResult } from './types';
import { validateRulesSemantic, validateCalculationsSemantic } from './rules-validator';
import { validateListViewSemantic } from './list-view-validator';
import { validateWorkflowSemantic } from './workflow-validator';
import { validateSchemaCalculationGraph } from '../rules/schema-calculations';
import { validateReusableBindings } from '../rules/reusable-formulas';

export interface PublishDataSourceSnapshot {
  id?: string;
  key: string;
  status?: 'active' | 'inactive' | 'archived';
  fields?: ReadonlyArray<{ key: string }>;
}

export interface PublishValidationContext {
  dataSources?: readonly PublishDataSourceSnapshot[];
  activeMemberUserIds?: Set<string>;
  /** Set only by the server after resolving every pin against the tenant library. */
  verifiedFormulaPins?: boolean;
}

export function validatePublishableSchema(
  schema: unknown,
  context?: PublishValidationContext,
): ValidationResult {
  const result = validateDraftSchema(schema);
  if (!result.valid) return result;
  const s = schema as FormSchemaV1;
  const fail = (path: string, code: string, message: string) => result.errors.push({ path, code, message });
  const fields: (FieldDefinition | DetailsColumnDefinition)[] = s.header.sections.flatMap(section => section.fields);
  for (const tab of s.tabs) {
    if (tab.type === 'form') fields.push(...tab.sections.flatMap(section => section.fields));
    if (tab.type === 'details') fields.push(...tab.configuration.columns);
  }
  const formFields = s.header.sections.flatMap(section => section.fields).concat(
    s.tabs.flatMap(tab => tab.type === 'form' ? tab.sections.flatMap(section => section.fields) : []),
  );
  const formFieldByKey = new Map(formFields.map(field => [field.key, field]));
  const priorityKey = s.layout?.documentHeader?.priorityFieldKey;
  if (s.layout?.documentHeader?.enabled && s.settings.publicAccess?.enabled) fail('layout.documentHeader', 'PUBLIC_DOCUMENT_NUMBER_UNSUPPORTED', 'Document numbers require an authenticated form.');
  if (s.layout?.documentHeader?.enabled && s.settings.referenceNumber?.enabled === false) fail('settings.referenceNumber.enabled', 'DOCUMENT_NUMBER_REQUIRED', 'Enable document numbering for the document header.');
  if (s.layout?.documentHeader?.enabled && !/^[A-Z][A-Z0-9]{0,9}$/.test(s.settings.referenceNumber?.prefix ?? 'DOC')) fail('settings.referenceNumber.prefix', 'INVALID_DOCUMENT_PREFIX', 'Use 1–10 uppercase letters or digits, starting with a letter.');
  if (priorityKey && !formFieldByKey.has(priorityKey)) fail('layout.documentHeader.priorityFieldKey', 'MISSING_LAYOUT_REFERENCE', 'Select an existing priority field.');
  for (const [index, tab] of s.tabs.entries()) {
    if (tab.type !== 'details' || !tab.configuration.totals) continue;
    for (const key of ['subtotalFieldKey', 'taxFieldKey', 'grandTotalFieldKey'] as const) {
      const ref = tab.configuration.totals[key];
      if ((!ref && key !== 'taxFieldKey') || (ref && formFieldByKey.get(ref)?.type !== 'calculated')) fail(`tabs[${index}].configuration.totals.${key}`, 'MISSING_LAYOUT_REFERENCE', 'Select an existing calculated form field.');
    }
    const currency = tab.configuration.totals.currencyFieldKey;
    if (currency && !formFieldByKey.has(currency)) fail(`tabs[${index}].configuration.totals.currencyFieldKey`, 'MISSING_LAYOUT_REFERENCE', 'Select an existing currency field.');
  }
  const template = s.settings?.documentTemplate;
  if (template) {
    const formFields = fields.filter((field): field is FieldDefinition =>
      s.header.sections.some(section => section.fields.includes(field as FieldDefinition)) ||
      s.tabs.some(tab => tab.type === 'form' && tab.sections.some(section => section.fields.includes(field as FieldDefinition))));
    const keys = new Set(formFields.map(field => field.key));
    if (!keys.has(template.recipientFieldKey))
      fail('settings.documentTemplate.recipientFieldKey', 'BROKEN_DOCUMENT_RECIPIENT', 'Recipient field must exist on the form.');
    const placeholders = template.body.matchAll(/{{\s*([^{}]+?)\s*}}/g);
    for (const match of placeholders) {
      if (!keys.has(match[1])) fail('settings.documentTemplate.body', 'BROKEN_DOCUMENT_PLACEHOLDER', `Unknown template field ${match[1]}.`);
    }
    if (template.body.replace(/{{\s*[^{}]+?\s*}}/g, '').includes('{{') || template.body.includes('}}') && /}}/.test(template.body.replace(/{{\s*[^{}]+?\s*}}/g, '')))
      fail('settings.documentTemplate.body', 'INVALID_DOCUMENT_PLACEHOLDER', 'Template has an incomplete placeholder.');
  }
  if (context?.dataSources) {
    for (const field of fields) {
      if (field.type !== 'lookup' || !field.lookupConfig) continue;
      const path = `field[${field.id}].lookupConfig`;
      const target = field.lookupConfig.targetEntity?.trim();
      const matched = context.dataSources.find(
        ds => ds.key === target || (ds.id && ds.id === target),
      );
      if (!matched) {
        fail(`${path}.targetEntity`, 'BROKEN_LOOKUP_SOURCE', `Lookup data source "${target}" does not exist`);
        continue;
      }
      if (matched.status && matched.status !== 'active') {
        fail(`${path}.targetEntity`, 'INACTIVE_LOOKUP_SOURCE', `Lookup data source "${target}" is not active`);
      }
      if (matched.fields && matched.fields.length > 0) {
        const fieldKeys = new Set(matched.fields.map(f => f.key));
        if (!fieldKeys.has(field.lookupConfig.displayField)) {
          fail(`${path}.displayField`, 'BROKEN_LOOKUP_FIELD', `Lookup display field "${field.lookupConfig.displayField}" does not exist on data source "${matched.key}"`);
        }
        if (!fieldKeys.has(field.lookupConfig.valueField)) {
          fail(`${path}.valueField`, 'BROKEN_LOOKUP_FIELD', `Lookup value field "${field.lookupConfig.valueField}" does not exist on data source "${matched.key}"`);
        }
      }
    }
  }
  const ids = new Set(fields.map(field => field.id));
  const keys = new Set(fields.map(field => field.key));
  for (const [r, rule] of s.rules.entries()) {
    for (const [c, condition] of rule.conditions.entries()) {
      if (!ids.has(condition.fieldId)) fail(`rules[${r}].conditions[${c}].fieldId`, 'BROKEN_RULE_REF', 'Rule source field does not exist');
    }
    for (const [a, action] of rule.actions.entries()) {
      if (!ids.has(action.targetFieldId)) fail(`rules[${r}].actions[${a}].targetFieldId`, 'BROKEN_RULE_REF', 'Rule target field does not exist');
    }
  }
  for (const field of fields) {
    if (field.type !== 'calculated' || !field.calculationConfig) continue;
    const config = field.calculationConfig;
    if (config.execution?.language === 'reusable') {
      const reusable = config.execution;
      const path = `field[${field.id}].calculationConfig.execution`;
      if (!context?.verifiedFormulaPins) {
        fail(path, 'REUSABLE_FORMULA_UNVERIFIED', 'A reusable formula needs a published, tenant-authorized library version before this form can be published.');
      } else {
        const pin = s.formulaPins?.find(pin => pin.rootVersionId === reusable.formulaVersionId);
        if (!pin) fail(path, 'REUSABLE_FORMULA_MISSING_PIN', 'The selected formula version is not pinned.');
        else try { validateReusableBindings(pin, reusable.inputs); }
        catch (error) { fail(path, 'REUSABLE_FORMULA_INVALID', error instanceof Error ? error.message : 'Formula binding is invalid.'); }
      }
      continue;
    }
    if (config.execution) continue;
    const path = `field[${field.id}].calculationConfig`;
    if (!config.source && !config.operands?.length && !config.formula) {
      fail(path, 'INVALID_CALCULATION_CONFIG', 'A calculation needs operands, a formula, or a grid source');
    }
    for (const [i, operand] of (config.operands ?? []).entries()) {
      if (!ids.has(operand) && !keys.has(operand)) fail(`${path}.operands[${i}]`, 'BROKEN_CALCULATION_REF', 'Calculation operand does not exist');
    }
    if (config.formula && typeof config.formula === 'string') {
      const deps = extractFormulaFieldReferences(config.formula);
      for (const dep of deps) {
        if (!ids.has(dep) && !keys.has(dep)) {
          fail(`${path}.formula`, 'BROKEN_CALCULATION_REF', `Formula references non-existent field "${dep}"`);
        }
      }
    }
    if (config.source) {
      const [tabKey, columnKey, extra] = config.source.split('.');
      const tab = s.tabs.find(tab => tab.key === tabKey);
      if (extra !== undefined || tab?.type !== 'details' || !tab.configuration.columns.some(column => column.key === columnKey)) {
        fail(`${path}.source`, 'BROKEN_CALCULATION_REF', 'Calculation source must identify an existing Details column as tab_key.field_key');
      }
    }
  }
  for (const err of validateRulesSemantic(s.rules, ids, keys, true)) {
    if (!result.errors.some(e => e.path === err.path && e.code === err.code)) {
      result.errors.push(err);
    }
  }
  for (const err of validateCalculationsSemantic(fields, s.tabs, true)) {
    if (!result.errors.some(e => e.path === err.path && e.code === err.code)) {
      result.errors.push(err);
    }
  }
  for (const err of validateListViewSemantic(s.listView, ids, keys, true)) {
    if (!result.errors.some(e => e.path === err.path && e.code === err.code)) {
      result.errors.push(err);
    }
  }
  for (const issue of validateSchemaCalculationGraph(s)) fail(issue.path, issue.code === 'CIRCULAR_CALCULATION' ? issue.code : 'INVALID_CALCULATION_CONFIG', issue.message);
  if (s.workflow !== undefined && s.workflow !== null) {
    const wfReport = validateWorkflowSemantic(
      s.workflow,
      fields,
      ids,
      keys,
      true,
      { activeMemberUserIds: context?.activeMemberUserIds },
    );
    for (const err of wfReport.errors) {
      if (!result.errors.some(e => e.path === err.path && e.code === err.code && e.message === err.message)) {
        result.errors.push(err);
      }
    }
    for (const warn of wfReport.warnings) {
      result.warnings.push(warn);
    }
  }
  result.valid = result.errors.length === 0;
  return result;
}
