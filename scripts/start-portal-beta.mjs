import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const workdir = 'output/portal-beta';
const state = join(root, workdir);
const network = 'bfc-portal-beta';
const database = `supabase_db_${network}`;
const portalUrl = 'http://127.0.0.1:5177';
const apiUrl = 'http://127.0.0.1:55321';
const windows = process.platform === 'win32';
const markerPath = '/__bfc_local_beta';
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(VITE_|SUPABASE_|GITHUB_PAGES$|XERO_|STRIPE_|BREVO_|TURNSTILE_|RESEND_)/i.test(key),
));

const run = (command, args, options = {}) => spawnSync(command, args, {
  cwd: root, env, encoding: 'utf8', maxBuffer: 24 * 1024 * 1024, ...options,
});
const cli = (...args) => run(windows ? 'npx.cmd' : 'npx', ['--yes', 'supabase', ...args, '--workdir', workdir], { shell: windows });
const docker = (...args) => run('docker', args);

// Docker Desktop can ignore the bridge's default bind address for CLI-created
// containers. Give only the beta's published ports explicit loopback bindings.
async function bindBetaPorts() {
  const names = [database, `supabase_kong_${network}`, `supabase_inbucket_${network}`];
  const inspection = docker('inspect', ...names);
  if (inspection.status !== 0) throw new Error('Unable to inspect the local beta ports.');
  const containers = JSON.parse(inspection.stdout);
  const targets = containers.filter(container => Object.values(container.NetworkSettings.Ports).flat()
    .some(binding => binding && !['127.0.0.1', '::1'].includes(binding.HostIp)));
  if (!targets.length) return;

  const endpoint = docker('context', 'inspect', '--format', '{{ (index .Endpoints "docker").Host }}').stdout.trim();
  const socketPath = endpoint.startsWith('npipe://') ? endpoint.slice(8).replaceAll('/', '\\')
    : endpoint.startsWith('unix://') ? endpoint.slice(7) : null;
  if (!socketPath) throw new Error('Use a local Docker engine to start the beta.');
  const api = (method, path, payload) => new Promise((resolve, reject) => {
    const body = payload ? JSON.stringify(payload) : undefined;
    const req = request({ socketPath, method, path, headers: body ? {
      'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body),
    } : undefined }, res => {
      res.resume();
      res.on('end', () => res.statusCode < 300 ? resolve() : reject(new Error(`Docker ${method} returned ${res.statusCode}.`)));
    });
    req.on('error', reject);
    req.end(body);
  });

  for (const container of targets) {
    const name = container.Name.slice(1);
    if (!names.includes(name) || !container.NetworkSettings.Networks[network]) throw new Error('Unexpected beta container.');
    const backup = `${name}_before_loopback`;
    const aliases = container.NetworkSettings.Networks[network].Aliases;
    const portBindings = Object.fromEntries(Object.entries(container.HostConfig.PortBindings)
      .map(([port, bindings]) => [port, bindings.map(binding => ({ ...binding, HostIp: '127.0.0.1' }))]));
    const stopped = docker('stop', name);
    if (stopped.status !== 0) throw new Error('Could not stop the beta container for local port setup.');
    const renamed = docker('rename', name, backup);
    if (renamed.status !== 0) throw new Error('Could not reserve the beta container for rollback.');
    try {
      await api('POST', `/containers/create?name=${name}`, {
        ...container.Config,
        HostConfig: { ...container.HostConfig, PortBindings: portBindings },
        NetworkingConfig: { EndpointsConfig: { [network]: { Aliases: aliases } } },
      });
      if (docker('start', name).status !== 0) throw new Error('Could not start the beta container with loopback ports.');
      const bounds = docker('port', name).stdout;
      if (!bounds || bounds.split(/\r?\n/).filter(Boolean).some(line => !line.includes(' -> 127.0.0.1:'))) {
        throw new Error('Beta port was not bound to localhost.');
      }
      docker('rm', backup); // Omit -v to retain the database volume.
    } catch (error) {
      docker('rm', '-f', name);
      // Retain the original stopped so a failed setup leaves no exposed beta port.
      docker('rename', backup, name);
      throw error;
    }
  }
  // Refresh database connections after replacing the database container.
  const services = docker('ps', '--format', '{{.Names}}', '--filter', `network=${network}`).stdout.trim().split(/\r?\n/);
  const restart = services.filter(name => name.endsWith(`_${network}`) && !names.includes(name));
  if (restart.length && docker('restart', ...restart).status !== 0) throw new Error('Could not refresh beta service connections.');
  for (let i = 0; i < 25; i++) {
    try { if ((await fetch(`${apiUrl}/auth/v1/health`)).status < 500) return; } catch { /* Still starting. */ }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error('The local beta API did not come back after port setup.');
}

function configureLocalProject() {
  const migrations = join(state, 'supabase/migrations');
  mkdirSync(migrations, { recursive: true });
  writeFileSync(join(state, 'supabase/config.toml'), `project_id = "${network}"

[api]
port = 55321

[db]
port = 55322
shadow_port = 55320
major_version = 17

[db.seed]
enabled = false

[studio]
enabled = false

[inbucket]
enabled = true
port = 55324

[auth]
site_url = "${portalUrl}"
additional_redirect_urls = ["${portalUrl}/**"]

[edge_runtime]
enabled = true
policy = "oneshot"

${readFileSync(join(root, 'supabase/config.toml'), 'utf8')}`);

  const dataOnlyMigrations = new Set([
    '20260810133000_reconcile_2026_27_paid_members.sql',
    '20260816002451_attach_paid_memberships_to_provisioned_profiles.sql',
  ]);
  const source = join(root, 'supabase/migrations');
  for (const name of readdirSync(source).filter(name => /^\d{14}_.+\.sql$/.test(name))) {
    // Historical production-only URLs and reconciliation must stay out of the beta.
    let sql = dataOnlyMigrations.has(name) ? 'select 1;\n' : readFileSync(join(source, name), 'utf8');
    sql = sql.replace(/https:\/\/[a-z0-9]{20}\.supabase\.co/g, 'http://127.0.0.1:1');
    // Historic release assertions assumed grants already reconciled on production.
    // Keep every GRANT/REVOKE. Skip standalone historical drift assertions in this replay.
    sql = sql.replace(/^\s*select private\.assert_function_permission_manifest\(\);\s*$/gim, '\n');
    if (name === '20260930090000_cross_country_flight_test.sql') {
      const end = sql.indexOf('on conflict');
      sql = sql.slice(0, end).replace(/'[0-9a-f-]{36}'(?=\)\s*$)/gm, 'null') + sql.slice(end);
    }
    // This trigger depends on the change-requests table created later on the same day.
    const localName = name.startsWith('20260816003202_') ? name.replace('20260816003202', '20260816090001') : name;
    writeFileSync(join(migrations, localName), sql);
  }
  cpSync(join(root, 'supabase/functions'), join(state, 'supabase/functions'), {
    recursive: true, filter: path => !path.split(/[\\/]/).at(-1).startsWith('.'),
  });
}

