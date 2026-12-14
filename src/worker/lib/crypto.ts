const PBKDF2_SCHEME = 'pbkdf2_sha256';
const SHA256_SCHEME = 'sha256';
const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const DERIVED_KEY_BITS = 256;
const DERIVED_KEY_BYTES = DERIVED_KEY_BITS / 8;

// 32 unambiguous uppercase characters (excludes 0, O, 1, I) so modulo 32 has zero bias.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const textEncoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const buffer = new ArrayBuffer(hex.length / 2);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function constantTimeEqual(
  a: Uint8Array<ArrayBuffer>,
  b: Uint8Array<ArrayBuffer>,
): boolean {
  if (a.byteLength !== b.byteLength) {
    return false;
  }
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (left: BufferSource, right: BufferSource) => boolean;
  };
  if (typeof subtle.timingSafeEqual === 'function') {
    return subtle.timingSafeEqual(a, b);
  }
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePbkdf2Bits(
  secret: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    DERIVED_KEY_BITS,
  );
  return new Uint8Array(derived);
}

/**
 * Hash a password, PIN, or recovery code using Web Crypto PBKDF2-SHA256
 * at 100,000 iterations with a unique 16-byte random salt.
 */
export async function hashSecret(secret: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(SALT_BYTES)));
  const derived = await derivePbkdf2Bits(secret, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_SCHEME}$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(derived)}`;
}

/** Verify a secret against a stored PBKDF2-SHA256 hash using constant-time comparison. */
export async function verifySecret(secret: string, stored: string): Promise<boolean> {
  if (typeof secret !== 'string' || typeof stored !== 'string') {
    return false;
  }
  const parts = stored.split('$');
  if (parts.length !== 4) {
    return false;
  }
  const [scheme, iterStr, saltHex, expectedHex] = parts;
  if (scheme !== PBKDF2_SCHEME) {
    return false;
  }
  const iterations = Number(iterStr);
  if (
    !Number.isInteger(iterations) ||
    iterations < PBKDF2_ITERATIONS ||
    iterations > 1_000_000
  ) {
    return false;
  }
  const salt = hexToBytes(saltHex);
  const expected = hexToBytes(expectedHex);
  if (!salt || !expected || salt.byteLength !== SALT_BYTES || expected.byteLength !== DERIVED_KEY_BYTES) {
    return false;
  }
  const derived = await derivePbkdf2Bits(secret, salt, iterations);
  return constantTimeEqual(derived, expected);
}

/** Compute lowercase hex SHA-256 digest of a UTF-8 string. */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(value));
  return bytesToHex(new Uint8Array(digest));
}

/** Generate a cryptographically random URL-safe opaque token. */
export function generateOpaqueToken(byteLength = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return bytesToBase64Url(bytes);
}

function randomCodeFromAlphabet(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let code = '';
  for (let i = 0; i < length; i++) {
    code += CODE_ALPHABET[bytes[i] & 31];
  }
  return code;
}

/** Generate a 6-character unambiguous uppercase family code (excluding 0/O/1/I). */
export function generateFamilyCode(): string {
  return randomCodeFromAlphabet(6);
}

/** Generate single-use 80-bit CSPRNG owner recovery codes formatted as XXXX-XXXX-XXXX-XXXX. */
export function generateRecoveryCodes(count = 6): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    codes.push(
      `${randomCodeFromAlphabet(4)}-${randomCodeFromAlphabet(4)}-${randomCodeFromAlphabet(4)}-${randomCodeFromAlphabet(4)}`,
    );
  }
  return codes;
}

/** Normalize user-entered recovery codes (case-insensitive, ignoring spaces and hyphens). */
export function normalizeRecoveryCode(code: string): string {
  return code.trim().toUpperCase().replace(/[\s-]+/g, '');
}

async function digestSaltedRecoveryCode(
  salt: Uint8Array<ArrayBuffer>,
  normalizedCode: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const codeBytes = textEncoder.encode(normalizedCode);
  const combined = new Uint8Array(new ArrayBuffer(salt.byteLength + codeBytes.byteLength));
  combined.set(salt, 0);
  combined.set(codeBytes, salt.byteLength);
  const digest = await crypto.subtle.digest('SHA-256', combined);
  return new Uint8Array(digest);
}

/**
 * Hash an 80-bit CSPRNG recovery code using salted SHA-256 (`sha256$<saltHex>$<hashHex>`)
 * so registration and regeneration stay well within Cloudflare's 10ms CPU limit.
 */
export async function hashRecoveryCode(code: string): Promise<string> {
  const normalized = normalizeRecoveryCode(code);
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(SALT_BYTES)));
  const digest = await digestSaltedRecoveryCode(salt, normalized);
  return `${SHA256_SCHEME}$${bytesToHex(salt)}$${bytesToHex(digest)}`;
}

/** Verify a recovery code against a stored salted SHA-256 hash using constant-time comparison. */
export async function verifyRecoveryCode(code: string, stored: string): Promise<boolean> {
  if (typeof code !== 'string' || typeof stored !== 'string') {
    return false;
  }
  const normalized = normalizeRecoveryCode(code);
  if (normalized.length === 0) {
    return false;
  }
  const parts = stored.split('$');
  if (parts.length !== 3) {
    return false;
  }
  const [scheme, saltHex, expectedHex] = parts;
  if (scheme !== SHA256_SCHEME) {
    return false;
  }
  const salt = hexToBytes(saltHex);
  const expected = hexToBytes(expectedHex);
  if (
    !salt ||
    !expected ||
    salt.byteLength !== SALT_BYTES ||
    expected.byteLength !== DERIVED_KEY_BYTES
  ) {
    return false;
  }
  const digest = await digestSaltedRecoveryCode(salt, normalized);
  return constantTimeEqual(digest, expected);
}
