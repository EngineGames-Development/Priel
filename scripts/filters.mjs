// Übersetzt die mitgelieferten Listen vorab, damit der erste Start schnell ist.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildEngine, buildHosts } from '../src/main/lists.js';
const dir = path.resolve(import.meta.dirname, '../vendor/filters'), read = n => readFileSync(path.join(dir, n + '.txt'), 'utf8');
writeFileSync(path.join(dir, 'ads.engine'), buildEngine([read('easylist'), read('easylistgermany')], true));
writeFileSync(path.join(dir, 'trackers.engine'), buildEngine([read('easyprivacy')], false));
const p = buildHosts(read('phishing'));
writeFileSync(path.join(dir, 'phishing.bin'), p);
console.log('Phishing-Adressen:', p.length / 8);
