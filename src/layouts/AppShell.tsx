import { useEffect, useState, type PropsWithChildren } from 'react';
import {
  Bell,
  Building2,
  ChevronDown,
  ChevronRight,
  Command,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Sun,
  X,
} from 'lucide-react';
import { Logo } from '@/components/brand/Logo';
import { allNavigation, primaryNavigation, secondaryNavigation } from '@/data/navigation';
import { Modal } from '@/components/ui/Modal';
import { can, canAccessRoute } from '@/utils/permissions';
import { getQueuedPosSales } from '@/services/pos';
import {
  getOfflineQueue,
  getOfflineSnapshot,
  getOfflineSnapshotIdentity,
  isWorkingOffline,
  saveOfflineSnapshot,
} from '@/services/offline';
import { workflowApi } from '@/services/workflow';
import { organizationApi } from '@/services/organization';

interface AppShellProps extends PropsWithChildren {
  active: string;
  onNavigate: (id: string) => void;
  onQuickCreate: () => void;
  identity: {
    firstName: string;
    lastName: string;
    companyName: string;
    role: string;
    baseCurrency: string;
    countryCode: string;
    customRoleId?: string;
    permissions: string[];
  };
}

export function AppShell({ active, onNavigate, onQuickCreate, identity, children }: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [online, setOnline] = useState(!isWorkingOffline());
  const [queuedSales, setQueuedSales] = useState(() => getQueuedPosSales().length);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [organizationLogo, setOrganizationLogo] = useState('');
  const notificationAccess =
    can(identity, 'dashboard.view') ||
    can(identity, 'sales.view') ||
    can(identity, 'purchases.view');
  const canQuickCreate = [
    'sales.manage',
    'purchases.manage',
    'inventory.manage',
    'accounting.manage',
    'banking.manage',
  ].some((permission) => can(identity, permission));
  useEffect(() => {
    let active = true;
    let refreshVersion = 0;
    const logoCacheKey = `organization-logo:${getOfflineSnapshotIdentity()}`;
    const getQueuedProfile = () => getOfflineQueue()
      .filter((item) => item.path === '/organizations/current/admin/profile' && item.method === 'PATCH')
      .reduce<Record<string, unknown> | null>((latest, item) => {
        try {
          const data = (JSON.parse(item.body ?? '{}') as { data?: unknown }).data;
          return data && typeof data === 'object' && !Array.isArray(data)
            ? data as Record<string, unknown>
            : latest;
        } catch {
          return latest;
        }
      }, null);
    const refreshLogo = () => {
      const version = ++refreshVersion;
      void organizationApi.admin().then(({ settings }) => {
        const queuedProfile = getQueuedProfile();
        const profile = queuedProfile ?? (settings.profile && typeof settings.profile === 'object'
          ? settings.profile as Record<string, unknown>
          : {});
        const logoUrl = typeof profile.logoUrl === 'string' ? profile.logoUrl : '';
        saveOfflineSnapshot(logoCacheKey, logoUrl);
        if (active && version === refreshVersion) setOrganizationLogo(logoUrl);
      }).catch(() => {
        const queuedProfile = getQueuedProfile();
        const cachedLogo = queuedProfile
          ? typeof queuedProfile.logoUrl === 'string' ? queuedProfile.logoUrl : ''
          : getOfflineSnapshot<string>(logoCacheKey) ?? '';
        if (active && version === refreshVersion) setOrganizationLogo(cachedLogo);
      });
    };
    const handleLogoUpdated = (event: Event) => {
      if (event instanceof CustomEvent && typeof event.detail?.logoUrl === 'string') {
        refreshVersion += 1;
        setOrganizationLogo(event.detail.logoUrl);
        saveOfflineSnapshot(logoCacheKey, event.detail.logoUrl);
        return;
      }
      refreshLogo();
    };
    refreshLogo();
    window.addEventListener('cephas:organization-logo-updated', handleLogoUpdated);
    window.addEventListener('storage', refreshLogo);
    return () => {
      active = false;
      window.removeEventListener('cephas:organization-logo-updated', handleLogoUpdated);
      window.removeEventListener('storage', refreshLogo);
    };
  }, []);
  useEffect(() => {
    if (!notificationAccess) return;
    let active = true;
    const refresh = () =>
      void workflowApi
        .notificationsSummary()
        .then((summary) => {
          if (active) setUnreadNotifications(summary.unreadNotifications);
        })
        .catch(() => undefined);
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [notificationAccess]);
  useEffect(() => {
    const refresh = () => {
      setOnline(!isWorkingOffline());
      setQueuedSales(getQueuedPosSales().length);
    };
    window.addEventListener('online', refresh);
    window.addEventListener('offline', refresh);
    window.addEventListener('cephas:sync-state', refresh);
    refresh();
    return () => {
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', refresh);
      window.removeEventListener('cephas:sync-state', refresh);
    };
  }, []);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem('cephas:sidebar-collapsed') === 'true',
  );
  const [sidebarPeek, setSidebarPeek] = useState(false);
  const [sidebarTheme, setSidebarTheme] = useState<SidebarTheme>(() => {
    const savedTheme = localStorage.getItem('cephas:sidebar-theme');
    return savedTheme === 'light' || savedTheme === 'dark' ? savedTheme : 'light';
  });
  const activeParent = allNavigation.find((item) =>
    item.children?.some((child) => child.id === active),
  )?.id;
  const [expanded, setExpanded] = useState<string | null>(activeParent ?? null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsNavigation = secondaryNavigation.find((item) => item.id === 'organisation-group');
  const companyName = identity.companyName || 'Your company';
  const companyInitials = getInitials(companyName);
  const userName = [identity.firstName, identity.lastName].filter(Boolean).join(' ');
  const updateSidebarTheme = (theme: SidebarTheme) => {
    setSidebarTheme(theme);
    localStorage.setItem('cephas:sidebar-theme', theme);
  };
  const toggleSidebar = () => {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    localStorage.setItem('cephas:sidebar-collapsed', String(next));
    setSidebarPeek(next);
  };
  const navigate = (id: string) => {
    const parent = allNavigation.find((item) => item.children?.some((child) => child.id === id));
    if (parent) setExpanded(parent.id);
    onNavigate(id);
    setMobileOpen(false);
  };
  const navGroup = (items: typeof allNavigation) =>
    items.flatMap((item) => {
      const visibleChildren = item.children?.filter((child) => canAccessRoute(identity, child.id));
      if (item.children && !visibleChildren?.length) return [];
      if (!item.children && !canAccessRoute(identity, item.id)) return [];
      const isParentActive =
        item.id === active || visibleChildren?.some((child) => child.id === active);
      return (
        <div className="nav-entry" key={item.id}>
          <button
            className={`nav-item ${isParentActive ? 'active' : ''}`}
            aria-expanded={visibleChildren ? expanded === item.id : undefined}
            onClick={() =>
              visibleChildren
                ? setExpanded((value) => (value === item.id ? null : item.id))
                : navigate(item.id)
            }
          >
            <item.icon size={18} />
            <span>{item.label}</span>
            {visibleChildren &&
              (expanded === item.id ? <ChevronDown size={15} /> : <ChevronRight size={15} />)}
          </button>
          {visibleChildren && expanded === item.id && (
            <div className="subnav">
              {visibleChildren.map((child) => (
                <button
                  className={child.id === active ? 'active' : ''}
                  onClick={() => navigate(child.id)}
                  key={child.id}
                >
                  {child.label}
                </button>
              ))}
            </div>
          )}
        </div>
      );
    });
  return (
    <div className={`app-shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('main-content')?.focus();
        }}
      >
        Skip to main content
      </a>
      <aside
        className={`sidebar sidebar--${sidebarTheme} ${mobileOpen ? 'is-open' : ''} ${sidebarCollapsed ? 'sidebar--collapsed' : ''} ${sidebarPeek ? 'sidebar--peek' : ''}`}
        onMouseEnter={() => sidebarCollapsed && setSidebarPeek(true)}
        onMouseLeave={() => setSidebarPeek(false)}
        onFocusCapture={() => sidebarCollapsed && setSidebarPeek(true)}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            setSidebarPeek(false);
        }}
      >
        <div className="sidebar__brand">
          <Logo imageUrl={organizationLogo || undefined} compact />
          <button
            type="button"
            className="icon-button sidebar-collapse-button"
            onClick={toggleSidebar}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>
          <button className="icon-button mobile-only" onClick={() => setMobileOpen(false)}>
            <X size={19} />
          </button>
        </div>
        {canQuickCreate && (
          <button className="create-button" onClick={onQuickCreate}>
            <Plus size={18} />
            <span>Quick create</span>
            <kbd>C</kbd>
          </button>
        )}
        <nav className="app-nav">
          {navGroup(primaryNavigation)}
          {navGroup(secondaryNavigation.filter((item) => item.id !== 'organisation-group'))}
        </nav>
        <div className="sidebar-theme-toggle">
          <span>
            {sidebarTheme === 'light' ? <Sun size={17} /> : <Moon size={17} />}
            <span>
              <strong>Appearance</strong>
              <small>{sidebarTheme === 'light' ? 'Light theme' : 'Dark theme'}</small>
            </span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={sidebarTheme === 'dark'}
            aria-label={`Switch to ${sidebarTheme === 'light' ? 'dark' : 'light'} theme`}
            onClick={() => updateSidebarTheme(sidebarTheme === 'light' ? 'dark' : 'light')}
          >
            <i />
          </button>
        </div>
      </aside>
      {mobileOpen && (
        <button
          className="sidebar-scrim"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation"
        />
      )}
      <section className="workspace">
        <header className="topbar">
          <button className="icon-button mobile-only" onClick={() => setMobileOpen(true)}>
            <Menu size={21} />
          </button>
          <button className="global-search" onClick={() => setSearchOpen(true)}>
            <Search size={18} />
            <span>Search invoices, customers, transactions…</span>
            <kbd>
              <Command size={12} /> K
            </kbd>
          </button>
          <div className="topbar__right">
            <span
              title={online ? 'Connected to the server' : 'Working offline'}
              style={{ fontSize: 12, color: online ? '#16804a' : '#a35b00', whiteSpace: 'nowrap' }}
            >
              {online ? 'Online' : 'Offline'}
              {queuedSales
                ? ` · ${queuedSales} sale${queuedSales === 1 ? '' : 's'} waiting to sync`
                : ''}
            </span>
            {notificationAccess && (
              <button
                className="icon-button notification-button"
                title="Notifications"
                aria-label={
                  unreadNotifications
                    ? `Notifications, ${unreadNotifications} unread`
                    : 'Notifications'
                }
                onClick={() => navigate('notifications')}
              >
                <Bell size={19} />
                {unreadNotifications > 0 && (
                  <span className="notification-count">
                    {unreadNotifications > 99 ? '99+' : unreadNotifications}
                  </span>
                )}
              </button>
            )}
            <button
              className="icon-button topbar-settings-button"
              title="Organisation settings"
              aria-label="Open organisation settings"
              onClick={() => setSettingsOpen(true)}
            >
              <Building2 size={19} />
            </button>
            <button
              className="profile"
              onClick={() => navigate('profile')}
              aria-label="Open profile"
            >
              <span className="avatar">{companyInitials}</span>
              <span>
                <strong>{companyName}</strong>
                <small>{userName || formatRole(identity.role)}</small>
              </span>
              <ChevronDown size={15} />
            </button>
          </div>
        </header>
        <div className="page-content" id="main-content" role="main" tabIndex={-1}>
          {children}
        </div>
      </section>
      <Modal
        open={settingsOpen}
        title="Organisation settings"
        subtitle="Choose an area to configure for your organisation."
        onClose={() => setSettingsOpen(false)}
        footer={
          <button className="button button--secondary" onClick={() => setSettingsOpen(false)}>
            Close
          </button>
        }
      >
        <div className="settings-shortcuts">
          {settingsNavigation?.children
            ?.filter((item) => canAccessRoute(identity, item.id))
            .map((item) => (
              <button
                type="button"
                key={item.id}
                className={active === item.id ? 'is-active' : ''}
                onClick={() => {
                  setSettingsOpen(false);
                  navigate(item.id);
                }}
              >
                {item.label}
                <ChevronRight size={16} />
              </button>
            ))}
        </div>
      </Modal>
      {searchOpen && (
        <div className="command-backdrop" onMouseDown={() => setSearchOpen(false)}>
          <section className="command-palette" onMouseDown={(e) => e.stopPropagation()}>
            <div className="command-input">
              <Search size={20} />
              <input autoFocus placeholder={`Search anything in ${companyName}…`} />
              <kbd>ESC</kbd>
            </div>
            <p className="command-label">Recent results</p>
            {MOCK_SEARCH_RESULTS.map((x) => (
              <button
                className="search-result"
                key={x.title}
                onClick={() => {
                  setSearchOpen(false);
                  navigate(x.id);
                }}
              >
                <span>{x.type.slice(0, 2)}</span>
                <div>
                  <strong>{x.title}</strong>
                  <small>{x.meta}</small>
                </div>
                <ChevronRight size={16} />
              </button>
            ))}
            <div className="command-footer">
              <span>
                <kbd>↑↓</kbd> Navigate
              </span>
              <span>
                <kbd>↵</kbd> Open
              </span>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

type SidebarTheme = 'light' | 'dark';

const MOCK_SEARCH_RESULTS = [
  { type: 'Invoice', title: 'INV-00245', meta: 'Apex Retail Limited · ₦2,500,000', id: 'invoices' },
  { type: 'Customer', title: 'Northstar Schools', meta: '₦1,280,000 outstanding', id: 'customers' },
  {
    type: 'Account',
    title: '1020 · GTBank Current',
    meta: '₦18,450,200 balance',
    id: 'chart-of-accounts',
  },
];

function getInitials(value: string): string {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
}

function formatRole(role: string): string {
  if (!role) return 'Account owner';
  return role
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
