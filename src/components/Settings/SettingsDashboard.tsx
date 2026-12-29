import { lazyWithRecovery as lazy } from '../../lib/lazyWithRecovery';
import { SearchableSelect } from '../common/SearchableSelect';
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { canEditSettingsSection, getAuthorizedSettingsSections } from '../../utils/rbac';
import { parseSettingsDeepLink } from '../../utils/settingsDeepLink';
import { getPortalLayoutRect, getPortalScale } from '../../utils/portalViewport';
import { 
  ChevronDown,
  Search, 
  Save, 
  Building2, 
  Calendar, 
  Clock, 
  Users, 
  Plane, 
  Shield, 
  Wrench, 
  FileText, 
  Bell,
  Monitor, 
  UserCheck, 
  Database, 
  Settings as SettingsIcon,
  User,
  Lock,
  Palette,
  Eye
} from 'lucide-react';
import { PortalSectionLoader } from '../Layout/PortalSectionLoader';
import toast from 'react-hot-toast';
import { usePageLoadState } from '../../context/PageLoadContext';
import { requireSettingsHandler } from '../../utils/settingsSaveContract';

const OrganisationSettings = lazy(() => import('./OrganisationSettings').then(module => ({ default: module.OrganisationSettings })));
const CalendarSettings = lazy(() => import('./CalendarSettings').then(module => ({ default: module.CalendarSettings })));
const BookingRulesSettings = lazy(() => import('./BookingRulesSettings').then(module => ({ default: module.BookingRulesSettings })));
const DutySupervisionSettings = lazy(() => import('./DutySupervisionSettings').then(module => ({ default: module.DutySupervisionSettings })));
const NotificationsSettings = lazy(() => import('./NotificationsSettings').then(module => ({ default: module.NotificationsSettings })));
const SafetyComplianceSettings = lazy(() => import('./SafetyComplianceSettings').then(module => ({ default: module.SafetyComplianceSettings })));
const MaintenanceSettings = lazy(() => import('./MaintenanceSettings').then(module => ({ default: module.MaintenanceSettings })));
const ResourcesSettings = lazy(() => import('./ResourcesSettings').then(module => ({ default: module.ResourcesSettings })));
const PortalUxSettings = lazy(() => import('./PortalUxSettings').then(module => ({ default: module.PortalUxSettings })));
const RolesPermissionsSettings = lazy(() => import('./RolesPermissionsSettings').then(module => ({ default: module.RolesPermissionsSettings })));
const AuditDataSettings = lazy(() => import('./AuditDataSettings').then(module => ({ default: module.AuditDataSettings })));
const RosterAvailabilitySettings = lazy(() => import('./RosterAvailabilitySettings').then(module => ({ default: module.RosterAvailabilitySettings })));
const BillingRatesSettings = lazy(() => import('./BillingRatesSettings').then(module => ({ default: module.BillingRatesSettings })));
const FlightLogSettings = lazy(() => import('./FlightLogSettings'));
const IntegrationsSettings = lazy(() => import('./IntegrationsSettings').then(module => ({ default: module.IntegrationsSettings })));
const TrainingSyllabusSettings = lazy(() => import('./TrainingSyllabusSettings').then(module => ({ default: module.TrainingSyllabusSettings })));
const AccountTimelineSettings = lazy(() => import('./AccountTimelineSettings').then(module => ({ default: module.AccountTimelineSettings })));
const UpdateMyInfoSettings = lazy(() => import('./PersonalPreferencesSettings').then(module => ({ default: module.UpdateMyInfoSettings })));
const AccountSecuritySettings = lazy(() => import('./PersonalPreferencesSettings').then(module => ({ default: module.AccountSecuritySettings })));
const AccountCalendarSettings = lazy(() => import('./PersonalPreferencesSettings').then(module => ({ default: module.AccountCalendarSettings })));
const AccountNotificationSettings = lazy(() => import('./PersonalPreferencesSettings').then(module => ({ default: module.AccountNotificationSettings })));
const AccountAppearanceSettings = lazy(() => import('./PersonalPreferencesSettings').then(module => ({ default: module.AccountAppearanceSettings })));
const AccountDashboardSettings = lazy(() => import('./PersonalPreferencesSettings').then(module => ({ default: module.AccountDashboardSettings })));

