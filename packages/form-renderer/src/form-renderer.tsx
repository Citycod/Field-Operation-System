"use client";
import React, {
  useId,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Button } from "@field/ui";
import {
  type FieldDefinition,
  type FormSchemaV1,
  type FormSectionDefinition,
  type HeaderSectionDefinition,
  type OptionItem,
  evaluateRules,
} from "@field/form-engine";
import type { FormRendererProps, RendererValue, ValueError } from "./types";
import {
  allFields,
  columnField,
  initialValue,
  inspectSchema,
  ordered,
  validateValue,
} from "./model";
import { FieldControl } from "./fields";
import { DetailsTab, NotesTab, DocumentsTab } from "./tabs";
import { evaluateRendererCalculations, evaluateRendererCalculationsAsync } from './calculation-state';
import { DocumentHeader, DocumentActions, formatDocumentMoney } from './document-layout';

export function FormRenderer(props: FormRendererProps) {
  const inspected = useMemo(() => inspectSchema(props.schema), [props.schema]);
  if (!inspected.schema)
    return (
      <div className="fr-root fr-invalid" role="alert">
        <h2>This form cannot be displayed</h2>
        <p>The configuration is invalid or unsupported.</p>
        <ul>
          {inspected.errors.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      </div>
    );
  // Schema replacement resets uncontrolled state and any transient uploads/drafts.
  let key: string;
  try {
    key = JSON.stringify(inspected.schema);
  } catch {
    return <p role="alert">The form configuration must be serializable.</p>;
  }
  return <ValidForm key={key} {...props} schema={inspected.schema} />;
}
function ValidForm({
  schema,
  mode = "edit",
  ...props
}: FormRendererProps & { schema: FormSchemaV1 }) {
  const prefix = useId();
  const defaults = useMemo(() => initialValue(schema), [schema]);
  const [local, setLocal] = useState<RendererValue>(
    () => props.initialValue ?? defaults,
  );
  const supplied = props.value ?? local;
  const rawFields = useMemo(
    () => ({ ...defaults.fields, ...supplied.fields }),
    [defaults.fields, supplied.fields],
  );
  const rawValue: RendererValue = {
    ...defaults,
    ...supplied,
    fields: rawFields,
  };

  const allSchemaFields = useMemo(
    () => [
      ...allFields(schema),
      ...schema.tabs.flatMap((t) =>
        t.type === "details" ? t.configuration.columns.map(columnField) : [],
      ),
    ],
    [schema],
  );
  const decimalInputs = allSchemaFields.some(field => field.type === 'calculated' && !!field.calculationConfig.execution);

  // Settle input-changing rules and the shared calculation graph as one state.
  const { calculations: calcResult, ruleEffects: syncRuleEffects } = useMemo(
    () => evaluateRendererCalculations(schema, rawValue, allSchemaFields),
    [schema, rawValue.fields, rawValue.details, allSchemaFields],
  );
  const hasCode = schema.formulaPins?.some(pin => pin.versions.some(version => version.engineVersion === 'quickjs-v1')) ?? false;
  const [asyncResult, setAsyncResult] = useState<ReturnType<typeof evaluateRendererCalculations> | null>(null);
  useEffect(() => {
    if (!hasCode || !props.runCode) return;
    let current = true;
    setAsyncResult(null);
    void evaluateRendererCalculationsAsync(schema, rawValue, allSchemaFields, props.runCode)
      .then(next => { if (current) setAsyncResult(next); })
      .catch(error => { if (current) setAsyncResult({ calculations: { ...calcResult, errors: [{ code: 'CALCULATION', path: 'calculations', message: error instanceof Error ? error.message : 'Code calculation failed.' }] }, ruleEffects: syncRuleEffects }); });
    return () => { current = false; };
  }, [schema, rawValue.fields, rawValue.details, allSchemaFields, hasCode, props.runCode]);
  // A saved submission is the authoritative, version-bound snapshot. Re-running
  // code during read-only display would discard stored calculated values.
  const effective = mode === 'readOnly' && hasCode
    ? { fields: rawValue.fields, details: rawValue.details, errors: [] }
    : hasCode && asyncResult ? asyncResult.calculations : calcResult;
  const codePending = hasCode && Boolean(props.runCode) && !asyncResult;
  const ruleEffects = mode === 'readOnly' && hasCode
    ? evaluateRules(schema.rules ?? [], rawValue.fields, allSchemaFields)
    : hasCode && asyncResult ? asyncResult.ruleEffects : syncRuleEffects;
  const value: RendererValue = {
    ...rawValue,
    fields: effective.fields as RendererValue['fields'],
    details: effective.details as RendererValue['details'],
  };

  const tabs = ordered(schema.tabs);
  const [active, setActive] = useState(tabs[0]?.id);
  const [errors, setErrors] = useState<ValueError[]>([]);
  const [checked, setChecked] = useState(false);
  const [message, setMessage] = useState("");
  const summary = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const lookupOptionsRef = useRef<Record<string, readonly OptionItem[]>>({});
  const readonly = mode === "readOnly";
  function handleLookupOptionsLoaded(
    fieldId: string,
    options: readonly OptionItem[],
  ) {
    lookupOptionsRef.current = {
      ...lookupOptionsRef.current,
      [fieldId]: options,
    };
  }
  function update(next: RendererValue) {
    if (readonly) return;
    setLocal(next);
    props.onChange?.(next);
    setMessage("");
    if (checked)
      setErrors(validateValue(schema, next, lookupOptionsRef.current));
  }
  function fields(items: FieldDefinition[], columns = 2) {
    return (
      <div
        className="fr-fields"
        style={
          {
            "--fr-columns": columns,
            "--fr-span": 12 / columns,
          } as CSSProperties
        }
      >
        {ordered(items).map((field) => {
          const effect =
            ruleEffects.fieldStates[field.id] ||
            ruleEffects.fieldStates[field.key];
          const isHidden = effect?.hidden ?? field.hidden;
          if (isHidden) return null;

          const isDisabled =
            readonly || (effect?.disabled ?? field.readOnly ?? false);
          const isRequired = effect?.required ?? field.required ?? false;

          return (
            <FieldControl
              decimalInputs={decimalInputs}
              key={field.id}
              field={{
                ...field,
                hidden: isHidden,
                required: isRequired,
                readOnly: isDisabled,
              }}
              id={`${prefix}-${field.id}`}
              value={value.fields[field.key]}
              disabled={isDisabled}
              lookupProvider={props.lookupProvider}
              onLookupOptionsLoaded={handleLookupOptionsLoaded}
              error={
                errors.find((e) => e.path === `fields.${field.key}`)?.message
              }
              onChange={(v) =>
                update({
                  ...value,
                  fields: { ...value.fields, [field.key]: v },
                })
              }
            />
          );
        })}
      </div>
    );
  }
  function section(
    s: HeaderSectionDefinition | FormSectionDefinition,
    columns: number,
    isHeader = false,
  ) {
    const defaultHeaderWidth =
      columns === 4 ? "quarter" : columns === 3 ? "third" : columns === 2 ? "half" : "full";
    const presentation = isHeader ? (s as HeaderSectionDefinition).presentation : undefined;
    const infoCard = presentation?.kind === 'infoCard';
    const infoIcon = ({ person: '♙', delivery: '▣', purchase: '▤', document: '▦' } as const)[presentation?.icon ?? 'document'];
    return (
      <section
        className={`fr-section ${infoCard ? 'fr-info-card' : ''}`}
        data-width={isHeader ? (s as HeaderSectionDefinition).width ?? defaultHeaderWidth : undefined}
        key={s.id}
        aria-label={s.title}
      >
        <div className="fr-section-heading">
          <span className="fr-section-mark" aria-hidden="true">
            ▤
          </span>
          <h3>{infoCard && <span className="fr-tab-icon" aria-hidden="true">{infoIcon}</span>}{s.title}</h3>
        </div>
        {s.fields.length ? (
          infoCard && readonly ? <div className="fr-fields">{ordered(s.fields).map(field => <div key={field.id} className="fr-read-value"><strong>{field.label}</strong><span>{field.type === 'currency' && typeof value.fields[field.key] === 'string' ? formatDocumentMoney(value.fields[field.key] as string, props.company?.currencyCode ?? 'USD') : String(value.fields[field.key] ?? '—')}</span></div>)}</div>
            : fields(s.fields, "columns" in s ? (s.columns ?? columns) : columns)
        ) : (
          <p className="fr-empty">No fields configured.</p>
        )}
      </section>
    );
  }
  return (
    <form
      ref={formRef}
      className={`fr-root ${readonly ? "fr-readonly" : ""}`}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (readonly) return;
        if (codePending) return;
        const nextErrors = validateValue(
          schema,
          value,
          lookupOptionsRef.current,
        );
        nextErrors.push(...effective.errors.map(issue => ({ path: issue.path, label: 'Calculation', message: issue.message })));
        setErrors(nextErrors);
        setChecked(true);
        if (nextErrors.length) {
          setMessage("");
          if (nextErrors[0].tabId) setActive(nextErrors[0].tabId);
          setTimeout(() => summary.current?.focus(), 0);
          return;
        }
        if (mode === "preview") {
          setMessage("Preview validation passed. Nothing was saved.");
          props.onPreview?.(value);
        } else {
          setMessage("Validation passed. Local form data is ready.");
          props.onSubmit?.(value);
        }
      }}
    >
      {schema.layout?.documentHeader?.enabled && <DocumentHeader schema={schema} company={props.company} document={props.document} priority={String(value.fields[schema.layout.documentHeader.priorityFieldKey ?? ''] ?? '')} />}
      {!schema.layout?.documentHeader?.enabled && <header className="fr-title">
        <div className="fr-title-icon" aria-hidden="true">
          ▤
        </div>
        <div>
          <h1>{schema.form.title}</h1>
          {schema.form.description && <p>{schema.form.description}</p>}
        </div>
        <span className="fr-badge">
          {mode === "preview"
            ? "Preview"
            : readonly
              ? "Read only"
              : "Local form"}
        </span>
      </header>}
      {mode === "preview" && (
        <p className="fr-notice">
          Preview only. Entries, notes and selected files are not saved.
        </p>
      )}
      {codePending && <p role="status">Calculating on the server…</p>}
      {!codePending && effective.errors.length > 0 && (
        <div role="alert" className="fr-error-summary">
          <strong>Calculations must be corrected before submitting.</strong>
          <ul>{effective.errors.map((issue, i) => <li key={i}>{issue.path}: {issue.message}</li>)}</ul>
        </div>
      )}
      {!!errors.length && (
        <div
          ref={summary}
          role="alert"
          tabIndex={-1}
          className="fr-error-summary"
        >
          <strong>
            Review {errors.length} field{errors.length === 1 ? "" : "s"}
          </strong>
          <ul>
            {errors.map((e) => (
              <li key={e.path}>
                <button
                  type="button"
                  onClick={() => {
                    if (e.tabId) setActive(e.tabId);
                    setTimeout(() => {
                      const target = [
                        ...(formRef.current?.querySelectorAll<HTMLElement>(
                          "[data-error-path]",
                        ) ?? []),
                      ].find((el) => el.dataset.errorPath === e.path);
                      target
                        ?.querySelector<HTMLElement>("input,select,textarea")
                        ?.focus();
                    }, 0);
                  }}
                >
                  {e.label}: {e.message}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {schema.header.sections.some(s => s.presentation?.kind === 'infoCard') && <div className="fr-info-cards" aria-label="Information cards">
        {ordered(schema.header.sections).filter(s => s.presentation?.kind === 'infoCard').map(s => section(s, 3, true))}
      </div>}
      {(schema.header.sections.length === 0 || schema.header.sections.some(s => s.presentation?.kind !== 'infoCard')) && <div className="fr-header" aria-label="Main information">
        {schema.header.sections.length ? ordered(schema.header.sections).filter(s => s.presentation?.kind !== 'infoCard').map(s => section(s, schema.header.columns ?? 2, true)) : <p className="fr-empty">No header fields configured.</p>}
      </div>}
      {schema.layout?.detailsHeading && <h2 className="fr-tab-heading">{schema.layout.detailsHeading}</h2>}
      {!!tabs.length && (
        <div className="fr-tabs" role="tablist" aria-label="Form sections">
          {tabs.map((t, i) => (
            <button
              key={t.id}
              id={`${prefix}-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={active === t.id}
              tabIndex={active === t.id ? 0 : -1}
              aria-controls={`${prefix}-panel-${t.id}`}
              onClick={() => setActive(t.id)}
              onKeyDown={(e) => {
                let next = i;
                if (e.key === "ArrowRight") next = (i + 1) % tabs.length;
                else if (e.key === "ArrowLeft")
                  next = (i + tabs.length - 1) % tabs.length;
                else if (e.key === "Home") next = 0;
                else if (e.key === "End") next = tabs.length - 1;
                else return;
                e.preventDefault();
                setActive(tabs[next].id);
                document
                  .getElementById(`${prefix}-tab-${tabs[next].id}`)
                  ?.focus();
              }}
            >
              {t.icon && <span className="fr-tab-icon" aria-hidden="true">{({ items: '▤', accounting: '▥', vendor: '♙', shipping: '▣', justification: '≡', approvals: '✓', notes: '✎', attachments: '⌁' } as const)[t.icon]}</span>}{t.title}
              {errors.some((e) => e.tabId === t.id) && (
                <span className="fr-required" aria-hidden="true">
                  {" "}
                  •
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {tabs.map((t) => (
        <div
          key={t.id}
          className="fr-panel"
          role="tabpanel"
          id={`${prefix}-panel-${t.id}`}
          aria-labelledby={`${prefix}-tab-${t.id}`}
          hidden={active !== t.id}
          tabIndex={0}
        >
          {t.type === "form" &&
            (t.sections.length ? (
              ordered(t.sections).map((s) => section(s, t.columns ?? 2))
            ) : (
              <p className="fr-empty">No sections configured.</p>
            ))}
          {t.type === "details" && (
            <DetailsTab
              decimalInputs={decimalInputs}
              tab={t}
              currencyCode={String(value.fields[t.configuration.totals?.currencyFieldKey ?? ''] || props.company?.currencyCode || 'USD')}
              value={value}
              mode={mode}
              onChange={update}
              errors={errors}
              prefix={`${prefix}-${t.id}`}
              lookupProvider={props.lookupProvider}
              onLookupOptionsLoaded={handleLookupOptionsLoaded}
            />
          )}
          {t.icon === 'approvals' && props.document?.approvalSteps && <ol className="fr-approvals">{props.document.approvalSteps.map((step, index) => <li key={`${step.name}-${index}`}>{step.name}: {step.decision ?? 'Pending'}{step.actor ? ` · ${step.actor}` : ''}{step.actedAt ? ` · ${new Date(step.actedAt).toLocaleString()}` : ''}</li>)}</ol>}
          {t.type === "notes" && (
            <NotesTab
              tab={t}
              value={value}
              mode={mode}
              onChange={update}
              errors={errors}
              prefix={`${prefix}-${t.id}`}
              author={props.noteAuthor ?? "Local user"}
            />
          )}
          {t.type === "documents" && (
            <DocumentsTab
              tab={t}
              onOpenFile={props.onOpenFile}
              value={value}
              mode={mode}
              onChange={update}
              errors={errors}
              prefix={`${prefix}-${t.id}`}
            />
          )}
        </div>
      ))}
      {!tabs.length && <p className="fr-empty">No tabs configured.</p>}
      <footer className="fr-actions">
        <p role="status">
          {message ||
            (readonly
              ? "Viewing local form data."
              : "Changes stay in this session.")}
        </p>
        {!readonly && (
          <Button type="submit" size="sm" disabled={codePending}>
            {mode === "preview" ? "Validate preview" : "Validate form"}
          </Button>
        )}
      </footer>
      {schema.layout?.actionBar && <DocumentActions status={props.document?.status} actions={props.actions} />}
    </form>
  );
}
