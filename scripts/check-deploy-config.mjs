import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const failures = [];
const warnings = [];

function stripJsonc(source) {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 1;
      continue;
    }
    out += ch;
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

const wranglerPath = path.join(root, 'wrangler.jsonc');
if (!fs.existsSync(wranglerPath)) {
  failures.push('wrangler.jsonc not found');
} else {
  const config = JSON.parse(stripJsonc(fs.readFileSync(wranglerPath, 'utf8')));
  const main = typeof config.main === 'string' ? config.main : '';
  if (!main || !fs.existsSync(path.join(root, main))) {
    failures.push('wrangler.jsonc main entry is missing: ' + (main || '(not set)'));
  }
  const databases = Array.isArray(config.d1_databases) ? config.d1_databases : [];
  if (databases.length === 0) {
    failures.push('wrangler.jsonc has no d1_databases entry');
  }
  for (const database of databases) {
    if (!database || !database.binding) {
      failures.push('D1 database binding is missing');
      continue;
    }
    const id = typeof database.database_id === 'string' ? database.database_id : '';
    if (!id || /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(id)) {
      failures.push(`D1 database_id for ${database.binding} is still the placeholder; set the real Cloudflare D1 id`);
    }
  }
  const vars = config.vars && typeof config.vars === 'object' ? config.vars : {};
  if (String(vars.TURNSTILE_BYPASS_IN_TEST ?? '').toLowerCase() === 'true') {
    failures.push('TURNSTILE_BYPASS_IN_TEST must not be enabled in wrangler.jsonc production vars');
  }
}

function readEnvFile(file) {
  const map = {};
  if (!fs.existsSync(file)) return map;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    map[key] = value;
  }
  return map;
}
const env = { ...readEnvFile(path.join(root, '.env')), ...readEnvFile(path.join(root, '.env.local')), ...readEnvFile(path.join(root, '.env.production')), ...readEnvFile(path.join(root, '.env.production.local')), ...process.env };
if (!env.VITE_TURNSTILE_SITE_KEY || env.VITE_TURNSTILE_SITE_KEY.trim().length === 0) {
  failures.push('VITE_TURNSTILE_SITE_KEY is not set; Turnstile would not be rendered in the production client');
}

console.log('Deployment configuration checks:');
if (warnings.length > 0) {
  for (const warning of warnings) console.warn('WARN: ' + warning);
}
if (failures.length > 0) {
  for (const failure of failures) console.error('FAIL: ' + failure);
  console.error('Reminders: run `wrangler d1 migrations apply oilaviy-gazna-db --remote`, `wrangler secret put TURNSTILE_SECRET_KEY`, and keep TURNSTILE_BYPASS_IN_TEST unset in production.');
  process.exit(1);
}
console.log('  wrangler.jsonc D1 binding and main entry: OK');
console.log('  VITE_TURNSTILE_SITE_KEY: OK');
console.log('Reminder: verify `wrangler secret list` contains TURNSTILE_SECRET_KEY and apply remote D1 migrations before deploying.');