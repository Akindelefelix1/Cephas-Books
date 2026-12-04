import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type FormEvent,
  type SetStateAction,
} from 'react';
import { Archive, Download, Eye, EyeOff, MoreHorizontal, Plus, Upload } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { RowActionsMenu } from '@/components/ui/RowActionsMenu';
import { ConfirmModal, type Confirmation } from '@/components/ui/ConfirmModal';
import { StatsGrid } from '@/components/ui/StatsGrid';
import { LoadingState } from '@/components/ui/LoadingState';
import { ApiError } from '@/services/auth';
import { getDefaultCurrency } from '@/utils/currency';
import { formatBusinessDate, formatBusinessDateTime } from '@/utils/financial-configuration';
import {
  bankingApi,
  type BankAccount,
  type BankTransactionImport,
  type BankingSummary,
  type BankTransaction,
  type ReconciliationStatus,
  type TransactionFilters,
} from '@/services/banking';
import { confirmAction, downloadText } from '@/utils/actions';
import {
  guessBankCsvMapping,
  MAX_BANK_IMPORT_FILE_SIZE,
  parseBankCsv,
  previewBankCsv,
  type BankCsvMapping,
  type ParsedBankCsv,
} from '@/utils/bank-csv';

type View = 'banking' | 'transactions' | 'reconciliation';
const money = (value: string | number, currency = 'NGN') =>
  new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 2 }).format(
    Number(value),
  );
const date = (value: string) => formatBusinessDate(value);
const todayDateInputValue = () => {
  const today = new Date();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const day = String(today.getDate()).padStart(2, '0');
  return `${today.getFullYear()}-${month}-${day}`;
};
const errorMessage = (error: unknown) =>
  error instanceof ApiError || error instanceof Error ? error.message : 'Something went wrong.';
const isQueuedOffline = (result: unknown): result is { queuedOffline: true } =>
  typeof result === 'object' &&
  result !== null &&
  'queuedOffline' in result &&
  result.queuedOffline === true;

