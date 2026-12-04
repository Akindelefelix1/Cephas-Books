import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Building2,
  Check,
  ChevronRight,
  Database,
  Map,
  MapPin,
  MoreHorizontal,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { LoadingState } from '@/components/ui/LoadingState';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatsGrid } from '@/components/ui/StatsGrid';
import {
  organizationApi,
  type AuditEntry,
  type OrganizationAdmin,
  type CustomRole,
  type LocationActivity,
  type OrganizationMember,
  type OrganizationSection,
  type OrganizationView,
} from '@/services/organization';
import { confirmAction } from '@/utils/actions';
import { setDefaultCurrency } from '@/utils/currency';
import { getOfflineQueue } from '@/services/offline';
import { FISCAL_YEAR_MONTHS, formatBusinessDate, formatBusinessDateTime, getFiscalYearRange, getFiscalYearStartMonth, getReportingTimeZone, getTimeZoneOptions, isValidReportingTimeZone, setFiscalYearStartMonth, setReportingTimeZone } from '@/utils/financial-configuration';

type Branch = {
  id: string;
  regionId: string;
  name: string;
  address: string;
  status: string;
  managerIds: string[];
};
type Region = { id: string; stateId: string; name: string; managerIds: string[] };
type LocationState = { id: string; name: string; managerIds: string[] };
type LocationHierarchy = {
  levels: 2 | 3;
  topLabel: string;
  middleLabel: string;
  locationLabel: string;
};
type Currency = { code: string; name: string; symbol: string; rate: string; active: boolean };
type Integration = { id: string; connected: boolean };
type Security = Record<string, boolean>;

const titles: Record<OrganizationView, [string, string]> = {
  branches: ['Branches & centres', 'Manage operating locations and organisational structure.'],
  currencies: ['Currencies', 'Control transaction currencies and exchange rates.'],
  users: ['Users & roles', 'Manage team access, roles, and account status.'],
  'audit-logs': ['Audit logs', 'Review traceable organisation and access activity.'],
  integrations: ['Integrations', 'Connect and manage external business services.'],
  security: ['Security', 'Configure organisation-wide access and security controls.'],
  settings: ['Organisation settings', 'Manage your legal identity and financial defaults.'],
};

const roles = [
  'OWNER',
  'ADMIN',
  'ACCOUNTANT',
  'APPROVER',
  'MEMBER',
  'AUDITOR',
  'FINANCE_MANAGER',
  'SALES_MANAGER',
  'INVENTORY_MANAGER',
];
const integrationCatalogue = [
  ['cephas-pos', 'Cephas POS', 'Sales and inventory'],
  ['cephas-hr', 'Cephas HR', 'Payroll and employees'],
  ['paystack', 'Paystack', 'Online payments'],
  ['gtbank', 'GTBank', 'Open banking feed'],
  ['microsoft-365', 'Microsoft 365', 'Documents and identity'],
  ['whatsapp', 'WhatsApp Business', 'Customer messaging'],
];
const securityControls = [
  ['mfa', 'Require multi-factor authentication'],
  ['strongPasswords', 'Strong password policy'],
  ['sessionTimeout', 'Automatic session timeout'],
  ['loginAlerts', 'New-device and unusual login alerts'],
  ['ipAllowlist', 'Administrator IP allowlist'],
];
const currencyCatalogue = [
  ['NGN', 'Nigerian naira', '₦'],
  ['USD', 'US dollar', '$'],
  ['EUR', 'Euro', '€'],
  ['GBP', 'British pound', '£'],
  ['GHS', 'Ghanaian cedi', '₵'],
  ['KES', 'Kenyan shilling', 'KSh'],
  ['ZAR', 'South African rand', 'R'],
  ['CAD', 'Canadian dollar', 'C$'],
  ['AUD', 'Australian dollar', 'A$'],
  ['JPY', 'Japanese yen', '¥'],
  ['CNY', 'Chinese yuan', 'CN¥'],
  ['INR', 'Indian rupee', '₹'],
  ['AED', 'UAE dirham', 'د.إ'],
  ['SAR', 'Saudi riyal', '﷼'],
  ['CHF', 'Swiss franc', 'CHF'],
  ['SEK', 'Swedish krona', 'kr'],
  ['NOK', 'Norwegian krone', 'kr'],
  ['DKK', 'Danish krone', 'kr'],
  ['NZD', 'New Zealand dollar', 'NZ$'],
  ['SGD', 'Singapore dollar', 'S$'],
] as const;

const objectValue = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const arrayValue = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
const pluralize = (label: string, count?: number) =>
  count === 1 ? label : label.endsWith('s') ? label : label.endsWith('y') ? `${label.slice(0, -1)}ies` : `${label}s`;

const maximumLogoUploadBytes = 10 * 1024 * 1024;
const maximumStoredLogoBytes = 500 * 1024;

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string'
      ? resolve(reader.result)
      : reject(new Error('The selected logo could not be read.'));
    reader.onerror = () => reject(new Error('The selected logo could not be read.'));
    reader.readAsDataURL(file);
  });
}

async function prepareOrganizationLogo(file: File): Promise<string> {
  if (file.size <= maximumStoredLogoBytes) return readAsDataUrl(file);

  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) {
    bitmap.close();
    throw new Error('This browser cannot optimize the selected logo.');
  }

  try {
    let scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    for (let resize = 0; resize < 5; resize += 1) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

      for (const quality of [0.9, 0.8, 0.7, 0.6]) {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/webp', quality),
        );
        if (!blob || blob.type !== 'image/webp')
          throw new Error('This browser cannot optimize the selected logo as WebP.');
        if (blob.size <= maximumStoredLogoBytes) return readAsDataUrl(blob);
      }
      scale *= 0.8;
    }
  } finally {
    bitmap.close();
    canvas.width = 0;
    canvas.height = 0;
  }

  throw new Error('The selected logo could not be optimized to fit. Try a simpler image.');
}

