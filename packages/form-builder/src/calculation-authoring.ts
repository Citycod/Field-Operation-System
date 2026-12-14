import {
  evaluateSchemaCalculations,
  type CalculationConfig,
  type FieldDefinition,
  type FormSchemaV1,
  type CalculationRow,
} from "@field/form-engine";

export function calculationContext(schema: FormSchemaV1, fieldId: string) {
  const formFields = [
    ...schema.header.sections.flatMap((s) => s.fields),
    ...schema.tabs.flatMap((t) =>
      t.type === "form" ? t.sections.flatMap((s) => s.fields) : [],
    ),
  ];
  const rowTab = schema.tabs.find(
    (t) =>
      t.type === "details" &&
      t.configuration.columns.some((c) => c.id === fieldId),
  );
  const rowFields =
    rowTab?.type === "details" ? rowTab.configuration.columns : [];
  return { formFields, rowFields, rowTab };
}

/** Sample values never go through a persistence callback or API. */
export function testCalculation(
  schema: FormSchemaV1,
  fields: Record<string, unknown>,
  details: Record<string, CalculationRow[]>,
) {
  return evaluateSchemaCalculations(schema, { fields, details });
}

/** Preserve string constants and local variable names when a configured field key changes. */
export function renameCalculationReference(
  config: CalculationConfig,
  from: string,
  to: string,
): CalculationConfig {
  if (config.execution?.language === 'reusable') return {
    ...config,
    execution: {
      ...config.execution,
      inputs: Object.fromEntries(Object.entries(config.execution.inputs).map(([key, binding]) => [key,
        binding.kind === 'reference' ? { ...binding, ref: binding.ref === from ? to
          : binding.ref === `fields.${from}` ? `fields.${to}`
          : binding.ref === `row.${from}` ? `row.${to}` : binding.ref } : binding])),
    },
  };
  if (config.execution?.language !== "expression") return config;
  const variables = config.execution.variables ?? {};
  const replace = (source: string) =>
    source.replace(
      /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?\b/g,
      (token) => {
        if (token === `fields.${from}`) return `fields.${to}`;
        if (token === `row.${from}`) return `row.${to}`;
        return token === from &&
          !Object.prototype.hasOwnProperty.call(variables, from)
          ? to
          : token;
      },
    );
  return {
    ...config,
    formula: config.formula ? replace(config.formula) : config.formula,
    operands: config.operands?.map(replace),
    source: config.source?.replace(new RegExp(`\\.${from}$`), `.${to}`),
    execution: {
      ...config.execution,
      variables: Object.fromEntries(
        Object.entries(variables).map(([name, expr]) => [name, replace(expr)]),
      ),
    },
  };
}
