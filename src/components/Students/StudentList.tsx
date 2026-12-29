import { PhoneLink } from '../common/PhoneNumber';
import { formatPhoneNumber, phoneSearchValues } from '../../utils/phoneNumbers';
import { MedicalReviewQueue } from "./MedicalReviewQueue";
import { SearchableSelect } from '../common/SearchableSelect';
import React from 'react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { StudentForm } from './StudentForm';
import { InviteUserModal } from './InviteUserModal';
import { MergeProfilesModal } from './MergeProfilesModal';
import { PastVisitorsModal } from './PastVisitorsModal';
import { Student, UserRole } from '../../types';
import {
  User,
  Phone,
  Clock,
  PlaneTakeoff,
  Mail,
  AlertTriangle,
  Search,
  UserPlus,
  Archive,
  RotateCcw,
  Trash2,
  Eye,
  Pencil,
  BookOpen,
  FileText,
  ArrowUpDown,
  X,
  Merge,
  MoreVertical,
  History,
  SlidersHorizontal,
  ChevronDown,
} from 'lucide-react';
import { useStudents } from '../../hooks/useStudents';
import { hasAnyRole } from '../../utils/rbac';
import type { MemberCredentials } from '../../utils/memberCredentialChanges';
import { InviteUserResult, useInvitations } from '../../hooks/useInvitations';
import { useMemberDirectoryActivity, type MemberDirectoryActivity } from '../../hooks/useMemberDirectoryActivity';
import { useAuth } from '../../context/AuthContext';
import { PortalSectionLoader } from '../Layout/PortalSectionLoader';
import { prefetchStudentProfile } from './studentProfileLoader';
import { useAdminPasswordReset } from '../../hooks/useAdminPasswordReset';
import { useAdminMfaReset } from '../../hooks/useAdminMfaReset';
import { getActiveMemberSummaryCounts } from '../../utils/memberSummaryCounts';
import { portalRolesUserMayCreate } from '../../utils/portalUserCreation';
import { useMemberDirectoryMemberships } from '../../hooks/useMemberDirectoryMemberships';
import {
  memberCardAttentionItems,
  memberCardMembershipPresentation,
} from '../../utils/memberCardSummary';

const slimDirectoryColumns = 'xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,0.95fr)_minmax(0,0.8fr)_76px]';

const activityDateFormatter = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
const emptyActivity: MemberDirectoryActivity = { lessonCount: 0 };

