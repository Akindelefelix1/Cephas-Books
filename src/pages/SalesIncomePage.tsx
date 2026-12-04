import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, Download, Eye, Filter, History, LoaderCircle, MapPin, Plus, Send, Trash2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { RowActionsMenu } from '@/components/ui/RowActionsMenu';
import { ConfirmModal, type Confirmation } from '@/components/ui/ConfirmModal';
import { StatsGrid } from '@/components/ui/StatsGrid';
import { LoadingState } from '@/components/ui/LoadingState';
import {
  salesApi,
  type CreditNote,
  type Customer,
  type Invoice,
  type Payment,
  type Quotation,
  type SalesSummary,
} from '@/services/sales';
import { confirmAction, downloadText } from '@/utils/actions';
import { getDefaultCurrency } from '@/utils/currency';
import { getOfflineQueue, isWorkingOffline } from '@/services/offline';
import { PaymentTermsField } from '@/components/ui/PaymentTermsField';
import { InvoicePaymentTermsField } from '@/components/ui/InvoicePaymentTermsField';
import {
  invoicePaymentTermForDays,
  invoicePaymentTermsLabel,
} from '@/utils/invoice-payment-terms';
import { operationsApi, type Product, type TaxRate } from '@/services/operations';
import { formatBusinessDate, formatBusinessDateTime } from '@/utils/financial-configuration';
import { addDaysToDateInput, receivableAgeingLabel, receivableAgeingPeriod, RECEIVABLE_AGEING_PERIODS, todayDateInput } from '@/utils/payment-terms';
type View = 'customers' | 'quotations' | 'invoices' | 'payments' | 'credit-notes' | 'receivables';
type Row = Customer | Quotation | Invoice | Payment | CreditNote;
const cash = (v: string, c = getDefaultCurrency()) =>
  new Intl.NumberFormat('en-NG', { style: 'currency', currency: c }).format(Number(v));
