// Automatic cleanup: a launchd job that erases only what debris marks as recommended ("pick"). Off until you turn it on.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION, h, run, read, fmt, tilde, ago, diskFree, loadConfig, saveConfig, LOG } from './system.mjs';
import { S, scan, sum } from './scan.mjs';
import { erase, log, lock } from './erase.mjs';

const LABEL = 'dev.debris.auto';
const PLIST = h('Library/LaunchAgents', LABEL + '.plist');
const APP = h('Library/Application Support/debris/app');
const target = () => `gui/${process.getuid()}`;
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const rules = (c) => [
  `installed packages and build caches (node_modules, .next, .turbo, .venv, Pods and similar) of projects without changes for ${c.idleDays} days (git worktrees: ${c.worktreeIdleDays} days)`,
  'old VS Code, Cursor and Windsurf extension versions',
  'Homebrew and Google updater downloads',
  'Docker build cache unused for 7 days',
  'logs and crash reports older than 30 days',
];
export const NEVER = 'Never: anything in use, code, .env files, worktrees, Docker images or volumes, simulators, Trash or personal files.';

// A stable copy, so the schedule keeps working after npx or an uninstall of the package folder.
function installCopy() {
  const src = path.dirname(fileURLToPath(import.meta.url));
  if (path.resolve(src) === path.join(APP, 'src')) return;
  fs.rmSync(APP + '.new', { recursive: true, force: true });
  fs.mkdirSync(APP + '.new', { recursive: true });
  fs.cpSync(src, path.join(APP + '.new', 'src'), { recursive: true });
  fs.copyFileSync(path.join(src, '..', 'package.json'), path.join(APP + '.new', 'package.json'));
  fs.rmSync(APP, { recursive: true, force: true });
  fs.renameSync(APP + '.new', APP);
}
// Homebrew keeps node in a folder named after its version. Use the stable link when it is the same program.
function runtime() {
  for (const d of (process.env.PATH || '').split(':')) for (const n of ['node', 'bun']) { const p = path.join(d, n); try { if (path.isAbsolute(p) && !/\/(bun-node|fnm_multishells)/.test(p) && fs.realpathSync(p) === fs.realpathSync(process.execPath)) return p; } catch {} }
  return process.execPath;
}
export function plist({ every, at }) {
  const days = every === 'week' ? '\n    <key>Weekday</key><integer>1</integer>' : '';
  const PATH = [...new Set([...(process.env.PATH || '').split(':'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].filter((d) => path.isAbsolute(d)))].join(':');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array>${[runtime(), path.join(APP, 'src/cli.mjs'), 'auto', 'run'].map((a) => `<string>${xml(a)}</string>`).join('')}</array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${xml(PATH)}</string><key>LANG</key><string>en_US.UTF-8</string></dict>
  <key>StartCalendarInterval</key><dict>${days}
    <key>Hour</key><integer>${at}</integer><key>Minute</key><integer>30</integer>
  </dict>
  <key>ProcessType</key><string>Background</string>
  <key>LowPriorityIO</key><true/>
  <key>StandardErrorPath</key><string>${xml(h('Library/Logs/debris-auto-error.log'))}</string>
</dict></plist>
`;
}
export async function autoOn({ every = 'day', at = 12, below = null } = {}) {
  if (!['day', 'week'].includes(every)) throw new Error('Choose --daily or --weekly.');
  if (!Number.isInteger(at) || at < 0 || at > 23) throw new Error('--at takes an hour from 0 to 23.');
  if (below != null && !(below > 0)) throw new Error('--below takes a number of GB, such as 50.');
  const c = loadConfig();
  installCopy();
  fs.mkdirSync(path.dirname(PLIST), { recursive: true });
  fs.writeFileSync(PLIST, plist({ every, at }));
  await run('launchctl', ['bootout', `${target()}/${LABEL}`], { timeout: 15000 });
  let r = await run('launchctl', ['bootstrap', target(), PLIST], { timeout: 15000 });
  if (r.code !== 0) { await new Promise((ok) => setTimeout(ok, 1500)); r = await run('launchctl', ['bootstrap', target(), PLIST], { timeout: 15000 }); } // bootout can still be finishing
  if (r.code !== 0) { fs.rmSync(PLIST, { force: true }); saveConfig({ ...c, auto: null }); throw new Error('macOS did not accept the schedule: ' + (r.err.trim() || 'unknown reason')); }
  saveConfig({ ...c, auto: { every, at, below } });
}
export async function autoOff() {
  await run('launchctl', ['bootout', `${target()}/${LABEL}`], { timeout: 15000 });
  fs.rmSync(PLIST, { force: true }); fs.rmSync(APP, { recursive: true, force: true });
  saveConfig({ ...loadConfig(), auto: null });
}
export const describe = (a) => (a ? `${a.every === 'week' ? 'every Monday' : 'every day'} at ${a.at}:30${a.below ? `, if less than ${a.below} GB is free` : ''}` : 'off');
export async function autoStatus() {
  const c = loadConfig(), loaded = (await run('launchctl', ['print', `${target()}/${LABEL}`], { timeout: 15000 })).code === 0;
  const lines = [`Automatic cleanup: ${describe(c.auto)}`];
  if (!c.auto && loaded) lines.push('macOS still has the daily job, but it erases nothing while this is off. Remove it with "debris auto off".');
  if (c.auto && !loaded) lines.push('But macOS has no such job loaded. Turn it on again with "debris auto on".');
  const prog = /<array><string>([^<]+)</.exec(read(PLIST))?.[1];
  if (c.auto && prog && !fs.existsSync(prog)) lines.push(`But ${prog} no longer exists. Turn it on again with "debris auto on".`);
  if (c.lastAuto) lines.push(`Last run: ${ago(Date.parse(c.lastAuto.at))}. ${c.lastAuto.text}`);
  lines.push(`Log: ${tilde(LOG)}`);
  return lines.join('\n');
}
const newer = (a, b) => { const [x, y] = [a, b].map((v) => v.split(/[.-]/).map(Number)); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
// After an update, the schedule should use the new rules too.
export function refreshCopy() {
  try { if (loadConfig().auto && fs.existsSync(APP) && newer(VERSION, JSON.parse(read(path.join(APP, 'package.json'))).version)) installCopy(); } catch {}
}
export async function autoRun({ dry = false } = {}) {
  const c = loadConfig(), before = await diskFree();
  const done = (text) => { if (!dry) saveConfig({ ...loadConfig(), lastAuto: { at: new Date().toISOString(), text } }); console.log(text); return text; };
  if (!dry && !c.auto) { console.log('Automatic cleanup is off, so nothing was erased. See "debris auto on".'); return; }
  if (!dry && c.auto.below && !before.total) return done('Could not measure free space, so nothing was erased.');
  if (!dry && c.auto.below && before.free >= c.auto.below * 1e9) return done(`Nothing to do: ${fmt(before.free)} is free.`);
  if (!dry && !lock()) { console.log('debris is already running, so this run was skipped.'); return; }
  await scan({ auto: true });
  const list = S.items.filter((i) => i.level === 'pick').sort((a, b) => (b.size || 0) - (a.size || 0));
  if (dry) { for (const i of list) console.log(`${fmt(i.size).padStart(9)}  ${i.name}  ${i.info || ''}`); return done(`Would erase ${list.length} item${list.length === 1 ? '' : 's'}, up to ${fmt(sum(list))}.`); }
  let ok = 0, bad = 0;
  for (const i of list) { log(i, null, 'starting, automatic'); let e; try { e = await erase(i); } catch (x) { e = x.message; } log(i, e, 'erased automatically'); if (e) bad++; else ok++; }
  const freed = Math.max(0, (await diskFree()).free - before.free);
  const warn = S.notes.filter((n) => /Your settings protect/.test(n)).join(' ');
  const text = done(`Erased ${ok} item${ok === 1 ? '' : 's'}${bad ? `, kept ${bad}` : ''}. About ${fmt(freed)} freed.${warn ? ' ' + warn : ''}`);
  if (freed > 100e6) await run('osascript', ['-e', 'on run argv', '-e', 'display notification (item 1 of argv) with title "debris"', '-e', 'end run', '--', text], { timeout: 10000 });
}
