// The only file that deletes. Every path goes through guard() right before it is removed.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { HOME, LOG, h, run, du, fold, diskFree, lst, inside, same, real as realpath, fmt, live, refreshLive, usedBy } from './system.mjs';
import { cacheKind, derivedKind } from './plan.mjs';
import { S, OUTSIDE_OK, referenced, where, gitAllows, worktreeState, ignoredLeftovers, simDevices, simUse, dockerUsed, nestedRepo } from './scan.mjs';

// Never erased, and never erased as part of a bigger folder.
const SACRED = ['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.config', '.claude', '.codex', 'Library/Keychains', 'Library/Preferences', 'Library/Messages', 'Library/Mail', 'Library/Mobile Documents', 'Library/CloudStorage', 'Library/Containers', 'Library/Group Containers', 'Library/Photos'].map((d) => h(d));
const SACRED_OK = [h('.config/gcloud/logs')];
const TOP = ['', 'Library', 'Library/Caches', 'Library/Logs', 'Library/Developer', 'Library/Developer/Xcode', 'Library/Developer/CoreSimulator', 'Library/Application Support', 'Documents', 'Desktop', 'Downloads', 'Pictures', 'Movies', 'Music', 'Applications', '.cache', '.npm', '.bun', '.cargo', '.gradle'].map((d) => path.join(HOME, d));
export function guard(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p) || p !== path.normalize(p) || p.includes('\0')) return 'unexpected path';
  const s = lst(p);
  if (!s) return 'already gone';
  if (s.isSymbolicLink()) return 'it is a link, not a real folder';
  if (s.uid !== process.getuid()) return 'it belongs to another user';
  const real = realpath(p);
  if (OUTSIDE_OK.has(real)) return null;
  if ([...TOP, ...S.roots].some((x) => same(x, real)) || inside(HOME, real)) return 'protected folder';
  if (!SACRED_OK.includes(real) && SACRED.some((x) => inside(real, x) || inside(x, real))) return 'protected folder';
  if (path.relative(HOME, real).split(path.sep).includes('.git')) return 'part of a git repository';
  if (!inside(real, HOME) && !S.roots.some((r) => inside(real, r))) return 'outside your home folder';
  return null;
}
const firstLine = (s) => (s.trim().split('\n').pop() || 'failed').replace(/^rm: /, '').slice(0, 200);
async function rm(paths) {
  let bad = null;
  for (let i = 0; i < paths.length; i += 200) {
    const r = await run('/bin/rm', ['-rf', '--', ...paths.slice(i, i + 200)], { timeout: 0 });
    if (r.code !== 0) bad = firstLine(r.err);
  }
  return bad;
}
async function guarded(paths, fn) {
  const ok = [];
  for (const p of paths) { const no = guard(p); if (!no) ok.push(p); else if (no !== 'already gone') return no; }
  return ok.length ? fn(ok) : null;
}
// The tests replace the tools, so that they never touch the real Trash.
const TRASH = (process.env.DEBRIS_TEST && process.env.DEBRIS_TRASH) || '/usr/bin/trash';
async function toTrash(paths) {
  for (const p of paths) {
    if (lst(p)?.dev !== lst(HOME).dev) return 'it is on another disk, where the Trash may erase at once, so it was kept';
    let r = await run(TRASH, [p], { timeout: 300000 });
    if (r.code === 127 && TRASH === '/usr/bin/trash') r = await run('/usr/bin/osascript', ['-e', 'on run argv', '-e', 'tell application "Finder" to delete (POSIX file (item 1 of argv) as alias)', '-e', 'end run', '--', p], { timeout: 300000 });
    if (r.code !== 0) return 'could not move it to the Trash: ' + firstLine(r.err);
    if (lst(p)) return 'macOS did not move it to the Trash, so it was kept'; // the tool can report success without moving
  }
  return null;
}

