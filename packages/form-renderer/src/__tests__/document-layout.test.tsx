import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MINIMAL_VALID_SCHEMA } from '@field/form-engine';
import { FormRenderer } from '../form-renderer';

describe('schema document layout', () => {
  it('renders company header, information card, tabs and actions from optional schema', () => {
    const schema = structuredClone(MINIMAL_VALID_SCHEMA);
    schema.form.title = 'Purchase Requisition';
    schema.layout = { documentHeader: { enabled: true, showLogo: true, showStatus: true, priorityFieldKey: 'priority' }, detailsHeading: 'Details', actionBar: true };
    schema.header.sections = [{ id: 'requestor', key: 'requestor', title: 'Requestor information', order: 0,
      presentation: { kind: 'infoCard', icon: 'person' }, fields: [
        { id: 'name', key: 'requestor', label: 'Requestor', type: 'text', order: 0 },
        { id: 'priority', key: 'priority', label: 'Priority', type: 'text', order: 1 },
      ] }];
    schema.tabs[0] = { ...schema.tabs[0], title: 'Accounting', icon: 'accounting' };
    render(<FormRenderer schema={schema} mode="readOnly" company={{ name: 'Example Company', currencyCode: 'NGN' }}
      document={{ number: 'PR-2026-000245', status: 'Submitted', date: '2026-12-20' }}
      actions={{ canViewApprovals: true, onViewApprovals: () => {} }}
      value={{ fields: { requestor: 'Ada', priority: 'High' }, details: {}, notes: {}, documents: {} }} />);
    expect(screen.getByText('Example Company')).toBeTruthy();
    expect(screen.getByText('PR-2026-000245')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Purchase Requisition' })).toBeTruthy();
    expect(screen.getByText('Ada')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Accounting/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'View Approvals' })).toBeTruthy();
  });
});
