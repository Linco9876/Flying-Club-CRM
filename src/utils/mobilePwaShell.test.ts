import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('authenticated portal keeps an app-style mobile shell', () => {
  const header = source('src/components/Layout/Header.tsx');
  const sidebar = source('src/components/Layout/Sidebar.tsx');

  assert.match(header, /app-header-safe-area/);
  assert.match(header, /aria-label="Open profile"/);
  assert.match(header, /lg:block"\s+title="Logout"/);
  assert.match(sidebar, /aria-label="Primary navigation"/);
  assert.match(sidebar, /app-mobile-bottom-nav/);
  assert.match(sidebar, /app-mobile-drawer/);
  assert.match(sidebar, /app-drawer-bottom-safe-area/);
  assert.match(sidebar, /Sign out/);
});

test('mobile foundations preserve safe areas, touch sizing, sheets and readable forms', () => {
  const css = source('src/index.css');

  assert.match(css, /env\(safe-area-inset-bottom/);
  assert.match(css, /\.portal-app-shell button/);
  assert.match(css, /min-height: 2\.75rem/);
  assert.match(css, /font-size: 1rem/);
  assert.match(css, /:has\(> \[class\*='max-w-'\]\)/);
  assert.match(css, /\.mobile-card-table/);
  assert.match(css, /overscroll-behavior-y: contain/);
});

test('screen height utilities follow the scaled viewport at every breakpoint', () => {
  const css = source('src/index.css');
  const tailwind = source('tailwind.config.js');

  assert.match(css, /--portal-viewport-height: calc\(100vh \/ var\(--portal-scale\)\)/);
  assert.match(css, /--portal-viewport-height: calc\(100dvh \/ var\(--portal-scale\)\)/);
  assert.match(tailwind, /screenHeight = 'var\(--portal-viewport-height\)'/);
  for (const property of ['height', 'minHeight', 'maxHeight']) {
    assert.match(tailwind, new RegExp(property + ': \\{ screen: screenHeight, dvh: screenHeight \\}'));
  }
});

test('high-use mobile panels use phone-native navigation patterns', () => {
  const notifications = source('src/components/Layout/NotificationBell.tsx');
  const bookingActions = source('src/components/Bookings/BookingActionMenu.tsx');
  const settings = source('src/components/Settings/SettingsDashboard.tsx');

  assert.match(notifications, /notification-mobile-panel/);
  assert.match(notifications, /h-\[min\(calc\(var\(--portal-viewport-height\)\*0\.82\),44rem\)\]/);
  assert.match(bookingActions, /booking-action-menu/);
  assert.match(bookingActions, /booking-action-backdrop/);
  assert.match(settings, /settings-section-switcher/);
  assert.match(settings, /mobile-settings-save-bar/);
});

test('calendar filters stay compact and balanced on desktop', () => {
  const calendar = source('src/components/Calendar/Calendar.tsx');
  const filters = source('src/components/Calendar/DesktopCalendarFilterBar.tsx');

  assert.match(filters, /calendar-filter-trigger[^"\n]*md:flex-none/);
  assert.match(filters, /aria-label="Filter sections"/);
  assert.match(filters, /desktop-calendar-filter-dialog[^"\n]*md:max-w-xl/);
  assert.match(filters, /overflow-y-auto/);
  assert.match(calendar, /Hide all-day unavailable/);
});

test('both installable apps relaunch existing windows and Duty Clock remains keyboard-safe', () => {
  const portalManifest = JSON.parse(source('public/manifest.webmanifest'));
  const dutyManifest = JSON.parse(source('apps/duty-clock/public/manifest.webmanifest'));
  const portalServiceWorker = source('public/sw.js');
  const portalHtml = source('index.html');
  const responseHeaders = source('public/_headers');
  const dutyLogin = source('apps/duty-clock/src/components/LoginScreen.tsx');
  const startDuty = source('apps/duty-clock/src/components/StartDutyModal.tsx');

  assert.equal(portalManifest.display, 'standalone');
  assert.equal(portalManifest.launch_handler.client_mode, 'navigate-existing');
  assert.equal(dutyManifest.display, 'standalone');
  assert.equal(dutyManifest.launch_handler.client_mode, 'navigate-existing');
  assert.match(portalServiceWorker, /bfc-portal-shell-v\d+/);
  assert.match(portalServiceWorker, /fetch\(request, \{ cache: 'no-store' \}\)/);
  assert.match(portalHtml, /viewport-fit=cover/);
  assert.match(dutyLogin, /<ScrollView/);
  assert.match(dutyLogin, /keyboardShouldPersistTaps="handled"/);
  assert.match(dutyLogin, /<form/);
  assert.doesNotMatch(responseHeaders, /ambient-light-sensor/);
  assert.match(startDuty, /score: \{ width: 44, height: 44/);
});
