// Decides what the two cleanups include. This file only reads.
//
// Clean up (default): caches and downloads that come back by themselves, and everything marked "recommended".
// Aggressive (a choice): also what you must install, build or download again, and finished git worktrees.
// Both: things in "_to_delete" and similar that debris does not recognise go to the Trash, never away for good.
// In neither: anything in use, unknown, or holding data that may exist nowhere else. Those rows stay a decision per row.
import fs from 'node:fs';
import path from 'node:path';
import { run } from './system.mjs';
import { bunCache, npmCache, swiftPackages } from './private.mjs';
import { S } from './scan.mjs';

// The names people and AI agents use for "you can delete this". "_old" is not one of them.
export const SAYS_DELETE = /delete|trash/i;

export function planFor(it, aggressive = false) {
  if (it.state && it.state !== 'ready') return null;
  if (it.level === 'look' || it.inUse || it.unsure || it.never) return null;
  if (it.level === 'pick') return 'erase';
  if (it.level === 'safe' && !it.redo) return 'erase';
  if (it.junk) return it.trash ? 'trash' : null;
  if (!aggressive) return null;
  if (it.level === 'safe') return 'erase';
  return it.aggressive === 'erase' || (it.aggressive === 'trash' && it.trash) ? it.aggressive : null;
}
export function plan(aggressive = false, items = S.items) {
  let list = items.map((it) => ({ it, how: planFor(it, aggressive) })).filter((x) => x.how);
  // A folder inside another folder that goes as a whole is not counted or erased twice.
  const whole = new Set(list.filter((x) => x.it.path && x.it.kind !== 'contents').map((x) => x.it.path));
  const covered = (p) => { for (let d = path.dirname(p); d.length > 1; d = path.dirname(d)) if (whole.has(d)) return true; return false; };
  list = list.filter(({ it }) => { const ps = it.path ? [it.path] : it.kind === 'files' ? [] : it.paths || []; return !ps.length || !ps.every(covered); });
  return list.sort((a, b) => (b.it.size || 0) - (a.it.size || 0));
}

// ── Folders that hold nothing but a cache. Recognised by what is inside, never by the name alone.
const names = (p) => fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.name !== '.DS_Store');
const VERSION = /@@@\d+(_patch_hash=\w+)?$/;
// Bun: "react@19.0.0@@@1", "@types/node@22.0.0@@@1", "react/" with links to versions, and "*.npm" lists.
function bunFolder(p) { return names(p).every((e) => (e.isDirectory() ? VERSION.test(e.name) : e.isSymbolicLink())); }
function isBun(p) {
  const es = names(p); let found = false;
  const ok = es.every((e) => {
    if (e.isDirectory()) {
      if (VERSION.test(e.name)) return (found = true);
      if (e.name[0] === '@') return names(path.join(p, e.name)).every((x) => (x.isDirectory() ? (VERSION.test(x.name) ? (found = true) : bunFolder(path.join(p, e.name, x.name))) : x.isSymbolicLink()));
      return bunFolder(path.join(p, e.name));
    }
    return e.isFile() && /\.npm$/.test(e.name);
  });
  return ok && found;
}
const isNpm = (p) => { const n = names(p).map((e) => e.name); return n.includes('content-v2') && n.includes('index-v5') && n.every((x) => ['content-v2', 'index-v5', 'tmp', '_lastverified'].includes(x)); };
// Xcode: one folder per project, named with 28 letters at the end.
const XC_SHARED = /^(ModuleCache|SDKStatCaches|SymbolCache|CompilationCache)(\.noindex)?$/;
const XC_PROJECT = /-[a-z]{28}$/, XC_PARTS = new Set(['Build', 'Index', 'Index.noindex', 'Logs', 'SourcePackages', 'TextIndex', 'SDKStatCaches.noindex', 'ModuleCache.noindex', 'CompilationCache.noindex', 'info.plist', 'scm.plist', 'OpenQuickly-ReverseProjectNameMap.plist']);
const project = (d) => XC_PROJECT.test(d) && names(d).every((x) => XC_PARTS.has(x.name));
function isDerivedData(p) {
  const es = names(p); let found = false;
  return es.every((e) => {
    if (!e.isDirectory()) return e.isFile() && e.name === 'info.plist';
    if (XC_SHARED.test(e.name)) return true;
    const d = path.join(p, e.name);
    if (!project(d)) return false;
    return (found = true);
  }) && found;
}
const KINDS = [['Bun downloads', isBun], ['Xcode build data', isDerivedData], ['npm downloads', isNpm]];
// Finished apps, test results and documents never come back by themselves. One of them, and it is not "only a cache".
const KEEP = ['ipa', 'aab', 'apk', 'xcarchive', 'xcresult', 'dmg', 'pkg', 'docx', 'xlsx', 'pptx', 'doc', 'xls', 'ppt', 'pages', 'numbers', 'psd', 'sketch', 'fig'];
async function clean(p) {
  const r = await run('find', [p, '(', ...KEEP.flatMap((x, i) => [...(i ? ['-o'] : []), '-iname', '*.' + x]), ')', '-prune', '-print'], { timeout: 600000 });
  return r.code === 0 && !r.cut && !r.out.trim();
}
// What kind of cache a folder is, or null when anything about it is unexpected.
async function swiftInside(p) { for (const e of names(p)) if (e.isDirectory()) { const w = await swiftPackages(path.join(p, e.name)); if (w) return w; } return null; }
export async function cacheKind(p) {
  try {
    if (!fs.lstatSync(p).isDirectory()) return null;
    const kind = KINDS.find(([, is]) => { try { return is(p); } catch { return false; } });
    if (!kind) return null;
    if (kind[1] === isDerivedData && !(await clean(p))) return null; // published packages may well contain a document or an app
    if (kind[1] === isDerivedData) { const r = await run('find', [p, '-path', '*/Build/Products/Release*/*.app', '-prune', '-print']); if (r.code !== 0 || r.out.trim()) return null; } // a finished app someone may have kept
    // Private packages may not download again, so they go to the Trash with the rest.
    if (kind[1] === isBun ? await bunCache(p) : kind[1] === isNpm ? await npmCache(p) : await swiftInside(p)) return null;
    return kind[0];
  } catch { return null; }
}
// One entry of Xcode's own DerivedData folder.
export async function derivedKind(p) {
  try { return (XC_SHARED.test(path.basename(p)) || project(p)) && await clean(p); } catch { return false; }
}
