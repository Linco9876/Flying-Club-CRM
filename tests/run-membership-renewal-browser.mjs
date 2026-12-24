// Local synthetic data only. No requests outside the temporary Vite server.
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import verify from './membership-renewal-browser.js';

const cacheDir = await mkdtemp(join(tmpdir(), 'bfc-renewal-qa-'));
const server = await createServer({
  configFile: false,
  envDir: false,
  cacheDir,
  define: {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://renewals.invalid'),
    'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('fixture'),
  },
  optimizeDeps: { include: ['lucide-react', 'react', 'react-dom/client', '@supabase/supabase-js'] },
  server: { host: '127.0.0.1', port: 5187, hmr: false },
});
let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  for (const size of [{ width: 1360, height: 880 }, { width: 375, height: 812 }, { width: 320, height: 680 }]) {
    const mobile = size.width < 600;
    const page = await browser.newPage({
      viewport: size,
      isMobile: mobile,
      hasTouch: mobile,
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route(
      '**/*',
      (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    await verify(page, origin);
    if (errors.length) throw Error(errors.join('\n'));
    await page.close();
    console.log('Passed at ' + size.width + 'px');
  }
} finally {
  await browser?.close();
  await server.close();
  await rm(cacheDir, { recursive: true, force: true });
}
