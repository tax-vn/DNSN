import * as db from '../db/indexedDb';
import { EncryptedSecretBlob } from '../types/inventory';

const PBKDF2_ITERATIONS = 200000;
const DEVICE_KEY_META_KEY = 'gdtDeviceVaultKey';
const DEVICE_CRED_PREFIX = 'gdtLocalCred:';

interface DeviceEncryptedRecord {
  version: 1;
  username: string;
  ivB64: string;
  ciphertextB64: string;
  updatedAt: string;
}

export function isWebCryptoAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.crypto !== 'undefined' &&
    typeof window.crypto.subtle !== 'undefined'
  );
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function deriveKeyFromPin(pin: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(pin),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypts a sensitive credential with a user-chosen PIN using PBKDF2-SHA256 + AES-256-GCM.
 * Safe to store in IndexedDB and export into portable JSON backup files.
 */
export async function encryptSecretWithPin(plaintext: string, pin: string): Promise<EncryptedSecretBlob> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Trình duyệt hiện tại không hỗ trợ mã hóa bảo mật (yêu cầu HTTPS hoặc localhost).');
  }
  const trimmedPin = pin.trim();
  if (trimmedPin.length < 4) {
    throw new Error('Mã PIN bảo vệ bản sao lưu phải có ít nhất 4 ký tự.');
  }

  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKeyFromPin(trimmedPin, salt, PBKDF2_ITERATIONS);
  const encoded = new TextEncoder().encode(plaintext);

  const cipherBuf = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    encoded
  );

  return {
    version: 1,
    alg: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(cipherBuf)),
  };
}

/**
 * Decrypts a PIN-protected credential blob (used when restoring backups on a new computer or unlocking).
 */
export async function decryptSecretWithPin(blob: EncryptedSecretBlob, pin: string): Promise<string> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Trình duyệt hiện tại không hỗ trợ giải mã bảo mật (yêu cầu HTTPS hoặc localhost).');
  }
  if (!blob || blob.alg !== 'AES-GCM' || !blob.saltB64 || !blob.ivB64 || !blob.ciphertextB64) {
    throw new Error('Dữ liệu mật khẩu đã lưu không hợp lệ hoặc bị hỏng.');
  }
  const trimmedPin = pin.trim();
  if (!trimmedPin) {
    throw new Error('Vui lòng nhập mã PIN bảo vệ để mở khóa.');
  }

  try {
    const salt = base64ToBytes(blob.saltB64);
    const iv = base64ToBytes(blob.ivB64);
    const ciphertext = base64ToBytes(blob.ciphertextB64);
    const iterations = typeof blob.iterations === 'number' && blob.iterations >= 100000 ? blob.iterations : PBKDF2_ITERATIONS;
    const key = await deriveKeyFromPin(trimmedPin, salt, iterations);

    const plainBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(ciphertext)
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    throw new Error('Mã PIN không chính xác. Vui lòng kiểm tra lại mã PIN bảo vệ bản sao lưu.');
  }
}

/**
 * Returns (or creates) a browser-local non-extractable AES-256-GCM CryptoKey stored only in IndexedDB.
 * This key cannot be read as raw bytes by JS and is NEVER included in exported JSON backup files.
 */
async function getOrCreateLocalDeviceKey(): Promise<CryptoKey> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Trình duyệt không hỗ trợ Web Crypto API.');
  }
  const existing = await db.getAppMeta<CryptoKey>(DEVICE_KEY_META_KEY);
  if (existing && typeof existing === 'object' && 'type' in existing) {
    return existing;
  }

  const key = await window.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false, // non-extractable
    ['encrypt', 'decrypt']
  );
  await db.setAppMeta(DEVICE_KEY_META_KEY, key);
  return key;
}

/**
 * Stores a device-bound encrypted copy for instant auto-fill on this computer only (never exported in JSON backups).
 */
export async function saveLocalDevicePassword(
  companyId: string,
  username: string,
  plaintextPassword: string
): Promise<void> {
  if (!isWebCryptoAvailable()) return;
  const key = await getOrCreateLocalDeviceKey();
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintextPassword);

  const cipherBuf = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    encoded
  );

  const record: DeviceEncryptedRecord = {
    version: 1,
    username: username.trim(),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(cipherBuf)),
    updatedAt: new Date().toISOString(),
  };

  await db.setAppMeta(`${DEVICE_CRED_PREFIX}${companyId}`, record);
}

/**
 * Loads and decrypts the device-bound copy for automatic fill on the current computer.
 */
export async function loadLocalDevicePassword(
  companyId: string
): Promise<{ username: string; password: string } | null> {
  if (!isWebCryptoAvailable()) return null;
  const record = await db.getAppMeta<DeviceEncryptedRecord>(`${DEVICE_CRED_PREFIX}${companyId}`);
  if (!record || !record.ivB64 || !record.ciphertextB64) return null;

  const key = await db.getAppMeta<CryptoKey>(DEVICE_KEY_META_KEY);
  if (!key || typeof key !== 'object' || !('type' in key)) return null;

  try {
    const iv = base64ToBytes(record.ivB64);
    const ciphertext = base64ToBytes(record.ciphertextB64);
    const plainBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(ciphertext)
    );
    return {
      username: record.username,
      password: new TextDecoder().decode(plainBuf),
    };
  } catch {
    return null;
  }
}

export async function clearLocalDevicePassword(companyId: string): Promise<void> {
  await db.deleteAppMeta(`${DEVICE_CRED_PREFIX}${companyId}`);
}