export const StudentList: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { students, loading, error, addStudent, updateStudent, deleteStudent, setStudentActive, refetch } =
    useStudents({ participateInPageLoad: false });
  const { inviteUser } = useInvitations();
  const { resettingUserId, sendPasswordReset } = useAdminPasswordReset();
  const { statusByUserId: mfaStatusByUserId, statusLoadingUserId, resettingMfaUserId, loadMfaStatus, resetMfa } = useAdminMfaReset();
  const { activity, error: activityError, refetch: refetchActivity } = useMemberDirectoryActivity();
  const {
    summariesByUserId: membershipSummaries,
    loading: membershipSummariesLoading,
    error: membershipSummariesError,
  } = useMemberDirectoryMemberships();
  const [showStudentForm, setShowStudentForm] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [showMerge, setShowMerge] = useState(false);
  const [showPastVisitorsModal, setShowPastVisitorsModal] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'admin' | 'instructor' | 'pilot' | 'student'>('all');
  const [statusFilter, setStatusFilter] = useState<'active' | 'archived' | 'all'>('active');
  const [sortBy, setSortBy] = useState<'name' | 'role' | 'membership' | 'lastFlight'>('name');
  const [viewMode, setViewMode] = useState<'detailed' | 'slim'>('detailed');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [openActionsId, setOpenActionsId] = useState<string | null>(null);
  const canManageMembers = user?.role === 'admin' || user?.roles?.includes('admin');
  const canManageCredentials = hasAnyRole(user, ['admin', 'instructor', 'senior_instructor']);
  const currentUserRoles = user?.roles && user.roles.length > 0
    ? user.roles
    : user?.role ? [user.role] : [];
  const allowedPortalUserRoles = portalRolesUserMayCreate(currentUserRoles);
  const canAddPortalUsers = allowedPortalUserRoles.length > 0;
  const canReinstateTrialVoucherMembers =
    canManageMembers ||
    user?.role === 'instructor' ||
    user?.role === 'senior_instructor' ||
    user?.roles?.some(role => role === 'instructor' || role === 'senior_instructor');
  useEffect(() => {
    const timer = window.setTimeout(prefetchStudentProfile, 700);
    return () => window.clearTimeout(timer);
  }, []);

  const normaliseSearch = (value?: string | null) =>
    (value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  const getMemberRoles = (student: Student): UserRole[] =>
    student.roles && student.roles.length > 0 ? student.roles : [student.role as UserRole];

  const matchesRoleFilter = React.useCallback((student: Student) => {
    if (roleFilter === 'all') return true;
    const roles = getMemberRoles(student);
    if (roleFilter === 'instructor') return roles.includes('instructor') || roles.includes('senior_instructor');
    return roles.includes(roleFilter);
  }, [roleFilter]);

  const memberStatusCounts = useMemo(
    () => getActiveMemberSummaryCounts(students),
    [students],
  );

  const rawVisibleMembers = useMemo(() => {
    const terms = normaliseSearch(searchTerm).split(/\s+/).filter(Boolean);

    return students.filter(student => {
      const isActive = student.isActive !== false;
      if (statusFilter === 'active' && !isActive) return false;
      if (statusFilter === 'archived' && isActive) return false;
      if (!matchesRoleFilter(student)) return false;
      if (terms.length === 0) return true;

      const haystack = normaliseSearch([
        student.name,
        student.email,
        ...phoneSearchValues(student.phone, student.mobilePhone, student.homePhone, student.workPhone, student.alternatePhone),
        student.raausId,
        student.casaId,
        membershipSummaries.get(student.id)?.membershipClassName,
        membershipSummaries.get(student.id)?.legalStatus,
        membershipSummaries.get(student.id)?.applicationClassName,
      ].filter(Boolean).join(' '));

      return terms.every(term => haystack.includes(term));
    });
  }, [matchesRoleFilter, membershipSummaries, searchTerm, statusFilter, students]);

  const getStudentStats = React.useCallback(
    (studentId: string) => activity?.get(studentId) ?? emptyActivity,
    [activity],
  );

  const visibleMembers = useMemo(() => {
    const roleRank: Record<UserRole, number> = {
      admin: 1,
      cfi: 2,
      senior_instructor: 3,
      instructor: 4,
      pilot: 5,
      student: 6
    };

    return [...rawVisibleMembers].sort((a, b) => {
      const aStats = getStudentStats(a.id);
      const bStats = getStudentStats(b.id);

      if (sortBy === 'role') {
        return (roleRank[a.role] || 99) - (roleRank[b.role] || 99) || a.name.localeCompare(b.name);
      }

      if (sortBy === 'membership') {
        const membershipRank = (student: Student) => {
          const summary = membershipSummaries.get(student.id);
          if (summary?.legalStatus === 'current') return 1;
          if (summary?.applicationStatus === 'pending') return 2;
          if (summary?.legalStatus) return 3;
          return 4;
        };
        return membershipRank(a) - membershipRank(b) || a.name.localeCompare(b.name);
      }

      if (sortBy === 'lastFlight') {
        const aTime = aStats.lastFlight?.getTime() || 0;
        const bTime = bStats.lastFlight?.getTime() || 0;
        return bTime - aTime || a.name.localeCompare(b.name);
      }

      return a.name.localeCompare(b.name);
    });
  }, [getStudentStats, membershipSummaries, rawVisibleMembers, sortBy]);

  const roleFilters: { id: typeof roleFilter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'admin', label: 'Admin' },
    { id: 'instructor', label: 'Instructor' },
    { id: 'pilot', label: 'Pilot' },
    { id: 'student', label: 'Student' }
  ];

  const roleLabels: Record<UserRole, string> = {
    admin: 'Admin',
    cfi: 'CFI / DCFI review',
    senior_instructor: 'Senior Instructor',
    instructor: 'Instructor',
    pilot: 'Pilot',
    student: 'Student'
  };

  const sortOptions: { id: typeof sortBy; label: string }[] = [
    { id: 'name', label: 'Name' },
    { id: 'role', label: 'Role' },
    { id: 'membership', label: 'Club membership' },
    { id: 'lastFlight', label: 'Last flight' }
  ];

  const roleBadgeClass = (role: UserRole) => {
    switch (role) {
      case 'admin':
        return 'bg-red-100 text-red-800';
      case 'senior_instructor':
        return 'bg-indigo-100 text-indigo-800';
      case 'cfi':
        return 'bg-cyan-100 text-cyan-900';
      case 'instructor':
        return 'bg-green-100 text-green-800';
      case 'pilot':
        return 'bg-orange-100 text-orange-800';
      default:
        return 'bg-blue-100 text-blue-800';
    }
  };

  const getContactNumber = (student: Student) =>
    student.mobilePhone || student.homePhone || student.workPhone || student.alternatePhone || student.phone || '';

  const getMemberAttentionItems = (
    student: Student,
    stats: MemberDirectoryActivity,
  ) => memberCardAttentionItems({
    email: student.email,
    phone: getContactNumber(student),
    hasFlyingRecords: Boolean(
      stats.lastFlight
      || stats.lessonCount > 0
      || student.raausId
      || student.casaId
      || student.endorsements.length > 0
      || student.licences.length > 0
    ),
    raausId: student.raausId,
    medicalRecords: student.medicalRecords,
    medicalRequired: student.medicalRequired,
    medicalType: student.medicalType,
    medicalExpiry: student.medicalExpiry,
    dateOfBirth: student.dateOfBirth,
    medicalValidityMode: student.medicalValidityMode,
    medicalValidUntilAge: student.medicalValidUntilAge,
    raausMembershipExpiry: student.licenceExpiry,
  });

  const formatActivityDate = (date?: Date) => {
    if (!activity) return activityError ? 'Activity unavailable' : 'Loading activity…';
    return date ? activityDateFormatter.format(date) : 'No portal flight';
  };

  const membershipToneClass = (tone: ReturnType<typeof memberCardMembershipPresentation>['tone']) => {
    switch (tone) {
      case 'current':
        return 'border-emerald-200 bg-emerald-50 text-emerald-800';
      case 'pending':
        return 'border-blue-200 bg-blue-50 text-blue-800';
      case 'former':
        return 'border-amber-200 bg-amber-50 text-amber-800';
      case 'unavailable':
        return 'border-gray-200 bg-gray-50 text-gray-600';
      default:
        return 'border-slate-200 bg-slate-50 text-slate-700';
    }
  };

  const renderAvatar = (student: Student, sizeClass: string, iconClass: string) => (
    <div className={`${sizeClass} flex-shrink-0 overflow-hidden rounded-full bg-blue-600 shadow-sm ring-2 ring-white`}>
      {student.avatar ? (
        <img
          src={student.avatar}
          alt={`${student.name || 'Member'} avatar`}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          <User className={`${iconClass} text-white`} />
        </div>
      )}
    </div>
  );

  const resetFilters = () => {
    setSearchTerm('');
    setRoleFilter('all');
    setStatusFilter('active');
    setSortBy('name');
  };

  const closeActionsMenu = () => setOpenActionsId(null);

  const runMemberAction = async (action: () => void | Promise<void>) => {
    closeActionsMenu();
    await action();
  };

  const canEditMember = (student: Student) => {
    const roles = user?.roles || (user?.role ? [user.role] : []);
    return student.id === user?.id
      || roles.includes('admin')
      || roles.includes('instructor')
      || roles.includes('senior_instructor');
  };

  const renderActionsMenu = (
    student: Student,
    placement: 'mobile' | 'desktop',
    attentionItems: string[] = [],
  ) => {
    const isArchived = student.isActive === false;
    const menuId = `${placement}-${student.id}`;
    const isOpen = openActionsId === menuId;
    const menuItemClass = 'flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-semibold text-gray-700 hover:bg-gray-50';

    return (
      <div className="flex items-center gap-1.5">
        {attentionItems.length > 0 && (
          <span
            className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-amber-50 text-amber-600"
            title={attentionItems.join(' · ')}
            aria-label={`Warnings for ${student.name}: ${attentionItems.join('. ')}`}
            role="img"
          >
            <AlertTriangle className="h-4 w-4" />
          </span>
        )}
        <div className="relative">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              setOpenActionsId(isOpen ? null : menuId);
            }}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-600 shadow-sm hover:bg-gray-50"
            aria-label={`Actions for ${student.name}`}
            aria-expanded={isOpen}
          >
            <MoreVertical className="h-4 w-4" />
          </button>

          {isOpen && (
            <div className="absolute right-0 top-9 z-30 w-44 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-lg">
            <button type="button" onClick={() => runMemberAction(() => openViewDetails(student))} className={menuItemClass}>
              <Eye className="h-3.5 w-3.5 text-blue-600" />
              View file
            </button>
            {canEditMember(student) && (
              <button type="button" onClick={() => runMemberAction(() => openEditForm(student))} className={menuItemClass}>
                <Pencil className="h-3.5 w-3.5 text-gray-500" />
                Edit
              </button>
            )}
            <button type="button" onClick={() => runMemberAction(() => openStudentTab(student, 'training'))} className={menuItemClass}>
              <BookOpen className="h-3.5 w-3.5 text-green-600" />
              Training
            </button>
            <button type="button" onClick={() => runMemberAction(() => openStudentTab(student, 'logbook'))} className={menuItemClass}>
              <Clock className="h-3.5 w-3.5 text-indigo-600" />
              Logbook
            </button>
            <button type="button" onClick={() => runMemberAction(() => openStudentTab(student, 'documents'))} className={menuItemClass}>
              <FileText className="h-3.5 w-3.5 text-gray-500" />
              Docs
            </button>

            {(canManageMembers || (isArchived && student.portalAccessScope === 'trial_voucher' && canReinstateTrialVoucherMembers)) && (
              <>
                <div className="my-1 border-t border-gray-100" />
                {isArchived ? (
                  <button type="button" onClick={() => runMemberAction(() => handleRestoreMember(student))} className={menuItemClass}>
                    <RotateCcw className="h-3.5 w-3.5 text-green-600" />
                    {student.portalAccessScope === 'trial_voucher' ? 'Restore as student' : 'Restore'}
                  </button>
                ) : canManageMembers ? (
                  <button type="button" onClick={() => runMemberAction(() => handleArchiveMember(student))} className={menuItemClass}>
                    <Archive className="h-3.5 w-3.5 text-amber-600" />
                    Archive
                  </button>
                ) : null}
                {canManageMembers && (
                  <button type="button" onClick={() => runMemberAction(() => handleRemoveMember(student))} className={`${menuItemClass} text-red-700 hover:bg-red-50`}>
                    <Trash2 className="h-3.5 w-3.5 text-red-600" />
                    Remove
                  </button>
                )}
              </>
            )}
            </div>
          )}
        </div>
      </div>
    );
  };

  const handleAddStudent = async (studentData: Omit<Student, 'id'>) => {
    await addStudent(studentData);
    setShowStudentForm(false);
  };

  const handleEditStudent = async (studentData: Omit<Student, 'id'>, original: MemberCredentials) => {
    if (editingStudent) {
      await updateStudent(editingStudent.id, studentData, original, canManageCredentials);
      setEditingStudent(null);
      setShowStudentForm(false);
    }
  };

  const openEditForm = (student: Student) => {
    setEditingStudent(student);
    setShowStudentForm(true);
  };

  const openViewDetails = (student: Student) => {
    prefetchStudentProfile();
    navigate(`/students/${student.id}`, {
      state: { studentPreview: { id: student.id, name: student.name, role: student.role } },
    });
  };

  const openStudentTab = (student: Student, tab: string) => {
    prefetchStudentProfile();
    navigate(`/students/${student.id}?tab=${tab}`, {
      state: { studentPreview: { id: student.id, name: student.name, role: student.role } },
    });
  };

  const handleArchiveMember = async (student: Student) => {
    if (student.id === user?.id) {
      alert('You cannot archive your own account while logged in.');
      return;
    }

    const confirmed = window.confirm(`Archive ${student.name}? They will be hidden from the active members list but their records will remain available.`);
    if (!confirmed) return;
    await setStudentActive(student.id, false);
  };

  const handleRestoreMember = async (student: Student) => {
    if (student.portalAccessScope === 'trial_voucher') {
      const confirmed = window.confirm(
        `Restore ${student.name} as a regular student?\n\nThis will give them normal CRM login access. Only do this if they are continuing after their trial flight.`
      );
      if (!confirmed) return;
      await setStudentActive(student.id, true, { restoreAsFullStudent: true });
      return;
    }

    await setStudentActive(student.id, true);
  };

  const handleRemoveMember = async (student: Student) => {
    if (student.id === user?.id) {
      alert('You cannot remove your own account while logged in.');
      return;
    }

    const typed = window.prompt(
      `Remove ${student.name} from the CRM?\n\nThis is destructive and may fail if historical records still require this member. Type REMOVE to confirm.`
    );
    if (typed !== 'REMOVE') return;
    await deleteStudent(student.id);
  };

  const closeStudentForm = () => {
    setShowStudentForm(false);
    setEditingStudent(null);
  };

  const handleInviteUser = async (data: {
    email: string;
    name: string;
    phone?: string;
    roles?: UserRole[];
    resend?: boolean;
    sendInvitation?: boolean;
  }): Promise<InviteUserResult | undefined> => {
    const result = await inviteUser(data);
    if (result?.tempPassword || result?.emailSent || result?.manualLink || result?.accountCreatedWithoutInvite) {
      await refetch();
    }
    return result;
  };

  if (loading && students.length === 0) {
    return <PortalSectionLoader message="Loading members" detail="Getting member profiles and contact details." />;
  }

  return (
    <div className="min-h-full bg-transparent p-3 sm:p-6">
      <div className="mx-auto max-w-6xl">
        {error && (
          <div role="alert" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            Member profiles could not be refreshed.
            <button type="button" className="ml-2 font-semibold underline" onClick={() => void refetch()}>Retry profiles</button>
          </div>
        )}
        {activityError && (
          <div role="alert" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            Flight and training activity could not be refreshed.
            <button type="button" className="ml-2 font-semibold underline" onClick={() => void refetchActivity()}>Retry activity</button>
          </div>
        )}
        <section className="mb-3 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm sm:mb-4">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-gradient-to-r from-slate-950 via-slate-900 to-blue-950 px-3 py-3 text-white sm:px-5 sm:py-4">
            <div>
              <h2 className="text-2xl font-bold leading-tight text-white sm:text-xl">Members</h2>
              <p className="text-sm text-blue-100/80">{visibleMembers.length} shown <span className="hidden sm:inline">· {memberStatusCounts.total} active members</span></p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="hidden gap-2 overflow-x-auto sm:flex">
                {[
                  { label: 'Active', value: memberStatusCounts.active, tone: 'border-emerald-300/30 bg-emerald-400/15 text-emerald-100' },
                  { label: 'Archived', value: memberStatusCounts.archived, tone: 'border-white/20 bg-white/10 text-slate-100' },
                  { label: 'Instructors', value: memberStatusCounts.roles.instructor, tone: 'border-indigo-300/30 bg-indigo-400/15 text-indigo-100' },
                  { label: 'Students', value: memberStatusCounts.roles.student, tone: 'border-blue-300/30 bg-blue-400/15 text-blue-100' }
                ].map(item => (
                  <div key={item.label} className={`flex flex-shrink-0 items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold ${item.tone}`}>
                    <span>{item.label}</span>
                    <span className="text-sm font-bold">{item.value}</span>
                  </div>
                ))}
              </div>
              {canManageMembers && (
                <button
                  type="button"
                  onClick={() => setShowMerge(true)}
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-white/20"
                >
                  <Merge className="h-4 w-4" />
                  Merge profiles
                </button>
              )}
              {canAddPortalUsers && (
                <>
                  <button
                    onClick={() => setShowPastVisitorsModal(true)}
                    className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-white/20"
                  >
                    <History className="h-4 w-4" />
                    Past visitors
                  </button>
                  <button
                    onClick={() => setShowInviteModal(true)}
                    className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-white px-3 text-sm font-semibold text-slate-950 shadow-sm transition-colors hover:bg-blue-50"
                  >
                    <UserPlus className="h-4 w-4" />
                    Add user
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="grid gap-2 p-3 sm:gap-3 sm:p-5 xl:grid-cols-[minmax(280px,1fr)_auto_auto_auto] xl:items-center">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              type="search"
              aria-label="Search members"
              value={searchTerm}
              onChange={event => setSearchTerm(event.target.value)}
              placeholder="Search name, email, phone, RAAus or CASA..."
              className="min-h-11 w-full rounded-xl border border-gray-300 bg-white py-2 pl-10 pr-10 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 lg:rounded-lg [&::-webkit-search-cancel-button]:hidden"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                aria-label="Clear search"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div id="mobile-member-filters" className={`order-2 grid-cols-2 gap-2 sm:hidden ${mobileFiltersOpen ? 'grid' : 'hidden'}`}>
            <label className="block">
              <span className="sr-only">Status</span>
              <SearchableSelect
                value={statusFilter}
                onChange={event => setStatusFilter(event.target.value as typeof statusFilter)}
                className="w-full rounded-xl border border-gray-300 bg-white px-3 py-3 text-sm font-semibold text-gray-800 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="active">Active ({memberStatusCounts.active})</option>
                <option value="archived">Archived ({memberStatusCounts.archived})</option>
                <option value="all">All statuses</option>
              </SearchableSelect>
            </label>
            <label className="block">
              <span className="sr-only">Role</span>
              <SearchableSelect
                value={roleFilter}
                onChange={event => setRoleFilter(event.target.value as typeof roleFilter)}
                className="w-full rounded-xl border border-gray-300 bg-white px-3 py-3 text-sm font-semibold text-gray-800 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {roleFilters.map(filter => {
                  const count = filter.id === 'all' ? memberStatusCounts.total : memberStatusCounts.roles[filter.id];
                  return (
                    <option key={filter.id} value={filter.id}>
                      {filter.id === 'all' ? 'All roles' : `${filter.label} (${count})`}
                    </option>
                  );
                })}
              </SearchableSelect>
            </label>
          </div>

          <div className="hidden gap-2 overflow-x-auto pb-1 sm:flex xl:overflow-visible xl:pb-0">
            {(['active', 'archived', 'all'] as const).map(status => {
              const count = status === 'active' ? memberStatusCounts.active : status === 'archived' ? memberStatusCounts.archived : memberStatusCounts.total;
              return (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`whitespace-nowrap rounded-full border px-4 py-2 text-sm font-semibold capitalize transition-colors ${
                    statusFilter === status
                      ? 'border-gray-900 bg-gray-900 text-white'
                      : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  {status} <span className="ml-1 opacity-70">{count}</span>
                </button>
              );
            })}
          </div>

          <div id="member-sort-options" className={`order-2 grid-cols-[minmax(0,1fr)_auto] gap-2 sm:order-none sm:grid ${mobileFiltersOpen ? 'grid' : 'hidden'}`}>
            <label className="relative block">
              <ArrowUpDown className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <SearchableSelect
                value={sortBy}
                onChange={event => setSortBy(event.target.value as typeof sortBy)}
                className="w-full rounded-xl border border-gray-300 bg-white py-3 pl-10 pr-8 text-sm font-semibold text-gray-700 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 lg:rounded-lg lg:py-2.5"
              >
                {sortOptions.map(option => (
                  <option key={option.id} value={option.id}>Sort: {option.label}</option>
                ))}
              </SearchableSelect>
            </label>
            <button
              type="button"
              onClick={resetFilters}
              className="rounded-xl border border-gray-300 bg-white px-4 py-3 text-sm font-semibold text-gray-700 shadow-sm hover:bg-gray-50 lg:rounded-lg lg:py-2.5"
            >
              Reset
            </button>
          </div>

          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 sm:contents">
            <button
              type="button"
              aria-expanded={mobileFiltersOpen}
              aria-controls="mobile-member-filters member-sort-options"
              onClick={() => setMobileFiltersOpen(open => !open)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-gray-300 px-3 text-sm font-semibold text-gray-700 sm:hidden"
            >
              <SlidersHorizontal className="h-4 w-4" />
              Filters
              {(statusFilter !== 'active' || roleFilter !== 'all' || sortBy !== 'name') && <span aria-label="Filters applied" className="h-2 w-2 rounded-full bg-blue-600" />}
              <ChevronDown className={`h-4 w-4 transition-transform ${mobileFiltersOpen ? 'rotate-180' : ''}`} />
            </button>
            <div role="group" aria-label="Member list layout" className="flex rounded-lg bg-gray-100 p-0.5 sm:w-fit sm:rounded-xl sm:p-1 xl:justify-self-end">
            {([
              { id: 'detailed', label: 'Detailed' },
              { id: 'slim', label: 'Slim' }
            ] as const).map(option => (
              <button
                key={option.id}
                type="button"
                aria-pressed={viewMode === option.id}
                onClick={() => setViewMode(option.id)}
                className={`min-h-11 flex-1 rounded-lg px-3 text-sm font-semibold transition-colors sm:flex-none sm:px-4 ${
                  viewMode === option.id
                    ? 'bg-white text-blue-700 shadow-sm'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          </div>
          </div>

          <div className="hidden border-t border-gray-100 px-4 pb-4 sm:block sm:px-5 sm:pb-5">
          <div className="flex gap-2 overflow-x-auto pt-4">
            {roleFilters.map(filter => {
              const count = filter.id === 'all' ? memberStatusCounts.total : memberStatusCounts.roles[filter.id];
              return (
                <button
                  key={filter.id}
                  type="button"
                  onClick={() => setRoleFilter(filter.id)}
                  className={`whitespace-nowrap rounded-full border px-4 py-2 text-sm font-semibold transition-colors ${
                    roleFilter === filter.id
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  {filter.label} <span className="ml-1 opacity-70">{count}</span>
                </button>
              );
            })}
          </div>
          </div>
        </section>
        <MedicalReviewQueue />

      {viewMode === 'slim' ? (
        <div className="overflow-visible rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <div className={`hidden ${slimDirectoryColumns} items-center gap-4 rounded-t-2xl border-b border-slate-200 bg-slate-50 px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400 xl:grid`}>
            <span>Name</span>
            <span>Contact</span>
            <span>Club membership</span>
            <span>Portal roles</span>
            <span>Last flight</span>
            <span className="text-right">Actions</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {visibleMembers.map(student => {
              const memberRoles = getMemberRoles(student);
              const isArchived = student.isActive === false;
              const stats = getStudentStats(student.id);
              const phone = getContactNumber(student);
              const attentionItems = getMemberAttentionItems(student, stats);
              const membership = memberCardMembershipPresentation(
                membershipSummaries.get(student.id),
                membershipSummariesLoading,
                Boolean(membershipSummariesError),
              );

              return (
                <div
                  key={student.id}
                  onPointerEnter={prefetchStudentProfile}
                  onFocusCapture={prefetchStudentProfile}
                  className={`relative grid min-w-0 grid-cols-2 gap-x-4 gap-y-3 px-4 py-4 transition-colors last:rounded-b-2xl hover:bg-slate-50/80 focus-within:bg-blue-50/40 dark:hover:bg-slate-800/50 dark:focus-within:bg-blue-950/30 xl:min-h-[88px] ${slimDirectoryColumns} xl:items-center xl:gap-4 xl:px-5 xl:py-3`}
                >
                  <button
                    type="button"
                    onClick={() => openViewDetails(student)}
                    className="col-span-2 flex min-w-0 items-center gap-3 rounded-lg pr-20 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 xl:col-span-1 xl:pr-0"
                  >
                    {renderAvatar(student, 'h-9 w-9', 'h-4 w-4')}
                    <div className="min-w-0">
                      <p title={student.name} className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">{student.name}</p>
                      {isArchived && (
                        <span className="mt-1 inline-flex rounded-full bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold text-gray-700">
                          Archived
                        </span>
                      )}
                    </div>
                  </button>
                  <div className="col-span-2 min-w-0 space-y-1 sm:col-span-1">
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400 xl:hidden">Contact</p>
                    <p title={student.email || undefined} className="flex min-w-0 items-center gap-2 text-sm text-slate-700 dark:text-slate-200"><Mail className="h-3.5 w-3.5 shrink-0 text-slate-400" /><span className="truncate">{student.email || 'Email not recorded'}</span></p>
                    <p title={formatPhoneNumber(phone) || undefined} className={`flex min-w-0 items-center gap-2 text-xs tabular-nums ${phone ? 'text-slate-500 dark:text-slate-400' : 'font-medium text-amber-700 dark:text-amber-400'}`}><Phone className="h-3.5 w-3.5 shrink-0 text-slate-400" /><PhoneLink value={phone} fallback="Phone not recorded" className="truncate" /></p>
                  </div>
                  <div className="min-w-0">
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400 xl:hidden">Club membership</p>
                    <span className={`inline-flex max-w-full rounded-full border px-2 py-0.5 text-[11px] font-semibold ${membershipToneClass(membership.tone)}`}>
                      <span className="truncate">{membership.label}</span>
                    </span>
                    <p title={membership.detail} className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">{membership.detail}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400 xl:hidden">Portal roles</p>
                    <div className="flex flex-wrap items-center gap-1">
                    {memberRoles.map(role => (
                      <span key={role} className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${roleBadgeClass(role)}`}>
                        {roleLabels[role]}
                      </span>
                    ))}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400 xl:hidden">Last flight</p>
                    <p className="whitespace-nowrap text-sm font-medium tabular-nums text-slate-800 dark:text-slate-200">{formatActivityDate(stats.lastFlight)}</p>
                    {activity && (
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{stats.lessonCount} student record{stats.lessonCount === 1 ? '' : 's'}</p>
                    )}
                  </div>
                  <div className="absolute right-4 top-4 flex w-[76px] justify-end xl:static xl:justify-self-end">
                    {renderActionsMenu(student, 'desktop', attentionItems)}
                  </div>
                </div>
              );
            })}
          </div>
          {visibleMembers.length === 0 && (
            <div className="p-8 text-center text-sm text-gray-500">
              No members match your filters.
            </div>
          )}
        </div>
      ) : (
      <div className="grid gap-2 lg:grid-cols-2">
        {visibleMembers.map(student => {
          const stats = getStudentStats(student.id);
          const memberRoles = getMemberRoles(student);
          const isArchived = student.isActive === false;
          const phone = getContactNumber(student);
          const membership = memberCardMembershipPresentation(
            membershipSummaries.get(student.id),
            membershipSummariesLoading,
            Boolean(membershipSummariesError),
          );
          const attentionItems = getMemberAttentionItems(student, stats);

          return (
            <article
              key={student.id}
              onPointerEnter={prefetchStudentProfile}
              onFocusCapture={prefetchStudentProfile}
              className="overflow-visible rounded-xl border border-gray-200 bg-white shadow-sm"
            >
              <div className="flex items-start gap-2.5 px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => openViewDetails(student)}
                  className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                >
                  {renderAvatar(student, 'h-9 w-9', 'h-4 w-4')}
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <h2 className="truncate text-sm font-semibold text-gray-900">{student.name}</h2>
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-1">
                      {memberRoles.slice(0, 3).map(role => (
                        <span key={role} className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${roleBadgeClass(role)}`}>
                          {roleLabels[role]}
                        </span>
                      ))}
                    </div>
                  </div>
                </button>
                {renderActionsMenu(student, 'mobile', attentionItems)}
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-gray-100 bg-slate-50/70 px-3 py-2 text-[11px]">
                <div className="flex min-w-0 items-center gap-1.5" title="Club membership">
                  <span className="truncate font-semibold text-gray-800">{membership.detail}</span>
                  <span className={`inline-flex max-w-full rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${membershipToneClass(membership.tone)}`}>
                    <span className="truncate">{membership.label}</span>
                  </span>
                </div>
                <div className={`font-semibold ${isArchived ? 'text-gray-600' : 'text-emerald-700'}`} title="Portal profile">
                  Portal {isArchived ? 'archived' : 'active'}
                </div>
                <div className="inline-flex items-center gap-1 text-gray-600" title="Last portal flight as student or instructor">
                  <PlaneTakeoff className="h-3.5 w-3.5 text-gray-400" />
                  <span>{formatActivityDate(stats.lastFlight)}</span>
                </div>
                {activity && (
                  <div className="inline-flex items-center gap-1 text-gray-600" title="Training records as the student">
                    <FileText className="h-3.5 w-3.5 text-gray-400" />
                    <span>{stats.lessonCount} record{stats.lessonCount === 1 ? '' : 's'}</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-gray-100 px-3 py-2 text-[11px]">
                <span className={`flex min-w-0 items-center gap-1 ${student.email ? 'text-gray-600' : 'font-semibold text-amber-700'}`}>
                  <Mail className="h-3.5 w-3.5 flex-shrink-0 text-gray-400" />
                  <span className="max-w-[220px] truncate">{student.email || 'Email not recorded'}</span>
                </span>
                <span className={`flex min-w-0 items-center gap-1 ${phone ? 'text-gray-600' : 'font-semibold text-amber-700'}`}>
                  <Phone className="h-3.5 w-3.5 flex-shrink-0 text-gray-400" />
                  <PhoneLink value={phone} fallback="Phone not recorded" className="truncate" />
                </span>
                {student.raausId && <span className="rounded-full bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">RAAus {student.raausId}</span>}
                {student.casaId && <span className="rounded-full bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">CASA {student.casaId}</span>}
              </div>

            </article>
          );
        })}
        {visibleMembers.length === 0 && (
          <div className="rounded-2xl border border-dashed border-gray-300 bg-white p-8 text-center text-sm text-gray-500">
            No members match your filters.
          </div>
        )}
      </div>
      )}

      </div>

      {showStudentForm && (
        <StudentForm
          isOpen
          onClose={closeStudentForm}
          onSubmit={editingStudent ? handleEditStudent : handleAddStudent}
          student={editingStudent || undefined}
          isEdit={!!editingStudent}
          canEditEmail={!editingStudent || canManageMembers}
          canManageCredentials={canManageCredentials}
          onSendPasswordReset={editingStudent && canManageMembers ? sendPasswordReset : undefined}
          passwordResetting={Boolean(editingStudent && resettingUserId === editingStudent.id)}
          mfaStatus={editingStudent ? mfaStatusByUserId[editingStudent.id] : undefined}
          mfaStatusLoading={Boolean(editingStudent && statusLoadingUserId === editingStudent.id)}
          mfaResetting={Boolean(editingStudent && resettingMfaUserId === editingStudent.id)}
          onCheckMfaStatus={editingStudent && canManageMembers ? loadMfaStatus : undefined}
          onResetMfa={editingStudent && canManageMembers ? resetMfa : undefined}
        />
      )}

      {showInviteModal && (
        <InviteUserModal
          isOpen
          onClose={() => setShowInviteModal(false)}
          onInvite={handleInviteUser}
          allowedRoles={allowedPortalUserRoles}
        />
      )}

      {canManageMembers && showMerge && (
        <MergeProfilesModal
          onClose={() => setShowMerge(false)}
          onMerged={() => { void refetch(); void refetchActivity(); }}
        />
      )}
      <PastVisitorsModal
        isOpen={showPastVisitorsModal}
        users={students}
        onClose={() => setShowPastVisitorsModal(false)}
        onOpenProfile={(memberId) => {
          setShowPastVisitorsModal(false);
          navigate(`/students/${memberId}`);
        }}
        onMembersChanged={refetch}
      />
    </div>
  );
};