export function OrganizationSettingsPage({
  view,
  role,
  onDeleted,
}: {
  view: OrganizationView;
  role: string;
  onDeleted: () => void;
}) {
  const canManage = role === 'OWNER' || role === 'ADMIN';
  const canViewAdministration = canManage || role === 'AUDITOR';
  const [admin, setAdmin] = useState<OrganizationAdmin | null>(null);
  const [members, setMembers] = useState<OrganizationMember[]>([]);
  const [customRoles, setCustomRoles] = useState<CustomRole[]>([]);
  const [logs, setLogs] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState<
    'state' | 'region' | 'branch' | 'currency' | 'invite' | null
  >(null);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingLocationId, setEditingLocationId] = useState<string | null>(null);
  const [parentLocationId, setParentLocationId] = useState<string | null>(null);
  const [selectedLocation, setSelectedLocation] = useState<{
    type: 'state' | 'region' | 'branch';
    id: string;
  } | null>(null);
  const [auditSearch, setAuditSearch] = useState('');
  const [currencyMenu, setCurrencyMenu] = useState<string | null>(null);
  const [deletionOpen, setDeletionOpen] = useState(false);
  const [deletionCodeSent, setDeletionCodeSent] = useState(false);
  const [deletionCode, setDeletionCode] = useState('');
  const [deletionBusy, setDeletionBusy] = useState(false);
  const [deletionError, setDeletionError] = useState('');

  const closeDeletion = () => {
    if (deletionBusy) return;
    setDeletionOpen(false);
    setDeletionCodeSent(false);
    setDeletionCode('');
    setDeletionError('');
  };

  const requestDeletionCode = async () => {
    setDeletionBusy(true);
    setDeletionError('');
    try {
      await organizationApi.requestDeletionCode();
      setDeletionCodeSent(true);
    } catch (caught) {
      setDeletionError(caught instanceof Error ? caught.message : 'Unable to send deletion code');
    } finally {
      setDeletionBusy(false);
    }
  };

  const deleteOrganization = async () => {
    setDeletionBusy(true);
    setDeletionError('');
    try {
      await organizationApi.deleteOrganization(deletionCode);
      onDeleted();
    } catch (caught) {
      setDeletionError(caught instanceof Error ? caught.message : 'Unable to delete organisation');
    } finally {
      setDeletionBusy(false);
    }
  };

  useEffect(() => {
    const closeCurrencyMenu = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && !target.closest('.currency-actions')) setCurrencyMenu(null);
    };
    const closeCurrencyMenuWithKeyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCurrencyMenu(null);
    };
    document.addEventListener('pointerdown', closeCurrencyMenu);
    document.addEventListener('keydown', closeCurrencyMenuWithKeyboard);
    return () => {
      document.removeEventListener('pointerdown', closeCurrencyMenu);
      document.removeEventListener('keydown', closeCurrencyMenuWithKeyboard);
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (view === 'users' || view === 'audit-logs') {
        setAdmin({
          organization: {
            id: '',
            name: '',
            baseCurrency: 'NGN',
            countryCode: 'NG',
            updatedAt: new Date(0).toISOString(),
          },
          settings: {},
        });
      } else {
        setAdmin(await organizationApi.admin());
      }
      if ((view === 'users' || view === 'branches') && canViewAdministration) {
        const [loadedMembers, loadedRoles] = await Promise.all([
          organizationApi.users(),
          organizationApi.roles(),
        ]);
        setMembers(loadedMembers);
        setCustomRoles(loadedRoles);
      }
      if (view === 'audit-logs' && canViewAdministration)
        setLogs(await organizationApi.auditLogs(auditSearch));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to load organisation settings');
    } finally {
      setLoading(false);
    }
  }, [auditSearch, canViewAdministration, view]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const run = async (operation: () => Promise<unknown>, message: string) => {
    setBusy(true);
    setError('');
    try {
      await operation();
      setDialog(null);
      setEditingIndex(null);
      confirmAction(message);
      await load();
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to complete this action');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const saveSection = (
    section: OrganizationSection,
    data: Record<string, unknown>,
    message: string,
  ) => run(() => organizationApi.updateSection(section, data), message);

  if (loading) return <LoadingState label={`Loading ${titles[view][0].toLowerCase()}…`} />;
  if (!admin)
    return (
      <div className="banking-alert" role="alert">
        {error || 'Organisation data is unavailable.'}
        <button onClick={() => void load()}>Try again</button>
      </div>
    );

  const queuedSettings = getOfflineQueue().reduce<Record<string, Record<string, unknown>>>((result, item) => {
    const match = /^\/organizations\/current\/admin\/([a-z-]+)$/.exec(item.path);
    if (!match || item.method !== 'PATCH' || !item.body) return result;
    try {
      const body = JSON.parse(item.body) as { data?: Record<string, unknown> };
      if (body.data) result[match[1]] = { ...(result[match[1]] ?? {}), ...body.data };
    } catch { /* Preserve cached settings when a queued change is malformed. */ }
    return result;
  }, {});
  const settings = { ...admin.settings, ...queuedSettings };
  const queuedOnboardingFinancial = getOfflineQueue().reduce<Record<string, unknown>>((values, item) => {
    if (item.path !== '/organizations/current/onboarding/financial' || item.method !== 'PATCH' || !item.body) return values;
    try { return { ...values, ...(JSON.parse(item.body) as Record<string, unknown>) }; }
    catch { return values; }
  }, {});
  const queuedDefaultCurrency = typeof queuedSettings.currencies?.defaultCurrency === 'string'
    ? queuedSettings.currencies.defaultCurrency
    : typeof queuedOnboardingFinancial.baseCurrency === 'string'
      ? queuedOnboardingFinancial.baseCurrency.toUpperCase()
      : admin.organization.baseCurrency;
  const baseCurrency = queuedDefaultCurrency;
  const structure = objectValue(settings.branches);
  const storedHierarchy = objectValue(structure.hierarchy);
  const hierarchy: LocationHierarchy = {
    levels: storedHierarchy.levels === 2 ? 2 : 3,
    topLabel: typeof storedHierarchy.topLabel === 'string' ? storedHierarchy.topLabel : 'State',
    middleLabel:
      typeof storedHierarchy.middleLabel === 'string' ? storedHierarchy.middleLabel : 'Region',
    locationLabel:
      typeof storedHierarchy.locationLabel === 'string' ? storedHierarchy.locationLabel : 'Branch',
  };
  const states = arrayValue<LocationState>(structure.states);
  const regions = arrayValue<Region>(structure.regions);
  const storedBranches = arrayValue<Branch | Omit<Branch, 'id' | 'regionId' | 'managerIds'>>(
    structure.items,
  );
  const branches = storedBranches.filter(
    (item): item is Branch =>
      typeof (item as Branch).id === 'string' && typeof (item as Branch).regionId === 'string',
  );
  const legacyBranches = storedBranches.filter((item) => !('id' in item) || !('regionId' in item));
  const storedCurrencies = arrayValue<Currency>(objectValue(settings.currencies).items);
  const currencies = storedCurrencies.length
    ? storedCurrencies
    : [
        {
          code: baseCurrency,
          name: 'Base currency',
          symbol: '',
          rate: '1',
          active: true,
        },
      ];
  const integrations = arrayValue<Integration>(objectValue(settings.integrations).items);
  const security = objectValue(settings.security) as Security;
  const profile = objectValue(settings.profile);
  const organizationLogo = typeof profile.logoUrl === 'string' ? profile.logoUrl : '';
  const preferences = objectValue(settings.preferences);
  const fiscalYearStart = getFiscalYearStartMonth();
  const reportingTimeZone = getReportingTimeZone();
  const fiscalYear = getFiscalYearRange(fiscalYearStart);

  return (
    <>
      <PageHeader title={titles[view][0]} description={titles[view][1]} />
      {error && (
        <div className="banking-alert" role="alert">
          {error}
          <button onClick={() => setError('')}>Dismiss</button>
        </div>
      )}
      {!canManage && view !== 'audit-logs' && (
        <div className="banking-alert">
          You have read-only access. An owner or administrator can make changes.
        </div>
      )}
      {view === 'settings' && (
        <form
          className="panel settings-api-panel"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            void run(
              () =>
                organizationApi.updateOrganization({
                  name: String(data.get('name')),
                  countryCode: String(data.get('countryCode')).toUpperCase(),
                  baseCurrency: String(data.get('baseCurrency')).toUpperCase(),
                }),
              'Organisation settings saved',
            );
          }}
        >
          <header className="settings-heading">
            <h2>Organisation profile</h2>
            <p>These details drive documents, reports, and regional defaults.</p>
          </header>
          <div className="company-logo-upload">
            <span>{organizationLogo ? <img src={organizationLogo} alt="Company logo preview" /> : admin.organization.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</span>
            <div>
              <strong>Company logo</strong>
              <p>Shown in the app navigation, invoices, and sales receipts. PNG, JPEG, or WebP up to 10 MB; larger files are optimized automatically.</p>
              {canManage && <label className="button button--secondary company-logo-upload__button">
                Upload logo
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={busy}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = '';
                    if (!file) return;
                    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
                      setError('Choose a PNG, JPEG, or WebP image.');
                      return;
                    }
                    if (file.size > maximumLogoUploadBytes) {
                      setError('The company logo must be 10 MB or smaller.');
                      return;
                    }
                    void prepareOrganizationLogo(file).then((logoUrl) => {
                      void run(
                        () => organizationApi.updateSection('profile', { ...profile, logoUrl }),
                        'Company logo saved',
                      ).then((saved) => {
                        if (saved) window.dispatchEvent(new CustomEvent('cephas:organization-logo-updated', {
                          detail: { logoUrl },
                        }));
                      });
                    }).catch((caught) => {
                      setError(caught instanceof Error ? caught.message : 'The selected logo could not be prepared.');
                    });
                  }}
                  className="company-logo-upload__input"
                />
              </label>}
              {canManage && organizationLogo && <button type="button" disabled={busy} onClick={() => {
                void run(() => {
                  const { logoUrl: _logoUrl, ...profileWithoutLogo } = profile;
                  return organizationApi.updateSection('profile', profileWithoutLogo);
                }, 'Company logo removed').then((saved) => {
                  if (saved) window.dispatchEvent(new CustomEvent('cephas:organization-logo-updated', {
                    detail: { logoUrl: '' },
                  }));
                });
              }}>Remove logo</button>}
            </div>
          </div>
          <div className="form-grid">
            <label>
              Business name
              <input
                name="name"
                defaultValue={admin.organization.name}
                required
                maxLength={120}
                disabled={!canManage}
              />
            </label>
            <label>
              Country code
              <input
                name="countryCode"
                defaultValue={admin.organization.countryCode}
                required
                minLength={2}
                maxLength={2}
                disabled={!canManage}
              />
            </label>
            <label>
              Base currency
              <select defaultValue={baseCurrency} disabled>
                {currencies
                  .filter((item) => item.active)
                  .map((item) => (
                    <option value={item.code} key={item.code}>
                      {item.code} — {item.name}
                    </option>
                  ))}
              </select>
              <input type="hidden" name="baseCurrency" value={baseCurrency} />
              <small>Change the default from Currency management.</small>
            </label>
            <label>
              Last updated
              <input value={formatBusinessDateTime(admin.organization.updatedAt)} readOnly />
            </label>
          </div>
          {canManage && (
            <div className="settings-save">
              <span>Changes create an audit entry and notification.</span>
              <button className="button" disabled={busy}>
                {busy ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          )}
        </form>
      )}
      {view === 'settings' && (
        <form
          className="panel settings-api-panel financial-config-panel"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const next = {
              ...preferences,
              fiscalYearStart: String(data.get('fiscalYearStart')),
              timezone: String(data.get('timezone')),
            };
            void run(async () => {
              if (!isValidReportingTimeZone(next.timezone))
                throw new Error('Enter a valid IANA reporting time zone, such as America/Toronto.');
              await organizationApi.updateSection('preferences', next);
              setFiscalYearStartMonth(next.fiscalYearStart);
              setReportingTimeZone(next.timezone);
            }, 'Financial configuration saved');
          }}
        >
          <header className="settings-heading">
            <h2>Financial year and reporting time zone</h2>
            <p>These settings control accounting period boundaries and how transaction times are displayed.</p>
          </header>
          <div className="form-grid">
            <label>
              Financial year starts
              <select name="fiscalYearStart" defaultValue={fiscalYearStart} disabled={!canManage}>
                {FISCAL_YEAR_MONTHS.map((month) => <option key={month}>{month}</option>)}
              </select>
            </label>
            <label>
              Reporting time zone
              <input name="timezone" list="settings-iana-time-zones" defaultValue={reportingTimeZone} maxLength={80} required disabled={!canManage} />
              <datalist id="settings-iana-time-zones">{getTimeZoneOptions().map((zone) => <option key={zone} value={zone} />)}</datalist>
            </label>
            <div className="full banking-alert" role="status">
              Current financial year: {fiscalYear.start} to {fiscalYear.end}. Accounting periods are calculated as the 12 calendar months beginning in {fiscalYearStart}.
            </div>
          </div>
          {canManage && <div className="settings-save"><span>Changes are saved to organisation preferences and the audit log.</span><button className="button" disabled={busy}>{busy ? 'Saving…' : 'Save financial configuration'}</button></div>}
        </form>
      )}
      {view === 'settings' && role === 'OWNER' && (
        <section className="panel settings-api-panel organization-danger-zone">
          <header className="settings-heading">
            <div>
              <h2>Delete organisation</h2>
              <p>Permanently remove this organisation and all of its business data.</p>
            </div>
            <button className="button button--danger" onClick={() => setDeletionOpen(true)}>
              <Trash2 /> Delete organisation
            </button>
          </header>
        </section>
      )}
      {view === 'branches' && (
        <section className="panel settings-api-panel">
          <header className="settings-heading">
            <div>
              <h2>Locations and operating units</h2>
              <p>
                {[hierarchy.topLabel, hierarchy.levels === 3 ? hierarchy.middleLabel : null, hierarchy.locationLabel]
                  .filter(Boolean)
                  .join(' → ')} hierarchy with scoped management access.
              </p>
            </div>
            {canManage && (
              <button
                className="button"
                onClick={() => {
                  setEditingLocationId(null);
                  setDialog('state');
                }}
              >
                <Plus /> Create {hierarchy.topLabel.toLowerCase()}
              </button>
            )}
          </header>
          <form className="location-configuration" autoComplete="off" onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void saveSection('branches', {
              hierarchy: {
                levels: Number(form.get('levels')) === 2 ? 2 : 3,
                topLabel: String(form.get('topLabel')),
                middleLabel: String(form.get('middleLabel')),
                locationLabel: String(form.get('locationLabel')),
              },
              states,
              regions,
              items: branches,
            }, 'Location hierarchy updated');
          }}>
            <label>Structure
              <select name="levels" defaultValue={hierarchy.levels} disabled={!canManage || regions.length > 0 || branches.length > 0}>
                <option value="2">Two levels</option><option value="3">Three levels</option>
              </select>
              {(regions.length > 0 || branches.length > 0) && <input type="hidden" name="levels" value={hierarchy.levels} />}
              {(regions.length > 0 || branches.length > 0) && <small>Level count is locked after locations are added.</small>}
            </label>
            <label>Level 1 name
              <select name="topLabel" defaultValue={hierarchy.topLabel} disabled={!canManage}>
                {['State', 'Region', 'Zone', 'Province', 'Division'].map((label) => <option key={label}>{label}</option>)}
              </select>
            </label>
            {hierarchy.levels === 3 ? <label>Level 2 name
              <select name="middleLabel" defaultValue={hierarchy.middleLabel} disabled={!canManage}>
                {['State', 'Region', 'Area', 'District', 'Zone'].map((label) => <option key={label}>{label}</option>)}
              </select>
            </label> : <input type="hidden" name="middleLabel" value={hierarchy.middleLabel} />}
            <label>Operating unit name
              <select name="locationLabel" defaultValue={hierarchy.locationLabel} disabled={!canManage}>
                {['Branch', 'Centre', 'Warehouse', 'Store', 'Outlet', 'Office'].map((label) => <option key={label}>{label}</option>)}
              </select>
            </label>
            {canManage && <button className="button button--secondary" disabled={busy}>Save structure</button>}
          </form>
          <div className="location-levels" aria-label="Organisation levels">
            <span>
              <b>1</b> {pluralize(hierarchy.topLabel)} <small>{states.length}</small>
            </span>
            <ChevronRight />
            {hierarchy.levels === 3 && <><span>
              <b>2</b> {pluralize(hierarchy.middleLabel)} <small>{regions.length}</small>
            </span><ChevronRight /></>}
            <span>
              <b>{hierarchy.levels}</b> {pluralize(hierarchy.locationLabel)} <small>{branches.length}</small>
            </span>
          </div>
          {legacyBranches.length > 0 && (
            <div className="banking-alert location-migration-alert" role="status">
              <span>
                <strong>{legacyBranches.length} legacy branch records need a location.</strong>
                Create a state and region, then recreate these branches in the hierarchy. Their
                original details remain preserved until migration is complete.
              </span>
              <div>
                {legacyBranches.map((branch) => (
                  <small key={branch.name}>
                    {branch.name} · {branch.address}
                  </small>
                ))}
              </div>
            </div>
          )}
          {states.length ? (
            <div className="location-layout">
              <div className="location-tree">
                {states.map((state) => {
                  const stateRegions = regions.filter((region) => region.stateId === state.id);
                  const directLocations = hierarchy.levels === 2
                    ? branches.filter((branch) => branch.regionId === state.id)
                    : [];
                  return (
                    <article className="location-state" key={state.id}>
                      <div
                        className={`location-node location-node--state ${selectedLocation?.type === 'state' && selectedLocation.id === state.id ? 'selected' : ''}`}
                      >
                        <button
                          className="location-node__main"
                          onClick={() => setSelectedLocation({ type: 'state', id: state.id })}
                        >
                          <span>
                            <Map />
                          </span>
                          <div>
                            <strong>{state.name}</strong>
                            <small>
                              {hierarchy.levels === 3 ? `${stateRegions.length} ${pluralize(hierarchy.middleLabel.toLowerCase(), stateRegions.length)} · ` : ''}
                              {hierarchy.levels === 2 ? directLocations.length :
                                branches.filter((branch) =>
                                  stateRegions.some((region) => region.id === branch.regionId),
                                ).length}{' '}
                              {pluralize(hierarchy.locationLabel.toLowerCase(), hierarchy.levels === 2 ? directLocations.length : undefined)}
                            </small>
                          </div>
                        </button>
                        {canManage && (
                          <div className="location-actions">
                            <button
                              onClick={() => {
                                setParentLocationId(state.id);
                                setEditingLocationId(null);
                                setDialog(hierarchy.levels === 3 ? 'region' : 'branch');
                              }}
                            >
                              <Plus /> {hierarchy.levels === 3 ? hierarchy.middleLabel : hierarchy.locationLabel}
                            </button>
                            <button
                              aria-label={`Edit ${state.name}`}
                              onClick={() => {
                                setEditingLocationId(state.id);
                                setDialog('state');
                              }}
                            >
                              <MoreHorizontal />
                            </button>
                          </div>
                        )}
                      </div>
                      <div className="location-children">
                        {hierarchy.levels === 2 && directLocations.map((branch) => (
                          <div className={`location-node location-node--branch ${selectedLocation?.type === 'branch' && selectedLocation.id === branch.id ? 'selected' : ''}`} key={branch.id}>
                            <button className="location-node__main" onClick={() => setSelectedLocation({ type: 'branch', id: branch.id })}>
                              <span><Building2 /></span><div><strong>{branch.name}</strong><small>{branch.address}</small></div><Badge>{branch.status}</Badge>
                            </button>
                            {canManage && <button className="row-action" aria-label={`Edit ${branch.name}`} onClick={() => { setEditingLocationId(branch.id); setDialog('branch'); }}><MoreHorizontal /></button>}
                          </div>
                        ))}
                        {hierarchy.levels === 3 && stateRegions.map((region) => {
                          const regionBranches = branches.filter(
                            (branch) => branch.regionId === region.id,
                          );
                          return (
                            <div className="location-region" key={region.id}>
                              <div
                                className={`location-node location-node--region ${selectedLocation?.type === 'region' && selectedLocation.id === region.id ? 'selected' : ''}`}
                              >
                                <button
                                  className="location-node__main"
                                  onClick={() =>
                                    setSelectedLocation({ type: 'region', id: region.id })
                                  }
                                >
                                  <span>
                                    <MapPin />
                                  </span>
                                  <div>
                                    <strong>{region.name}</strong>
                                    <small>
                                      {regionBranches.length} {pluralize(hierarchy.locationLabel.toLowerCase(), regionBranches.length)}
                                    </small>
                                  </div>
                                </button>
                                {canManage && (
                                  <div className="location-actions">
                                    <button
                                      onClick={() => {
                                        setParentLocationId(region.id);
                                        setEditingLocationId(null);
                                        setDialog('branch');
                                      }}
                                    >
                                      <Plus /> {hierarchy.locationLabel}
                                    </button>
                                    <button
                                      aria-label={`Edit ${region.name}`}
                                      onClick={() => {
                                        setEditingLocationId(region.id);
                                        setDialog('region');
                                      }}
                                    >
                                      <MoreHorizontal />
                                    </button>
                                  </div>
                                )}
                              </div>
                              <div className="location-children location-children--branches">
                                {regionBranches.map((branch) => (
                                  <div
                                    className={`location-node location-node--branch ${selectedLocation?.type === 'branch' && selectedLocation.id === branch.id ? 'selected' : ''}`}
                                    key={branch.id}
                                  >
                                    <button
                                      className="location-node__main"
                                      onClick={() =>
                                        setSelectedLocation({ type: 'branch', id: branch.id })
                                      }
                                    >
                                      <span>
                                        <Building2 />
                                      </span>
                                      <div>
                                        <strong>{branch.name}</strong>
                                        <small>{branch.address}</small>
                                      </div>
                                      <Badge>{branch.status}</Badge>
                                    </button>
                                    {canManage && (
                                      <button
                                        className="row-action"
                                        aria-label={`Edit ${branch.name}`}
                                        onClick={() => {
                                          setEditingLocationId(branch.id);
                                          setDialog('branch');
                                        }}
                                      >
                                        <MoreHorizontal />
                                      </button>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </article>
                  );
                })}
              </div>
              <LocationDetails
                selected={selectedLocation}
                states={states}
                regions={regions}
                branches={branches}
                members={members}
                hierarchy={hierarchy}
              />
            </div>
          ) : (
            <Empty text={`No ${pluralize(hierarchy.topLabel.toLowerCase())} have been added yet.`} />
          )}
        </section>
      )}
      {view === 'currencies' && (
        <section className="panel settings-api-panel">
          <header className="settings-heading">
            <div>
              <h2>Currency management</h2>
              <p>Rates are expressed against {baseCurrency}.</p>
            </div>
            {canManage && (
              <button
                className="button"
                onClick={() => {
                  setEditingIndex(null);
                  setDialog('currency');
                }}
              >
                <Plus /> Add currency
              </button>
            )}
          </header>
          {currencies.map((item) => (
            <div className="currency-row" key={item.code}>
              <b>{item.code}</b>
              <span>
                <strong>{item.name}</strong>
                <small>{item.symbol || 'No symbol'}</small>
              </span>
              <span>
                <small>Exchange rate</small>
                <strong>{item.rate}</strong>
              </span>
              <Badge>
                {item.code === baseCurrency
                  ? 'Base currency'
                  : item.active
                    ? 'Active'
                    : 'Inactive'}
              </Badge>
              {canManage && (
                <div className={`currency-actions ${currencyMenu === item.code ? 'is-open' : ''}`}>
                  <button
                    type="button"
                    className="row-action"
                    aria-label={`Actions for ${item.code}`}
                    aria-haspopup="menu"
                    aria-expanded={currencyMenu === item.code}
                    onClick={() =>
                      setCurrencyMenu((current) => (current === item.code ? null : item.code))
                    }
                  >
                    <MoreHorizontal />
                  </button>
                  {currencyMenu === item.code && (
                    <div className="currency-actions__menu" role="menu">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setCurrencyMenu(null);
                          setEditingIndex(currencies.indexOf(item));
                          setDialog('currency');
                        }}
                      >
                        Edit currency
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={
                          busy || !item.active || item.code === baseCurrency
                        }
                        onClick={() => {
                          setCurrencyMenu(null);
                          void run(
                            () =>
                              organizationApi
                                .updateSection('currencies', {
                                  defaultCurrency: item.code,
                                  items: currencies.map((currency) => ({
                                    ...currency,
                                    rate:
                                      currency.code === item.code
                                        ? '1'
                                        : String(Number(currency.rate) / Number(item.rate)),
                                  })),
                                })
                                .then((result) => {
                                  setDefaultCurrency(item.code);
                                  return result;
                                }),
                            `${item.code} is now the default currency`,
                          );
                        }}
                      >
                        {item.code === baseCurrency
                          ? 'Current default'
                          : 'Set as default'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </section>
      )}
      {view === 'users' && !canViewAdministration && <AccessDenied />}
      {view === 'users' && canViewAdministration && (
        <UsersSection
          members={members}
          customRoles={customRoles}
          canManage={canManage}
          busy={busy}
          onInvite={() => setDialog('invite')}
          onUpdate={(id, data) =>
            run(() => organizationApi.updateUser(id, data), 'User access updated')
          }
          onDelete={(id) => run(() => organizationApi.deleteUser(id), 'User removed')}
          onSaveRole={(id, data) =>
            run(
              () => (id ? organizationApi.updateRole(id, data) : organizationApi.createRole(data)),
              id ? 'Role updated' : 'Role created',
            )
          }
          onDeleteRole={(id) => run(() => organizationApi.deleteRole(id), 'Role deleted')}
        />
      )}
      {view === 'audit-logs' && !canViewAdministration && <AccessDenied />}
      {view === 'audit-logs' && canViewAdministration && (
        <AuditSection logs={logs} search={auditSearch} onSearch={setAuditSearch} />
      )}
      {view === 'security' && (
        <section className="panel settings-api-panel">
          <header className="settings-heading">
            <h2>Security policy preferences</h2>
            <p>
              Record the controls your organisation requires. Enforcement depends on the
              corresponding platform capability.
            </p>
          </header>
          <div className="security-score">
            <div>
              <ShieldCheck />
            </div>
            <span>
              <strong>Security posture</strong>
              <p>
                {securityControls.filter(([key]) => security[key] === true).length} of{' '}
                {securityControls.length} controls enabled.
              </p>
            </span>
          </div>
          {securityControls.map(([key, label]) => {
            const enabled = security[key] === true;
            return (
              <div className="setting-toggle" key={key}>
                <ShieldCheck />
                <span>
                  <strong>{label}</strong>
                  <small>Organisation-wide security policy</small>
                </span>
                <button
                  role="switch"
                  aria-checked={enabled}
                  className={enabled ? 'on' : ''}
                  disabled={!canManage || busy}
                  onClick={() =>
                    void saveSection(
                      'security',
                      { ...security, [key]: !enabled },
                      'Security policy updated',
                    )
                  }
                >
                  <i />
                </button>
              </div>
            );
          })}
        </section>
      )}
      {view === 'integrations' && (
        <section className="panel settings-api-panel">
          <header className="settings-heading">
            <h2>Integration preferences</h2>
            <p>
              Track which external services your organisation intends to use. Provider authorisation
              is completed separately.
            </p>
          </header>
          <div className="integration-grid">
            {integrationCatalogue.map(([id, name, description]) => {
              const connected = integrations.some((item) => item.id === id && item.connected);
              return (
                <article key={id}>
                  <span>
                    <Database />
                  </span>
                  <div>
                    <strong>{name}</strong>
                    <small>{description}</small>
                  </div>
                  <button
                    className={connected ? 'connected' : ''}
                    disabled={!canManage || busy}
                    onClick={() =>
                      void saveSection(
                        'integrations',
                        {
                          items: [
                            ...integrations.filter((item) => item.id !== id),
                            { id, connected: !connected },
                          ],
                        },
                        connected ? `${name} disconnected` : `${name} connected`,
                      )
                    }
                  >
                    {connected && <Check />}
                    {busy ? 'Updating…' : connected ? 'Connected' : 'Connect'}
                  </button>
                </article>
              );
            })}
          </div>
        </section>
      )}
      <Modal
        open={deletionOpen}
        onClose={closeDeletion}
        title="Permanently delete organisation?"
        subtitle="This action cannot be undone. All sales, accounts, inventory, documents, settings, and team access will be removed."
        footer={
          <>
            <button
              className="button button--secondary"
              onClick={closeDeletion}
              disabled={deletionBusy}
            >
              Cancel
            </button>
            {!deletionCodeSent ? (
              <button
                className="button button--danger"
                onClick={() => void requestDeletionCode()}
                disabled={deletionBusy}
              >
                {deletionBusy ? 'Sending code…' : 'Email verification code'}
              </button>
            ) : (
              <button
                className="button button--danger"
                onClick={() => void deleteOrganization()}
                disabled={deletionBusy || !/^\d{6}$/.test(deletionCode)}
              >
                {deletionBusy ? 'Deleting…' : 'Delete permanently'}
              </button>
            )}
          </>
        }
      >
        {!deletionCodeSent ? (
          <div className="organization-delete-warning">
            <Trash2 />
            <p>
              To verify this request, a six-digit code will be sent to your registered owner email.
              The code expires after 10 minutes.
            </p>
          </div>
        ) : (
          <form
            className="form-grid"
            onSubmit={(event) => {
              event.preventDefault();
              if (/^\d{6}$/.test(deletionCode)) void deleteOrganization();
            }}
          >
            <label className="full">
              Verification code
              <input
                value={deletionCode}
                onChange={(event) =>
                  setDeletionCode(event.target.value.replace(/\D/g, '').slice(0, 6))
                }
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                autoFocus
                required
              />
              <small>Enter the code sent to your registered email address.</small>
            </label>
            <button
              type="button"
              className="row-action"
              onClick={() => void requestDeletionCode()}
              disabled={deletionBusy}
            >
              Send a new code
            </button>
          </form>
        )}
        {deletionError && (
          <div className="banking-alert" role="alert">
            {deletionError}
          </div>
        )}
      </Modal>
      <CreateDialog
        dialog={dialog}
        busy={busy}
        currencies={currencies}
        members={members}
        customRoles={customRoles}
        states={states}
        regions={regions}
        hierarchy={hierarchy}
        editingState={states.find((item) => item.id === editingLocationId)}
        editingRegion={regions.find((item) => item.id === editingLocationId)}
        editingBranch={branches.find((item) => item.id === editingLocationId)}
        parentLocationId={parentLocationId}
        editingCurrency={editingIndex === null ? undefined : currencies[editingIndex]}
        onClose={() => {
          setDialog(null);
          setEditingIndex(null);
          setEditingLocationId(null);
          setParentLocationId(null);
        }}
        onSubmit={(kind, form) => {
          const managerIds = form.getAll('managerIds').map(String);
          const id = editingLocationId || crypto.randomUUID();
          if (kind === 'state')
            void saveSection(
              'branches',
              {
                hierarchy,
                states: [
                  ...states.filter((item) => item.id !== editingLocationId),
                  { id, name: String(form.get('name')), managerIds },
                ],
                regions,
                items: branches,
              },
              editingLocationId ? 'State updated' : 'State created',
            );
          if (kind === 'region')
            void saveSection(
              'branches',
              {
                hierarchy,
                states,
                regions: [
                  ...regions.filter((item) => item.id !== editingLocationId),
                  {
                    id,
                    stateId: String(form.get('stateId')),
                    name: String(form.get('name')),
                    managerIds,
                  },
                ],
                items: branches,
              },
              editingLocationId ? 'Region updated' : 'Region created',
            );
          if (kind === 'branch')
            void saveSection(
              'branches',
              {
                hierarchy,
                states,
                regions,
                items: [
                  ...branches.filter((item) => item.id !== editingLocationId),
                  {
                    id,
                    regionId: String(form.get('regionId')),
                    name: String(form.get('organizationBranchName')),
                    address: String(form.get('address')),
                    status: String(form.get('status') || 'Active'),
                    managerIds,
                  },
                ],
              },
              editingLocationId === null ? 'Branch added' : 'Branch updated',
            );
          if (kind === 'currency') {
            const code = String(form.get('currencyIsoCode')).toUpperCase();
            const catalogueItem = currencyCatalogue.find(([itemCode]) => itemCode === code);
            const name = String(form.get('currencyDisplayName') || catalogueItem?.[1] || code).trim();
            const symbol = String(form.get('symbol') || catalogueItem?.[2] || code).trim();
            if (!/^[A-Z]{3}$/.test(code) || !name || !symbol) return;
            void saveSection(
              'currencies',
              {
                defaultCurrency: baseCurrency,
                items: [
                  ...currencies.filter((_, index) => index !== editingIndex),
                  {
                    code,
                    name,
                    symbol,
                    rate: code === baseCurrency ? '1' : String(form.get('rate')),
                    active:
                      code === baseCurrency ||
                      String(form.get('active')) !== 'false',
                  },
                ],
              },
              editingIndex === null ? 'Currency added' : 'Currency updated',
            );
          }
          if (kind === 'invite')
            void run(
              () =>
                organizationApi.inviteUser({
                  email: String(form.get('email')),
                  role: String(form.get('role') || 'MEMBER'),
                  customRoleId: String(form.get('customRoleId') || '') || undefined,
                  firstName: String(form.get('firstName') || ''),
                  lastName: String(form.get('lastName') || ''),
                  phone: String(form.get('phone') || ''),
                  address: String(form.get('address') || ''),
                }),
              'Staff member onboarded and invitation email sent',
            );
        }}
      />
    </>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="empty-state">
      <Building2 />
      <strong>{text}</strong>
      <small>Use the action above to create the first record.</small>
    </div>
  );
}

function UsersSection({
  members,
  customRoles,
  canManage,
  busy,
  onInvite,
  onUpdate,
  onDelete,
  onSaveRole,
  onDeleteRole,
}: {
  members: OrganizationMember[];
  customRoles: CustomRole[];
  canManage: boolean;
  busy: boolean;
  onInvite: () => void;
  onUpdate: (
    id: string,
    data: {
      role?: string;
      customRoleId?: string;
      isActive?: boolean;
      firstName?: string;
      lastName?: string;
      phone?: string;
      address?: string;
    },
  ) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  onSaveRole: (id: string | null, data: Omit<CustomRole, 'id' | '_count'>) => Promise<boolean>;
  onDeleteRole: (id: string) => Promise<boolean>;
}) {
  const [roleDialog, setRoleDialog] = useState<CustomRole | 'new' | null>(null);
  const [editingMember, setEditingMember] = useState<OrganizationMember | null>(null);
  const [memberToDelete, setMemberToDelete] = useState<OrganizationMember | null>(null);
  return (
    <>
      <StatsGrid
        stats={[
          { label: 'Team members', value: String(members.length) },
          { label: 'Active users', value: String(members.filter((x) => x.user.isActive).length) },
          {
            label: 'Password setup pending',
            value: String(members.filter((x) => x.user.mustChangePassword).length),
            tone: 'warning',
          },
          {
            label: 'Administrators',
            value: String(members.filter((x) => ['OWNER', 'ADMIN'].includes(x.role)).length),
          },
        ]}
      />
      <section className="panel settings-api-panel">
        <header className="settings-heading">
          <div>
            <h2>Team access</h2>
            <p>Roles are enforced by the API on every protected action.</p>
          </div>
          {canManage && (
            <div className="page-header__actions">
              <button className="button button--secondary" onClick={() => setRoleDialog('new')}>
                <ShieldCheck /> Create access level
              </button>
              <button className="button" onClick={onInvite}>
                <Users /> Onboard staff
              </button>
            </div>
          )}
        </header>
        <div className="data-table-wrap team-access-table">
          <table className="data-table">
            <thead>
              <tr>
                <th>User</th>
                <th>Email</th>
                <th>Contact</th>
                <th>Role</th>
                <th>Status</th>
                <th>Access</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.id}>
                  <td>
                    <span className="team-user-cell">
                      <i>{(member.user.firstName?.[0] || member.user.email[0]).toUpperCase()}</i>
                      <strong>
                        {[member.user.firstName, member.user.lastName].filter(Boolean).join(' ') ||
                          (member.role === 'OWNER'
                            ? 'Account owner'
                            : member.user.mustChangePassword
                              ? 'Invited user'
                              : member.user.email.split('@')[0])}
                      </strong>
                    </span>
                  </td>
                  <td>{member.user.email}</td>
                  <td>
                    <span className="user-contact">
                      <b>{member.user.phone || 'No phone'}</b>
                      <small>{member.user.address || 'No address provided'}</small>
                    </span>
                  </td>
                  <td>
                    <select
                      value={
                        member.customRoleId
                          ? `custom:${member.customRoleId}`
                          : `system:${member.role}`
                      }
                      disabled={!canManage || busy || member.role === 'OWNER'}
                      onChange={(event) => {
                        const [kind, value] = event.target.value.split(':');
                        onUpdate(
                          member.id,
                          kind === 'custom' ? { customRoleId: value } : { role: value },
                        );
                      }}
                    >
                      <optgroup label="System roles">
                        {roles
                          .filter((item) => item !== 'OWNER' || member.role === 'OWNER')
                          .map((item) => (
                            <option value={`system:${item}`} key={item}>
                              {item}
                            </option>
                          ))}
                      </optgroup>
                      {!!customRoles.length && (
                        <optgroup label="Custom roles">
                          {customRoles.map((item) => (
                            <option value={`custom:${item.id}`} key={item.id}>
                              {item.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </td>
                  <td>
                    <Badge>{member.user.mustChangePassword ? 'Invited' : 'Active'}</Badge>
                  </td>
                  <td>
                    <button
                      className={`mini-switch ${member.user.isActive ? 'on' : ''}`}
                      role="switch"
                      aria-checked={member.user.isActive}
                      disabled={!canManage || busy || member.role === 'OWNER'}
                      onClick={() => onUpdate(member.id, { isActive: !member.user.isActive })}
                    >
                      <i />
                    </button>
                  </td>
                  <td>
                    {canManage && member.role !== 'OWNER' && (
                      <button
                        className="row-action"
                        aria-label={`Edit ${member.user.email}`}
                        onClick={() => setEditingMember(member)}
                      >
                        <MoreHorizontal />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="panel settings-api-panel custom-roles-panel">
        <header className="settings-heading">
          <div>
            <h2>Organization access levels</h2>
            <p>Create organization-specific permission sets; each becomes available for team assignment.</p>
          </div>
        </header>
        <div className="custom-role-grid">
          {customRoles.map((item) => (
            <button key={item.id} onClick={() => canManage && setRoleDialog(item)}>
              <span>
                <strong>{item.name}</strong>
                <small>{item.description || 'No description'}</small>
              </span>
              <Badge>{item.baseRole}</Badge>
              <small>
                {item.permissions.length} permissions · {item._count?.memberships || 0} users
              </small>
            </button>
          ))}
          {!customRoles.length && (
            <p>
              No organization access levels yet. Add levels such as Cashier, Branch Manager, or
              Senior Accountant; they will be available when assigning team access.
            </p>
          )}
        </div>
      </section>
      {roleDialog && (
        <RoleDialog
          role={roleDialog === 'new' ? undefined : roleDialog}
          busy={busy}
          onClose={() => setRoleDialog(null)}
          onSubmit={(data) => {
            void onSaveRole(roleDialog === 'new' ? null : roleDialog.id, data).then(
              (saved) => saved && setRoleDialog(null),
            );
          }}
          onDelete={
            roleDialog === 'new'
              ? undefined
              : () => {
                  void onDeleteRole(roleDialog.id).then(
                    (deleted) => deleted && setRoleDialog(null),
                  );
                }
          }
        />
      )}
      {editingMember && (
        <UserDetailsDialog
          member={editingMember}
          busy={busy}
          onClose={() => setEditingMember(null)}
          onSubmit={(data) => {
            void onUpdate(editingMember.id, data).then(
              (updated) => updated && setEditingMember(null),
            );
          }}
          onDelete={() => {
            setMemberToDelete(editingMember);
            setEditingMember(null);
          }}
        />
      )}
      <ConfirmModal
        key={memberToDelete?.id ?? 'remove-user'}
        confirmation={
          memberToDelete
            ? {
                title: memberToDelete.user.mustChangePassword
                  ? 'Remove invited user?'
                  : 'Remove user?',
                message: `${memberToDelete.user.email} will immediately lose access to this organisation. This action cannot be undone.`,
                confirmLabel: 'Remove user',
                onConfirm: () =>
                  void onDelete(memberToDelete.id).then(
                    (deleted) => deleted && setMemberToDelete(null),
                  ),
              }
            : null
        }
        busy={busy}
        onClose={() => setMemberToDelete(null)}
      />
    </>
  );
}

function UserDetailsDialog({
  member,
  busy,
  onClose,
  onSubmit,
  onDelete,
}: {
  member: OrganizationMember;
  busy: boolean;
  onClose: () => void;
  onSubmit: (data: { firstName: string; lastName: string; phone: string; address: string }) => void;
  onDelete: () => void;
}) {
  return (
    <Modal
      open
      title="Edit user details"
      onClose={onClose}
      footer={
        <>
          <button
            className="button button--danger modal-delete-action"
            onClick={onDelete}
            disabled={busy}
          >
            <Trash2 size={16} /> Remove user
          </button>
          <button className="button button--secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button" form="user-details-form" disabled={busy} aria-busy={busy}>
            {busy ? 'Saving…' : 'Save details'}
          </button>
        </>
      }
    >
      <form
        id="user-details-form"
        className="form-grid"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          onSubmit({
            firstName: String(form.get('firstName') || ''),
            lastName: String(form.get('lastName') || ''),
            phone: String(form.get('phone') || ''),
            address: String(form.get('address') || ''),
          });
        }}
      >
        <label>
          First name
          <input name="firstName" defaultValue={member.user.firstName} required autoFocus />
        </label>
        <label>
          Last name
          <input name="lastName" defaultValue={member.user.lastName} required />
        </label>
        <label className="full">
          Email
          <input value={member.user.email} readOnly />
          <small>This is the staff member’s sign-in email.</small>
        </label>
        <label>
          Phone number
          <input name="phone" type="tel" defaultValue={member.user.phone} />
        </label>
        <label>
          Address
          <input name="address" defaultValue={member.user.address} />
        </label>
      </form>
    </Modal>
  );
}

const rolePermissions = [
  ['dashboard.view', 'View dashboard'],
  ['banking.view', 'View banking'],
  ['banking.accounts.view', 'View bank accounts'],
  ['banking.transactions.view', 'View bank transactions'],
  ['banking.reconciliation.view', 'View bank reconciliations'],
  ['banking.manage', 'Manage banking'],
  ['sales.view', 'View sales'],
  ['sales.manage', 'Manage sales'],
  ['credit.limit.create', 'Set initial customer credit limits'],
  ['credit.limit.adjust', 'Adjust existing customer credit limits'],
  ['credit.limit.approve', 'Approve customer credit limit exceptions'],
  ['purchases.view', 'View purchases'],
  ['purchases.manage', 'Manage purchases'],
  ['accounting.view', 'View accounting'],
  ['accounting.manage', 'Manage accounting'],
  ['inventory.view', 'View inventory'],
  ['inventory.manage', 'Manage inventory'],
  ['tax.manage', 'Manage tax rates and company tax jurisdiction (also assign Inventory: View)'],
  ['reports.view', 'View reports'],
  ['reports.export', 'Export reports'],
  ['reports.manage', 'Manage saved reports and workbook connections'],
  ['approvals.review', 'Review approvals'],
  ['users.view', 'View users'],
  ['users.manage', 'Manage users'],
  ['settings.manage', 'Manage settings'],
] as const;

function RoleDialog({
  role,
  busy,
  onClose,
  onSubmit,
  onDelete,
}: {
  role?: CustomRole;
  busy: boolean;
  onClose: () => void;
  onSubmit: (data: Omit<CustomRole, 'id' | '_count'>) => void;
  onDelete?: () => void;
}) {
  return (
    <Modal
      open
      title={role ? 'Edit access level' : 'Create access level'}
      onClose={onClose}
      footer={
        <>
          {onDelete && (
            <button
              className="button button--danger modal-delete-action"
              onClick={onDelete}
              disabled={busy || Boolean(role?._count?.memberships)}
            >
              {busy ? 'Working…' : 'Delete role'}
            </button>
          )}
          <button className="button button--secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button" form="custom-role-form" disabled={busy} aria-busy={busy}>
            {busy ? 'Saving…' : 'Save access level'}
          </button>
        </>
      }
    >
      <form
        id="custom-role-form"
        className="form-grid"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          onSubmit({
            name: String(form.get('name')),
            description: String(form.get('description') || ''),
            baseRole: String(form.get('baseRole')),
            permissions: form.getAll('permissions').map(String),
          });
        }}
      >
        <label>
          Access level name
          <input
            name="name"
            defaultValue={role?.name}
            placeholder="e.g. Cashier"
            required
            autoFocus
          />
        </label>
        <label>
          Base system role
          <select name="baseRole" defaultValue={role?.baseRole || 'MEMBER'}>
            {roles
              .filter((item) => item !== 'OWNER')
              .map((item) => (
                <option key={item}>{item}</option>
              ))}
          </select>
          <small>Permissions below determine this organisation-defined role's access.</small>
        </label>
        <label className="full">
          Description
          <input
            name="description"
            defaultValue={role?.description}
            placeholder="What this role is responsible for"
          />
        </label>
        <fieldset className="permission-picker full">
          <legend>Permissions</legend>
          {rolePermissions.map(([value, label]) => (
            <label key={value}>
              <input
                type="checkbox"
                name="permissions"
                value={value}
                defaultChecked={role?.permissions.includes(value)}
              />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
      </form>
    </Modal>
  );
}

function AccessDenied() {
  return (
    <div className="banking-alert" role="alert">
      You do not have permission to view this administration area.
    </div>
  );
}

function LocationDetails({
  selected,
  states,
  regions,
  branches,
  members,
  hierarchy,
}: {
  selected: { type: 'state' | 'region' | 'branch'; id: string } | null;
  states: LocationState[];
  regions: Region[];
  branches: Branch[];
  members: OrganizationMember[];
  hierarchy: LocationHierarchy;
}) {
  const [activity, setActivity] = useState<LocationActivity | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState('');
  const [activeBranchId, setActiveBranchId] = useState(() =>
    localStorage.getItem('cephas:active-branch'),
  );
  const loadActivity = async (kind: string) => {
    if (!selected) return;
    setActivityLoading(true);
    setActivityError('');
    try {
      setActivity(await organizationApi.locationActivity(selected.type, selected.id, kind));
    } catch (caught) {
      setActivityError(
        caught instanceof Error ? caught.message : 'Unable to load location activity',
      );
    } finally {
      setActivityLoading(false);
    }
  };
  if (!selected)
    return (
      <aside className="location-details">
        <MapPin />
        <strong>Select a location</strong>
        <p>
          Choose a location to inspect its structure, managers, and scoped business
          activity.
        </p>
      </aside>
    );
  const location =
    selected.type === 'state'
      ? states.find((item) => item.id === selected.id)
      : selected.type === 'region'
        ? regions.find((item) => item.id === selected.id)
        : branches.find((item) => item.id === selected.id);
  if (!location) return null;
  const regionIds =
    selected.type === 'state'
      ? hierarchy.levels === 2
        ? [selected.id]
        : regions.filter((item) => item.stateId === selected.id).map((item) => item.id)
      : selected.type === 'region'
        ? [selected.id]
        : [];
  const scopedBranches =
    selected.type === 'branch'
      ? branches.filter((item) => item.id === selected.id)
      : branches.filter((item) => regionIds.includes(item.regionId));
  const managers = (location.managerIds || [])
    .map((id) => members.find((member) => member.id === id))
    .filter(Boolean) as OrganizationMember[];
  return (
    <aside className="location-details location-details--active">
      <span className="location-details__level">
        Level {selected.type === 'state' ? '1' : selected.type === 'region' ? '2' : '3'} ·{' '}
        {selected.type === 'state' ? hierarchy.topLabel : selected.type === 'region' ? hierarchy.middleLabel : hierarchy.locationLabel}
      </span>
      <h3>{location.name}</h3>
      {selected.type === 'branch' && (
        <button
          className={`active-branch-button ${activeBranchId === selected.id ? 'active' : ''}`}
          onClick={() => {
            if (activeBranchId === selected.id) {
              localStorage.removeItem('cephas:active-branch');
              setActiveBranchId(null);
            } else {
              localStorage.setItem('cephas:active-branch', selected.id);
              setActiveBranchId(selected.id);
            }
          }}
        >
          <Check /> {activeBranchId === selected.id ? 'Active branch' : 'Use for new records'}
        </button>
      )}
      <div className="location-details__stats">
        <span>
          <b>{scopedBranches.length}</b>
          <small>{pluralize(hierarchy.locationLabel)}</small>
        </span>
        <span>
          <b>{managers.length}</b>
          <small>Managers</small>
        </span>
      </div>
      <h4>Assigned managers</h4>
      {managers.length ? (
        managers.map((manager) => (
          <div className="location-manager" key={manager.id}>
            <span>{(manager.user.firstName?.[0] || manager.user.email[0]).toUpperCase()}</span>
            <div>
              <strong>
                {[manager.user.firstName, manager.user.lastName].filter(Boolean).join(' ') ||
                  manager.user.email}
              </strong>
              <small>{manager.role.replaceAll('_', ' ')}</small>
            </div>
          </div>
        ))
      ) : (
        <p>No manager assigned. You can add one now or later.</p>
      )}
      <h4>Scoped activity</h4>
      <div className="location-scope-grid">
        {['Transactions', 'Sales', 'Customers', 'Purchases', 'Invoices'].map((label) => (
          <button key={label} onClick={() => void loadActivity(label.toLowerCase())}>
            <span>{label}</span>
            <ChevronRight />
          </button>
        ))}
      </div>
      <small className="location-scope-note">
        {scopedBranches.length} branch{scopedBranches.length === 1 ? '' : 'es'} in this scope.
        Unassigned organisation records are never shown as branch data.
      </small>
      {activityLoading && <p className="location-activity-message">Loading scoped activity…</p>}
      {activityError && (
        <p className="location-activity-message location-activity-message--error">
          {activityError}
        </p>
      )}
      {activity && !activityLoading && (
        <div className="location-activity">
          <header>
            <strong>{activity.kind}</strong>
            <small>
              {activity.total} record{activity.total === 1 ? '' : 's'}
            </small>
          </header>
          {activity.data.length ? (
            activity.data.map((row) => (
              <div className="location-activity__row" key={row.id}>
                <span>
                  <strong>
                    {row.label || row.displayName || row.description || row.recordType || 'Record'}
                  </strong>
                  <small>
                    {row.recordType || row.type || row.status || 'Active'}
                    {row.date ? ` · ${formatBusinessDate(row.date)}` : ''}
                  </small>
                </span>
                {row.amount && <b>{Number(row.amount).toLocaleString()}</b>}
              </div>
            ))
          ) : (
            <p className="location-activity-message">No assigned records in this scope yet.</p>
          )}
        </div>
      )}
    </aside>
  );
}

function AuditSection({
  logs,
  search,
  onSearch,
}: {
  logs: AuditEntry[];
  search: string;
  onSearch: (value: string) => void;
}) {
  return (
    <section className="panel settings-api-panel">
      <header className="settings-heading">
        <div>
          <h2>Recorded activity</h2>
          <p>Immutable organisation actions, newest first.</p>
        </div>
        <label className="audit-search">
          Search audit logs
          <input
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            placeholder="Action or area"
          />
        </label>
      </header>
      <div className="data-table-wrap">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Actor</th>
              <th>Action</th>
              <th>Area</th>
            </tr>
          </thead>
          <tbody>
            {logs.map((log) => (
              <tr key={log.id}>
                <td>{formatBusinessDateTime(log.createdAt)}</td>
                <td>{log.actor?.email || 'System'}</td>
                <td>{log.action.replaceAll('_', ' ').toLowerCase()}</td>
                <td>{log.entityType}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!logs.length && <Empty text="No audit activity has been recorded yet." />}
    </section>
  );
}

function CreateDialog({
  dialog,
  busy,
  currencies,
  members,
  customRoles,
  states,
  regions,
  hierarchy,
  editingState,
  editingRegion,
  editingBranch,
  editingCurrency,
  parentLocationId,
  onClose,
  onSubmit,
}: {
  dialog: 'state' | 'region' | 'branch' | 'currency' | 'invite' | null;
  busy: boolean;
  currencies: Currency[];
  members: OrganizationMember[];
  customRoles: CustomRole[];
  states: LocationState[];
  regions: Region[];
  hierarchy: LocationHierarchy;
  editingState?: LocationState;
  editingRegion?: Region;
  editingBranch?: Branch;
  editingCurrency?: Currency;
  parentLocationId: string | null;
  onClose: () => void;
  onSubmit: (kind: 'state' | 'region' | 'branch' | 'currency' | 'invite', form: FormData) => void;
}) {
  if (!dialog) return null;
  return (
    <Modal
      open
      onClose={onClose}
      title={
        dialog === 'state'
          ? editingState
            ? `Edit ${hierarchy.topLabel.toLowerCase()}`
            : `Create ${hierarchy.topLabel.toLowerCase()}`
          : dialog === 'region'
            ? editingRegion
              ? `Edit ${hierarchy.middleLabel.toLowerCase()}`
              : `Create ${hierarchy.middleLabel.toLowerCase()}`
            : dialog === 'branch'
              ? editingBranch
                ? `Edit ${hierarchy.locationLabel.toLowerCase()}`
                : `Add ${hierarchy.locationLabel.toLowerCase()}`
              : dialog === 'currency'
                ? editingCurrency
                  ? 'Edit currency'
                  : 'Add currency'
                : 'Onboard staff member'
      }
      footer={
        <>
          <button className="button button--secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button" form="organization-dialog" disabled={busy} aria-busy={busy}>
            {busy ? 'Working…' : dialog === 'invite' ? 'Send invitation' : 'Save'}
          </button>
        </>
      }
    >
      <form
        id="organization-dialog"
        className="form-grid"
        autoComplete="off"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          onSubmit(dialog, new FormData(event.currentTarget));
        }}
      >
        {(dialog === 'state' || dialog === 'region' || dialog === 'branch') && (
          <>
            {dialog === 'region' && (
              <label className="full">
                {hierarchy.topLabel}
                <select
                  name="stateId"
                  defaultValue={editingRegion?.stateId || parentLocationId || ''}
                  required
                >
                  {states.map((state) => (
                    <option value={state.id} key={state.id}>
                      {state.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {dialog === 'branch' && (
              <label className="full">
                {hierarchy.levels === 2 ? hierarchy.topLabel : hierarchy.middleLabel}
                <select
                  name="regionId"
                  defaultValue={editingBranch?.regionId || parentLocationId || ''}
                  required
                >
                  {hierarchy.levels === 2
                    ? states.map((state) => <option value={state.id} key={state.id}>{state.name}</option>)
                    : regions.map((region) => (
                      <option value={region.id} key={region.id}>
                        {states.find((state) => state.id === region.stateId)?.name} / {region.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {dialog !== 'branch' && (
              <label className="full">
                {dialog === 'state' ? hierarchy.topLabel : hierarchy.middleLabel} name
                <input
                  name="name"
                  defaultValue={dialog === 'state' ? editingState?.name : editingRegion?.name}
                  required
                  autoFocus
                />
              </label>
            )}
          </>
        )}
        {dialog === 'branch' && (
          <>
            <label>
              {hierarchy.locationLabel} name
              <input name="organizationBranchName" autoComplete="off" defaultValue={editingBranch?.name} required autoFocus />
            </label>
            <label>
              Address
              <input name="address" defaultValue={editingBranch?.address} required />
            </label>
            <label className="full">
              Status
              <select name="status" defaultValue={editingBranch?.status ?? 'Active'}>
                <option>Active</option>
                <option>Inactive</option>
              </select>
            </label>
          </>
        )}
        {(dialog === 'state' || dialog === 'region' || dialog === 'branch') && (
          <fieldset className="manager-picker full">
            <legend>
              Managers <small>Optional · assign now or later</small>
            </legend>
            {members
              .filter((member) => member.user.isActive)
              .map((member) => {
                const selectedManagers =
                  dialog === 'state'
                    ? editingState?.managerIds
                    : dialog === 'region'
                      ? editingRegion?.managerIds
                      : editingBranch?.managerIds;
                return (
                  <label key={member.id}>
                    <input
                      type="checkbox"
                      name="managerIds"
                      value={member.id}
                      defaultChecked={selectedManagers?.includes(member.id)}
                    />
                    <span>
                      <strong>
                        {[member.user.firstName, member.user.lastName].filter(Boolean).join(' ') ||
                          member.user.email}
                      </strong>
                      <small>{member.role.replaceAll('_', ' ')}</small>
                    </span>
                  </label>
                );
              })}
            {!members.length && <p>Add organisation users before assigning managers.</p>}
          </fieldset>
        )}
        {dialog === 'currency' && (
          <>
            <label>
              ISO 4217 currency code
              <input name="currencyIsoCode" autoComplete="off" list="iso4217-settings-currency-codes" defaultValue={editingCurrency?.code} maxLength={3} minLength={3} pattern="[A-Za-z]{3}" autoCapitalize="characters" required autoFocus disabled={Boolean(editingCurrency)} />
              <datalist id="iso4217-settings-currency-codes">{currencyCatalogue.map(([code]) => <option key={code} value={code} />)}</datalist>
              {editingCurrency && <input type="hidden" name="currencyIsoCode" value={editingCurrency.code} />}
              <small>Enter any internationally recognised three-letter ISO code.</small>
            </label>
            <label>
              Currency name
              <input name="currencyDisplayName" autoComplete="off" defaultValue={editingCurrency?.name} maxLength={80} required />
            </label>
            <label>
              Currency symbol
              <input name="symbol" defaultValue={editingCurrency?.symbol} maxLength={16} required />
            </label>
            <label>
              Exchange rate
              <input
                name="rate"
                defaultValue={editingCurrency?.rate ?? ''}
                required
                type="number"
                min="0.000001"
                step="any"
              />
              <small>Amount of this currency equal to one unit of the default currency.</small>
            </label>
            <label className="full">
              Status
              <select name="active" defaultValue={String(editingCurrency?.active ?? true)}>
                <option value="true">Active</option>
                <option value="false">Inactive</option>
              </select>
            </label>
            {currencies.length > 12 && (
              <small className="full">
                Review whether every configured currency is still needed.
              </small>
            )}
          </>
        )}
        {dialog === 'invite' && (
          <>
            <label>
              First name
              <input name="firstName" required autoFocus />
            </label>
            <label>
              Last name
              <input name="lastName" required />
            </label>
            <label className="full">
              Work email
              <input name="email" type="email" required />
              <small>We’ll create their staff account and email a temporary password.</small>
            </label>
            <label>
              Phone number
              <input name="phone" type="tel" placeholder="e.g. +234…" />
            </label>
            <label>
              Address
              <input name="address" placeholder="Home or contact address" />
            </label>
            <label className="full">
              Base access
              <select name="role" defaultValue="MEMBER">
                {roles
                  .filter((item) => item !== 'OWNER')
                  .map((item) => (
                    <option key={item}>{item}</option>
                  ))}
              </select>
            </label>
            {!!customRoles.length && (
              <label className="full">
                Custom role <small>Optional; applies an organisation-defined access profile.</small>
                <select name="customRoleId" defaultValue="">
                  <option value="">No custom role</option>
                  {customRoles.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.name} · {item.baseRole}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}
      </form>
    </Modal>
  );
}
