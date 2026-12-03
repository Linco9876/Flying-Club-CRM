import React from 'react';
import { createPortal } from 'react-dom';
import { BookingCompletion } from './BookingCompletion';
import { Pencil as Edit, FileText, Trash2, MoreVertical, Check, X as XIcon, User, Copy, RotateCcw, CalendarPlus, ShieldCheck } from 'lucide-react';
import { Booking } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { usePortalUxSettings } from '../../hooks/useSettings';
import { bookingToCalendarEvent } from '../../utils/calendar';
import { getCalendarFlightLogBlockReason } from '../../utils/flightLogBookingRules';
import { getPortalLayoutRect, getPortalScale } from '../../utils/portalViewport';
import { AddToCalendarModal } from './AddToCalendarModal';
import { SupervisorAssignmentModal } from './SupervisorAssignmentModal';
import type { ManualSupervisorOption } from '../../utils/manualBookingSupervision';

interface BookingActionMenuProps {
  booking: Booking;
  onEdit: () => void;
  onCopy?: () => void;
  onLogFlight: () => void;
  onEditFlightLog?: () => void;
  onDeleteFlightLog?: () => void;
  onDelete: () => void;
  onRestore?: () => void;
  onViewHirerProfile?: () => void;
  onConvertGuestToMember?: () => void;
  onViewTrainingRecord?: () => void;
  onApprove?: () => void;
  onReject?: () => void;
  onAcceptSupervision?: () => Promise<void> | void;
  acceptingSupervision?: boolean;
  onAcknowledgeSupervision?: () => Promise<void> | void;
  acknowledgingSupervision?: boolean;
  onAssignSupervisor?: (supervisorId: string, availabilityReason?: string) => Promise<void> | void;
  supervisorOptions?: ManualSupervisorOption[];
  assigningSupervisor?: boolean;
  currentSupervisorName?: string;
  hasTrainingRecord?: boolean;
  canDelete?: boolean;
  canApprove?: boolean;
  canEdit?: boolean;
  canLogFlight?: boolean;
  isFlightLogged?: boolean;
  position?: { x: number; y: number };
  onClose?: () => void;
  calendarAircraftLabel?: string;
  allowAddToCalendar?: boolean;
  showCompletion?: boolean;
}