function executeBetaSql(sql) {
  const result = run('docker', ['exec', '-i', database, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], {
    input: `set bfc.portal_beta = 'enabled';\n${sql}`,
  });
  if (result.status !== 0) throw new Error(result.stderr.trim() || 'Local beta database command failed.');
}

async function seedBeta(apiKey, serviceKey) {
  const loginsPath = join(state, 'Beta logins.txt');
  let password;
  try { password = readFileSync(loginsPath, 'utf8').match(/^Password: (.+)$/m)?.[1]?.trim(); } catch { /* First run. */ }
  password ||= randomBytes(18).toString('base64url') + '!9';
  const roles = { admin: 'Beta Administrator', instructor: 'Beta Instructor', student: 'Beta Student', pilot: 'Beta Pilot' };
  const headers = { apikey: apiKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };
  const listing = await fetch(`${apiUrl}/auth/v1/admin/users?per_page=100`, { headers });
  if (!listing.ok) throw new Error(`Could not read local beta accounts (${listing.status}).`);
  const { users } = await listing.json();
  for (const [role, name] of Object.entries(roles)) {
    const email = `${role}@bfc-beta.test`;
    let user = users.find(item => item.email === email);
    if (!user) {
      const response = await fetch(`${apiUrl}/auth/v1/admin/users`, {
        method: 'POST', headers, body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { name } }),
      });
      if (!response.ok) throw new Error(`Could not create the local ${role} account (${response.status}).`);
      user = await response.json();
    }
    if (!/^[\da-f-]{36}$/i.test(user.id)) throw new Error('Invalid local account ID.');
    executeBetaSql(`insert into public.users (id, email, name, role) values ('${user.id}', '${email}', '${name}', '${role}')
      on conflict (id) do update set role = excluded.role;`);
  }
  writeFileSync(loginsPath, `Bendigo Flying Club Beta\n${portalUrl}\n\nPassword: ${password}\n\n${Object.keys(roles).map(role => `${role}@bfc-beta.test`).join('\n')}\n\nSet up two-factor authentication on first staff login. All users and activity are local test data.\n`);
  executeBetaSql(readFileSync(join(root, 'scripts/portal-beta-seed.sql'), 'utf8'));
}