export function BankingPage({ view = 'banking', role }: { view?: View; role: string }) {
  const canManage = ['OWNER', 'ADMIN', 'ACCOUNTANT', 'FINANCE_MANAGER'].includes(role);
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [summary, setSummary] = useState<BankingSummary | null>(null);
  const [transactions, setTransactions] = useState<BankTransaction[]>([]);
  const [reversals, setReversals] = useState<BankTransaction[]>([]);
  const [meta, setMeta] = useState({ page: 1, limit: 15, total: 0, pages: 1 });
  const [filters, setFilters] = useState<TransactionFilters>({
    page: 1,
    limit: 15,
    ...(view === 'reconciliation' ? { status: 'UNRECONCILED' } : {}),
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [modal, setModal] = useState<
    'account' | 'transaction' | 'transfer' | 'import' | 'edit' | null
  >(null);
  const [selected, setSelected] = useState<BankAccount | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextAccounts, nextSummary, nextTransactions, nextReversals] = await Promise.all([
        view === 'banking' || canManage ? bankingApi.accounts(true) : Promise.resolve([]),
        view === 'banking' ? bankingApi.summary() : Promise.resolve(null),
        view === 'banking'
          ? Promise.resolve({ data: [], meta: { page: 1, limit: 15, total: 0, pages: 1 } })
          : bankingApi.transactions(filters),
        view === 'transactions' ? bankingApi.reversalHistory() : Promise.resolve([]),
      ]);
      setAccounts(nextAccounts);
      setSummary(nextSummary);
      setTransactions(nextTransactions.data);
      setMeta(nextTransactions.meta);
      setReversals(nextReversals);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [canManage, filters, view]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  useEffect(() => {
    const openQuickCreate = (event?: Event) => {
      const requested =
        event instanceof CustomEvent
          ? String(event.detail)
          : sessionStorage.getItem('cephas:quick-create');
      if (requested !== 'transactions' || view !== 'transactions') return;
      sessionStorage.removeItem('cephas:quick-create');
      if (canManage) setModal('transaction');
    };
    openQuickCreate();
    window.addEventListener('cephas:quick-create', openQuickCreate);
    return () => window.removeEventListener('cephas:quick-create', openQuickCreate);
  }, [canManage, view]);

  const submit = async (
    operation: () => Promise<unknown>,
    message: string,
    queuedMessage = 'Your change is queued for sync and will be sent when you are back online.',
  ) => {
    setBusy(true);
    setError('');
    try {
      const result = await operation();
      setModal(null);
      confirmAction(isQueuedOffline(result) ? queuedMessage : message);
      await load();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const exportRows = async () => {
    setBusy(true);
    try {
      const result = await bankingApi.exportCsv(filters);
      downloadText(result.filename, result.csv);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const title =
    view === 'banking'
      ? 'Bank accounts'
      : view === 'transactions'
        ? 'Bank transactions'
        : 'Bank reconciliation';
  const description =
    view === 'banking'
      ? 'See cash across every account and manage your bank records.'
      : view === 'transactions'
        ? 'Track every cash movement across your accounts.'
        : 'Review and resolve unreconciled bank transactions.';
  const activeAccounts = accounts.filter((account) => account.isActive);
  const visibleAccounts = showArchived ? accounts : activeAccounts;

  return (
    <>
      <div className="page-header">
        <div>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
        <div className="page-header__actions">
          <button
            className="button button--secondary"
            disabled={busy}
            onClick={() => void exportRows()}
          >
            <Download size={17} /> Export CSV
          </button>
          {canManage && view === 'banking' && (
            <>
              <button
                className="button button--secondary"
                disabled={activeAccounts.length < 2}
                onClick={() => setModal('transfer')}
              >
                Transfer funds
              </button>
              <button className="button" onClick={() => setModal('account')}>
                <Plus size={17} /> Add bank account
              </button>
            </>
          )}
          {canManage && view === 'transactions' && (
            <>
              <button
                className="button button--secondary"
                disabled={activeAccounts.length < 2}
                onClick={() => setModal('transfer')}
              >
                Transfer funds
              </button>
              <button
                className="button"
                disabled={!activeAccounts.length}
                onClick={() => setModal('transaction')}
              >
                <Plus size={17} /> Add transaction
              </button>
            </>
          )}
          {canManage && view === 'reconciliation' && (
            <button
              className="button"
              disabled={!activeAccounts.length}
              onClick={() => setModal('import')}
            >
              <Upload size={17} /> Import statement
            </button>
          )}
        </div>
      </div>
      {error && (
        <div className="banking-alert" role="alert">
          {error}
          <button onClick={() => void load()}>Try again</button>
        </div>
      )}
      {loading ? (
        <LoadingState label="Loading banking data…" />
      ) : (
        <>
          {summary && (
            <StatsGrid
              stats={[
                {
                  label: `Total cash (${summary.baseCurrency})`,
                  value: money(summary.totalCash, summary.baseCurrency),
                  change:
                    summary.totalsByCurrency.length > 1
                      ? `${summary.totalsByCurrency.length} currencies tracked separately`
                      : `${activeAccounts.length} active account${activeAccounts.length === 1 ? '' : 's'}`,
                },
                {
                  label: 'Money in',
                  value: money(summary.moneyIn, summary.baseCurrency),
                  change: 'This month',
                  tone: 'positive',
                },
                {
                  label: 'Money out',
                  value: money(summary.moneyOut, summary.baseCurrency),
                  change: 'This month',
                },
                {
                  label: 'Unreconciled',
                  value: String(summary.unreconciledCount),
                  change: money(summary.unreconciledAmount, summary.baseCurrency),
                  tone: 'warning',
                },
              ]}
            />
          )}
          {view === 'banking' && (
            <>
              <div className="account-visibility">
                <div className="account-visibility__label">
                  <Archive size={16} aria-hidden="true" />
                  <div>
                    <strong>Account visibility</strong>
                    <span>
                      {showArchived ? 'Active and archived accounts' : 'Active accounts only'}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className={`archive-toggle ${showArchived ? 'is-active' : ''}`}
                  aria-pressed={showArchived}
                  onClick={() => setShowArchived((current) => !current)}
                >
                  {showArchived ? (
                    <EyeOff size={16} aria-hidden="true" />
                  ) : (
                    <Eye size={16} aria-hidden="true" />
                  )}
                  <span>{showArchived ? 'Hide archived' : 'Show archived'}</span>
                  <b>{visibleAccounts.length}</b>
                </button>
              </div>
              <div className="bank-accounts">
                {visibleAccounts.map((account, i) => (
                  <article
                    className={`bank-card ${account.isActive ? '' : 'is-archived'}`}
                    key={account.id}
                  >
                    <header>
                      <span className={`bank-logo bank-logo--${i % 3}`}>
                        {account.name.slice(0, 2)}
                      </span>
                      {canManage && (
                        <details className="bank-card__actions">
                          <summary
                            className="icon-button"
                            aria-label={`Actions for ${account.name}`}
                          >
                            <MoreHorizontal />
                          </summary>
                          <div className="bank-card__menu" role="menu">
                            {account.isActive ? (
                              <button
                                role="menuitem"
                                onClick={(event) => {
                                  event.currentTarget.closest('details')?.removeAttribute('open');
                                  setSelected(account);
                                  setModal('edit');
                                }}
                              >
                                Edit account
                              </button>
                            ) : (
                              <>
                                <button
                                  role="menuitem"
                                  onClick={(event) => {
                                    event.currentTarget.closest('details')?.removeAttribute('open');
                                    setConfirmation({
                                      title: 'Restore bank account?',
                                      message: `${account.name} will become available for transactions and payments again.`,
                                      confirmLabel: 'Restore account',
                                      onConfirm: () =>
                                        void submit(
                                          () =>
                                            bankingApi.updateAccount(account.id, {
                                              isActive: true,
                                            }),
                                          'Bank account restored',
                                        ).then((ok) => ok && setConfirmation(null)),
                                    });
                                  }}
                                >
                                  Restore
                                </button>
                                <button
                                  className="is-danger"
                                  role="menuitem"
                                  onClick={(event) => {
                                    event.currentTarget.closest('details')?.removeAttribute('open');
                                    setConfirmation({
                                      title: 'Permanently delete bank account?',
                                      message:
                                        'This cannot be undone. Accounts with any financial history are protected and cannot be deleted.',
                                      confirmLabel: 'Delete permanently',
                                      requireText: 'DELETE',
                                      onConfirm: () =>
                                        void submit(
                                          () => bankingApi.deleteAccount(account.id),
                                          'Bank account permanently deleted',
                                        ).then((ok) => ok && setConfirmation(null)),
                                    });
                                  }}
                                >
                                  Delete permanently
                                </button>
                              </>
                            )}
                          </div>
                        </details>
                      )}
                    </header>
                    <p>
                      {account.name}{' '}
                      <small>
                        {account.accountNumberLast4
                          ? `•••• ${account.accountNumberLast4}`
                          : account.accountType.replace('_', ' ')}
                      </small>
                    </p>
                    <strong>{money(account.currentBalance, account.currency)}</strong>
                    <span className="bank-card-footer">
                      <i className={account._count.transactions ? 'warning' : ''} />
                      {!account.isActive
                        ? 'Archived account'
                        : account._count.transactions
                          ? `${account._count.transactions} to reconcile`
                          : 'Up to date'}
                    </span>
                  </article>
                ))}
              </div>
            </>
          )}
          {view === 'banking' && !visibleAccounts.length && (
            <Empty
              text="No bank accounts yet. Add your first account to start tracking cash."
              action={canManage ? 'Add bank account' : undefined}
              onClick={canManage ? () => setModal('account') : undefined}
            />
          )}
          {view !== 'banking' && (
            <TransactionPanel
              accounts={accounts}
              rows={transactions}
              meta={meta}
              filters={filters}
              setFilters={setFilters}
              reconciliation={view === 'reconciliation'}
              canManage={canManage}
              onStatus={(id, status) => {
                const reconcile = status === 'RECONCILED';
                setError('');
                setConfirmation({
                  title: reconcile ? 'Reconcile transaction?' : 'Exclude transaction?',
                  message: reconcile
                    ? 'This transaction will be marked as reconciled and removed from the outstanding reconciliation queue.'
                    : 'This transaction will be excluded from reconciliation. Its financial value will remain in the account.',
                  confirmLabel: reconcile ? 'Reconcile transaction' : 'Exclude transaction',
                  onConfirm: () =>
                    void submit(
                      () => bankingApi.reconcile(id, status),
                      reconcile ? 'Transaction reconciled' : 'Transaction excluded',
                    ).then((ok) => ok && setConfirmation(null)),
                });
              }}
              onReverse={(id) => {
                setError('');
                setConfirmation({
                  title: 'Reverse transaction?',
                  message:
                    'The transaction will be marked reversed and the account balance recalculated. Enter a reason for the permanent audit history.',
                  confirmLabel: 'Reverse transaction',
                  input: {
                    label: 'Reason for reversal',
                    placeholder: 'Explain why this transaction is being reversed',
                    maxLength: 500,
                  },
                  onConfirm: (reason) =>
                    void submit(
                      () => bankingApi.reverseTransaction(id, reason || ''),
                      'Transaction reversed',
                    ).then((ok) => ok && setConfirmation(null)),
                });
              }}
            />
          )}
          {view === 'transactions' && <ReversalHistory rows={reversals} />}
        </>
      )}
      <AccountModal
        key={`${modal ?? 'closed'}:${selected?.id ?? 'new'}`}
        open={modal === 'account' || modal === 'edit'}
        account={modal === 'edit' ? selected : null}
        bankNames={accounts
          .map((account) => account.bankName)
          .filter((name): name is string => !!name)}
        defaultCurrency={summary?.baseCurrency || getDefaultCurrency()}
        busy={busy}
        error={error}
        onClose={() => setModal(null)}
        onArchive={() => {
          if (!selected) return;
          setModal(null);
          setConfirmation({
            title: 'Archive bank account?',
            message: `${selected.name} will be hidden from new transactions, transfers and payments. Its history and balance will remain available.`,
            confirmLabel: 'Archive account',
            onConfirm: () =>
              void submit(
                () => bankingApi.updateAccount(selected.id, { isActive: false }),
                'Bank account archived',
              ).then((ok) => ok && setConfirmation(null)),
          });
        }}
        onSubmit={(data) =>
          void submit(
            () =>
              selected && modal === 'edit'
                ? bankingApi.updateAccount(selected.id, {
                    name: data.name,
                    bankName: data.bankName,
                    accountType: data.accountType,
                    accountNumberLast4: data.accountNumberLast4,
                  })
                : bankingApi.createAccount(data),
            selected && modal === 'edit' ? 'Bank account updated' : 'Bank account added',
          )
        }
      />
      <TransactionModal
        open={modal === 'transaction'}
        accounts={activeAccounts}
        busy={busy}
        error={error}
        onClose={() => setModal(null)}
        onSubmit={(data) =>
          void submit(() => bankingApi.createTransactions(data), 'Transactions added')
        }
      />
      <TransferModal
        open={modal === 'transfer'}
        accounts={activeAccounts}
        busy={busy}
        error={error}
        onClose={() => setModal(null)}
        onSubmit={(data) => void submit(() => bankingApi.transfer(data), 'Funds transferred')}
      />
      {modal === 'import' && (
        <BankImportModal
          accounts={activeAccounts}
          busy={busy}
          error={error}
          onClose={() => setModal(null)}
          onImport={(accountId, transactions) =>
            void submit(
              () => bankingApi.importTransactions(accountId, transactions),
              'Bank transactions imported',
              'Bank transaction import queued for sync. It will be processed when you are back online.',
            )
          }
        />
      )}
      <ConfirmModal
        key={confirmation?.title}
        confirmation={confirmation}
        busy={busy}
        error={error}
        onClose={() => setConfirmation(null)}
      />
    </>
  );
}

function Empty({ text, action, onClick }: { text: string; action?: string; onClick?: () => void }) {
  return (
    <div className="banking-state">
      <strong>{text}</strong>
      {action && onClick && (
        <button className="button" onClick={onClick}>
          {action}
        </button>
      )}
    </div>
  );
}

function ReversalHistory({ rows }: { rows: BankTransaction[] }) {
  return (
    <section className="panel register-panel reversal-history">
      <header className="settings-heading">
        <div>
          <h2>Reversal history</h2>
          <p>A permanent audit trail of reversed bank transactions.</p>
        </div>
        <span className="banking-status">{rows.length} reversed</span>
      </header>
      <div className="data-table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Reversed</th>
              <th>Original date</th>
              <th>Name</th>
              <th>Account</th>
              <th>Description</th>
              <th>Reference</th>
              <th className="is-right">Amount</th>
              <th>Reversed by</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const actor = row.reversedBy;
              const actorName = actor
                ? [actor.firstName, actor.lastName].filter(Boolean).join(' ') || actor.email
                : 'System or unavailable user';
              return (
                <tr key={row.id}>
                  <td className="is-primary">
                    {row.reversedAt ? formatBusinessDateTime(row.reversedAt) : '—'}
                  </td>
                  <td>{date(row.transactionDate)}</td>
                  <td>{row.name || '—'}</td>
                  <td>{row.bankAccount.name}</td>
                  <td>{row.description}</td>
                  <td>{row.reference || '—'}</td>
                  <td className="is-right">{money(row.amount, row.bankAccount.currency)}</td>
                  <td>{actorName}</td>
                  <td className="reversal-reason">{row.reversalReason || 'No reason recorded'}</td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td className="table-empty" colSpan={9}>
                  No transactions have been reversed.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function TransactionPanel({
  accounts,
  rows,
  meta,
  filters,
  setFilters,
  reconciliation,
  onStatus,
  onReverse,
  canManage,
}: {
  accounts: BankAccount[];
  rows: BankTransaction[];
  meta: { page: number; pages: number; total: number };
  filters: TransactionFilters;
  setFilters: Dispatch<SetStateAction<TransactionFilters>>;
  reconciliation: boolean;
  onStatus: (id: string, status: ReconciliationStatus) => void;
  onReverse: (id: string) => void;
  canManage: boolean;
}) {
  const patch = (next: Partial<TransactionFilters>) =>
    setFilters((current) => ({ ...current, ...next, page: next.page ?? 1 }));
  return (
    <section className="panel register-panel">
      <div className="banking-filters">
        <input
          aria-label="Search transactions"
          placeholder="Search description or reference"
          value={filters.search ?? ''}
          onChange={(e) => patch({ search: e.target.value })}
        />
        <select
          aria-label="Filter by account"
          value={filters.accountId ?? ''}
          onChange={(e) => patch({ accountId: e.target.value })}
        >
          <option value="">All accounts</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        {!reconciliation && (
          <select
            aria-label="Filter by type"
            value={filters.type ?? ''}
            onChange={(e) => patch({ type: e.target.value as TransactionFilters['type'] })}
          >
            <option value="">Money in & out</option>
            <option value="MONEY_IN">Money in</option>
            <option value="MONEY_OUT">Money out</option>
          </select>
        )}
        <input
          aria-label="From date"
          type="date"
          value={filters.from ?? ''}
          onChange={(e) => patch({ from: e.target.value })}
        />
        <input
          aria-label="To date"
          type="date"
          value={filters.to ?? ''}
          onChange={(e) => patch({ to: e.target.value })}
        />
      </div>
      <div className="data-table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Name</th>
              <th>Account</th>
              <th>Description</th>
              <th>Reference / transfer ID</th>
              <th className="is-right">Money in</th>
              <th className="is-right">Money out</th>
              <th>Status</th>
              {canManage && <th>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className="is-primary">{date(row.transactionDate)}</td>
                <td>{row.transferGroupId ? 'Account transfer' : row.name || '—'}</td>
                <td>{row.bankAccount.name}</td>
                <td>{row.description}</td>
                <td>
                  {row.transferGroupId && (
                    <span
                      className="banking-transfer-id"
                      title={`Transfer group ${row.transferGroupId}`}
                    >
                      TRF-{row.transferGroupId.replaceAll('-', '').slice(0, 10).toUpperCase()}
                    </span>
                  )}
                  {row.reference && (
                    <small className="banking-transfer-reference">{row.reference}</small>
                  )}
                  {row.receiptUrl && (
                    <a
                      className="banking-transfer-reference"
                      href={row.receiptUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      View receipt
                    </a>
                  )}
                  {!row.transferGroupId && !row.reference && '—'}
                </td>
                <td className="is-right">
                  {row.type === 'MONEY_IN' ? money(row.amount, row.bankAccount.currency) : '—'}
                </td>
                <td className="is-right">
                  {row.type === 'MONEY_OUT' ? money(row.amount, row.bankAccount.currency) : '—'}
                </td>
                <td>
                  <span className="banking-status">{row.reconciliationStatus.toLowerCase()}</span>
                </td>
                {canManage && (
                  <td>
                    <div className="inline-actions"><RowActionsMenu title="Bank transaction actions" label="Open bank transaction actions">
                      {reconciliation ? (
                        <>
                          <button onClick={() => onStatus(row.id, 'RECONCILED')}>Reconcile</button>
                          <button onClick={() => onStatus(row.id, 'EXCLUDED')}>Exclude</button>
                        </>
                      ) : (
                        <button onClick={() => onReverse(row.id)}>Reverse</button>
                      )}
                    </RowActionsMenu></div>
                  </td>
                )}
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td className="table-empty" colSpan={canManage ? 9 : 8}>
                  {reconciliation
                    ? 'Everything is reconciled.'
                    : 'No transactions match these filters.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <div className="table-pagination">
          <p>
            Showing {rows.length} of {meta.total}
          </p>
          <div>
            <button disabled={meta.page <= 1} onClick={() => patch({ page: meta.page - 1 })}>
              Previous
            </button>
            <span>
              {meta.page} / {Math.max(1, meta.pages)}
            </span>
            <button
              disabled={meta.page >= meta.pages}
              onClick={() => patch({ page: meta.page + 1 })}
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

type AccountFormData = Parameters<typeof bankingApi.createAccount>[0];
const suggestedBanks = [
  'Access Bank',
  'Ecobank',
  'Fidelity Bank',
  'First Bank of Nigeria',
  'FCMB',
  'GTBank',
  'Jaiz Bank',
  'Keystone Bank',
  'Moniepoint',
  'OPay',
  'Polaris Bank',
  'Stanbic IBTC',
  'Sterling Bank',
  'UBA',
  'Union Bank',
  'Wema Bank',
  'Zenith Bank',
];
const suggestedCurrencies = [
  'AUD',
  'BRL',
  'CAD',
  'CHF',
  'CNY',
  'DKK',
  'EUR',
  'GBP',
  'GHS',
  'HKD',
  'IDR',
  'INR',
  'JPY',
  'KES',
  'KWD',
  'MAD',
  'MXN',
  'NGN',
  'NZD',
  'SAR',
  'SEK',
  'SGD',
  'TND',
  'TRY',
  'TZS',
  'UGX',
  'USD',
  'XAF',
  'XOF',
  'ZAR',
];

function AccountModal({
  open,
  account,
  bankNames,
  defaultCurrency,
  busy,
  error,
  onClose,
  onSubmit,
  onArchive,
}: {
  open: boolean;
  account: BankAccount | null;
  bankNames: string[];
  defaultCurrency: string;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (data: AccountFormData) => void;
  onArchive: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={account ? 'Edit bank account' : 'Add bank account'}
      subtitle="Account balances and transactions are securely stored in your organisation."
      footer={
        <>
          {account && (
            <button className="button button--danger" disabled={busy} onClick={onArchive}>
              Archive account
            </button>
          )}
          <button className="button button--secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button" disabled={busy} type="submit" form="account-form">
            {busy ? 'Saving…' : 'Save account'}
          </button>
        </>
      }
    >
      <form
        id="account-form"
        className="form-grid"
        autoComplete="off"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          onSubmit({
            name: String(f.get('name')).trim(),
            bankName: String(f.get('bankName')).trim() || undefined,
            accountType: String(f.get('accountType')) as AccountFormData['accountType'],
            accountNumberLast4: String(f.get('accountNumber')).slice(-4) || undefined,
            currency: String(f.get('currency')).trim().toUpperCase(),
            openingBalance: Number(f.get('openingBalance') ?? 0),
          });
        }}
      >
        <label className="full">
          Account name
          <input name="name" required maxLength={120} defaultValue={account?.name} />
        </label>
        <label>
          Bank name
          <input
            name="bankName"
            list="bank-name-suggestions"
            placeholder="Search or enter a bank name"
            maxLength={120}
            defaultValue={account?.bankName}
          />
          <datalist id="bank-name-suggestions">
            {[...new Set([...bankNames, ...suggestedBanks])].map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </label>
        <label>
          Account type
          <select name="accountType" defaultValue={account?.accountType ?? 'CURRENT'}>
            <option value="CURRENT">Current</option>
            <option value="SAVINGS">Savings</option>
            <option value="CASH">Cash</option>
            <option value="CREDIT_CARD">Credit card</option>
            <option value="OTHER">Other</option>
          </select>
        </label>
        <label>
          Account number
          <input
            name="accountNumber"
            inputMode="numeric"
            pattern="[0-9]*"
            minLength={4}
            maxLength={20}
            defaultValue={account?.accountNumberLast4}
          />
        </label>
        <label>
          Currency
          <input
            name="currency"
            list="bank-account-currencies"
            defaultValue={(account?.currency ?? defaultCurrency).toUpperCase()}
            readOnly={Boolean(account)}
            required={!account}
            minLength={3}
            maxLength={3}
            pattern="[A-Za-z]{3}"
            title="Enter a three-letter currency code, such as NGN or USD."
          />
          {!account && (
            <datalist id="bank-account-currencies">
              {suggestedCurrencies.map((currency) => (
                <option key={currency} value={currency} />
              ))}
            </datalist>
          )}
        </label>
        {account && (
          <small className="full">Currency cannot be changed after transactions are recorded.</small>
        )}
        {!account && (
          <label className="full">
            Opening balance
            <input name="openingBalance" type="number" step="0.01" defaultValue="0" required />
          </label>
        )}
        {error && <p className="form-error full">{error}</p>}
      </form>
    </Modal>
  );
}

function BankImportModal({
  accounts,
  busy,
  error,
  onClose,
  onImport,
}: {
  accounts: BankAccount[];
  busy: boolean;
  error: string;
  onClose: () => void;
  onImport: (accountId: string, transactions: BankTransactionImport[]) => void;
}) {
  const [accountId, setAccountId] = useState('');
  const [fileName, setFileName] = useState('');
  const [csv, setCsv] = useState<ParsedBankCsv | null>(null);
  const [mapping, setMapping] = useState<BankCsvMapping | null>(null);
  const [fileError, setFileError] = useState('');
  const readerRef = useRef<FileReader | null>(null);
  const preview = csv && mapping ? previewBankCsv(csv, mapping) : null;

  const readFile = (file: File | undefined) => {
    readerRef.current?.abort();
    readerRef.current = null;
    setCsv(null);
    setMapping(null);
    setFileError('');
    if (!file) {
      setFileName('');
      return;
    }
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setFileName('');
      setFileError('Choose a CSV file.');
      return;
    }
    if (file.size > MAX_BANK_IMPORT_FILE_SIZE) {
      setFileName('');
      setFileError('CSV files must be 2 MB or smaller.');
      return;
    }
    setFileName(file.name);
    const reader = new FileReader();
    readerRef.current = reader;
    reader.onerror = () => {
      if (readerRef.current === reader)
        setFileError('The selected CSV file could not be read. Try another file.');
    };
    reader.onload = () => {
      if (readerRef.current !== reader) return;
      if (typeof reader.result !== 'string') {
        setFileError('The selected file could not be decoded as text.');
        return;
      }
      try {
        const parsed = parseBankCsv(reader.result);
        setCsv(parsed);
        setMapping(guessBankCsvMapping(parsed.headers));
      } catch (readError) {
        setFileError(errorMessage(readError));
      }
    };
    reader.readAsText(file);
  };
  useEffect(() => () => readerRef.current?.abort(), []);

  const updateColumn = (
    key:
      | 'dateColumn'
      | 'descriptionColumn'
      | 'referenceColumn'
      | 'amountColumn'
      | 'debitColumn'
      | 'creditColumn'
      | 'typeColumn',
    value: string,
  ) =>
    setMapping((current) =>
      current ? { ...current, [key]: value === '' ? null : Number(value) } : current,
    );

  const columnSelector = (
    label: string,
    key:
      | 'dateColumn'
      | 'descriptionColumn'
      | 'referenceColumn'
      | 'amountColumn'
      | 'debitColumn'
      | 'creditColumn'
      | 'typeColumn',
    required = false,
  ) => (
    <label key={key}>
      {label}
      <select
        value={mapping?.[key] ?? ''}
        required={required}
        onChange={(event) => updateColumn(key, event.target.value)}
      >
        <option value="">Select column</option>
        {csv?.headers.map((header, index) => (
          <option key={`${index}-${header}`} value={index}>
            {header}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <Modal
      open
      onClose={onClose}
      title="Import bank transactions"
      subtitle="Upload a CSV up to 2 MB and 1,000 transactions, map its columns, then review before importing."
      wide
      footer={
        <>
          <button className="button button--secondary" type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="button"
            disabled={
              busy ||
              !accountId ||
              !preview ||
              preview.transactions.length === 0 ||
              preview.errors.length > 0
            }
            type="submit"
            form="bank-import-form"
          >
            {busy ? 'Importing…' : `Import ${preview?.transactions.length ?? 0} transactions`}
          </button>
        </>
      }
    >
      <form
        id="bank-import-form"
        className="bank-import"
        onSubmit={(event) => {
          event.preventDefault();
          if (!preview || !accountId || preview.errors.length || !preview.transactions.length)
            return;
          onImport(accountId, preview.transactions);
        }}
      >
        <div className="bank-import__fields">
          <label>
            Bank account
            <select
              required
              value={accountId}
              onChange={(event) => setAccountId(event.target.value)}
            >
              <option value="">Select account</option>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name} ({account.currency})
                </option>
              ))}
            </select>
          </label>
          <label>
            CSV statement
            <input
              type="file"
              accept=".csv,text/csv"
              required
              onChange={(event) => readFile(event.target.files?.[0])}
            />
          </label>
        </div>
        {fileName && <p className="bank-import__filename">Selected file: {fileName}</p>}
        {fileError && <p className="form-error">{fileError}</p>}
        {error && <p className="form-error">{error}</p>}
        {csv && mapping && (
          <>
            <fieldset className="bank-import__mapping">
              <legend>Map CSV columns</legend>
              {columnSelector('Transaction date', 'dateColumn', true)}
              {columnSelector('Description', 'descriptionColumn', true)}
              <label>
                Amount format
                <select
                  value={mapping.amountMode}
                  onChange={(event) =>
                    setMapping({
                      ...mapping,
                      amountMode: event.target.value as BankCsvMapping['amountMode'],
                    })
                  }
                >
                  <option value="single">One amount column</option>
                  <option value="debit-credit">Separate debit and credit columns</option>
                </select>
              </label>
              {mapping.amountMode === 'single' ? (
                <>
                  {columnSelector('Amount', 'amountColumn', true)}
                  {columnSelector('Transaction direction (optional)', 'typeColumn')}
                  {mapping.typeColumn === null && (
                    <label>
                      Positive amount means
                      <select
                        value={mapping.positiveDirection}
                        onChange={(event) =>
                          setMapping({
                            ...mapping,
                            positiveDirection: event.target
                              .value as BankCsvMapping['positiveDirection'],
                          })
                        }
                      >
                        <option value="MONEY_IN">Money in</option>
                        <option value="MONEY_OUT">Money out</option>
                      </select>
                    </label>
                  )}
                </>
              ) : (
                <>
                  {columnSelector('Debit column', 'debitColumn', true)}
                  {columnSelector('Credit column', 'creditColumn', true)}
                </>
              )}
              {columnSelector('Reference (optional)', 'referenceColumn')}
              <label>
                Date format
                <select
                  value={mapping.dateFormat}
                  onChange={(event) =>
                    setMapping({
                      ...mapping,
                      dateFormat: event.target.value as BankCsvMapping['dateFormat'],
                    })
                  }
                >
                  <option value="auto">Auto-detect</option>
                  <option value="ymd">Year / month / day</option>
                  <option value="dmy">Day / month / year</option>
                  <option value="mdy">Month / day / year</option>
                </select>
              </label>
            </fieldset>
            <section className="bank-import__preview" aria-live="polite">
              <header>
                <h3>Import preview</h3>
                <p>
                  {preview?.transactions.length ?? 0} valid
                  {' · '}
                  {preview?.errors.length ?? 0} requiring attention
                </p>
              </header>
              {preview?.errors.some((row) => row.row === 0) && (
                <p className="form-error">
                  {preview.errors.find((row) => row.row === 0)?.message}
                </p>
              )}
              {preview && preview.errors.some((row) => row.row > 0) && (
                <div className="bank-import__errors" role="alert">
                  <strong>Fix these CSV rows before importing</strong>
                  <ul>
                    {preview.errors
                      .filter((row) => row.row > 0)
                      .map((row) => (
                        <li key={row.row}>
                          <b>Row {row.row}:</b> {row.message}
                        </li>
                      ))}
                  </ul>
                </div>
              )}
              {preview && preview.rows.length > 0 && (
                <div className="bank-import__table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>CSV row</th>
                        <th>Date</th>
                        <th>Description</th>
                        <th>Direction</th>
                        <th>Amount</th>
                        <th>Reference / issue</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.slice(0, 5).map((row) => (
                        <tr
                          key={row.row}
                          className={row.error ? 'bank-import__row-error' : ''}
                        >
                          <td>{row.row}</td>
                          <td>{row.transaction?.transactionDate ?? '—'}</td>
                          <td>{row.transaction?.description ?? '—'}</td>
                          <td>
                            {row.transaction?.type === 'MONEY_IN'
                              ? 'Money in'
                              : row.transaction
                                ? 'Money out'
                                : '—'}
                          </td>
                          <td>
                            {row.transaction?.amount.toLocaleString() ?? '—'}
                          </td>
                          <td>{row.transaction?.reference ?? row.error ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {preview.rows.length > 5 && (
                    <p className="bank-import__more">
                      Showing 5 of {preview.rows.length} rows. All rows are validated before import.
                    </p>
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </form>
    </Modal>
  );
}

type TransactionFormData = Parameters<typeof bankingApi.createTransactions>[0];
function TransactionModal({
  open,
  accounts,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  open: boolean;
  accounts: BankAccount[];
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (data: TransactionFormData) => void;
}) {
  const [validationError, setValidationError] = useState('');
  const [rows, setRows] = useState([
    { name: '', description: '', reference: '', amount: '', receiptMode: 'none', receiptUrl: '' },
  ]);
  useEffect(() => {
    if (open) {
      setValidationError('');
      setRows([
        {
          name: '',
          description: '',
          reference: '',
          amount: '',
          receiptMode: 'none',
          receiptUrl: '',
        },
      ]);
    }
  }, [open]);
  const updateRow = (index: number, field: keyof (typeof rows)[number], value: string) =>
    setRows((current) =>
      current.map((row, rowIndex) => (rowIndex === index ? { ...row, [field]: value } : row)),
    );
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add bank transaction"
      subtitle="Record money received or paid from an account."
      footer={
        <>
          <button className="button button--secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button" disabled={busy} type="submit" form="transaction-form">
            {busy ? 'Saving…' : 'Add transaction'}
          </button>
        </>
      }
    >
      <form
        id="transaction-form"
        className="form-grid"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const selectedAccountId = String(f.get('bankAccountId') ?? '').trim();
          const selectedAccount = accounts.find((account) => account.id === selectedAccountId);
          const bankAccountId = selectedAccount?.id ?? '';
          const rawDate = String(f.get('transactionDate') ?? '');
          const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawDate);
          const parsedDate = dateMatch ? new Date(`${rawDate}T00:00:00.000Z`) : null;
          const normalizedDate = parsedDate && !Number.isNaN(parsedDate.getTime())
            ? parsedDate.toISOString().slice(0, 10)
            : '';
          const transactionDate = normalizedDate === rawDate ? normalizedDate : '';
          const rawType = String(f.get('type') ?? '');
          const type = rawType === 'MONEY_IN' || rawType === 'MONEY_OUT' ? rawType : null;
          if (!bankAccountId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bankAccountId)) {
            setValidationError('Select a valid bank account. Refresh the accounts list and try again.');
            return;
          }
          if (!transactionDate) {
            setValidationError('Enter a valid transaction date.');
            return;
          }
          if (!type) {
            setValidationError('Choose Money in or Money out.');
            return;
          }
          setValidationError('');
          onSubmit({
            bankAccountId,
            transactionDate,
            type,
            notes: String(f.get('notes')).trim() || undefined,
            transactions: rows.map((row) => ({
              name: row.name,
              description: row.description,
              reference: row.reference || undefined,
              receiptUrl: row.receiptMode === 'link' ? row.receiptUrl.trim() : undefined,
              amount: Number(row.amount),
            })),
          });
        }}
      >
        <label className="full">
          Bank account
          <select name="bankAccountId" required defaultValue="">
            <option value="" disabled>
              Select account
            </option>
            {accounts.map((a) => (
              <option value={a.id} key={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Type
          <select name="type">
            <option value="MONEY_IN">Money in</option>
            <option value="MONEY_OUT">Money out</option>
          </select>
        </label>
        <label>
          Date
          <input
            name="transactionDate"
            type="date"
            required
            defaultValue={todayDateInputValue()}
          />
        </label>
        <div className="transaction-line-editor full">
          <div className="invoice-line-editor__heading">
            <span>Transactions</span>
            <small>Add multiple rows with the same account, type, date, and notes.</small>
          </div>
          {rows.map((row, index) => (
            <div className="transaction-line-editor__row" key={index}>
              <div className="transaction-line-editor__row-heading">Transaction {index + 1}</div>
              <label>
                Name
                <input
                  required
                  maxLength={160}
                  value={row.name}
                  onChange={(event) => updateRow(index, 'name', event.target.value)}
                />
              </label>
              <label>
                Description
                <input
                  required
                  maxLength={240}
                  value={row.description}
                  onChange={(event) => updateRow(index, 'description', event.target.value)}
                />
              </label>
              <label>
                Reference
                <input
                  maxLength={100}
                  value={row.reference}
                  onChange={(event) => updateRow(index, 'reference', event.target.value)}
                />
              </label>
              <label>
                Amount
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={row.amount}
                  onChange={(event) => updateRow(index, 'amount', event.target.value)}
                />
              </label>
              <label>
                Attach receipt
                <select
                  value={row.receiptMode}
                  onChange={(event) =>
                    setRows((current) =>
                      current.map((item, rowIndex) =>
                        rowIndex === index ? { ...item, receiptMode: event.target.value } : item,
                      ),
                    )
                  }
                >
                  <option value="none">No receipt</option>
                  <option value="link">Link an existing receipt</option>
                </select>
              </label>
              {row.receiptMode === 'link' && (
                <label>
                  Receipt link
                  <input
                    type="url"
                    required
                    pattern="https://.*"
                    title="Enter an HTTPS receipt link."
                    placeholder="https://…"
                    value={row.receiptUrl}
                    onChange={(event) =>
                      setRows((current) =>
                        current.map((item, rowIndex) =>
                          rowIndex === index ? { ...item, receiptUrl: event.target.value } : item,
                        ),
                      )
                    }
                  />
                </label>
              )}
            </div>
          ))}
          <button
            type="button"
            className="invoice-line-editor__add"
            onClick={() =>
              setRows((current) => [
                ...current,
                {
                  name: '',
                  description: '',
                  reference: '',
                  amount: '',
                  receiptMode: 'none',
                  receiptUrl: '',
                },
              ])
            }
          >
            + Add another transaction
          </button>
        </div>
        <label className="full">
          Notes
          <textarea name="notes" maxLength={1000} />
        </label>
        {(validationError || error) && <p className="form-error full">{validationError || error}</p>}
      </form>
    </Modal>
  );
}

type TransferFormData = Parameters<typeof bankingApi.transfer>[0];
function TransferModal({
  open,
  accounts,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  open: boolean;
  accounts: BankAccount[];
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (data: TransferFormData) => void;
}) {
  const [fromAccountId, setFromAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const sourceAccount = accounts.find((account) => account.id === fromAccountId);
  const destinations = accounts.filter(
    (account) =>
      account.id !== fromAccountId &&
      (!sourceAccount || account.currency === sourceAccount.currency),
  );
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Transfer funds"
      subtitle="Move money between two accounts in the same currency."
      footer={
        <>
          <button className="button button--secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            className="button"
            disabled={busy || !fromAccountId || !toAccountId}
            type="submit"
            form="transfer-form"
          >
            {busy ? 'Transferring…' : 'Transfer funds'}
          </button>
        </>
      }
    >
      <form
        id="transfer-form"
        className="form-grid"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const fromAccountId = String(f.get('fromAccountId')),
            toAccountId = String(f.get('toAccountId'));
          if (fromAccountId === toAccountId) return;
          onSubmit({
            fromAccountId,
            toAccountId,
            transactionDate: String(f.get('date')),
            amount: Number(f.get('amount')),
            reference: String(f.get('reference')).trim() || undefined,
            notes: String(f.get('notes')).trim() || undefined,
          });
        }}
      >
        <label>
          From account
          <select
            name="fromAccountId"
            required
            value={fromAccountId}
            onChange={(event) => {
              setFromAccountId(event.target.value);
              setToAccountId('');
            }}
          >
            <option value="" disabled>
              Select account
            </option>
            {accounts.map((a) => (
              <option value={a.id} key={a.id}>
                {a.name} · {money(a.currentBalance, a.currency)}
              </option>
            ))}
          </select>
        </label>
        <label>
          To account
          <select
            name="toAccountId"
            required
            disabled={!sourceAccount || !destinations.length}
            value={toAccountId}
            onChange={(event) => setToAccountId(event.target.value)}
          >
            <option value="" disabled>
              {sourceAccount
                ? destinations.length
                  ? 'Select destination account'
                  : 'No other account in this currency'
                : 'Select source account first'}
            </option>
            {destinations.map((a) => (
              <option value={a.id} key={a.id}>
                {a.name} · {money(a.currentBalance, a.currency)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Date
          <input
            name="date"
            type="date"
            required
            defaultValue={new Date().toISOString().slice(0, 10)}
          />
        </label>
        <label>
          Amount
          <input name="amount" type="number" min="0.01" step="0.01" required />
        </label>
        <label>
          Reference
          <input name="reference" maxLength={100} />
        </label>
        <label className="full">
          Notes
          <textarea name="notes" maxLength={1000} />
        </label>
        {error && <p className="form-error full">{error}</p>}
      </form>
    </Modal>
  );
}
