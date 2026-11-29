import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const portalBuildId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

// https://vitejs.dev/config/
export default defineConfig({
  define: { __PORTAL_BUILD_ID__: JSON.stringify(portalBuildId) },
  plugins: [react(), {
    name: 'portal-build-version',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ buildId: portalBuildId }) });
    },
  }],
  base: process.env.GITHUB_PAGES === 'true' ? '/Flying-Club-CRM/' : '/',
  server: {
    // BrowserStack Local maps physical-device traffic through this fixed host.
    // Keep the development allowlist narrow rather than accepting arbitrary hosts.
    allowedHosts: ['bs-local.com'],
  },
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
});
