import { parentPort, workerData } from 'node:worker_threads';
import { buildEngine, buildHosts } from './lists.js';
const { job, texts, cosmetic } = workerData;
const out = Uint8Array.from(job === 'engine' ? buildEngine(texts, cosmetic) : buildHosts(texts[0]));
parentPort.postMessage(out, [out.buffer]);
