import { useLocation } from 'react-router-dom';
import { getViewForPath } from '../../utils/portalRoutes';
import { PortalSectionLoader } from './PortalSectionLoader';

const signedInLabels: Record<string, string> = {
  dashboard: 'your dashboard',
  calendar: 'the calendar',
  students: 'members',
  aircraft: 'aircraft',
  duty: 'duty records',
  membership: 'membership',
  maintenance: 'maintenance',
  training: 'training',
  'learning-centre': 'the Learning Centre',
  'pilot-file': 'your pilot file',
  documents: 'documents',
  'outstanding-records': 'outstanding records',
  billing: 'your billing',
  'financial-dashboard': 'club finances',
  'gift-vouchers': 'gift vouchers',
  'scholarship-admin': 'scholarship administration',
  reports: 'reports',
  safety: 'safety',
  profile: 'your profile',
  mylogbook: 'your logbook',
  settings: 'settings',
};

const publicLabels: Record<string, string> = {
  '/accept-invitation': 'account verification',
  '/calendar-booking': 'flight booking',
  '/declaration-sign': 'the declaration',
  '/duty-clock': 'the Duty Clock download',
  '/join': 'account setup',
  '/kiosk': 'the kiosk calendar',
  '/lesson-acknowledgement': 'the lesson record',
  '/review-acknowledgement': 'the flight review',
  '/instructor-acknowledgement': 'record acknowledgement',
  '/membership-join': 'the membership form',
  '/privacy': 'the privacy notice',
  '/reset-password': 'password reset',
  '/scholarship': 'the scholarship form',
  '/trial-flight-gift-vouchers': 'the flight voucher shop',
  '/trial-flight-voucher': 'voucher redemption',
  '/welcome': 'your welcome page',
};

export function PortalPageFallback() {
  const { pathname } = useLocation();
  const path = pathname.replace(/\/+$/, '') || '/';
  const section = path.startsWith('/kiosk') ? publicLabels['/kiosk']
    : path.startsWith('/aircraft/') && path.endsWith('/logs') ? 'aircraft flight logs'
    : publicLabels[path] || signedInLabels[getViewForPath(path)] || 'this page';
  return <PortalSectionLoader message={`Opening ${section}`} />;
}