export const BookingActionMenu: React.FC<BookingActionMenuProps> = ({
  booking,
  onEdit,
  onCopy,
  onLogFlight,
  onEditFlightLog,
  onDeleteFlightLog,
  onDelete,
  onRestore,
  onViewHirerProfile,
  onConvertGuestToMember,
  onViewTrainingRecord,
  onApprove,
  onReject,
  onAcceptSupervision,
  acceptingSupervision = false,
  onAcknowledgeSupervision,
  acknowledgingSupervision = false,
  onAssignSupervisor,
  supervisorOptions = [],
  assigningSupervisor = false,
  currentSupervisorName,
  hasTrainingRecord,
  canDelete = true,
  canApprove = false,
  canEdit = true,
  canLogFlight = true,
  isFlightLogged = false,
  position,
  onClose,
  calendarAircraftLabel,
  allowAddToCalendar = true,
  showCompletion = false,
}) => {
  const { user } = useAuth();
  const userRoles = user?.roles?.length ? user.roles : user?.role ? [user.role] : [];
  const canSeeSupervision = userRoles.some(role => ['admin', 'cfi', 'senior_instructor', 'instructor'].includes(role));
  const { settings: portalSettings } = usePortalUxSettings();
  const isGroundSession = booking.bookingKind === 'ground';
  const hasFlightCommenced = !isGroundSession && new Date(booking.startTime).getTime() <= Date.now();
  const isCancelledBooking = booking.status === 'cancelled' || Boolean(booking.deletedAt);
  const isOwnBooking = Boolean(user && (booking.studentId === user.id || booking.pilotId === user.id));
  const showPostFlight = showCompletion && (isOwnBooking || canSeeSupervision) && !isCancelledBooking
    && booking.status !== 'no-show' && (isFlightLogged || new Date(booking.endTime).getTime() <= Date.now());
  const supervisionCovered = !booking.supervisionRequired || (Boolean(booking.supervisingInstructorId) && booking.supervisionStatus !== 'pending');
  const flightLogBlockReason = getCalendarFlightLogBlockReason(booking);
  const effectiveCanLogFlight = canLogFlight && supervisionCovered && !flightLogBlockReason;
  const logLabel = isGroundSession ? 'Log Ground Session' : 'Log Flight';
  const editLogLabel = isGroundSession ? 'Edit Ground Session Log' : 'Edit Flight Log';
  const deleteLogLabel = isGroundSession ? 'Delete Ground Session Log' : 'Delete Flight Log';
  const canCurrentUserDelete = canDelete && Boolean(user) && (canSeeSupervision || (portalSettings.allow_booking_cancellation && (booking.studentId === user?.id || booking.pilotId === user?.id))); 
  const [isOpen, setIsOpen] = React.useState(position ? true : false);
  const [showCalendarModal, setShowCalendarModal] = React.useState(false);
  const [showSupervisorModal, setShowSupervisorModal] = React.useState(false);
  const [fixedMenuStyle, setFixedMenuStyle] = React.useState<React.CSSProperties>(() => ({
    left: (position?.x ?? 0) / getPortalScale(),
    top: (position?.y ?? 0) / getPortalScale(),
  }));
  const menuRef = React.useRef<HTMLDivElement>(null);

  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuVisible = isOpen && !showCalendarModal && !showSupervisorModal;
  const closeMenu = React.useCallback(() => {
    setIsOpen(false);
    if (position) onClose?.();
  }, [position, onClose]);
  const closeRef = React.useRef(closeMenu);
  closeRef.current = closeMenu;
  React.useEffect(() => {
    if (!menuVisible) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    if (window.matchMedia('(max-width: 767px)').matches) document.body.style.overflow = 'hidden';
    const focusTimer = requestAnimationFrame(() => menuRef.current?.focus());
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRef.current(); return; }
      const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || []).filter(button => button.getClientRects().length > 0);
      if (!buttons.length) return;
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'Tab'].includes(event.key)) {
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : event.key === 'ArrowUp' || (event.key === 'Tab' && event.shiftKey) ? (index <= 0 ? buttons.length - 1 : index - 1) : (index + 1) % buttons.length;
        buttons[next].focus();
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => {
      cancelAnimationFrame(focusTimer);
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', handleKey);
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [menuVisible]);

  const handleAction = (action: () => void) => {
    closeMenu();
    window.setTimeout(action, 0);
  };

  const openCalendarModal = () => {
    setIsOpen(false);
    setShowCalendarModal(true);
  };

  const closeCalendarModal = () => {
    setShowCalendarModal(false);
    if (position && onClose) onClose();
  };

  const openSupervisorModal = () => {
    setIsOpen(false);
    setShowSupervisorModal(true);
  };

  const closeSupervisorModal = () => {
    if (assigningSupervisor) return;
    setShowSupervisorModal(false);
    if (position && onClose) onClose();
  };

  React.useLayoutEffect(() => {
    if (!menuVisible) return;
    const place = () => {
      if (!menuRef.current) return;
      const scale = getPortalScale();
      const { width, height } = getPortalLayoutRect(menuRef.current, scale);
      const anchor = triggerRef.current && getPortalLayoutRect(triggerRef.current, scale);
      const x = position ? position.x / scale : (anchor?.right ?? width + 8) - width;
      const y = position ? position.y / scale : anchor?.bottom ?? 8;
      setFixedMenuStyle({
        left: Math.min(Math.max(x, 8), Math.max(8, window.innerWidth / scale - width - 8)),
        top: Math.min(Math.max(y, 8), Math.max(8, window.innerHeight / scale - height - 8)),
      });
    };
    place();
    window.addEventListener('resize', place);
    const observer = new ResizeObserver(place);
    if (menuRef.current) observer.observe(menuRef.current);
    return () => {
      window.removeEventListener('resize', place);
      observer.disconnect();
    };
  }, [position, menuVisible, booking.status, isFlightLogged, assigningSupervisor]);

  const menuContent = (
    <>
      {showPostFlight && <BookingCompletion key={booking.id} booking={booking} logSaved={isFlightLogged}
        staff={canSeeSupervision} ownBooking={isOwnBooking} openAction={handleAction} />}
      {canSeeSupervision && booking.isGuestBooking && onConvertGuestToMember && (
        <button
          onClick={() => handleAction(onConvertGuestToMember)}
          className="w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-100 flex items-center space-x-2 transition-colors"
        >
          <User className="h-4 w-4" />
          <span>Create / attach portal profile</span>
        </button>
      )}
      {isCancelledBooking ? (
        onRestore ? (
          <button
            onClick={() => handleAction(onRestore)}
            className="w-full px-4 py-2 text-left text-sm text-green-700 hover:bg-green-50 flex items-center space-x-2 transition-colors"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Reinstate Booking</span>
          </button>
        ) : (
          <div className="px-4 py-2 text-sm text-gray-500">
            This booking is cancelled.
          </div>
        )
      ) : (
        <>
      {onViewHirerProfile && (
        <button
          onClick={() => handleAction(onViewHirerProfile)}
          className="w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-100 flex items-center space-x-2 transition-colors"
        >
          <User className="h-4 w-4" />
          <span>View pilot / student profile</span>
        </button>
      )}



      {canSeeSupervision && booking.supervisionRequired && (onAcceptSupervision || onAssignSupervisor || onAcknowledgeSupervision) && (
        <section aria-label="Supervision actions" className="mx-2 my-2 rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-slate-700 dark:bg-slate-800">
          <p className="px-2 py-1 text-xs font-semibold text-slate-500 dark:text-slate-300">Supervision{currentSupervisorName ? ` · ${currentSupervisorName}` : ''}</p>
          {booking.supervisionStatus === 'pending' && onAcceptSupervision && <button type="button" disabled={acceptingSupervision} onClick={() => void onAcceptSupervision()} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-semibold text-amber-800 hover:bg-amber-50 disabled:opacity-50 dark:text-amber-200"><ShieldCheck className="h-4 w-4" />{acceptingSupervision ? 'Authorising…' : 'I will supervise this booking'}</button>}
          {booking.supervisionStatus === 'pending' && onAcceptSupervision && <p className="px-2 pb-2 text-xs text-slate-500 dark:text-slate-300">By accepting, you confirm you will be present and responsible.</p>}
          {onAssignSupervisor && <button type="button" disabled={assigningSupervisor} onClick={openSupervisorModal} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 dark:text-blue-200"><ShieldCheck className="h-4 w-4" />{assigningSupervisor ? 'Saving…' : booking.supervisionStatus === 'pending' ? 'Assign supervisor' : 'Change supervisor'}</button>}
          {booking.supervisionStatus === 'assigned' && onAcknowledgeSupervision && <button type="button" disabled={acknowledgingSupervision} onClick={() => void onAcknowledgeSupervision()} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 dark:text-blue-200"><Check className="h-4 w-4" />{acknowledgingSupervision ? 'Acknowledging…' : 'Acknowledge allocation'}</button>}
        </section>
      )}

      {canEdit && !isFlightLogged && (
        <button
          onClick={() => handleAction(onEdit)}
          className="w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-100 flex items-center space-x-2 transition-colors"
        >
          <Edit className="h-4 w-4" />
          <span>Edit Booking</span>
        </button>
      )}

      {allowAddToCalendar && !isGroundSession && !hasFlightCommenced && (
        <button
          onClick={openCalendarModal}
          className="flex w-full items-center space-x-2 px-4 py-2 text-left text-sm text-gray-700 transition-colors hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-slate-800"
        >
          <CalendarPlus className="h-4 w-4" />
          <span>Add to calendar</span>
        </button>
      )}

      {onCopy && !isGroundSession && !hasFlightCommenced && (
        <button
          onClick={() => handleAction(onCopy)}
          className="w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-100 flex items-center space-x-2 transition-colors"
        >
          <Copy className="h-4 w-4" />
          <span>Copy Booking</span>
        </button>
      )}

      {canLogFlight && isFlightLogged ? (
        <>
          {onEditFlightLog && (
            <button
              onClick={() => handleAction(onEditFlightLog)}
              className="w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-100 flex items-center space-x-2 transition-colors"
            >
              <FileText className="h-4 w-4" />
              <span>{editLogLabel}</span>
            </button>
          )}
          {onDeleteFlightLog && (
            <button
              onClick={() => handleAction(onDeleteFlightLog)}
              className="w-full px-4 py-2 text-left text-sm text-red-600 hover:bg-red-50 flex items-center space-x-2 transition-colors"
            >
              <Trash2 className="h-4 w-4" />
              <span>{deleteLogLabel}</span>
            </button>
          )}
        </>
      ) : effectiveCanLogFlight && !isFlightLogged ? (
        <button
          onClick={() => handleAction(onLogFlight)}
          className="w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-100 flex items-center space-x-2 transition-colors"
        >
          <FileText className="h-4 w-4" />
          <span>{logLabel}</span>
        </button>
      ) : canLogFlight && !isFlightLogged && flightLogBlockReason ? (
        <div className="px-4 py-2 text-xs font-semibold text-orange-700">{flightLogBlockReason}</div>
      ) : canLogFlight && !isFlightLogged && canSeeSupervision && booking.supervisionRequired && !supervisionCovered ? (
        <div className="px-4 py-2 text-xs font-semibold text-orange-700">Flight logging is unavailable while supervision is pending.</div>
      ) : null}

      {hasTrainingRecord && onViewTrainingRecord && (
        <button
          onClick={() => handleAction(onViewTrainingRecord)}
          className="w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-100 flex items-center space-x-2 transition-colors"
        >
          <FileText className="h-4 w-4" />
          <span>View Training Record</span>
        </button>
      )}

      {canApprove && booking.status === 'pending_approval' && (
        <>
          <div className="border-t border-gray-200 my-1"></div>
          {onApprove && (
            <button
              onClick={() => handleAction(onApprove)}
              className="w-full px-4 py-2 text-left text-sm text-green-600 hover:bg-green-50 flex items-center space-x-2 transition-colors"
            >
              <Check className="h-4 w-4" />
              <span>Approve Booking</span>
            </button>
          )}
          {onReject && (
            <button
              onClick={() => handleAction(onReject)}
              className="w-full px-4 py-2 text-left text-sm text-red-600 hover:bg-red-50 flex items-center space-x-2 transition-colors"
            >
              <XIcon className="h-4 w-4" />
              <span>Reject Booking</span>
            </button>
          )}
        </>
      )}

      {canCurrentUserDelete && !isFlightLogged && (
        <>
          <div className="border-t border-gray-200 my-1"></div>
          <button
            onClick={() => handleAction(onDelete)}
            className="w-full px-4 py-2 text-left text-sm text-red-600 hover:bg-red-50 flex items-center space-x-2 transition-colors"
          >
            <Trash2 className="h-4 w-4" />
            <span>Delete Booking</span>
          </button>
        </>
      )}
        </>
      )}
    </>
  );

  return <>
    {!position && <button ref={triggerRef} type="button" aria-label="Booking actions" aria-haspopup="dialog" aria-expanded={menuVisible} onClick={event => { event.stopPropagation(); setIsOpen(open => !open); }} className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-gray-600 hover:bg-gray-100"><MoreVertical className="h-5 w-5" /></button>}
    {menuVisible && createPortal(<>
      <button type="button" className="booking-action-backdrop fixed inset-0 z-[49] bg-black/35 md:bg-transparent" onClick={closeMenu} aria-label="Dismiss booking actions" />
      <div ref={menuRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Booking actions" className="booking-action-menu fixed z-50 max-h-[calc(100dvh-16px)] w-80 max-w-[calc(100vw-16px)] overflow-y-auto rounded-2xl border border-gray-200 bg-white shadow-xl outline-none dark:border-slate-700 dark:bg-slate-900" style={fixedMenuStyle}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2 dark:border-slate-700 dark:bg-slate-900">
          <div><h2 className="text-sm font-semibold text-slate-900 dark:text-white">{isGroundSession ? 'Ground session' : 'Booking actions'}</h2><p className="text-xs text-slate-500 dark:text-slate-300">{isCancelledBooking ? 'Cancelled booking' : isFlightLogged ? 'Logged booking' : 'Choose an action'}</p></div>
          <button type="button" aria-label="Close booking actions" onClick={closeMenu} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"><XIcon className="h-5 w-5" /></button>
        </div>
        <div className="booking-action-items py-2">{menuContent}</div>
      </div>
    </>, document.body)}
    {showCalendarModal && <AddToCalendarModal event={bookingToCalendarEvent(booking, { aircraftLabel: calendarAircraftLabel, viewerId: user?.id, portalUrl: `${window.location.origin}/calendar`, showSupervision: canSeeSupervision })} onClose={closeCalendarModal} />}
    {showSupervisorModal && onAssignSupervisor && <SupervisorAssignmentModal booking={booking} supervisors={supervisorOptions} assigning={assigningSupervisor} currentSupervisorName={currentSupervisorName} onAssign={onAssignSupervisor} onClose={closeSupervisorModal} />}
  </>;
};
