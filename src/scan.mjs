// Finds what could be erased. This file only reads.
//
// Every item has a level:
//   pick  recommended: can be rebuilt, nothing uses it, and it has been idle long enough.
//   safe  can be rebuilt or downloaded again, but you may miss it. One click erases.
//   ask   in use, personal, unknown or expensive to replace. A popup asks first.
//   look  worth checking yourself. debris never erases it.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOME, DAY, h, run, git, lst, isDir, ls, read, inside, tilde, ago, idleDays, fmt, parseSize, du, pool, live, refreshLive, usedBy, appRunning, loadConfig, full, plain, realOr, real, fold, same, mentions } from './system.mjs';
import { LOOK, APP_DATA } from './look.mjs';
import * as priv from './private.mjs';
import { SAYS_DELETE, cacheKind, derivedKind } from './plan.mjs';

export const CATS = [
  { id: 'all', name: 'Everything' },
  { id: 'proj', name: 'Projects' },
  { id: 'wt', name: 'Git worktrees' },
  { id: 'dev', name: 'Dev caches' },
  { id: 'xcode', name: 'Xcode & devices' },
  { id: 'docker', name: 'Docker' },
  { id: 'app', name: 'App caches & logs' },
  { id: 'pile', name: 'Trash & pileups' },
  { id: 'look', name: 'Worth checking' },
];
const MIN = 10e6, LOOK_MIN = 1e9;
export const S = { items: [], notes: [], pending: 0, scanning: false, id: 0, roots: [], config: null, changed() {} };
export const OUTSIDE_OK = new Set(); // exact cache folders outside home that this scan listed
let seen, blocked, elsewhere, keep, refs, blind, sizer = pool(6);

export function where(i) {
  if (i.path) return tilde(i.path);
  if (i.paths?.length === 1) return tilde(i.paths[0]);
  if (i.paths) return `${i.paths.length} ${i.kind === 'files' ? 'files' : 'folders'} in ${tilde(i.base || path.dirname(i.paths[0]))}`;
  return `${i.cmd} ${i.args.length > 6 ? i.args.slice(0, 2).join(' ') + ' ...' : i.args.join(' ')}`;
}
// Stays the same when a count in the name changes, so "protect" keeps working.
export const itemId = (i) => i.path || `item:${i.key || `${i.cat}:${i.name}`}`;
const kept = (i) => keep.some((k) => k === i.id || (!k.startsWith('item:') && [i.path, ...(i.paths || []), i.sizePath, ...(i.sizePaths || [])].some((p) => p && (inside(p, k) || inside(k, p)))));

function add(it, min = MIN) {
  const my = S.id;
  // A folder can be reached through a link. Use its real place, because that is what open files, the keep list and guard() go by.
  const also = [it.path, it.sizePath].filter(Boolean);
  for (const k of ['path', 'sizePath']) if (it[k]) it[k] = realOr(it[k]);
  if (it.paths && it.kind !== 'files') { also.push(...it.paths); it.paths = it.paths.map(realOr); }
  if (keep.some((k) => !k.startsWith('item:') && also.some((p) => inside(p, k) || inside(k, p)))) return;
  if (it.level !== 'look' && it.path && !inside(it.path, HOME) && !OUTSIDE_OK.has(it.path) && !S.roots.some((r) => inside(it.path, r))) { elsewhere++; return; }
  it.id = itemId(it);
  if (kept(it)) return;
  for (const p of it.paths || (it.path ? [it.path] : [])) { if (seen.has(p)) return; seen.add(p); }
  S.pending++; S.changed();
  return sizer(async () => {
    // What is listed now is exactly what will go. Anything added later stays.
    if (it.kind === 'contents') it.entries = (await fsp.readdir(it.path).catch(() => [])).filter((n) => !it.leave?.includes(n));
    if (it.size !== undefined) return;
    const got = (await Promise.all((it.paths || it.sizePaths || [it.sizePath || it.path]).map(du))).filter((n) => n != null);
    it.size = got.length ? got.reduce((a, b) => a + b, 0) : null;
    if (it.size != null && it.copied?.length) it.size = Math.max(0, it.size - (await Promise.all(it.copied.map(du))).reduce((a, b) => a + (b || 0), 0));
  }).then(() => {
    if (my !== S.id) return;
    S.pending--;
    if (it.size == null) blocked++;
    else if (it.size >= min) { finish(it); it.state = 'ready'; S.items.push(it); }
    S.changed();
  });
}
// The last word on the level: anything open, or anything we cannot verify, is never a one-click erase.
function finish(it) {
  if (it.level === 'look') return;
  if (it.level === 'ask') { it.unsure = !live.ok; if (it.kind !== 'files') for (const p of it.paths || [it.path]) { const by = p && usedBy(p); if (by) { it.inUse = true; if (!it.info?.includes(`"${by}"`)) it.info = `"${by}" is using it right now. ${it.info || ''}`.trim(); break; } } return; }
  if (!live.ok) { it.level = 'ask'; it.unsure = true; it.info = 'macOS did not say which files are open, so debris cannot tell if this is in use.'; return; }
  if (it.kind === 'cmd') return;
  if (it.kind === 'files') { it.paths = it.paths.filter((p) => !live.open.has(fold(p))); (it.checks ||= []).push('files a program has open are left out'); return; }
  for (const p of it.paths || [it.path]) { const by = usedBy(p); if (by) { it.level = 'ask'; it.inUse = true; it.info = `"${by}" is using it right now. Quit it first.`; return; } }
  (it.checks ||= []).push('no program of yours has a file open in it');
}
const known = (cat, name, p, level, after, extra = {}) => { if (isDir(p)) return add({ cat, name, path: p, level, after, kind: 'contents', ...extra }); };
// Private packages may not come back: such a cache asks first and is in neither cleanup.
const PRIVATE = 'They download again only while you still have access.';
async function packages(cat, name, p, why, after, extra) {
  if (!isDir(p)) return;
  const w = await why;
  return known(cat, name, p, w ? 'ask' : 'safe', w ? PRIVATE : after, w ? { ...extra, never: true, info: w } : extra);
}
function outside(cat, name, p, level, after, extra) {
  if (!isDir(p)) return;
  const at = real(p); OUTSIDE_OK.add(at);
  return known(cat, name, at, level, after, extra);
}
const has = async (cmd) => (await run('which', [cmd], { timeout: 5000 })).code === 0;
const L = 'Library', C = 'Library/Caches', AS = 'Library/Application Support';

