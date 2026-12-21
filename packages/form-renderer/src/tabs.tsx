"use client";
import React, { useState } from "react";
import { Button } from "@field/ui";
import type {
  DetailsTabDefinition,
  NotesTabDefinition,
  DocumentsTabDefinition,
  OptionItem,
} from "@field/form-engine";
import { calculateGridTotals, calculateDebitCreditTotals } from '@field/form-engine';
import { formatDocumentMoney } from './document-layout';
import type {
  RendererMode,
  RendererValue,
  ValueError,
  LookupProvider,
  LocalFile,
} from "./types";
import {
  changeRows,
  columnField,
  ordered,
  filesFromList,
  fileError,
  entriesFor,
} from "./model";
import { FieldControl } from "./fields";
interface TabProps {
  decimalInputs?: boolean;
  value: RendererValue;
  mode: RendererMode;
  onChange: (value: RendererValue) => void;
  errors: ValueError[];
  prefix: string;
  lookupProvider?: LookupProvider;
  onOpenFile?: (uploadId: string) => void | Promise<void>;
  onLookupOptionsLoaded?: (
    fieldId: string,
    options: readonly OptionItem[],
  ) => void;
}
export function DetailsTab({
  tab,
  currencyCode = 'USD',
  ...p
}: TabProps & { tab: DetailsTabDefinition; currencyCode?: string }) {
  const rows = entriesFor(p.value.details, tab.key);
  const c = tab.configuration;
  const readonly = p.mode === "readOnly";
  const update: (action: Parameters<typeof changeRows>[2]) => void = (
    action,
  ) => {
    const next = changeRows(tab, rows, action, p.mode);
    if (next !== rows)
      p.onChange({
        ...p.value,
        details: { ...p.value.details, [tab.key]: next },
      });
  };
  const columns = ordered(c.columns);
  const totals = c.totals ? calculateGridTotals(tab, rows, p.value.fields) : null;
  const accountingTotals = calculateDebitCreditTotals(tab, rows);
  return (
    <section className="fr-details" aria-label={tab.title}>
      <div className="fr-section-heading">
        <h3>{tab.title}</h3>
        <span>
          {rows.length} row{rows.length === 1 ? "" : "s"}
        </span>
        {!readonly && c.allowAdd === true && (
          <Button
            type="button"
            size="sm"
            disabled={c.maxRows !== undefined && rows.length >= c.maxRows}
            onClick={() => update({ type: "add", id: crypto.randomUUID() })}
          >
            + Add Item
          </Button>
        )}
      </div>
      {!columns.length ? (
        <p className="fr-empty">No columns configured.</p>
      ) : (
        <div
          className="fr-table-scroll"
          tabIndex={0}
          role="region"
          aria-label={`${tab.title} grid`}
        >
          <table>
            <thead>
              <tr>
                <th scope="col">#</th>
                {columns.map((col) => (
                  <th key={col.id} scope="col" className={['number', 'currency', 'calculated'].includes(col.type) ? 'fr-numeric-cell' : undefined}>
                    {col.label}
                    {col.required ? " *" : ""}
                  </th>
                ))}
                {!readonly && (c.allowDelete === true || c.allowEdit === true) && (
                  <th scope="col">Actions</th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={row.id}>
                  <th scope="row">{i + 1}</th>
                  {columns.map((col) => (
                    <td key={col.id} className={['number', 'currency', 'calculated'].includes(col.type) ? 'fr-numeric-cell' : undefined}>
                      <FieldControl
                        decimalInputs={p.decimalInputs}
                        field={columnField(col)}
                        validationPath={`details.${tab.key}.${row.id}.${col.key}`}
                        id={`${p.prefix}-${row.id}-${col.id}`}
                        value={row.values[col.key]}
                        disabled={readonly || c.allowEdit !== true}
                        lookupProvider={p.lookupProvider}
                        onLookupOptionsLoaded={p.onLookupOptionsLoaded}
                        error={
                          p.errors.find(
                            (e) =>
                              e.path ===
                              `details.${tab.key}.${row.id}.${col.key}`,
                          )?.message
                        }
                        onChange={(value) =>
                          update({
                            type: "edit",
                            id: row.id,
                            key: col.key,
                            value,
                          })
                        }
                      />
                    </td>
                  ))}
                  {!readonly && (c.allowDelete === true || c.allowEdit === true) && (
                    <td>
                      <details className="fr-row-actions"><summary aria-label={`Actions for row ${i + 1}`}>⋮</summary><div role="group" aria-label={`Row ${i + 1} actions`}>
                        {c.allowAdd && c.allowEdit && <button type="button" disabled={c.maxRows !== undefined && rows.length >= c.maxRows} onClick={() => update({ type: 'duplicate', id: row.id, newId: crypto.randomUUID() })}>Duplicate</button>}
                        {c.allowEdit && <><button type="button" disabled={i === 0} onClick={() => update({ type: 'move', id: row.id, direction: -1 })}>Move up</button><button type="button" disabled={i === rows.length - 1} onClick={() => update({ type: 'move', id: row.id, direction: 1 })}>Move down</button></>}
                        {c.allowDelete && <button type="button" disabled={rows.length <= (c.minRows ?? 0)} onClick={() => update({ type: 'delete', id: row.id })}>Delete</button>}
                      </div></details>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
            {accountingTotals && !('error' in accountingTotals) && <tfoot><tr><th scope="row">Total</th>
              {columns.map(column => <td key={column.id} className={['debit', 'credit'].includes(column.key) ? 'fr-numeric-cell' : undefined}>
                {column.key === 'debit' ? formatDocumentMoney(accountingTotals.debit, currencyCode)
                  : column.key === 'credit' ? formatDocumentMoney(accountingTotals.credit, currencyCode) : null}
              </td>)}
            </tr></tfoot>}
          </table>
          {accountingTotals && 'error' in accountingTotals && <p role="alert" className="fr-error">{accountingTotals.error}</p>}
          {!rows.length && (
            <p className="fr-empty">
              No rows yet.
              {c.allowAdd === true && !readonly
                ? " Add a row to get started."
                : ""}
            </p>
          )}
        </div>
      )}
      {totals && ('error' in totals ? <p role="alert" className="fr-totals fr-totals-error">{totals.error}</p> : <dl className="fr-totals" aria-label="Totals">
        <div><dt>Sub total</dt><dd>{formatDocumentMoney(totals.subtotal, currencyCode)}</dd></div>
        {totals.tax !== undefined && <div><dt>Tax total</dt><dd>{formatDocumentMoney(totals.tax, currencyCode)}</dd></div>}
        <div><dt>Grand total</dt><dd>{formatDocumentMoney(totals.grandTotal, currencyCode)}</dd></div>
      </dl>)}
      <p className="fr-error">
        {p.errors.find((e) => e.path === `details.${tab.key}`)?.message}
      </p>
    </section>
  );
}
export function NotesTab({
  tab,
  author,
  ...p
}: TabProps & { tab: NotesTabDefinition; author: string }) {
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<LocalFile[]>([]);
  const notes = entriesFor(p.value.notes, tab.key);
  return (
    <section aria-label={tab.title}>
      <div className="fr-section-heading">
        <h3>{tab.title}</h3>
        <span>Append-only history</span>
      </div>
      <p className="fr-muted">
        Audience: {tab.defaultVisibility.replaceAll("_", " ")} · Local session
        only
      </p>
      {!notes.length && <p className="fr-empty">No notes yet.</p>}
      <ol className="fr-notes">
        {notes.map((note) => (
          <li key={note.id}>
            <div className="fr-note-meta">
              {tab.showAuthor && <strong>{note.author}</strong>}
              {tab.showTimestamp && (
                <time dateTime={note.createdAt}>
                  {new Date(note.createdAt).toLocaleString()}
                </time>
              )}
            </div>
            <p>{note.text}</p>
            {note.attachments.map((f) => (
              <small key={f.id}>{f.name}</small>
            ))}
          </li>
        ))}
      </ol>
      {p.mode !== "readOnly" && (
        <div className="fr-note-composer">
          <label htmlFor={`${p.prefix}-note`}>Add a note</label>
          <textarea
            id={`${p.prefix}-note`}
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Write a note…"
          />
          {tab.allowAttachments && (
            <>
              <label htmlFor={`${p.prefix}-note-files`}>Note attachments</label>
              <input
                id={`${p.prefix}-note-files`}
                type="file"
                multiple
                onChange={(e) => {
                  setAttachments(
                    e.target.files ? filesFromList(e.target.files) : [],
                  );
                  e.target.value = "";
                }}
              />
              {attachments.map((f) => (
                <small key={f.id}>{f.name}</small>
              ))}
            </>
          )}
          <Button
            type="button"
            size="sm"
            disabled={!text.trim()}
            onClick={() => {
              if (p.mode === "readOnly" || !text.trim()) return;
              p.onChange({
                ...p.value,
                notes: {
                  ...p.value.notes,
                  [tab.key]: [
                    ...notes,
                    {
                      id: crypto.randomUUID(),
                      text: text.trim(),
                      author,
                      createdAt: new Date().toISOString(),
                      visibility: tab.defaultVisibility,
                      attachments,
                    },
                  ],
                },
              });
              setText("");
              setAttachments([]);
            }}
          >
            Add note
          </Button>
        </div>
      )}
    </section>
  );
}
export function DocumentsTab({
  tab,
  ...p
}: TabProps & { tab: DocumentsTabDefinition }) {
  const [error, setError] = useState<string>();
  const files = entriesFor(p.value.documents, tab.key);
  const maxCount = tab.allowMultiple ? tab.maxFiles : 1;
  const update = (next: LocalFile[]) =>
    p.onChange({
      ...p.value,
      documents: { ...p.value.documents, [tab.key]: next },
    });
  return (
    <section aria-label={tab.title}>
      <div className="fr-section-heading">
        <h3>
          {tab.title}
          {tab.required ? " *" : ""}
        </h3>
        <span>{files.length} file(s)</span>
      </div>
      <p className="fr-muted">
        {tab.allowedExtensions?.length
          ? tab.allowedExtensions.join(", ").toUpperCase()
          : "All file types"}
        {tab.maxFileSizeMb ? ` · Up to ${tab.maxFileSizeMb} MB each` : ""}
        {maxCount ? ` · Maximum ${maxCount}` : ""}. {p.mode === 'readOnly' ? 'Stored securely.' : 'Uploaded securely when you submit.'}
      </p>
      {p.mode !== "readOnly" && (
        <div className="fr-upload">
          <label htmlFor={`${p.prefix}-documents`}>Choose documents</label>
          <input
            id={`${p.prefix}-documents`}
            type="file"
            multiple={tab.allowMultiple}
            accept={tab.allowedExtensions
              ?.map((x) => "." + x.replace(/^\./, ""))
              .join(",")}
            onChange={(e) => {
              if (!e.target.files?.length) return;
              const next = [...files, ...filesFromList(e.target.files)];
              const issue = fileError(
                next,
                tab.allowedExtensions,
                tab.maxFileSizeMb,
                maxCount,
              );
              setError(issue);
              if (!issue) update(next);
              e.target.value = "";
            }}
          />
        </div>
      )}
      {!files.length && <p className="fr-empty">No documents selected.</p>}
      {files.map((f) => (
        <div className="fr-file" key={f.id}>
          {p.mode === 'readOnly' && f.uploadId && p.onOpenFile ? <button type="button" onClick={() => void p.onOpenFile?.(f.uploadId!)} className="fr-file-open">Open {f.name} ({Math.ceil(f.size / 1024)} KB)</button> : <span>
            {f.name} <small>{Math.ceil(f.size / 1024)} KB</small>
          </span>}
          {p.mode !== "readOnly" && tab.allowDeleteBeforeSubmit === true && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                update(files.filter((x) => x.id !== f.id));
                setError(undefined);
              }}
            >
              Remove {f.name}
            </Button>
          )}
        </div>
      ))}
      {(error || p.errors.find((e) => e.path === `documents.${tab.key}`)) && (
        <p className="fr-error" role="alert">
          {error ||
            p.errors.find((e) => e.path === `documents.${tab.key}`)?.message}
        </p>
      )}
    </section>
  );
}
