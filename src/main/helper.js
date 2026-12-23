// Startet mitgelieferte Programme in einem eigenen Thread. Virenscanner halten den ersten Start eines Programms
// oft viele Sekunden an, und solange steht der Thread, der es startet. Das darf nie der Hauptprozess sein.
import { Worker } from 'node:worker_threads';
import { EventEmitter } from 'node:events';
import path from 'node:path';

export class Helper extends EventEmitter {
  pid = 0; done = false; dying = false;
  constructor(exe, args) {
    super();
    const end = (name, v) => { if (this.done) return; this.done = true; if (name === 'error' && !this.listenerCount('error')) name = 'exit'; this.emit(name, v); };
    this.worker = new Worker(new URL('./helper-worker.js', import.meta.url), { workerData: { exe, args, cwd: path.dirname(exe) } });
    this.worker.on('message', m => {
      if (m.pid) { this.pid = m.pid; if (this.dying) this.kill(); }
      if (m.data) this.emit('data', m.data);
      if (m.error) end('error', new Error(m.error));
      if ('exit' in m) end('exit', m.exit);
    }).on('error', e => end('error', e)).on('exit', () => end('exit', null));
    this.worker.unref();
  }
  /** Direkt über die Prozessnummer, damit es auch beim Beenden des Browsers noch wirkt. */
  kill() { this.dying = true; if (this.done) return; if (this.pid) try { process.kill(this.pid); } catch { /* schon beendet */ } }
}
