"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  calculationReferences,
  validateDecimalPolicy,
  validateSchemaCalculationGraph,
  validCalculationName,
  type CalculationConfig,
  type DecimalCalculationPolicy,
  type FormSchemaV1,
} from "@field/form-engine";
import { calculationContext, testCalculation } from "./calculation-authoring";
import type { VisualCalculationBuilderProps } from "./calculation-builder";

const operations = {
  add: "Add (+)",
  subtract: "Subtract (−)",
  multiply: "Multiply (×)",
  divide: "Divide (÷)",
  sum: "SUM",
  min: "MIN",
  max: "MAX",
  count: "COUNT",
};

export function AdvancedCalculationEditor({
  field,
  schema,
  onChange,
  basic = false,
}: VisualCalculationBuilderProps & { schema: FormSchemaV1; basic?: boolean }) {
  const config = ("calculationConfig" in field
    ? field.calculationConfig
    : undefined) ?? { operation: "custom" as const, formula: "" };
  const execution =
    config.execution?.language === "expression" ? config.execution : undefined;
  const variables = execution?.variables ?? {};
  const { formFields, rowFields, rowTab } = calculationContext(
    schema,
    field.id,
  );
  const [policyDraft, setPolicyDraft] = useState({
    id: execution?.policy.id ?? "",
    scale: String(execution?.policy.scale ?? ""),
    significantDigits: String(execution?.policy.significantDigits ?? ""),
    rounding: execution?.policy.rounding ?? "",
    roundingStage: execution?.policy.roundingStage ?? "",
  });
  const [policyError, setPolicyError] = useState("");
  const [newName, setNewName] = useState("");
  const [variableError, setVariableError] = useState("");
  const [search, setSearch] = useState("");
  const [target, setTarget] = useState("formula");
  const expressionRef = useRef<HTMLTextAreaElement>(null);
  const [samples, setSamples] = useState<Record<string, string>>({});
  const [rowsJson, setRowsJson] = useState("{}");
  const sampleTables = useMemo<
    Record<string, Array<Record<string, unknown>>>
  >(() => {
    try {
      const data = JSON.parse(rowsJson);
      if (!data || typeof data !== "object" || Array.isArray(data)) return {};
      return Object.fromEntries(
        Object.entries(data)
          .filter(([, rows]) => Array.isArray(rows))
          .map(([key, rows]) => [
            key,
            (rows as unknown[])
              .filter(
                  (row): row is Record<string, unknown> => row !== null && typeof row === "object" && !Array.isArray(row),
              )
              .slice(0, 50),
          ]),
      );
    } catch {
      return {};
    }
  }, [rowsJson]);
  const updateTableSamples = (
    key: string,
    rows: Array<Record<string, unknown>>,
  ) => {
    setRowsJson(JSON.stringify({ ...sampleTables, [key]: rows }));
    setTestResult(undefined);
  };
  const [testResult, setTestResult] = useState<{
    output?: unknown;
    errors: string[];
  }>();
  useEffect(() => {
    setTestResult(undefined);
  }, [schema]);
  useEffect(() => {
    setSearch("");
    setTarget("formula");
  }, [basic]);
  const patch = (next: Partial<CalculationConfig>) =>
    onChange({ calculationConfig: { ...config, ...next } } as Parameters<
      typeof onChange
    >[0]);
  const setVariables = (next: Record<string, string>) => {
    if (execution) patch({ execution: { ...execution, variables: next } });
  };
  let refs: string[] = [],
    refError = "";
  try {
    if (execution) refs = calculationReferences(config);
  } catch (e) {
    refError = e instanceof Error ? e.message : "Invalid calculation.";
  }
  const graphIssues = useMemo(
    () => validateSchemaCalculationGraph(schema),
    [schema],
  );
  const selectedPath = rowTab
    ? `details.${rowTab.key}.0.${field.key}`
    : `fields.${field.key}`;
  const visibleIssues = graphIssues.filter(
    (issue) => issue.path === selectedPath || issue.path === "calculations",
  );
  const displayedTest = testResult;
  const update = (next: Partial<CalculationConfig>) => {
    setTestResult(undefined);
    patch(next);
  };
  function insert(token: string) {
    if (target !== "formula") {
      setVariables({
        ...variables,
        [target]: `${variables[target] ?? ""} ${token}`.trim(),
      });
    } else {
      const area = expressionRef.current;
      const text = config.formula ?? "";
      const start = area?.selectionStart ?? text.length,
        end = area?.selectionEnd ?? text.length;
      update({
        operation: "custom",
        source: undefined,
        operands: undefined,
        formula: text.slice(0, start) + token + text.slice(end),
      });
    }
    setTestResult(undefined);
  }
  function applyPolicy() {
    try {
      if (!policyDraft.scale.trim() || !policyDraft.significantDigits.trim())
        throw Error("Enter output decimals and working precision explicitly.");
      const policy = {
        ...policyDraft,
        scale: Number(policyDraft.scale),
        significantDigits: Number(policyDraft.significantDigits),
      } as DecimalCalculationPolicy;
      validateDecimalPolicy(policy);
      update({
        execution: { version: 2, language: "expression", policy, variables },
      });
      setPolicyError("");
    } catch (e) {
      setPolicyError(e instanceof Error ? e.message : "Invalid policy.");
    }
  }
  function runTest() {
    try {
      const rawRows: unknown = JSON.parse(rowsJson);
      if (!rawRows || typeof rawRows !== "object" || Array.isArray(rawRows))
        throw Error("Table samples must be an object keyed by table key.");
      const details: Record<
        string,
        Array<{ id: string; values: Record<string, unknown> }>
      > = {};
      for (const [key, rows] of Object.entries(rawRows)) {
        if (!schema.tabs.some((t) => t.type === "details" && t.key === key))
          throw Error(`Unknown table: ${key}`);
        if (
          !Array.isArray(rows) ||
          rows.length > 50 ||
          rows.some(
            (row) => !row || typeof row !== "object" || Array.isArray(row),
          )
        )
          throw Error(`Provide up to 50 row objects for ${key}.`);
        details[key] = rows.map((values, i) => ({ id: `sample-${i}`, values }));
      }
      if (rowTab && !details[rowTab.key]?.length)
        throw Error(
          `Add a sample row under "${rowTab.key}" to test this column.`,
        );
      const fields = Object.fromEntries(
        formFields
          .filter(
            (f) =>
              f.type !== "calculated" &&
              samples[f.key] !== undefined &&
              samples[f.key] !== "",
          )
          .map((f) => [
            f.key,
            f.type === "checkbox" ? samples[f.key] === "true" : samples[f.key],
          ]),
      );
      const result = testCalculation(schema, fields, details);
      setTestResult({
        output: rowTab
          ? result.details[rowTab.key]?.map((row) => row.values[field.key])
          : result.fields[field.key],
        errors: result.errors.map((e) => `${e.path}: ${e.message}`),
      });
    } catch (e) {
      setTestResult({
        errors: [e instanceof Error ? e.message : "Unable to run sample."],
      });
    }
  }
  const candidates = [
    ...formFields
      .filter((f) => f.id !== field.id && f.type !== "file")
      .map((f) => ({
        ref: `fields.${f.key}`,
        label: f.label,
        type: f.type,
        scope: "Form",
      })),
    ...rowFields
      .filter((f) => f.id !== field.id && f.type !== "file")
      .map((f) => ({
        ref: `row.${f.key}`,
        label: f.label,
        type: f.type,
        scope: `Current row · ${rowTab?.title}`,
      })),
    ...Object.keys(variables).map((name) => ({
      ref: name,
      label: name,
      type: "variable",
      scope: "Local variable",
    })),
  ].filter(
    (c) =>
      (target === "formula" || c.ref !== target) &&
      `${c.label} ${c.ref}`.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <div className="fb-advanced-calculation">
      <details open={!execution} className="fb-calc-group">
        <summary>
          Decimal policy{" "}
          {execution ? `· ${execution.policy.id}` : "· required to enable"}
        </summary>
        <p className="fb-help">
          Use a policy approved for your business. No payroll or tax rounding is
          assumed.
        </p>
        <label>
          Policy version name
          <input
            aria-label="Policy version name"
            value={policyDraft.id}
            onChange={(e) =>
              setPolicyDraft({ ...policyDraft, id: e.target.value })
            }
          />
        </label>
        <div className="fb-calc-two-columns">
          <label>
            Output decimals
            <input
              type="number"
              min="0"
              max="20"
              aria-label="Output decimals"
              value={policyDraft.scale}
              onChange={(e) =>
                setPolicyDraft({ ...policyDraft, scale: e.target.value })
              }
            />
          </label>
          <label>
            Working digits
            <input
              type="number"
              min="20"
              max="100"
              aria-label="Working digits"
              value={policyDraft.significantDigits}
              onChange={(e) =>
                setPolicyDraft({
                  ...policyDraft,
                  significantDigits: e.target.value,
                })
              }
            />
          </label>
        </div>
        <label>
          Rounding mode
          <select
            aria-label="Rounding mode"
            value={policyDraft.rounding}
            onChange={(e) =>
              setPolicyDraft({
                ...policyDraft,
                rounding: e.target.value as typeof policyDraft.rounding,
              })
            }
          >
            <option value="">Choose a rounding mode</option>
            {["half-up", "half-even", "down", "floor", "ceil"].map((mode) => (
              <option key={mode}>{mode}</option>
            ))}
          </select>
        </label>
        <label>
          Rounding stage
          <select
            aria-label="Rounding stage"
            value={policyDraft.roundingStage}
            onChange={(e) =>
              setPolicyDraft({
                ...policyDraft,
                roundingStage: e.target
                  .value as typeof policyDraft.roundingStage,
              })
            }
          >
            <option value="">Choose when to round</option>
            <option value="result">At each calculated field result</option>
            <option value="each-operation">At each arithmetic operation</option>
          </select>
        </label>
        <button
          type="button"
          className="fb-btn-inline-fix"
          onClick={applyPolicy}
        >
          {execution ? "Apply policy changes" : "Use decimal calculations"}
        </button>
        {policyError && <p role="alert">{policyError}</p>}
      </details>
      {execution && (
        <>
          {basic ? (
            <div className="fb-calc-group">
              <label>
                Calculation operation
                <select
                  aria-label="Calculation operation"
                  value={config.operation}
                  onChange={(e) =>
                    update({
                      operation: e.target
                        .value as CalculationConfig["operation"],
                      formula: undefined,
                      source: undefined,
                      operands: [],
                      execution: { ...execution, variables: {} },
                    })
                  }
                >
                  <option value="custom" disabled>
                    Choose an operation to replace the expression
                  </option>
                  {Object.entries(operations).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <p className="fb-help">
                Selected inputs are evaluated in the order shown. Re-select a
                field to remove it.
              </p>
              <div className="fb-calc-browser">
                {candidates
                  .filter((c) =>
                    ["number", "currency", "calculated"].includes(c.type),
                  )
                  .map((c) => (
                    <button
                      type="button"
                      key={c.ref}
                      aria-pressed={config.operands?.includes(c.ref) ?? false}
                      onClick={() =>
                        update({
                          formula: undefined,
                          source: undefined,
                          operation:
                            config.operation === "custom"
                              ? "sum"
                              : config.operation,
                          operands: config.operands?.includes(c.ref)
                            ? config.operands.filter((ref) => ref !== c.ref)
                            : [...(config.operands ?? []), c.ref],
                        })
                      }
                    >
                      {c.label}
                      <code>{c.ref}</code>
                    </button>
                  ))}
              </div>
              <p>Inputs: {config.operands?.join(" → ") || "None selected"}</p>
              {["sum", "min", "max", "count"].includes(config.operation) && (
                <label>
                  Or use a table column
                  <select
                    aria-label="Calculation table source"
                    value={config.source ?? ""}
                    onChange={(e) =>
                      update({
                        source: e.target.value || undefined,
                        operands: [],
                      })
                    }
                  >
                    <option value="">Use selected fields</option>
                    {schema.tabs.flatMap((t) =>
                      t.type === "details"
                        ? t.configuration.columns
                            .filter(
                              (c) =>
                                ["number", "currency", "calculated"].includes(
                                  c.type,
                                ) && c.id !== field.id,
                            )
                            .map((c) => (
                              <option
                                key={`${t.key}.${c.key}`}
                                value={`${t.key}.${c.key}`}
                              >
                                {t.title} · {c.label}
                              </option>
                            ))
                        : [],
                    )}
                  </select>
                </label>
              )}
            </div>
          ) : (
            <>
              {!config.formula && config.operation !== "custom" && (
                <p className="fb-help">
                  Current calculation:{" "}
                  {config.source
                    ? `${config.operation.toUpperCase()} of ${config.source}`
                    : operations[config.operation as keyof typeof operations]}
                  . Entering an expression replaces this operation.
                </p>
              )}
              <label>
                Calculation expression
                <textarea
                  ref={expressionRef}
                  aria-label="Advanced calculation expression"
                  value={config.formula ?? ""}
                  rows={5}
                  onFocus={() => setTarget("formula")}
                  onChange={(e) =>
                    update({
                      operation: "custom",
                      operands: undefined,
                      source: undefined,
                      formula: e.target.value,
                    })
                  }
                  spellCheck={false}
                />
              </label>
              <p className="fb-help">
                Example: IF(fields.amount &gt; 100 AND fields.approved == true,
                fields.amount * 0.9, 0). Nest IF expressions for ELSE IF logic.
              </p>
              <div className="fb-formula-operators">
                {[
                  "IF(",
                  " AND ",
                  " OR ",
                  "NOT ",
                  " > ",
                  " == ",
                  " + ",
                  " - ",
                  " * ",
                  " / ",
                  ")",
                ].map((token) => (
                  <button
                    type="button"
                    key={token}
                    onClick={() => insert(token)}
                    aria-label={`Insert ${token.trim()}`}
                  >
                    {token.trim()}
                  </button>
                ))}
              </div>
              <details className="fb-calc-group" open>
                <summary>
                  Local variables ({Object.keys(variables).length})
                </summary>
                <p className="fb-help">
                  Give an expression a reusable name. Variables may refer to
                  each other; cycles are rejected.
                </p>
                {Object.entries(variables).map(([name, expr]) => (
                  <div className="fb-calc-variable" key={name}>
                    <label>
                      {name}
                      <textarea
                        aria-label={`Variable expression ${name}`}
                        value={expr}
                        rows={2}
                        onFocus={() => setTarget(name)}
                        onChange={(e) => {
                          setTestResult(undefined);
                          setVariables({
                            ...variables,
                            [name]: e.target.value,
                          });
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const next = { ...variables };
                        delete next[name];
                        setVariables(next);
                        if (target === name) setTarget("formula");
                        setTestResult(undefined);
                      }}
                      aria-label={`Remove variable ${name}`}
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <label>
                  New variable name
                  <input
                    aria-label="New variable name"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    if (
                      !validCalculationName(newName) ||
                      Object.prototype.hasOwnProperty.call(
                        variables,
                        newName,
                      ) ||
                      formFields.some((f) => f.key === newName) ||
                      rowFields.some((f) => f.key === newName)
                    ) {
                      setVariableError(
                        "Use a unique name with letters, digits or underscores; begin with a letter or underscore.",
                      );
                      return;
                    }
                    setVariables({ ...variables, [newName]: "" });
                    setNewName("");
                    setVariableError("");
                    setTestResult(undefined);
                  }}
                >
                  Add variable
                </button>
                {variableError && <p role="alert">{variableError}</p>}
              </details>
              <details className="fb-calc-group" open>
                <summary>Field and variable browser</summary>
                <label>
                  Find a field
                  <input
                    type="search"
                    aria-label="Find calculation field"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </label>
                <label>
                  Insert into
                  <select
                    aria-label="Insert reference into"
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                  >
                    <option value="formula">Calculation expression</option>
                    {Object.keys(variables).map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="fb-calc-browser">
                  {candidates.map((c) => (
                    <button
                      type="button"
                      key={c.ref}
                      aria-label={`Insert reference ${c.ref}`}
                      onClick={() => insert(c.ref)}
                    >
                      <span>{c.label}</span>
                      <small>
                        {c.scope} · {c.type}
                      </small>
                      <code>{c.ref}</code>
                    </button>
                  ))}
                </div>
                {!candidates.length && <p>No matching fields.</p>}
              </details>
            </>
          )}
          <div className="fb-calc-group">
            <strong>Dependencies</strong>
            <p className="fb-help">
              Inputs and calculated fields are resolved before this result.
              Current-row fields are evaluated separately for every row.
            </p>
            <p className="fb-calc-reference-list">
              {refs.length
                ? refs.join(", ")
                : config.source || "No external inputs"}
            </p>
            {refError && <p role="alert">{refError}</p>}
            {visibleIssues.map((issue, i) => (
              <p role="alert" key={i}>
                {issue.code}: {issue.message}
              </p>
            ))}
          </div>
          <details className="fb-calc-group">
            <summary>Test with sample values</summary>
            <p className="fb-help">
              Tests sample values only, including dependent calculations. No
              submissions or business records are created. Blank inputs remain
              missing.
            </p>
            <div className="fb-calc-two-columns">
              {formFields
                .filter((f) => f.type !== "calculated")
                .map((f) => (
                  <label key={f.id}>
                    {f.label}
                    <small>
                      fields.{f.key} · {f.type}
                    </small>
                    {f.type === "checkbox" ? (
                      <select
                        aria-label={`Sample ${f.key}`}
                        value={samples[f.key] ?? ""}
                        onChange={(e) => {
                          setSamples({ ...samples, [f.key]: e.target.value });
                          setTestResult(undefined);
                        }}
                      >
                        <option value="">Missing</option>
                        <option value="true">true</option>
                        <option value="false">false</option>
                      </select>
                    ) : (
                      <input
                        aria-label={`Sample ${f.key}`}
                        value={samples[f.key] ?? ""}
                        onChange={(e) => {
                          setSamples({ ...samples, [f.key]: e.target.value });
                          setTestResult(undefined);
                        }}
                      />
                    )}
                  </label>
                ))}
            </div>
            {schema.tabs.flatMap((tab) =>
              tab.type === "details"
                ? [
                    <div key={tab.id} className="fb-calc-group">
                      <strong>{tab.title} · sample rows</strong>
                      {(Array.isArray(sampleTables[tab.key])
                        ? sampleTables[tab.key]
                        : []
                      ).map((row, index) => (
                        <div key={index} className="fb-calc-variable">
                          <p>Row {index + 1}</p>
                          <div className="fb-calc-two-columns">
                            {tab.configuration.columns
                              .filter(
                                (col) =>
                                  col.type !== "calculated" &&
                                  col.type !== "file",
                              )
                              .map((col) => (
                                <label key={col.id}>
                                  {col.label}
                                  <small>
                                    row.{col.key} · {col.type}
                                  </small>
                                  {col.type === "checkbox" ? (
                                    <select
                                      aria-label={`Sample ${tab.key} row ${index + 1} ${col.key}`}
                                      value={
                                        row[col.key] === undefined
                                          ? ""
                                          : String(row[col.key])
                                      }
                                      onChange={(e) =>
                                        updateTableSamples(
                                          tab.key,
                                          sampleTables[tab.key].map((r, i) =>
                                            i === index
                                              ? {
                                                  ...r,
                                                  [col.key]:
                                                    e.target.value === ""
                                                      ? undefined
                                                      : e.target.value ===
                                                        "true",
                                                }
                                              : r,
                                          ),
                                        )
                                      }
                                    >
                                      <option value="">Missing</option>
                                      <option value="true">true</option>
                                      <option value="false">false</option>
                                    </select>
                                  ) : (
                                    <input
                                      aria-label={`Sample ${tab.key} row ${index + 1} ${col.key}`}
                                      value={
                                        typeof row[col.key] === "string" ||
                                        typeof row[col.key] === "number"
                                          ? String(row[col.key])
                                          : ""
                                      }
                                      onChange={(e) =>
                                        updateTableSamples(
                                          tab.key,
                                          sampleTables[tab.key].map((r, i) =>
                                            i === index
                                              ? {
                                                  ...r,
                                                  [col.key]: e.target.value,
                                                }
                                              : r,
                                          ),
                                        )
                                      }
                                    />
                                  )}
                                </label>
                              ))}
                          </div>
                          <button
                            type="button"
                            aria-label={`Remove sample ${tab.key} row ${index + 1}`}
                            onClick={() =>
                              updateTableSamples(
                                tab.key,
                                sampleTables[tab.key].filter(
                                  (_, i) => i !== index,
                                ),
                              )
                            }
                          >
                            Remove row
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        disabled={(sampleTables[tab.key]?.length ?? 0) >= 50}
                        onClick={() =>
                          updateTableSamples(tab.key, [
                            ...(Array.isArray(sampleTables[tab.key])
                              ? sampleTables[tab.key]
                              : []),
                            {},
                          ])
                        }
                      >
                        Add sample row to {tab.title}
                      </button>
                    </div>,
                  ]
                : [],
            )}
            {schema.tabs.some((t) => t.type === "details") && (
              <details>
                <summary>Advanced table samples (JSON)</summary>
                <label>
                  Table sample rows (JSON)
                  <textarea
                    aria-label="Table sample rows"
                    rows={5}
                    value={rowsJson}
                    onChange={(e) => {
                      setRowsJson(e.target.value);
                      setTestResult(undefined);
                    }}
                    placeholder={
                      '{"items": [{"quantity": "2", "price": "0.10"}]}'
                    }
                  />
                  <small>
                    {schema.tabs
                      .flatMap((t) =>
                        t.type === "details"
                          ? [
                              `${t.key}: ${t.configuration.columns
                                .filter((c) => c.type !== "calculated")
                                .map((c) => `${c.key} (${c.type})`)
                                .join(", ")}`,
                            ]
                          : [],
                      )
                      .join("; ")}
                  </small>
                </label>
              </details>
            )}
            <button
              type="button"
              className="fb-btn-inline-fix"
              onClick={runTest}
            >
              Run sample calculation
            </button>
            {displayedTest && (
              <div role="status" className="fb-calc-test-result">
                {displayedTest.errors.length ? (
                  <>
                    <strong>Calculation failed</strong>
                    <ul>
                      {displayedTest.errors.map((message, i) => (
                        <li key={i}>{message}</li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <>
                    <strong>Calculated output</strong>
                    <output aria-label="Sample calculation output">
                      {JSON.stringify(displayedTest.output)}
                    </output>
                  </>
                )}
              </div>
            )}
          </details>
        </>
      )}
    </div>
  );
}
