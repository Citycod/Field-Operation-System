import type { DecimalCalculationPolicy } from './calculation-contracts';

export type FormulaValueType = 'decimal' | 'boolean' | 'string';
export type FormulaValue = string | boolean;

export interface FormulaParameter {
  key: string;
  type: FormulaValueType;
  required: boolean;
  defaultValue?: FormulaValue;
}

export type FormulaBinding =
  | { kind: 'reference'; ref: string }
  | { kind: 'constant'; value: FormulaValue };

export interface NestedFormulaReference {
  alias: string;
  formulaVersionId: string;
  inputs: Record<string, FormulaBinding>;
}

/** Immutable published content. A form pins the complete transitive closure. */
export interface FormulaVersionSnapshot {
  id: string;
  formulaId: string;
  version: number;
  engineVersion: 'expression-v2' | 'quickjs-v1';
  expression: string;
  /** Present only for versioned, isolated custom-code formulas. */
  code?: string;
  codeLanguage?: 'javascript' | 'typescript';
  authoringMode?: 'easy' | 'advanced';
  transformVersion?: string;
  compiledCode?: string;
  /** Explicit QuickJS snapshot identity fields validated by the database guard. */
  source?: string;
  compiledJs?: string;
  compilerVersion?: string;
  parameters: FormulaParameter[];
  output: { type: FormulaValueType; policy: DecimalCalculationPolicy; roundingScope?: 'per-row' | 'form-result' };
  dependencies: NestedFormulaReference[];
  contentHash: string;
}

export interface FormulaPinSet {
  rootVersionId: string;
  versions: FormulaVersionSnapshot[];
}

/** A configured field maps a published formula's inputs to form/row values. */
export interface ReusableFormulaCalculation {
  version: 2;
  language: 'reusable';
  formulaVersionId: string;
  inputs: Record<string, FormulaBinding>;
  policy: DecimalCalculationPolicy;
}
