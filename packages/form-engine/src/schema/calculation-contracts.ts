/** Optional versioned extension. Absence retains the legacy Number evaluator. */
export interface DecimalCalculationPolicy {
  /** Application/business-owned identifier, not an implicit payroll policy. */
  id: string;
  scale: number;
  significantDigits: number;
  rounding: "half-up" | "half-even" | "down" | "floor" | "ceil";
  roundingStage: "each-operation" | "result";
}

export interface AdvancedCalculation {
  version: 2;
  language: "expression";
  policy: DecimalCalculationPolicy;
  /** Named expressions local to this calculation, resolved without declaration-order dependence. */
  variables?: Record<string, string>;
}

/** Reserved contract for a future service. Stage 2 always refuses execution. */
export interface IsolatedCodeCalculation {
  version: 2;
  language: "javascript" | "typescript";
  formulaVersionId: string;
  inputRefs: string[];
  outputSchemaVersion: string;
  policy: DecimalCalculationPolicy;
}

export type CalculationExecution =
  AdvancedCalculation | IsolatedCodeCalculation | import('./reusable-formulas').ReusableFormulaCalculation;