const getErrorMessage = (error: unknown, fallback: string) => {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message;
  }
  return fallback;
};

interface SettingsSection {
  id: string;
  label: string;
  category: 'Club settings' | 'Operations' | 'Training & Billing' | 'System' | 'Account & Preferences';
  keywords: string[];
  icon: React.ReactNode;
  roles: string[];
  component: React.ElementType;
}

export const SettingsDashboard: React.FC = () => {
  const { user } = useAuth();
  const location = useLocation();
  const requestedSettings = parseSettingsDeepLink(location.search, location.hash);
  const requestedSectionId = requestedSettings.sectionId;
  const [activeSection, setActiveSection] = useState(
    () => requestedSectionId || 'organisation'
  );
  const [searchTerm, setSearchTerm] = useState('');
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  const allSections = useMemo<SettingsSection[]>(() => [
    { id: 'organisation', label: 'Organisation', category: 'Club settings', keywords: ['business', 'locations', 'airfields', 'documents', 'membership documents', 'logo', 'currency', 'timezone', 'operating hours'], icon: <Building2 className="h-4 w-4" />, roles: ['admin'], component: OrganisationSettings },
    { id: 'portal', label: 'Portal appearance & access', category: 'Club settings', keywords: ['theme', 'student portal', 'date format', 'time format', 'kiosk', 'kiosk access key', 'kiosk token'], icon: <Monitor className="h-4 w-4" />, roles: ['admin'], component: PortalUxSettings },
    { id: 'resources', label: 'Resources (Aircraft & Rooms)', category: 'Club settings', keywords: ['aircraft fields', 'rooms', 'documents', 'instructor roster'], icon: <Plane className="h-4 w-4" />, roles: ['admin'], component: ResourcesSettings },
    { id: 'calendar', label: 'Calendar', category: 'Operations', keywords: ['default view', 'week starts', 'resource order', 'snap duration', 'conflicts', 'aircraft downtime', 'maintenance block'], icon: <Calendar className="h-4 w-4" />, roles: ['admin'], component: CalendarSettings },
    { id: 'booking-rules', label: 'Bookings & Rules', category: 'Operations', keywords: ['advance booking', 'notice', 'cancellation', 'solo approval', 'double booking', 'booking form', 'required fields'], icon: <Clock className="h-4 w-4" />, roles: ['admin'], component: BookingRulesSettings },
    { id: 'duty-supervision', label: 'Duty & Supervision', category: 'Operations', keywords: ['duty', 'fatigue', 'supervision', 'senior instructor', 'priority', 'authorised'], icon: <UserCheck className="h-4 w-4" />, roles: ['admin'], component: DutySupervisionSettings },
    { id: 'roster', label: 'Roster & Availability', category: 'Operations', keywords: ['instructor availability', 'absence', 'weekly schedule', 'duty hours'], icon: <Users className="h-4 w-4" />, roles: ['admin', 'cfi', 'senior_instructor', 'instructor'], component: RosterAvailabilitySettings },
    { id: 'maintenance', label: 'Maintenance', category: 'Operations', keywords: ['defects', 'grounding', 'maintenance reminders', 'milestones'], icon: <Wrench className="h-4 w-4" />, roles: ['admin', 'senior_instructor', 'instructor'], component: MaintenanceSettings },
    { id: 'safety', label: 'Safety & Compliance', category: 'Operations', keywords: ['incidents', 'currency', 'medical', 'checklists', 'compliance'], icon: <Shield className="h-4 w-4" />, roles: ['admin', 'instructor'], component: SafetyComplianceSettings },
    { id: 'training', label: 'Training / Syllabus', category: 'Training & Billing', keywords: ['lesson records', 'syllabus', 'student acknowledgement', 'grading'], icon: <FileText className="h-4 w-4" />, roles: ['admin', 'instructor'], component: TrainingSyllabusSettings },
    { id: 'billing', label: 'Billing & Rates', category: 'Training & Billing', keywords: ['payment types', 'rates', 'payment methods', 'prepaid', 'charges', 'xero accounting code'], icon: <FileText className="h-4 w-4" />, roles: ['admin'], component: BillingRatesSettings },
    { id: 'flight-log', label: 'Flight Log Form', category: 'Training & Billing', keywords: ['tach', 'landings', 'oil', 'fuel', 'passengers'], icon: <Plane className="h-4 w-4" />, roles: ['admin'], component: FlightLogSettings },
    { id: 'integrations', label: 'Integrations', category: 'System', keywords: ['xero', 'stripe', 'accounting', 'payments', 'vouchers', 'sync'], icon: <Database className="h-4 w-4" />, roles: ['admin'], component: IntegrationsSettings },
    { id: 'notifications', label: 'Notifications', category: 'System', keywords: ['email', 'sms', 'reminders', 'alerts', 'digest', 'quiet hours'], icon: <Bell className="h-4 w-4" />, roles: ['admin'], component: NotificationsSettings },
    { id: 'roles', label: 'Roles & Permissions', category: 'System', keywords: ['access', 'permissions', 'admin', 'instructor', 'student'], icon: <UserCheck className="h-4 w-4" />, roles: ['admin'], component: RolesPermissionsSettings },
    { id: 'audit', label: 'Audit & Data', category: 'System', keywords: ['export', 'audit log', 'data', 'backup'], icon: <Database className="h-4 w-4" />, roles: ['admin'], component: AuditDataSettings },
    { id: 'account-info', label: 'Update My Info', category: 'Account & Preferences', keywords: ['my settings', 'update my info', 'profile', 'profile photo', 'profile picture', 'avatar', 'name', 'email', 'phone', 'emergency contact', 'preferred aircraft'], icon: <User className="h-4 w-4" />, roles: ['admin', 'senior_instructor', 'instructor', 'pilot', 'student'], component: UpdateMyInfoSettings },
    { id: 'account-security', label: 'Security', category: 'Account & Preferences', keywords: ['password', 'security', 'verification', 'login'], icon: <Lock className="h-4 w-4" />, roles: ['admin', 'senior_instructor', 'instructor', 'pilot', 'student'], component: AccountSecuritySettings },
    { id: 'account-calendar', label: 'Calendar Preferences', category: 'Account & Preferences', keywords: ['date format', 'time format', 'calendar view', 'timezone'], icon: <SettingsIcon className="h-4 w-4" />, roles: ['admin', 'senior_instructor', 'instructor', 'pilot', 'student'], component: AccountCalendarSettings },
    { id: 'account-notifications', label: 'Notification Preferences', category: 'Account & Preferences', keywords: ['notifications', 'email', 'sms', 'alerts', 'reminders'], icon: <Bell className="h-4 w-4" />, roles: ['admin', 'senior_instructor', 'instructor', 'pilot', 'student'], component: AccountNotificationSettings },
    { id: 'account-appearance', label: 'Appearance', category: 'Account & Preferences', keywords: ['appearance', 'theme', 'compact', 'display'], icon: <Palette className="h-4 w-4" />, roles: ['admin', 'senior_instructor', 'instructor', 'pilot', 'student'], component: AccountAppearanceSettings },
    { id: 'account-dashboard', label: 'Portal Dashboard', category: 'Account & Preferences', keywords: ['dashboard', 'student portal', 'progress', 'upcoming bookings'], icon: <Eye className="h-4 w-4" />, roles: ['pilot', 'student'], component: AccountDashboardSettings },
    { id: 'account-timeline', label: 'Timeline', category: 'Account & Preferences', keywords: ['timeline', 'history', 'training history', 'exam history', 'activity'], icon: <Clock className="h-4 w-4" />, roles: ['pilot', 'student'], component: AccountTimelineSettings }
  ], []);

  // Get authorized sections using RBAC
  const authorizedSections = useMemo(() => getAuthorizedSettingsSections(user), [user]);
  const sections = useMemo(
    () => allSections.filter(section =>
      authorizedSections.some(authSection => authSection.id === section.id)
    ),
    [allSections, authorizedSections],
  );

  const filteredSections = useMemo(() => sections.filter(section => {
      const query = searchTerm.toLowerCase();
      const matchesSearch = section.label.toLowerCase().includes(query)
        || section.category.toLowerCase().includes(query)
        || section.keywords.some(keyword => keyword.includes(query));
      return matchesSearch;
    }),
    [searchTerm, sections],
  );

  const groupedSections = filteredSections.reduce<Record<string, SettingsSection[]>>((groups, section) => {
    groups[section.category] = groups[section.category] || [];
    groups[section.category].push(section);
    return groups;
  }, {});

  // Set default section based on user role, while honouring deep links such as /settings?tab=integrations.
  useEffect(() => {
    if (requestedSectionId && sections.some(section => section.id === requestedSectionId)) {
      setActiveSection(requestedSectionId);
      return;
    }

    if (user?.role === 'student' || user?.role === 'instructor' || user?.role === 'senior_instructor' || user?.role === 'pilot') {
      setActiveSection('account-info');
    } else {
      setActiveSection('organisation');
    }
  }, [
    requestedSectionId,
    sections,
    user?.role,
  ]);

  // Ensure the active section is authorized. Search filtering must never discard
  // an in-progress form just because its navigation item is temporarily hidden.
  useEffect(() => {
    if (sections.length > 0 && !sections.find(s => s.id === activeSection)) {
      setActiveSection(sections[0].id);
    }
  }, [activeSection, sections]);

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const preventAccidentalExit = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', preventAccidentalExit);
    return () => window.removeEventListener('beforeunload', preventAccidentalExit);
  }, [hasUnsavedChanges]);

  const handleFormChange = useCallback(() => setHasUnsavedChanges(true), []);

  const handleSave = async () => {
    setIsLoading(true);
    try {
      const saveFunction = requireSettingsHandler(window as unknown as Record<string, unknown>, activeSection, 'save');
      await saveFunction();
      setHasUnsavedChanges(false);
    } catch (error) {
      console.error('Error saving settings:', error);
      toast.error(getErrorMessage(error, 'Failed to save settings'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleCancel = async () => {
    setIsLoading(true);
    try {
      const cancelFunction = requireSettingsHandler(window as unknown as Record<string, unknown>, activeSection, 'cancel');
      await cancelFunction();
      setHasUnsavedChanges(false);
      toast('Changes discarded');
    } catch (error) {
      console.error('Error discarding settings:', error);
      toast.error(getErrorMessage(error, 'Failed to discard changes'));
    } finally {
      setIsLoading(false);
    }
  };

  const settingsTop = useRef<HTMLDivElement>(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [bottomNavHeight, setBottomNavHeight] = useState(0);
  useEffect(() => {
    const header = document.querySelector('.app-sticky-header');
    if (!header) return;
    const bottomNav = document.querySelector('.app-mobile-bottom-nav');
    const measure = () => {
      const scale = getPortalScale();
      setHeaderHeight(getPortalLayoutRect(header, scale).height);
      setBottomNavHeight(bottomNav ? getPortalLayoutRect(bottomNav, scale).height : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    if (bottomNav) observer.observe(bottomNav);
    return () => observer.disconnect();
  }, []);

  const saveBar = useRef<HTMLDivElement>(null);
  const settingsContent = useRef<HTMLDivElement>(null);
  const [saveBarHeight, setSaveBarHeight] = useState(0);
  const showSaveBar = hasUnsavedChanges || activeSection === 'account-info';
  useEffect(() => {
    const bar = saveBar.current;
    if (!bar) { setSaveBarHeight(0); return; }
    const measure = () => setSaveBarHeight(getPortalLayoutRect(bar).height);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [showSaveBar]);

  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.scrollPaddingBottom;
    root.style.scrollPaddingBottom = `${bottomNavHeight + saveBarHeight + 16}px`;
    let frame = 0;
    const revealFocusedControl = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const target = document.activeElement;
        if (!(target instanceof HTMLElement) || !settingsContent.current?.contains(target)) return;
        // Section navigation owns its scroll position; only reveal editable controls here.
        if (target.matches('[data-student-section]') || target.closest('nav')) return;
        const rect = target.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const scale = getPortalScale();
        const viewport = window.visualViewport;
        const viewportBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
        const barTop = saveBar.current?.getBoundingClientRect().top ?? window.innerHeight;
        const bottom = Math.min(viewportBottom - bottomNavHeight * scale, barTop) - 16 * scale;
        const switcher = settingsTop.current?.querySelector('.settings-section-switcher');
        const top = Math.max(headerHeight * scale, switcher?.getBoundingClientRect().bottom || 0) + 16 * scale;
        if (rect.bottom > bottom) window.scrollBy({ top: rect.bottom - bottom, behavior: 'instant' });
        else if (rect.top < top) window.scrollBy({ top: rect.top - top, behavior: 'instant' });
      });
    };
    document.addEventListener('focusin', revealFocusedControl);
    window.visualViewport?.addEventListener('resize', revealFocusedControl);
    revealFocusedControl();
    return () => {
      cancelAnimationFrame(frame);
      root.style.scrollPaddingBottom = previous;
      document.removeEventListener('focusin', revealFocusedControl);
      window.visualViewport?.removeEventListener('resize', revealFocusedControl);
    };
  }, [bottomNavHeight, saveBarHeight, headerHeight]);

  const [expandedCategory, setExpandedCategory] = useState<string | null>(null);
  useEffect(() => {
    setExpandedCategory(sections.find(section => section.id === activeSection)?.category || null);
  }, [activeSection, sections]);
  useEffect(() => {
    if (searchTerm.trim()) setExpandedCategory(filteredSections[0]?.category || null);
    else setExpandedCategory(sections.find(section => section.id === activeSection)?.category || null);
  }, [searchTerm]);

  const handleSectionChange = (sectionId: string) => {
    if (hasUnsavedChanges) {
      const confirmLeave = window.confirm('You have unsaved changes. Are you sure you want to leave this section?');
      if (!confirmLeave) return;
    }
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', sectionId);
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
    setActiveSection(sectionId);
    setHasUnsavedChanges(false);
    settingsTop.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  };

  const activeComponent = sections.find(s => s.id === activeSection)?.component;
  const activeSectionDefinition = sections.find(s => s.id === activeSection);
  const ActiveComponent = activeComponent || OrganisationSettings;

  usePageLoadState(
    isLoading,
    'Saving settings'
  );

  const canEdit = useCallback(
    (sectionId: string) => canEditSettingsSection(user, sectionId),
    [user],
  );

  return (
    <div ref={settingsTop} style={{ scrollMarginTop: headerHeight }} className={`settings-page ${activeSection.startsWith('account-') ? 'profile-page' : ''} min-w-0 p-3 sm:p-6`}>
      <div className="mb-4 sm:mb-6">
        <h1 className="text-xl font-bold text-gray-900 sm:text-2xl">Settings</h1>
        <p className="text-sm text-gray-600 sm:text-base">Configure system preferences and organisational settings</p>
      </div>

      <div style={{ top: headerHeight }} className="settings-section-switcher sticky z-30 mb-4 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-lg shadow-slate-900/5 backdrop-blur-xl dark:border-slate-700 dark:bg-slate-900/95 lg:hidden">
        <label htmlFor="settings-section" className="mb-2 flex shrink-0 items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
          <span className="text-blue-600 dark:text-blue-300">{activeSectionDefinition?.icon}</span>
          Settings section
        </label>
        <SearchableSelect
          id="settings-section"
          value={activeSection}
          onChange={event => handleSectionChange(event.target.value)}
          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-base font-semibold text-slate-900 shadow-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/25 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          aria-label="Choose settings section"
        >
          {Object.entries(groupedSections).map(([category, group]) => (
            <optgroup key={category} label={category}>
              {group.map(section => <option key={section.id} value={section.id}>{section.label}{canEdit(section.id) ? '' : ' (read-only)'}</option>)}
            </optgroup>
          ))}
        </SearchableSelect>
        <p className="mt-2 shrink-0 truncate text-xs text-slate-500 dark:text-slate-400 lg:mt-0">Viewing {activeSectionDefinition?.label || 'settings'}</p>
      </div>

      <div className="flex min-h-0 min-w-0 flex-col gap-4 lg:items-start lg:flex-row lg:gap-6">
        {/* Left Sidebar */}
        <div style={{ top: headerHeight + 8 }} data-settings-navigation className={`sticky hidden w-full shrink-0 flex-col rounded-lg border border-gray-200 bg-white shadow-md lg:flex lg:w-80 ${requestedSettings.focus ? 'order-2 lg:order-1' : ''}`}>
          {/* Search */}
          <div className="settings-nav-search p-3 border-b border-gray-200">
            <div className="relative">
              <Search className="h-4 w-4 absolute left-3 top-3 text-gray-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="Search settings..."
              />
            </div>
          </div>

          {/* One expanded category keeps all navigation in the viewport. */}
          <nav className="settings-category-nav p-2" aria-label="Settings categories">
            {Object.entries(groupedSections).map(([category, group], index) => {
              const expanded = expandedCategory === category;
              const containsActive = group.some(section => section.id === activeSection);
              return <div key={category}>
                <button type="button" aria-expanded={expanded} aria-controls={`settings-category-${index}`}
                  onClick={() => setExpandedCategory(expanded ? null : category)}
                  className={`settings-category-toggle flex min-h-10 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold ${containsActive ? 'text-blue-700 bg-blue-50/60' : 'text-gray-700 hover:bg-gray-50'}`}>
                  <span className="min-w-0 flex-1">{category}</span>
                  <span className="text-xs text-gray-400">{group.length}</span>
                  <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`} />
                </button>
                <div id={`settings-category-${index}`} hidden={!expanded} className="ml-2 border-l border-gray-200 pl-1">
                  {group.map(section => <button type="button" key={section.id}
                    aria-current={activeSection === section.id ? 'page' : undefined}
                    onClick={() => handleSectionChange(section.id)}
                    className={`settings-category-link flex min-h-9 w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm ${activeSection === section.id ? 'bg-blue-50 font-semibold text-blue-700' : 'text-gray-600 hover:bg-gray-50'}`}>
                    <span className="shrink-0">{section.icon}</span>
                    <span className="min-w-0 flex-1 truncate" title={section.label}>{section.label}</span>
                    {!canEdit(section.id) && <Lock className="h-3 w-3 shrink-0 text-gray-400" aria-label="Read-only" />}
                  </button>)}
                </div>
              </div>;
            })}
            {!filteredSections.length && <p className="p-3 text-sm text-gray-500">No matching settings.</p>}
          </nav>
        </div>

        {/* Right Content Pane */}
        <div
          className={`flex min-h-[calc(var(--portal-viewport-height)*0.6)] min-w-0 flex-1 flex-col rounded-2xl border border-gray-200 bg-white shadow-sm lg:rounded-lg lg:shadow-md ${requestedSettings.focus ? 'order-1 lg:order-2' : ''}`}
          data-active-settings-section={activeSection}
          data-active-settings-focus={requestedSettings.focus || undefined}
        >
          {requestedSettings.focusLabel && activeSection === 'account-info' && (
            <div className="border-b border-blue-200 bg-blue-50 px-5 py-3 text-sm text-blue-900" role="status">
              Opened <span className="font-semibold">Update My Info</span>
              <span aria-hidden="true"> · </span>
              <span className="font-semibold">{requestedSettings.focusLabel}</span>
            </div>
          )}
          <div ref={settingsContent} className="min-w-0 flex-1" style={{ paddingBottom: showSaveBar ? saveBarHeight + 16 : 0 }}>
            <Suspense fallback={<PortalSectionLoader message={`Opening ${activeSectionDefinition?.label ?? "settings"}`} compact />}>
              <fieldset disabled={isLoading} className="m-0 min-w-0 border-0 p-0">
              <ActiveComponent
                key={`${activeSection}:${location.search}:${location.hash}`}
                canEdit={canEdit(activeSection)}
                onFormChange={handleFormChange}
              />
              </fieldset>
            </Suspense>
          </div>

          {/* Save/Cancel Bar */}
          {showSaveBar && (
            <div ref={saveBar} style={{ bottom: bottomNavHeight }} className="mobile-settings-save-bar sticky z-20 border-t border-gray-200 bg-gray-50/95 px-4 py-3 backdrop-blur sm:px-6 sm:py-4">
              <div className={activeSection === 'account-info' ? 'flex flex-wrap items-center justify-between gap-3' : 'flex min-h-[4rem] flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'}>
                <p className="text-xs text-gray-500">{hasUnsavedChanges ? 'You have unsaved changes' : 'Review your details, then save any changes.'}</p>
                <div className={activeSection === 'account-info' ? 'student-info-footer flex w-full gap-3 sm:w-auto' : 'flex flex-col gap-2 sm:flex-row sm:space-x-3'}>
                  <button
                    onClick={handleCancel}
                    disabled={isLoading || !hasUnsavedChanges}
                    className="px-4 py-2 text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSave}
                    disabled={isLoading || !hasUnsavedChanges}
                    className="flex items-center space-x-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                  >
                    <Save className="h-4 w-4" />
                    <span>{isLoading ? 'Saving...' : 'Save Changes'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
