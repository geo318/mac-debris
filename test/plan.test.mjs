// What the default and the aggressive cleanup include, and what neither may touch.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { HOME, p, exists, fill, text, sh, setOpen, project, age, calls } from './fixture.mjs';

const X = 'MyApp-abcdefghijklmnopqrstuvwxyzab';
const bun = (d) => { fill(`${d}/react@19.0.0@@@1`); fill(`${d}/@types/node@22.0.0@@@1`); fs.mkdirSync(p(d, 'react'), { recursive: true }); fs.symlinkSync('../react@19.0.0@@@1', p(d, 'react/19.0.0@@@1')); text(`${d}/abc.npm`, 'x'); };
const xcode = (d) => { fill(`${d}/${X}/Build/Products`); text(`${d}/${X}/info.plist`); fill(`${d}/ModuleCache.noindex/a`); };
text('_to_delete/package.json', '{}'); bun('_to_delete/bun-install-cache'); xcode('_to_delete/DerivedData');                       // like the real one
bun('apps/a/_to_delete/cache'); text('apps/a/_to_delete/notes.txt', 'mine');               // one own file
xcode('apps/b/_to_delete/DerivedData'); text(`apps/b/_to_delete/DerivedData/${X}/Logs/Test/run.xcresult/x`, 'r'); // test results
text('apps/c/_to_delete/DerivedData/report.docx', 'mine');                                  // only the name fits
bun('apps/d/_to_delete/cache'); text('apps/d/_to_delete/cache/react/mine.txt', 'mine');    // own file deep inside
text('apps/e/_to_delete/.env', 'S=1');
xcode('apps/i/_to_delete/DerivedData'); text(`apps/i/_to_delete/DerivedData/${X}/Build/Products/Release/MyApp.ipa`, 'app');
text('apps/j/package.json', '{}'); fill('apps/j/.gradle/x'); text('apps/j/.gradle/gradle.properties', 'pw=1');
xcode('apps/k/_to_delete/DD'); fill(`apps/k/_to_delete/DD/${X}/Build/Products/Release/My.app`); text('apps/k/_to_delete/.gitignore', '*'); sh('git', ['init', '-q', p('apps/l/_to_delete')]);
const M = 'Server-abcdefghijklmnopqrstuvwxyzab'; fill(`Library/Developer/Xcode/DerivedData/${M}/Build/Products`); text('apps/m/.mcp.json', JSON.stringify({ x: p(`Library/Developer/Xcode/DerivedData/${M}/Build/Products/srv`) }));
text('apps/f/_old/x', 'mine'); text('apps/_worktree-leftovers-1/_to_delete/.env', 'S');
xcode('apps/g/_to_delete/DerivedData'); bun('apps/h/_to_delete/cache');
fill('.cache/uv/a'); fill('.npm/_cacache/a'); text('.npm/_cacache/index-v5/1', '{"key":"make-fetch-happen:request-cache:https://registry.npmjs.org/x"}'); fill('Library/Caches/ms-playwright/chromium-1/a'); fill('Library/Caches/com.unknown.app/a'); fill('.android/avd/a'); fill('Library/Caches/JetBrains/WebStorm2026.2/LocalHistory');
fill('Library/Developer/Xcode/Archives/2026-10-01'); fill('Library/Application Support/MobileSync/Backup/abcd1234'); text('Downloads/app.dmg', Buffer.alloc(12e6, 1));
xcode('Library/Developer/Xcode/DerivedData');
const T = 'Tested-abcdefghijklmnopqrstuvwxyzab'; fill(`Library/Developer/Xcode/DerivedData/${T}/Logs/Test/r.xcresult`);
for (const [n, days] of [['idle', 40], ['fresh', 5]]) { const f = project(`apps/${n}`, { days }); fill(`apps/${n}/node_modules/a`); f(); }
const w = project('apps/w'); for (const b of ['quiet', 'new', 'dist', 'dirty', 'py']) sh('git', ['worktree', 'add', '-q', '-b', b, `.worktrees/${b}`], p('apps/w'));
text('apps/w/.git/info/exclude', 'dist\n'); text('apps/w/.worktrees/dist/dist/app', 'x'); text('apps/w/.worktrees/dirty/x', 'x'); fill('apps/w/.worktrees/quiet/node_modules/a'); w();
text('apps/w/.worktrees/py/.venv/pyvenv.cfg'); fs.mkdirSync(p('apps/w/.worktrees/py/.venv/lib'));
for (const b of ['quiet', 'dist', 'dirty', 'py']) age(`apps/w/.worktrees/${b}`, 40);
setOpen([['node', p('apps/h/_to_delete/cache/x')]]);

const { S, scan } = await import('../src/scan.mjs');
const { plan, cacheKind } = await import('../src/plan.mjs');
const { erase } = await import('../src/erase.mjs');
const { live } = await import('../src/system.mjs');
after(() => fs.rmSync(HOME, { recursive: true, force: true }));
await scan();
const how = (rel, aggressive) => plan(aggressive).find((x) => (x.it.path ? [x.it.path] : x.it.paths || []).includes(p(rel)))?.how;
const named = (n, aggressive) => plan(aggressive).find((x) => n.test(x.it.name))?.how;