// ───────────────────────── developer caches
async function scanDev(auto) {
  const again = 'Downloads again when a tool needs it. Installs are slower once.';
  known('dev', 'Homebrew downloads', h(C, 'Homebrew/downloads'), 'pick', 'Installed packages stay.', { info: 'Installers Homebrew has already used.' });
  await editors();
  if (auto) return;
  const me = fileURLToPath(import.meta.url);
  for (const e of await ls(h('.npm/_npx'))) if (e.isDirectory() && !inside(me, h('.npm/_npx', e.name))) {
    let pk = ''; try { pk = Object.keys(JSON.parse(read(h('.npm/_npx', e.name, 'package.json'))).dependencies).join(', '); } catch {}
    add({ cat: 'dev', name: `npx package: ${pk || e.name}`, path: h('.npm/_npx', e.name), kind: 'rm', trash: true, level: 'ask', info: `Last changed ${ago(lst(h('.npm/_npx', e.name))?.mtimeMs || 0)}. Some tools, such as AI memory servers, save their data in here.`, after: 'npx downloads the package again. Data the tool saved in this folder is lost.' });
  }
  // Bun can link projects straight into its cache. Erasing it would break them.
  const linked = isDir(h('.bun/install/cache/links'));
  const bun = h('.bun/install/cache'), bunWhy = isDir(bun) && priv.bunCache(bun);
  if (linked) known('dev', 'Bun download cache', bun, 'ask', 'Some projects link into this cache. They break until you run "bun install" in each.', { info: bunWhy || undefined }); else packages('dev', 'Bun download cache', bun, bunWhy, again);
  packages('dev', 'npm download cache', h('.npm/_cacache'), priv.npmCache(h('.npm/_cacache')), again);
  packages('dev', 'Yarn cache', h(C, 'Yarn'), priv.yarnCache(h(C, 'Yarn')), again);
  known('dev', 'Yarn Berry cache', h('.yarn/berry/cache'), 'ask', 'Yarn 2 and newer run projects straight from this cache. They fail until you run "yarn install" in each.');
  packages('dev', 'pip cache', h(C, 'pip'), 'pip does not keep a record of where these packages came from, so some may be private.', again);
  known('dev', 'Go build cache', h(C, 'go-build'), 'safe', 'The next Go build is slower once.');
  packages('dev', 'Go modules', h('go/pkg/mod'), priv.goModules(h('go/pkg/mod')), again, { chmod: true });
  packages('dev', 'Cargo downloads', h('.cargo/registry/cache'), priv.cargo(h('.cargo/registry/cache')), again);
  packages('dev', 'Cargo sources', h('.cargo/registry/src'), priv.cargo(h('.cargo/registry/src')), 'Unpacked again on the next build.');
  packages('dev', 'Gradle caches', h('.gradle/caches'), priv.gradleCache(h('.gradle/caches')), 'The next Android or Java build is slower once.');
  known('dev', 'Gradle versions', h('.gradle/wrapper/dists'), 'safe', again);
  known('dev', 'Maven repository', h('.m2/repository'), 'ask', again + ' Packages you built and installed only on this Mac are lost.');
  packages('dev', 'CocoaPods cache', h(C, 'CocoaPods'), priv.cocoapods(h(C, 'CocoaPods')), again);
  // Only the browsers. Older Playwright MCP versions keep logged-in browser profiles next to them.
  const pw = (await ls(h(C, 'ms-playwright'))).filter((e) => e.isDirectory() && /^(chromium|firefox|webkit|ffmpeg)[\w-]*-\d+$/.test(e.name)).map((e) => h(C, 'ms-playwright', e.name));
  if (pw.length) add({ cat: 'dev', key: 'playwright', name: 'Playwright browsers', paths: pw, kind: 'rm', level: 'safe', redo: true, after: 'Browser tests fail until you run "npx playwright install".' });
  known('dev', 'Cypress', h(C, 'Cypress'), 'safe', 'Cypress tests fail until you run "npx cypress install".', { redo: true });
  known('dev', 'Puppeteer browsers', h('.cache/puppeteer'), 'safe', 'Scripts using Puppeteer fail until its browser is installed again.', { redo: true });
  known('dev', 'pre-commit hooks', h('.cache/pre-commit'), 'ask', 'The next commit is slower once. If a hook was ever interrupted, the only copy of your unstaged changes can be in here (files named patch...).');
  packages('dev', 'Zed npm cache', h(AS, 'Zed/node/cache'), priv.npmCache(h(AS, 'Zed/node/cache/_cacache')), again);
  known('dev', 'Hugging Face models', h('.cache/huggingface'), 'ask', 'Models can take hours to download again, and some may no longer be available.');
  known('dev', 'Google Cloud logs', h('.config/gcloud/logs'), 'safe', 'Old command logs only. They do not come back.', { never: true });
  const cc = (await run('getconf', ['DARWIN_USER_CACHE_DIR'], { timeout: 5000 })).out.trim();
  if (cc) outside('dev', 'Clang module cache', path.join(cc, 'clang/ModuleCache'), 'safe', 'The next Xcode build is slower once.');
  await Promise.all([uv(), pnpm()]);
  for (const e of await ls(h('.cache'))) if (e.isDirectory() && !['uv', 'lm-studio'].includes(e.name))
    known('dev', `~/.cache/${e.name}`, h('.cache', e.name), 'ask', 'Usually rebuilt when needed, but debris does not know this tool. Check what it is first.');
}
async function uv() {
  if (!(await has('uv'))) return;
  const dir = (await run('uv', ['cache', 'dir'], { timeout: 10000 })).out.trim();
  if (!dir || !isDir(dir)) return;
  const sym = /symlink/.test((process.env.UV_LINK_MODE || '') + read(h('.config/uv/uv.toml')));
  if (sym) return S.notes.push('uv links your Python projects into its cache, so debris leaves that cache alone.');
  const on = live.procs.some((p) => /^uvx?$/.test(p)), why = await priv.uvCache(dir);
  add({ cat: 'dev', name: 'uv cache', sizePath: dir, kind: 'cmd', cmd: 'uv', args: ['cache', 'clean'], env: { UV_LOCK_TIMEOUT: '30' }, level: on || why ? 'ask' : 'safe', never: !!why, info: on ? 'uv is running right now.' : why || 'Uses uv\'s own cleanup.', after: (why ? PRIVATE + ' ' : '') + 'Python packages download again. Offline "uv run" scripts fail until then.' });
}
async function pnpm() {
  if (!(await has('pnpm'))) return;
  const cur = (await run('pnpm', ['store', 'path'], { timeout: 20000 })).out.trim();
  if (!cur || !isDir(cur)) return;
  const npmWhy = 'pnpm does not keep a record of where these packages came from, so some may be private.';
  add({ cat: 'dev', name: 'pnpm store: unused packages', sizePath: cur, kind: 'cmd', cmd: 'pnpm', args: ['store', 'prune'], level: 'ask', never: true, info: npmWhy + ' ' + PRIVATE + ' Uses pnpm\'s own cleanup. The size is the whole store, so expect less back.', after: 'Installed projects keep working. Later installs may download packages again.' });
  for (const e of await ls(path.dirname(cur))) if (e.isDirectory() && /^v\d+$/.test(e.name) && path.join(path.dirname(cur), e.name) !== cur && inside(cur, HOME))
    add({ cat: 'dev', name: `pnpm store of another pnpm version (${e.name})`, path: path.join(path.dirname(cur), e.name), kind: 'contents', level: 'ask', info: `Your pnpm uses ${path.basename(cur)}. ${npmWhy} ${PRIVATE}`, after: 'A project pinned to another pnpm version may need this one, and downloads it again.' });
}
// Old extension versions: only folders no profile uses, that the editor marked obsolete or replaced with another version.
async function editors() {
  for (const [name, dir, sup, app] of [['VS Code', '.vscode', 'Code', 'visual studio code'], ['VS Code Insiders', '.vscode-insiders', 'Code - Insiders', 'visual studio code - insiders'], ['Cursor', '.cursor', 'Cursor', 'cursor'], ['Windsurf', '.windsurf', 'Windsurf', 'windsurf']]) {
    try {
      const ext = h(dir, 'extensions'), profiles = h(AS, sup, 'User/profiles');
      const files = [path.join(ext, 'extensions.json')];
      for (const e of await ls(profiles)) { const f = path.join(profiles, e.name, 'extensions.json'); if (fs.existsSync(f)) files.push(f); }
      const used = new Set(), ids = new Set(); let odd = false;
      for (const f of files) for (const x of JSON.parse(fs.readFileSync(f, 'utf8'))) {
        const at = x.relativeLocation || path.basename(x.location?.path || x.location?.fsPath || '');
        if (!at) odd = true;
        used.add(at.toLowerCase()); ids.add(String(x.identifier?.id).toLowerCase());
      }
      if (odd || !used.size) continue; // a format we do not know: offer nothing
      let gone = {}; try { gone = JSON.parse(read(path.join(ext, '.obsolete'))); } catch {}
      const old = (await ls(ext)).filter((e) => { const id = /^(.+?)-\d+\.\d+/.exec(e.name)?.[1]; return e.isDirectory() && id && !used.has(e.name.toLowerCase()) && (gone[e.name] === true || ids.has(id.toLowerCase())); }).map((e) => path.join(ext, e.name));
      const on = live.apps.includes(app);
      if (old.length) add({ cat: 'dev', key: `extensions:${name}`, name: `${name}: ${old.length} old extension versions`, paths: old, kind: 'rm', level: on ? 'ask' : 'pick', info: on ? `${name} is running. Quit it first.` : 'Replaced by newer versions. None of your profiles use them.', after: 'The extensions you have installed stay.' });
    } catch {}
  }
}

