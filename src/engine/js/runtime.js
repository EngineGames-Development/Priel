// Anbindung der JavaScript-Engine (QuickJS als WASM). Seiten-Skripte sehen nur die
// Funktion __h; alle Web-APIs baut bootstrap.js innerhalb der Sandbox darauf auf.
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-singlefile-mjs-release-sync';
import { BOOTSTRAP } from './bootstrap.js';

let modulePromise;
const loadQuickJS = () => modulePromise ??= newQuickJSWASMModuleFromVariant(variant);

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

    const vm = this.vm;
    const fn = vm.newFunction('__h', (nameH, ...args) => {
      const name = vm.getString(nameH);
      const op = Object.hasOwn(ops, name) ? ops[name] : null;
      if (!op) throw new Error('Unbekannte Host-Funktion ' + name);
      const r = op(...args.map(a => vm.dump(a)));
      switch (typeof r) {
        case 'string': return vm.newString(r);
        case 'number': return vm.newNumber(r);
        case 'boolean': return r ? vm.true : vm.false;
        case 'object': return r === null ? vm.null : vm.newString(JSON.stringify(r));
        default: return vm.undefined;
      }
    });
    vm.setProp(vm.global, '__h', fn);
    fn.dispose();
    this.eval(BOOTSTRAP, 'priel:bootstrap');
  }

  /** Führt Code aus; liefert { ok, value } und meldet Fehler an die Konsole. */
  eval(code, name = 'inline', { ms = 4000, module = false, quiet = false } = {}) {
    if (this.dead) return { ok: false };
    if (this.depth === 0) this.deadline = Date.now() + ms;
    this.depth++;
    try {
      const r = this.vm.evalCode(code, name, module ? { type: 'module' } : undefined);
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
    return this.eval(`${fn}(${args.map(a => JSON.stringify(a) ?? 'undefined').join(',').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')})`, 'priel:event', { ms: 2000 }).value;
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

  setTimer(id, ms, repeat) {
    const tick = () => {
      if (!repeat) this.timers.delete(id);
      this.eval(`__timer(${id})`, 'priel:timer', { ms: 2000 });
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
    // Nicht aus einem laufenden Aufruf heraus freigeben.
    setTimeout(() => { try { this.vm.dispose(); this.rt.dispose(); } catch { /* WASM-Speicher wird mit dem Modul frei */ } }, 0);
  }
}
