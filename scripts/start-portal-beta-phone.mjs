import { spawnSync } from 'node:child_process';
import { existsSync, watch } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const state = join(root, 'output/portal-beta');
const outDir = join(state, 'phone-dist');
const frontendHost = '127.0.0.1';
const frontendPort = 5187;
const servePort = 8187;
const frontend = `http://${frontendHost}:${frontendPort}`;
const localApi = 'http://127.0.0.1:55321';
const windows = process.platform === 'win32';

function run(program, args, options = {}) {
  const result = spawnSync(program, args, { cwd: root, encoding: 'utf8', ...options });
  if (result.status !== 0) throw new Error(`${program} ${args[0]} failed. ${result.stderr?.trim() ?? ''}`);
  return result.stdout;
}

async function main() {
  const health = await fetch('http://127.0.0.1:5177/__bfc_local_beta').catch(() => null);
  if (!health?.ok || (await health.json()).name !== 'bfc-portal-beta') {
    throw new Error('Start BFC Portal Beta on this PC before opening the phone preview.');
  }
  const tailnet = JSON.parse(run('tailscale', ['status', '--json']));
  const host = tailnet.Self?.DNSName?.replace(/\.$/, '');
  const owner = tailnet.User?.[String(tailnet.Self?.UserID)]?.LoginName;
  if (tailnet.BackendState !== 'Running' || !host?.endsWith('.ts.net') || !owner) {
    throw new Error('Connect Tailscale on this PC first.');
  }
  const phoneUrl = `http://${host}:${servePort}`;
  const serve = JSON.parse(run('tailscale', ['serve', 'status', '--json']));
  for (const [key, site] of Object.entries(serve.Web ?? {})) {
    if (!key.endsWith(`:${servePort}`)) continue;
    if (key !== `${host}:${servePort}` || site.Handlers?.['/']?.Proxy !== frontend || serve.AllowFunnel?.[key]) {
      throw new Error('The phone port already belongs to another Tailscale service.');
    }
  }

  const config = JSON.parse(run(windows ? 'npx.cmd' : 'npx', ['--yes', 'supabase', 'status', '--workdir', 'output/portal-beta', '--output', 'json'], { shell: windows }));
  if (config.API_URL !== localApi) throw new Error('Refusing to proxy a non-beta Supabase instance.');
  for (const key of Object.keys(process.env)) if (/^VITE_|^GITHUB_PAGES$/i.test(key)) delete process.env[key];
  process.env.VITE_SUPABASE_URL = phoneUrl;
  process.env.VITE_SUPABASE_ANON_KEY = config.ANON_KEY ?? config.PUBLISHABLE_KEY;
  process.env.VITE_AUTH_REDIRECT_ORIGIN = phoneUrl;

  const base = { root, mode: 'beta', envDir: state, build: { outDir } };
  const render = () => build({
    ...base, logLevel: 'warn',
    build: { outDir, emptyOutDir: true },
    plugins: [{ name: 'phone-beta-title', transformIndexHtml: html => html.replace(/<title>[^<]*<\/title>/, '<title>Bendigo Flying Club | Phone beta</title>') }],
  });
  await render();

  const allowed = req => req.headers['tailscale-user-login'] === owner && req.headers.host === `${host}:${servePort}`;
  const server = await preview({
    ...base,
    preview: {
      host: frontendHost, port: frontendPort, strictPort: true, allowedHosts: [host],
      proxy: {
        '^/(auth|rest|storage|functions|realtime)/v1(?:/|$)': { target: localApi, changeOrigin: true, ws: true },
      },
    },
    plugins: [{
      name: 'phone-beta-access',
      configurePreviewServer(previewServer) {
        previewServer.httpServer.prependListener('upgrade', (req, socket) => {
          if (!allowed(req) || !req.url?.startsWith('/realtime/v1/')) socket.destroy();
        });
        previewServer.middlewares.use((req, res, next) => {
          if (!allowed(req)) { res.writeHead(403).end('Access is limited to the beta owner on Tailscale.'); return; }
          let path;
          try { path = decodeURIComponent(new URL(req.url, frontend).pathname); }
          catch { res.writeHead(400).end(); return; }
          if (path.startsWith('/auth/v1/') && !/^\/auth\/v1\/(?:(token|user|logout|signup|recover|verify|resend|settings|otp|health)|factors(?:\/[\da-f-]{36}(?:\/(?:challenge|verify))?)?)\/?$/i.test(path)) {
            res.writeHead(404).end();
            return;
          }
          res.setHeader('X-Robots-Tag', 'noindex');
          next();
        });
      },
    }],
  });

  try { run('tailscale', ['serve', '--bg', `--http=${servePort}`, frontend]); }
  catch (error) { server.httpServer.close(); throw error; }
  console.log(`\nPhone beta: ${phoneUrl}\nConnect your phone to Tailscale and use the same beta login.\n`);

  let debounce;
  let rebuilding = false;
  let pending = false;
  const requestBuild = () => {
    clearTimeout(debounce);
    debounce = setTimeout(async () => {
      if (rebuilding) { pending = true; return; }
      rebuilding = true;
      try { await render(); console.log('Phone beta updated. Reload on your phone.'); }
      catch (error) { console.error('Phone beta build failed:', error.message); }
      finally {
        rebuilding = false;
        if (pending) { pending = false; requestBuild(); }
      }
    }, 600);
  };
  for (const folder of ['src', 'public']) {
    const path = join(root, folder);
    if (existsSync(path)) watch(path, { recursive: true }, requestBuild);
  }
  for (const file of ['index.html', 'vite.config.ts']) watch(join(root, file), requestBuild);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
