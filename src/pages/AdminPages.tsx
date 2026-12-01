import { useEffect, useState, type FormEvent } from 'react';
import {
  Bell,
  Building2,
  Check,
  ChevronRight,
  Coins,
  CreditCard,
  Database,
  Globe2,
  KeyRound,
  LockKeyhole,
  LogOut,
  Mail,
  MapPin,
  MessageSquare,
  MoreHorizontal,
  Plus,
  ShieldCheck,
  Smartphone,
  UserRound,
  Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { DataTable } from '@/components/ui/DataTable';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatsGrid } from '@/components/ui/StatsGrid';
import { confirmAction } from '@/utils/actions';
import { getReportingTimeZone } from '@/utils/financial-configuration';
import { authApi } from '@/services/auth';
import { organizationApi, type CustomRole } from '@/services/organization';

const rolePermissionGroups = [
  { module: 'Dashboard', permissions: [{ key: 'dashboard.view', label: 'View' }] },
  {
    module: 'Banking',
    permissions: [
      { key: 'banking.view', label: 'View' },
      { key: 'banking.accounts.view', label: 'View accounts' },
      { key: 'banking.transactions.view', label: 'View transactions' },
      { key: 'banking.reconciliation.view', label: 'View reconciliation' },
      { key: 'banking.manage', label: 'Manage' },
    ],
  },
  {
    module: 'Sales',
    permissions: [
      { key: 'sales.view', label: 'View' },
      { key: 'sales.manage', label: 'Manage' },
      { key: 'credit.limit.create', label: 'Set initial customer credit limits' },
      { key: 'credit.limit.adjust', label: 'Adjust existing customer credit limits' },
      { key: 'credit.limit.approve', label: 'Approve customer credit limit exceptions' },
    ],
  },
  {
    module: 'Purchases',
    permissions: [
      { key: 'purchases.view', label: 'View' },
      { key: 'purchases.manage', label: 'Manage' },
    ],
  },
  {
    module: 'Accounting',
    permissions: [
      { key: 'accounting.view', label: 'View' },
      { key: 'accounting.manage', label: 'Manage' },
    ],
  },
  {
    module: 'Inventory',
    permissions: [
      { key: 'inventory.view', label: 'View' },
      { key: 'inventory.manage', label: 'Manage' },
      { key: 'tax.manage', label: 'Manage tax rates and company tax jurisdiction (also assign Inventory: View)' },
    ],
  },
  {
    module: 'Reports',
    permissions: [
      { key: 'reports.view', label: 'View' },
      { key: 'reports.export', label: 'Export' },
      { key: 'reports.manage', label: 'Manage saved reports and workbook connections' },
    ],
  },
  { module: 'Approvals', permissions: [{ key: 'approvals.review', label: 'Review' }] },
  {
    module: 'Users',
    permissions: [
      { key: 'users.view', label: 'View' },
      { key: 'users.manage', label: 'Manage' },
    ],
  },
  { module: 'Settings', permissions: [{ key: 'settings.manage', label: 'Manage' }] },
];