// ───────────────────────── Xcode, simulators, Android
export async function simDevices() {
  if (process.platform === 'darwin' && (await run('xcode-select', ['-p'], { timeout: 5000 })).code !== 0) return null;
  try { return Object.entries(JSON.parse((await run('xcrun', ['simctl', 'list', 'devices', '-j'], { timeout: 60000 })).out).devices).flatMap(([rt, l]) => l.map((d) => ({ ...d, rt }))); } catch { return null; }
}
const simDir = (d) => (d.dataPath ? path.dirname(d.dataPath) : h(`Library/Developer/CoreSimulator/Devices/${d.udid}`));
const simOS = (d) => d.rt.split('.').pop().replace(/-/, ' ').replace(/-/g, '.');
// A missing start date does not mean unused: macOS leaves it out for simulators that hold many GB. Look inside instead.
export async function simUse(d) {
  let apps = null;
  try { apps = fs.readdirSync(path.join(simDir(d), 'data/Containers/Bundle/Application')).filter((n) => !n.startsWith('.')).length; } catch (e) { if (e.code === 'ENOENT') apps = 0; }
  const size = await du(simDir(d));
  return { apps, size, empty: !d.lastBootedAt && apps === 0 && size != null && size < 50e6 };
}
async function scanXcode(auto) {
  if (auto) return;
  const X = h('Library/Developer'), xc = live.apps.some((a) => a.startsWith('xcode')) || live.procs.includes('xcodebuild');
  const lv = xc ? 'ask' : 'safe', on = xc ? { info: 'Xcode is running. Quit it first.' } : {};
  for (const e of await ls(`${X}/Xcode/DerivedData`)) if (e.isDirectory()) {
    const p = `${X}/Xcode/DerivedData/${e.name}`, t = lst(p)?.mtimeMs || Date.now();
    const by = referenced(p), own = await priv.swiftPackages(p), odd = by ? `Used by ${by}. ` : own ? `${own} ${PRIVATE} ` : await derivedKind(p) ? '' : 'Holds test results, an app package or something debris does not recognise. ';
    add({ cat: 'xcode', name: `Xcode build data: ${e.name.replace(/-[a-z]{28}$/, '')}`, path: p, kind: 'rm', level: odd ? 'ask' : lv, never: !!odd, derived: true, info: `${odd}Last changed ${ago(t)}.`, after: 'The next build of this project is slower once. Saved test results of this project are lost.', ...(on.info && { info: `${on.info} ${odd}`.trim() }) });
  }
  for (const [n, d] of [['iOS', 'iOS DeviceSupport'], ['watchOS', 'watchOS DeviceSupport'], ['tvOS', 'tvOS DeviceSupport']]) for (const e of await ls(`${X}/Xcode/${d}`)) if (e.isDirectory())
    add({ cat: 'xcode', name: `${n} device symbols: ${e.name}`, path: `${X}/Xcode/${d}/${e.name}`, kind: 'rm', level: 'ask', info: 'Needed to debug a device on exactly this version, and to read crash reports from it.', after: 'Copied again only when you connect a device that still runs this version.', ...on });
  known('xcode', 'SwiftUI previews', `${X}/Xcode/UserData/Previews`, lv, 'Rebuilt when you open a preview.', on);
  known('xcode', 'Simulator caches', `${X}/CoreSimulator/Caches`, 'safe', 'The next simulator start is slower once.');
  for (const m of await ls(`${X}/Xcode/Archives`)) if (m.isDirectory())
    add({ cat: 'xcode', name: `Xcode archives: ${m.name}`, path: `${X}/Xcode/Archives/${m.name}`, kind: 'rm', trash: true, level: 'ask', info: 'Release builds with the symbols needed to read crash reports.', after: 'They cannot be rebuilt exactly. Keep the archives of versions people still use.' });
  known('xcode', 'Android emulators', h('.android/avd'), 'ask', 'All emulators and the app data in them are lost.');
  known('xcode', 'Android system images', h('Library/Android/sdk/system-images'), 'ask', 'Emulators do not start until you download these again.');
  for (const d of new Set([process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, '/opt/homebrew/share/android-commandlinetools', '/usr/local/share/android-commandlinetools'].filter(Boolean)))
    outside('xcode', 'Android system images (command line tools)', path.join(d, 'system-images'), 'ask', 'Emulators do not start until you download these again.');
  const devs = await simDevices();
  if (!devs) return;
  const fresh = [];
  await Promise.all(devs.map(async (d) => Object.assign(d, await simUse(d))));
  for (const d of devs) {
    if (d.state !== 'Shutdown') continue;
    if (d.empty) { fresh.push(d); continue; }
    const holds = d.apps ? `It has ${d.apps} installed app${d.apps > 1 ? 's' : ''}.` : 'No installed apps were found in it.';
    add({ cat: 'xcode', name: `Simulator: ${d.name} (${simOS(d)})`, sizePath: simDir(d), size: d.size, kind: 'cmd', sims: [d.udid], cmd: 'xcrun', args: ['simctl', 'delete', d.udid], level: 'ask',
      info: [d.isAvailable === false ? 'Its iOS version is not installed right now, so it cannot start.' : d.lastBootedAt ? `Last started ${ago(Date.parse(d.lastBootedAt))}.` : 'macOS has no start date for it, but it is not empty, so it may have been used.', holds].join(' '),
      after: 'Removes this simulator with the apps, sign-ins and data in it. Xcode can only create a new, empty one.' });
  }
  if (fresh.length) add({ cat: 'xcode', key: 'empty-simulators', name: `${fresh.length} empty simulator${fresh.length > 1 ? 's' : ''}`, sizePaths: fresh.map(simDir), kind: 'cmd', sims: fresh.map((d) => d.udid), empty: true, cmd: 'xcrun', args: ['simctl', 'delete', ...fresh.map((d) => d.udid)], level: 'ask',
    info: `No start date, no installed apps and under 50 MB each: ${fresh.map((d) => `${d.name} (${simOS(d)})`).join(', ')}.`, after: 'Removes these simulators. Xcode can create them again.' });
  // Xcode refuses to build, even for a real device, without the system that belongs to its own SDK.
  let build = null;
  try { const m = JSON.parse((await run('xcrun', ['simctl', 'runtime', 'match', 'list', '-j'], { timeout: 60000 })).out), b = Object.values(m).flatMap((x) => [x.chosenRuntimeBuild, x.defaultBuild, x.sdkBuild]).filter(Boolean); if (b.length) build = new Set(b); } catch {}
  try {
    for (const [id, v] of Object.entries(JSON.parse((await run('xcrun', ['simctl', 'runtime', 'list', '-j'], { timeout: 60000 })).out))) if (v.deletable !== false && v.sizeBytes) {
      const using = devs.filter((d) => d.rt === v.runtimeIdentifier && !d.empty).length;
      add({ cat: 'xcode', name: `Simulator system: ${(v.runtimeIdentifier || v.platformIdentifier || 'unknown').split('.').pop().replace(/-/, ' ').replace(/-/g, '.')} (${v.build || v.version || id.slice(0, 6)})`, size: v.sizeBytes, kind: 'cmd', cmd: 'xcrun', args: ['simctl', 'runtime', 'delete', v.identifier || id], level: 'ask',
        info: [build?.has(v.build) ? 'Your Xcode needs this one to build apps, even for a real device.' : '', v.lastUsedAt ? `Last used ${ago(Date.parse(v.lastUsedAt))}.` : '', using ? `${using} simulator${using > 1 ? 's' : ''} that may hold apps and data need${using > 1 ? '' : 's'} it.` : 'No simulator with data needs it.'].join(' ').trim(), after: `Simulators on this version stop working until you download it again in Xcode.${build?.has(v.build) ? ' Builds stop working too.' : ' If it belongs to an Xcode you use, builds can stop working too, even for a real device.'}` });
    }
  } catch {}
}

