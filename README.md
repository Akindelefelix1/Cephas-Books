# Cephas Books

Responsive React and TypeScript client for Cephas Books. The sibling `CephasBooks-BE` repository supplies the NestJS API and PostgreSQL database.

PS C:\Users\akind\Desktop\CephasBOOKS-Project\CephasBooks-BE> 
access the BE from here  for all end to  end wiring.

make sure  that all fixes and implementation are all mobile and tablet and all screen responsive..also be sure that offine compactibility are well check

Audit the last implementationand check for any gap, error or inconsistency and fix them neatly


audit all the today's implementation for any gap, error or inconistency with the existing features and the newly implementated features and fix them neatly to be production ready



## Run the complete local stack with Docker Desktop

1. Start Docker Desktop.e
2. From this repository, run:

   ```powershell
   docker compose up --build
   ```

3. Open [http://localhost](http://localhost). The API is at [http://localhost:3000/api/v1](http://localhost:3000/api/v1), with API docs at [http://localhost:3000/docs](http://localhost:3000/docs).

Compose builds the backend from `../CephasBooks-BE`, runs its Prisma migrations, and keeps database data in the `cephas_postgres` Docker volume. To stop the stack, press Ctrl+C and run `docker compose down`. To remove the local database too, run `docker compose down -v`.

The default database password and JWT secrets are for local development only. You can override them in a root `.env` file using `POSTGRES_PASSWORD`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET`. The `main` branch defaults to the Contabo API (`https://books-api.cephassuite.com/api`); `staging` defaults to the Render API (`https://cephasbooks-be.onrender.com/api`). Keep each frontend deployment's `VITE_API_BASE_URL` environment variable aligned with its branch if it is explicitly set, since build-time environment values override the branch default. Local development can set it to `http://localhost:3000/api`.

New accounts need email verification, and registration rejects known disposable email domains; use a permanent email address. For local registration, add `ZOHO_MAIL_API_URL`, `ZOHO_MAIL_API_TOKEN`, and `EMAIL_FROM` to the root `.env`; otherwise use an account already registered in the local database.

## Offline access and sync

After a successful online sign-in, accept the local-use prompt to save an offline password verifier and your profile in this browser. Your saved sign-in survives closing and reopening the browser. Sign in with the same email and password while disconnected. Pages and records are available offline after they have loaded successfully on this device; open the areas you need while online first. The app is installable, and supported browsers offer an **Add app shortcut** button.

Changes submitted while offline are kept in this browser's pending queue. When connectivity returns, Cephas Books asks before sending queued changes to the cloud; it never syncs them automatically. Review the pending count before clearing browser data or switching devices. Offline-created records may not appear in other cached screens until a successful sync and refresh. Email, SMS, payment providers, and external commerce integrations require connectivity. Local browser storage is specific to the browser profile and is not a substitute for a managed local database or a separate backup.

## Reporting

The Reports area provides executive, profit and loss, bank transaction, receivables and credit exposure, payables, inventory valuation, and project performance reports. Reports can be scoped by accounting period or custom dates, searched and status-filtered where applicable, downloaded as CSV, and printed or saved to PDF through the browser print dialog. Custom report definitions retain their selected report type and date range. Unfiltered report data is included in the offline snapshot; load a custom date range while online before relying on it offline.

Profit and loss income and expenses exclude tax, which is shown separately. Credit notes and POS returns reduce both revenue and tax using the original transaction's tax allocation.

Custom roles can be granted separate report-view, report-export, and report-management permissions. Export access does not grant saved-report or workbook administration; deleting saved reports and workbook connections is restricted to owners and administrators.

Invoice line totals are quantity multiplied by unit price before tax. Tax is calculated and shown separately, then included in the invoice total with shipping. Invoice payment terms are saved with each invoice, including immediate-payment options, standard net terms, early-payment discounts, and custom arrangements. The due date is previewed from the invoice date and selected term, then validated by the API; queued offline invoices retain the selected term and due date for sync.

Tax rates are configured for the company's country and optional state or region. Nigeria includes Standard VAT (7.5%), Zero-Rated (0%), and Tax Exempt (0%) treatments; rates for other countries must be verified and configured by the organization. Rate changes and archive/restore actions are effective-dated and retained as revisions. Offline invoice creation uses cached tax configuration and rate history, so sync or refresh the saved offline workspace after changing tax settings and before disconnecting; settings cannot be changed offline. Existing rates begin their effective history at the migration date because earlier versions cannot be reliably reconstructed; saved invoice and POS tax snapshots are preserved.

Finance Manager, Sales Manager, and Inventory Manager roles provide focused access to their respective modules. Administrators can create custom roles and select permissions. Self-approval is blocked by default; only owners and administrators can change transaction-specific exceptions. Approval-policy settings are cached for authorized users but can only be changed online.

## Accounting automation

Invoice due dates and tax are calculated from the saved payment terms and effective tax rates. Customer outstanding balances are derived from invoices, payments, credits, and POS credit; goods receipts and warehouse transfers update stock through transactional movements. Due and overdue invoice and bill reminders are checked hourly.

Fixed-asset depreciation schedules are calculated from each asset's settings. Automatic journal posting is optional per asset and can be enabled when creating an asset or configuring its schedule; enabled assets are checked daily and all due periods are posted. Reversed periods are intentionally left for manual review. This server-side posting requires the backend to be running and is not performed while offline.

## Run the frontend without Docker

```bash
npm install
npm run dev
```

By default, `.env.example` points to the hosted API. To use a local backend, create `.env` with:

```env
VITE_API_BASE_URL=http://localhost:3000/api
```

Start PostgreSQL and the API using the instructions in `../CephasBooks-BE/README.md`.

## Render client-side routes

For a Render static site, add this rewrite so direct links and refreshes load the SPA:

| Source | Destination | Action |
| --- | --- | --- |
| `/*` | `/index.html` | Rewrite |

## Project structure

- `src/app` — application composition and configuration
- `src/components` — reusable UI components
- `src/pages` — route-level screens
- `src/services` — API clients and offline POS outbox
- `src/styles` — global styles and design tokens
