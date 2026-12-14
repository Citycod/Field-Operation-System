import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { FormBuilder } from "../src/form-builder";
import { VisualCalculationBuilder } from "../src/calculation-builder";
import type { FormSchemaV1 } from "@field/form-engine";
import "../src/styles.css";
import "../../form-renderer/src/styles.css";

const initial: FormSchemaV1 = {
  schemaVersion: 1,
  form: {
    id: "synthetic-stage3",
    key: "synthetic_stage3",
    title: "Calculation review workspace",
    schemaVersion: 1,
  },
  header: {
    columns: 2,
    sections: [
      {
        id: "general",
        key: "general",
        title: "General information",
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
            calculationConfig: {
              operation: "custom",
              formula:
                'IF(fields.category == "staff" AND fields.amount > 0, adjusted, 0)',
              execution: {
                version: 2,
                language: "expression",
                policy: {
                  id: "synthetic-review-policy-v1",
                  scale: 2,
                  significantDigits: 40,
                  rounding: "half-even",
                  roundingStage: "result",
                },
                variables: { adjusted: "fields.amount * 0.9" },
              },
            },
          },
        ],
      },
    ],
  },
  tabs: [
    {
      id: "items",
      key: "items",
      title: "Items",
      order: 0,
      type: "details",
      configuration: {
        allowAdd: true,
        allowEdit: true,
        columns: [
          {
            id: "quantity",
            key: "quantity",
            label: "Quantity",
            type: "number",
            order: 0,
          },
          {
            id: "price",
            key: "price",
            label: "Unit price",
            type: "currency",
            order: 1,
          },
          {
            id: "line_total",
            key: "line_total",
            label: "Line Total",
            type: "calculated",
            order: 2,
            calculationConfig: {
              operation: "custom",
              formula: "row.quantity * row.price",
              execution: {
                version: 2,
                language: "expression",
                policy: {
                  id: "synthetic-review-policy-v1",
                  scale: 2,
                  significantDigits: 40,
                  rounding: "half-even",
                  roundingStage: "result",
                },
              },
            },
          },
        ],
      },
    },
  ],
  rules: [],
  workflow: null,
  listView: { columns: [] },
  settings: {},
  permissions: {},
};
function Evidence() {
  const [schema, setSchema] = useState(initial);
  if (location.search.includes("inspector")) {
    const field = schema.header.sections[0].fields[2];
    return (
      <main
        className="fb-root"
        style={{ maxWidth: 760, margin: "0 auto", padding: 16 }}
      >
        <h1>Calculation settings</h1>
        <p>Synthetic local review · no business records</p>
        <VisualCalculationBuilder
          schema={schema}
          field={field}
          onChange={(changes) => {
            const next = structuredClone(schema);
            Object.assign(next.header.sections[0].fields[2], changes);
            setSchema(next);
          }}
        />
      </main>
    );
  }
  return (
    <>
      <p style={{ padding: 12, margin: 0, color: "#0f43c2" }}>
        Stage 3 review · actual Form Builder component · synthetic local fixture
      </p>
      <FormBuilder
        initialSchema={schema}
        onSave={async (next) => setSchema(structuredClone(next))}
      />
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Evidence />);
