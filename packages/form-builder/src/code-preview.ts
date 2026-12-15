import type { CodeCalculationRequest } from '@field/form-engine';

export async function runCodePreview(organizationId: string | null | undefined, request: CodeCalculationRequest): Promise<string | boolean> {
  if (!organizationId) throw new Error('Select an organization to test this code formula.');
  const response = await fetch('/api/formulas/test-code', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ organizationId, versionId: request.version.id, inputs: request.inputs }) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'Code formula preview failed.');
  return data.value;
}