// The exact paths erase() removes for this item. The screen shows this same list, so the two cannot drift apart.
export async function targets(it) {
  if (it.kind === 'cmd' || it.kind === 'look') return [];
  if (it.kind === 'contents') return it.entries.map((n) => path.join(it.path, n)).filter((p) => lst(p)); // as listed by the scan
  if (it.kind === 'files') { const cut = Date.now() - 30 * 86400000; return it.paths.filter((p) => { const s = lst(p); return s?.isFile() && s.mtimeMs < cut && !live.open.has(fold(p)); }); }
  return it.paths || [it.path];
}
// What a person sees when they expand a row: how safe it is, what was checked, and exactly what goes.
export const SAFETY = { pick: 'Recommended. It can be rebuilt or is no longer needed', safe: 'Can be rebuilt or downloaded again, but you may notice it is gone', ask: 'Check first: in use, personal, unknown, or hard to replace', look: 'debris never erases this' };
export async function explain(it) {
  const text = [['Safety: ' + SAFETY[it.level] + '.', it.level]];
  if (it.info) text.push([it.info, 'text']);
  if (it.after) text.push([(it.level === 'look' ? 'What to do: ' : 'After erasing: ') + it.after, 'text']);
  if (it.checks?.length) text.push(['Checked: ' + it.checks.join('; ') + '.', 'dim']);
  if (it.kind === 'look') return { text, paths: [], head: null };
  if (it.images?.length > 1) return { text, head: `Runs docker image rm for each of these ${it.images.length}, one by one. Shared layers are counted in every size:`, paths: it.images.map((x) => ({ p: `${x.tags[0] || x.id}  (created ${x.since})`, size: x.size })) };
  if (it.kind === 'cmd') return { text, paths: it.sims ? (it.sizePaths || [it.sizePath]).map((p) => ({ p })) : [], head: `Runs: ${it.cmd} ${it.args.join(' ')}` };
  let list = [], head;
  try { list = await targets(it); } catch { return { text, paths: [], head: 'macOS does not let this terminal list it.' }; }
  if (it.kind === 'contents') head = `Erases ${list.length === 1 ? 'this 1 entry' : `these ${list.length} entries`}. The folder itself stays${it.kind === 'contents' && lst(path.join(it.path, 'config.json')) && it.leave ? ', and so does config.json' : ''}:`;
  else if (list.length === 1 && lst(list[0])?.isDirectory()) { head = `Erases the whole folder ${list[0]}, with everything in it:`; list = (await fsp.readdir(list[0]).catch(() => [])).map((n) => path.join(it.path || list[0], n)); }
  else head = `Erases exactly ${list.length === 1 ? 'this' : `these ${list.length}`}:`;
  const paths = list.map((p) => ({ p }));
  for (let i = 0; i < Math.min(paths.length, 400); i += 100) {
    const r = await run('du', ['-sk', ...paths.slice(i, i + 100).map((x) => x.p)], { timeout: 120000 });
    const by = new Map(r.out.split('\n').map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => [m[2], +m[1] * 1024]));
    for (const x of paths.slice(i, i + 100)) x.size = by.get(x.p);
  }
  paths.sort((a, b) => (b.size ?? -1) - (a.size ?? -1));
  if (it.kind === 'worktree') { const l = await ignoredLeftovers(it.path); if (l.save.length) text.push([`Copied to ~/_worktree-leftovers first: ${l.save.join(', ')}`, 'text']); }
  return { text, paths, head };
}

