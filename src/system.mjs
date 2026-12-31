// Small helpers for talking to macOS. Nothing in this file deletes anything.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// The spelling that is really on disk. macOS ignores case, so ~/projects may be ~/Projects.
export const real = (p) => fs.realpathSync.native(p);
export const HOME = real(process.env.HOME || os.homedir());
export const h = (...p) => path.join(HOME, ...p);
export const DAY = 86400000;
export const LOG = h('Library', 'Logs', 'debris.log');
export const CONFIG = h('.config', 'debris', 'config.json');
export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

export const children = new Set();
for (const k of Object.keys(process.env)) if (/^GIT_/.test(k)) delete process.env[k]; // an exported GIT_DIR would point every git check at the wrong repo
export function run(cmd, args, { timeout = 60000, env } = {}) {
  return new Promise((res) => {
    let out = '', err = '', done = false, t, p;
    const end = (code, cut = false) => { if (!done) { done = true; clearTimeout(t); children.delete(p); res({ code, out, err, cut }); } };
    try { p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: env ? { ...process.env, ...env } : process.env }); }
    catch (e) { return res({ code: 127, out, err: String(e) }); }
    children.add(p);
    if (timeout) t = setTimeout(() => { err += '\ntimed out'; p.kill('SIGKILL'); }, timeout);
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => { if (err.length < 20000) err += d; });
    p.on('error', (e) => { err += e.message; end(127); });
    p.on('close', (c, sig) => end(c ?? 1, !!sig));
  });
}
export const git = (dir, ...a) => run('git', ['--no-optional-locks', '-C', dir, ...a]);
export const lst = (p) => { try { return fs.lstatSync(p); } catch { return null; } };
export const isDir = (p) => !!lst(p)?.isDirectory(); // false for symlinks, on purpose
export const ls = async (p) => { try { return await fsp.readdir(p, { withFileTypes: true }); } catch { return []; } };
export const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
// Folder names compared the way macOS does: case and accent spelling do not matter.
export const fold = (p) => p.normalize('NFC').toLowerCase();
export const inside = (p, dir) => { const a = fold(p), b = fold(dir); return a === b || a.startsWith(b.endsWith('/') ? b : b + '/'); };
export const same = (a, b) => fold(a) === fold(b);
export const tilde = (p) => (inside(p, HOME) ? '~' + p.slice(HOME.length) : p);
export const idleDays = (ms) => Math.max(0, Math.floor((Date.now() - ms) / DAY));
export const ago = (ms) => { const d = idleDays(ms); return d < 1 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`; };
export function fmt(b) {
  if (b == null) return '?';
  for (const [u, n] of [['GB', 1e9], ['MB', 1e6], ['KB', 1e3]]) if (b >= n) return (b / n).toFixed(b / n >= 100 || u === 'KB' ? 0 : 1) + ' ' + u;
  return b + ' B';
}
export function parseSize(s) {
  const m = /([\d.]+)\s*([kKMGT]?)i?B?/.exec(s || '');
  return m ? Math.round(+m[1] * { '': 1, k: 1e3, K: 1e3, M: 1e6, G: 1e9, T: 1e12 }[m[2]]) : 0;
}
export async function du(p) {
  const m = /^\s*(\d+)/.exec((await run('du', ['-sk', p], { timeout: 600000 })).out);
  return m ? +m[1] * 1024 : null;
}
export async function diskFree() {
  const f = ((await run('df', ['-kP', HOME], { timeout: 10000 })).out.trim().split('\n')[1] || '').trim().split(/\s+/);
  return { total: +f[1] * 1024 || 0, free: +f[3] * 1024 || 0 };
}
export function pool(n) {
  let active = 0; const q = [];
  const next = () => { while (active < n && q.length) { active++; const [f, r] = q.shift(); f().catch(() => {}).finally(() => { active--; r(); next(); }); } };
  return (f) => new Promise((r) => { q.push([f, r]); next(); });
}
export const clean = (s) => String(s).normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u0300-\u036f\ufe00-\ufe0f\ufeff]/g, '?');
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\u{1f000}-\u{3ffff}]/u;
export const cw = (ch) => (WIDE.test(ch) ? 2 : 1); // terminal columns one character takes
export const wid = (s) => { let n = 0; for (const ch of s) n += cw(ch); return n; };

// ── What is in use right now. If macOS cannot tell us, everything counts as possibly in use.
export const live = { ok: false, at: 0, files: [], apps: [], procs: [], cmds: [], open: new Set() };
const unescape = (s) => (s.includes('\\x') ? Buffer.from(s.replace(/\\x([0-9a-f]{2})|([^\\]+|\\)/gi, (_, x, t) => (x ? String.fromCharCode(parseInt(x, 16)) : Buffer.from(t).toString('latin1'))), 'latin1').toString('utf8') : s);
export async function refreshLive(maxAge = 0) {
  if (live.at && Date.now() - live.at < maxAge) return;
  const [a, b, c] = await Promise.all([
    run('lsof', ['-nPw', '-u', String(process.getuid()), '-Fpcn'], { timeout: 45000, env: { LC_ALL: 'en_US.UTF-8' } }),
    run('ps', ['-axo', 'comm='], { timeout: 10000 }),
    run('ps', ['-axww', '-o', 'pid=,args='], { timeout: 10000 }),
  ]);
  const mine = new Set([process.pid, ...[...children].map((c) => c.pid)]);
  let pid = 0, name = '', self = false; const files = [];
  for (const l of a.out.split('\n')) {
    if (l[0] === 'p') { pid = +l.slice(1); if (pid === process.pid) self = true; }
    else if (l[0] === 'c') name = l.slice(1);
    else if (l.startsWith('n/') && !mine.has(pid) && !['lsof', 'du'].includes(name)) files.push([fold(unescape(l.slice(1))), name]);
  }
  live.files = files; live.at = Date.now();
  live.open = new Set(files.map(([f]) => f));
  // Our own process must be in the list, or the list is not complete.
  live.ok = self && files.length > 0 && !a.cut && b.code === 0 && c.code === 0;
  live.apps = [...new Set([...b.out.matchAll(/\/([^/\n]+)\.app\//g)].map((m) => m[1].toLowerCase()))];
  live.cmds = c.out.split('\n').map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter((m) => m && !mine.has(+m[1])).map((m) => fold(m[2]));
  live.procs = [...new Set(b.out.split('\n').map((l) => path.basename(l.trim())).filter(Boolean))];
}
// Open files, working folders, and programs started from a path in there (a running script does not keep its file open).
export function usedBy(p) {
  const d = fold(p), f = live.files.find(([x]) => x === d || x.startsWith(d + '/')); if (f) return f[1];
  const c = live.cmds.find((l) => l.includes(d) && mentions(l, d)); return c ? path.basename(c.split(' ')[0]) : null;
}
export const mentions = (text, dir) => { for (let i = text.indexOf(dir); i >= 0; i = text.indexOf(dir, i + 1)) if (!/[\w.-]/.test(text[i + dir.length] || '')) return true; return false; };
const GENERIC = new Set(['com', 'org', 'net', 'app', 'apps', 'apple', 'google', 'microsoft', 'desktop', 'client', 'cache', 'caches', 'helper', 'shipit', 'electron', 'macos']);
export function appRunning(name) {
  const n = name.toLowerCase();
  const toks = n.split(/[^a-z0-9]+/).filter((t) => t.length >= 4 && !GENERIC.has(t));
  return live.apps.find((a) => a === n || toks.some((t) => a.split(/[^a-z0-9]+/).includes(t))) || null;
}

// ── Settings
const DEFAULTS = { roots: [], keep: [], idleDays: 14, worktreeIdleDays: 3, auto: null };
// Settings paths: ~ and $HOME are understood, links and trailing slashes are resolved.
export const plain = (k) => { const p = k.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, HOME); return path.isAbsolute(p) ? path.resolve(p) : p; };
export const realOr = (p) => { try { return real(p); } catch { return p; } };
export const full = (k) => { const p = plain(k); return path.isAbsolute(p) ? realOr(p) : p; };
export function loadConfig() {
  if (!fs.existsSync(CONFIG)) return { ...DEFAULTS };
  let c;
  try { c = JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch (e) { throw new Error(`${tilde(CONFIG)} is not valid JSON, so your keep list cannot be read. Fix or remove that file. (${e.message})`); }
  c = { ...DEFAULTS, ...c };
  const strs = (a) => Array.isArray(a) && a.every((x) => typeof x === 'string');
  if (!strs(c.roots) || !strs(c.keep)) throw new Error(`${tilde(CONFIG)}: "roots" and "keep" must be lists of text.`);
  if (c.auto != null && typeof c.auto !== 'object') throw new Error(`${tilde(CONFIG)}: "auto" is not valid.`);
  for (const k of [...c.keep, ...c.roots]) if (!k.startsWith('item:') && !path.isAbsolute(full(k))) throw new Error(`${tilde(CONFIG)}: "${k}" must be a full path, such as ~/apps/name.`);
  for (const k of ['idleDays', 'worktreeIdleDays']) if (!(Number.isFinite(c[k]) && c[k] >= 1)) throw new Error(`${tilde(CONFIG)}: "${k}" must be a number of 1 or more.`);
  return c;
}
export function saveConfig(c) {
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  fs.writeFileSync(CONFIG + '.tmp', JSON.stringify(c, null, 2) + '\n'); fs.renameSync(CONFIG + '.tmp', CONFIG);
}
