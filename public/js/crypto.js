// End-to-end encryption helpers (AES-256-GCM via Web Crypto).
// The room key lives only in the URL fragment (#key), which browsers never send to servers.
const enc = new TextEncoder();
const dec = new TextDecoder();

const toB64 = (buf) => {
  const b = new Uint8Array(buf); let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
const toUrl = (b64) => b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromUrl = (s) => s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);

export async function generateKey() {
  const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  return toUrl(toB64(await crypto.subtle.exportKey('raw', k)));
}

export const importKey = (str) =>
  crypto.subtle.importKey('raw', fromB64(fromUrl(str)), 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function encryptBytes(key, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return out;
}

export async function decryptBytes(key, bytes) {
  const b = new Uint8Array(bytes);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, key, b.slice(12)));
}

export async function encryptJSON(key, obj) {
  return toB64(await encryptBytes(key, enc.encode(JSON.stringify(obj))));
}

export async function decryptJSON(key, str) {
  return JSON.parse(dec.decode(await decryptBytes(key, fromB64(str))));
}