// One image at a time, looking again before each: no container may use it, and its names must still mean the same image.
async function eraseImages(it) {
  const D = ['--host', it.host], kept = []; let why;
  for (const { id, tags } of it.images) {
    const label = tags[0] || id, no = (r) => { kept.push(label); why = r; };
    const u = await dockerUsed(it.host); if (!u) return 'Docker did not answer';
    if ([id, id.replace('sha256:', ''), ...tags].some((x) => u.has(x))) { no('a container uses it now'); continue; }
    let moved = false;
    for (const t of tags) { const r = await run('docker', [...D, 'image', 'inspect', '--format', '{{.Id}}', t], { timeout: 30000 }); if (r.code !== 0 || r.out.trim() !== id) moved = true; }
    if (moved) { no('its name now belongs to another image, or is gone'); continue; }
    const r = await run('docker', [...D, 'image', 'rm', ...(tags.length ? tags : [id])], { timeout: 600000 });
    if (r.code !== 0) no(firstLine(r.err || r.out)); else if (it.images.length > 1) log({ name: `Image: ${label}`, size: null, kind: 'cmd', cmd: 'docker', args: ['image', 'rm', label] }, null);
  }
  return kept.length ? `${kept.length} of ${it.images.length} kept (${kept.slice(0, 3).join(', ')}${kept.length > 3 ? ', ...' : ''}): ${why}` : null;
}
// confirmed: the person saw the popup for this item. Without it, anything in use is kept.
export async function erase(it, { confirmed = false, trash = false } = {}) {
  if (it.level === 'look' || it.kind === 'look') return 'debris only points at this one';
  if (it.level === 'ask' && !confirmed) return 'it needs your confirmation';
  if (S.scanning && (it.derived || it.cachesOnly)) return 'the scan is not finished, so debris cannot tell yet if something uses it. Try again after the scan';
  if (it.kind === 'cmd') {
    if (it.sims) { // a simulator may have been started, or used, since the scan
      const now = await simDevices(); if (!now) return 'Xcode did not answer';
      if (it.sims.some((u) => now.some((d) => d.udid === u && d.state !== 'Shutdown'))) return 'a simulator is running now, so it was kept';
      if (it.empty) for (const d of now) if (it.sims.includes(d.udid) && !(await simUse(d)).empty) return `the simulator "${d.name}" is not empty any more, so all were kept`;
    }
    if (it.images) return eraseImages(it);
    if (it.sizePath && !it.sims) { // uv and pnpm caches
      await refreshLive(5000);
      const by = usedBy(it.sizePath) || (it.cmd === 'uv' && live.procs.find((p) => /^uvx?$/.test(p)));
      if (!live.ok && !(confirmed && it.unsure)) return 'macOS did not say which files are open, so it was kept';
      if (by && !(confirmed && it.level === 'ask')) return `"${by}" is using it now, so it was kept`;
    }
    const r = await run(it.cmd, it.args, { timeout: 1800000, env: it.env });
    return r.code === 0 ? null : firstLine(r.err || r.out);
  }
  // Always look again. A confirmation only covers what the popup showed.
  await refreshLive(5000);
  if (!live.ok && !(confirmed && it.unsure)) return 'macOS did not say which files are open, so it was kept';
  const by = it.kind === 'files' ? null : (it.owner ? [it.owner] : it.paths || [it.path]).map(usedBy).find(Boolean);
  if (by && !(confirmed && it.inUse)) return `"${by}" started using it, so it was kept`;
  if (it.owner && !(await gitAllows(it.owner, it.path))) return lst(it.path) ? 'git now tracks files in it, so it was kept' : null;
  if (it.owner && !confirmed && lst(it.path) && await nestedRepo(it.path)) return 'there is a git repository inside now, so it was kept';
  if ((it.derived || it.cachesOnly) && !it.never) for (const p of it.paths || [it.path]) { const by = referenced(p); if (by) return `it is used by ${by}, so it was kept`; } // every setup has been read by now
  if (it.cachesOnly && !trash) for (const p of it.paths) if (lst(p) && !(await cacheKind(p))) return 'it now holds something debris does not recognise, so it was kept';
  if (it.derived && !it.never && lst(it.path) && !(await derivedKind(it.path))) return 'it now holds test results, an app or something debris does not recognise, so it was kept';
  if (it.kind === 'worktree') return guarded([it.path], () => removeWorktree(it));
  if (it.kind === 'files') return guarded(await targets(it), rm); // only files that are still old
  return guarded(it.paths || [it.path], async (ok) => {
    if (trash) return toTrash(ok);
    if (it.chmod) await run('chmod', ['-R', 'u+w', ...ok], { timeout: 0 });
    return rm(it.kind === 'contents' ? await targets(it) : ok);
  });
}
async function removeWorktree(it) {
  if (!(await worktreeState(it.path))) return 'it has new uncommitted work now, so it was kept';
  const left = await ignoredLeftovers(it.path);
  if (left.own) return 'its Python environment holds files of your own now, so it was kept';
  if (left.lose.some((f) => !it.lose.includes(f) && !/(^|\/)node_modules\/$/.test(f))) return `it has new files that would be lost (${left.lose.filter((f) => !it.lose.includes(f)).join(' ')}), so it was kept`;
  if (!left.ok) return 'git could not list its files, so it was kept';
  if (left.save.length) {
    const dest = h('_worktree-leftovers', `${path.basename(it.repo)}-${path.basename(it.path)}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    const need = (await Promise.all(left.save.map((f) => du(path.join(it.path, f))))).reduce((a, b) => a + (b || 0), 0), { free } = await diskFree();
    if (need > free / 2) return `its ignored files need ${fmt(need)} to be copied first, and only ${fmt(free)} is free, so it was kept`;
    try {
      fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
      for (const f of left.save) { const to = path.join(dest, f); fs.mkdirSync(path.dirname(to), { recursive: true }); await fsp.cp(path.join(it.path, f), to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true, errorOnExist: true, force: false, mode: fs.constants.COPYFILE_FICLONE }); }
    } catch (e) { fs.rmSync(dest, { recursive: true, force: true }); return 'could not copy its ignored files first, so it was kept: ' + e.message; }
  }
  const r = await run('git', ['-C', it.repo, '-c', 'status.showUntrackedFiles=all', 'worktree', 'remove', it.path], { timeout: 0 }); // no --force: git refuses if there is unsaved work
  return r.code === 0 ? null : firstLine(r.err);
}
export function log(it, err, how = 'erased') {
  try {
    fs.mkdirSync(path.dirname(LOG), { recursive: true });
    fs.appendFileSync(LOG, `${new Date().toISOString()}\t${err ? 'not finished: ' + err : how}\t${fmt(it.size)}\t${it.name}\t${it.path || (it.paths && it.paths.length < 50 ? it.paths.join(' | ') : where(it))}\n`);
  } catch {}
}

// One debris at a time, so the schedule and the screen never erase together.
const LOCK = h('.config', 'debris', 'lock');
const started = (pid) => { try { return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' }, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
export function lock() {
  fs.mkdirSync(path.dirname(LOCK), { recursive: true });
  const me = `${process.pid} ${started(process.pid)}`;
  for (let i = 0; i < 2; i++) {
    try {
      fs.writeFileSync(LOCK, me, { flag: 'wx' });
      process.on('exit', () => { try { if (fs.readFileSync(LOCK, 'utf8') === me) fs.unlinkSync(LOCK); } catch {} });
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const [, pid, at] = /^(\d+) ?(.*)$/.exec(fs.readFileSync(LOCK, 'utf8')) || [];
      const now = pid && started(pid);
      if (now && now === at) return false; // the same program is still running
      fs.rmSync(LOCK, { force: true }); // left behind by a crash, or the number now belongs to another program
    }
  }
  return false;
}