async function main() {
  try {
    const running = await fetch(`${portalUrl}${markerPath}`);
    if (running.ok && (await running.json()).name === network) {
      openBeta();
      return;
    }
  } catch { /* No beta frontend is listening yet. */ }
  if (docker('info', '--format', '{{.ServerVersion}}').status !== 0) {
    console.log('Starting Docker Desktop…');
    if (!windows || docker('desktop', 'start', '--timeout', '90').status !== 0) throw new Error('Start Docker Desktop and run npm run beta again.');
  }
  configureLocalProject();
  if (docker('network', 'inspect', network).status !== 0 && docker('network', 'create', '-o', 'com.docker.network.bridge.host_binding_ipv4=127.0.0.1', network).status !== 0) {
    throw new Error('Could not create the local beta network.');
  }
  console.log('Starting the local beta database. The first run can take a few minutes.');
  const started = cli('start', '--network-id', network, '-x', 'studio,logflare,vector,imgproxy');
  if (started.status !== 0) {
    const error = (started.stderr || started.stdout).split('\n').filter(line => /ERROR:|failed|Error:/i.test(line)).at(-1);
    throw new Error(error?.trim() || 'The local Supabase stack did not start.');
  }
  await bindBetaPorts();
  const status = cli('status', '--output', 'json');
  if (status.status !== 0) throw new Error('Could not read local Supabase status.');
  const config = JSON.parse(status.stdout);
  if (config.API_URL !== apiUrl) throw new Error('Refusing to use a non-beta Supabase endpoint.');
  if (docker('inspect', '--format', '{{.State.Running}}', database).stdout.trim() !== 'true') throw new Error('The dedicated beta database is not running.');
  const migrated = cli('db', 'push', '--local', '--yes');
  if (migrated.status !== 0) throw new Error((migrated.stderr || migrated.stdout).split('\n').filter(line => /ERROR:|failed|Error:/i.test(line)).at(-1)?.trim() || 'Could not apply local beta migrations.');
  await seedBeta(config.ANON_KEY ?? config.PUBLISHABLE_KEY, config.SERVICE_ROLE_KEY ?? config.SECRET_KEY);

  for (const key of Object.keys(process.env)) if (/^VITE_|^GITHUB_PAGES$/i.test(key)) delete process.env[key];
  process.env.VITE_SUPABASE_URL = apiUrl;
  process.env.VITE_SUPABASE_ANON_KEY = config.ANON_KEY ?? config.PUBLISHABLE_KEY;
  process.env.VITE_AUTH_REDIRECT_ORIGIN = portalUrl;
  const server = await createServer({
    root, mode: 'beta', envDir: state,
    server: { host: '127.0.0.1', port: 5177, strictPort: true },
    plugins: [{
      name: 'local-portal-beta',
      configureServer(server) {
        server.middlewares.use(markerPath, (_request, response) => {
          response.setHeader('Content-Type', 'application/json');
          response.end(JSON.stringify({ name: network }));
        });
      },
      transformIndexHtml: html => html.replace(/<title>[^<]*<\/title>/, '<title>Bendigo Flying Club | Local beta</title>'),
    }],
  });
  await server.listen();
  console.log(`\nPortal beta: ${portalUrl}\nTest logins: ${join(state, 'Beta logins.txt')}\n`);
  openBeta();
}

function openBeta() {
  if (windows && !process.env.BFC_BETA_NO_OPEN) {
    spawn('explorer.exe', [portalUrl], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
