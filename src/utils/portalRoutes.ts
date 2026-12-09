const viewPathMap: Record<string, string> = {
  dashboard: '/',
  calendar: '/calendar',
  students: '/students',
  aircraft: '/aircraft',
  duty: '/duty',
  membership: '/membership',
  maintenance: '/maintenance',
  training: '/training',
  'learning-centre': '/learning-centre',
  'pilot-file': '/pilot-file',
  documents: '/documents',
  'outstanding-records': '/training/outstanding-records',
  billing: '/billing',
  'financial-dashboard': '/financial-dashboard',
  'gift-vouchers': '/gift-vouchers',
  'scholarship-admin': '/scholarship-admin',
  reports: '/reports',
  safety: '/safety',
  profile: '/profile',
  mylogbook: '/my-logbook',
  settings: '/settings'
};

const pathViewMap: Record<string, string> = Object.entries(viewPathMap).reduce(
  (acc, [view, path]) => ({ ...acc, [path]: view }),
  {} as Record<string, string>
);

export const getPathForView = (view: string) => viewPathMap[view] || '/';

export const getViewForPath = (pathname: string) => {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (pathViewMap[path]) return pathViewMap[path];
  if (pathname.startsWith('/bookings')) return 'calendar';
  if (pathname.startsWith('/students')) return 'students';
  if (pathname.startsWith('/aircraft')) return 'aircraft';
  if (pathname.startsWith('/training/outstanding-records')) return 'outstanding-records';
  if (pathname.startsWith('/training')) return 'training';
  if (pathname.startsWith('/learning-centre')) return 'learning-centre';
  if (pathname.startsWith('/pilot-file')) return 'pilot-file';
  if (pathname.startsWith('/documents')) return 'documents';
  if (pathname.startsWith('/gift-vouchers')) return 'gift-vouchers';
  return 'dashboard';
};

export const KIOSK_SESSION_KEY = 'bfc_kiosk_access_grant';
