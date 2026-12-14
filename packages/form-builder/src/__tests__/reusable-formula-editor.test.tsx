import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MINIMAL_VALID_SCHEMA, type FormulaPinSet, type FormSchemaV1 } from '@field/form-engine';
import { VisualCalculationBuilder } from '../calculation-builder';
import { renameCalculationReference } from '../calculation-authoring';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const policy = { id: 'business-approved-sample', scale: 2, significantDigits: 40, rounding: 'half-even', roundingStage: 'result' } as const;
const version = { id: 'version-1', formulaId: 'formula-1', version: 1, engineVersion: 'expression-v2' as const,
  expression: 'amount * rate / 100', parameters: [{ key: 'amount', type: 'decimal' as const, required: true }, { key: 'rate', type: 'decimal' as const, required: true }],
  output: { type: 'decimal' as const, policy, roundingScope: 'form-result' as const }, dependencies: [], contentHash: 'test-only' };
const pin: FormulaPinSet = { rootVersionId: version.id, versions: [version] };

function Editor() {
  const [schema, setSchema] = useState<FormSchemaV1>(() => {
    const next = structuredClone(MINIMAL_VALID_SCHEMA);
    next.header.sections.push({ id: 'main', key: 'main', title: 'Main', order: 0, fields: [
      { id: 'amount', key: 'amount', label: 'Amount', type: 'currency', order: 0 },
      { id: 'vat', key: 'vat', label: 'VAT', type: 'calculated', order: 1, calculationConfig: { operation: 'sum', operands: ['amount'] } },
    ] });
    return next;
  });
  const field = schema.header.sections[0].fields[1];
  const change = (changes: Record<string, unknown>, selected?: FormulaPinSet) => setSchema(current => ({ ...current,
    formulaPins: selected ? [selected] : current.formulaPins,
    header: { ...current.header, sections: current.header.sections.map(section => ({ ...section,
      fields: section.fields.map(item => item.id === 'vat' ? { ...item, ...changes } as typeof item : item),
    })) },
  }));
  return <VisualCalculationBuilder schema={schema} organizationId="org-1" field={field}
    onChange={change} onReusableChange={(changes, selected) => change(changes, selected)} />;
}

describe('reusable formula builder', () => {
  it('selects a published version, maps typed inputs and tests without creating submissions', async () => {
    const fetchMock = vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes('/pin')
      ? { pin } : { formulas: [{ formula: { id: 'formula-1', name: 'VAT', description: 'Percentage' },
        versions: [{ id: version.id, version_number: 1, snapshot_jsonb: version }] }] } }));
    vi.stubGlobal('fetch', fetchMock);
    render(<Editor />);
    fireEvent.click(screen.getByRole('button', { name: 'Reusable formula' }));
    await screen.findByRole('option', { name: 'VAT · v1' });
    fireEvent.change(screen.getByLabelText('Published formula version'), { target: { value: version.id } });
    await screen.findByLabelText('amount source');
    fireEvent.change(screen.getByLabelText('amount source'), { target: { value: 'reference' } });
    fireEvent.change(screen.getByLabelText('rate source'), { target: { value: 'constant' } });
    fireEvent.change(screen.getByLabelText('rate constant'), { target: { value: '7.5' } });
    fireEvent.change(screen.getByLabelText('Sample fields.amount'), { target: { value: '100.10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run test' }));
    await waitFor(() => expect(screen.getByText('Calculated output: 7.51')).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('renames reusable reference bindings when a form field key changes', () => {
    const config = { operation: 'custom' as const, execution: { version: 2 as const, language: 'reusable' as const,
      formulaVersionId: version.id, policy, inputs: { amount: { kind: 'reference' as const, ref: 'fields.amount' }, rate: { kind: 'constant' as const, value: '7.5' } } } };
    expect(renameCalculationReference(config, 'amount', 'base').execution).toMatchObject({ inputs: {
      amount: { ref: 'fields.base' }, rate: { value: '7.5' },
    } });
  });
});
