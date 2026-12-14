import { describe, it, expect } from "vitest";
import {
  evaluateAdvancedExpression,
  parseAdvancedExpression,
} from "../rules/advanced-expression";
import {
  evaluateSchemaCalculations,
  validateSchemaCalculationGraph,
} from "../rules/schema-calculations";
import { MINIMAL_VALID_SCHEMA } from "../fixtures/minimal-valid-schema";
import { validateDraftSchema } from "../validation/draft-validator";
import { validatePublishableSchema } from "../validation/publish-validator";
import type { FormSchemaV1 } from "../schema/form-schema";
import type { CalculationConfig, FieldDefinition } from "../schema/fields";
import type { DecimalCalculationPolicy } from "../schema/calculation-contracts";

// Synthetic test policy only; this is not an approved payroll/tax rounding policy.
const policy: DecimalCalculationPolicy = {
  id: "test-only",
  scale: 2,
  significantDigits: 40,
  rounding: "half-even",
  roundingStage: "result",
};
const config = (formula: string): CalculationConfig => ({
  operation: "custom",
  formula,
  execution: { version: 2, language: "expression", policy },
});
const numeric = (key: string): FieldDefinition => ({
  id: `id_${key}`,
  key,
  type: "number",
  label: key,
  order: 0,
});
const calc = (key: string, formula: string): FieldDefinition => ({
  id: `id_${key}`,
  key,
  label: key,
  type: "calculated",
  order: 0,
  calculationConfig: config(formula),
});
function schema(fields: FieldDefinition[]): FormSchemaV1 {
  const s = structuredClone(MINIMAL_VALID_SCHEMA);
  s.header.sections = [
    { id: "main", key: "main", title: "Main", order: 0, fields },
  ];
  s.tabs = [];
  s.workflow = null;
  s.listView.columns = [];
  return s;
}
const evalExpr = (
  formula: string,
  values: Record<string, unknown> = {},
  p = policy,
) => evaluateAdvancedExpression(formula, (key) => values[key], p);

describe("versioned decimal expressions", () => {
  it("keeps decimal literals exact including large amounts", () => {
    expect(evalExpr("0.1 + 0.2")).toBe("0.30");
    expect(evalExpr("amount + 0.01", { amount: "9007199254740993.11" })).toBe(
      "9007199254740993.12",
    );
    expect(evalExpr("(0.1 + 0.2) * 100")).toBe("30.00");
  });
  it("uses only the explicit rounding mode and stage, including negative ties", () => {
    expect(evalExpr("1.005")).toBe("1.00");
    expect(evalExpr("-1.005", {}, { ...policy, rounding: "half-up" })).toBe(
      "-1.01",
    );
    expect(
      evalExpr(
        "0.005 + 0.005",
        {},
        { ...policy, roundingStage: "each-operation" },
      ),
    ).toBe("0.01");
    expect(
      evalExpr(
        "(1 / 3) * 3",
        {},
        { ...policy, roundingStage: "each-operation" },
      ),
    ).toBe("0.99");
    expect(evalExpr("(1 / 3) * 3")).toBe("1.00");
  });
  it("supports nested lazy conditions, comparisons, logical short circuit and category values", () => {
    expect(
      evalExpr(
        'IF(category == "staff" AND salary > 0, IF(salary >= 100, salary * 0.1, 0), 1 / 0)',
        { category: "staff", salary: "200" },
      ),
    ).toBe("20.00");
    expect(evalExpr("true OR (1 / 0 > 0) ? 7 : missing")).toBe("7.00");
    expect(evalExpr("IF(NOT false && 2 != 3, MIN(4, MAX(1, 2)), 0)")).toBe(
      "2.00",
    );
    expect(
      parseAdvancedExpression("IF(fields.pay > 0, row.hours * fields.pay, 0)")
        .references,
    ).toEqual(["fields.pay", "row.hours"]);
  });
  it("rejects missing data, invalid types, unsafe values and code syntax", () => {
    for (const value of [
      undefined,
      null,
      "",
      true,
      [],
      {},
      "NaN",
      "Infinity",
      "0x10",
    ])
      expect(() => evalExpr("x + 1", { x: value })).toThrow();
    expect(() => evalExpr("1 / 0")).toThrow("Division by zero");
    expect(() => evalExpr("IF(1, 2, 3)")).toThrow("boolean");
    expect(() => evalExpr("x", { x: Number.MAX_SAFE_INTEGER + 1 })).toThrow(
      "Unsafe",
    );
    for (const code of [
      "process.exit()",
      "constructor",
      "x = 1",
      "(() => 1)()",
      'fetch("x")',
    ])
      expect(() => evalExpr(code)).toThrow();
    expect(() =>
      evalExpr("1", {}, { ...policy, rounding: undefined as never }),
    ).toThrow("policy");
  });
});

