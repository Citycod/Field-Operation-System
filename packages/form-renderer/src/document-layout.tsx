'use client';
import React from 'react';
import type { FormSchemaV1 } from '@field/form-engine';
import type { FormRendererProps } from './types';
import './document-layout.css';

export function formatDocumentMoney(value: string, currencyCode: string): string {
  const currency = /^[A-Z]{3}$/.test(currencyCode) ? currencyCode : 'USD';
  const symbol = new Intl.NumberFormat('en-NG', { style: 'currency', currency }).formatToParts(0).find(part => part.type === 'currency')?.value ?? currency;
  if (!/^-?\d+(?:\.\d+)?$/.test(value)) return '—';
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const digits = new Intl.NumberFormat('en-NG', { style: 'currency', currency }).resolvedOptions().minimumFractionDigits ?? 0;
  return `${negative ? '-' : ''}${symbol}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${fraction || digits ? `.${fraction.padEnd(digits, '0')}` : ''}`;
}

export function DocumentHeader({ schema, company, document, priority }: {
  schema: FormSchemaV1; company?: FormRendererProps['company']; document?: FormRendererProps['document']; priority?: string;
}) {
  const config = schema.layout?.documentHeader;
  if (!config?.enabled) return null;
  const logo = company?.logoUrl && /^(https:\/\/|\/)/.test(company.logoUrl) ? company.logoUrl : null;
  return <header className="fr-document-header">
    <div className="fr-document-company">
      {config.showLogo !== false && (logo ? <img src={logo} alt={`${company?.name ?? 'Company'} logo`} /> : <span className="fr-document-logo-fallback" aria-hidden="true">{(company?.name ?? 'C').slice(0, 1).toUpperCase()}</span>)}
      <strong>{company?.name ?? 'Company'}</strong>
    </div>
    <h1>{schema.form.title}</h1>
    <dl className="fr-document-meta">
      <div><dt>Document No.</dt><dd>{document?.number ?? 'Assigned on submission'}</dd></div>
      {config.showDate !== false && <div><dt>Date</dt><dd>{document?.date && !Number.isNaN(Date.parse(document.date)) ? new Date(document.date).toLocaleDateString() : new Date().toLocaleDateString()}</dd></div>}
      {config.showStatus !== false && <div><dt>Status</dt><dd><span className="fr-document-status">{document?.status ?? 'Draft'}</span></dd></div>}
      {config.priorityFieldKey && <div><dt>Priority</dt><dd>{priority || 'Normal'}</dd></div>}
    </dl>
  </header>;
}

export function DocumentActions({ status, actions }: { status?: string; actions?: FormRendererProps['actions'] }) {
  if (!actions) return null;
  const canChange = !status || ['draft', 'returned'].includes(status.toLowerCase());
  const canWithdraw = !!status && ['submitted', 'pending_approval'].includes(status.toLowerCase());
  return <div className="fr-document-actions">
    {canChange && actions.canSaveDraft && actions.onSaveDraft && <button type="button" onClick={actions.onSaveDraft}>Save Draft</button>}
    {canChange && actions.canEdit && actions.onEdit && <button type="button" onClick={actions.onEdit}>Edit</button>}
    {canWithdraw && actions.canWithdraw && actions.onWithdraw && <button type="button" className="fr-withdraw" onClick={actions.onWithdraw}>Withdraw</button>}
    {actions.canViewApprovals && actions.onViewApprovals && <button type="button" className="fr-primary" onClick={actions.onViewApprovals}>View Approvals</button>}
  </div>;
}
