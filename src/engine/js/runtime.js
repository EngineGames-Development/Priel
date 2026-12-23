// Anbindung der JavaScript-Engine (QuickJS als WASM). Seiten-Skripte sehen nur die
// Funktion __h; alle Web-APIs baut bootstrap.js innerhalb der Sandbox darauf auf.
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-singlefile-mjs-release-sync';
import { BOOTSTRAP } from './bootstrap.js';

// Jede Seite bekommt ein eigenes QuickJS mit eigenem Speicher (rund 10 ms). So trennt WASM die Seiten voneinander,
// und beim Verlassen verschwindet alles auf einmal, ohne einzeln aufgeräumt zu werden.
const loadQuickJS = () => newQuickJSWASMModuleFromVariant(variant);

// Häufige Aufrufe mit festen Argumenttypen: spart das Nachfragen des Typs (n Zahl, s Text, b Ja/Nein, * beliebig, r Bytes).
const SIG = { parent: 'n', children: 'nb', child: 'nn', sibling: 'nnb', connected: 'n', contains: 'nn', text: 'n', setText: 'ns', insert: 'nnn', remove: 'n', clone: 'nb', create: 'ns', attr: 'ns', html: 'nb', setHtml: 'ns', query: 'nsb', matches: 'ns', byId: 'ns', rect: 'n', path: 'nb', timer: 'nnb', clearTimer: 'n', customs: 'n', canvas: 's', putImage: 'nrnnnn', decode: 'rsb', digest: 'nsr', b64: 'r', setAttr: 'ns' };
// Diese Funktionen liefern Bytes zurück.
const BYTES = new Set(['getImage', 'bodyBytes', 'encode', 'unb64']);

