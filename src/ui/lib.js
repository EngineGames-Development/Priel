// Kleine Helfer: DOM-Bau, Symbole, Favicons, Menü, Dialog.
export const $ = s => document.querySelector(s);

/** el('div.klasse#id', { onclick, … }, kinder…) – Text wird nie als HTML gelesen. */
export function el(spec, props = {}, ...kids) {
  const [, tag, id, cls] = /^([\w-]+)(?:#([\w-]+))?((?:\.[\w-]+)*)$/.exec(spec);
  const e = document.createElement(tag);
  if (id) e.id = id;
  if (cls) e.className = cls.slice(1).replaceAll('.', ' ');
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k in e && typeof v !== 'string') e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return e;
}

const PATHS = {
  logo: 'M5 3c9 1 9 6 4 9s-4 8 6 9M12 3c6 2 7 6 3 9s-3 6 4 8',
  star4: 'M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4z',
  clover: 'M12 4a3 3 0 0 1 3 3v2h2a3 3 0 0 1 0 6h-2v2a3 3 0 0 1-6 0v-2H7a3 3 0 0 1 0-6h2V7a3 3 0 0 1 3-3z',
  heart: 'M12 20S4 15 4 9.2A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 8 2.2C20 15 12 20 12 20z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5V12l3 2',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18',
  back: 'M15 5l-7 7 7 7', fwd: 'M9 5l7 7-7 7',
  reload: 'M20 12a8 8 0 1 1-2.4-5.7L20 8.500M20 4v4.500h-4.500', stop: 'M6 6l12 12M18 6L6 18',
  camera: 'M4 8h3.500l1.500-2.500h6L16.500 8H20v11H4zM12 10.500a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  code: 'M9 7l-5 5 5 5M15 7l5 5-5 5', search: 'M11 4.500a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zM16 16l4 4',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7', grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  shield: 'M12 3l7.500 2.800v5.700c0 4.600-3 8-7.500 9.500-4.500-1.500-7.500-4.900-7.500-9.500V5.800z', down: 'M12 4v11M7 10.500l5 5 5-5M5 20h14', gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2.100 2.100M16.300 16.300l2.100 2.100M18.400 5.600l-2.100 2.100M7.700 16.300l-2.100 2.100',
  lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3', warn: 'M12 4l9 16H3zM12 10v5M12 17.500h.01', puzzle: 'M5 8h4a2.500 2.500 0 1 1 5 0h5v4a2.500 2.500 0 1 0 0 5v3H5z', pause: 'M9 6v12M15 6v12', play: 'M8 5l11 7-11 7z', folder: 'M3 6h6l2 2h10v11H3z',
  key: 'M8 11a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM11 12.200l8-8M15.500 7.700l3 3',
  pick: 'M5 4l5 14 2-6 6-2zM13 13l6 6', edit: 'M4 20l1-4L16 5l3 3L8 19z',
};

export function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'i');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', PATHS[name]);
  if (name === 'more') p.setAttribute('stroke-width', '3');
  s.append(p);
  return s;
}

export const hostOf = u => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return ''; } };
const HUES = ['#5b3dff', '#0f8f86', '#c2611a', '#b53a6a', '#2f6fd0', '#6d7a1e', '#8a43c4', '#b8443c'];

export function favicon(url, title, src) {
  if (url.startsWith('priel://')) return el('span.fav', {}, icon(url.startsWith('priel://start') ? 'grid' : url.startsWith('priel://settings') ? 'gear' : 'logo'));
  if (src) return el('span.fav', {}, el('img', { src, alt: '' }));
  const h = hostOf(url);
  let n = 0;
  for (const c of h) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  const f = el('span.fav', {}, (title || h || '?').trim()[0]?.toUpperCase() || '?');
  f.style.background = HUES[n % HUES.length];
  return f;
}

let menuClose = null;
/** items: [{ label, hint, run, disabled } | '-'] */
export function menu(x, y, items, width) {
  menuClose?.();
  const m = $('#menu');
  m.replaceChildren(...items.map(i => i === '-' ? el('hr') : el('button', { disabled: !!i.disabled, onclick: () => { menuClose(); i.run?.(); } }, el('span', {}, i.label), i.hint ? el('span', {}, i.hint) : null)));
  m.style.minWidth = width ? width + 'px' : '';
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 6)) + 'px';
  m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 6)) + 'px';
  const back = document.activeElement;
  const away = e => { if (!m.contains(e.target)) menuClose(); };
  const key = e => {
    const b = [...m.querySelectorAll('button:not(:disabled)')], i = b.indexOf(document.activeElement);
    if (e.key === 'Escape') menuClose();
    else if (e.key === 'ArrowDown') b[(i + 1) % b.length]?.focus();
    else if (e.key === 'ArrowUp') b.at(i - 1)?.focus();
    else if (e.key !== 'Enter') return;
    if (e.key !== 'Enter') e.preventDefault();
    e.stopPropagation();
  };
  menuClose = () => { m.hidden = true; removeEventListener('pointerdown', away, true); removeEventListener('blur', menuClose); removeEventListener('keydown', key, true); menuClose = null; back?.focus?.(); };
  addEventListener('pointerdown', away, true);
  addEventListener('blur', menuClose);
  addEventListener('keydown', key, true);
}

/** fields: [{ name, label, value, type }]; check(werte) liefert Fehlertext oder nichts. */
/** Ein Feld vom Typ password wird unverändert übernommen, alle anderen ohne Leerzeichen am Rand. */
export function ask({ title, text, fields = [], ok = 'Speichern', cancel = 'Abbrechen', check }) {
  return new Promise(done => {
    const d = $('#dlg'), err = el('div.err', { role: 'alert' });
    const inputs = fields.map(f => el('input', { name: f.name, value: f.value ?? '', type: f.type || 'text', spellcheck: 'false' }));
    let result = null;
    const form = el('form', { onsubmit: e => {
      e.preventDefault();
      const v = Object.fromEntries(inputs.map(i => [i.name, i.type === 'password' ? i.value : i.value.trim()]));
      const m = check?.(v);
      if (m) { err.textContent = m; return; }
      result = v;
      d.close();
    } }, el('h2', {}, title), text ? el('p', {}, text) : null, fields.map((f, i) => el('label', {}, f.label, inputs[i])), fields.length ? err : null,
    el('footer', {}, cancel ? el('button', { type: 'button', onclick: () => d.close() }, cancel) : null, el('button.main', {}, ok)));
    d.replaceChildren(form);
    d.onclose = () => done(result);
    d.showModal();
    (inputs[0] || form.querySelector('.main')).focus();
    inputs[0]?.select();
  });
}
