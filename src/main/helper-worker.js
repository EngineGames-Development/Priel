import { parentPort, workerData } from 'node:worker_threads';
import { spawn } from 'node:child_process';
const c = spawn(workerData.exe, workerData.args, { cwd: workerData.cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
const say = m => parentPort.postMessage(m);
if (c.pid) say({ pid: c.pid });
for (const s of [c.stdout, c.stderr]) s.on('data', b => say({ data: b.toString() }));
c.on('error', e => { say({ error: e.message }); parentPort.close(); });
c.on('exit', code => { say({ exit: code }); parentPort.close(); });
parentPort.on('message', () => c.kill());
