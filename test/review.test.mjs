// One test for each way the first safety review broke debris.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { HOME, p, exists, fill, text, sh, setOpen, calls, project, age } from './fixture.mjs';

const git = (dir, ...a) => sh('git', a, p(dir));
const idle = (n, o) => { const f = project(`apps/${n}`, o); fill(`apps/${n}/node_modules/a`); f(); };
for (const n of ['keepSlash', 'keepLink', 'busy', 'libA', 'mcp', 'cmd', 'café', 'argv']) idle(n);
fs.symlinkSync(p('apps/keepLink'), p('shortcut'));
project('apps/appB'); fs.mkdirSync(p('apps/appB/node_modules')); fs.symlinkSync('../../libA', p('apps/appB/node_modules/libA'));
text('.claude.json', JSON.stringify({ projects: { [p('apps/busy')]: {} }, mcpServers: { x: { args: [p('apps/mcp/i.js')] } } })); text('bin/go', `#!/bin/sh\ncd ~/apps/cmd && node x\n`);
const venv = project('apps/venv'); text('apps/venv/requirements.txt', 'x'); git('apps/venv', 'add', '-A'); git('apps/venv', 'commit', '-qm', 'r'); fill('apps/venv/.venv/lib/a'); text('apps/venv/.venv/pyvenv.cfg'); fs.mkdirSync(p('apps/venv/.venv/src/foo'), { recursive: true }); git('apps/venv/.venv/src/foo', 'init', '-q'); text('apps/venv/.venv/src/foo/work.py', 'x'); venv();
const out = project('apps/out', { ignore: 'node_modules\n.output\n' }); text('apps/out/.output/server/package.json', '{}'); fill('apps/out/.output/server/node_modules/a'); out();
const pods = project('apps/pods', { ignore: 'Pods\n' }); text('apps/pods/ios/Podfile'); git('apps/pods', 'add', '-A'); git('apps/pods', 'commit', '-qm', 'p'); fill('apps/pods/ios/Pods/a'); pods();
const just = project('apps/just'); just(); fill('apps/just/node_modules/a');
project('apps/subsrc'); project('apps/super'); sh('git', ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', p('apps/subsrc'), 'sub'], p('apps/super')); git('apps/super', 'commit', '-qm', 's'); fill('apps/super/sub/node_modules/a'); age('apps/super/sub', 5);
const W = project('apps/w', { ignore: 'node_modules\n.worktrees\ndata\ndist\n' }); for (const w of ['plain', 'outer', 'hidden', 'skip']) git('apps/w', 'worktree', 'add', '-q', '-b', w, `.worktrees/${w}`); W();
git('apps/w/.worktrees/outer', 'worktree', 'add', '-q', '-b', 'inner', '.worktrees/inner'); text('apps/w/.worktrees/outer/.worktrees/inner/new.ts', 'x');
git('apps/w', 'config', 'status.showUntrackedFiles', 'no'); text('apps/w/.worktrees/hidden/new.ts', 'x');
git('apps/w/.worktrees/skip', 'update-index', '--skip-worktree', 'package.json'); text('apps/w/.worktrees/skip/package.json', '{"mine":1}');
text('apps/w/.worktrees/plain/data/dev.sqlite', 'rows'); text('apps/w/.worktrees/plain/dist/x.js', 'x');
fill('Documents/site/_old'); git('Documents/site', 'init', '-q'); git('Documents/site', 'add', '-A'); git('Documents/site', 'commit', '-qm', 'x');
for (const v of ['1.0.0', '2.0.0']) fill(`.vscode/extensions/a.b-${v}`); const E = '.vscode/extensions/extensions.json'; text(E, JSON.stringify([{ identifier: { id: 'a.b' }, relativeLocation: 'a.b-2.0.0' }]));
text('.config/debris/config.json', JSON.stringify({ keep: ['~/.gradle/caches', '~/apps/keepSlash/', p('shortcut'), '~/.cache/uv'], auto: { every: 'day', at: 12 } })); fill('.cache/uv/a');
// second review
fill('elsewhere/gradle/a'); fs.symlinkSync(p('elsewhere/gradle'), p('.gradle')); fs.mkdirSync(p('elsewhere/gradle/caches')); fill('elsewhere/gradle/caches/a'); fill('elsewhere/gradle/wrapper/dists/a');
for (const w of ['deploy', 'pyown']) git('apps/w', 'worktree', 'add', '-q', '-b', w, `.worktrees/${w}`);
text('apps/w/.git/info/exclude', '.env\n*.log\n.venv\nsettings.local.json\n'); text('apps/w/.worktrees/deploy/deploy/.env', 'S'); text('apps/w/.worktrees/deploy/.claude/settings.local.json', '{}'); text('apps/w/.worktrees/deploy/run.log', 'l');
text('apps/w/.worktrees/pyown/.venv/pyvenv.cfg'); text('apps/w/.worktrees/pyown/.venv/analysis.py', 'mine');
text('apps/nogit/package.json', '{}'); text('apps/nogit/bun.lock'); text('apps/nogit/.output/server/package.json', '{}'); fill('apps/nogit/.output/server/node_modules/a');
setOpen([['node', p('apps/caf\\xc3\\xa9/x')]]); text('args.txt', `77 node ${p('apps/argv/server.js')}\n`);

const { S, scan } = await import('../src/scan.mjs');
const { erase, lock, explain } = await import('../src/erase.mjs');
const { live, inside, loadConfig, saveConfig, wid, clean } = await import('../src/system.mjs');
const { autoRun, autoStatus } = await import('../src/auto.mjs');
const get = (n) => S.items.find((i) => (typeof n === 'string' ? i.name === n : n.test(i.name))), level = (n) => get(`${n}: node_modules`)?.level;
after(() => fs.rmSync(HOME, { recursive: true, force: true }));
await scan();

test('C1 folder names are compared like macOS does', () => { assert.ok(inside('/Users/a/Projects/x', '/users/A/projects')); assert.ok(inside('/a/cafe\u0301/x', '/a/caf\u00e9')); assert.ok(!inside('/a/bc', '/a/b')); });
test('C2 M13 the keep list understands slashes, links and cache folders', () => { for (const n of ['keepSlash', 'keepLink']) assert.equal(level(n), undefined, n); assert.ok(!get('uv cache')); assert.ok(level('busy')); });
test('C2 a path that is not a full path is refused', async () => { const c = loadConfig(); saveConfig({ ...c, keep: ['apps/x'] }); await assert.rejects(scan(), /full path/); saveConfig(c); });
test('C4 a repository inside a Python environment needs a look', () => { const i = get('venv: .venv'); assert.equal(i.level, 'ask'); assert.match(i.info, /git repository of its own/); });
test('C6 worktrees with hidden work are never offered', () => { assert.ok(get('w › plain')); for (const w of ['outer', 'hidden', 'skip']) assert.ok(!get(`w › ${w}`), w); });
test('C6 M7 ignored folders are copied out of a worktree', async () => {
  const i = get('w › plain'); assert.match(i.after, /data\//); assert.match(i.info, /so these are lost: dist\/.*finished programs/); assert.equal(await erase(i, { confirmed: true }), null);
  const [d] = fs.readdirSync(p('_worktree-leftovers')); assert.equal(fs.readFileSync(p('_worktree-leftovers', d, 'data/dev.sqlite'), 'utf8'), 'rows'); assert.ok(!exists('apps/w/.worktrees/plain'));
});
test('N1 the keep list holds for folders behind a link', async () => {
  assert.ok(!get('Gradle caches')); const i = get('Gradle versions'); assert.equal(i.path, p('elsewhere/gradle/wrapper/dists')); const c = loadConfig(); saveConfig({ ...c, keep: [...c.keep, i.id] }); await scan(); assert.ok(!get('Gradle versions')); saveConfig(c); await scan();
});
test('N2 own files in a Python environment keep the whole worktree', () => assert.ok(!get('w › pyown')));
test('a build folder in a worktree is called lost, not rebuildable', () => assert.ok(!S.items.some((i) => /can be rebuilt/.test(i.info || '') && i.cat === 'wt')));
test('N4 every ignored file is copied once', async () => {
  const i = get('w › deploy'), before = fs.readdirSync(p('_worktree-leftovers')); assert.equal(await erase(i, { confirmed: true }), null); const d = fs.readdirSync(p('_worktree-leftovers')).find((x) => !before.includes(x));
  for (const f of ['deploy/.env', '.claude/settings.local.json', 'run.log']) assert.ok(exists('_worktree-leftovers', d, f), f);
});
test('N6 a nested repository does not hide that a project is running', async () => {
  const was = fs.readFileSync(p('open.txt'), 'utf8'); setOpen([['python3', p('apps/venv/x')]]); await scan(); assert.match(get('venv: .venv').info, /running in this project.*git repository of its own/); text('open.txt', was); await scan();
});
test('H13 build output outside git needs a look too', () => assert.equal(get(/^nogit/).level, 'ask'));
test('H1 a confirmation does not cover a use the popup did not show', async () => {
  const i = get('busy: node_modules'), was = fs.readFileSync(p('open.txt'), 'utf8'); setOpen([['bun', p('apps/busy/x')]]); live.at = 0;
  assert.match(await erase(i, { confirmed: true }), /started using it/); assert.ok(exists('apps/busy/node_modules/a')); text('open.txt', was); live.at = 0;
});
test('H5 linked projects, AI tools and own commands count as use', () => { for (const n of ['libA', 'mcp', 'cmd']) assert.equal(level(n), 'ask', n); assert.equal(level('busy'), 'pick', 'only being listed in .claude.json is not use'); });
test('C3 H11 running scripts and accented names are seen as in use', () => { for (const n of ['argv', 'café']) { assert.equal(level(n), 'ask', n); assert.match(get(`${n}: node_modules`).info, /running/); } });
test('H6 Docker on another computer is left alone', async () => { const n = calls('docker').split('\n').length; text('dockerhost.txt', 'ssh://prod'); await scan(); assert.ok(!S.items.some((i) => i.cat === 'docker')); assert.equal(calls('docker').split('\n').length, n + 1); text('dockerhost.txt', 'unix:///x.sock'); });
test('H9 a new install and a submodule are not "idle"', () => { assert.equal(level('just'), 'ask'); assert.equal(level('sub'), 'safe'); });
test('H10 protecting a row survives a new count', async () => { const c = loadConfig(); saveConfig({ ...c, keep: [...c.keep, get(/^VS Code/).id] }); fill('.vscode/extensions/a.b-1.5.0'); await scan(); assert.ok(!get(/^VS Code/)); });
test('H13 M8 build output and Pods without a lockfile need a look', () => { assert.equal(get(/^out: .*\.output/).level, 'ask'); assert.equal(get(/Pods$/).level, 'ask'); });
test('M1 M2 without a complete list of open files nothing is one click', async () => { const was = fs.readFileSync(p('open.txt'), 'utf8'); text('open.txt', 'p9\ncx\nn/tmp/x\n'); await scan(); assert.ok(S.items.every((i) => ['ask', 'look'].includes(i.level))); text('open.txt', was); });
test('M3 if something cannot be read, no project is recommended', { skip: process.getuid() === 0 }, async () => { fs.chmodSync(p('apps/appB'), 0); await scan(); assert.ok(!S.items.some((i) => i.cat === 'proj' && i.level !== 'ask')); fs.chmodSync(p('apps/appB'), 0o755); });
test('M4 a lock left by a crash does not block', () => { text('.config/debris/lock', ''); assert.equal(lock(), true); assert.equal(lock(), false); text('.config/debris/lock', `${process.pid} Mon Jan  1 00:00:00 2001`); assert.equal(lock(), true); fs.unlinkSync(p('.config/debris/lock')); });
test('M6 committed folders are never junk', () => assert.ok(!get('_old')));
test('H8 M11 automatic cleanup needs its setting', async () => { await scan(); fs.unlinkSync(p('.config/debris/config.json')); await autoRun(); assert.ok(exists('apps/busy/node_modules/a')); assert.match(await autoStatus(), /erases nothing while this is off/); });
test('M16 wide names keep their characters', () => { assert.equal(clean('日本'), '日本'); assert.equal(wid('日本a'), 5); });