describe("scoped schema calculations", () => {
  it('retains working precision in named variables until the field output boundary', () => {
    const field = calc('a', 'third * 3');
    if (field.type !== 'calculated' || field.calculationConfig.execution?.language !== 'expression') throw Error();
    field.calculationConfig.execution.variables = { third: '1 / 3' };
    expect(evaluateSchemaCalculations(schema([field]), { fields: {} }).fields.a).toBe('1.00');
  });
  it("resolves fields and variables independently of definition order", () => {
    const output = calc("net", "gross - deduction");
    if (
      output.type !== "calculated" ||
      output.calculationConfig.execution?.language !== "expression"
    )
      throw Error();
    output.calculationConfig.execution.variables = {
      deduction: "IF(eligible, gross * 0.1, 0)",
      eligible: "gross > 100",
    };
    const s = schema([output, calc("gross", "salary + 50"), numeric("salary")]);
    const result = evaluateSchemaCalculations(s, {
      fields: { salary: "150", gross: "999", net: "999" },
    });
    expect(result.errors).toEqual([]);
    expect(result.fields.net).toBe("180.00");
    expect(validateDraftSchema(s).valid).toBe(true);
    expect(
      validatePublishableSchema(s).errors.filter((e) =>
        /CALCULATION/.test(e.code),
      ),
    ).toEqual([]);
  });
  it("rejects cycles through field keys, IDs, variables and aggregate rows", () => {
    const cases = [
      schema([calc("a", "a + 1")]),
      schema([calc("a", "id_a + 1")]),
      schema([calc("a", "b"), calc("b", "a")]),
    ];
    const variable = calc("a", "v");
    if (
      variable.type === "calculated" &&
      variable.calculationConfig.execution?.language === "expression"
    )
      variable.calculationConfig.execution.variables = { v: "w", w: "v" };
    cases.push(schema([variable]));
    for (const s of cases) {
      const result = evaluateSchemaCalculations(s, {
        fields: { a: "99", b: "99" },
      });
      expect(result.errors.some((e) => e.code === "CIRCULAR_CALCULATION")).toBe(
        true,
      );
      expect(result.fields.a).toBeNull();
    }
  });
  it("calculates independent rows, then aggregates, without mutating inputs", () => {
    const total = calc("total", "");
    if (total.type === "calculated") {
      total.calculationConfig = {
        ...config(""),
        formula: undefined,
        operation: "sum",
        source: "items.amount",
      };
    }
    const s = schema([total, numeric("rate")]);
    s.tabs = [
      {
        id: "items_id",
        key: "items",
        title: "Items",
        type: "details",
        order: 0,
        configuration: {
          allowAdd: true,
          allowEdit: true,
          columns: [numeric("qty"), calc("amount", "row.qty * fields.rate")],
        },
      },
    ];
    const input = {
      fields: { rate: "0.10" },
      details: {
        items: [
          { id: "r1", values: { qty: "3", amount: "999" } },
          { id: "r2", values: { qty: "7", amount: "888" } },
        ],
      },
    };
    const result = evaluateSchemaCalculations(s, input);
    expect(result.errors).toEqual([]);
    expect(result.fields.total).toBe("1.00");
    expect(result.details.items.map((r) => r.values.amount)).toEqual([
      "0.30",
      "0.70",
    ]);
    expect(input.details.items[0].values.amount).toBe("999");
    const row = s.tabs[0];
    if (row.type === "details")
      row.configuration.columns[1] = calc("amount", "fields.total");
    expect(
      validateSchemaCalculationGraph(s).some(
        (e) => e.code === "CIRCULAR_CALCULATION",
      ),
    ).toBe(true);
  });
  it("clears stale results and refuses all failed calculations", () => {
    const s = schema([calc("a", "x / 0"), calc("b", "a + 1"), numeric("x")]);
    const result = evaluateSchemaCalculations(s, {
      fields: { x: "5", a: "99", b: "100" },
    });
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.fields.a).toBeNull();
    expect(result.fields.b).toBeNull();
    expect(
      evaluateSchemaCalculations(schema([calc("a", "missing")]), { fields: {} })
        .errors[0].code,
    ).toBe("REFERENCE");
  });
  it("retains numeric legacy output and blocks future JS/TS execution", () => {
    const f = calc("a", "x * 0.1");
    if (f.type === "calculated") delete f.calculationConfig.execution;
    expect(
      evaluateSchemaCalculations(schema([f, numeric("x")]), {
        fields: { x: 20 },
      }).fields.a,
    ).toBe(2);
    if (f.type === "calculated")
      f.calculationConfig.execution = {
        version: 2,
        language: "typescript",
        formulaVersionId: "v1",
        inputRefs: [],
        outputSchemaVersion: "1",
        policy,
      };
    expect(
      evaluateSchemaCalculations(schema([f]), { fields: {} }).errors[0].code,
    ).toBe("RUNTIME_UNAVAILABLE");
    expect(validateDraftSchema(schema([f])).valid).toBe(false);
  });
});
