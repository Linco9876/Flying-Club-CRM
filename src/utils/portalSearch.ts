export interface PortalSearchItem {
  id: string;
  title: string;
  description: string;
  path: string;
  permission: string;
  keywords: string;
  category: string;
}

const page = (id: string, title: string, description: string, path: string, permission: string, keywords: string, category = 'Pages & tasks'): PortalSearchItem => ({ id, title, description, path, permission, keywords, category });
export const portalSearchItems = [
  page('home', 'Home', 'Your overview and upcoming activity.', '/', 'dashboard', 'dashboard overview today'),
  page('book', 'Book a flight', 'Open Calendar, choose a time and create a booking.', '/calendar', 'calendar', 'booking reserve hire aircraft plane schedule availability'),
  page('change-booking', 'Change or cancel a booking', 'Open your booking in Calendar to see the available actions.', '/calendar', 'calendar', 'edit move reschedule delete cancel flight'),
  page('log-flight', 'Log a flight', 'Open the finished booking in Calendar and choose the flight logging action.', '/calendar', 'calendar', 'logbook hours tach airswitch hobbs finish complete flown'),
  page('supervision', 'Assign a supervisor', 'Open the booking in Calendar. CFI/DCFI users can allocate supervision and record an override reason.', '/calendar', 'outstanding-records', 'supervisor supervise unavailable override pending blocked instructor'),
  page('records', 'Complete a lesson record', 'Find the logged flight or ground session in Outstanding Records.', '/training/outstanding-records', 'outstanding-records', 'training write submit lesson assessment grades ground record'),
  page('drafts', 'Find or recover a draft', 'In Outstanding Records, use Make Draft for saved drafts or Check this device for drafts on the original browser.', '/training/outstanding-records', 'outstanding-records', 'missing lost unsaved recover draft restore device'),
  page('duty', 'Start or finish duty', 'Clock in, clock out, record breaks or correct a previous duty period.', '/duty', 'duty', 'duty clock hours rest fatigue limit break'),
  page('acknowledge-supervision', 'Acknowledge supervision', 'Open My supervision assignments in Duty. Acknowledged assignments sit in the dropdown.', '/duty', 'duty', 'approve accept acknowledge supervision assignments'),
  page('members', 'Member directory', 'Find members and open their files. You can also search a name here.', '/students', 'students', 'student pilot member person contact directory'),
  page('membership', 'Renew or pay membership', 'Review your membership, renewal invoice, available payment options and automatic renewal preferences.', '/membership', 'membership', 'membership renew renewal pay invoice subscription recurring cancel credit donation scholarship'),
  page('aircraft', 'Aircraft', 'View aircraft details, availability and flight logs. Search a registration here for a direct link.', '/aircraft', 'aircraft', 'plane fleet registration aircraft logs history'),
  page('maintenance', 'Aircraft maintenance', 'Review defects and maintenance milestones, or record completed maintenance if authorised.', '/maintenance', 'maintenance', 'defect maintenance grounded service inspection 100 hour 50 hour repair'),
  page('safety', 'Safety', 'Open the safety area to find the reports and tools available to your role.', '/safety', 'safety', 'safety report incident hazard confidential risk'),
  page('pilot-file', 'My pilot file', 'Find your training progress, lesson records, reviews and exams.', '/pilot-file', 'pilot-file', 'my training progress lessons acknowledgement flight test rpc cross country review exam licence medical qualifications'),
  page('courses', 'Training courses', 'Browse course syllabuses, lessons and assessment requirements.', '/training', 'training', 'course syllabus rpc conversion cross country lesson instructor'),
  page('learning', 'Learning centre', 'Open learning materials and quizzes available to you.', '/learning-centre', 'learning-centre', 'study learn theory quiz training resources'),
  page('documents', 'My documents', 'Find the documents available in your portal.', '/documents', 'documents', 'documents files download'),
  page('logbook', 'My logbook', 'Review your recorded flights and flying hours.', '/my-logbook', 'mylogbook', 'logbook flight history hours'),
  page('billing', 'Balance and payments', 'Review your account balance, invoices and payment options.', '/billing', 'billing', 'money pay invoice credit prepaid overpayment balance account'),
  page('finance', 'Financial dashboard', 'Review club billing and financial activity.', '/financial-dashboard', 'financial-dashboard', 'finance xero stripe payments invoices reconciliation'),
  page('reports', 'Reports', 'Open reporting tools available to your role.', '/reports', 'reports', 'report export statistics download'),
  page('vouchers', 'Gift vouchers', 'Manage trial-flight gift vouchers.', '/gift-vouchers', 'gift-vouchers', 'voucher gift tif trial redeem'),
  page('scholarship', 'Scholarship administration', 'Manage interview slots and scholarship bookings.', '/scholarship-admin', 'scholarship-admin', 'scholarship interview timeslot ground flight'),
  page('settings', 'Settings', 'Find the portal configuration sections available to you.', '/settings', 'settings', 'settings configure preferences notifications email integration'),
  page('profile', 'My profile', 'Review and update your personal details.', '/profile', 'dashboard', 'profile account phone email address password personal details'),
];

export const normalisePortalSearch = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const ignored = new Set('how do i can where is are the a an to my please want need for of in on use portal'.split(' '));
const near = (a: string, b: string) => {
  if (a.length < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length >= b.length) i++;
    if (b.length >= a.length) j++;
  }
  return edits + (i < a.length || j < b.length ? 1 : 0) <= 1;
};
export function searchPortalItems(items: PortalSearchItem[], query: string) {
  const tokens = normalisePortalSearch(query).split(' ').filter(token => token && !ignored.has(token));
  if (!tokens.length) return items.slice(0, 8);
  return items.map(item => {
    const title = normalisePortalSearch(item.title);
    const words = normalisePortalSearch(`${item.title} ${item.keywords}`).split(' ');
    const matches = tokens.map(token => title.includes(token) ? 6 : words.some(word => word.startsWith(token)) ? 3 : words.some(word => near(token, word)) ? 1 : 0);
    return { item, score: matches.reduce<number>((a,b) => a+b,0), matched: matches.filter(Boolean).length };
  }).filter(result => result.matched >= Math.ceil(tokens.length / 2))
    .sort((a,b) => b.matched-a.matched || b.score-a.score).slice(0, 8).map(result => result.item);
}
