import React, { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  MINIMAL_VALID_SCHEMA,
  evaluateSchemaCalculations,
  validatePublishableSchema,
  type FormSchemaV1,
  type FieldDefinition,
} from "@field/form-engine";
import { FormBuilder } from "../form-builder";
import { VisualCalculationBuilder } from "../calculation-builder";
import {
  renameCalculationReference,
  testCalculation,
} from "../calculation-authoring";
afterEach(cleanup);

export function sampleSchema(): FormSchemaV1 {
  const schema = structuredClone(MINIMAL_VALID_SCHEMA);
  schema.header.sections = [
    {
      id: "main",
      key: "main",
      title: "General",
      order: 0,
      fields: [
        {
          id: "amount",
          key: "amount",
          label: "Amount",
          type: "currency",
          order: 0,
        },
        {
          id: "category",
          key: "category",
          label: "Category",
          type: "text",
          order: 1,
        },
        {
          id: "total",
          key: "total",
          label: "Calculated Total",
          type: "calculated",
          order: 2,
          calculationConfig: { operation: "custom", formula: "amount * 2" },
        },
      ],
    },
  ];
  return schema;
}
function Editor({
  initial = sampleSchema(),
  onChange = vi.fn(),
}: {
  initial?: FormSchemaV1;
  onChange?: (s: FormSchemaV1) => void;
}) {
  const [schema, setSchema] = useState(initial);
  const field = schema.header.sections[0].fields[2];
  return (
    <VisualCalculationBuilder
      schema={schema}
      field={field}
      availableFields={schema.header.sections[0].fields.map((f) => ({
        key: f.key,
        label: f.label,
        type: f.type,
      }))}
      onChange={(changes) => {
        const next = structuredClone(schema);
        Object.assign(next.header.sections[0].fields[2], changes);
        setSchema(next);
        onChange(next);
      }}
    />
  );
}
function enableAdvanced() {
  fireEvent.click(
    screen.getByRole("button", { name: "Advanced" }),
  );
  fireEvent.change(screen.getByLabelText("Policy version name"), {
    target: { value: "synthetic-policy-v1" },
  });
  fireEvent.change(screen.getByLabelText("Output decimals"), {
    target: { value: "2" },
  });
  fireEvent.change(screen.getByLabelText("Working digits"), {
    target: { value: "40" },
  });
  fireEvent.change(screen.getByLabelText("Rounding mode"), {
    target: { value: "half-even" },
  });
  fireEvent.change(screen.getByLabelText("Rounding stage"), {
    target: { value: "result" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Use decimal calculations" }),
  );
}
describe("calculation authoring UX", () => {
  it.each(['JavaScript', 'TypeScript'] as const)('shows the published code formula picker in %s mode without an unavailable notice', async (language) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ formulas: [] }) }));
    render(<Editor />);
    fireEvent.click(screen.getByRole('button', { name: language }));
    expect(await screen.findByLabelText('Published formula version')).toBeTruthy();
    expect(screen.queryByText(/execution is unavailable/i)).toBeNull();
    expect(screen.getByText(new RegExp(`No published ${language} formulas`))).toBeTruthy();
    vi.unstubAllGlobals();
  });
  it('tests table aggregates through labeled sample rows and rejects malformed JSON samples', () => {
    const schema = sampleSchema();
    schema.tabs.push({ id: 'items', key: 'items', title: 'Items', type: 'details', order: 1, configuration: { columns: [
      { id: 'qty', key: 'qty', label: 'Quantity', type: 'number', order: 0 },
      { id: 'line', key: 'line', label: 'Line', type: 'calculated', order: 1, calculationConfig: { operation: 'custom', formula: 'row.qty * fields.amount', execution: { version: 2, language: 'expression', policy: { id: 'test', scale: 2, significantDigits: 40, rounding: 'half-even', roundingStage: 'result' } } } },
    ] } });
    render(<Editor initial={schema} />); enableAdvanced();
    fireEvent.click(screen.getByRole('button', { name: 'Basic' }));
    fireEvent.change(screen.getByLabelText('Calculation operation'), { target: { value: 'sum' } });
    fireEvent.change(screen.getByLabelText('Calculation table source'), { target: { value: 'items.line' } });
    fireEvent.click(screen.getByText('Test with sample values'));
    fireEvent.change(screen.getByLabelText('Sample amount'), { target: { value: '0.10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add sample row to Items' }));
    fireEvent.change(screen.getByLabelText('Sample items row 1 qty'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run sample calculation' }));
    expect(screen.getByLabelText('Sample calculation output').textContent).toBe('"0.30"');
    fireEvent.click(screen.getByText('Advanced table samples (JSON)'));
    fireEvent.change(screen.getByLabelText('Table sample rows'), { target: { value: '{"items":[null]}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run sample calculation' }));
    expect(screen.getByRole('status').textContent).toContain('row objects');
    expect(screen.queryByLabelText('Sample calculation output')).toBeNull();
  });
  it("preserves legacy editing, and requires an explicit decimal policy", () => {
    render(<Editor />);
    expect(screen.getByLabelText("Calculation formula")).toHaveProperty(
      "value",
      "amount * 2",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Advanced" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Use decimal calculations" }),
    );
    expect(screen.getByRole("alert").textContent).toContain("explicitly");
    expect(
      screen.queryByLabelText("Advanced calculation expression"),
    ).toBeNull();
  });
  it("authors nested conditions and variables and runs the shared engine locally", () => {
    let saved: FormSchemaV1 | undefined;
    render(
      <Editor
        onChange={(s) => {
          saved = s;
        }}
      />,
    );
    enableAdvanced();
    fireEvent.change(screen.getByLabelText("New variable name"), {
      target: { value: "adjusted" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add variable" }));
    fireEvent.change(screen.getByLabelText("Variable expression adjusted"), {
      target: { value: "fields.amount * 0.9" },
    });
    fireEvent.change(screen.getByLabelText("Advanced calculation expression"), {
      target: {
        value:
          'IF(fields.category == "staff" AND fields.amount > 0, IF(adjusted > 10, adjusted, 0), 0)',
      },
    });
    fireEvent.click(screen.getByText("Test with sample values"));
    fireEvent.change(screen.getByLabelText("Sample amount"), {
      target: { value: "20.10" },
    });
    fireEvent.change(screen.getByLabelText("Sample category"), {
      target: { value: "staff" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Run sample calculation" }),
    );
    expect(screen.getByLabelText("Sample calculation output").textContent).toBe(
      '"18.09"',
    );
    expect(
      testCalculation(saved!, { amount: "20.10", category: "staff" }, {})
        .fields,
    ).toEqual(
      evaluateSchemaCalculations(saved!, {
        fields: { amount: "20.10", category: "staff" },
      }).fields,
    );
    expect(validatePublishableSchema(saved!).valid).toBe(true);
    fireEvent.change(screen.getByLabelText("Sample amount"), {
      target: { value: "" },
    });
    expect(screen.queryByLabelText("Sample calculation output")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Run sample calculation" }),
    );
    expect(screen.getByRole("status").textContent).toContain("Missing value");
  });
  it("inserts scoped references, diagnoses missing inputs, and excludes self references", () => {
    render(<Editor />);
    enableAdvanced();
    expect(
      screen.queryByRole("button", { name: "Insert reference fields.total" }),
    ).toBeNull();
    fireEvent.change(screen.getByLabelText("Advanced calculation expression"), {
      target: { value: "" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Insert reference fields.amount" }),
    );
    expect(
      screen.getByLabelText("Advanced calculation expression"),
    ).toHaveProperty("value", "fields.amount");
    fireEvent.change(screen.getByLabelText("Advanced calculation expression"), {
      target: { value: "fields.missing + 1" },
    });
    expect(
      screen
        .getAllByRole("alert")
        .some((e) => e.textContent?.includes("Unknown field reference")),
    ).toBe(true);
    expect(
      screen.queryByRole("button", { name: "Code" }),
    ).toBeNull();
  });
  it("offers basic decimal operations with selected inputs and an engine-backed test", () => {
    render(<Editor />);
    enableAdvanced();
    fireEvent.click(screen.getByRole("button", { name: "Basic" }));
    fireEvent.change(screen.getByLabelText("Calculation operation"), {
      target: { value: "multiply" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Amount fields.amount" }),
    );
    fireEvent.click(screen.getByText("Test with sample values"));
    fireEvent.change(screen.getByLabelText("Sample amount"), {
      target: { value: "0.10" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Run sample calculation" }),
    );
    expect(screen.getByLabelText("Sample calculation output").textContent).toBe(
      '"0.10"',
    );
    expect(
      screen.getByLabelText("Calculation operation").querySelectorAll("option")
        .length,
    ).toBe(9);
  });
  it("retains formulas, variables and policy after a builder save and reopen", async () => {
    const schema = sampleSchema();
    const field = schema.header.sections[0].fields[2];
    if (field.type !== "calculated") throw Error();
    field.calculationConfig = {
      operation: "custom",
      formula: "IF(fields.amount > 0, adjusted, 0)",
      execution: {
        version: 2,
        language: "expression",
        policy: {
          id: "test",
          scale: 2,
          significantDigits: 40,
          rounding: "half-even",
          roundingStage: "result",
        },
        variables: { adjusted: "fields.amount * 2" },
      },
    };
    const save = vi.fn();
    const view = render(<FormBuilder initialSchema={schema} onSave={save} />);
    fireEvent.click(screen.getByRole("button", { name: /Calculated Total/i }));
    expect(
      screen.getByLabelText("Variable expression adjusted"),
    ).toHaveProperty("value", "fields.amount * 2");
    fireEvent.change(screen.getByLabelText("Variable expression adjusted"), {
      target: { value: "fields.amount * 3" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save Draft" }),
    );
    await waitFor(() => expect(save).toHaveBeenCalled());
    const persisted = JSON.parse(JSON.stringify(save.mock.calls[0][0]));
    expect(
      persisted.header.sections[0].fields[2].calculationConfig.execution
        .variables.adjusted,
    ).toBe("fields.amount * 3");
    expect(
      persisted.header.sections[0].fields[2].calculationConfig.execution.policy,
    ).toEqual(field.calculationConfig.execution!.policy);
    expect(validatePublishableSchema(persisted).valid).toBe(true);
    view.unmount();
    render(<FormBuilder initialSchema={persisted} />);
    fireEvent.click(screen.getByRole("button", { name: /Calculated Total/i }));
    expect(
      screen.getByLabelText("Advanced calculation expression"),
    ).toHaveProperty("value", field.calculationConfig.formula);
    expect(
      screen.getByLabelText("Variable expression adjusted"),
    ).toHaveProperty("value", "fields.amount * 3");
  });
  it("shows circular dependencies and refuses them at publish validation", () => {
    let latest: FormSchemaV1 | undefined;
    render(
      <Editor
        onChange={(s) => {
          latest = s;
        }}
      />,
    );
    enableAdvanced();
    fireEvent.change(screen.getByLabelText("Advanced calculation expression"), {
      target: { value: "fields.total + 1" },
    });
    expect(
      screen
        .getAllByRole("alert")
        .some((e) => e.textContent?.includes("Circular")),
    ).toBe(true);
    expect(validatePublishableSchema(latest!).valid).toBe(false);
  });
  it("renames scoped field references without changing string literals or local variables", () => {
    const cfg = {
      operation: "custom" as const,
      formula: 'IF(fields.amount > 0, amount, "amount")',
      execution: {
        version: 2 as const,
        language: "expression" as const,
        policy: {
          id: "test",
          scale: 2,
          significantDigits: 40,
          rounding: "half-even" as const,
          roundingStage: "result" as const,
        },
        variables: { amount: "fields.amount * 2" },
      },
    };
    const renamed = renameCalculationReference(cfg, "amount", "cost");
    expect(renamed.formula).toBe('IF(fields.cost > 0, amount, "amount")');
    expect(
      renamed.execution?.language === "expression" &&
        renamed.execution.variables?.amount,
    ).toBe("fields.cost * 2");
  });
});
