// Übersetzt Filterlisten. Läuft in einem eigenen Thread (lists-worker.js), damit die Fenster dabei nicht einfrieren.
import { FiltersEngine } from '@ghostery/adblocker';

export const buildEngine = (texts, cosmetic) => FiltersEngine.parse(texts.join('\n'), { enableCompression: false, loadCosmeticFilters: cosmetic }).serialize();

/** 53-Bit-Streuwert (cyrb53). Hunderttausende Adressen brauchen so nur wenige Megabyte. */
export function hash53(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
}
export function buildHosts(text) {
  const out = new Set();
  for (const l of text.split(/\r?\n/)) { const h = l.trim().toLowerCase(); if (h && h[0] !== '#' && h.includes('.')) out.add(hash53(h)); }
  const a = Float64Array.from(out).sort();
  return new Uint8Array(a.buffer);
}
export function hasHost(sorted, host) {
  const x = hash53(host);
  let lo = 0, hi = sorted.length - 1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (sorted[m] === x) return true; if (sorted[m] < x) lo = m + 1; else hi = m - 1; }
  return false;
}
