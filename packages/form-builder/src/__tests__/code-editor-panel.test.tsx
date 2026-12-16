import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CodeEditorPanel } from '../code-editor-panel';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function Panel({ onTest = async () => ({ result: '120000.00', durationMs: 12 }) }: { onTest?: () => Promise<{ result?: string; error?: string; durationMs?: number }> }) {
  const [source, setSource] = useState('function calculate(input) { return input.fields.basic; }');
  const [samples, setSamples] = useState<Record<string, string>>({});
  return <CodeEditorPanel open onClose={() => {}} organizationId="org-1" language="typescript" source={source} onSourceChange={setSource}
    fields={[{ key: 'basic', label: 'Basic salary' }]} variables={[{ key: 'rate', label: 'Tax rate' }]}
    samples={samples} onSampleChange={(key, value) => setSamples({ ...samples, [key]: value })} onTest={onTest} onSave={async () => {}} />;
}

describe('shared code editor', () => {
  it('renders the full screen editor with input browser and controls', () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ diagnostics: [] }) })));
    render(<Panel />);
    expect(screen.getByRole('dialog', { name: 'TypeScript code editor' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /input.fields.basic/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeTruthy();
    expect(document.querySelector('.cm-lineNumbers')).toBeTruthy();
  });

  it('shows a syntax error marker returned by the code diagnostics route', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ diagnostics: [{ from: 8, to: 9, severity: 'error', message: 'Expression expected.' }] }) })));
    render(<Panel />);
    await waitFor(() => expect(screen.getByText(/Expression expected/)).toBeTruthy(), { timeout: 3000 });
    expect(document.querySelector('.cm-lintRange-error')).toBeTruthy();
  });

  it('inserts a commented starter template', () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ diagnostics: [] }) })));
    render(<Panel />);
    fireEvent.change(screen.getByLabelText('Starter template'), { target: { value: 'tax' } });
    expect(document.querySelector('.cm-content')?.textContent).toContain('if (income.lessThanOrEqualTo(threshold))');
  });

  it('tests and displays result and run time', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ diagnostics: [] }) })));
    render(<Panel />);
    fireEvent.click(screen.getByRole('button', { name: 'Test' }));
    expect(await screen.findByText(/Result: 120000.00/)).toBeTruthy();
    expect(screen.getByText(/12 ms/)).toBeTruthy();
  });
});
