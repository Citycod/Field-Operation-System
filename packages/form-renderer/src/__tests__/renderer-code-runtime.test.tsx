import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MINIMAL_VALID_SCHEMA } from '@field/form-engine';
import { FormRenderer } from '../form-renderer';

vi.mock('../calculation-state', () => ({
  evaluateRendererCalculations: () => ({ calculations: { fields: {}, details: {}, errors: [{
    code: 'ASYNC_REQUIRED', path: 'fields.total', message: 'Code formula requires the isolated server runtime.',
  }] }, ruleEffects: { fieldStates: {} } }),
  evaluateRendererCalculationsAsync: async () => ({ calculations: { fields: { total: '120.00' }, details: {}, errors: [] },
    ruleEffects: { fieldStates: {} } }),
}));
afterEach(cleanup);

it('uses settled server code results for renderer validation and submission', async () => {
  const schema = structuredClone(MINIMAL_VALID_SCHEMA);
  schema.formulaPins = [{ rootVersionId: 'test', versions: [{ engineVersion: 'quickjs-v1' } as any] }];
  const submit = vi.fn();
  render(<FormRenderer schema={schema} runCode={vi.fn()} onSubmit={submit} />);
  await waitFor(() => expect(screen.queryByText(/Code formula requires the isolated server runtime/)).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Validate form' }));
  expect(submit).toHaveBeenCalledOnce();
  expect(submit.mock.calls[0][0].fields.total).toBe('120.00');
});

it('shows the stored calculation snapshot in read-only view without re-executing code', () => {
  const schema = structuredClone(MINIMAL_VALID_SCHEMA);
  schema.formulaPins = [{ rootVersionId: 'test', versions: [{ engineVersion: 'quickjs-v1' } as any] }];
  schema.header.sections.push({ id: 'stored-section', key: 'stored_section', title: 'Stored', order: 0,
    fields: [{ id: 'stored-total', key: 'total', label: 'Stored total', type: 'currency', order: 0 }] });
  render(<FormRenderer schema={schema} mode="readOnly" initialValue={{ fields: { total: '120.00' }, details: {}, notes: {}, documents: {} }} />);
  expect((screen.getByLabelText('Stored total') as HTMLInputElement).value).toBe('120.00');
  expect(screen.queryByText(/Code formula requires the isolated server runtime/)).toBeNull();
});