// ───────────────────────── Docker: images one by one, never volumes or containers
// Only a Docker on this Mac, never the server a Docker context may point at. The address is passed to every command.
export async function dockerHost() {
  const r = await run('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], { timeout: 15000 });
  const host = process.env.DOCKER_HOST || r.out.trim();
  if (!process.env.DOCKER_HOST && r.code !== 0) return { err: r.err };
  return /^unix:\/\/\/[^\s]+$/.test(host) ? { host } : { remote: true };
}
export async function dockerUsed(host) {
  const ps = await run('docker', ['--host', host, 'ps', '-aq', '--no-trunc'], { timeout: 30000 });
  if (ps.code !== 0) return null;
  const ids = ps.out.trim().split('\n').filter(Boolean);
  if (!ids.length) return new Set();
  const r = await run('docker', ['--host', host, 'inspect', '--format', '{{.Image}} {{.Config.Image}}', ...ids], { timeout: 30000 });
  return r.code === 0 ? new Set(r.out.split(/\s+/).filter(Boolean)) : null;
}
async function scanDocker(auto) {
  const { host, err, remote } = await dockerHost();
  if (remote) return S.notes.push('Docker points at another computer, so debris leaves Docker alone.');
  if (!host) { if (!/ENOENT/.test(err)) S.notes.push('Docker did not answer, so it is not included.'); return; }
  const r = await run('docker', ['--host', host, 'system', 'df', '--format', '{{json .}}'], { timeout: 45000 });
  if (r.code !== 0) { if (!/ENOENT/.test(r.err)) S.notes.push('Docker is not running. Start it and press r to include it.'); return; }
  const buildx = (await run('docker', ['buildx', 'version'], { timeout: 15000 })).code === 0;
  const rows = {};
  for (const l of r.out.split('\n')) try { const j = JSON.parse(l); rows[j.Type] = j; } catch {}
  const cache = parseSize(rows['Build Cache']?.Reclaimable || rows['Build Cache']?.Size);
  if (cache && buildx) add({ cat: 'docker', key: 'build-cache', name: 'Docker build cache unused for 7 days', size: cache, kind: 'cmd', cmd: 'docker', args: ['--host', host, 'builder', 'prune', '--builder', 'default', '-f', '--filter', 'until=168h'], level: 'pick', info: 'The size is the whole build cache. Anything newer than 7 days stays, so expect less back.', after: 'An old image build is slower once.' });
  if (auto) return;
  const used = await dockerUsed(host), im = await run('docker', ['--host', host, 'image', 'ls', '--no-trunc', '--format', '{{json .}}'], { timeout: 45000 });
  if (!used || im.code !== 0) return;
  const byId = new Map();
  for (const l of im.out.split('\n')) try { const j = JSON.parse(l); (byId.get(j.ID) || byId.set(j.ID, { ...j, tags: [] }).get(j.ID)).tags.push(`${j.Repository}:${j.Tag}`); } catch {}
  // Images share layers, so their sizes cannot be added up. Docker's own figure is the most that can come back.
  const max = parseSize(rows.Images?.Reclaimable) || undefined, share = { id: 'images', max }, repos = new Map();
  for (const [id, j] of byId) {
    const tags = j.tags.filter((t) => !t.includes('<none>')), names = [...new Set(j.tags.map((t) => t.replace(/:[^:/]*$/, '')))].filter((n) => n !== '<none>');
    if (used.has(id) || used.has(id.replace('sha256:', '')) || tags.some((t) => used.has(t) || used.has(t.replace(/:latest$/, '')))) continue;
    const x = { id, tags, names, size: parseSize(j.Size), since: j.CreatedSince || 'at an unknown time', at: Date.parse(String(j.CreatedAt || '').replace(/ [A-Z+-]\S*$/, '')) || 0 };
    const k = names.length === 1 ? names[0] : `id:${id}`;
    (repos.get(k) || repos.set(k, []).get(k)).push(x);
  }
  const one = ({ id, tags, names, size, since }) => {
    const short12 = id.replace('sha256:', '').slice(0, 12);
    add({ cat: 'docker', name: tags.length ? `Image: ${tags[0]}${tags.length > 1 ? ` and ${tags.length - 1} more names` : ''}` : names.length ? `Image: ${names[0]} (${short12})` : `Image without a name: ${short12}`, size: Math.min(size, max ?? size), share, kind: 'cmd', images: [{ id, tags, size, since }], host, cmd: 'docker', args: ['--host', host, 'image', 'rm', ...(tags.length ? tags : [id])], level: names.length ? 'ask' : 'safe', never: true,
      info: `Created ${since}. No container uses it.${names.length ? '' : ' Usually left over from a rebuild.'}`, after: 'You pull or build it again if you need it. Layers shared with other images stay, so you may get less back.' });
  };
  for (const [name, l] of repos) {
    if (l.length < 4 || l.some((x) => !x.at)) { l.forEach(one); continue; }
    l.sort((x, y) => y.at - x.at); one(l[0]); // the newest stays a row of its own
    const rest = l.slice(1), total = rest.reduce((t, x) => t + x.size, 0);
    add({ cat: 'docker', key: `images:${name}`, name: `${name}: ${rest.length} older images`, size: Math.min(total, max ?? total), share, kind: 'cmd', images: rest, host, cmd: 'docker', args: ['image', 'rm', `(${rest.length} images, one by one)`], level: 'ask',
      info: `The newest one is not in this group. No container uses these. The oldest was created ${rest.at(-1).since}. They share layers, so this is the most you can get back.`, after: 'An image you did not push anywhere cannot be pulled again. Keep the ones you may need for a rollback.' });
  }
}

// ───────────────────────── app caches and logs
const CACHE_OK = /^(typescript|next-swc|swc-native.*|node-gyp|electron|electron-builder|com\.apple\.python|mise|.*\.ShipIt)$/;
const hasLocalHistory = async (p) => { for (const a of [p, ...(await ls(p)).filter((e) => e.isDirectory()).map((e) => path.join(p, e.name))]) if (isDir(path.join(a, 'LocalHistory'))) return true; return false; };
async function oldFiles(base, days) {
  const out = []; let size = 0; const cutoff = Date.now() - days * DAY;
  const walk = async (d, depth) => { for (const e of await ls(d)) { const p = path.join(d, e.name); if (e.isDirectory() && depth) await walk(p, depth - 1); else if (e.isFile() && /\.(log|ips|crash|diag|spin|hang|txt|gz|\d+)$/i.test(e.name)) { const s = lst(p); if (s && s.mtimeMs < cutoff) { out.push(p); size += s.blocks * 512; } } } };
  await walk(base, 6);
  return { out, size };
}
async function scanApps(auto) {
  const logs = await oldFiles(h(L, 'Logs'), 30);
  if (logs.out.length) add({ cat: 'app', key: 'old-logs', name: 'Logs and crash reports older than 30 days', paths: logs.out, base: h(L, 'Logs'), size: logs.size, kind: 'files', level: 'pick', info: `${logs.out.length} old files. Newer logs stay.`, after: 'You can no longer look back at those old problems.' });
  known('app', 'Google updater downloads', h(AS, 'Google/GoogleUpdater/crx_cache'), 'pick', 'Google apps download updates again when needed.', { info: 'Updates that are already installed.' });
  if (auto) return;
  const cache = async (p, label) => {
    const name = path.basename(p), apple = name.startsWith('com.apple.'), on = appRunning(label), t = lst(p)?.mtimeMs || Date.now(), lh = await hasLocalHistory(p);
    const ok = CACHE_OK.test(name) || /^(Chrome|Firefox|Chromium)$/.test(name);
    known('app', `Cache: ${label}`, p, ok && !on && !lh && !(apple && !ok) ? 'safe' : 'ask', lh ? 'You lose the local file history of your projects, which cannot be rebuilt.' : ok ? 'Rebuilt when needed.' : 'Usually rebuilt by the app, but some apps keep more than cache here.', {
      info: lh ? 'This editor keeps its Local History in here.' : on ? `"${on}" is running. Quit it first.` : apple ? 'Belongs to macOS. It may refuse part of it.' : `Last changed ${ago(t)}.` });
  };
  for (const e of await ls(h(C))) {
    if (e.name === 'ms-playwright') continue; // the browsers have their own row, and what is left are browser profiles
    if (!e.isDirectory() || /^(CloudKit|FamilyCircle|familycircled|Homebrew|com\.apple\.(HomeKit|homed|bird|cloudd|containermanagerd|ap\.adprivacyd|Safari.*))$/.test(e.name)) continue;
    if (['Google', 'JetBrains', 'Mozilla', 'Microsoft'].includes(e.name)) for (const s of await ls(h(C, e.name))) { if (s.isDirectory()) await cache(h(C, e.name, s.name), `${e.name} ${s.name}`); }
    else await cache(h(C, e.name), e.name);
  }
  const subs = ['Cache', 'Code Cache', 'GPUCache', 'CachedData', 'CachedExtensionVSIXs'];
  for (const e of await ls(h(AS))) {
    if (!e.isDirectory() || e.name === 'MobileSync') continue;
    const base = h(AS, e.name), on = appRunning(e.name);
    const chromium = isDir(path.join(base, 'GPUCache')) || isDir(path.join(base, 'Code Cache')); // proves these folders have the browser-cache meaning
    if (!chromium) continue;
    const parts = (await ls(path.join(base, 'Partitions'))).filter((x) => x.isDirectory()).flatMap((x) => ['Cache', 'Code Cache', 'GPUCache'].map((s) => `Partitions/${x.name}/${s}`));
    for (const s of [...subs, ...parts]) known('app', `${e.name}: ${s.split('/').pop()}`, path.join(base, s), on ? 'ask' : 'safe', 'The app rebuilds it. Logins and settings stay.', { info: on ? `"${on}" is running. Quit it first.` : 'Web page cache inside the app.' });
  }
}

// ───────────────────────── pileups
// The name has to say it: "_to_delete", "to-be-deleted", "delete_me", "_trash". A folder called "delete" or "Trash" is often real source code.
export const JUNK = /^([_.]*to[-_ ]?(be[-_ ]?)?deleted?|[_.]*delete[-_ ]?me|_+(trash|deleted|old)|[_.]*worktree-leftovers.*)$/i;
async function pile(p) {
  let repo = path.dirname(p); while (repo.length > 1 && !fs.existsSync(path.join(repo, '.git'))) repo = path.dirname(repo);
  if (repo.length <= 1) repo = null;
  if (repo) { const t = await git(repo, 'ls-files', '--', ':(icase)' + p); if (t.code !== 0 || t.out.trim()) return; } // committed files: this is part of the project
  const name = path.basename(p), left = /leftovers/i.test(name), by = referenced(p), at = `In ${tilde(path.dirname(p))}. Last changed ${ago(lst(p)?.mtimeMs || 0)}.`;
  if (left || !SAYS_DELETE.test(name)) return add({ cat: 'pile', name, path: p, kind: 'rm', trash: true, level: 'ask', info: at, after: left ? 'Holds files saved from removed worktrees, such as .env files with secrets. Check it first.' : 'Your own files. They cannot be rebuilt.' }, 0);
  // Two rows: what is recognised as a cache by its content, and the rest. The folder itself stays, so a tool can keep moving things into it.
  if (fs.existsSync(path.join(p, '.git'))) return add({ cat: 'pile', name: `${name}: a git repository`, path: p, kind: 'rm', trash: true, level: 'ask', junk: !by, info: by ? `${at} Used by ${by}.` : at, after: 'It may hold work that is saved nowhere else, so a cleanup only moves it to the Trash.' }, 0);
  const caches = [], rest = [], what = new Set();
  for (const e of await ls(p)) {
    if (['.DS_Store', '.gitignore', '.gitkeep', '.keep'].includes(e.name) || e.isSymbolicLink()) continue; // .gitignore may be what keeps this folder out of git
    const q = path.join(p, e.name), kind = !by && await cacheKind(q);
    if (kind) { caches.push(q); what.add(kind); } else rest.push(q);
  }
  if (caches.length) await add({ cat: 'pile', key: `junk-caches:${p}`, name: `${name}: ${[...what].join(', ')}`, paths: caches, base: p, kind: 'rm', trash: true, level: 'safe', cachesOnly: true, info: `${at} Only caches.`, after: 'Tools download or build these again when they need them.', checks: ['recognised by the content, not the name', 'no release builds, test results or documents in it'] }, 0);
  if (rest.length) await add({ cat: 'pile', key: `junk-rest:${p}`, name: `${name}: ${caches.length ? 'everything else' : 'not recognised'}`, paths: rest, base: p, kind: 'rm', trash: true, level: 'ask', junk: !by, info: by ? `${at} Used by ${by}.` : at, after: 'debris does not know what this is, so a cleanup only moves it to the Trash. You can take it back from there.' }, 0);
}
async function scanPiles() {
  const T = h('.Trash');
  if (isDir(T)) {
    try { if ((await fsp.readdir(T)).length) add({ cat: 'pile', name: 'Trash', path: T, kind: 'contents', level: 'ask', info: 'Everything you moved to the Trash.', after: 'Empties the Trash for good.' }); }
    catch { S.notes.push('macOS hides the Trash and iPhone backups from this terminal. Give it Full Disk Access to include them.'); }
  }
  const B = h(AS, 'MobileSync/Backup');
  for (const e of await ls(B)) if (e.isDirectory()) add({ cat: 'pile', name: `iPhone or iPad backup ${e.name.slice(0, 8)}`, path: path.join(B, e.name), kind: 'rm', trash: true, level: 'ask', info: `Last changed ${ago(lst(path.join(B, e.name))?.mtimeMs || 0)}.`, after: 'This backup is lost. Make sure a newer one or an iCloud backup exists.' });
  const I = h('Library/iTunes/iPhone Software Updates');
  for (const e of await ls(I)) if (e.isFile()) add({ cat: 'pile', name: e.name, path: path.join(I, e.name), kind: 'rm', level: 'safe', info: 'An iOS installer.', after: 'Downloads again if a restore needs it.' });
  for (const e of await ls(h('Downloads'))) if (/\.(dmg|pkg|xip|iso)$/i.test(e.name) && !e.isSymbolicLink()) add({ cat: 'pile', name: `Installer: ${e.name}`, path: h('Downloads', e.name), kind: 'rm', trash: true, level: 'ask', aggressive: /\.iso$/i.test(e.name) ? undefined : 'trash', info: `Downloaded ${ago(lst(h('Downloads', e.name))?.mtimeMs || 0)}.`, after: 'The installed app stays. You need the file again only to reinstall.' });
  const walk = async (d, depth) => {
    for (const e of await ls(d)) {
      if (!e.isDirectory()) continue;
      const p = path.join(d, e.name);
      if (S.roots.some((r) => same(r, p)) || p === T || /\.(app|photoslibrary|musiclibrary|bundle)$/i.test(e.name)) continue;
      if (JUNK.test(e.name)) await pile(p);
      else if (depth > 0 && !e.name.startsWith('.') && !['Library', 'node_modules', 'Music', 'Movies', 'Pictures', 'Applications', 'Public'].includes(e.name)) await walk(p, depth - 1);
    }
  };
  await walk(HOME, 3);
}

// ───────────────────────── projects
const HEAVY = {
  node_modules: 'Run your install (bun install, npm install) before using the project again.',
  '.next': 'The next start is slower once. If you run it with "next start", build it again first.',
  '.turbo': 'The next Turborepo build is slower once.',
  '.venv': 'Create the Python environment again before using the project.',
  venv: 'Create the Python environment again before using the project.',
  Pods: 'Run "pod install" before the next iOS build.',
  '.expo': 'Expo rebuilds it.', '.gradle': 'The next Android build is slower once.', '.cxx': 'The next Android build is slower once.',
  '.parcel-cache': 'Rebuilt on the next build.', '.svelte-kit': 'Rebuilt on the next build.', '.nuxt': 'Rebuilt on the next build.',
  build: 'Rebuilt on the next app build. Release files (.ipa, .aab, .apk) inside are lost.',
  target: 'The next Rust build is slower once. Programs you run from this folder are lost.',
};
// Come back on the next build without a command from you, so a recent project does not miss them.
const SELF = new Set(['.turbo', '.parcel-cache', '.svelte-kit', '.nuxt', '.expo', '.gradle', '.cxx']);
const gradleHome = (p) => ['gradle.properties', 'init.d', 'init.gradle', 'wrapper', 'caches'].some((n) => !!lst(path.join(p, n)));
const NODE_LOCKS = ['bun.lock', 'bun.lockb', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock'];
const PY_SPECS = ['uv.lock', 'poetry.lock', 'Pipfile.lock', 'requirements.txt']; // pyproject.toml alone may only hold settings
const upHas = (d, top, names) => { for (;;) { if (names.some((n) => lst(path.join(d, n))?.size > 0 || (NODE_LOCKS.includes(n) && fs.existsSync(path.join(d, n))))) return true; if (d === top || d.length <= 1) return false; d = path.dirname(d); } };

// Places outside a project that point into it: scheduled jobs, shell aliases, MCP servers, globally linked packages.
async function loadRefs() {
  const text = [], links = [];
  blind = false;
  // Reading must succeed or the file must not exist. Otherwise we cannot claim nobody uses a project.
  const need = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch (e) { if (!['ENOENT', 'ENOTDIR', 'EISDIR'].includes(e.code) && inside(p, HOME)) blind = true; return ''; } };
  const list = async (p) => { try { return await fsp.readdir(p, { withFileTypes: true }); } catch (e) { if (!['ENOENT', 'ENOTDIR'].includes(e.code) && inside(p, HOME)) blind = true; return []; } };
  const env = (t) => t.replaceAll('$HOME', HOME).replaceAll('${HOME}', HOME).replace(/~\//g, HOME + '/');
  for (const d of [h(L, 'LaunchAgents'), '/Library/LaunchAgents', '/Library/LaunchDaemons']) for (const e of await list(d)) if (e.name.endsWith('.plist')) text.push(['a scheduled job', need(path.join(d, e.name))]);
  text.push(['your crontab', env((await run('crontab', ['-l'], { timeout: 5000 })).out)]);
  for (const f of ['.zshrc', '.zprofile', '.zshenv', '.zlogin', '.bashrc', '.bash_profile', '.profile', '.aliases', '.config/fish/config.fish']) {
    const t = env(need(h(f))); text.push(['your shell settings', t]);
    for (const m of t.matchAll(/(?:^|[\s;&])(?:source|\.)\s+["']?(\/[^\s"';&]+)/g)) text.push(['your shell settings', env(need(m[1]))]);
  }
  for (const f of [`${AS}/Claude/claude_desktop_config.json`, `${AS}/Code/User/mcp.json`, '.cursor/mcp.json', '.gemini/settings.json', '.claude/settings.json']) text.push(['an AI tool setup', env(need(h(f)))]);
  text.push(['an AI tool setup', env(need(h('.codex/config.toml')).replace(/^\[projects\..*$/gm, ''))]); // without the list of trusted projects
  // .claude.json names every project you opened, so read only the server setups in it.
  const cj = need(h('.claude.json'));
  if (cj) try { const j = JSON.parse(cj); text.push(['an AI tool setup', env(JSON.stringify([j.mcpServers, ...Object.values(j.projects || {}).map((p) => p?.mcpServers)]))]); } catch { text.push(['an AI tool setup', env(cj)]); }
  text.push(['pm2', need(h('.pm2/dump.pm2'))]);
  for (const k of await list(h(L, 'Jupyter/kernels'))) text.push(['a Jupyter kernel', need(h(L, 'Jupyter/kernels', k.name, 'kernel.json'))]);
  // Commands you wrote yourself.
  for (const d of ['bin', '.local/bin']) for (const e of await list(h(d))) { const p = h(d, e.name), s = lst(p); if (s?.isFile() && s.size < 300000) text.push(['a command in ~/' + d, env(need(p))]); }
  priv.useShell(text.filter(([w]) => w === 'your shell settings').map(([, t]) => t).join('\n'));
  const globals = [h('.bun/install/global/node_modules'), (await run('npm', ['root', '-g'], { timeout: 15000 })).out.trim(), h('.local/bin'), h('bin'), '/usr/local/bin', '/opt/homebrew/bin', '/usr/local/lib/node_modules', '/opt/homebrew/lib/node_modules', h('.config/yarn/link'), h('.config/yarn/global/node_modules')].filter(Boolean);
  for (const e of await list(h('.nvm/versions/node'))) globals.push(h('.nvm/versions/node', e.name, 'lib/node_modules'));
  for (const e of await list(h(L, 'pnpm/global'))) globals.push(h(L, 'pnpm/global', e.name, 'node_modules'));
  const addLink = (p) => { try { links.push(real(p)); } catch {} };
  for (const g of globals) for (const e of await list(g)) { if (e.isSymbolicLink()) addLink(path.join(g, e.name)); else if (e.isDirectory() && e.name[0] === '@') for (const s of await list(path.join(g, e.name))) if (s.isSymbolicLink()) addLink(path.join(g, e.name, s.name)); }
  refs = { text: text.map(([w, t, from]) => [w, fold(t), from]), links };
}
export function referenced(dir) {
  if (refs.links.some((l) => inside(l, dir))) return 'a command installed on this Mac';
  for (const [who, t, from] of refs.text) if (!(from && inside(from, dir)) && mentions(t, fold(dir))) return who;
  return null;
}
async function lastUse(dir) {
  let t = lst(dir)?.mtimeMs || 0, g = path.join(dir, '.git');
  if (lst(g)?.isFile()) g = path.resolve(dir, read(g).replace(/^gitdir:\s*/, '').trim());
  for (const f of ['index', 'HEAD', 'logs/HEAD']) t = Math.max(t, lst(path.join(g, f))?.mtimeMs || 0);
  for (const f of ['.next', '.next/cache', '.next/dev', 'node_modules', 'node_modules/.cache', 'node_modules/.package-lock.json', 'node_modules/.modules.yaml', '.turbo', '.venv', 'venv']) t = Math.max(t, lst(path.join(dir, f))?.mtimeMs || 0);
  // Edited but not committed files count as use too.
  const st = await git(dir, 'status', '--porcelain', '-z', '-uall');
  if (st.code !== 0 && fs.existsSync(path.join(dir, '.git'))) return NaN; // git could not answer: we do not know
  if (st.code === 0) for (const l of st.out.split('\0').slice(0, 5000)) if (l.length > 3) t = Math.max(t, lst(path.join(dir, l.slice(3)))?.mtimeMs || 0);
  return t;
}
const useMemo = new Map();
const lastUseOf = (dir) => useMemo.get(dir) || useMemo.set(dir, lastUse(dir)).get(dir);
async function projectBusy(dir) {
  if (!live.ok) return 'macOS did not say which programs are running, so debris cannot tell if this is in use.';
  const by = usedBy(dir);
  if (by) return `"${by}" is running in this project right now.`;
  const t = await lastUseOf(dir);
  if (Number.isNaN(t)) return 'git could not say if there are recent changes.';
  return Date.now() - t < DAY ? 'This project changed in the last 24 hours.' : null;
}
export const isWorktree = (dir) => !!lst(path.join(dir, '.git'))?.isFile() && /[\\/]worktrees[\\/][^\\/]+$/.test(read(path.join(dir, '.git')).trim()); // a submodule also has a .git file
// Any repository inside, below the folder itself. It may hold work that exists nowhere else.
export async function nestedRepo(dir) {
  const r = await run('find', [dir, '(', '-name', '.git', '-o', '-name', '.hg', '-o', '-name', '.jj', ')', '-prune', '-print'], { timeout: 600000 });
  if (r.code !== 0 || r.cut) return 'unreadable';
  return r.out.split('\n').find((l) => l && l !== path.join(dir, '.git')) || null;
}
const VENV_OK = new Set(['bin', 'lib', 'lib64', 'include', 'share', 'etc', 'man', 'pyvenv.cfg', '.gitignore', '.lock', 'CACHEDIR.TAG', 'Lib', 'Scripts', '.DS_Store']);
// Inside a repo, only folders that git ignores and that hold no committed file may go.
export async function gitAllows(owner, p) {
  if (!fs.existsSync(path.join(owner, '.git'))) return true;
  const [ig, tr] = await Promise.all([git(owner, 'check-ignore', '-q', p), git(owner, 'ls-files', '--', ':(icase)' + p)]);
  return ig.code === 0 && tr.code === 0 && !tr.out.trim();
}
const short = (p) => { const m = /^(.*?)\/(?:\.claude\/worktrees|\.worktrees|worktrees)\/(.+)$/.exec(p); return m ? `${path.basename(m[1])} › ${m[2]}` : path.basename(p); };

async function scanProjects(auto) {
  const repos = [], finds = [], piles = [], linkedTo = [];
  const link = (p, from) => { try { const to = real(p); if (!inside(to, from)) linkedTo.push(to); } catch {} };
  const walk = async (d, owner, depth) => {
    let es = []; try { es = await fsp.readdir(d, { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT') blind = true; }
    const names = new Set(es.map((e) => e.name));
    if (names.has('.git')) { owner = d; if (isDir(path.join(d, '.git'))) repos.push(d); }
    else if (!owner && names.has('package.json')) owner = d;
    for (const f of ['.mcp.json', '.cursor/mcp.json', '.vscode/mcp.json']) if (names.has(f.split('/')[0]) && fs.existsSync(path.join(d, f))) refs.text.push(['the AI tool setup of another project', fold(read(path.join(d, f))), path.join(d, f)]);
    const subs = [];
    for (const e of es) {
      const p = path.join(d, e.name), base = path.basename(d);
      if (e.isSymbolicLink() && Object.hasOwn(HEAVY, e.name)) link(p, owner || d);
      if (e.name === 'node_modules' && e.isDirectory()) for (const x of await ls(p)) { if (x.isSymbolicLink()) link(path.join(p, x.name), owner || d); else if (x.name[0] === '@' && x.isDirectory()) for (const y of await ls(path.join(p, x.name))) if (y.isSymbolicLink()) link(path.join(p, x.name, y.name), owner || d); }
      if (!e.isDirectory() || e.name === '.git') continue;
      if (JUNK.test(e.name)) { piles.push(p); continue; }
      const hit = Object.hasOwn(HEAVY, e.name) &&
        (e.name === 'build' ? ['ios', 'android'].includes(base) || names.has('build.gradle') || names.has('build.gradle.kts')
          : e.name === 'target' ? names.has('Cargo.toml')
          : e.name === 'node_modules' ? names.has('package.json')
          : e.name === 'Pods' ? names.has('Podfile')
          : e.name.endsWith('venv') ? fs.existsSync(path.join(p, 'pyvenv.cfg')) : true);
      if (hit) finds.push({ p, d, name: e.name, owner: owner || d });
      else if (depth > 0 && e.name !== 'node_modules') subs.push(walk(p, owner, depth - 1));
    }
    await Promise.all(subs);
  };
  await Promise.all(S.roots.map((r) => walk(r, null, 10)));
  const gate = pool(6);
  await Promise.all([
    ...(auto ? [] : piles.map((p) => gate(() => pile(p)))),
    ...finds.map((f) => gate(async () => {
      if (!(await gitAllows(f.owner, f.p))) return;
      const inGit = fs.existsSync(path.join(f.owner, '.git')), busy = await projectBusy(f.owner), idle = idleDays(Math.max((await lastUseOf(f.owner)) || 0, lst(f.p)?.mtimeMs || 0));
      let ask = busy, pick = false;
      const linked = linkedTo.some((l) => inside(l, f.owner));
      if (!ask && blind) ask = 'debris could not read everything on this Mac that may use this project.';
      if (!ask && linked) ask = 'Another project or worktree links to this project and may break.';
      if (!ask && f.name === 'node_modules' && !upHas(f.d, f.owner, NODE_LOCKS)) ask = 'No lockfile, so a new install may bring different package versions.';
      if (!ask && f.name === 'node_modules' && /(^|\/)(\.output|\.next|\.vercel|\.aws-sam|cdk\.out|dist|build|out|release)\//i.test(path.relative(f.owner, f.p))) ask = 'This looks like the output of a build, which an install does not bring back.';
      if (!ask && f.name === 'node_modules' && inGit && (await git(f.owner, 'ls-files', '--error-unmatch', '--', path.join(f.d, 'package.json'))).code !== 0) ask = 'Its package.json is not in git, so this may be the output of a build and not something an install brings back.';
      if (!ask && f.name === 'Pods' && !fs.existsSync(path.join(f.d, 'Podfile.lock'))) ask = 'No Podfile.lock, so a new install may bring different versions.';
      if (!ask && f.name.endsWith('venv') && (await ls(f.p)).some((e) => !VENV_OK.has(e.name))) ask = 'Holds files that do not belong to a Python environment.';
      if (!ask && f.name.endsWith('venv') && !upHas(f.d, f.owner, PY_SPECS)) ask = 'No list of Python packages found, so it may not be possible to rebuild.';
      if (!ask && f.name === '.gradle' && gradleHome(f.p)) ask = 'This is a Gradle home folder. It may hold passwords and settings.';
      if (!ask && ['build', 'target'].includes(f.name)) ask = 'May hold finished programs or release files.';
      const own = !ask && await priv.projectPackages(f.name, f.d, f.owner);
      if (own) ask = `${own} ${PRIVATE}`;
      const ref = referenced(f.owner);
      if (!ask && ref) ask = `This project is used by ${ref}.`;
      const nested = await nestedRepo(f.p);
      if (nested) ask = (ask ? ask + ' ' : '') + (nested === 'unreadable' ? 'debris could not look at everything in it.' : `Holds a git repository of its own: ${path.relative(f.p, nested)}. It may have work that is saved nowhere else.`);
      if (!ask && inGit) pick = idle >= (isWorktree(f.owner) ? S.config.worktreeIdleDays : S.config.idleDays);
      const checks = [];
      if (inGit) checks.push('git ignores it and it holds no committed files');
      if (!nested) checks.push('no other git repository inside');
      if (!linked && !blind) checks.push('no scanned project links to it');
      if (!ref && !blind) checks.push('not mentioned in your scheduled jobs, shell settings, ~/bin commands, installed commands or AI tool setups');
      if (f.name === 'node_modules' && upHas(f.d, f.owner, NODE_LOCKS)) checks.push('a lockfile exists to reinstall from');
      if (f.name.endsWith('venv') && upHas(f.d, f.owner, PY_SPECS)) checks.push('a Python package list exists to reinstall from');
      const it = { cat: 'proj', checks, name: `${short(f.owner)}: ${path.relative(f.owner, f.p) || f.name}`, path: f.p, owner: f.owner, kind: f.name === '.turbo' ? 'contents' : 'rm', leave: ['config.json'], inUse: !!busy && !!usedBy(f.owner), level: ask ? 'ask' : pick ? 'pick' : 'safe', redo: !SELF.has(f.name), info: ask || `No changes seen for ${idle} day${idle === 1 ? '' : 's'}.`, after: HEAVY[f.name] };
      await add(it);
      if (f.name === 'node_modules' && it.size > 8e9) it.info += ' Unusually big: it probably holds old package versions, so a fresh install shrinks it.';
    })),
    ...(auto ? [] : repos.map((r) => gate(() => scanWorktrees(r, linkedTo)))),
  ]);
}

const SKIP_KEEP = /(^|\/)(\.DS_Store|next-env\.d\.ts|.*\.tsbuildinfo)$/;
const JUNK_DIRS = new Set([...Object.keys(HEAVY), 'dist', 'coverage', '__pycache__', '.pytest_cache', '.ruff_cache', '.mypy_cache', 'out']);
export async function ignoredLeftovers(dir) {
  const r = await git(dir, 'ls-files', '-oi', '--exclude-standard', '--directory', '-z');
  // git can list both a folder and files in it. The folder covers them.
  const raw = r.out.split('\0').filter(Boolean), dirs = raw.filter((f) => f.endsWith('/'));
  const all = raw.filter((f) => !dirs.some((d) => d !== f && f.startsWith(d)));
  for (const f of all) if (/venv\/$/.test(f) && (await ls(path.join(dir, f))).some((e) => !VENV_OK.has(e.name))) return { ok: false, own: true, save: [], lose: [] }; // own files inside a Python environment
  return { ok: r.code === 0, save: all.filter((f) => (f.endsWith('/') ? !JUNK_DIRS.has(path.basename(f)) : !SKIP_KEEP.test(f))), lose: all.filter((f) => f.endsWith('/') && JUNK_DIRS.has(path.basename(f))) };
}
export async function worktreeState(dir) {
  const st = await git(dir, '-c', 'status.showUntrackedFiles=all', 'status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none');
  if (st.code !== 0 || st.out.trim()) return null; // uncommitted work: never offered
  const v = await git(dir, 'ls-files', '-v', '-z'); // files git was told to ignore changes in
  if (v.code !== 0 || v.out.split('\0').some((l) => /^[a-zS] /.test(l) && lst(path.join(dir, l.slice(2))))) return null;
  if (await nestedRepo(dir)) return null; // another worktree or repository inside
  const br = (await git(dir, 'symbolic-ref', '-q', '--short', 'HEAD')).out.trim();
  if (!br && !(await git(dir, 'for-each-ref', '--contains', 'HEAD', '--count=1', 'refs/heads', 'refs/remotes', 'refs/tags')).out.trim()) return null; // commits only live here
  return { br, n: +(await git(dir, 'rev-list', '--count', 'HEAD', '--not', '--remotes')).out.trim() || 0 };
}
async function scanWorktrees(repo, linkedTo) {
  for (const b of (await git(repo, 'worktree', 'list', '--porcelain')).out.trim().split('\n\n').slice(1)) {
    const dir = /^worktree (.+)$/m.exec(b)?.[1];
    if (!dir || /^locked/m.test(b) || !isDir(dir)) continue;
    const s = await worktreeState(dir); if (!s) continue;
    const left = await ignoredLeftovers(dir); if (!left.ok) continue;
    const busy = await projectBusy(dir), ref = referenced(dir), n = left.save.length, idle = idleDays(await lastUseOf(dir));
    // Aggressive takes a worktree only when it is quiet, nothing points to it, its commits are on a named branch, and no finished programs would go.
    let bare = false;
    for (const f of left.lose) {
      const b = path.basename(f), d = path.dirname(path.join(dir, f));
      if (b.endsWith('venv') ? !upHas(d, dir, PY_SPECS) : b === 'node_modules' ? !upHas(d, dir, NODE_LOCKS) : b === 'Pods' ? !lst(path.join(d, 'Podfile.lock')) : b === '.gradle' && gradleHome(path.join(dir, f))) bare = true;
      else if (!bare && await priv.projectPackages(b, d, dir)) bare = true;
    }
    const done = !busy && !bare && !linkedTo.some((l) => inside(l, dir)) && !ref && !blind && s.br && idle >= S.config.idleDays && !left.lose.some((f) => /(^|\/)(build|target|dist|out)\/$/.test(f));
    await add({ cat: 'wt', name: short(dir) === path.basename(dir) ? `${path.basename(repo)} › ${path.basename(dir)}` : short(dir), path: dir, repo, lose: left.lose, copied: left.save.map((f) => path.join(dir, f)), kind: 'worktree', level: 'ask', aggressive: done ? 'erase' : undefined, inUse: !!usedBy(dir), checks: ['no uncommitted changes or untracked files', 'no other git repository inside', s.br ? 'its commits are on a branch that stays' : 'its commits are on another branch or tag', 'git does not mark it as locked'],
      info: [ref ? `Used by ${ref}.` : '', busy || `No changes seen for ${idle} days.`, s.br ? `Branch ${s.br} stays${s.n ? `, with ${s.n} unpushed commit${s.n > 1 ? 's' : ''}` : ''}.` : 'Its commits stay in the repo.', left.lose.length ? `Not copied, so these are lost: ${left.lose.join(' ')}${left.lose.some((f) => /(^|\/)(build|target|dist|out)\/$/.test(f)) ? ' (build folders may hold finished programs)' : ''}` : ''].filter(Boolean).join(' '),
      after: n ? `First copied to ~/_worktree-leftovers, because git ignores ${n > 1 ? 'them' : 'it'}: ${left.save.join(' ')}` : 'Removes the whole worktree folder.' }, 0);
  }
}

// ───────────────────────── worth checking
async function scanLook() {
  const look = (name, p, info, after) => { if (isDir(p)) return add({ cat: 'look', name, path: p, level: 'look', kind: 'look', info, after }, LOOK_MIN); };
  for (const [n, p, i, a] of LOOK) look(n, h(p), i, a);
  for (const e of await ls(h(AS))) if (e.isDirectory() && !['MobileSync', 'Steam'].includes(e.name)) look(`App data: ${e.name}`, h(AS, e.name), APP_DATA, 'Look for a storage or cache setting inside the app. If you removed the app, check the folder in Finder.');
  const snaps = (await run('tmutil', ['listlocalsnapshots', '/'], { timeout: 15000 })).out.split('\n').filter((l) => l.includes('com.apple.TimeMachine')).length;
  if (snaps) S.notes.push(`macOS keeps ${snaps} local Time Machine snapshot${snaps > 1 ? 's' : ''}. Space you free may show up only after they expire, usually within 24 hours.`);
}

// ───────────────────────── run it all
export function findRoots(extra = []) {
  const want = ['apps', 'Developer', 'Projects', 'projects', 'code', 'Code', 'dev', 'src', 'Sites', 'repos', 'workspace', 'work', 'git', 'GitHub'].map((d) => h(d));
  for (const e of fs.readdirSync(HOME, { withFileTypes: true })) if (e.isDirectory() && !e.name.startsWith('.') && !JUNK.test(e.name) && ['.git', 'package.json'].some((f) => fs.existsSync(h(e.name, f)))) want.push(h(e.name));
  const ids = new Set(), out = [];
  for (const d of [...want, ...extra]) try {
    const at = real(d), s = fs.statSync(at), id = s.dev + ':' + s.ino;
    if (s.isDirectory() && !inside(HOME, at) && !ids.has(id)) { ids.add(id); out.push(at); }
  } catch {}
  return out.filter((d) => !out.some((o) => !same(o, d) && inside(d, o)));
}
export async function scan({ auto = false, roots = [] } = {}) {
  const my = ++S.id;
  Object.assign(S, { items: [], notes: [], pending: 0, scanning: true, config: loadConfig() });
  S.roots = findRoots([...S.config.roots.map(full), ...roots]);
  keep = S.config.keep.flatMap((k) => (k.startsWith('item:') ? k : [...new Set([plain(k), full(k)])]));
  for (const k of keep) if (!k.startsWith('item:') && !lst(k)) S.notes.push(`Your settings protect ${tilde(k)}, but nothing is there. Check the spelling.`); seen = new Set(); blocked = 0; elsewhere = 0; useMemo.clear(); S.changed();
  await Promise.all([refreshLive(), loadRefs()]);
  if (my !== S.id) return;
  const step = (p) => p.catch((e) => S.notes.push('One scan step failed: ' + e.message));
  await step(scanDev(auto)); // named entries first, so the general cache scan skips them
  await Promise.all([scanXcode(auto), scanDocker(auto), scanApps(auto), scanProjects(auto), ...(auto ? [] : [scanPiles(), scanLook()])].map(step));
  while (S.pending > 0 && my === S.id) await new Promise((r) => setTimeout(r, 50));
  if (my !== S.id) return;
  // Project setups are read during the scan, so ask once more who points to what a cleanup would take.
  for (const i of S.items) if ((i.derived || i.cachesOnly) && i.level === 'safe') { const by = (i.paths || [i.path]).map(referenced).find(Boolean); if (by) Object.assign(i, { level: 'ask', never: true, info: `Used by ${by}. ${i.info || ''}` }); }
  if (!live.ok) S.notes.unshift('macOS did not list open files, so nothing is recommended or erased with one click.');
  if (elsewhere) S.notes.push(`${elsewhere} cache${elsewhere > 1 ? 's are' : ' is'} not listed because a link puts ${elsewhere > 1 ? 'them' : 'it'} outside your home folder.`);
  if (blocked) S.notes.push(`${blocked} folder${blocked > 1 ? 's are' : ' is'} hidden because macOS blocks this terminal from reading ${blocked > 1 ? 'them' : 'it'}.`);
  S.scanning = false; S.changed();
}

// Count a folder inside another listed folder only once, and leave out what debris will not erase.
export function sum(list) {
  if (list.some((i) => i.level !== 'look')) list = list.filter((i) => i.level !== 'look');
  const on = list.filter((i) => i.state !== 'done'), ps = new Set(on.map((i) => i.path).filter(Boolean));
  const under = (p) => { for (let d = path.dirname(p); d.length > 1; d = path.dirname(d)) if (ps.has(d)) return true; return false; };
  let t = 0; const shares = new Map();
  for (const i of on) {
    const own = i.path ? [i.path] : i.kind === 'files' ? [] : i.paths || [];
    if (own.length && own.every(under)) continue;
    if (i.share) { const s = shares.get(i.share.id) || { sum: 0, max: i.share.max ?? Infinity }; s.sum += i.size || 0; shares.set(i.share.id, s); } else t += i.size || 0;
  }
  for (const s of shares.values()) t += Math.min(s.sum, s.max);
  return t;
}
export { fmt };
