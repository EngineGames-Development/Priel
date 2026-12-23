const { contextBridge, ipcRenderer } = require('electron');
const call = name => (...a) => ipcRenderer.invoke(name, ...a);
const names = ['info', 'fetch', 'load:store', 'save:store', 'save-png', 'open-file', 'cookies:get', 'cookies:set', 'clear-data', 'settings', 'allow', 'nav-index', 'active-tab', 'window:private', 'window:tor',
  'profiles', 'profile:open', 'profile:add', 'profile:rename', 'profile:remove', 'downloads', 'download:act', 'ext:list', 'ext:pick', 'ext:install', 'ext:discard', 'ext:toggle', 'ext:remove', 'ext:click',
  'vpn', 'vpn:import', 'vpn:on', 'vpn:off', 'vpn:remove', 'tor', 'tor:restart', 'tor:mode', 'update', 'update:check', 'update:auto', 'update:install',
  'pw:status', 'pw:list', 'pw:unlock', 'pw:lock', 'pw:master', 'pw:reveal', 'pw:copy', 'pw:put', 'pw:edit', 'pw:remove', 'pw:generate', 'pw:import', 'pw:export', 'pw:leaks', 'pw:fill', 'pw:save', 'shields:update', 'legal', 'permission', 'bookmarks:import', 'bookmarks:export', 'full'];
const api = {};
for (const n of names) api[n.replace(/[:-](\w)/g, (_, c) => c.toUpperCase())] = call(n);
const events = ['open-tab', 'shortcut', 'permission', 'download', 'vpn', 'tor', 'blocked', 'malware', 'ext', 'full', 'select-tab', 'close-tab', 'update', 'pw', 'pw-field', 'pw-save'];
contextBridge.exposeInMainWorld('native', { ...api, on: (name, f) => { if (events.includes(name)) ipcRenderer.on('ev:' + name, (_e, ...a) => f(...a)); } });
