# Field Workforce & Operations Management Platform

**Current implementation snapshot: December 6, 2026**

This note summarizes the platform as it exists in the repository today. The platform is a multi-tenant operations application with a working Form Builder module. The Form Builder can configure operational workflows, but it does not replace purpose-built modules such as Jobs, Assets, or Expenses.

## What is built today

### Shared platform foundation

- Next.js 15 App Router web application using React, TypeScript, Tailwind CSS, and shared UI components.
- Supabase Auth sign-in and session handling.
- Organizations/workspaces, membership, tenant switching, role-aware administration, onboarding, invitations, and organization lifecycle controls.
- Roles include `super_admin`, `business_admin`, `manager`, and `employee`.
- Tenant-owned records are scoped by organization. Services check the authenticated user’s membership and role, while PostgreSQL Row Level Security provides a database enforcement layer.
- Audit logging infrastructure and migration-managed PostgreSQL schema.
- A provider-neutral `StorageService` interface and a Supabase Storage adapter for private platform files.

### Available application areas

- Dashboard
- Form Library and Form Builder
- Data Sources
- Submissions and record details
- Approval task queue and review actions
- Administration and organization management

### Form Builder and runtime

An administrator can create a blank form, edit its draft, preview it, publish a version, and manage later versions. The builder supports:

- Header sections and fields with controlled layouts.
- Configurable tabs: Form/Fields, Details/Grid, Notes, and Documents. Multiple tabs of the same type are allowed.
- Text, long text, number, currency, date, dropdown, checkbox, lookup, file, and calculated field types.
- Validation settings, stable IDs and keys, and schema validation before save or publish.
- Reusable, organization-scoped data sources and lookup configuration.
- Declarative rules for conditional form behavior.
- Formula and calculation configuration.
- Workflow design, sequential approval execution, assigned approval tasks, and decision history.
- Configurable list-view columns, form version history, form definition import/export, and submission CSV export.
- Public form links and anonymous submissions where the published form’s access settings allow them.

Published versions are immutable snapshots. A change is made in a draft and published as a new version; submissions retain the exact version they used.

### Submissions and approvals

The platform can validate and store submissions against a published form version, including Details/Grid rows. Authorized users can search and review submissions, inspect record details, and export permitted submissions. Where a workflow applies, sequential approval stages support approve, reject, and return decisions with retained history. Public submissions also have server-side validation and idempotency support.

## Calculations and calculated columns

A calculated field is a read-only value derived from other numeric form values or from a Details/Grid column. It is useful for totals, line amounts, scores, and other repeatable numeric results.

The calculation builder supports these predefined operations:

- Add, subtract, multiply, and divide selected values.
- Sum, minimum, maximum, or count values.
- Use a safe custom arithmetic formula with field keys, parentheses, and `+`, `-`, `*`, `/` operators.
- Use a Details/Grid source such as `expenses.amount` for form-level aggregates over a repeating table column.

For example, a form can calculate `quantity * unit_price` into a read-only `line_total` field, or sum the `amount` values entered in an `expenses` grid into a form-level `total_expenses` field. The evaluator handles calculation dependencies, detects cycles, applies configured rounding precision, and avoids returning invalid numeric results for division by zero. The server recomputes calculated form values during submission validation instead of trusting values supplied by the browser.

Details/Grid columns can be declared as calculated and are protected from direct editing. The current calculation evaluator provides form-level calculations and aggregates sourced from grid columns; do not rely on arbitrary per-row grid formulas for business-critical totals without confirming that behavior in the target runtime. There is no arbitrary JavaScript, spreadsheet function library, or `avg` operation in the current calculation contract.

## How the system is structured

```mermaid
flowchart TD
  User[Platform user] --> Web[Next.js app and shared platform shell]
  Web --> Routes[Authenticated API route handlers]
  Routes --> Services[Application services<br/>Forms, submissions, approvals, data sources, organizations]
  Services --> Domain[Shared domain packages]
  Domain --> Engine[form-engine<br/>Schema, validation, rules, calculations, workflow]
  Web --> Builder[form-builder<br/>Configuration UI]
  Web --> Renderer[form-renderer<br/>Preview and runtime presentation]
  Services --> Repos[Repository interfaces and Supabase adapters]
  Repos --> DB[(PostgreSQL<br/>RLS, constraints, RPCs, migrations)]
  Web --> Auth[Supabase Auth session]
  Services --> Storage[StorageService]
  Storage --> Files[(Private Supabase Storage)]
```

- **`apps/web`** contains platform pages, API routes, authentication/session wiring, application services, and repository adapters.
- **`packages/form-engine`** contains provider-independent TypeScript domain logic: schema contracts, validation, field-key utilities, rules, calculations, and workflow logic. It does not depend on the Supabase SDK.
- **`packages/form-builder`** edits the shared form schema. Persistence is supplied by the host application through authorized service callbacks.
- **`packages/form-renderer`** renders the same schema for preview and runtime, avoiding separate form-specific pages.
- **`packages/types`, `packages/config`, and `packages/ui`** hold shared types, configuration, and presentation primitives.
- **Supabase/PostgreSQL** stores organizations, forms, immutable versions, data sources, submissions, detail rows, approval runtime records, and audit events. Database changes are represented by SQL migrations.

Request path for a protected change:

1. The server obtains identity from the authenticated session; it does not trust a client-supplied user ID.
2. The API route calls an application service.
3. The service validates the request and checks membership, role, and organization access.
4. A repository adapter performs the database operation under the appropriate RLS/RPC boundary.
5. The response returns to the shared platform UI.

## What the platform can be used to configure

The generic Form Builder can be used to configure processes such as purchase requests, inspections, incident reports, visitor registration, expense requests, and service reports. Typical building blocks are:

- Header fields for the main record information.
- Form tabs for additional sections.
- Details grids for repeating rows, such as expense lines or inspection items.
- Lookup fields backed by reusable tenant data.
- Conditional rules and calculated values.
- Notes and document tabs in the configured form structure.
- Sequential review and approval stages.
- List views, publishing, submissions, and record review.

These are configuration examples, not evidence that each corresponding business module already exists. The core engine must stay generic; business-specific tables and lifecycles belong to their owning modules.

## Not yet a complete workforce suite

The current application has the platform foundation and Form Builder-centered workflows described above. The following areas are roadmap targets rather than completed product modules in this codebase:

- Customer and site management
- Jobs/work orders and dispatch/scheduling
- Workforce calendar, timesheets, and job-linked expenses
- Assets and maintenance management
- HSE case management and corrective actions
- Contracts, customer portal, and operational reporting

Forms can capture information for these processes, but they do not create those domain modules or replace their authoritative records and lifecycle rules.

## Scope notes

- Form uploads and document presentation have schema and UI support, and the platform has a storage abstraction. End-to-end production file handling still needs to be verified for each runtime flow.
- Workflow definitions can include notification steps, but a configured step should not be assumed to mean an external email or push-notification provider is fully wired.
- Templates, AI form generation, offline sync, payments, arbitrary customer JavaScript, and a full PDF designer are outside the approved MVP scope.
- Some phase verification and handoff documents describe earlier implementation snapshots. Use this note for the current capability summary and the Form Builder specifications under `docs/form-builder/` for the approved product contract.
