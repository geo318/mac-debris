// A fake home folder with stand-ins for macOS tools. Nothing here touches the real home.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'debris-test-')));
export const p = (...a) => path.join(HOME, ...a);
export const exists = (...a) => fs.existsSync(p(...a));
export function fill(rel, mb = 11) { fs.mkdirSync(p(rel), { recursive: true }); fs.writeFileSync(p(rel, 'blob'), Buffer.alloc(mb * 1e6, 1)); }
export function text(rel, s = '') { fs.mkdirSync(path.dirname(p(rel)), { recursive: true }); fs.writeFileSync(p(rel), s); }
export const old = (rel, days) => { const t = new Date(Date.now() - days * 86400000); fs.lutimesSync(p(rel), t, t); };
export const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
const stub = (name, body) => { text('bin/' + name, '#!/bin/sh\n' + body + '\n'); fs.chmodSync(p('bin', name), 0o755); };
export const setOpen = (list) => text('open.txt', ['pSELF', 'cnode', 'n/dev/null', 'p1', 'cloginwindow', 'n/dev/null', ...list.flatMap(([who, f], i) => [`p${i + 2}`, 'c' + who, 'n' + f])].join('\n') + '\n');
export const calls = (name) => { try { return fs.readFileSync(p(name + '.log'), 'utf8'); } catch { return ''; } };

export function project(rel, { days = 40, lock = true, ignore = 'node_modules\n.next\n.env\n.worktrees\n.venv\nbuild\ndist-data\n' } = {}) {
  text(`${rel}/package.json`, '{}'); text(`${rel}/.gitignore`, ignore); if (lock) text(`${rel}/bun.lock`);
  sh('git', ['init', '-q', '-b', 'main'], p(rel)); sh('git', ['add', '-A'], p(rel)); sh('git', ['commit', '-qm', 'i'], p(rel));
  return () => age(rel, days);
}
export function age(rel, days) {
  let g = p(rel, '.git'); if (fs.statSync(g).isFile()) g = path.resolve(p(rel), fs.readFileSync(g, 'utf8').replace(/^gitdir:\s*/, '').trim());
  for (const f of [p(rel), ...['index', 'HEAD', 'logs/HEAD'].map((x) => path.join(g, x)), p(rel, '.next'), p(rel, 'node_modules'), p(rel, '.venv'), p(rel, 'Pods')]) if (fs.existsSync(f)) { const t = new Date(Date.now() - days * 86400000); fs.utimesSync(f, t, t); }
}

process.env.HOME = HOME; process.env.DEBRIS_TEST = '1'; process.env.PATH = p('bin') + ':' + process.env.PATH;
for (const k of Object.keys(process.env)) if (/^(p?npm_config_|PIP_|UV_|BUN_CONFIG|YARN_|GOPR|GONO)/i.test(k)) delete process.env[k]; // npm test and CI set these
for (const k of ['ANDROID_HOME', 'ANDROID_SDK_ROOT', 'UV_LINK_MODE', 'UV_CACHE_DIR']) delete process.env[k];
stub('lsof', `sed "s/^pSELF/p$PPID/" ${HOME}/open.txt`);
stub('ps', `case "$*" in *lstart*) exec /bin/ps "$@";; *args*) cat ${HOME}/args.txt 2>/dev/null; exit 0;; *) cat ${HOME}/ps.txt 2>/dev/null; exit 0;; esac`);
stub('crontab', 'exit 1'); stub('open', 'exit 0'); stub('osascript', 'exit 0'); stub('npm', 'exit 1'); stub('tmutil', 'exit 0'); stub('getconf', 'exit 1');
stub('trash', `mkdir -p ${HOME}/.Trash && mv "$1" ${HOME}/.Trash/$(basename "$1").$$`); process.env.DEBRIS_TRASH = p('bin/trash');
stub('launchctl', `echo "$*" >> ${HOME}/launchctl.log`);
stub('uv', `[ "$2" = dir ] && echo ${HOME}/.cache/uv; echo "$*" >> ${HOME}/uv.log`);
stub('pnpm', `[ "$2" = path ] && echo ${HOME}/Library/pnpm/store/v10; echo "$*" >> ${HOME}/pnpm.log`);
stub('xcrun', `echo "$*" >> ${HOME}/xcrun.log; case "$*" in *devices*) cat ${HOME}/sims.json;; *"match list"*) echo '{"iphoneos27.1":{"chosenRuntimeBuild":"24B1","sdkBuild":"24B1"}}';; *"runtime list"*) echo '{"A":{"identifier":"A","build":"24B1","sizeBytes":9000000000,"runtimeIdentifier":"com.apple.CoreSimulator.SimRuntime.iOS-27-1"},"B":{"identifier":"B","build":"23F7","sizeBytes":9000000000,"runtimeIdentifier":"com.apple.CoreSimulator.SimRuntime.iOS-26-5"}}';; esac`);
stub('docker', `echo "$*" >> ${HOME}/docker.log
[ "$1" = context ] && { cat ${HOME}/dockerhost.txt; exit; }
[ "$1" = --host ] && shift 2
case "$1 $2" in
 "system df") echo '{"Type":"Images","Size":"9GB","Reclaimable":"6GB (51%)"}'; echo '{"Type":"Local Volumes","Size":"3GB","Reclaimable":"3GB"}'; echo '{"Type":"Build Cache","Size":"4.1GB","Reclaimable":"4.1GB"}';;
 "ps -aq") echo c1;;
 "inspect --format") echo "sha256:used postgres:16";;
 "image inspect") case "$5" in old:1) echo sha256:idle;; w:3) echo sha256:other;; w:*) echo "sha256:w\${5#w:}";; esac;;
 "image ls") for n in 1 2 3 4 5; do echo "{\\"ID\\":\\"sha256:w$n\\",\\"Repository\\":\\"w\\",\\"Tag\\":\\"$n\\",\\"Size\\":\\"1.9GB\\",\\"CreatedAt\\":\\"2026-12-0$n 10:00:00 +0400 +04\\",\\"CreatedSince\\":\\"$n weeks ago\\"}"; done; echo '{"ID":"sha256:used","Repository":"postgres","Tag":"16","Size":"400MB"}'; echo '{"ID":"sha256:idle","Repository":"old","Tag":"1","Size":"700MB"}'; echo '{"ID":"sha256:none","Repository":"<none>","Tag":"<none>","Size":"300MB"}';;
esac`);
setOpen([]); text('dockerhost.txt', 'unix:///var/run/docker.sock');
text('sims.json', JSON.stringify({ devices: { 'com.apple.CoreSimulator.SimRuntime.iOS-26-1': [
  { udid: 'U1', name: 'Mine', state: 'Shutdown', isAvailable: true, lastBootedAt: '2026-12-01T00:00:00Z' }, { udid: 'U2', name: 'Running', state: 'Booted', isAvailable: true },
  { udid: 'U3', name: 'New', state: 'Shutdown', isAvailable: true }, { udid: 'U5', name: 'Undated', state: 'Shutdown', isAvailable: true }, { udid: 'U6', name: 'Large', state: 'Shutdown', isAvailable: true }], 'com.apple.CoreSimulator.SimRuntime.iOS-18-0': [{ udid: 'U4', name: 'Gone', state: 'Shutdown', isAvailable: false, lastBootedAt: '2026-01-01T00:00:00Z' }] } }));