/** import(…) mit beliebiger Adresse: die Seite lädt das Modul erst, deshalb läuft der Aufruf über den Host. */
export function dynamicImports(code, base, bases) {
  if (!code.includes('import(')) return code;
  // Nummer statt Adresse: die Stelle kann auch in einem Text stehen, Anführungszeichen würden ihn zerreißen.
  let no = bases.indexOf(base);
  if (no < 0) no = bases.push(base) - 1;
  return code.replace(/(^|[^.\w$'"`])import\((?!\s*\))/g, (all, c, at) => {
    // Folgt auf die Klammer ein Block, ist es eine Methode, die import heißt.
    let d = 0, i = at + all.length - 1;
    for (const end = Math.min(code.length, i + 3000); i < end; i++) { if (code[i] === '(') d++; else if (code[i] === ')' && --d === 0) break; }
    return /^\)\s*\{/.test(code.slice(i, i + 20)) ? all : `${c}__import(${no},`;
  });
}

export class JSRuntime {
  /** ops: { name: (...args) => primitiver Wert }, onError(text) */
  static async create(ops, onError, modules) {
    const q = await loadQuickJS();
    return new JSRuntime(q, ops, onError, modules);
  }

  constructor(q, ops, onError, modules) {
    this.onError = onError;
    this.rt = q.newRuntime();
    this.rt.setMemoryLimit(256 * 1024 * 1024);
    this.rt.setMaxStackSize(1024 * 1024);
    this.deadline = 0;
    this.depth = 0;
    this.rt.setInterruptHandler(() => Date.now() > this.deadline);
    // Module sind beim Ausführen schon geladen, QuickJS fragt sie synchron ab.
    if (modules) this.rt.setModuleLoader(url => modules.source(url) ?? { error: new Error('Modul nicht geladen: ' + url) }, (base, spec) => modules.resolve(spec, base) ?? { error: new Error('Modulname nicht auflösbar: ' + spec) });
    this.vm = this.rt.newContext();
    this.timers = new Map();
    this.dead = false;
    this.bases = []; // je Seite, damit keine die Adressen einer anderen erfährt

    const vm = this.vm;
    const names = Object.keys(ops), list = names.map(n => ops[n]), sigs = names.map(n => SIG[n] || '');
    // Direkter Weg an den allgemeinen Hüllen der Bibliothek vorbei: Seiten rufen das zehntausendfach auf.
    const { ffi, module, memory } = vm, ctx = vm.ctx.value;
    const str = p => memory.consumeJSCharPointer(ffi.QTS_GetString(ctx, p));
    const read = (p, t) => {
      if (t === 'n') return ffi.QTS_GetFloat64(ctx, p);
      if (t === 's') return str(p);
      if (t === 'b') return ffi.QTS_GetFloat64(ctx, p) === 1;
      if (t === 'r') return null; // Bytes: unten über die Bibliothek
      switch (memory.consumeHeapCharPointer(ffi.QTS_Typeof(ctx, p))) {
        case 'number': return ffi.QTS_GetFloat64(ctx, p);
        case 'string': return str(p);
        case 'boolean': return ffi.QTS_GetFloat64(ctx, p) === 1;
        case 'undefined': return undefined;
        default: return null;
      }
    };
    const text = s => {
      const n = module.lengthBytesUTF8(s) + 1, p = module._malloc(n);
      module.stringToUTF8(s, p, n);
      try { return ffi.QTS_NewString(ctx, p); } finally { module._free(p); }
    };
    const constant = p => ffi.QTS_DupValuePointer(ctx, p);
    const result = r => {
      switch (typeof r) {
        case 'string': return text(r);
        case 'number': return ffi.QTS_NewFloat64(ctx, r);
        case 'boolean': return constant(r ? ffi.QTS_GetTrue() : ffi.QTS_GetFalse());
        case 'object': return r === null ? constant(ffi.QTS_GetNull()) : text(JSON.stringify(r));
        default: return 0;
      }
    };
    // Aufrufe mit Bytes laufen über den allgemeinen Weg.
    const fn = vm.newFunction('__h', (opH, ...args) => {
      const i = vm.getNumber(opH), sig = sigs[i];
      const r = list[i](...args.map((h, k) => sig[k] === 'r' ? vm.getArrayBuffer(h).consume(l => l.value.slice()) : vm.dump(h)));
      if (r instanceof ArrayBuffer) return vm.newArrayBuffer(r);
      return r === undefined ? undefined : r === null ? vm.null : typeof r === 'string' ? vm.newString(r) : typeof r === 'number' ? vm.newNumber(r) : typeof r === 'boolean' ? (r ? vm.true : vm.false) : vm.newString(JSON.stringify(r));
    });
    const slow = new Set(names.map((n, i) => BYTES.has(n) || sigs[i].includes('r') ? i : -1)), hooks = vm.cToHostCallbacks, general = hooks.callFunction;
    hooks.callFunction = (c, self, argc, argv, id) => {
      const i = argc ? ffi.QTS_GetFloat64(ctx, ffi.QTS_ArgvGetJSValueConstPointer(argv, 0)) : NaN;
      if (slow.has(i) && i >= 0) return general(c, self, argc, argv, id);
      try {
        if (i === -1) return text(JSON.stringify(names));
        const op = list[i], sig = sigs[i];
        if (!op) throw new Error('Unbekannte Host-Funktion');
        const args = [];
        for (let k = 1; k < argc; k++) args.push(read(ffi.QTS_ArgvGetJSValueConstPointer(argv, k), sig[k - 1]));
        return result(op(...args));
      } catch (e) {
        return vm.newError({ name: 'Error', message: e.message }).consume(h => ffi.QTS_Throw(ctx, h.value));
      }
    };
    vm.setProp(vm.global, '__h', fn);
    fn.dispose();
    this.eval(BOOTSTRAP, 'priel:bootstrap');
  }

  /** Führt Code aus; liefert { ok, value } und meldet Fehler an die Konsole. */
  eval(code, name = 'inline', { ms = 8000, module = false, quiet = false } = {}) {
    if (this.dead) return { ok: false };
    if (this.depth === 0) this.deadline = Date.now() + ms;
    this.depth++;
    try {
      const r = this.vm.evalCode(dynamicImports(code, name, this.bases), name, module ? { type: 'module' } : undefined);
      if (r.error) return this.fail(r.error, quiet);
      if (module) {
        this.drain();
        const st = r.value.alive && this.vm.typeof(r.value) === 'object' ? this.vm.getPromiseState(r.value) : null;
        if (st?.type === 'rejected') { r.value.dispose(); return this.fail(st.error, quiet); }
        if (st?.type === 'fulfilled' && !st.notAPromise) st.value.dispose();
        r.value.dispose();
        return { ok: true };
      }
      // Nur primitive Werte übernehmen: dump() gibt Promise-Handles selbst frei.
      const kind = this.vm.typeof(r.value);
      const value = kind === 'object' || kind === 'function' ? undefined : this.vm.dump(r.value);
      r.value.dispose();
      return { ok: true, value };
    } finally {
      this.depth--;
      if (this.depth === 0) this.drain();
    }
  }

  /** Ruft eine globale Funktion der Sandbox mit JSON-fähigen Argumenten auf. */
  call(fn, ...args) {
    return this.eval(`${fn}(${args.map(a => JSON.stringify(a) ?? 'undefined').join(',').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')})`, 'priel:event', { ms: 4000 }).value;
  }

  drain() {
    for (let i = 0; i < 1000 && !this.dead && this.rt.hasPendingJob(); i++) {
      const r = this.rt.executePendingJobs(100);
      if (r.error) this.fail(r.error);
      else if (r.value === 0) break;
    }
  }

  fail(handle, quiet) {
    let e = this.vm.dump(handle);
    handle.dispose();
    const message = e && typeof e === 'object' ? `${e.name || 'Error'}: ${e.message}` : String(e);
    const text = /interrupted/.test(message) ? 'Skript abgebrochen: Zeitlimit überschritten' : message + (e?.stack ? '\n' + String(e.stack).trimEnd() : '');
    if (!quiet) this.onError(text);
    return { ok: false, error: text };
  }

  /** Zeitgeber für den nächsten Augenblick laufen gesammelt, ohne die Mindestwartezeit des Browsers. */
  setTimer(id, ms, repeat) {
    const tick = () => {
      if (!repeat) this.timers.delete(id);
      this.eval(`__timer(${id})`, 'priel:timer', { ms: 4000 });
    };
    this.timers.set(id, repeat ? [setInterval(tick, Math.max(10, ms)), clearInterval] : [setTimeout(tick, ms), clearTimeout]);
  }

  clearTimer(id) {
    const t = this.timers.get(id);
    if (!t) return;
    const [handle, clear] = t; // ohne this aufrufen, sonst "Illegal invocation" im Browser
    clear(handle);
    this.timers.delete(id);
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    for (const id of [...this.timers.keys()]) this.clearTimer(id);
    // Den Speicher gibt der Browser frei, sobald niemand mehr auf die Instanz zeigt. Ein laufender Aufruf darf noch zu Ende gehen.
    this.deadline = 0;
    setTimeout(() => { this.vm = this.rt = null; }, 0);
  }
}
