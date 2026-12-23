// <canvas> 2D: Die Sandbox zeichnet Befehle auf, hier laufen sie auf einer echten Zeichenfläche.
// Nur bekannte Namen werden ausgeführt; Bilder fremder Herkunft sperren das Auslesen.

const PROPS = new Set(['fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin', 'miterLimit', 'lineDashOffset', 'font', 'textAlign', 'textBaseline', 'direction', 'letterSpacing', 'wordSpacing', 'fontKerning', 'globalAlpha', 'globalCompositeOperation', 'shadowColor', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY', 'imageSmoothingEnabled', 'imageSmoothingQuality', 'filter']);
const METHODS = new Set(['save', 'restore', 'reset', 'scale', 'rotate', 'translate', 'transform', 'setTransform', 'resetTransform', 'clearRect', 'fillRect', 'strokeRect', 'beginPath', 'closePath', 'moveTo', 'lineTo', 'bezierCurveTo', 'quadraticCurveTo', 'arc', 'arcTo', 'ellipse', 'rect', 'roundRect', 'fill', 'stroke', 'clip', 'fillText', 'strokeText', 'drawImage', 'setLineDash']);
const PATH = new Set(['closePath', 'moveTo', 'lineTo', 'bezierCurveTo', 'quadraticCurveTo', 'arc', 'arcTo', 'ellipse', 'rect', 'roundRect']);
const MAX = 8192, BUDGET = 64e6;

const sizeOf = el => ['width', 'height'].map((k, i) => { const v = parseInt(el.get(k)); return Math.min(MAX, v >= 0 ? v : [300, 150][i]); });

export class Canvases {
  constructor(page) { this.page = page; this.used = 0; this.fills = new Map(); }

  surface(el) {
    if (el._canvas !== undefined) return el._canvas;
    const [w, h] = sizeOf(el);
    if (!this.page.host.createCanvas || this.used + w * h > BUDGET) return el._canvas = null;
    this.used += w * h;
    el._canvas = this.page.host.createCanvas(w, h);
    el._g = el._canvas.getContext('2d', { willReadFrequently: false });
    return el._canvas;
  }

  /** width/height gesetzt: Fläche leeren und anpassen. */
  resize(el) {
    if (!el._canvas) return;
    const [w, h] = sizeOf(el);
    this.used += w * h - el._canvas.width * el._canvas.height;
    el._canvas.width = w; el._canvas.height = h;
    el._tainted = false;
  }

  source(ref) {
    const n = this.page.ids.get(ref?.n);
    if (n?.tag === 'canvas') return { img: this.surface(n), tainted: n._tainted };
    if (n?.tag === 'img') { const i = this.page.images.get(n._imgUrl); return { img: i?.img, tainted: !!i && !i.clean }; }
    return {};
  }

  path(p) {
    const out = new Path2D();
    for (const [m, ...a] of p.p) {
      if (m === 'svg') out.addPath(new Path2D(String(a[0])));
      else if (m === 'add') out.addPath(this.path(a[0]), a[1] ? new DOMMatrix(a[1]) : undefined);
      else if (PATH.has(m)) out[m](...a);
    }
    return out;
  }

  /** Farbe, Verlauf oder Muster. */
  style(el, v) {
    if (typeof v !== 'object' || !v) return v;
    const g = el._g;
    if (v.img) { const s = this.source(v.img); if (s.tainted) el._tainted = true; return s.img ? g.createPattern(s.img, v.rep || 'repeat') : 'transparent'; }
    const key = JSON.stringify(v);
    let f = this.fills.get(key);
    if (!f) {
      f = v.g[0] === 'linear' ? g.createLinearGradient(...v.g[1]) : v.g[0] === 'conic' ? g.createConicGradient(...v.g[1]) : g.createRadialGradient(...v.g[1]);
      for (const [at, c] of v.g[2]) try { f.addColorStop(at, c); } catch { /* ungültige Farbe */ }
      if (this.fills.size > 500) this.fills.clear();
      this.fills.set(key, f);
    }
    return f;
  }

  font(f) {
    for (const [name, alias] of this.page.fonts) f = f.replace(new RegExp(`(["']?)\\b${name.replace(/[^\w -]/g, '.')}\\b\\1`, 'i'), `"${alias}"`);
    return f;
  }

  run(cmds) {
    const touched = new Set();
    for (const [id, name, ...a] of cmds) {
      const el = this.page.ids.get(id);
      if (!el || !this.surface(el)) continue;
      const g = el._g;
      touched.add(el);
      try {
        if (name[0] === '=') {
          const p = name.slice(1);
          if (!PROPS.has(p)) continue;
          if (p === 'fillStyle' || p === 'strokeStyle') g[p] = this.style(el, a[0]);
          else if (p === 'font') g.font = this.font(String(a[0]));
          else if (p !== 'filter' || !/url/i.test(a[0])) g[p] = a[0];
        } else if (METHODS.has(name)) {
          if (name === 'drawImage') {
            const s = this.source(a[0]);
            if (!s.img?.width) continue;
            if (s.tainted) el._tainted = true;
            g.drawImage(s.img, ...a.slice(1));
          } else g[name](...a.map(x => x?.p ? this.path(x) : x));
        }
      } catch { /* ungültige Argumente: wie im Standard ohne Wirkung */ }
    }
    if (touched.size) this.page.host.onUpdate('scroll');
  }

  read(el, x, y, w, h) {
    if (!this.surface(el)) return null;
    if (el._tainted) throw new Error('SecurityError: Die Zeichenfläche enthält Bilder fremder Herkunft');
    return el._g.getImageData(x, y, Math.min(w, MAX), Math.min(h, MAX)).data.slice().buffer;
  }

  write(el, bytes, w, h, x, y) {
    if (!this.surface(el)) return;
    el._g.putImageData(new ImageData(new Uint8ClampedArray(bytes), w, h), x, y);
    this.page.host.onUpdate('scroll');
  }

  url(el, type, q) {
    if (!this.surface(el)) return 'data:,';
    if (el._tainted) throw new Error('SecurityError: Die Zeichenfläche enthält Bilder fremder Herkunft');
    return el._canvas.toDataURL(type || 'image/png', q ?? undefined);
  }

  hit(el, kind, path, x, y, rule) {
    if (!this.surface(el)) return false;
    const a = path ? [this.path(path), x, y] : [x, y];
    return kind === 'stroke' ? el._g.isPointInStroke(...a) : el._g.isPointInPath(...a, rule || 'nonzero');
  }
}
