import crypto from 'node:crypto';

function parseKeyHex(keyHex: string): Buffer {
  if (!/^[0-9a-fA-F]{64}$/.test(keyHex)) {
    throw new Error('ENCRYPTION_KEY must be a 64-character hex string (32 bytes)');
  }
  return Buffer.from(keyHex, 'hex');
}

/**
 * Encrypts a UTF-8 plaintext secret using AES-256-GCM with a random 12-byte IV.
 * Output format: `<ivHex>:<authTagHex>:<ciphertextHex>`.
 */
export function encryptSecret(plaintext: string, keyHex: string): string {
  const key = parseKeyHex(keyHex);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypts a payload produced by `encryptSecret` using AES-256-GCM.
 */
export function decryptSecret(payload: string, keyHex: string): string {
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted payload');
  }
  const [ivHex, tagHex, dataHex] = parts;
  if (!ivHex || !tagHex || dataHex === undefined) {
    throw new Error('Malformed encrypted payload');
  }
  const key = parseKeyHex(keyHex);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

/**
 * Validates an HTTP Authorization Bearer token against `expectedSecret`
 * using constant-time comparison over SHA-256 digests.
 */
export function verifyBearerToken(
  authHeader: string | null,
  expectedSecret: string | undefined
): boolean {
  const trimmedExpected = expectedSecret?.trim();
  if (!authHeader || !trimmedExpected) return false;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;

  const providedHash = crypto.createHash('sha256').update(match[1].trim()).digest();
  const expectedHash = crypto.createHash('sha256').update(trimmedExpected).digest();
  return crypto.timingSafeEqual(providedHash, expectedHash);
}
