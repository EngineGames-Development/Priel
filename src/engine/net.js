// Netzwerkregeln der Engine: URL-Auflösung, Same-Origin/CORS, Zeichensätze.
export const originOf = u => { try { const o = new URL(u); return o.protocol === 'priel:' ? 'priel://' + o.host : o.origin; } catch { return 'null'; } };

export function resolveURL(u, base) {
  try { return new URL(u, base).href; } catch { return null; }
}

/** Darf eine Seite mit Adresse `page` die Ressource `target` laden? */
export function mayLoad(page, target) {
  const t = target.split(':')[0].toLowerCase();
  if (t === 'http' || t === 'https' || t === 'data') return true;
  // Interne Seiten und lokale Dateien sind für Webseiten tabu.
  return t === page.split(':')[0].toLowerCase() && (t === 'priel' || t === 'file');
}

export function corsAllows(page, res) {
  if (originOf(page) === originOf(res.url) && originOf(page) !== 'null') return true;
  if (res.url.startsWith('data:')) return true;
  const a = res.headers['access-control-allow-origin'];
  return a === '*' || a === originOf(page);
}

export function decodeText(bytes, contentType = '') {
  let cs = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  if (!cs && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) cs = 'utf-8';
  if (!cs) {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048));
    cs = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] || /^@charset "([\w-]+)"/.exec(head)?.[1];
  }
  try { return new TextDecoder(cs || 'utf-8').decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}
