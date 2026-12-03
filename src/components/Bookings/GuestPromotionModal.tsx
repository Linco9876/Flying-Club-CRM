import React from 'react';
import { Loader2, ShieldCheck, UserPlus, Users, X } from 'lucide-react';
import type { User } from '../../types';
import { useGuestBookingConversion } from '../../hooks/useGuestBookingConversion';
import { isValidGuestPromotionEmail } from '../../utils/casualContacts';
import { KeyboardDialogFrame } from '../common/KeyboardDialogFrame';

export interface GuestPromotionSource {
  bookingId?: string;
  casualContactId?: string;
  name: string;
  email: string;
  phone?: string;
}

interface GuestPromotionModalProps {
  source: GuestPromotionSource;
  users: User[];
  reinstateArchivedProfiles?: boolean;
  onClose: () => void;
  onComplete: (memberId: string) => void | Promise<void>;
}

type PromotionMode = 'existing' | 'create';

export const GuestPromotionModal: React.FC<GuestPromotionModalProps> = ({
  source,
  users,
  reinstateArchivedProfiles = false,
  onClose,
  onComplete,
}) => {
  const { convertGuestBookingToMember } = useGuestBookingConversion();
  const availableUsers = React.useMemo(() => users.filter(user =>
    user.portalAccessScope !== 'guest_placeholder'
    && (reinstateArchivedProfiles || user.isActive !== false)
  ), [reinstateArchivedProfiles, users]);
  const sourceEmail = source.email.trim().toLowerCase();
  const exactEmailMatch = React.useMemo(() => sourceEmail
    ? availableUsers.find(user => user.email.trim().toLowerCase() === sourceEmail)
    : undefined, [availableUsers, sourceEmail]);
  const [mode, setMode] = React.useState<PromotionMode>(exactEmailMatch ? 'existing' : 'create');
  const [targetUserId, setTargetUserId] = React.useState(exactEmailMatch?.id || '');
  const [profileSearch, setProfileSearch] = React.useState(exactEmailMatch?.name || '');
  const [showMatches, setShowMatches] = React.useState(false);
  const [role, setRole] = React.useState<'student' | 'pilot'>('student');
  const [linkAll, setLinkAll] = React.useState(true);
  const [sendInvitation, setSendInvitation] = React.useState(false);
  const [email, setEmail] = React.useState(sourceEmail);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState('');

  const filteredUsers = React.useMemo(() => {
    const query = profileSearch.trim().toLocaleLowerCase();
    if (!query) return availableUsers.slice(0, 8);
    return availableUsers.filter(user =>
      user.name.toLocaleLowerCase().startsWith(query)
      || user.email.toLocaleLowerCase().startsWith(query)
    ).slice(0, 8);
  }, [availableUsers, profileSearch]);
  const selectedUser = availableUsers.find(user => user.id === targetUserId);

  React.useEffect(() => {
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmitting) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = originalOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isSubmitting, onClose]);

  const submit = async () => {
    const normalisedEmail = email.trim().toLowerCase();
    if (!isValidGuestPromotionEmail(normalisedEmail)) {
      setError('Enter a valid email address before upgrading this visitor.');
      return;
    }
    if (mode === 'existing' && !targetUserId) {
      setError('Select the portal profile that should own this history.');
      return;
    }
    setIsSubmitting(true);
    setError('');
    try {
      const result = await convertGuestBookingToMember({
        bookingId: source.bookingId,
        casualContactId: source.casualContactId,
        email: normalisedEmail,
        targetUserId: mode === 'existing' ? targetUserId : undefined,
        role,
        linkAll: mode === 'create' || linkAll,
        sendInvitation: mode === 'create' && sendInvitation,
        reactivateProfile: reinstateArchivedProfiles,
      });
      await onComplete(result.memberId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The visitor history could not be transferred.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <KeyboardDialogFrame className="fixed inset-0 z-[80] flex items-end justify-center bg-slate-950/55 sm:items-center sm:p-4">
      <div className="absolute inset-0" aria-hidden="true" onClick={() => !isSubmitting && onClose()} />
      <section className="keyboard-aware-dialog relative flex max-h-full w-full max-w-xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl" role="dialog" aria-modal="true" aria-labelledby="guest-promotion-title">
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5 sm:px-6">
          <div className="min-w-0">
            <h2 id="guest-promotion-title" className="text-lg font-bold text-slate-950">Set up visitor profile</h2>
            <p className="break-words text-sm text-slate-600">{source.name}</p>
          </div>
          <button type="button" onClick={onClose} disabled={isSubmitting} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-slate-500 hover:bg-slate-100" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="min-h-0 overflow-y-auto overscroll-contain px-4 py-3 sm:px-6">
          <div role="group" aria-label="Profile setup method" className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
            {([
              { id: 'existing', label: 'Attach existing', icon: Users },
              { id: 'create', label: 'Create new', icon: UserPlus },
            ] as const).map(option => (
              <button
                key={option.id}
                type="button"
                aria-pressed={mode === option.id}
                onClick={() => { setMode(option.id); setError(''); }}
                className={`flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-semibold ${mode === option.id ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-900 dark:text-blue-300' : 'text-slate-600 hover:text-slate-950 dark:text-slate-300'}`}
              >
                <option.icon className="h-4 w-4 shrink-0" />
                {option.label}
              </button>
            ))}
          </div>

          <div className="mt-3">
            <label htmlFor="guest-promotion-email" className="mb-1 block text-sm font-semibold text-slate-800">
              Email address <span className="text-rose-600">*</span>
            </label>
            <input
              id="guest-promotion-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              required
              aria-invalid={error && !isValidGuestPromotionEmail(email.trim().toLowerCase()) ? true : undefined}
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setError('');
              }}
              className="h-11 w-full rounded-lg border border-slate-300 px-3 text-base outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
              placeholder="name@example.com"
            />
          </div>

          {mode === 'existing' ? (
            <div className="mt-3">
              <label htmlFor="guest-promotion-profile-search" className="mb-1 block text-sm font-semibold text-slate-800">Portal profile</label>
              <input
                id="guest-promotion-profile-search"
                value={profileSearch}
                onChange={(event) => {
                  setProfileSearch(event.target.value);
                  setTargetUserId('');
                  setShowMatches(true);
                }}
                onFocus={() => setShowMatches(true)}
                className="h-11 w-full rounded-lg border border-slate-300 px-3 text-base outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                placeholder="Start typing a name or email"
                autoComplete="off"
              />
              {showMatches && !targetUserId && (
                <div className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white p-1">
                  {filteredUsers.length ? filteredUsers.map(candidate => (
                    <button
                      type="button"
                      key={candidate.id}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setTargetUserId(candidate.id);
                        setProfileSearch(candidate.name);
                        if (!email.trim()) setEmail(candidate.email);
                        setShowMatches(false);
                      }}
                      className="block min-h-11 w-full rounded-lg px-3 py-2 text-left hover:bg-blue-50"
                    >
                      <span className="block text-sm font-semibold text-slate-900">{candidate.name}</span>
                      <span className="block break-words text-xs text-slate-500">{candidate.email}</span>
                    </button>
                  )) : <p className="px-3 py-2 text-sm text-slate-500">No profile starts with that search.</p>}
                </div>
              )}
              {selectedUser && selectedUser.email.toLowerCase() !== email.trim().toLowerCase() && (
                <p className="mt-2 text-xs font-medium text-amber-700">The selected profile uses a different email. Confirm the identity before transferring records.</p>
              )}
              {selectedUser?.isActive === false && reinstateArchivedProfiles && (
                <p className="mt-2 text-xs font-medium text-blue-700">This archived profile will be restored when the visitor history is attached.</p>
              )}
            </div>
          ) : (
            <div className="mt-3 space-y-3">
              <div>
                <label htmlFor="guest-promotion-role" className="mb-1 block text-sm font-semibold text-slate-800">Initial portal role</label>
                <select id="guest-promotion-role" value={role} onChange={(event) => setRole(event.target.value as 'student' | 'pilot')} className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base focus:border-blue-500 focus:ring-2 focus:ring-blue-100">
                  <option value="student">Student</option>
                  <option value="pilot">Pilot</option>
                </select>
              </div>
              <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg bg-slate-50 px-3 py-2">
                <input type="checkbox" checked={sendInvitation} onChange={(event) => setSendInvitation(event.target.checked)} className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-600" />
                <span className="text-sm font-semibold text-slate-900">Send account setup email</span>
              </label>
            </div>
          )}

          {mode === 'existing' && <label className="mt-3 flex min-h-11 cursor-pointer items-start gap-2.5 rounded-lg bg-slate-50 px-3 py-2">
            <input type="checkbox" checked={linkAll} onChange={(event) => setLinkAll(event.target.checked)} className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-600" />
            <span>
              <span className="block text-sm font-semibold text-slate-900">Transfer all visits</span>
              <span className="block text-xs text-slate-600">Clear this only if the selected booking was saved against the wrong person.</span>
            </span>
          </label>}

          <p className="mt-3 flex items-start gap-2 text-xs text-slate-600">
            <ShieldCheck className="h-4 w-4 shrink-0 text-blue-700" />
            <span>{mode === 'create' ? 'Matching visits and their records transfer to the new profile. ' : ''}Original booking contact details are kept in the booking history.</span>
          </p>
        </div>

        <footer className="shrink-0 space-y-2 border-t border-slate-200 bg-slate-50 px-4 pt-2.5 pb-[max(0.625rem,var(--portal-safe-area-bottom))] sm:px-6">
          {error && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-sm font-medium text-rose-800">{error}</p>}
          <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2 sm:flex sm:justify-end">
            <button type="button" onClick={onClose} disabled={isSubmitting} className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50">Cancel</button>
            <button type="button" onClick={() => void submit()} disabled={isSubmitting || !email.trim() || (mode === 'existing' && !targetUserId)} className="flex min-h-11 items-center justify-center gap-2 rounded-lg bg-blue-700 px-3 text-sm font-bold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50 sm:px-5">
              {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {isSubmitting ? 'Transferring…' : 'Confirm and transfer'}
            </button>
          </div>
        </footer>
      </section>
    </KeyboardDialogFrame>
  );
};
