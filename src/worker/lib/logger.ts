const REDACTED_WORDS = new Set([
  'password',
  'passwords',
  'pin',
  'pins',
  'token',
  'tokens',
  'secret',
  'secrets',
  'hash',
  'hashes',
  'recovery',
  'cookie',
  'cookies',
  'authorization',
  'turnstile',
  'note',
  'notes',
  'familycode',
  'familyname',
  'code',
  'codes',
  'login',
  'username',
  'displayname',
  'counterparty',
  'ip',
]);

function shouldRedactKey(key: string): boolean {
  const compact = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (REDACTED_WORDS.has(compact)) return true;
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return words.some((word) => REDACTED_WORDS.has(word));
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[Truncated]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = shouldRedactKey(k) ? '[REDACTED]' : sanitizeValue(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

type LogLevel = 'info' | 'warn' | 'error';

function emitLog(level: LogLevel, event: string, meta?: Record<string, unknown>): void {
  const safeMeta = meta ? (sanitizeValue(meta) as Record<string, unknown>) : {};
  const payload = JSON.stringify({
    level,
    event,
    timestamp: new Date().toISOString(),
    ...safeMeta,
  });

  if (level === 'error') {
    console.error(payload);
  } else if (level === 'warn') {
    console.warn(payload);
  } else {
    console.info(payload);
  }
}

export function logInfo(event: string, meta?: Record<string, unknown>): void {
  emitLog('info', event, meta);
}

export function logWarn(event: string, meta?: Record<string, unknown>): void {
  emitLog('warn', event, meta);
}

export function logError(event: string, meta?: Record<string, unknown>): void {
  emitLog('error', event, meta);
}