const day = (v: string) => formatBusinessDate(v);
const randomInvoiceNumber = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `INV-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
};
const todayIso = () => {
  const date = new Date();
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
};
const invoiceStatusLabel = (invoice: Invoice) => {
  if (invoice.status === 'VOID' || invoice.status === 'DRAFT') return invoice.status;
  const balance = Number(invoice.total) - Number(invoice.paidAmount) - Number(invoice.creditedAmount);
  if (balance <= 0) return 'PAID';
  return invoice.dueDate.slice(0, 10) < todayIso() ? 'OVERDUE' : invoice.status;
};
const queuedQuotationSendIds = () =>
  new Set(
    getOfflineQueue()
      .filter((item) => item.method === 'POST')
      .map((item) => /^\/sales\/quotations\/([^/]+)\/send$/.exec(item.path)?.[1])
      .filter((id): id is string => Boolean(id)),
  );
type QueuedCustomerPayment = {
  id: string;
  invoiceId: string;
  paymentDate: string;
  reference: string;
  amount: number;
  method: string;
};
function applyQueuedCustomerChanges(customers: Customer[]): Customer[] {
  const queuedChanges = new Map<string, Partial<Customer>>();
  for (const entry of getOfflineQueue()) {
    const id = /^\/customers\/([^/?]+)$/.exec(entry.path)?.[1];
    if (!id || id.startsWith('offline:')) continue;
    if (entry.method === 'DELETE') {
      queuedChanges.set(id, { ...queuedChanges.get(id), isActive: false });
      continue;
    }
    if (entry.method !== 'PATCH' || !entry.body) continue;
    try {
      const body = JSON.parse(entry.body) as Record<string, unknown>;
      const changes: Partial<Customer> = { ...queuedChanges.get(id) };
      for (const field of ['name', 'displayName', 'companyName', 'email', 'phone', 'taxId', 'billingAddress', 'notes'] as const)
        if (typeof body[field] === 'string') changes[field] = body[field] as string;
      const days = Number(body.paymentTermsDays);
      if (Number.isInteger(days) && days >= 0 && days <= 3650) changes.paymentTermsDays = days;
      if (typeof body.isActive === 'boolean') changes.isActive = body.isActive;
      queuedChanges.set(id, changes);
    } catch { /* keep the cached customer values if a queue entry is malformed */ }
  }
  return customers.map((customer) => queuedChanges.has(customer.id)
    ? { ...customer, ...queuedChanges.get(customer.id) }
    : customer);
}
const queuedOfflineCustomers = (): Customer[] =>
  getOfflineQueue().flatMap((entry) => {
    if (entry.path !== '/customers' || entry.method !== 'POST' || !entry.body) return [];
    try {
      const data = JSON.parse(entry.body) as Record<string, unknown>;
      const displayName = typeof data.displayName === 'string' ? data.displayName.trim() : '';
      if (!displayName) return [];
      const optionalString = (key: string) => typeof data[key] === 'string' ? String(data[key]) : undefined;
      return [{
        id: `offline:${entry.id}`,
        name: optionalString('name'),
        displayName,
        companyName: optionalString('companyName'),
        email: optionalString('email'),
        phone: optionalString('phone'),
        taxId: optionalString('taxId'),
        billingAddress: optionalString('billingAddress'),
        notes: optionalString('notes'),
        paymentTermsDays: Number.isInteger(Number(data.paymentTermsDays)) ? Number(data.paymentTermsDays) : 30,
        creditLimit: String(data.creditLimit ?? '0'),
        isActive: true,
      }];
    } catch { return []; }
  });
const queuedCustomerPayments = (): QueuedCustomerPayment[] =>
  getOfflineQueue().flatMap((entry) => {
    if (entry.path !== '/sales/payments' || entry.method !== 'POST' || !entry.body) return [];
    try {
      const data = JSON.parse(entry.body) as Record<string, unknown>;
      if (
        typeof data.invoiceId !== 'string' ||
        typeof data.paymentDate !== 'string' ||
        typeof data.reference !== 'string' ||
        typeof data.amount !== 'number' ||
        !Number.isFinite(data.amount) ||
        data.amount <= 0 ||
        typeof data.method !== 'string'
      ) return [];
      return [{
        id: `offline:${entry.id}`,
        invoiceId: data.invoiceId,
        paymentDate: data.paymentDate,
        reference: data.reference,
        amount: data.amount,
        method: data.method,
      }];
    } catch { return []; }
  });
const queuedPaymentAmount = (invoiceId: string) =>
  queuedCustomerPayments()
    .filter((payment) => payment.invoiceId === invoiceId)
    .reduce((sum, payment) => sum + payment.amount, 0);
const invoiceOutstanding = (invoice: Invoice, includeQueued = false) =>
  Math.max(0, Number(invoice.total) - Number(invoice.paidAmount) - Number(invoice.creditedAmount) -
    (includeQueued ? queuedPaymentAmount(invoice.id) : 0));
export function SalesIncomePage({
  view,
  role,
  onNavigate,
  canApproveCredit = false,
  canCreateCreditLimit = false,
  canAdjustCreditLimit = false,
}: {
  view: View;
  role: string;
  onNavigate: (id: string) => void;
  canApproveCredit?: boolean;
  canCreateCreditLimit?: boolean;
  canAdjustCreditLimit?: boolean;
}) {
  const canEdit = ['OWNER', 'ADMIN', 'ACCOUNTANT', 'SALES_MANAGER'].includes(role);
  const [summary, setSummary] = useState<SalesSummary | null>(null),
    [customers, setCustomers] = useState<Customer[]>([]),
    [projects, setProjects] = useState<Array<{ id: string; code: string; name: string }>>([]),
    [invoices, setInvoices] = useState<Invoice[]>([]),
    [rows, setRows] = useState<Row[]>([]),
    [search, setSearch] = useState(''),
    [status, setStatus] = useState(''),
    [duePeriod, setDuePeriod] = useState(''),
    [ageingCustomerId, setAgeingCustomerId] = useState(''),
    [filterOpen, setFilterOpen] = useState(false),
    [queuedQuotationSends, setQueuedQuotationSends] = useState<Set<string>>(() => queuedQuotationSendIds()),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [activity, setActivity] = useState(''),
    [error, setError] = useState(''),
    [modal, setModal] = useState(false),
    [selected, setSelected] = useState<Customer | null>(null),
    [customerPresetId, setCustomerPresetId] = useState(''),
    [historyCustomer, setHistoryCustomer] = useState<Customer | null>(null),
    [historyEntries, setHistoryEntries] = useState<Invoice[]>([]),
    [historyLoading, setHistoryLoading] = useState(false),
    [historyError, setHistoryError] = useState(''),
    [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null),
    [voidingInvoice, setVoidingInvoice] = useState<Invoice | null>(null),
    [voidReason, setVoidReason] = useState(''),
    [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const adjustCustomerCredit = (customer: Customer) => { setHistoryCustomer(null); setSelected(customer); setModal(true); };
  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [s, c, i, projectOptions] = await Promise.all([
        salesApi.summary(),
        salesApi.customers(),
        salesApi.invoices(),
        view === 'invoices' ? salesApi.projects().catch(() => []) : Promise.resolve([]),
      ]);
      setSummary(s);
      const customersWithQueuedChanges = applyQueuedCustomerChanges(c.data);
      const knownCustomerIds = new Set(customersWithQueuedChanges.map((customer) => customer.id));
      const customerRecords = [
        ...customersWithQueuedChanges,
        ...queuedOfflineCustomers().filter((customer) => !knownCustomerIds.has(customer.id)),
      ];
      setCustomers(customerRecords.filter((customer) => customer.isActive));
      setInvoices(i);
      setProjects(projectOptions);
      if (view === 'customers')
        setRows(
          customerRecords.filter(
            (x) => !search || x.displayName.toLowerCase().includes(search.toLowerCase()),
          ),
        );
      else if (view === 'invoices')
        setRows(
          i.filter(
            (x) =>
              (!search ||
                x.number.toLowerCase().includes(search.toLowerCase()) ||
                x.customer.displayName.toLowerCase().includes(search.toLowerCase())) &&
              (!status || invoiceStatusLabel(x) === status),
          ),
        );
      else if (view === 'quotations') setRows(await salesApi.quotations({ search, status }));
      else if (view === 'payments') {
        const posted = await salesApi.payments({ search });
        const term = search.trim().toLowerCase();
        const pending = queuedCustomerPayments().flatMap((queued) => {
          const invoice = i.find((item) => item.id === queued.invoiceId);
          if (!invoice) return [];
          const payment: Payment = {
            id: queued.id,
            reference: queued.reference,
            amount: String(queued.amount),
            currency: invoice.currency,
            paymentDate: queued.paymentDate,
            method: queued.method,
            customer: invoice.customer,
            invoice,
          };
          return !term || `${payment.reference} ${payment.customer.displayName} ${payment.invoice.number}`.toLowerCase().includes(term)
            ? [payment]
            : [];
        });
        setRows([...pending, ...posted].sort((a, b) =>
          new Date((b as Payment).paymentDate).getTime() - new Date((a as Payment).paymentDate).getTime(),
        ));
      }
      else if (view === 'credit-notes') setRows(await salesApi.credits({ search }));
      else setRows(await salesApi.receivables({}));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load sales data');
    } finally {
      setLoading(false);
    }
  }, [view, search, status]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 250);
    return () => clearTimeout(t);
  }, [load]);
  useEffect(() => {
    let refreshTimer: number | undefined;
    const refreshQueuedSends = () => {
      const next = queuedQuotationSendIds();
      if (view === 'customers') {
        window.clearTimeout(refreshTimer);
        refreshTimer = window.setTimeout(() => void load(), 250);
      }
      if (['invoices', 'payments', 'receivables'].includes(view)) {
        window.clearTimeout(refreshTimer);
        refreshTimer = window.setTimeout(() => void load(), 250);
      }
      setQueuedQuotationSends((current) => {
        if (current.size === next.size && [...current].every((id) => next.has(id))) return current;
        if (!['invoices', 'payments', 'receivables'].includes(view)) void load();
        return next;
      });
    };
    window.addEventListener('cephas:sync-state', refreshQueuedSends);
    return () => {
      window.clearTimeout(refreshTimer);
      window.removeEventListener('cephas:sync-state', refreshQueuedSends);
    };
  }, [load, view]);
  useEffect(() => {
    const openQuickCreate = (event?: Event) => {
      const requested =
        event instanceof CustomEvent
          ? String(event.detail)
          : sessionStorage.getItem('cephas:quick-create');
      if (requested !== view || !['invoices', 'payments'].includes(view)) return;
      sessionStorage.removeItem('cephas:quick-create');
      if (canEdit) setModal(true);
    };
    openQuickCreate();
    window.addEventListener('cephas:quick-create', openQuickCreate);
    return () => window.removeEventListener('cephas:quick-create', openQuickCreate);
  }, [canEdit, view]);
  useEffect(() => {
    const raw = sessionStorage.getItem('cephas:customer-document');
    if (!raw) return;
    try {
      const request = JSON.parse(raw) as { customerId?: string; view?: View };
      if (request.view === view && request.customerId && ['quotations', 'invoices'].includes(view)) {
        setCustomerPresetId(request.customerId);
        setModal(true);
        sessionStorage.removeItem('cephas:customer-document');
      }
    } catch {
      sessionStorage.removeItem('cephas:customer-document');
    }
  }, [view]);
  useEffect(() => {
    if (!historyCustomer) return;
    const refresh = () => {
      setHistoryError('');
      void salesApi
        .customerPurchaseHistory(historyCustomer.id)
        .then((entries) => setHistoryEntries(entries))
        .catch((caught) => {
          const message = caught instanceof Error ? caught.message : 'Unable to load customer dashboard';
          setHistoryError(message);
        })
        .finally(() => setHistoryLoading(false));
    };
    refresh();
    window.addEventListener('cephas:sync-state', refresh);
    return () => window.removeEventListener('cephas:sync-state', refresh);
  }, [historyCustomer]);
  const run = async (fn: () => Promise<unknown>, message: string) => {
    const showInvoiceSendProgress = view === 'invoices' && message.toLowerCase().includes('emailed');
    const startedAt = Date.now();
    setBusy(true);
    setActivity(message.includes('emailed') ? 'Sending invoice and statement…'
      : message.toLowerCase().includes('void') ? 'Voiding record…'
      : message.toLowerCase().includes('saved') ? 'Saving changes…'
      : `Processing ${title[view].toLowerCase()} action…`);
    setError('');
    try {
      // Let the pending state paint before starting the request, including quick failures.
      if (showInvoiceSendProgress)
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      const result = await fn();
      setModal(false);
      setSelected(null);
      setCustomerPresetId('');
      await load();
      if (result && typeof result === 'object' && 'emailSent' in result && result.emailSent === false) {
        const failure = 'emailError' in result ? String(result.emailError) : 'Email delivery failed.';
        setError(view === 'invoices'
          ? `Invoice recorded as sent, but the email could not be delivered: ${failure}`
          : `Quotation saved as a draft, but it could not be emailed: ${failure}`);
        confirmAction(view === 'invoices' ? 'Invoice recorded as sent' : 'Quotation saved as draft');
      } else if (result && typeof result === 'object' && 'queuedOffline' in result) {
        confirmAction(view === 'invoices' && message.includes('emailed')
          ? 'Invoice and statement queued offline. They will be emailed when this device syncs.'
          : view === 'quotations' && message.includes('emailed')
          ? 'Quotation queued offline. It will be emailed when this device syncs.'
          : `${title[view]} queued offline and will sync when online`);
      } else confirmAction(message);
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Unable to save record';
      setError(message.toLowerCase().includes('you cannot approve a transaction you created')
        ? 'A different authorized approver must approve this transaction because you created it.'
        : message);
      return false;
    } finally {
      if (showInvoiceSendProgress) {
        const remainingVisibleTime = 650 - (Date.now() - startedAt);
        if (remainingVisibleTime > 0)
          await new Promise<void>((resolve) => window.setTimeout(resolve, remainingVisibleTime));
      }
      setBusy(false);
      setActivity('');
    }
  };
  const requestInvoiceSend = async (invoice: Invoice) => {
    await run(() => salesApi.sendInvoice(invoice.id), 'Invoice and statement emailed to customer');
  };
  const requestInvoiceVoid = (invoice: Invoice) => {
    setVoidReason('');
    setVoidingInvoice(invoice);
  };
  const title: Record<View, string> = {
    customers: 'Customers',
    quotations: 'Quotations',
    invoices: 'Invoices',
    payments: 'Payments received',
    'credit-notes': 'Credit notes',
    receivables: 'Receivables',
  };
  const receivableRows = view === 'receivables' ? rows as Invoice[] : [];
  const reportRows = receivableRows.filter((invoice) =>
    invoiceOutstanding(invoice) > 0 &&
    (!search.trim() || `${invoice.number} ${invoice.customer.displayName}`.toLowerCase().includes(search.trim().toLowerCase())),
  );
  const ageingCustomers = [...new Map(
    receivableRows
      .filter((invoice) => invoiceOutstanding(invoice) > 0)
      .map((invoice) => [invoice.customerId, invoice.customer]),
  ).values()]
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
  const overdueCountsByCustomer = new Map<string, number>();
  for (const invoice of receivableRows) {
    if (invoiceOutstanding(invoice) > 0 && receivableAgeingPeriod(invoice.dueDate) !== 'CURRENT') {
      overdueCountsByCustomer.set(invoice.customerId, (overdueCountsByCustomer.get(invoice.customerId) ?? 0) + 1);
    }
  }
  const duePeriodCounts = RECEIVABLE_AGEING_PERIODS.map(({ value: period }) => ({
    period,
    count: reportRows.filter((invoice) =>
      (!ageingCustomerId || invoice.customerId === ageingCustomerId) &&
      receivableAgeingPeriod(invoice.dueDate) === period,
    ).length,
  }));
  const visibleRows = view === 'receivables'
    ? reportRows.filter((invoice) =>
        (!duePeriod || receivableAgeingPeriod(invoice.dueDate) === duePeriod) &&
        (!ageingCustomerId || invoice.customerId === ageingCustomerId),
      )
    : rows;
  const showActionsColumn = view !== 'receivables' &&
    (canEdit || view === 'customers' || (view === 'invoices' && canApproveCredit));
  const action =
    view === 'customers'
      ? 'Add customer'
      : view === 'quotations'
        ? 'Create quotation'
        : view === 'invoices'
          ? 'Create invoice'
          : view === 'payments' || view === 'receivables'
            ? 'Record payment'
            : view === 'credit-notes'
              ? 'Create credit note'
              : '';
  const exportCsv = () => {
    const body = [
      columns(view).join(','),
      ...visibleRows.map((r) =>
        values(view, r, view === 'receivables' ? overdueCountsByCustomer.get((r as Invoice).customerId) ?? 0 : 0)
          .map((x) => `"${String(x).replace(/"/g, '""')}"`)
          .join(','),
      ),
    ].join('\n');
    downloadText(`${view}.csv`, body);
  };
  return (
    <>
      {activity && (
        <div className="sales-activity" role="status" aria-live="assertive" aria-busy="true">
          <LoaderCircle className="sales-activity__spinner" size={18} aria-hidden="true" />
          <span>{activity}</span>
        </div>
      )}
      <div className="page-header">
        <div>
          <h1>{title[view]}</h1>
          <p>Manage {title[view].toLowerCase()} across your organisation.</p>
        </div>
        <div className="page-header__actions">
          {view === 'quotations' && (
            <button
              className="button button--secondary button--small"
              type="button"
              aria-expanded={filterOpen}
              onClick={() => setFilterOpen((open) => !open)}
            >
              <Filter size={15} /> Filter
            </button>
          )}
          <button className="button button--secondary" onClick={exportCsv} disabled={loading || Boolean(error)}>
            <Download size={17} /> Export CSV
          </button>
          {canEdit && action && (
            <button className="button" onClick={() => setModal(true)}>
              <Plus size={17} />
              {action}
            </button>
          )}
        </div>
      </div>
      {view === 'quotations' && filterOpen && (
        <div className="quotation-filter-panel">
          <label>
            Status
            <select aria-label="Filter quotations by status" value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="">All statuses</option>
              {['DRAFT', 'SENT', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CONVERTED', 'VOID'].map((value) => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      {summary && (
        <StatsGrid
          stats={[
            { label: 'Customers', value: String(summary.customers + queuedOfflineCustomers().length) },
            { label: 'Open quotations', value: String(summary.openQuotations) },
            { label: summary.projectReceived === undefined ? 'Receipts (cached)' : 'General receipts', value: cash(summary.received), tone: 'positive' },
            { label: summary.projectReceived === undefined ? 'Project receipts (refresh online)' : 'Project receipts', value: summary.projectReceived === undefined ? '—' : cash(summary.projectReceived), tone: 'positive' },
            { label: 'Outstanding receivables', value: cash(summary.receivable), tone: 'warning' },
          ]}
        />
      )}
      {view === 'receivables' && <div className="receivables-ageing-stats"><StatsGrid stats={duePeriodCounts.map(({ period, count }) => ({
        label: RECEIVABLE_AGEING_PERIODS.find((item) => item.value === period)?.label ?? period,
        value: String(count),
        ...(period !== 'CURRENT' && count ? { tone: 'warning' as const } : {}),
      }))} /></div>}
      <section className="panel register-panel">
        <div className={view === 'receivables' ? 'banking-filters banking-filters--ageing' : 'banking-filters'}>
          <input
            placeholder={view === 'receivables' ? 'Search customer or invoice number' : `Search ${title[view].toLowerCase()}`}
            aria-label={view === 'receivables' ? 'Search customer or invoice number' : 'Search'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {view === 'invoices' && (
            <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              {['DRAFT', 'SENT', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'VOID'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          )}
          {view === 'receivables' && (
            <>
              <select aria-label="Filter receivables by ageing period" value={duePeriod} onChange={(event) => setDuePeriod(event.target.value)}>
                <option value="">All ageing periods</option>
                {RECEIVABLE_AGEING_PERIODS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              </select>
              <select aria-label="Filter receivables by customer" value={ageingCustomerId} onChange={(event) => setAgeingCustomerId(event.target.value)}>
                <option value="">All customers</option>
                {ageingCustomers.map((customer) => <option key={customer.id} value={customer.id}>{customer.displayName}</option>)}
              </select>
            </>
          )}
        </div>
        {error && (
          <div className="banking-alert">
            {error}
            <button onClick={() => void load()}>Try again</button>
          </div>
        )}
        {loading ? (
          <LoadingState label="Loading sales and income…" />
        ) : view === 'quotations' ? (
          <div className="quotation-card-grid">
            {(rows as Quotation[]).map((quotation) => (
              <article className="quotation-card" key={quotation.id}>
                <header className="quotation-card__header">
                  <div>
                    <span className={`quotation-status quotation-status--${quotation.status.toLowerCase()}`}>
                      {quotation.status}
                    </span>
                    <h2>{quotation.number}</h2>
                  </div>
                  <strong>{cash(quotation.total, quotation.currency)}</strong>
                </header>
                <div className="quotation-card__details">
                  <span><small>Customer</small>{quotation.customer.displayName}</span>
                  <span><small>Date</small>{day(quotation.issueDate)}</span>
                  <span><small>Valid until</small>{day(quotation.expiryDate)}</span>
                </div>
                <div className="quotation-card__items">
                  <strong>Items</strong>
                  {(quotation.items ?? []).map((item, index) => (
                    <div className="quotation-card__item" key={`${item.name}-${index}`}>
                      <span><b>{item.name}</b><small>{item.description}</small></span>
                      <span>
                        {item.quantity} × {cash(String(item.unitPrice), quotation.currency)} ={' '}
                        {cash(String(Number(item.quantity) * Number(item.unitPrice)), quotation.currency)}
                        <small>{item.taxName ?? 'Tax'} ({item.taxRate ?? 0}%): {cash(String(item.taxAmount ?? 0), quotation.currency)} · incl. tax {cash(String(Number(item.quantity) * Number(item.unitPrice) + Number(item.taxAmount ?? 0)), quotation.currency)}</small>
                      </span>
                    </div>
                  ))}
                </div>
                {quotation.notes && (
                  <p className="quotation-card__terms"><strong>Terms &amp; Conditions</strong>{quotation.notes}</p>
                )}
                {canEdit && (
                  <footer className="quotation-card__actions">
                    <RowActionsMenu title={`Quotation actions · ${quotation.number}`} label={`Actions for quotation ${quotation.number}`}>
                    {actions(
                      'quotations', quotation,
                      (operation, message) => {
                        const queueEmail = message === 'Quotation emailed to customer' && isWorkingOffline();
                        if (queueEmail)
                          setQueuedQuotationSends((current) => new Set(current).add(quotation.id));
                        if (message === 'Quotation voided') {
                          setConfirmation({
                            title: 'Void quotation',
                            message: `Void ${quotation.number}? This status can’t be undone.`,
                            confirmLabel: 'Void quotation',
                            onConfirm: () => void run(operation, message).then((ok) => ok && setConfirmation(null)),
                          });
                        } else
                          void run(operation, message).then((ok) => {
                            if (queueEmail && !ok && !getOfflineQueue().some((item) => item.path === `/sales/quotations/${quotation.id}/send`))
                              setQueuedQuotationSends((current) => {
                                const next = new Set(current);
                                next.delete(quotation.id);
                                return next;
                              });
                          });
                      },
                      () => {},
                      () => {},
                      () => {},
                      canEdit,
                      queuedQuotationSends.has(quotation.id),
                    )}
                    </RowActionsMenu>
                  </footer>
                )}
              </article>
            ))}
            {!rows.length && <p className="quotation-card-grid__empty">No quotations match these filters.</p>}
          </div>
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  {columns(view).map((x) => (
                    <th key={x}>{x}</th>
                  ))}
                  {showActionsColumn && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((r) => (
                  <tr key={r.id}>
                    {values(view, r, view === 'receivables' ? overdueCountsByCustomer.get((r as Invoice).customerId) ?? 0 : 0).map((x, j) => (
                      <td key={j}>{x}</td>
                    ))}
                    {showActionsColumn && (
                      <td>
                        <div className="inline-actions">
                          <RowActionsMenu
                            title={`${view === 'customers' ? 'Customer' : view === 'invoices' ? 'Invoice' : view === 'payments' ? 'Payment' : 'Credit note'} actions`}
                            label={`Actions for ${String((r as { number?: string; displayName?: string; reference?: string }).number ?? (r as { displayName?: string }).displayName ?? (r as { reference?: string }).reference ?? 'record')}`}
                          >
                          {actions(
                            view,
                            r,
                            (op, msg) => {
                              setError('');
                              setConfirmation({
                                title: 'Confirm action',
                                message: 'Please confirm this workflow action. Related documents, balances, or statuses may be updated.',
                                confirmLabel: msg,
                                onConfirm: () =>
                                  void run(op, msg).then((ok) => ok && setConfirmation(null)),
                              });
                            },
                            () => {
                              if (view === 'customers') {
                                setSelected(r as Customer);
                                setModal(true);
                              }
                            },
                            (invoice) => setPreviewInvoice(invoice),
                            (customer) => {
                              setHistoryEntries([]);
                              setHistoryError('');
                              setHistoryLoading(true);
                              setHistoryCustomer(customer);
                            },
                            canEdit,
                            false,
                            requestInvoiceSend,
                            requestInvoiceVoid,
                          )}
                          </RowActionsMenu>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
                {!visibleRows.length && (
                  <tr>
                    <td
                      className="table-empty"
                      colSpan={columns(view).length + (showActionsColumn ? 1 : 0)}
                    >
                      {view === 'receivables' ? 'No outstanding invoices match these filters.' : 'No records found.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <CreateModal
        key={`${view}-${modal ? 'open' : 'closed'}-${selected?.id || 'new'}`}
        open={modal}
        view={view}
        selected={selected}
        customerPresetId={customerPresetId}
        customers={customers}
        canCreateCreditLimit={canCreateCreditLimit}
        canAdjustCreditLimit={canAdjustCreditLimit}
        projects={projects}
        invoices={invoices.filter(
          (x) => Number(x.total) - Number(x.paidAmount) - Number(x.creditedAmount) > 0,
        )}
        busy={busy}
        error={error}
        close={() => {
          setModal(false);
          setSelected(null);
          setCustomerPresetId('');
        }}
        submit={(data, intent = 'draft') =>
          void run(
            () => create(view, data, selected, intent),
            intent === 'send'
              ? view === 'invoices'
                ? 'Invoice and statement emailed to customer'
                : 'Quotation emailed to customer'
              : view === 'quotations'
                ? 'Quotation saved as draft'
                : `${title[view]} saved`,
          )
        }
      />
      <ConfirmModal
        key={confirmation?.title}
        confirmation={confirmation}
        busy={busy}
        error={error}
        onClose={() => setConfirmation(null)}
      />
      <Modal
        open={Boolean(voidingInvoice)}
        title={voidingInvoice ? `Void invoice ${voidingInvoice.number}?` : 'Void invoice'}
        subtitle="This permanently marks the invoice as void and reverses its accounting entry."
        onClose={() => { if (!busy) setVoidingInvoice(null); }}
        footer={(
          <>
            <button className="button button--secondary" disabled={busy} onClick={() => setVoidingInvoice(null)}>Cancel</button>
            <button
              className="button"
              disabled={busy || !voidReason.trim()}
              onClick={() => {
                const invoice = voidingInvoice;
                if (!invoice || !voidReason.trim()) return;
                setVoidingInvoice(null);
                void run(() => salesApi.voidInvoice(invoice.id, voidReason.trim()), 'Invoice voided');
              }}
            >
              Void invoice
            </button>
          </>
        )}
      >
        <label>
          Reason for voiding
          <textarea value={voidReason} maxLength={500} rows={3} required onChange={(event) => setVoidReason(event.target.value)} />
        </label>
      </Modal>
      <InvoicePreview
        key={previewInvoice?.id || 'closed'}
        invoice={previewInvoice}
        onClose={() => setPreviewInvoice(null)}
        onSend={requestInvoiceSend}
      />
      <CustomerHistoryModal
        key={historyCustomer?.id || 'closed'}
        customer={historyCustomer}
        invoices={historyEntries}
        loading={historyLoading}
        error={historyError}
        onRetry={() => {
          if (!historyCustomer) return;
          setHistoryLoading(true);
          setHistoryError('');
          void salesApi.customerPurchaseHistory(historyCustomer.id)
            .then(setHistoryEntries)
            .catch((caught) => setHistoryError(caught instanceof Error ? caught.message : 'Unable to load customer dashboard'))
            .finally(() => setHistoryLoading(false));
        }}
        onClose={() => setHistoryCustomer(null)}
        onPreview={setPreviewInvoice}
        canEdit={canEdit}
        canAdjustCreditLimit={canAdjustCreditLimit}
        onCreateDocument={(target, customer) => {
          sessionStorage.setItem('cephas:customer-document', JSON.stringify({ customerId: customer.id, view: target }));
          setHistoryCustomer(null);
          onNavigate(target);
        }}
        onAdjustCredit={adjustCustomerCredit}
      />
    </>
  );
}
function columns(v: View) {
  return v === 'customers'
    ? ['Name', 'Email', 'Phone', 'Payment terms', 'Credit limit', 'Address', 'Status']
    : v === 'quotations'
      ? ['Number', 'Customer', 'Total', 'Expiry', 'Status']
      : v === 'invoices'
        ? ['Number', 'Customer', 'Project / receipt type', 'Total', 'Balance', 'Due', 'Status']
        : v === 'payments'
          ? ['Reference', 'Customer', 'Invoice Number', 'Receipt type', 'Amount', 'Date', 'Method']
          : v === 'credit-notes'
            ? ['Number', 'Customer', 'Invoice', 'Amount', 'Date', 'Status']
            : ['Customer', 'Invoice number', 'Due date', 'Outstanding balance', 'Ageing period', 'Overdue pattern'];
}
function values(v: View, r: Row, customerOverdueCount = 0): string[] {
  if (v === 'customers') {
    const x = r as Customer;
    return [
      x.displayName,
      x.email || '—',
      x.phone || '—',
      x.paymentTermsDays === 0 ? 'Due on receipt' : `Net ${x.paymentTermsDays ?? 30}`,
      Number(x.creditLimit ?? 0) > 0 ? cash(String(x.creditLimit)) : 'Cash-only (₦0)',
      x.billingAddress || '—',
      x.id.startsWith('offline:') ? 'Pending sync' : x.isActive ? 'Active' : 'Archived',
    ];
  }
  if (v === 'quotations') {
    const x = r as Quotation;
    return [
      x.number,
      x.customer.displayName,
      cash(x.total, x.currency),
      day(x.expiryDate),
      x.status,
    ];
  }
  if (v === 'invoices' || v === 'receivables') {
    const x = r as Invoice,
      out = Number(x.total) - Number(x.paidAmount) - Number(x.creditedAmount);
    return v === 'invoices'
      ? [
          x.number,
          x.customer.displayName,
          x.project ? `${x.project.code} · ${x.project.name}` : 'General business',
          cash(x.total, x.currency),
          cash(String(out), x.currency),
          day(x.dueDate),
          invoiceStatusLabel(x),
        ]
      : [
          x.customer.displayName,
          x.number,
          day(x.dueDate),
          cash(String(out), x.currency),
          receivableAgeingLabel(x.dueDate),
          customerOverdueCount >= 2 ? '2+ overdue invoices' : '—',
        ];
  }
  if (v === 'payments') {
    const x = r as Payment;
    return [
      x.reference,
      x.customer.displayName,
      x.invoice.number,
      x.invoice.project ? `Project · ${x.invoice.project.code}` : 'General business',
      cash(x.amount, x.currency),
      day(x.paymentDate),
      x.method,
    ];
  }
  const x = r as CreditNote;
  return [
    x.number,
    x.customer.displayName,
    x.invoice.number,
    cash(x.amount, x.currency),
    day(x.issueDate),
    x.isVoid ? 'Void' : 'Active',
  ];
}
function actions(
  v: View,
  r: Row,
  run: (f: () => Promise<unknown>, m: string) => void,
  edit: () => void,
  preview: (invoice: Invoice) => void,
  history: (customer: Customer) => void,
  canEdit: boolean,
  sendQueued = false,
  sendInvoice?: (invoice: Invoice) => void,
  requestInvoiceVoid?: (invoice: Invoice) => void,
) {
  if (v === 'invoices') {
    const invoice = r as Invoice;
    return (
      <>
        <button onClick={() => preview(invoice)}><Eye size={15} /> Preview</button>
        <button onClick={() => printInvoice(invoice)}><Download size={15} /> Download</button>
        {invoice.status !== 'VOID' && <button disabled={isWorkingOffline() || invoice.id.startsWith('offline:')} title={isWorkingOffline() || invoice.id.startsWith('offline:') ? 'Sync the invoice online before sending it.' : undefined} onClick={() => sendInvoice ? sendInvoice(invoice) : run(() => salesApi.sendInvoice(invoice.id), 'Invoice and statement emailed to customer')}><Send size={15} /> Send</button>}
        {canEdit && !invoice.id.startsWith('offline:') && !isWorkingOffline() && !['VOID', 'PAID'].includes(invoice.status) && Number(invoice.paidAmount) === 0 && Number(invoice.creditedAmount) === 0 && (
          <button onClick={() => requestInvoiceVoid ? requestInvoiceVoid(invoice) : run(() => salesApi.voidInvoice(invoice.id, 'Voided due to an invoice mistake'), 'Invoice voided')}>Void</button>
        )}
      </>
    );
  }
  if (v === 'customers') {
    if (r.id.startsWith('offline:')) return <span className="payment-pending-label">Pending sync</span>;
    return (
      <>
        <button onClick={() => history(r as Customer)}>
          <History size={15} /> Dashboard
        </button>
        {canEdit && <button onClick={edit}>Edit</button>}
        {canEdit && (r as Customer).isActive && (
          <button onClick={() => run(() => salesApi.archiveCustomer(r.id), 'Customer archived')}>
            Archive
          </button>
        )}
        {canEdit && !(r as Customer).isActive && (
          <button
            onClick={() =>
              run(() => salesApi.updateCustomer(r.id, { isActive: true }), 'Customer restored')
            }
          >
            Restore
          </button>
        )}
      </>
    );
  }
  if (v === 'quotations') {
    const x = r as Quotation;
    return (
      <>
        {x.status === 'DRAFT' && x.customer.email && (
          <button
            disabled={sendQueued}
            onClick={() => run(() => salesApi.sendQuotation(x.id), 'Quotation emailed to customer')}
          >
            {sendQueued ? 'Email queued' : 'Send'}
          </button>
        )}
        {x.status === 'DRAFT' && !x.customer.email && (
          <span className="quotation-card__send-hint">Add a customer email to send</span>
        )}
        {!['CONVERTED', 'VOID', 'DECLINED', 'EXPIRED'].includes(x.status) && (
          <button onClick={() => run(() => salesApi.convertQuotation(x.id), 'Invoice created')}>
            Convert
          </button>
        )}
        {!['CONVERTED', 'VOID'].includes(x.status) && (
          <button
            onClick={() => run(() => salesApi.quotationStatus(x.id, 'VOID'), 'Quotation voided')}
          >
            Void
          </button>
        )}
      </>
    );
  }
  if (v === 'payments') {
    if (r.id.startsWith('offline:')) return <span className="payment-pending-label">Pending sync</span>;
    return (
      <button onClick={() => run(() => salesApi.reversePayment(r.id), 'Payment reversed')}>
        Reverse
      </button>
    );
  }
  if (v === 'credit-notes' && !(r as CreditNote).isVoid)
    return (
      <button onClick={() => run(() => salesApi.voidCredit(r.id), 'Credit note voided')}>
        Void
      </button>
    );
  return null;
}
async function create(
  v: View,
  d: Record<string, unknown>,
  selected: Customer | null,
  intent: 'draft' | 'send' = 'draft',
) {
  if (v === 'customers')
    return selected ? salesApi.updateCustomer(selected.id, d) : salesApi.createCustomer(d);
  if (v === 'quotations')
    return salesApi.createQuotation({
      ...d,
      status: intent === 'send' ? 'DRAFT' : d.status || 'DRAFT',
      sendEmail: intent === 'send',
    });
  if (v === 'invoices') return salesApi.createInvoice({ ...d, sendEmail: intent === 'send' });
  if (v === 'payments' || v === 'receivables') return salesApi.createPayment(d);
  return salesApi.createCredit(d);
}
function InvoicePreview({ invoice, onClose, onSend }: { invoice: Invoice | null; onClose: () => void; onSend: (invoice: Invoice) => void | Promise<void> }) {
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  if (!invoice) return null;
  const send = async () => {
    if (sending) return;
    setSending(true);
    setSendError('');
    try {
      await onSend(invoice);
    } catch (caught) {
      setSendError(caught instanceof Error ? caught.message : 'Unable to send invoice email');
    } finally {
      setSending(false);
    }
  };
  return (
    <Modal
      open
      title={`Invoice ${invoice.number}`}
      onClose={() => {
        if (!sending) onClose();
      }}
      wide
      footer={
        <>
          <button className="button button--secondary" onClick={onClose} disabled={sending}>
            Close
          </button>
          <button
            className="button button--secondary"
            onClick={() => printInvoice(invoice)}
            disabled={sending}
          >
            <Download size={16} /> Download PDF
          </button>
          <button className="button" onClick={() => void send()} disabled={sending}>
            {sending ? (
              <>
                <LoaderCircle className="spin" size={16} /> Sending…
              </>
            ) : (
              <>
                <Send size={16} /> Send email
              </>
            )}
          </button>
        </>
      }
    >
      {sendError && <p className="form-error">{sendError}</p>}
      <InvoicePaper invoice={invoice} />
    </Modal>
  );
}
function CustomerHistoryModal({
  customer,
  invoices,
  loading,
  error,
  onRetry,
  onClose,
  onPreview,
  onCreateDocument,
  onAdjustCredit,
  canEdit,
  canAdjustCreditLimit,
}: {
  customer: Customer | null;
  invoices: Invoice[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  onClose: () => void;
  onPreview: (invoice: Invoice) => void;
  onCreateDocument: (target: 'quotations' | 'invoices', customer: Customer) => void;
  canEdit: boolean;
  canAdjustCreditLimit: boolean;
  onAdjustCredit: (customer: Customer) => void;
}) {
  const [creditStatus, setCreditStatus] = useState<Awaited<ReturnType<typeof salesApi.customerCreditStatus>> | null>(null);
  const [creditHistory, setCreditHistory] = useState<Awaited<ReturnType<typeof salesApi.customerCreditLimitHistory>>>([]);
  const [creditOverrides, setCreditOverrides] = useState<Awaited<ReturnType<typeof salesApi.customerCreditOverrideHistory>>>([]);
  const [posCreditPayments, setPosCreditPayments] = useState<Awaited<ReturnType<typeof salesApi.customerPosCreditPayments>>>([]);
  const [creditHistoryError, setCreditHistoryError] = useState('');
  useEffect(() => {
    if (!customer) { setCreditStatus(null); setCreditHistory([]); setCreditOverrides([]); setPosCreditPayments([]); return; }
    let active = true;
    Promise.allSettled([salesApi.customerCreditStatus(customer.id), salesApi.customerCreditLimitHistory(customer.id), salesApi.customerCreditOverrideHistory(customer.id), salesApi.customerPosCreditPayments(customer.id)])
      .then(([statusResult, historyResult, overrideResult, posPaymentsResult]) => {
        if (!active) return;
        setCreditStatus(statusResult.status === 'fulfilled' ? statusResult.value : null);
        setCreditHistory(historyResult.status === 'fulfilled' ? historyResult.value : []);
        setCreditOverrides(overrideResult.status === 'fulfilled' ? overrideResult.value : []);
        setPosCreditPayments(posPaymentsResult.status === 'fulfilled' ? posPaymentsResult.value : []);
        const failures = [statusResult, historyResult, overrideResult, posPaymentsResult]
          .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
          .map((result) => result.reason instanceof Error ? result.reason.message : 'Unable to load credit information');
        setCreditHistoryError(failures.join(' '));
      });
    return () => { active = false; };
  }, [customer?.id]);
  const [filterOpen, setFilterOpen] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [cardViews, setCardViews] = useState(['outstanding', 'invoiced', 'payments', 'credits', 'overdue']);
  const [openCard, setOpenCard] = useState<string | null>(null);
  if (!customer) return null;
  const offlineWrites = getOfflineQueue();
  const labels: Record<string, string> = { outstanding: 'Invoice outstanding balance', invoiced: 'Invoiced', payments: 'Invoice payments received', credits: 'Credits applied', overdue: 'Overdue balance' };
  const dateInRange = (value: string) => {
    const date = value.slice(0, 10);
    return (!fromDate || date >= fromDate) && (!toDate || date <= toDate);
  };
  const pendingInvoices = offlineWrites.flatMap((entry) => {
    if (entry.path !== '/invoices' || entry.method !== 'POST' || !entry.body) return [];
    try {
      const data = JSON.parse(entry.body) as Record<string, unknown>;
      if (data.sendEmail !== true || data.customerId !== customer.id || typeof data.issueDate !== 'string' || typeof data.dueDate !== 'string' || !Array.isArray(data.items)) return [];
      const roundAmount = (amount: number) => Math.round((amount + Number.EPSILON) * 10000) / 10000;
      const items = data.items.map((rawItem) => {
        if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) return null;
        const item = rawItem as Record<string, unknown>;
        const quantity = Number(item.quantity);
        const unitPrice = Number(item.unitPrice);
        const taxRate = Number(item.taxRate ?? 0);
        if (!Number.isFinite(quantity) || quantity <= 0 ||
          !Number.isFinite(unitPrice) || unitPrice < 0 ||
          !Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) return null;
        const lineTotal = roundAmount(quantity * unitPrice);
        const taxAmount = roundAmount(lineTotal * taxRate / 100);
        return {
          name: typeof item.name === 'string' ? item.name : '',
          description: typeof item.description === 'string' ? item.description : '',
          quantity,
          unitPrice,
          taxRate,
          taxRateId: typeof item.taxRateId === 'string' ? item.taxRateId : null,
          taxRateVersion: typeof item.taxRateVersion === 'number' ? item.taxRateVersion : null,
          taxName: typeof item.taxName === 'string' ? item.taxName : (taxRate > 0 ? 'Custom tax' : 'No tax'),
          taxAmount,
          lineTotal: String(lineTotal),
        };
      });
      const validItems = items.filter((item): item is Exclude<typeof item, null> => item !== null);
      if (validItems.length !== items.length) return [];
      const totals = validItems.reduce((sum, item) => ({
        subtotal: sum.subtotal + Number(item.lineTotal),
        taxTotal: sum.taxTotal + item.taxAmount,
      }), { subtotal: 0, taxTotal: 0 });
      const shippingAmount = Number(data.shippingAmount ?? 0);
      if (!Number.isFinite(shippingAmount) || shippingAmount < 0) return [];
      const total = totals.subtotal + totals.taxTotal + shippingAmount;
      if (!Number.isFinite(total)) return [];
      const inferredTermsDays = Math.max(
        0,
        Math.round(
          (new Date(`${data.dueDate}T00:00:00.000Z`).getTime() -
            new Date(`${data.issueDate}T00:00:00.000Z`).getTime()) /
            86_400_000,
        ),
      );
      return [{
        id: 'offline:' + entry.id,
        number: 'Pending sync ' + entry.id.slice(0, 8),
        status: 'PENDING_SEND',
        currency: typeof data.currency === 'string' ? data.currency : getDefaultCurrency(),
        issueDate: data.issueDate,
        dueDate: data.dueDate,
        paymentTerms: typeof data.paymentTerms === 'string'
          ? data.paymentTerms
          : invoicePaymentTermsLabel({
              paymentTermsDays: inferredTermsDays,
              issueDate: data.issueDate,
              dueDate: data.dueDate,
            }),
        paymentTermsDays: typeof data.paymentTermsDays === 'number' ? data.paymentTermsDays : inferredTermsDays,
        subtotal: String(totals.subtotal),
        taxTotal: String(totals.taxTotal),
        shippingAmount: String(shippingAmount),
        total: String(total),
        paidAmount: '0',
        creditedAmount: '0',
        customer,
        customerId: customer.id,
        items: validItems,
      } as Invoice];
    } catch { return []; }
  });
  const pendingPayments = offlineWrites.flatMap((entry) => {
    if (entry.path !== '/sales/payments' || entry.method !== 'POST' || !entry.body) return [];
    try {
      const data = JSON.parse(entry.body) as Record<string, unknown>;
      if (typeof data.invoiceId !== 'string' || typeof data.paymentDate !== 'string' || typeof data.reference !== 'string' || typeof data.amount !== 'number' || !Number.isFinite(data.amount) || data.amount <= 0) return [];
      return [{ id: entry.id, invoiceId: data.invoiceId, paymentDate: data.paymentDate, reference: data.reference, amount: data.amount }];
    } catch { return []; }
  });
  const liveInvoices = [...invoices, ...pendingInvoices].filter((invoice) =>
    invoice.status !== 'VOID' &&
    (invoice.status !== 'DRAFT' || pendingPayments.some((payment) => payment.invoiceId === invoice.id)),
  );
  const currencies = [...new Set(liveInvoices.map((invoice) => invoice.currency))];
  if (!currencies.length) currencies.push(getDefaultCurrency());
  const pendingAmount = (invoice: Invoice) => Math.min(
    pendingPayments.filter((payment) => payment.invoiceId === invoice.id).reduce((sum, payment) => sum + payment.amount, 0),
    Math.max(0, Number(invoice.total) - Number(invoice.paidAmount) - Number(invoice.creditedAmount)),
  );
  const balance = (invoice: Invoice) => Math.max(0, Number(invoice.total) - Number(invoice.paidAmount) - Number(invoice.creditedAmount) - pendingAmount(invoice));
  const dashboardStatus = (invoice: Invoice) =>
    invoice.id.startsWith('offline:')
      ? 'INVOICE PENDING SYNC'
      : pendingAmount(invoice) > 0
      ? balance(invoice) === 0 ? 'PAYMENT PENDING SYNC' : 'PARTIAL PAYMENT PENDING SYNC'
      : invoiceStatusLabel(invoice);
  const metricValue = (metric: string, currency: string) => {
    const records = liveInvoices.filter((invoice) => invoice.currency === currency);
    if (metric === 'outstanding') return records.reduce((sum, invoice) => sum + (dateInRange(invoice.issueDate) ? balance(invoice) : 0), 0);
    if (metric === 'invoiced') return records.reduce((sum, invoice) => sum + (dateInRange(invoice.issueDate) ? Number(invoice.total) : 0), 0);
    if (metric === 'payments') return records.flatMap((invoice) => invoice.payments ?? []).reduce((sum, payment) => sum + (dateInRange(payment.paymentDate) ? Number(payment.amount) : 0), 0) + pendingPayments.filter((payment) => records.some((invoice) => invoice.id === payment.invoiceId) && dateInRange(payment.paymentDate)).reduce((sum, payment) => sum + payment.amount, 0);
    if (metric === 'credits') return records.flatMap((invoice) => invoice.creditNotes ?? []).reduce((sum, credit) => sum + (!credit.isVoid && dateInRange(credit.issueDate) ? Number(credit.amount) : 0), 0);
    const today = todayIso();
    return records.reduce((sum, invoice) => sum + (dateInRange(invoice.issueDate) && invoice.dueDate.slice(0, 10) < today ? balance(invoice) : 0), 0);
  };
  const cardDetails = (metric: string, currency: string) => {
    const records = liveInvoices.filter((invoice) => invoice.currency === currency);
    const today = todayIso();
    if (metric === 'payments') {
      const posted = records.flatMap((invoice) => (invoice.payments ?? []).filter((payment) => dateInRange(payment.paymentDate)).map((payment) => ({ id: payment.id, reference: payment.reference, date: payment.paymentDate, amount: '-' + cash(payment.amount, invoice.currency), detail: 'Payment for ' + invoice.number })));
      const queued = pendingPayments.filter((payment) => records.some((invoice) => invoice.id === payment.invoiceId) && dateInRange(payment.paymentDate)).map((payment) => ({ id: payment.id, reference: payment.reference, date: payment.paymentDate, amount: '-' + cash(String(payment.amount), currency), detail: 'Payment pending sync' }));
      return [...posted, ...queued];
    }
    if (metric === 'credits') return records.flatMap((invoice) => (invoice.creditNotes ?? []).filter((credit) => !credit.isVoid && dateInRange(credit.issueDate)).map((credit) => ({ id: credit.id, reference: credit.number, date: credit.issueDate, amount: '−' + cash(credit.amount, invoice.currency), detail: 'Credit for ' + invoice.number })));
    return records.filter((invoice) => dateInRange(invoice.issueDate) && (metric === 'invoiced' || balance(invoice) > 0) && (metric !== 'overdue' || invoice.dueDate.slice(0, 10) < today)).map((invoice) => ({ id: invoice.id, reference: invoice.number, date: invoice.issueDate, amount: cash(String(metric === 'invoiced' ? invoice.total : balance(invoice)), invoice.currency), detail: dashboardStatus(invoice) + ' · due ' + day(invoice.dueDate), invoice }));
  };
  const downloadStatement = () => {
    const entries: { date: string; row: string[] }[] = [];
    for (const invoice of liveInvoices) {
      if (dateInRange(invoice.issueDate)) entries.push({ date: invoice.issueDate.slice(0, 10), row: [invoice.issueDate.slice(0, 10), invoice.id.startsWith('offline:') ? 'Invoice pending sync' : 'Invoice', invoice.number, invoice.number, invoice.currency, String(invoice.total), String(balance(invoice))] });
      for (const payment of invoice.payments ?? []) if (dateInRange(payment.paymentDate)) entries.push({ date: payment.paymentDate.slice(0, 10), row: [payment.paymentDate.slice(0, 10), 'Payment', payment.reference, invoice.number, invoice.currency, '-' + payment.amount, ''] });
      for (const payment of pendingPayments.filter((item) => item.invoiceId === invoice.id && dateInRange(item.paymentDate))) entries.push({ date: payment.paymentDate.slice(0, 10), row: [payment.paymentDate.slice(0, 10), 'Payment pending sync', payment.reference, invoice.number, invoice.currency, '-' + payment.amount, ''] });
      for (const credit of invoice.creditNotes ?? []) if (!credit.isVoid && dateInRange(credit.issueDate)) entries.push({ date: credit.issueDate.slice(0, 10), row: [credit.issueDate.slice(0, 10), 'Credit', credit.number, invoice.number, invoice.currency, '-' + credit.amount, ''] });
    }
    const currentBalances = currencies.map((currency) => [
      '',
      'Current total outstanding',
      '',
      '',
      currency,
      '',
      String(liveInvoices.filter((invoice) => invoice.currency === currency).reduce((sum, invoice) => sum + balance(invoice), 0)),
    ]);
    const lines = [
      ['Date', 'Type', 'Reference', 'Invoice', 'Currency', 'Amount', 'Current balance'],
      ...entries.sort((a, b) => a.date.localeCompare(b.date)).map((entry) => entry.row),
      ...currentBalances,
    ];
    const csv = lines.map((line) => line.map((value, index) => {
      const safeValue = index === 2 && /^[\s]*[=+@-]/.test(value) ? "'" + value : value;
      return '"' + safeValue.replaceAll('"', '""') + '"';
    }).join(',')).join('\n');
    downloadText(customer.displayName.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '-statement.csv', csv);
  };
  return (
    <Modal
      open
      wide
      title={customer.displayName + ' customer dashboard'}
      subtitle={customer.billingAddress || customer.email || 'Everything tied to this customer'}
      onClose={onClose}
      footer={
        <>
          {canEdit && <button className="button button--secondary" onClick={() => onCreateDocument('quotations', customer)}>Create quotation</button>}
          {canEdit && <button className="button" onClick={() => onCreateDocument('invoices', customer)}>Create invoice</button>}
          <button className="button button--secondary" onClick={downloadStatement} disabled={loading || Boolean(error)}>Download statement</button>
          <button className="button button--secondary" onClick={onClose}>Close</button>
        </>
      }
    >
      <div className="customer-history">
        {loading ? (
          <LoadingState label="Loading customer history…" />
        ) : error ? (
          <div className="banking-alert" role="alert">
            {error}
            <button type="button" onClick={onRetry}>Try again</button>
          </div>
        ) : (
          <>
            <div className="customer-dashboard-toolbar">
              <strong>Account activity · balances update as payments are recorded</strong>
              <button type="button" className="button button--secondary button--small" aria-label="Filter customer dashboard by date" aria-expanded={filterOpen} onClick={() => setFilterOpen((value) => !value)}><Filter size={15} /> Filter</button>
            </div>
            <section className="customer-credit-panel" aria-label="Customer credit limit">
              <div><small>Approved credit limit</small><strong>{creditStatus ? cash(creditStatus.creditLimit, creditStatus.currency) : cash(String(customer.creditLimit ?? '0'))}</strong></div>
              <div><small>Outstanding credit</small><strong>{creditStatus ? cash(creditStatus.outstandingBalance, creditStatus.currency) : '—'}</strong></div>
              <div><small>Available credit</small><strong>{creditStatus ? cash(creditStatus.availableCredit, creditStatus.currency) : '—'}</strong></div>
              {creditStatus?.nearLimit && <p className="banking-alert" role="status">Customer has used {creditStatus.usagePercent}% of the approved credit limit.</p>}
              {creditStatus?.exceeded && <p className="form-error" role="alert">Outstanding credit currently exceeds the approved limit.</p>}
              {canAdjustCreditLimit && <button className="button button--secondary button--small" onClick={() => onAdjustCredit(customer)}>Adjust credit limit</button>}
              {creditHistoryError && <p className="banking-alert" role="alert">Credit information is incomplete: {creditHistoryError}</p>}
              {!!creditHistory.length && <details className="customer-credit-history"><summary>Credit limit changes ({creditHistory.length})</summary>{creditHistory.map((entry) => <p key={entry.id}><strong>{cash(entry.previousLimit, creditStatus?.currency)} → {cash(entry.newLimit, creditStatus?.currency)}</strong> · {entry.reason}<small>{formatBusinessDateTime(entry.createdAt)} · {entry.actor?.firstName || entry.actor?.email || 'Staff'}</small></p>)}</details>}
              {!!creditOverrides.length && <details className="customer-credit-history"><summary>Credit exceptions approved ({creditOverrides.length})</summary>{creditOverrides.map((entry) => <p key={entry.id}><strong>{entry.targetType} · {entry.targetId}</strong> · {entry.reason}<small>Exposure {cash(entry.existingExposure, creditStatus?.currency)} + requested {cash(entry.requestedAmount, creditStatus?.currency)} · {formatBusinessDateTime(entry.createdAt)} · {entry.approver?.firstName || entry.approver?.email || 'Approver'}</small></p>)}</details>}
              {!!posCreditPayments.length && <details className="customer-credit-history"><summary>POS credit payments ({posCreditPayments.length})</summary>{posCreditPayments.map((payment) => <p key={payment.id}><strong>{cash(payment.amount, payment.currency)} · {payment.method} · {payment.sale.receiptNumber}</strong><small>{payment.reference} · {day(payment.paymentDate)} · {payment.receivedBy?.firstName || payment.receivedBy?.email || 'Staff'}</small></p>)}</details>}
            </section>
            {filterOpen && <div className="customer-dashboard-date-filter"><label>From<input type="date" max={toDate || undefined} value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></label><label>To<input type="date" min={fromDate || undefined} value={toDate} onChange={(event) => setToDate(event.target.value)} /></label><button type="button" className="button button--ghost button--small" onClick={() => { setFromDate(''); setToDate(''); }}>Clear dates</button></div>}
            {currencies.map((currency) => (
              <section className="customer-dashboard-currency" key={currency}>
                <h3>{currency}</h3>
                <div className="customer-dashboard-cards">
                  {cardViews.map((metric, index) => {
                    const cardId = currency + '-' + index;
                    const details = cardDetails(metric, currency);
                    return <article className={'customer-dashboard-card' + (openCard === cardId ? ' is-open' : '')} key={cardId}>
                      <button type="button" className="customer-dashboard-card__toggle" aria-expanded={openCard === cardId} onClick={() => setOpenCard((current) => current === cardId ? null : cardId)}><span>{labels[metric]}</span><strong>{cash(String(metricValue(metric, currency)), currency)}</strong><small>{details.length} records</small></button>
                      <label className="customer-dashboard-card__view">Calculation view<select aria-label={'Calculation view for card ' + (index + 1) + ' in ' + currency} value={metric} onChange={(event) => setCardViews((current) => current.map((value, itemIndex) => itemIndex === index ? event.target.value : value))}>{Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                      {openCard === cardId && <div className="customer-dashboard-card__details">{details.length ? details.map((item) => <div key={item.id}><span><strong>{item.reference}</strong><small>{item.detail} · {day(item.date)}</small></span><b>{item.amount}{'invoice' in item && ((item.invoice as Invoice).id.startsWith('offline:') ? <small>Pending sync</small> : <button type="button" onClick={() => onPreview(item.invoice as Invoice)}><Eye size={14} /> View</button>)}</b></div>) : <p>No activity in this date range.</p>}</div>}
                    </article>;
                  })}
                </div>
              </section>
            ))}
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Issue date</th>
                    <th>Due date</th>
                    <th>Status</th>
                    <th className="is-right">Total</th>
                    <th className="is-right">Paid</th>
                    <th className="is-right">Balance</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {liveInvoices.filter((invoice) => dateInRange(invoice.issueDate)).map((invoice) => {
                    return (
                      <tr key={invoice.id}>
                        <td className="is-primary">{invoice.number}</td>
                        <td>{day(invoice.issueDate)}</td>
                        <td>{day(invoice.dueDate)}</td>
                        <td>{dashboardStatus(invoice)}</td>
                        <td className="is-right">{cash(invoice.total, invoice.currency)}</td>
                        <td className="is-right">{cash(String(Number(invoice.paidAmount) + pendingAmount(invoice)), invoice.currency)}</td>
                        <td className="is-right">{cash(String(balance(invoice)), invoice.currency)}</td>
                        <td className="is-right">
                          {invoice.id.startsWith('offline:') ? <span>Pending sync</span> : <button onClick={() => onPreview(invoice)}><Eye size={15} /> View</button>}
                        </td>
                      </tr>
                    );
                  })}
                  {!liveInvoices.filter((invoice) => dateInRange(invoice.issueDate)).length && (
                    <tr>
                      <td className="table-empty" colSpan={8}>
                        No invoices recorded for this customer in the selected date range.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

function InvoicePaper({ invoice }: { invoice: Invoice }) {
  const subtotal =
    invoice.items?.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unitPrice), 0) ??
    Number(invoice.subtotal);
  const companyName = invoice.organization?.name || 'Cephas Books';
  const terms = invoicePaymentTermsLabel(invoice);
  return (
    <article className="invoice-paper" id="invoice-paper">
      <div className="invoice-paper__accent" aria-hidden="true" />
      <div className="invoice-paper__content">
        <header className="invoice-paper__header">
          <div className="invoice-paper__brand">
            <div className="invoice-paper__logo" aria-label={`${companyName} logo`}>
              {invoice.organization?.logoUrl ? <img src={invoice.organization.logoUrl} alt="" /> : companyName
                .split(/\s+/)
                .slice(0, 2)
                .map((part) => part[0])
                .join('')
                .toUpperCase()}
            </div>
            <strong>{companyName}</strong>
            <span>Professional accounting made simple</span>
          </div>
          <h1>Invoice</h1>
        </header>
        <section className="invoice-paper__parties">
          <div>
            <b>Bill to</b>
            <strong>{invoice.customer.displayName}</strong>
            <span>
              {invoice.customer.companyName || invoice.customer.email || 'Valued customer'}
            </span>
            {invoice.customer.billingAddress && <span>{invoice.customer.billingAddress}</span>}
          </div>
          <div>
            <b>Ship to</b>
            <strong>{invoice.customer.displayName}</strong>
            <span>
              {invoice.shippingAddress ||
                invoice.customer.billingAddress ||
                invoice.customer.email ||
                'As agreed'}
            </span>
          </div>
          <div className="invoice-paper__details">
            <b>Details</b>
            <span>
              Invoice # <strong>{invoice.number}</strong>
            </span>
            <span>
              Invoice date <strong>{day(invoice.issueDate)}</strong>
            </span>
            <span>
              Terms <strong>{terms}</strong>
            </span>
            <span>
              Due date <strong>{day(invoice.dueDate)}</strong>
            </span>
          </div>
        </section>
        <div className="invoice-paper__table-wrap" role="region" aria-label="Invoice line items" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>Product/service</th>
                <th>Description</th>
                <th>Quantity/hrs</th>
                <th>Rate</th>
                <th>Tax treatment</th>
                <th>Tax amount</th>
                <th>Line total</th>
              </tr>
            </thead>
            <tbody>
              {invoice.items?.map((item, index) => (
                <tr key={index}>
                  <td>{item.name}</td>
                  <td>{item.description}</td>
                  <td>{item.quantity}</td>
                  <td>{cash(String(item.unitPrice), invoice.currency)}</td>
                  <td>{item.taxName ?? (item.taxRate ? 'Tax' : 'No tax')} ({item.taxRate ?? 0}%)</td>
                  <td>{cash(String(item.taxAmount ?? Math.max(0, Number(item.lineTotal ?? 0) - Number(item.quantity) * Number(item.unitPrice))), invoice.currency)}</td>
                  <td>{cash(String(Number(item.quantity) * Number(item.unitPrice)), invoice.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <footer className="invoice-paper__footer">
          <div className="invoice-paper__message">
            <b>Customer message</b>
            <strong>Hello!</strong>
            <p>
              {invoice.notes ||
                `Thank you for your business. Please remit this invoice by ${day(invoice.dueDate)}.`}
            </p>
          </div>
          <div className="invoice-paper__totals">
            <span>
              Subtotal <b>{cash(String(subtotal), invoice.currency)}</b>
            </span>
            <span>
              Sales tax <b>{cash(invoice.taxTotal, invoice.currency)}</b>
            </span>
            <span>
              Shipping <b>{cash(invoice.shippingAmount || '0', invoice.currency)}</b>
            </span>
            <strong>
              Total <b>{cash(invoice.total, invoice.currency)}</b>
            </strong>
          </div>
        </footer>
        <section className="invoice-payment-history">
          <h2>Payment history</h2>
          <div className="data-table-wrap">
            <table>
              <thead><tr><th>Date</th><th>Reference</th><th>Method</th><th>Amount</th></tr></thead>
              <tbody>
                {(invoice.payments ?? []).map((payment) => (
                  <tr key={payment.id}>
                    <td>{day(payment.paymentDate)}</td><td>{payment.reference}</td><td>{payment.method}</td>
                    <td>{cash(payment.amount, invoice.currency)}</td>
                  </tr>
                ))}
                {queuedCustomerPayments().filter((payment) => payment.invoiceId === invoice.id).map((payment) => (
                  <tr key={payment.id}>
                    <td>{day(payment.paymentDate)}</td><td>{payment.reference} · Pending sync</td><td>{payment.method}</td>
                    <td>{cash(String(payment.amount), invoice.currency)}</td>
                  </tr>
                ))}
                {!invoice.payments?.length && !queuedCustomerPayments().some((payment) => payment.invoiceId === invoice.id) && <tr><td colSpan={4}>No payments recorded for this invoice.</td></tr>}
              </tbody>
            </table>
          </div>
          <p>Outstanding balance <strong>{cash(String(invoiceOutstanding(invoice, true)), invoice.currency)}</strong></p>
        </section>
        <div className="invoice-paper__bottom-line" />
      </div>
    </article>
  );
}
function printInvoice(invoice: Invoice) {
  const source = document.getElementById('invoice-paper');
  const popup = window.open('', '_blank', 'width=900,height=1100');
  if (!popup) return;
  const safe = (value: unknown) =>
    String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  const company = invoice.organization?.name || 'Cephas Books';
  const initials = company
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
  const companyLogo = invoice.organization?.logoUrl
    ? `<img src="${safe(invoice.organization.logoUrl)}" alt="">`
    : safe(initials);
  const terms = invoicePaymentTermsLabel(invoice);
  const subtotal =
    invoice.items?.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unitPrice), 0) ??
    Number(invoice.subtotal);
  const paymentHistory = [
    ...(invoice.payments ?? []).map((payment) => ({
      date: payment.paymentDate,
      reference: payment.reference,
      method: payment.method,
      amount: payment.amount,
    })),
    ...queuedCustomerPayments()
      .filter((payment) => payment.invoiceId === invoice.id)
      .map((payment) => ({
        date: payment.paymentDate,
        reference: `${payment.reference} · Pending sync`,
        method: payment.method,
        amount: String(payment.amount),
      })),
  ];
  const paymentHistoryHtml = paymentHistory.length
    ? paymentHistory
        .map(
          (payment) =>
            `<tr><td>${safe(day(payment.date))}</td><td>${safe(payment.reference)}</td><td>${safe(payment.method)}</td><td>${safe(cash(payment.amount, invoice.currency))}</td></tr>`,
        )
        .join('')
    : '<tr><td colspan="4">No payments recorded for this invoice.</td></tr>';
  const fallback = `<article class="invoice-paper"><div class="invoice-paper__accent"></div><div class="invoice-paper__content"><header class="invoice-paper__header"><div class="invoice-paper__brand"><div class="invoice-paper__logo">${companyLogo}</div><strong>${safe(company)}</strong><span>Professional accounting made simple</span></div><h1>Invoice</h1></header><section class="invoice-paper__parties"><div><b>Bill to</b><strong>${safe(invoice.customer.displayName)}</strong><span>${safe(invoice.customer.companyName || invoice.customer.email || 'Valued customer')}</span><span>${safe(invoice.customer.billingAddress)}</span></div><div><b>Ship to</b><strong>${safe(invoice.customer.displayName)}</strong><span>${safe(invoice.shippingAddress || invoice.customer.billingAddress || invoice.customer.email || 'As agreed')}</span></div><div class="invoice-paper__details"><b>Details</b><span>Invoice # <strong>${safe(invoice.number)}</strong></span><span>Invoice date <strong>${safe(day(invoice.issueDate))}</strong></span><span>Terms <strong>${safe(terms)}</strong></span><span>Due date <strong>${safe(day(invoice.dueDate))}</strong></span></div></section><table><thead><tr><th>Product/service</th><th>Description</th><th>Quantity/hrs</th><th>Rate</th><th>Tax</th><th>Tax amount</th><th>Line total</th></tr></thead><tbody>${(invoice.items || []).map((item) => { const base = Number(item.quantity) * Number(item.unitPrice); const tax = Number(item.taxAmount ?? Math.max(Number(item.lineTotal || base) - base, 0)); return `<tr><td>${safe(item.name)}</td><td>${safe(item.description)}</td><td>${safe(item.quantity)}</td><td>${safe(cash(String(item.unitPrice), invoice.currency))}</td><td>${safe(`${item.taxName || 'Tax'}${Number(item.taxRate || 0) ? ` (${Number(item.taxRate)}%)` : ''}`)}</td><td>${safe(cash(String(tax), invoice.currency))}</td><td>${safe(cash(String(base), invoice.currency))}</td></tr>`; }).join('')}</tbody></table><footer class="invoice-paper__footer"><div class="invoice-paper__message"><b>Customer message</b><strong>Hello!</strong><p>${safe(invoice.notes || `Thank you for your business. Please remit this invoice by ${day(invoice.dueDate)}.`)}</p></div><div class="invoice-paper__totals"><span>Subtotal <b>${safe(cash(String(subtotal), invoice.currency))}</b></span><span>Sales tax <b>${safe(cash(invoice.taxTotal, invoice.currency))}</b></span><span>Shipping <b>${safe(cash(invoice.shippingAmount || '0', invoice.currency))}</b></span><strong>Total <b>${safe(cash(invoice.total, invoice.currency))}</strong></div></footer><section class="invoice-payment-history"><h2>Payment history</h2><table><thead><tr><th>Date</th><th>Reference</th><th>Method</th><th>Amount</th></tr></thead><tbody>${paymentHistoryHtml}</tbody></table><p>Outstanding balance <strong>${safe(cash(String(invoiceOutstanding(invoice, true)), invoice.currency))}</strong></p></section><div class="invoice-paper__bottom-line"></div></div></article>`;
  popup.document.write(
    `<html><head><title>Invoice ${invoice.number}</title><style>${invoicePrintCss}</style></head><body>${source?.outerHTML || fallback}<script>window.onload=()=>window.print()</script></body></html>`,
  );
  popup.document.close();
}
const invoicePrintCss = `*{box-sizing:border-box}body{margin:0;background:#eceff3;font-family:Arial,sans-serif;color:#20242c}.invoice-paper{position:relative;width:210mm;min-height:297mm;margin:auto;overflow:hidden;background:#fff}.invoice-paper__accent{position:absolute;z-index:0;top:-44mm;left:50%;width:238mm;height:238mm;border-radius:50%;background:#ff8500;transform:translateX(-50%)}.invoice-paper__content{position:relative;z-index:1;width:174mm;min-height:253mm;margin:22mm auto;padding:9mm 10mm 8mm;background:#fff;box-shadow:0 8px 30px #1f293726}.invoice-paper__header{display:flex;align-items:flex-start;justify-content:space-between;border-top:2px solid #ff8500;padding-top:8mm}.invoice-paper__header h1{margin:3mm 0 0;font-size:27px}.invoice-paper__brand{display:grid;gap:2px;font-size:10px}.invoice-paper__logo{display:grid;width:15mm;height:12mm;place-items:center;margin-bottom:2mm;background:#20242c;color:#fff;font-size:18px;font-weight:800}.invoice-paper__logo img{max-width:100%;max-height:100%;object-fit:contain}.invoice-paper__brand>strong{font-size:14px}.invoice-paper__brand>span{color:#667085}.invoice-paper__parties{display:grid;grid-template-columns:1fr 1fr 1.25fr;gap:8mm;margin:16mm -10mm 7mm;padding:5mm 10mm;background:#f3f4f6}.invoice-paper__parties>div{display:grid;align-content:start;gap:2px;font-size:9px}.invoice-paper__parties b{margin-bottom:2px}.invoice-paper__parties strong{font-size:10px}.invoice-paper__parties span{color:#555d69}.invoice-paper__details span{display:flex;justify-content:space-between;gap:5px}.invoice-paper table{width:100%;border-collapse:collapse}.invoice-paper th{padding:3mm 2mm;border-bottom:1px solid #272b32;font-size:9px;text-align:left}.invoice-paper td{padding:3mm 2mm;border-bottom:1px solid #e5e7eb;font-size:9px}.invoice-paper th:nth-child(n+3),.invoice-paper td:nth-child(n+3){text-align:right}.invoice-paper__footer{display:grid;grid-template-columns:1.5fr 1fr;gap:14mm;margin-top:9mm}.invoice-paper__message{display:grid;align-content:start;gap:3px;font-size:9px}.invoice-paper__message>strong{margin-top:2mm}.invoice-paper__message p{margin:0;line-height:1.5;color:#59616d}.invoice-paper__totals{display:grid;align-self:start}.invoice-paper__totals span,.invoice-paper__totals>strong{display:flex;justify-content:space-between;padding:2.3mm 1mm;font-size:9px}.invoice-paper__totals>strong{margin-top:1mm;border-top:1.5px solid #252932;font-size:14px}.invoice-paper__bottom-line{height:2px;margin-top:18mm;background:#ff8500}@page{size:A4;margin:0}@media print{body{background:#fff}.invoice-paper{break-after:page}}`;
function CreateModal({
  open,
  view,
  selected,
  customerPresetId,
  projects,
  customers,
  canCreateCreditLimit,
  canAdjustCreditLimit,
  invoices,
  busy,
  error,
  close,
  submit,
}: {
  open: boolean;
  view: View;
  selected: Customer | null;
  customerPresetId: string;
  projects: Array<{ id: string; code: string; name: string }>;
  customers: Customer[];
  canCreateCreditLimit: boolean;
  canAdjustCreditLimit: boolean;
  invoices: Invoice[];
  busy: boolean;
  error: string;
  close: () => void;
  submit: (d: Record<string, unknown>, intent?: 'draft' | 'send') => void;
}) {
  const document = view === 'quotations' || view === 'invoices';
  const paymentForm = view === 'payments' || view === 'receivables';
  const canEditCreditLimit = selected ? canAdjustCreditLimit : canCreateCreditLimit;
  const [lineItems, setLineItems] = useState([
    { name: '', description: '', quantity: '', unitPrice: '', taxRateId: '', taxRateVersion: '', taxRate: '0', taxName: 'No tax' },
  ]);
  const [taxRates, setTaxRates] = useState<TaxRate[]>([]);
  const [taxRateLoadError, setTaxRateLoadError] = useState('');
  const [taxRatesLoadedFor, setTaxRatesLoadedFor] = useState('');
  const [invoiceProducts, setInvoiceProducts] = useState<Product[]>([]);
  const [invoiceProductsLoadError, setInvoiceProductsLoadError] = useState('');
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>(['']);
  const taxDefaultsLoaded = useRef(false);
  const appliedDefaultTaxRateId = useRef('');
  const [customerSelect, setCustomerSelect] = useState(customerPresetId);
  const [invoiceIssueDate, setInvoiceIssueDate] = useState(todayDateInput());
  const [invoiceTerms, setInvoiceTerms] = useState<ReturnType<typeof invoicePaymentTermForDays> | null>(null);
  const [shippingPreview, setShippingPreview] = useState('0');
  const [paymentInvoiceId, setPaymentInvoiceId] = useState('');
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [paymentInvoiceDropdownOpen, setPaymentInvoiceDropdownOpen] = useState(false);
  const [paymentInvoiceValidationError, setPaymentInvoiceValidationError] = useState('');
  const paymentInvoiceSearchRef = useRef<HTMLInputElement>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [creditFacility, setCreditFacility] = useState<'CASH_ONLY' | 'CREDIT'>(
    Number(selected?.creditLimit ?? 0) > 0 ? 'CREDIT' : 'CASH_ONLY',
  );
  const [creditStatus, setCreditStatus] = useState<Awaited<ReturnType<typeof salesApi.customerCreditStatus>> | null>(null);
  const [creditStatusError, setCreditStatusError] = useState('');
  const [creditCheckMessage, setCreditCheckMessage] = useState('');
  const saveErrorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!open || (!error && !creditCheckMessage)) return;
    window.requestAnimationFrame(() => {
      saveErrorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      saveErrorRef.current?.focus({ preventScroll: true });
    });
  }, [open, error, creditCheckMessage]);
  const [invoiceNumber, setInvoiceNumber] = useState(randomInvoiceNumber);
  useEffect(() => {
    if (!open) return;
    setLineItems([{ name: '', description: '', quantity: '', unitPrice: '', taxRateId: '', taxRateVersion: '', taxRate: '0', taxName: 'No tax' }]);
    setPaymentInvoiceId('');
    setInvoiceSearch('');
    setPaymentInvoiceDropdownOpen(false);
    setPaymentInvoiceValidationError('');
    setPaymentAmount('');
    setInvoiceIssueDate(todayDateInput());
    taxDefaultsLoaded.current = false;
    appliedDefaultTaxRateId.current = '';
    setTaxRateLoadError('');
    setInvoiceTerms(null);
    setShippingPreview('0');
    setCreditFacility(Number(selected?.creditLimit ?? 0) > 0 ? 'CREDIT' : 'CASH_ONLY');
  }, [open, view, selected?.id]);
  useEffect(() => {
    if (paymentInvoiceDropdownOpen) paymentInvoiceSearchRef.current?.focus();
  }, [paymentInvoiceDropdownOpen]);
  useEffect(() => setCustomerSelect(customerPresetId), [customerPresetId, open]);
  useEffect(() => {
    if (!open || !document) return;
    let active = true;
    const loadedFor = view === 'invoices' ? invoiceIssueDate : 'current';
    void operationsApi.taxRates(false, view === 'invoices' ? invoiceIssueDate : undefined).then((rates) => {
      if (!active) return;
      setTaxRates(rates);
      setTaxRateLoadError('');
      const defaultRate = rates.find((rate) => rate.isDefault);
      setLineItems((items) => items.map((item) => {
        const followsPreviousDefault = Boolean(appliedDefaultTaxRateId.current) && item.taxRateId === appliedDefaultTaxRateId.current;
        const isInitialUntaxedLine = !taxDefaultsLoaded.current && !item.taxRateId && item.taxName === 'No tax';
        if (!defaultRate && !followsPreviousDefault) return item;
        if (!followsPreviousDefault && !isInitialUntaxedLine) return item;
        return {
          ...item,
          taxRateId: defaultRate?.id ?? '',
          taxRateVersion: defaultRate ? String(defaultRate.version) : '',
          taxRate: defaultRate?.rate ?? '0',
          taxName: defaultRate?.name ?? 'No tax',
        };
      }));
      appliedDefaultTaxRateId.current = defaultRate?.id ?? '';
      taxDefaultsLoaded.current = true;
      setTaxRatesLoadedFor(loadedFor);
    }).catch((caught) => {
      if (!active) return;
      setTaxRateLoadError(caught instanceof Error ? caught.message : 'Tax rates for this invoice date could not be loaded.');
      setTaxRates([]);
    });
    return () => { active = false; };
  }, [open, document, view, invoiceIssueDate]);
  useEffect(() => {
    if (!open || !document) return;
    let active = true;
    void operationsApi.products({ status: 'active' }).then((products) => {
      if (!active) return;
      setInvoiceProducts(products.filter((product) => product.isActive));
      setInvoiceProductsLoadError('');
    }).catch((caught) => {
      if (!active) return;
      setInvoiceProducts([]);
      setInvoiceProductsLoadError(caught instanceof Error ? caught.message : 'Saved products could not be loaded.');
    });
    return () => { active = false; };
  }, [open, document]);
  const selectedCustomerForInvoice = customers.find((customer) => customer.id === customerSelect);
  const selectedInvoiceTerms = invoiceTerms ?? invoicePaymentTermForDays(selectedCustomerForInvoice?.paymentTermsDays ?? 30);
  const invoiceTermsDays = selectedInvoiceTerms.days;
  const invoiceDuePreview = addDaysToDateInput(invoiceIssueDate, invoiceTermsDays);
  const taxRateRequestKey = view === 'invoices' ? invoiceIssueDate : 'current';
  const taxRatesReady = taxRatesLoadedFor === taxRateRequestKey;
  const invoiceTaxRates = taxRatesReady ? taxRates : [];
  const invalidTaxTreatment = taxRatesReady && lineItems.some((item, index) => {
    const product = invoiceProducts.find((entry) => entry.id === selectedProductIds[index]);
    const rateId = product ? product.taxRateId : item.taxRateId;
    return Boolean(rateId && !invoiceTaxRates.some((rate) => rate.id === rateId));
  });
  const productTaxMessage = invalidTaxTreatment
    ? 'A selected tax treatment is not active for this invoice date. Choose a valid treatment before saving.'
    : '';
  const invoiceLineItems = lineItems.map((item, index) => {
    const product = invoiceProducts.find((entry) => entry.id === selectedProductIds[index]);
    if (!product && !item.taxRateId) return item;
    const rateId = product ? product.taxRateId : item.taxRateId;
    const rate = rateId
      ? invoiceTaxRates.find((entry) => entry.id === rateId)
      : undefined;
    const legacyTax = Boolean(product && !product.taxRateId && Number(product.taxRate) > 0);
    return {
      ...item,
      taxRateId: rate?.id ?? '',
      taxRateVersion: rate ? String(rate.version) : '',
      taxRate: rate?.rate ?? (legacyTax && product ? product.taxRate : '0'),
      taxName: rate?.name ?? (legacyTax && product ? product.taxRateName ?? 'Custom tax' : 'No tax'),
    };
  });
  useEffect(() => {
    setCreditStatus(null); setCreditStatusError('');
    if (!open || view !== 'invoices' || !customerSelect) return;
    let active = true;
    void salesApi.customerCreditStatus(customerSelect).then((status) => { if (active) setCreditStatus(status); })
      .catch((caught) => { if (active) setCreditStatusError(caught instanceof Error ? caught.message : 'Unable to check customer credit'); });
    return () => { active = false; };
  }, [open, view, customerSelect]);
  useEffect(() => {
    if (!open || !document) return;
    if (view === 'invoices') setInvoiceNumber(randomInvoiceNumber());
    if (view === 'invoices' && isWorkingOffline()) {
      return;
    }
    const request =
      view === 'invoices' ? salesApi.nextInvoiceNumber() : salesApi.nextQuotationNumber();
    void request
      .then(({ number }) => setInvoiceNumber(number))
      .catch(() => setInvoiceNumber(view === 'invoices' ? randomInvoiceNumber() : 'Available after saving'));
  }, [document, open, view]);
  const updateLine = (
    index: number,
    field: 'name' | 'description' | 'quantity' | 'unitPrice' | 'taxRateId' | 'taxRate' | 'taxName',
    value: string,
  ) =>
    setLineItems((items) =>
      items.map((item, itemIndex) => (itemIndex === index ? { ...item, [field]: value } : item)),
    );
  const selectInvoiceProduct = (index: number, productId: string) => {
    setSelectedProductIds((ids) => ids.map((id, itemIndex) => itemIndex === index ? productId : id));
    const product = invoiceProducts.find((item) => item.id === productId);
    if (!product) {
      setLineItems((items) => items.map((item, itemIndex) => itemIndex === index
        ? invoiceLineItems[index] ?? item
        : item));
      return;
    }
    const rate = product.taxRateId && taxRatesReady
      ? invoiceTaxRates.find((entry) => entry.id === product.taxRateId)
      : undefined;
    const legacyTax = !product.taxRateId && Number(product.taxRate) > 0;
    setLineItems((items) => items.map((item, itemIndex) => itemIndex === index
      ? {
          ...item,
          name: product.name,
          description: product.description || product.name,
          unitPrice: product.salePrice,
          taxRateId: rate?.id ?? '',
          taxRateVersion: rate ? String(rate.version) : '',
          taxRate: rate?.rate ?? (legacyTax ? product.taxRate : '0'),
          taxName: rate?.name ?? (legacyTax ? product.taxRateName ?? 'Custom tax' : 'No tax'),
        }
      : item));
  };
  const taxableSubtotal = invoiceLineItems.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(item.unitPrice || 0), 0);
  const quotationTax = invoiceLineItems.reduce((sum, item) => {
    const base = Number(item.quantity || 0) * Number(item.unitPrice || 0);
    return sum + Math.round((base * Number(item.taxRate || 0) / 100 + Number.EPSILON) * 10000) / 10000;
  }, 0);
  const quotationTotal = taxableSubtotal + quotationTax;
  const pendingPayments = queuedCustomerPayments();
  const payableInvoices = invoices.filter((invoice) => {
    const queued = pendingPayments.filter((payment) => payment.invoiceId === invoice.id).reduce((sum, payment) => sum + payment.amount, 0);
    return !['DRAFT', 'VOID'].includes(invoice.status) &&
      Number(invoice.total) - Number(invoice.paidAmount) - Number(invoice.creditedAmount) - queued > 0;
  });
  const invoiceSearchTerm = invoiceSearch.trim().toLowerCase();
  const matchingPaymentInvoices = invoices.filter((invoice) =>
    !invoiceSearchTerm ||
    invoice.id === paymentInvoiceId ||
    `${invoice.number} ${invoice.customer.displayName} ${invoice.customer.companyName ?? ''} ${invoice.customer.email ?? ''}`
      .toLowerCase()
      .includes(invoiceSearchTerm),
  );
  const visiblePaymentInvoices = matchingPaymentInvoices.filter((invoice) =>
    payableInvoices.some((payable) => payable.id === invoice.id),
  );
  const selectedPaymentInvoice = payableInvoices.find((invoice) => invoice.id === paymentInvoiceId);
  const queuedForSelectedInvoice = selectedPaymentInvoice
    ? pendingPayments.filter((payment) => payment.invoiceId === selectedPaymentInvoice.id).reduce((sum, payment) => sum + payment.amount, 0)
    : 0;
  const selectedOutstanding = selectedPaymentInvoice
    ? Math.max(0, Number(selectedPaymentInvoice.total) - Number(selectedPaymentInvoice.paidAmount) - Number(selectedPaymentInvoice.creditedAmount) - queuedForSelectedInvoice)
    : 0;
  return (
    <Modal
      open={open}
      onClose={close}
      wide={document}
      title={
        selected
          ? `Edit ${selected.displayName}`
          : view === 'customers'
            ? 'Add customer'
            : view === 'quotations'
              ? 'Create quotation'
              : view === 'invoices'
                ? 'Create invoice'
                : view === 'credit-notes'
                  ? 'Create credit note'
                  : 'Record payment'
      }
      footer={
        <>
          {busy && view === 'invoices' && (
            <span className="invoice-send-progress" role="status" aria-live="polite">
              <LoaderCircle className="invoice-send-spinner" size={17} aria-hidden="true" />
              Sending invoice and statement…
            </span>
          )}
          <button className="button button--secondary" disabled={busy} onClick={close}>
            Cancel
          </button>
          {view === 'quotations' || view === 'invoices' ? (
            <>
              <button
                className="button button--secondary"
                disabled={busy}
                form="sales-form"
                type="submit"
                name="intent"
                value="draft"
                onClick={() => {
                  const statusField = window.document
                    .getElementById('sales-form')
                    ?.querySelector<HTMLSelectElement>('select[name="status"]');
                  if (statusField) statusField.value = 'DRAFT';
                }}
              >
                {busy ? 'Saving…' : 'Save as Draft'}
              </button>
              <button
                className="button"
                disabled={busy}
                form="sales-form"
                type="submit"
                name="intent"
                value="send"
                onClick={() => {
                  const statusField = window.document
                    .getElementById('sales-form')
                    ?.querySelector<HTMLSelectElement>('select[name="status"]');
                  if (statusField) statusField.value = 'SENT';
                }}
              >
                {busy ? 'Sending…' : view === 'invoices' ? 'Save & Send Invoice + Statement' : 'Save & Send to Customer'}
              </button>
            </>
          ) : (
            <button className="button" disabled={busy} form="sales-form" type="submit">
              {busy ? 'Saving…' : 'Save'}
            </button>
          )}
        </>
      }
    >
      <form
        id="sales-form"
        className="form-grid"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          if (paymentForm && !paymentInvoiceId) {
            setPaymentInvoiceValidationError('Choose an invoice from the dropdown.');
            setPaymentInvoiceDropdownOpen(true);
            return;
          }
          const f = new FormData(e.currentTarget),
            get = (n: string) => String(f.get(n) || '');
          const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
          const intent = submitter?.value === 'send' ? 'send' : 'draft';
          const selectedTaxedProduct = selectedProductIds.some((id) =>
            invoiceProducts.some((product) => product.id === id && Boolean(product.taxRateId)),
          );
          if (document && selectedTaxedProduct && !taxRatesReady) {
            setCreditCheckMessage('Wait for date-effective tax rates to load before saving an invoice with a configured product tax.');
            return;
          }
          if (document && productTaxMessage) {
            setCreditCheckMessage(productTaxMessage);
            return;
          }
          setCreditCheckMessage('');
          if (document && intent === 'send') {
            const customerField = e.currentTarget.querySelector<HTMLSelectElement>('select[name="customerId"]');
            const selectedCustomer = customers.find((customer) => customer.id === get('customerId'));
            if (!selectedCustomer?.email) {
              customerField?.setCustomValidity('Add an email address to this customer before sending.');
              customerField?.reportValidity();
              return;
            }
          }
          if (view === 'customers' && canEditCreditLimit)
            if (selected && (get('creditFacility') === 'CASH_ONLY' ? 0 : Number(get('creditLimit') || 0)) !== Number(selected.creditLimit ?? 0) && !get('creditLimitReason').trim()) {
              const reasonField = e.currentTarget.querySelector<HTMLInputElement>('input[name="creditLimitReason"]');
              reasonField?.setCustomValidity('Enter a reason for changing the credit limit.');
              reasonField?.reportValidity();
              return;
            }
          if (view === 'customers' && canEditCreditLimit && get('creditFacility') === 'CREDIT' && Number(get('creditLimit')) <= 0) {
            const limitField = e.currentTarget.querySelector<HTMLInputElement>('input[name="creditLimit"]');
            limitField?.setCustomValidity('Enter a positive approved limit or choose cash-only.');
            limitField?.reportValidity();
            return;
          }
          if (view === 'customers') {
            const requestedCreditLimit = canEditCreditLimit
              ? (get('creditFacility') === 'CASH_ONLY' ? 0 : Number(get('creditLimit')))
              : Number(selected?.creditLimit ?? 0);
            submit({
              name: get('name'),
              displayName: get('displayName'),
              email: get('email') || undefined,
              phone: get('phone') || undefined,
              companyName: get('companyName') || undefined,
              billingAddress: get('billingAddress') || undefined,
              paymentTermsDays: Number(get('paymentTermsDays') || 30),
              ...(canEditCreditLimit &&
                (!selected || requestedCreditLimit !== Number(selected.creditLimit ?? 0))
                ? { creditLimit: requestedCreditLimit }
                : {}),
              ...(get('creditLimitReason').trim() ? { creditLimitReason: get('creditLimitReason').trim() } : {}),
            });
          } else if (document)
            submit({
              customerId: get('customerId'),
              ...(view === 'invoices' ? { number: get('number') } : {}),
              ...(view === 'invoices' && get('projectId') ? { projectId: get('projectId') } : {}),
              currency: getDefaultCurrency(),
              issueDate: get('issueDate'),
              ...(view === 'quotations'
                ? { expiryDate: get('dueDate'), status: get('status') }
                : {
                    dueDate: get('dueDate'),
                    paymentTerms: get('paymentTerms'),
                    paymentTermsDays: Number(get('paymentTermsDays')),
                    shippingAddress: get('shippingAddress') || undefined,
                    shippingAmount: Number(get('shippingAmount')),
                  }),
              items: invoiceLineItems.map((item) => ({
                ...item,
                quantity: Number(item.quantity),
                unitPrice: Number(item.unitPrice),
                taxRateId: item.taxRateId || undefined,
                taxRateVersion: item.taxRateVersion ? Number(item.taxRateVersion) : undefined,
                taxRate: Number(item.taxRate),
                taxName: item.taxName,
              })),
              notes: get('notes') || undefined,
            }, intent);
          else if (view === 'credit-notes')
            submit({
              invoiceId: get('invoiceId'),
              number: get('number'),
              amount: Number(get('amount')),
              issueDate: get('date'),
              reason: get('reason'),
            });
          else
            submit({
              invoiceId: get('invoiceId'),
              reference: get('reference'),
              amount: Number(get('amount')),
              paymentDate: get('date'),
              method: get('method'),
              notes: get('notes') || undefined,
            });
        }}
      >
        {(creditCheckMessage || error) && (
          <p ref={saveErrorRef} className="form-error full" role="alert" tabIndex={-1}>
            {creditCheckMessage || error}
          </p>
        )}
        {view === 'customers' ? (
          <>
            <label>
              Name
              <input name="name" required defaultValue={selected?.name ?? selected?.displayName} />
            </label>
            <label className="full">
              Display name
              <input name="displayName" required defaultValue={selected?.displayName} />
            </label>
            <label>
              Company
              <input name="companyName" defaultValue={selected?.companyName} />
            </label>
            <label>
              Email
              <input name="email" type="email" defaultValue={selected?.email} />
            </label>
            <PaymentTermsField
              key={selected?.id ?? 'new-customer'}
              name="paymentTermsDays"
              value={selected?.paymentTermsDays ?? 30}
              title="Customer payment terms"
            />
            <label>
              Phone
              <input name="phone" defaultValue={selected?.phone} />
            </label>
            <label>
              Credit access
              <select
                name="creditFacility"
                value={creditFacility}
                onChange={(event) => setCreditFacility(event.target.value as 'CASH_ONLY' | 'CREDIT')}
                disabled={!canEditCreditLimit}
              >
                <option value="CASH_ONLY">Cash-only — no credit facility</option>
                <option value="CREDIT">Approved credit facility</option>
              </select>
              {canEditCreditLimit && creditFacility === 'CASH_ONLY' && (
                <small className="credit-limit-edit-hint">
                  Select “Approved credit facility” to enable the limit field. A reason is required when saving the change.
                </small>
              )}
            </label>
            <label>
              Approved credit limit ({getDefaultCurrency()})
              <input
                name="creditLimit"
                type="number"
                min={creditFacility === 'CREDIT' ? '0.0001' : '0'}
                step="0.0001"
                required={creditFacility === 'CREDIT'}
                disabled={!canEditCreditLimit || creditFacility === 'CASH_ONLY'}
                defaultValue={selected?.creditLimit ?? '0'}
                onChange={(event) => event.currentTarget.setCustomValidity('')}
              />
              <small>{creditFacility === 'CASH_ONLY' ? 'Credit transactions will be blocked unless an authorized exception is approved.' : 'Credit transactions are limited to this approved amount.'}</small>
              {!canEditCreditLimit && <small>You do not have permission to change this customer credit facility.</small>}
            </label>
            <label>
              {selected ? 'Credit limit adjustment reason' : 'Initial credit limit reason'} <small>{selected ? 'Required when changed' : 'Optional'}</small>
              <input name="creditLimitReason" maxLength={1000} disabled={!canEditCreditLimit} onChange={(event) => event.currentTarget.setCustomValidity('')} placeholder="Reason for setting or changing the limit" />
            </label>
            <label className="full">
              <span className="field-label">
                <MapPin size={14} /> Address <small>Optional</small>
              </span>
              <textarea
                name="billingAddress"
                rows={2}
                placeholder="Street, city, state"
                defaultValue={selected?.billingAddress}
              />
            </label>
          </>
        ) : (
          <>
            <label className="full">
              {document ? 'Customer Name' : 'Invoice Number'}
              {paymentForm && (
                <div
                  className="payment-invoice-picker"
                  onBlur={(event) => {
                    const nextTarget = event.relatedTarget;
                    if (!(nextTarget instanceof Node) || !event.currentTarget.contains(nextTarget))
                      setPaymentInvoiceDropdownOpen(false);
                  }}
                >
                  <button
                    className={`payment-invoice-picker__trigger ${paymentInvoiceValidationError ? 'has-error' : ''}`}
                    type="button"
                    aria-haspopup="listbox"
                    aria-expanded={paymentInvoiceDropdownOpen}
                    onClick={() => {
                      setPaymentInvoiceDropdownOpen((current) => !current);
                      setInvoiceSearch('');
                    }}
                  >
                    <span>
                      {selectedPaymentInvoice
                        ? `${selectedPaymentInvoice.number} — ${selectedPaymentInvoice.customer.displayName}`
                        : 'Select an invoice number'}
                    </span>
                    <ChevronDown size={17} aria-hidden="true" />
                  </button>
                  {paymentInvoiceDropdownOpen && (
                    <div className="payment-invoice-picker__dropdown">
                      <input
                        ref={paymentInvoiceSearchRef}
                        className="payment-invoice-search"
                        type="search"
                        aria-label="Search invoices by number or customer"
                        placeholder="Search invoice number or customer"
                        value={invoiceSearch}
                        onChange={(event) => setInvoiceSearch(event.target.value)}
                      />
                      <div className="payment-invoice-picker__options" role="listbox" aria-label="Invoices">
                        {matchingPaymentInvoices.map((invoice) => {
                          const payable = payableInvoices.some((item) => item.id === invoice.id);
                          const queued = pendingPayments
                            .filter((payment) => payment.invoiceId === invoice.id)
                            .reduce((sum, payment) => sum + payment.amount, 0);
                          const outstanding = Math.max(
                            0,
                            Number(invoice.total) - Number(invoice.paidAmount) - Number(invoice.creditedAmount) - queued,
                          );
                          const unavailableReason = ['DRAFT', 'VOID'].includes(invoice.status)
                            ? invoiceStatusLabel(invoice).replaceAll('_', ' ').toLowerCase()
                            : 'No balance due';
                          return (
                            <button
                              key={invoice.id}
                              type="button"
                              role="option"
                              aria-selected={paymentInvoiceId === invoice.id}
                              disabled={!payable}
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => {
                                setPaymentInvoiceId(invoice.id);
                                setPaymentAmount('');
                                setInvoiceSearch('');
                                setPaymentInvoiceValidationError('');
                                setPaymentInvoiceDropdownOpen(false);
                              }}
                            >
                              <span>{invoice.number} — {invoice.customer.displayName}</span>
                              <small>{payable ? `${cash(String(outstanding), invoice.currency)} due` : unavailableReason}</small>
                            </button>
                          );
                        })}
                        {!matchingPaymentInvoices.length && (
                          <p>{invoices.length ? 'No invoices match this search.' : 'There are no invoices available.'}</p>
                        )}
                      </div>
                    </div>
                  )}
                  {paymentInvoiceValidationError && (
                    <small className="field-hint is-error" role="alert">{paymentInvoiceValidationError}</small>
                  )}
                </div>
              )}
              <select
                name={document ? 'customerId' : 'invoiceId'}
                required={!paymentForm}
                hidden={paymentForm}
                value={document ? customerSelect : paymentForm ? paymentInvoiceId : undefined}
                defaultValue={document || paymentForm ? undefined : ''}
                onChange={(event) => {
                  if (document) {
                    setCustomerSelect(event.target.value);
                    setInvoiceTerms(null);
                  }
                  if (paymentForm) {
                    setPaymentInvoiceId(event.target.value);
                    setPaymentAmount('');
                  }
                  event.currentTarget.setCustomValidity('');
                }}
              >
                <option value="" disabled>
                  {document ? 'Select a customer name' : 'Select an invoice number'}
                </option>
                {(document ? customers : paymentForm ? matchingPaymentInvoices : invoices).map((x) => (
                  <option
                    key={x.id}
                    value={x.id}
                    disabled={paymentForm && !payableInvoices.some((invoice) => invoice.id === x.id)}
                  >
                    {'displayName' in x ? x.displayName : `${x.number} — ${x.customer.displayName}`}
                  </option>
                ))}
              </select>
              {paymentForm && (
                <>
                  {!invoices.length && <small className="field-hint">There are no invoices available.</small>}
                  {!!invoices.length && !payableInvoices.length && !invoiceSearchTerm && (
                    <small className="field-hint">No invoices currently have a balance due. Matching invoices appear as unavailable.</small>
                  )}
                  {!!invoiceSearchTerm && !matchingPaymentInvoices.length && (
                    <small className="field-hint">No invoices match this search.</small>
                  )}
                  {!!invoiceSearchTerm && !!matchingPaymentInvoices.length && !visiblePaymentInvoices.length && (
                    <small className="field-hint">Matching invoices have no balance due and cannot receive another payment.</small>
                  )}
                </>
              )}
              {view === 'invoices' && customers.length === 0 && (
                <small className="field-hint">Add a customer with a name before creating an invoice.</small>
              )}
            </label>
            {view === 'invoices' && creditStatus && (() => {
              const shipping = Number(shippingPreview || 0);
              const limit = Number(creditStatus.creditLimit);
              const outstanding = Number(creditStatus.outstandingBalance);
              const invoiceAmount = quotationTotal + shipping;
              const projectedOutstanding = outstanding + invoiceAmount;
              const exceeds = projectedOutstanding > limit;
              const overLimitBy = Math.max(0, projectedOutstanding - limit);
              return <div className="field-hint full invoice-credit-summary" role="status">
                <strong>Customer credit limit (informational)</strong>
                <span>Approved limit: {cash(String(limit), creditStatus.currency)}</span>
                <span>Current outstanding: {cash(String(outstanding), creditStatus.currency)}</span>
                <span>This invoice including shipping: {cash(String(invoiceAmount), creditStatus.currency)}</span>
                <span>Projected outstanding after invoice: {cash(String(projectedOutstanding), creditStatus.currency)}</span>
                {exceeds
                  ? <span>Projected exposure is {cash(String(overLimitBy), creditStatus.currency)} above this limit. This does not prevent sending the invoice; the limit applies to credit transactions.</span>
                  : <span>Available credit after this invoice: {cash(String(Math.max(0, limit - projectedOutstanding)), creditStatus.currency)}.</span>}
              </div>;
            })()}
            {view === 'invoices' && creditStatusError && <p className="field-hint full">Customer credit balance could not be verified. This does not block invoice delivery.</p>}
            {document && (
              <>
                {view === 'quotations' && (
                  <div className="quotation-section-title full">
                    <h3>Quotation</h3>
                    <p>Set the status and details that will appear on the customer quotation.</p>
                  </div>
                )}
                {view === 'invoices' && (
                  <div className="quotation-section-title full">
                    <h3>Invoice</h3>
                  <p>Choose a customer and enter the invoice billing details.</p>
                  </div>
                )}
                {view === 'invoices' && (
                  <label className="full">
                    Project (optional)
                    <select name="projectId" defaultValue="">
                      <option value="">General business invoice</option>
                      {projects.map((project) => <option key={project.id} value={project.id}>{project.code} · {project.name}</option>)}
                    </select>
                    <small className="field-hint">Payments against this invoice count as project receipts. Project invoices must use your organization’s base currency.</small>
                  </label>
                )}
                <label>
                  Number
                  <input
                    value={invoiceNumber}
                    readOnly
                    aria-label={`Automatically generated ${view === 'invoices' ? 'invoice' : 'quotation'} number`}
                  />
                </label>
                {view === 'quotations' && (
                  <label>
                    Status
                    <select name="status" defaultValue="DRAFT">
                      <option value="DRAFT">Draft</option>
                      <option value="SENT">Sent</option>
                    </select>
                  </label>
                )}
                <label>
                  {view === 'quotations' ? 'Date' : 'Issue date'}
                  <input
                    name="issueDate"
                    type="date"
                    required
                    value={view === 'invoices' ? invoiceIssueDate : undefined}
                    defaultValue={view === 'quotations' ? todayDateInput() : undefined}
                    onChange={view === 'invoices' ? (event) => setInvoiceIssueDate(event.target.value) : undefined}
                  />
                </label>
                <label>
                  {view === 'quotations' ? 'Expiry' : 'Due'} date
                  <input
                    name="dueDate"
                    type="date"
                    required
                    value={view === 'invoices' ? invoiceDuePreview : undefined}
                    readOnly={view === 'invoices'}
                  />
                  {view === 'invoices' && <small className="field-hint">Calculated from the selected payment terms using calendar days.</small>}
                </label>
                {view === 'invoices' && (
                  <InvoicePaymentTermsField value={selectedInvoiceTerms} onChange={setInvoiceTerms} />
                )}
                <div className="invoice-line-editor full">
                  <div className="invoice-line-editor__heading">
                    <span>{view === 'invoices' ? 'Invoice' : 'Quotation'} items</span>
                    <small>Add as many line items as needed.</small>
                  </div>
                  {isWorkingOffline() && !invoiceTaxRates.length && <div className="banking-alert" role="status">No configured tax rates are saved on this device. No-tax, tax-exempt, and zero-rated treatments remain available; reconnect and refresh the offline workspace to use configured rates.</div>}
                  {taxRateLoadError && <div className="banking-alert" role="alert">{taxRateLoadError}</div>}
                  {invoiceProductsLoadError && <div className="banking-alert" role="alert">{invoiceProductsLoadError} You can still enter line items manually.</div>}
                  {productTaxMessage && <div className="banking-alert" role="alert">{productTaxMessage}</div>}
                  {invoiceLineItems.map((item, index) => (
                    <div className={`invoice-line-editor__row ${view === 'quotations' ? 'quotation-item-row' : ''}`} key={index}>
                      <label>
                        Saved product or service
                        <select
                          aria-label={`Select saved product or service for item ${index + 1}`}
                          value={selectedProductIds[index] ?? ''}
                          onChange={(event) => selectInvoiceProduct(index, event.target.value)}
                        >
                          <option value="">Manual line item</option>
                          {invoiceProducts.map((product) => (
                            <option key={product.id} value={product.id}>
                              {product.name} · {product.sku} · {cash(product.salePrice)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        {view === 'quotations' ? 'Item Name' : 'Name'}
                        <input
                          required
                          value={item.name}
                          onChange={(event) => updateLine(index, 'name', event.target.value)}
                        />
                      </label>
                      <label>
                        {view === 'quotations' ? 'Item Details' : 'Line description'}
                        <input
                          required
                          value={item.description}
                          onChange={(event) => updateLine(index, 'description', event.target.value)}
                        />
                      </label>
                      <label>
                        {view === 'quotations' ? 'Qty' : 'Quantity'}
                        <input
                          required
                          type="number"
                          min=".0001"
                          step=".0001"
                          value={item.quantity}
                          onChange={(event) => updateLine(index, 'quantity', event.target.value)}
                        />
                      </label>
                      <label>
                        {view === 'quotations' ? 'Rate' : 'Unit price'}
                        <input
                          required
                          type="number"
                          min="0"
                          step=".01"
                          value={item.unitPrice}
                          onChange={(event) => updateLine(index, 'unitPrice', event.target.value)}
                        />
                      </label>
                      <label>
                        Tax treatment
                        <select
                          value={item.taxRateId || (item.taxName === 'Tax-exempt' ? '__TAX_EXEMPT__' : item.taxName === 'Zero-rated' ? '__ZERO_RATED__' : '')}
                          onChange={(event) => {
                            const treatment = event.target.value;
                            const rate = invoiceTaxRates.find((option) => option.id === treatment);
                            const specialName = treatment === '__TAX_EXEMPT__'
                              ? 'Tax-exempt'
                              : treatment === '__ZERO_RATED__' ? 'Zero-rated' : undefined;
                            setLineItems((items) => items.map((row, rowIndex) => rowIndex === index
                              ? { ...row, taxRateId: rate?.id ?? '', taxRateVersion: rate ? String(rate.version) : '', taxRate: rate?.rate ?? '0', taxName: rate?.name ?? specialName ?? 'No tax' }
                              : row));
                            setSelectedProductIds((ids) => ids.map((id, rowIndex) => rowIndex === index ? '' : id));
                          }}
                        >
                          <option value="">No tax applied (0%)</option>
                          <option value="__TAX_EXEMPT__">Tax-exempt (0%)</option>
                          <option value="__ZERO_RATED__">Zero-rated (0%)</option>
                          {invoiceTaxRates.map((rate) => <option key={rate.id} value={rate.id}>{rate.name} · {rate.rate}%{rate.isDefault ? ' · Default' : ''}</option>)}
                        </select>
                      </label>
                      <label>
                        Line total
                        <input readOnly value={cash(String(Number(item.quantity || 0) * Number(item.unitPrice || 0)))} aria-label={`Line total for item ${index + 1}`} />
                      </label>
                      <label>
                        Tax amount
                        <input readOnly value={cash(String(Math.round((Number(item.quantity || 0) * Number(item.unitPrice || 0) * Number(item.taxRate || 0) / 100 + Number.EPSILON) * 10000) / 10000))} aria-label={`Tax amount for item ${index + 1}`} />
                      </label>
                      <label>
                        Total including tax
                        <input readOnly value={cash(String(Number(item.quantity || 0) * Number(item.unitPrice || 0) + Math.round((Number(item.quantity || 0) * Number(item.unitPrice || 0) * Number(item.taxRate || 0) / 100 + Number.EPSILON) * 10000) / 10000))} aria-label={`Total for item ${index + 1}`} />
                      </label>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`Remove item ${index + 1}`}
                        disabled={lineItems.length === 1}
                        onClick={() => {
                          setLineItems((items) =>
                            items.filter((_, itemIndex) => itemIndex !== index),
                          );
                          setSelectedProductIds((ids) => ids.filter((_, itemIndex) => itemIndex !== index));
                        }}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="invoice-line-editor__add"
                    onClick={() => {
                      setLineItems((items) => [
                        ...items,
                        (() => {
                          const defaultRate = invoiceTaxRates.find((rate) => rate.isDefault);
                          return {
                            name: '', description: '', quantity: '', unitPrice: '',
                            taxRateId: defaultRate?.id ?? '',
                            taxRateVersion: defaultRate ? String(defaultRate.version) : '',
                            taxRate: defaultRate?.rate ?? '0',
                            taxName: defaultRate?.name ?? 'No tax',
                          };
                        })(),
                      ]);
                      setSelectedProductIds((ids) => [...ids, '']);
                    }}
                  >
                    <Plus size={16} /> Add another item
                  </button>
                </div>
                {document && (
                <div className="quotation-total-card">
                    <small>{view === 'invoices' ? 'Invoice calculation' : 'Quotation calculation'}</small>
                    <span>Sales value before tax <b>{cash(String(taxableSubtotal))}</b></span>
                    <span>Tax <b>{cash(String(quotationTax))}</b></span>
                    {view === 'invoices' && <span>Shipping <b>{cash(shippingPreview)}</b></span>}
                    <strong>Total including tax{view === 'invoices' ? ' and shipping' : ''} <b>{cash(String(quotationTotal + (view === 'invoices' ? Number(shippingPreview || 0) : 0)))}</b></strong>
                  </div>
                )}
                {view === 'invoices' && (
                  <>
                    <label>
                      Shipping amount
                      <input
                        name="shippingAmount"
                        type="number"
                        min="0"
                        step=".01"
                        value={shippingPreview}
                        onChange={(event) => setShippingPreview(event.target.value)}
                      />
                    </label>
                    <label className="full">
                      Shipping address <small>Optional — billing address is used by default</small>
                      <textarea name="shippingAddress" rows={2} placeholder="Delivery address" />
                    </label>
                  </>
                )}
                <label className="full">
                  {view === 'quotations' ? 'Terms & Conditions' : 'Customer message'} <small>Optional</small>
                  <textarea
                    name="notes"
                    rows={3}
                    placeholder={view === 'quotations' ? 'Enter the terms and conditions for this quotation.' : 'Thank you for your business. Please remit this invoice by the due date.'}
                  />
                </label>
              </>
            )}
            {!document && (
              <>
                {paymentForm && selectedPaymentInvoice && (
                  <section className="payment-invoice-summary full" aria-live="polite">
                    <header>
                      <div><small>Selected invoice</small><strong>{selectedPaymentInvoice.number}</strong></div>
                      <span>{invoiceStatusLabel(selectedPaymentInvoice).replaceAll('_', ' ')}</span>
                    </header>
                    <div className="payment-invoice-summary__customer">
                      <strong>{selectedPaymentInvoice.customer.displayName}</strong>
                      {selectedPaymentInvoice.customer.companyName && <span>{selectedPaymentInvoice.customer.companyName}</span>}
                      {selectedPaymentInvoice.customer.email && <span>{selectedPaymentInvoice.customer.email}</span>}
                    </div>
                    <div className="payment-invoice-summary__amounts">
                      <span>Invoice total <b>{cash(selectedPaymentInvoice.total, selectedPaymentInvoice.currency)}</b></span>
                      <span>Paid to date <b>{cash(selectedPaymentInvoice.paidAmount, selectedPaymentInvoice.currency)}</b></span>
                      {Number(selectedPaymentInvoice.creditedAmount) > 0 && <span>Credits applied <b>{cash(selectedPaymentInvoice.creditedAmount, selectedPaymentInvoice.currency)}</b></span>}
                      <span>Outstanding <b>{cash(String(selectedOutstanding), selectedPaymentInvoice.currency)}</b></span>
                      {paymentAmount && Number(paymentAmount) > 0 && Number(paymentAmount) <= selectedOutstanding && (
                        <span>Balance after payment <b>{cash(String(selectedOutstanding - Number(paymentAmount)), selectedPaymentInvoice.currency)}</b></span>
                      )}
                    </div>
                  </section>
                )}
                {paymentForm && selectedPaymentInvoice && (
                  <label key={selectedPaymentInvoice.id} className="payment-invoice-confirmation full">
                    <input type="checkbox" name="confirmInvoiceAllocation" required />
                    <span>I confirm this payment belongs to invoice <strong>{selectedPaymentInvoice.number}</strong> for <strong>{selectedPaymentInvoice.customer.displayName}</strong>.</span>
                  </label>
                )}
                <label>
                  {view === 'credit-notes' ? 'Credit note number' : 'Reference'}
                  <input name={view === 'credit-notes' ? 'number' : 'reference'} required />
                </label>
                <label>
                  Amount
                  <input
                    name="amount"
                    type="number"
                    min=".01"
                    step=".01"
                    max={paymentForm && selectedPaymentInvoice ? selectedOutstanding : undefined}
                    required
                    value={paymentForm ? paymentAmount : undefined}
                    onChange={paymentForm ? (event) => setPaymentAmount(event.target.value) : undefined}
                  />
                </label>
                <label>
                  Date
                  <input name="date" type="date" required />
                </label>
                {view === 'credit-notes' ? (
                  <label className="full">
                    Reason
                    <input name="reason" required />
                  </label>
                ) : (
                  <label>
                    Method
                    <select name="method">
                      <option>Bank transfer</option>
                      <option>Cash</option>
                      <option>Card</option>
                      <option>Cheque</option>
                    </select>
                  </label>
                )}
              </>
            )}
          </>
        )}
      </form>
    </Modal>
  );
}