export function UsersPage() {
  const [modal, setModal] = useState(false);
  const [roleModal, setRoleModal] = useState(false);
  const [editingRole, setEditingRole] = useState(false);
  const [selectedRole, setSelectedRole] = useState('Accountant');
  const [permissionEditing, setPermissionEditing] = useState(false);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [roleName, setRoleName] = useState('');
  const [roleBase, setRoleBase] = useState('MEMBER');
  const [roleDescription, setRoleDescription] = useState('');
  const [roles, setRoles] = useState<CustomRole[]>([]);
  const [roleError, setRoleError] = useState('');
  useEffect(() => {
    void organizationApi
      .roles()
      .then((items) => {
        setRoles(items);
        if (items[0]) {
          setSelectedRole(items[0].name);
          setPermissions(items[0].permissions);
        }
      })
      .catch(() => setRoleError('Unable to load roles'));
  }, []);
  const selectedRoleData = roles.find((role) => role.name === selectedRole);
  const openRoleEditor = (editing: boolean) => {
    setEditingRole(editing);
    setRoleName(editing ? (selectedRoleData?.name ?? '') : '');
    setRoleBase(editing ? (selectedRoleData?.baseRole ?? 'MEMBER') : 'MEMBER');
    setRoleDescription(editing ? (selectedRoleData?.description ?? '') : '');
    setPermissions(editing ? (selectedRoleData?.permissions ?? []) : []);
    setRoleError('');
    setRoleModal(true);
  };
  const togglePermission = (key: string) =>
    setPermissions((current) =>
      current.includes(key)
        ? current.filter((permission) => permission !== key)
        : [...current, key],
    );
  const rows = [
    ['Tobi Adeyemi', 'tobi@acme.ng', 'Finance Manager', 'Lagos HQ', 'Active'],
    ['Ada Okafor', 'ada@acme.ng', 'Accountant', 'All branches', 'Active'],
    ['Emeka Okoro', 'emeka@acme.ng', 'Procurement', 'Lagos HQ', 'Active'],
    ['Aisha Bello', 'aisha@acme.ng', 'Sales', 'Abuja', 'Pending invite'],
    ['John Mensah', 'john@acme.ng', 'Auditor', 'Read-only', 'Active'],
  ];
  return (
    <>
      <PageHeader
        title="Users & roles"
        description="Control access with granular view, create, edit, delete, approve, and export permissions."
        action="Invite user"
        onAction={() => setModal(true)}
      />
      <StatsGrid
        stats={[
          { label: 'Active users', value: '36', change: 'of 50 seats' },
          { label: 'Pending invites', value: '4', change: 'Expires in 5 days', tone: 'warning' },
          { label: 'Roles', value: '9', change: '2 custom' },
          { label: 'MFA enabled', value: '92%', change: '33 users', tone: 'positive' },
        ]}
      />
      <section className="users-grid">
        <div className="panel register-panel">
          <DataTable
            columns={[
              { key: 'name', label: 'User' },
              { key: 'email', label: 'Email' },
              { key: 'role', label: 'Role' },
              { key: 'scope', label: 'Access scope' },
              { key: 'status', label: 'Status' },
            ]}
            rows={rows.map((x) => ({
              name: x[0],
              email: x[1],
              role: x[2],
              scope: x[3],
              status: x[4],
            }))}
          />
        </div>
        <aside className="panel role-list">
          <header>
            <h2>Roles</h2>
            <div className="role-list__actions">
              <button aria-label="Edit selected role" onClick={() => openRoleEditor(true)}>
                <MoreHorizontal />
              </button>
              <button aria-label="Add role" onClick={() => openRoleEditor(false)}>
                <Plus />
              </button>
            </div>
          </header>
          {roleError && <p className="form-error">{roleError}</p>}
          {roles.map((x) => (
            <button
              className={selectedRole === x.name ? 'active' : ''}
              key={x.id}
              onClick={() => {
                setSelectedRole(x.name);
                setPermissions(x.permissions);
                setPermissionEditing(false);
              }}
            >
              <span>
                <strong>{x.name}</strong>
                <small>{x.description || x.baseRole}</small>
              </span>
              <b>{x._count?.memberships ?? 0}</b>
              <ChevronRight />
            </button>
          ))}
        </aside>
      </section>
      <section className="panel permission-matrix">
        <header>
          <div>
            <h2>{selectedRole} permissions</h2>
            <p>Permissions apply across assigned branches.</p>
          </div>
          <button
            className="button button--secondary"
            onClick={() => {
              if (!permissionEditing) {
                setPermissionEditing(true);
                return;
              }
              if (!selectedRoleData) return;
              void organizationApi
                .updateRole(selectedRoleData.id, {
                  name: selectedRoleData.name,
                  baseRole: selectedRoleData.baseRole,
                  description: selectedRoleData.description,
                  permissions,
                })
                .then((updatedRole) => {
                  setRoles((items) =>
                    items.map((item) => (item.id === updatedRole.id ? updatedRole : item)),
                  );
                  setPermissionEditing(false);
                  confirmAction(`${selectedRole} permissions saved`);
                })
                .catch(() => setRoleError('Unable to save role permissions'));
            }}
          >
            {permissionEditing ? 'Save permissions' : 'Edit permissions'}
          </button>
        </header>
        {roleError && <p className="form-error">{roleError}</p>}
        <div className="role-permission-grid">
          {rolePermissionGroups.map((group) => (
            <fieldset className="role-permission-group" key={group.module}>
              <legend>{group.module}</legend>
              {group.permissions.map((permission) => (
                <label key={permission.key}>
                  <input
                    type="checkbox"
                    checked={permissions.includes(permission.key)}
                    disabled={!permissionEditing}
                    onChange={() => togglePermission(permission.key)}
                  />
                  {permission.label}
                </label>
              ))}
            </fieldset>
          ))}
        </div>
      </section>
      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title="Invite a team member"
        footer={
          <button className="button" onClick={() => setModal(false)}>
            Send invitation
          </button>
        }
      >
        <div className="form-grid">
          <label className="full">
            Work email
            <input placeholder="person@company.com" />
          </label>
          <label>
            Role
            <select>
              <option>Accountant</option>
              <option>Finance Manager</option>
              <option>Sales</option>
              <option>Auditor</option>
            </select>
          </label>
          <label>
            Branch access
            <select>
              <option>All branches</option>
              <option>Lagos Head Office</option>
              <option>Abuja Branch</option>
            </select>
          </label>
        </div>
      </Modal>
      <Modal
        open={roleModal}
        onClose={() => setRoleModal(false)}
        title={editingRole ? `Edit ${selectedRole}` : 'Create role'}
        footer={
          <>
            <button className="button button--secondary" onClick={() => setRoleModal(false)}>
              Cancel
            </button>
            <button className="button" type="submit" form="role-form">
              {editingRole ? 'Save role' : 'Create role'}
            </button>
          </>
        }
      >
        <form
          id="role-form"
          className="form-grid"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            const data = {
              name: roleName.trim(),
              baseRole: roleBase,
              description: roleDescription.trim(),
              permissions,
            };
            void (
              editingRole && selectedRoleData
                ? organizationApi.updateRole(selectedRoleData.id, data)
                : organizationApi.createRole(data)
            )
              .then((role) => {
                setRoles((items) =>
                  editingRole
                    ? items.map((item) => (item.id === role.id ? role : item))
                    : [...items, role],
                );
                setSelectedRole(role.name);
                setPermissions(role.permissions);
                setPermissionEditing(false);
                setRoleModal(false);
              })
              .catch(() =>
                setRoleError(
                  'Unable to save role. Check that the name is unique and permissions are valid.',
                ),
              );
          }}
        >
          <label>
            Role name
            <input
              name="name"
              required
              maxLength={80}
              placeholder="e.g. Cashier"
              value={roleName}
              onChange={(event) => setRoleName(event.target.value)}
              autoFocus
            />
          </label>
          <label>
            Access level
            <select
              name="baseRole"
              required
              value={roleBase}
              onChange={(event) => setRoleBase(event.target.value)}
            >
              <option value="MEMBER">MEMBER</option>
              <option value="AUDITOR">AUDITOR</option>
              <option value="ACCOUNTANT">ACCOUNTANT</option>
              <option value="FINANCE_MANAGER">FINANCE_MANAGER</option>
              <option value="SALES_MANAGER">SALES_MANAGER</option>
              <option value="INVENTORY_MANAGER">INVENTORY_MANAGER</option>
              <option value="ADMIN">ADMIN</option>
            </select>
            <small className="form-hint">
              The base role supports workflow checks; the permissions below control this profile’s access.
            </small>
          </label>
          <label className="full">
            Description
            <input
              name="description"
              required
              maxLength={240}
              placeholder="What this role is responsible for"
              value={roleDescription}
              onChange={(event) => setRoleDescription(event.target.value)}
            />
          </label>
          <fieldset className="role-permission-picker full">
            <legend>Permissions</legend>
            <div className="role-permission-grid">
              {rolePermissionGroups.map((group) => (
                <fieldset className="role-permission-group" key={group.module}>
                  <legend>{group.module}</legend>
                  {group.permissions.map((permission) => (
                    <label key={permission.key}>
                      <input
                        type="checkbox"
                        checked={permissions.includes(permission.key)}
                        onChange={() => togglePermission(permission.key)}
                      />
                      {permission.label}
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>
          </fieldset>
          {roleError && <p className="form-error full">{roleError}</p>}
        </form>
      </Modal>
    </>
  );
}

export function SettingsPage({
  type = 'settings',
  onboardingComplete = true,
  onResumeOnboarding,
}: {
  type?: string;
  onboardingComplete?: boolean;
  onResumeOnboarding?: () => void;
}) {
  const sections = [
    ['Organisation', Building2, 'Business details, fiscal year and preferences'],
    ['Branches & departments', MapPin, 'Locations, warehouses, departments and cost centres'],
    ['Currencies', Coins, 'Base currency, exchange rates and revaluation'],
    ['Taxes', Globe2, 'Jurisdictions, rates and exemptions'],
    ['Invoices & documents', CreditCard, 'Numbering, templates, terms and reminders'],
    ['Notifications', Bell, 'Email, push, SMS and WhatsApp channels'],
    ['Security', ShieldCheck, 'MFA, sessions, access policies and backups'],
    ['Integrations', Database, 'Banks, payments, HR, POS and productivity apps'],
  ];
  const initialSection =
    type === 'branches'
      ? 1
      : type === 'currencies'
        ? 2
        : type === 'security'
          ? 6
          : type === 'integrations'
            ? 7
            : 0;
  const [selected, setSelected] = useState(initialSection);
  return (
    <>
      <PageHeader
        title={
          type === 'security'
            ? 'Security'
            : type === 'integrations'
              ? 'Integrations'
              : type === 'branches'
                ? 'Branches & cost centres'
                : type === 'currencies'
                  ? 'Currencies & exchange rates'
                  : 'Settings'
        }
        description="Configure your organisation, financial controls, automation, and connected services."
      />
      <div className="settings-layout">
        <aside className="settings-nav">
          {sections.map(([name, Icon, desc], i) => (
            <button
              className={i === selected ? 'active' : ''}
              key={String(name)}
              onClick={() => setSelected(i)}
            >
              <Icon />
              <span>
                <strong>{String(name)}</strong>
                <small>{String(desc)}</small>
              </span>
              <ChevronRight />
            </button>
          ))}
        </aside>
        <section className="settings-main panel">
          {selected === 0 ? (
            <OrganisationSettings
              onboardingComplete={onboardingComplete}
              onResumeOnboarding={onResumeOnboarding}
            />
          ) : selected === 1 ? (
            <BranchSettings />
          ) : selected === 2 ? (
            <CurrencySettings />
          ) : selected === 6 ? (
            <SecuritySettings />
          ) : selected === 7 ? (
            <Integrations />
          ) : (
            <SettingsPlaceholder
              title={String(sections[selected][0])}
              description={String(sections[selected][2])}
            />
          )}
        </section>
      </div>
    </>
  );
}

function SettingsPlaceholder({ title, description }: { title: string; description: string }) {
  return (
    <>
      <header className="settings-heading">
        <h2>{title}</h2>
        <p>{description}</p>
      </header>
      <div className="form-grid">
        <label>
          Default policy
          <select>
            <option>Organisation default</option>
            <option>Custom</option>
          </select>
        </label>
        <label>
          Status
          <select>
            <option>Enabled</option>
            <option>Disabled</option>
          </select>
        </label>
        <label className="full">
          Notes
          <textarea placeholder={`Add notes for ${title.toLowerCase()}`} />
        </label>
      </div>
      <div className="settings-save">
        <span>Changes apply across the organisation</span>
        <button className="button" onClick={() => confirmAction(`${title} settings saved`)}>
          Save changes
        </button>
      </div>
    </>
  );
}

function OrganisationSettings({
  onboardingComplete,
  onResumeOnboarding,
}: {
  onboardingComplete: boolean;
  onResumeOnboarding?: () => void;
}) {
  const [savedAt, setSavedAt] = useState('Not saved in this session');
  return (
    <>
      {!onboardingComplete && (
        <div className="onboarding-resume">
          <div>
            <strong>Finish setting up your organisation</strong>
            <p>
              Your saved onboarding details are waiting. Complete the remaining steps to configure
              financial defaults, taxes, structure, and team access.
            </p>
          </div>
          <button className="button" onClick={onResumeOnboarding}>
            Resume setup
          </button>
        </div>
      )}
      <header className="settings-heading">
        <h2>Organisation profile</h2>
        <p>Legal and contact information used on financial documents.</p>
      </header>
      <div className="company-logo-upload">
        <span>AC</span>
        <div>
          <strong>Company logo</strong>
          <p>PNG or SVG, at least 256 × 256px.</p>
          <label className="button button--secondary">
            Replace logo
            <input
              type="file"
              accept="image/png,image/svg+xml"
              hidden
              onChange={(event) =>
                event.target.files?.[0] && confirmAction(`${event.target.files[0].name} selected`)
              }
            />
          </label>
        </div>
      </div>
      <div className="form-grid">
        <label>
          Business name
          <input defaultValue="Acme Holdings" />
        </label>
        <label>
          Legal name
          <input defaultValue="Acme Holdings Limited" />
        </label>
        <label>
          Registration number
          <input defaultValue="RC 1458230" />
        </label>
        <label>
          Tax ID
          <input defaultValue="01839201-0001" />
        </label>
        <label>
          Industry
          <select>
            <option>Professional services</option>
          </select>
        </label>
        <label>
          Business type
          <select>
            <option>Limited liability company</option>
          </select>
        </label>
        <label className="full">
          Registered address
          <textarea defaultValue="12 Admiralty Way, Lekki Phase 1, Lagos, Nigeria" />
        </label>
      </div>
      <hr />
      <header className="settings-heading">
        <h2>Financial preferences</h2>
        <p>Core accounting rules for this organisation.</p>
      </header>
      <div className="form-grid">
        <label>
          Base currency
          <select>
            <option>NGN · Nigerian Naira</option>
          </select>
        </label>
        <label>
          Fiscal year
          <select>
            <option>January – December</option>
          </select>
        </label>
        <label>
          Accounting method
          <select>
            <option>Accrual basis</option>
            <option>Cash basis</option>
          </select>
        </label>
        <label>
          Inventory valuation
          <select>
            <option>Weighted average</option>
            <option>FIFO</option>
          </select>
        </label>
      </div>
      <div className="settings-save">
        <span>{savedAt}</span>
        <button
          className="button"
          onClick={() => {
            setSavedAt(
              `Saved ${new Intl.DateTimeFormat('en-NG', { hour: '2-digit', minute: '2-digit', timeZone: getReportingTimeZone() }).format(new Date())}`,
            );
            confirmAction('Organisation settings saved');
          }}
        >
          Save changes
        </button>
      </div>
    </>
  );
}
type Branch = { name: string; address: string; details: string; status: string };

function BranchSettings() {
  const [branches, setBranches] = useState<Branch[]>([
    {
      name: 'Lagos Head Office',
      address: '12 Admiralty Way, Lekki',
      details: '24 users · 2 warehouses',
      status: 'Primary',
    },
    {
      name: 'Abuja Branch',
      address: 'Central Business District',
      details: '8 users · 1 warehouse',
      status: 'Active',
    },
    {
      name: 'Ibadan Branch',
      address: 'Bodija, Ibadan',
      details: '4 users · 1 warehouse',
      status: 'Active',
    },
    {
      name: 'Port Harcourt Branch',
      address: 'GRA Phase 2',
      details: '3 users · 1 warehouse',
      status: 'Active',
    },
  ]);
  const [departments, setDepartments] = useState([
    'Finance',
    'Sales',
    'Marketing',
    'HR',
    'Operations',
    'IT',
    'Production',
  ]);
  const [dialog, setDialog] = useState<'branch' | 'department' | null>(null);
  const [editing, setEditing] = useState<Branch | null>(null);
  const closeDialog = () => {
    setDialog(null);
    setEditing(null);
  };
  const saveBranch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const branch = {
      name: String(data.get('name')),
      address: String(data.get('address')),
      details: String(data.get('details') || '0 users · 0 warehouses'),
      status: editing?.status ?? 'Active',
    };
    setBranches((items) =>
      editing
        ? items.map((item) => (item.name === editing.name ? branch : item))
        : [...items, branch],
    );
    closeDialog();
  };
  const saveDepartment = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name')).trim();
    if (name && !departments.some((item) => item.toLowerCase() === name.toLowerCase()))
      setDepartments((items) => [...items, name]);
    closeDialog();
  };
  return (
    <>
      <header className="settings-heading">
        <h2>Organisation structure</h2>
        <p>Manage reporting entities, teams, stock locations, and cost allocation.</p>
        <button className="button" onClick={() => setDialog('branch')}>
          <Plus />
          Add branch
        </button>
      </header>
      {branches.map((branch) => (
        <div className="branch-row" key={branch.name}>
          <span>
            <Building2 />
          </span>
          <div>
            <strong>{branch.name}</strong>
            <small>
              {branch.address} · {branch.details}
            </small>
          </div>
          <Badge>{branch.status}</Badge>
          <button
            className="row-action"
            aria-label={`Edit ${branch.name}`}
            onClick={() => {
              setEditing(branch);
              setDialog('branch');
            }}
          >
            <MoreHorizontal />
          </button>
        </div>
      ))}
      <header className="settings-heading secondary">
        <h2>Departments & cost centres</h2>
        <button className="button button--secondary" onClick={() => setDialog('department')}>
          <Plus />
          Add department
        </button>
      </header>
      <div className="tag-list">
        {departments.map((name) => (
          <span key={name}>
            {name}
            <button
              aria-label={`Remove ${name}`}
              onClick={() => setDepartments((items) => items.filter((item) => item !== name))}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <Modal
        open={dialog === 'branch'}
        onClose={closeDialog}
        title={editing ? 'Edit branch' : 'Add branch'}
        footer={
          <>
            <button className="button button--secondary" onClick={closeDialog}>
              Cancel
            </button>
            <button className="button" type="submit" form="branch-form">
              Save branch
            </button>
          </>
        }
      >
        <form id="branch-form" className="form-grid" autoComplete="off" onSubmit={saveBranch}>
          <label className="full">
            Branch name
            <input name="name" defaultValue={editing?.name} required />
          </label>
          <label className="full">
            Address
            <input name="address" defaultValue={editing?.address} required />
          </label>
          <label className="full">
            Capacity summary
            <input
              name="details"
              defaultValue={editing?.details}
              placeholder="0 users · 0 warehouses"
            />
          </label>
        </form>
      </Modal>
      <Modal
        open={dialog === 'department'}
        onClose={closeDialog}
        title="Add department"
        footer={
          <>
            <button className="button button--secondary" onClick={closeDialog}>
              Cancel
            </button>
            <button className="button" type="submit" form="department-form">
              Add department
            </button>
          </>
        }
      >
        <form id="department-form" className="form-grid" autoComplete="off" onSubmit={saveDepartment}>
          <label className="full">
            Department name
            <input name="name" autoFocus required />
          </label>
        </form>
      </Modal>
    </>
  );
}
function CurrencySettings() {
  const [currencies, setCurrencies] = useState([
    ['NGN', 'Nigerian Naira', '₦', '1.0000', 'Base currency'],
    ['USD', 'US Dollar', '$', '1,592.4500', 'Active'],
    ['GBP', 'British Pound', '£', '2,055.8400', 'Active'],
    ['EUR', 'Euro', '€', '1,753.2100', 'Active'],
  ]);
  const [currencyDialog, setCurrencyDialog] = useState(false);
  const [editingCurrency, setEditingCurrency] = useState<string[] | null>(null);
  const openCurrencyDialog = (currency: string[] | null = null) => {
    setEditingCurrency(currency);
    setCurrencyDialog(true);
  };
  return (
    <>
      <header className="settings-heading">
        <h2>Currency management</h2>
        <p>Record foreign transactions and recognise realised or unrealised gains and losses.</p>
        <button className="button" onClick={() => openCurrencyDialog()}>
          <Plus />
          Add currency
        </button>
      </header>
      {currencies.map((x) => (
        <div className="currency-row" key={x[0]}>
          <b>{x[0]}</b>
          <span>
            <strong>{x[1]}</strong>
            <small>Symbol: {x[2]}</small>
          </span>
          <span>
            <small>1 {x[0]} equals</small>
            <strong>₦{x[3]}</strong>
          </span>
          <Badge>{x[4]}</Badge>
          <button
            className="row-action"
            aria-label={`Edit ${x[0]}`}
            onClick={() => openCurrencyDialog(x)}
          >
            <MoreHorizontal />
          </button>
        </div>
      ))}
      <Modal
        open={currencyDialog}
        onClose={() => setCurrencyDialog(false)}
        title={editingCurrency ? `Edit ${editingCurrency[0]}` : 'Add currency'}
        footer={
          <>
            <button className="button button--secondary" onClick={() => setCurrencyDialog(false)}>
              Cancel
            </button>
            <button className="button" type="submit" form="currency-form">
              Save currency
            </button>
          </>
        }
      >
        <form
          id="currency-form"
          className="form-grid"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const currency = [
              String(form.get('code') ?? '').toUpperCase(),
              String(form.get('name') ?? ''),
              String(form.get('symbol') ?? ''),
              String(form.get('rate') ?? ''),
              editingCurrency?.[4] ?? 'Active',
            ];
            setCurrencies((items) =>
              editingCurrency
                ? items.map((item) => (item[0] === editingCurrency[0] ? currency : item))
                : [...items, currency],
            );
            setCurrencyDialog(false);
          }}
        >
          <label>
            Currency code
            <input name="code" defaultValue={editingCurrency?.[0]} maxLength={3} required />
          </label>
          <label>
            Currency name
            <input name="name" defaultValue={editingCurrency?.[1]} required />
          </label>
          <label>
            Symbol
            <input name="symbol" defaultValue={editingCurrency?.[2]} required />
          </label>
          <label>
            Exchange rate
            <input name="rate" defaultValue={editingCurrency?.[3]} inputMode="decimal" required />
          </label>
        </form>
      </Modal>
    </>
  );
}
function SecuritySettings() {
  const controls: Array<[LucideIcon, string, string, boolean]> = [
    [
      Smartphone,
      'Require multi-factor authentication',
      'Enforced for owners, admins, and finance roles',
      true,
    ],
    [
      LockKeyhole,
      'Strong password policy',
      'Minimum 8 characters and breached-password checks',
      true,
    ],
    [KeyRound, 'Session controls', 'Sign out after 30 minutes of inactivity', true],
    [Database, 'Encrypted backups', 'Daily backups with point-in-time recovery', true],
    [Mail, 'Login alerts', 'Notify users of new devices and unusual access', true],
    [ShieldCheck, 'IP allowlist', 'Restrict administrator access to trusted networks', false],
  ];
  const [enabled, setEnabled] = useState<Record<string, boolean>>(
    Object.fromEntries(controls.map(([, title, , on]) => [title, on])),
  );
  return (
    <>
      <header className="settings-heading">
        <h2>Security posture</h2>
        <p>Protect financial data with strong access controls.</p>
      </header>
      <div className="security-score">
        <div>
          <ShieldCheck />
        </div>
        <span>
          <strong>Strong security posture</strong>
          <p>5 of 6 recommended controls are enabled.</p>
          <i>
            <b />
          </i>
        </span>
        <b>86%</b>
      </div>
      {controls.map(([Icon, title, desc]) => (
        <div className="setting-toggle" key={title}>
          <Icon />
          <span>
            <strong>{title}</strong>
            <small>{desc}</small>
          </span>
          <button
            className={enabled[title] ? 'on' : ''}
            role="switch"
            aria-checked={enabled[title]}
            aria-label={title}
            onClick={() => setEnabled((items) => ({ ...items, [title]: !items[title] }))}
          >
            <i />
          </button>
        </div>
      ))}
    </>
  );
}
function Integrations() {
  const [connected, setConnected] = useState(['Cephas POS', 'Cephas HR', 'Paystack', 'GTBank']);
  return (
    <>
      <header className="settings-heading">
        <h2>Connected apps</h2>
        <p>Connect the tools that power your financial operations.</p>
      </header>
      <div className="integration-grid">
        {[
          ['Cephas POS', 'Sales & inventory', 'CP', 'Connected'],
          ['Cephas HR', 'Payroll & employees', 'CH', 'Connected'],
          ['Paystack', 'Online payments', 'P', 'Connected'],
          ['GTBank', 'Open banking feed', 'GT', 'Connected'],
          ['Microsoft 365', 'Documents & identity', 'M', 'Connect'],
          ['WhatsApp Business', 'Customer messaging', 'W', 'Connect'],
        ].map((x) => (
          <article key={x[0]}>
            <span>{x[2]}</span>
            <div>
              <strong>{x[0]}</strong>
              <small>{x[1]}</small>
            </div>
            <button
              className={connected.includes(String(x[0])) ? 'connected' : ''}
              onClick={() =>
                setConnected((items) =>
                  items.includes(String(x[0]))
                    ? items.filter((item) => item !== x[0])
                    : [...items, String(x[0])],
                )
              }
            >
              {connected.includes(String(x[0])) && <Check />}
              {connected.includes(String(x[0])) ? 'Connected' : 'Connect'}
            </button>
          </article>
        ))}
      </div>
    </>
  );
}

export function NotificationsPage() {
  const notices: Array<[LucideIcon, string, string, string, string]> = [
    [
      CreditCard,
      'Payment received',
      'Apex Retail paid ₦2,500,000 for INV-00245.',
      '4 min ago',
      'success',
    ],
    [
      Bell,
      'Invoice overdue',
      'INV-00242 for Kora Foods is now 7 days overdue.',
      '1 hr ago',
      'warning',
    ],
    [Users, 'Approval requested', 'EXP-00194 · ₦420,000 needs your approval.', '2 hrs ago', 'blue'],
    [
      Building2,
      'Low inventory',
      'Wireless Mouse has fallen below its reorder level.',
      'Yesterday',
      'warning',
    ],
    [
      ShieldCheck,
      'New login detected',
      'A new Windows device signed into your account.',
      'Yesterday',
      'blue',
    ],
  ];
  const channels: Array<[LucideIcon, string, boolean]> = [
    [Bell, 'In-app', true],
    [Mail, 'Email', true],
    [Smartphone, 'Push', true],
    [MessageSquare, 'SMS', false],
    [MessageSquare, 'WhatsApp', false],
  ];
  type Category = 'All' | 'Financial' | 'Approvals' | 'System';
  type Notice = (typeof notices)[number];
  const noticeCategories: Record<string, Exclude<Category, 'All'>> = {
    'Payment received': 'Financial',
    'Invoice overdue': 'Financial',
    'Approval requested': 'Approvals',
    'Low inventory': 'System',
    'New login detected': 'System',
  };
  const [category, setCategory] = useState<Category>('All');
  const [selected, setSelected] = useState<Notice | null>(null);
  const [read, setRead] = useState<string[]>([]);
  const [channelState, setChannelState] = useState<Record<string, boolean>>(
    Object.fromEntries(channels.map(([, name, on]) => [name, on])),
  );
  const filteredNotices = notices.filter(
    ([, title]) => category === 'All' || noticeCategories[title] === category,
  );
  const openNotice = (notice: Notice) => {
    setSelected(notice);
    setRead((items) => (items.includes(notice[1]) ? items : [...items, notice[1]]));
  };
  return (
    <>
      <PageHeader
        title="Notifications"
        description="Stay ahead of collections, approvals, stock, reconciliation, budgets, and tax deadlines."
      />
      <div className="notification-layout">
        <section className="panel notification-feed">
          <div className="tabs">
            {(['All', 'Financial', 'Approvals', 'System'] as Category[]).map((item) => (
              <button
                className={category === item ? 'active' : ''}
                onClick={() => setCategory(item)}
                key={item}
              >
                {item} {item === 'All' && <span>{notices.length - read.length}</span>}
              </button>
            ))}
          </div>
          {filteredNotices.map((notice) => {
            const [Icon, title, desc, time, tone] = notice;
            return (
              <button
                className={`notification-item ${read.includes(title) ? 'is-read' : ''}`}
                onClick={() => openNotice(notice)}
                key={title}
              >
                <span className={tone}>
                  <Icon />
                </span>
                <div>
                  <strong>{title}</strong>
                  <p>{desc}</p>
                  <small>{time}</small>
                </div>
                {!read.includes(title) && <i />}
              </button>
            );
          })}
        </section>
        <aside className="panel notification-prefs">
          <h2>Delivery channels</h2>
          <p>Choose how urgent updates reach you.</p>
          {channels.map(([Icon, name]) => (
            <div className="setting-toggle" key={name}>
              <Icon />
              <span>
                <strong>{name}</strong>
              </span>
              <button
                className={channelState[name] ? 'on' : ''}
                onClick={() => setChannelState((values) => ({ ...values, [name]: !values[name] }))}
                role="switch"
                aria-checked={channelState[name]}
                aria-label={`${name} notifications`}
              >
                <i />
              </button>
            </div>
          ))}
        </aside>
      </div>
      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.[1] ?? 'Notification'}
        subtitle={selected ? `${noticeCategories[selected[1]]} · ${selected[3]}` : undefined}
        footer={
          <button className="button" onClick={() => setSelected(null)}>
            Done
          </button>
        }
      >
        {selected && (
          <div className="notification-preview">
            <span className={selected[4]}>
              {(() => {
                const Icon = selected[0];
                return <Icon />;
              })()}
            </span>
            <div>
              <small>{noticeCategories[selected[1]]}</small>
              <p>{selected[2]}</p>
              <button onClick={() => setSelected(null)}>
                Open related record <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

function formatPasswordChangedAt(value: string | null) {
  if (!value) return 'Password change history unavailable';
  return `Last changed on ${new Intl.DateTimeFormat('en-NG', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: getReportingTimeZone(),
  }).format(new Date(value))}`;
}

export function ProfilePage({
  profile,
  onLogout,
}: {
  profile: {
    firstName: string;
    lastName: string;
    email: string;
    companyName: string;
    role: string;
    createdAt: string;
    passwordChangedAt: string | null;
    isActive: boolean;
    baseCurrency: string;
  };
  onLogout: () => void;
}) {
  const [firstName, setFirstName] = useState(profile.firstName);
  const [lastName, setLastName] = useState(profile.lastName);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordChangedAt, setPasswordChangedAt] = useState(profile.passwordChangedAt);
  const saveProfile = async () => {
    setSaving(true);
    setError('');
    try {
      const updated = await authApi.updateProfile({ firstName, lastName });
      setFirstName(updated.firstName ?? '');
      setLastName(updated.lastName ?? '');
      setSaved(true);
      window.setTimeout(() => setSaved(false), 1800);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to save profile changes.');
    } finally {
      setSaving(false);
    }
  };
  const displayName = [firstName, lastName].filter(Boolean).join(' ') || profile.email;
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
  const memberSince = profile.createdAt
    ? new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: getReportingTimeZone() }).format(
        new Date(profile.createdAt),
      )
    : 'Not available';

  return (
    <>
      <PageHeader
        title="My profile"
        description="Manage your personal details, account security, and workspace preferences."
      />
      <div className="profile-page">
        <aside className="panel profile-summary">
          <div className="profile-avatar-large">{initials || '?'}</div>
          <h2>{displayName}</h2>
          <p>{profile.role || 'Role not assigned'}</p>
          <span>{profile.companyName || 'Organisation not available'}</span>
          <label className="button button--secondary">
            <UserRound size={16} /> Change photo
            <input
              type="file"
              accept="image/*"
              hidden
              onChange={(event) =>
                event.target.files?.[0] && confirmAction(`${event.target.files[0].name} selected`)
              }
            />
          </label>
          <dl>
            <div>
              <dt>Member since</dt>
              <dd>{memberSince}</dd>
            </div>
            <div>
              <dt>Last sign-in</dt>
              <dd>Not available</dd>
            </div>
            <div>
              <dt>Account status</dt>
              <dd>
                <Badge>{profile.isActive ? 'Active' : 'Inactive'}</Badge>
              </dd>
            </div>
          </dl>
        </aside>

        <div className="profile-content">
          <section className="panel profile-section">
            <header>
              <div>
                <h2>Personal information</h2>
                <p>Used for your account and workspace activity.</p>
              </div>
            </header>
            <div className="form-grid">
              <label>
                First name
                <input value={firstName} onChange={(event) => setFirstName(event.target.value)} />
              </label>
              <label>
                Last name
                <input value={lastName} onChange={(event) => setLastName(event.target.value)} />
              </label>
              <label>
                Work email
                <input type="email" value={profile.email} readOnly />
              </label>
              <label>
                Phone number
                <input type="tel" value="Not provided" readOnly />
              </label>
              <label>
                Job title
                <input value={profile.role || 'Not assigned'} readOnly />
              </label>
              <label>
                Department
                <input value="Not provided" readOnly />
              </label>
            </div>
            <div className="profile-section__actions">
              {saved && (
                <span>
                  <Check size={15} /> Changes saved
                </span>
              )}
              {error && <span className="form-error">{error}</span>}
              <button className="button" onClick={() => void saveProfile()} disabled={saving}>
                {saving ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </section>

          <section className="panel profile-section">
            <header>
              <div>
                <h2>Workspace & regional settings</h2>
                <p>Your organisation, language, and local display preferences.</p>
              </div>
            </header>
            <div className="form-grid">
              <label>
                Company
                <input value={profile.companyName} readOnly />
              </label>
              <label>
                Role
                <input value={profile.role || 'Not assigned'} readOnly />
              </label>
              <label>
                Language
                <select defaultValue="English">
                  <option>English</option>
                </select>
              </label>
              <label>
                Time zone
                <select defaultValue="Africa/Lagos">
                  <option>Africa/Lagos (WAT)</option>
                </select>
              </label>
              <label>
                Currency
                <select defaultValue="NGN">
                  <option>{profile.baseCurrency}</option>
                </select>
              </label>
              <label>
                Date format
                <select defaultValue="DD/MM/YYYY">
                  <option>DD/MM/YYYY</option>
                </select>
              </label>
            </div>
          </section>

          <section className="panel profile-section profile-security">
            <header>
              <div>
                <h2>Security</h2>
                <p>Protect your account and review active access.</p>
              </div>
            </header>
            <div className="profile-security-row">
              <span>
                <LockKeyhole />
                <span>
                  <strong>Password</strong>
                  <small>{formatPasswordChangedAt(passwordChangedAt)}</small>
                </span>
              </span>
              <button
                className="button button--secondary"
                onClick={() => {
                  setPasswordError('');
                  setPasswordOpen(true);
                }}
              >
                Change password
              </button>
            </div>
            <div className="profile-security-row">
              <span>
                <ShieldCheck />
                <span>
                  <strong>Two-factor authentication</strong>
                  <small>Authenticator app is enabled</small>
                </span>
              </span>
              <Badge>Enabled</Badge>
            </div>
            <div className="profile-security-row">
              <span>
                <Smartphone />
                <span>
                  <strong>Active session</strong>
                  <small>Windows · Lagos, Nigeria · Current device</small>
                </span>
              </span>
              <button
                className="text-button"
                onClick={() => confirmAction('You have one active session on this device')}
              >
                Review sessions
              </button>
            </div>
          </section>

          <section className="panel profile-logout">
            <div>
              <h2>Sign out</h2>
              <p>End your current Cephas Books session on this device.</p>
            </div>
            <button onClick={onLogout}>
              <LogOut size={17} /> Log out
            </button>
          </section>
        </div>
      </div>
      <Modal
        open={passwordOpen}
        title="Change password"
        onClose={() => !passwordBusy && setPasswordOpen(false)}
        footer={
          <>
            <button
              className="button button--secondary"
              type="button"
              disabled={passwordBusy}
              onClick={() => setPasswordOpen(false)}
            >
              Cancel
            </button>
            <button
              className="button"
              form="change-password-form"
              disabled={passwordBusy}
              aria-busy={passwordBusy}
            >
              {passwordBusy ? 'Changing…' : 'Change password'}
            </button>
          </>
        }
      >
        <form
          id="change-password-form"
          className="form-grid"
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            if (passwordBusy) return;
            const form = new FormData(event.currentTarget);
            const currentPassword = String(form.get('currentPassword') || '');
            const newPassword = String(form.get('newPassword') || '');
            const confirmation = String(form.get('confirmation') || '');
            if (newPassword !== confirmation) {
              setPasswordError('New passwords do not match.');
              return;
            }
            setPasswordBusy(true);
            setPasswordError('');
            void authApi
              .changePassword(currentPassword, newPassword)
              .then((result) => {
                setPasswordChangedAt(result.passwordChangedAt);
                setPasswordOpen(false);
                confirmAction('Password changed successfully');
              })
              .catch((caught) =>
                setPasswordError(
                  caught instanceof Error ? caught.message : 'Unable to change password.',
                ),
              )
              .finally(() => setPasswordBusy(false));
          }}
        >
          <label className="full">
            Current password
            <input
              name="currentPassword"
              type="password"
              autoComplete="current-password"
              required
              autoFocus
            />
          </label>
          <label className="full">
            New password
            <input
              name="newPassword"
              type="password"
              autoComplete="new-password"
              minLength={8}
              required
            />
            <small>Use 8–128 characters with uppercase, lowercase, and a number.</small>
          </label>
          <label className="full">
            Confirm new password
            <input
              name="confirmation"
              type="password"
              autoComplete="new-password"
              minLength={8}
              required
            />
          </label>
          {passwordError && (
            <p className="form-error full" role="alert">
              {passwordError}
            </p>
          )}
        </form>
      </Modal>
    </>
  );
}
