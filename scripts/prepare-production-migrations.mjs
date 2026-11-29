import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dbUrl = process.env.SUPABASE_DB_URL;
const runnerTemp = process.env.RUNNER_TEMP;
if (!dbUrl || !runnerTemp) throw new Error('Production database credentials and runner temporary directory are required.');
if (process.env.SUPABASE_PROJECT_REF !== 'kcfjnpngnouyvcuvfleu') throw new Error('Unexpected production database project.');

const source = join(root, 'supabase');
const aliases = JSON.parse(readFileSync(join(root, 'config/production-migration-aliases.json'), 'utf8'));
const files = readdirSync(join(source, 'migrations')).filter(name => /^\d{14}_.+\.sql$/.test(name));
const query = "select version||'|'||md5(regexp_replace(coalesce(array_to_string(statements,E'\\n'),''),'[[:space:];]+','','g')) from supabase_migrations.schema_migrations order by version";
const history = spawnSync('psql', ['-X', '-At', '-v', 'ON_ERROR_STOP=1', '-d', dbUrl, '-c', query], { encoding: 'utf8' });
if (history.status !== 0 || !history.stdout.trim()) throw new Error('Could not read production migration history.');
const applied = new Map(history.stdout.trim().split(/\r?\n/).map(line => line.split('|')));

for (const [file, alias] of Object.entries(aliases)) {
  if (!files.includes(file) || applied.get(alias.version) !== alias.digest) {
    throw new Error('Reviewed production migration history differs for ' + file);
  }
  const sql = readFileSync(join(source, 'migrations', file), 'utf8').replace(/\r\n/g, '\n');
  if (createHash('sha256').update(sql).digest('hex') !== alias.sourceSha256) {
    throw new Error('An already applied migration was edited. Write a new migration for ' + file);
  }
}
const staged = files.map(file => {
  const version = aliases[file]?.version ?? file.slice(0, 14);
  return { file, version, target: version + file.slice(14) };
});
const versions = new Set(staged.map(item => item.version));
if (versions.size !== staged.length) throw new Error('Duplicate staged migration version.');
const unknown = [...applied.keys()].filter(version => !versions.has(version));
if (unknown.length > 0) throw new Error('Review unrepresented production migrations: ' + unknown.join(', '));

const target = join(runnerTemp, 'bfc-production-db', 'supabase');
mkdirSync(join(target, 'migrations'), { recursive: true });
copyFileSync(join(source, 'config.toml'), join(target, 'config.toml'));
for (const item of staged) copyFileSync(join(source, 'migrations', item.file), join(target, 'migrations', item.target));
console.log('Pending production migrations:');
for (const item of staged.filter(item => !applied.has(item.version))) console.log(item.target);