test('caches in _to_delete are recognised and erased', async () => {
  assert.equal(await cacheKind(p('_to_delete/bun-install-cache')), 'Bun downloads');
  for (const d of ['_to_delete/bun-install-cache', '_to_delete/DerivedData', 'apps/a/_to_delete/cache']) assert.equal(how(d, false), 'erase', d);
});
test('anything not recognised only ever goes to the Trash', () => {
  for (const a of [false, true]) for (const d of ['a/_to_delete/notes.txt', 'b/_to_delete/DerivedData', 'c/_to_delete/DerivedData', 'd/_to_delete/cache', 'e/_to_delete/.env', 'i/_to_delete/DerivedData', 'k/_to_delete/DD', 'l/_to_delete']) assert.equal(how(`apps/${d}`, a), 'trash', d);
});
test('default: only what comes back by itself', () => {
  assert.equal(how('apps/idle/node_modules', false), 'erase'); assert.equal(named(/^npm download/, false), 'erase'); assert.equal(how(`Library/Developer/Xcode/DerivedData/${X}`, false), 'erase');
  for (const n of [/^Playwright/, /^Image/, /\u203a [^:]*$/, /^Installer/, /^Xcode build data: Tested/]) assert.equal(named(n, false), undefined, String(n));
  assert.equal(how('apps/fresh/node_modules', false), undefined);
});
test('aggressive adds what must be installed, built or downloaded again', () => {
  assert.equal(how('apps/fresh/node_modules', true), 'erase'); assert.equal(named(/^Playwright/, true), 'erase'); assert.equal(named(/^Installer/, true), 'trash');
  assert.equal(how('apps/w/.worktrees/quiet', true), 'erase'); assert.equal(how('apps/w/.worktrees/quiet/node_modules', true), undefined, 'goes with its worktree');
  for (const b of ['new', 'dist', 'dirty', 'py']) assert.equal(how(`apps/w/.worktrees/${b}`, true), undefined, b);
});
test('neither touches things in use, unknown or irreplaceable', () => {
  for (const a of [false, true]) {
    for (const r of ['apps/h/_to_delete/cache', 'apps/f/_old', 'apps/_worktree-leftovers-1', '.android/avd', 'Library/Caches/com.unknown.app', 'Library/Caches/JetBrains/WebStorm2026.2', 'Library/Developer/Xcode/Archives/2026-10-01', 'Library/Application Support/MobileSync/Backup/abcd1234']) assert.equal(how(r, a), undefined, r);
    assert.equal(named(/^Simulator|^Trash$|^Image|older images|: Tested/, a), undefined);
  }
});
test('a cache folder that got another file since the scan is kept', async () => {
  const i = S.items.find((x) => x.paths?.includes(p('apps/g/_to_delete/DerivedData'))); text('apps/g/_to_delete/DerivedData/mine.txt', 'x');
  assert.match(await erase(i), /does not recognise/); assert.ok(exists('apps/g/_to_delete/DerivedData/mine.txt'));
});
test('second review: Gradle homes, tools run from build data, and rows debris distrusts', async () => {
  for (const a of [false, true]) { assert.equal(how('apps/j/.gradle', a), undefined); assert.equal(how('apps/k/_to_delete/.gitignore', a), undefined); }
  assert.match(await erase(S.items.find((i) => /Build data: Server/i.test(i.name))), /used by|confirmation/); assert.ok(exists(`Library/Developer/Xcode/DerivedData/${M}`));
  assert.equal(S.items.find((i) => /: Tested$/.test(i.name)).level, 'ask');
});
test('third review: a home _to_delete with a package.json is listed, and used build data is not planned', () => {
  assert.equal(how('_to_delete/package.json', false), 'trash'); const i = S.items.find((x) => /build data: Server/.test(x.name)); assert.equal(i.level, 'ask'); assert.match(i.info, /Used by/); assert.equal(how(`Library/Developer/Xcode/DerivedData/${M}`, true), undefined);
});
test('debris clean: a dry run erases nothing, the real run keeps to the plan', () => {
  const run = (...a) => execFileSync(process.execPath, [path.resolve('src/cli.mjs'), 'clean', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.match(run('--dry-run'), /Moved to the Trash[\s\S]*Dry run: nothing was erased/); assert.ok(exists('_to_delete/DerivedData'));
  assert.throws(() => run(), /--yes/); assert.ok(exists('_to_delete/DerivedData'));
  assert.match(run('--yes'), /Done[\s\S]*Empty the Trash/); assert.ok(!exists('_to_delete/DerivedData')); assert.ok(!exists('_to_delete/bun-install-cache')); assert.ok(exists('_to_delete'), 'the folder stays'); assert.ok(!exists('apps/idle/node_modules'));
  for (const k of ['apps/fresh/node_modules/a', 'apps/w/.worktrees/quiet', 'Downloads/app.dmg', '.android/avd/a', 'Library/Caches/ms-playwright/chromium-1/a']) assert.ok(exists(k), k); 
  assert.ok(!exists('apps/a/_to_delete/notes.txt')); assert.ok(fs.readdirSync(p('.Trash')).some((n) => n.startsWith('notes.txt')), 'moved, not erased');
});
test('changes after the scan: finished builds, links and running tools keep things', async () => {
  text('apps/w/.git/info/exclude', 'dist\n'); const q = S.items.find((i) => i.path === p('apps/w/.worktrees/quiet')); text('apps/w/.worktrees/quiet/dist/app', 'x');
  assert.match(await erase(q, { confirmed: true }), /new files that would be lost/); fs.rmSync(p('apps/w/.worktrees/quiet/dist'), { recursive: true });
  fs.mkdirSync(p('apps/linkuser')); fs.symlinkSync(p('apps/w/.worktrees/quiet/node_modules'), p('apps/linkuser/node_modules')); await scan(); assert.equal(how('apps/w/.worktrees/quiet', true), undefined);
  const uv = S.items.find((i) => i.name === 'uv cache'); setOpen([['python3', p('.cache/uv/a/blob')]]); live.at = 0; const n = calls('uv'); assert.match(await erase(uv), /using it now/); assert.equal(calls('uv'), n);
});
