import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HOME, p, exists, fill, text, old, sh, setOpen, calls, project, age } from './fixture.mjs';

// ── the fake home
fill('Library/Developer/CoreSimulator/Devices/U5/data/Containers/Bundle/Application/AAA/My.app');
fill('Library/Developer/CoreSimulator/Devices/U6/data'); fs.writeFileSync(p('Library/Developer/CoreSimulator/Devices/U6/data/big'), Buffer.alloc(51e6, 1));
for (const u of ['U1', 'U2', 'U3', 'U4']) fill(`Library/Developer/CoreSimulator/Devices/${u}/data`);
fill('.npm/_npx/abc/node_modules/x'); text('.npm/_npx/abc/package.json', '{"dependencies":{"memory-server":"1"}}'); fill('.npm/_cacache/a'); text('.npm/_cacache/index-v5/1', '{"key":"make-fetch-happen:request-cache:https://registry.npmjs.org/x"}'); fill('.yarn/berry/cache/a'); fill('Library/Caches/deno/location_data'); fill('Library/Caches/ms-playwright/chromium-1200/a'); fill('Library/Caches/ms-playwright/mcp-chrome-profile'); fill('.cache/pre-commit/a'); fill('.cache/uv/a'); fill('.cache/mystery/a'); fill('Library/Caches/Homebrew/downloads/a'); fill('.bun/install/cache/a');
fill('Library/pnpm/store/v10/a'); fill('Library/pnpm/store/v3/a');
fill('Library/Caches/com.unknown.app/a'); fill('Library/Caches/typescript/a'); fill('Library/Caches/CloudKit/a');
fill('Library/Caches/JetBrains/WebStorm2026.2/LocalHistory'); fill('Library/Caches/Google/AndroidStudio2026.1/LocalHistory'); fill('Library/Caches/Google/Chrome/a');
fill('Library/Application Support/Slack/Cache/a'); fill('Library/Application Support/Slack/Code Cache/a'); fill('Library/Application Support/NotElectron/Cache/a');
fill('Library/Developer/Xcode/Archives/2026-10-01'); fill('Documents/_to_delete'); fill('Documents/delete'); fill('Documents/Trash');
text('Library/Logs/App/old.log', Buffer.alloc(12e6, 1)); old('Library/Logs/App/old.log', 60); text('Library/Logs/App/new.log', Buffer.alloc(12e6, 1)); text('Library/Logs/App/state.db', Buffer.alloc(12e6, 1)); old('Library/Logs/App/state.db', 60);
const E = '.vscode/extensions/'; for (const v of ['a.b-1.0.0', 'a.b-2.0.0', 'a.b-3.0.0', 'x.y-1.0.0']) fill(E + v);
text(E + 'extensions.json', JSON.stringify([{ identifier: { id: 'a.b' }, relativeLocation: 'a.b-3.0.0' }]));
text('Library/Application Support/Code/User/profiles/w/extensions.json', JSON.stringify([{ identifier: { id: 'a.b' }, relativeLocation: 'a.b-2.0.0' }]));

const idle = project('apps/idle'); fill('apps/idle/node_modules/a'); fill('apps/idle/.next/a'); fill('apps/idle/build/a'); fill('apps/idle/app/api/delete'); sh('git', ['add', 'app'], p('apps/idle')); sh('git', ['commit', '-qm', 'route'], p('apps/idle')); idle();
const fresh = project('apps/fresh', { days: 5 }); fill('apps/fresh/node_modules/a'); fresh();
const today = project('apps/today', { days: 0 }); fill('apps/today/node_modules/a'); today();
const nolock = project('apps/nolock', { lock: false }); fill('apps/nolock/node_modules/a'); nolock();
const edited = project('apps/edited'); fill('apps/edited/node_modules/a'); text('apps/edited/src/new.ts', 'x'); edited();
const jobbed = project('apps/jobbed'); fill('apps/jobbed/node_modules/a'); jobbed(); text('Library/LaunchAgents/me.plist', `<string>${p('apps/jobbed/run.js')}</string>`);
const jobbed2 = project('apps/jobbed2'); fill('apps/jobbed2/node_modules/a'); jobbed2();
const shared = project('apps/shared'); fill('apps/shared/node_modules/a'); shared(); fs.mkdirSync(p('apps/user')); fs.symlinkSync(p('apps/shared/node_modules'), p('apps/user/node_modules'));
project('apps/tracked', { ignore: '' }); fill('apps/tracked/node_modules/a'); sh('git', ['add', '-A'], p('apps/tracked')); sh('git', ['commit', '-qm', 'v'], p('apps/tracked')); age('apps/tracked', 40);
const wt = project('apps/wt'); for (const w of ['done', 'dirty', 'lost']) sh('git', ['worktree', 'add', '-q', '-b', w, `.worktrees/${w}`], p('apps/wt'));
text('apps/wt/.worktrees/done/.env', 'SECRET=1'); fill('apps/wt/.worktrees/done/node_modules/a'); text('apps/wt/.worktrees/dirty/x', 'x');
sh('git', ['checkout', '-q', '--detach'], p('apps/wt/.worktrees/lost')); sh('git', ['commit', '-q', '--allow-empty', '-m', 'only here'], p('apps/wt/.worktrees/lost')); wt(); age('apps/wt/.worktrees/done', 5);
setOpen([['node', p('apps/today/server.js')]]);

const { S, scan, sum } = await import('../src/scan.mjs');
const { erase, guard, explain, targets } = await import('../src/erase.mjs');
const { live, loadConfig, saveConfig } = await import('../src/system.mjs');
const { autoRun, autoOn, autoOff, plist } = await import('../src/auto.mjs');
const get = (n) => S.items.find((i) => (typeof n === 'string' ? i.name === n : n.test(i.name)));
after(() => { sh('chmod', ['-R', 'u+w', HOME]); fs.rmSync(HOME, { recursive: true, force: true }); });
await scan();

test('levels: only idle, rebuildable, unused things are recommended', () => {
  const level = (n) => get(n)?.level;
  assert.equal(level('idle: node_modules'), 'pick'); assert.equal(level('idle: .next'), 'pick');
  assert.equal(level('npx package: memory-server'), 'ask'); assert.equal(level('Yarn Berry cache'), 'ask'); assert.equal(level('Cache: deno'), 'ask'); assert.equal(level('~/.cache/pre-commit') ?? level('pre-commit hooks'), 'ask'); assert.equal(level('Homebrew downloads'), 'pick');
  assert.equal(level(/^VS Code/), 'pick'); assert.equal(level(/^Logs and crash/), 'pick');
  assert.equal(level('wt › done: node_modules'), 'pick', 'worktrees count as idle after 3 days');
  assert.equal(level('fresh: node_modules'), 'safe'); assert.equal(level('npm download cache'), 'safe'); assert.equal(level('Slack: Cache'), 'safe');
  for (const n of ['today: node_modules', 'nolock: node_modules', 'edited: node_modules', 'jobbed: node_modules', 'shared: node_modules', '~/.cache/mystery', 'Cache: com.unknown.app', /^Xcode archives/, '_to_delete: not recognised', 'wt › done', /store of another/]) assert.equal(level(n), 'ask', String(n));
  assert.equal(level('jobbed2: node_modules'), 'pick', 'a similar name is not a reference');
});
test('local file history is never a one-click erase', () => {
  for (const n of [/WebStorm/, /AndroidStudio/]) { assert.equal(get(n).level, 'ask'); assert.match(get(n).after, /local file history/); }
});
test('never listed', () => {
  const all = S.items.map((i) => i.path || '').join('\n');
  for (const n of ['CloudKit', 'NotElectron', 'Documents/delete', 'Documents/Trash', 'api/delete', 'apps/tracked', 'worktrees/dirty', 'worktrees/lost']) assert.ok(!all.includes(n), n);
  assert.ok(!get(/Running/)); assert.ok(!get(/postgres/)); assert.ok(!S.items.some((i) => /volume/i.test(i.args?.join(' ') || '')));
  assert.deepEqual(get(/^VS Code/).paths.map((x) => x.split('/').pop()), ['a.b-1.0.0']);
});
test('guard refuses anything important', () => {
  fs.mkdirSync(p('.ssh')); fs.mkdirSync(p('Library/Keychains'), { recursive: true }); fs.symlinkSync(p('Documents'), p('link')); fs.mkdirSync(p('.claude/projects'), { recursive: true });
  for (const x of [HOME, '/', '/etc', '/usr/bin', p('Library'), p('Library/Caches'), p('Documents'), p('.ssh'), p('.claude/projects'), p('Library/Keychains'), p('apps'), p('apps/idle/.git'), p('link'), p('x/../Library'), 'relative', undefined]) assert.ok(guard(x), String(x));
  assert.equal(guard(p('apps/idle/node_modules')), null);
});
test('the expanded view lists exactly what is erased', async () => {
  const it = get('Homebrew downloads'), d = await explain(it); fill('Library/Caches/Homebrew/downloads/later');
  assert.deepEqual(d.paths.map((x) => x.p), await targets(it)); assert.match(d.text[0][0], /^Safety: Recommended/); assert.ok(d.paths[0].size > 1e7);
  assert.equal(await erase(it), null); assert.deepEqual(fs.readdirSync(p('Library/Caches/Homebrew/downloads')), ['later'], 'only what was listed goes');
  assert.deepEqual(get('Playwright browsers').paths, [p('Library/Caches/ms-playwright/chromium-1200')]);
  assert.match((await explain(get('Simulator: Mine (iOS 26.1)'))).head, /xcrun simctl delete U1/);
  assert.match((await explain(get('wt › done'))).text.map((t) => t[0]).join(' '), /Copied to .* first: \.env/);
});
test('yellow items need the popup', async () => { assert.match(await erase(get('_to_delete: not recognised')), /confirmation/); assert.ok(exists('Documents/_to_delete/blob')); });
test('things that changed since the scan are kept', async () => {
  const j = get('jobbed2: node_modules'); setOpen([['bun', p('apps/jobbed2/dev.ts')]]); live.at = 0;
  assert.match(await erase(j), /started using it/); assert.ok(exists('apps/jobbed2/node_modules/a/blob')); setOpen([]); live.at = 0;
  sh('git', ['add', '-f', 'node_modules'], p('apps/jobbed2')); assert.match(await erase(j), /git now tracks/); assert.ok(exists('apps/jobbed2/node_modules/a/blob'));
  const n = get('idle: .next'); fs.renameSync(n.path, n.path + '-moved'); fs.symlinkSync(p('Documents'), n.path);
  assert.ok(await erase(n)); assert.ok(exists('Documents/_to_delete/blob')); fs.unlinkSync(n.path); fs.renameSync(n.path + '-moved', n.path);
  const w = get('wt › done'); text('apps/wt/.worktrees/done/work.ts', 'x'); assert.match(await erase(w, { confirmed: true }), /uncommitted/); fs.unlinkSync(p('apps/wt/.worktrees/done/work.ts'));
});
test('removing a worktree keeps the branch and saves .env', async () => {
  assert.equal(await erase(get('wt › done'), { confirmed: true }), null); assert.ok(!exists('apps/wt/.worktrees/done'));
  assert.match(sh('git', ['branch'], p('apps/wt')), /done/); const d = fs.readdirSync(p('_worktree-leftovers')); assert.equal(fs.readFileSync(p('_worktree-leftovers', d[0], '.env'), 'utf8'), 'SECRET=1');
});
test('simulators without a start date are only grouped when they are empty', async () => {
  const g = get('1 empty simulator'); assert.ok(g, S.items.filter((i) => i.sims).map((i) => i.name + ' ' + i.size + i.info).join('; '));
  assert.deepEqual(g.sims, ['U3']); assert.match(g.info, /New \(iOS 26\.1\)/);
  assert.match(get('Simulator: Undated (iOS 26.1)').info, /no start date.*1 installed app/);
  assert.match(get('Simulator: Large (iOS 26.1)').info, /not empty/);
  fill('Library/Developer/CoreSimulator/Devices/U3/data/Containers/Bundle/Application/BBB/New.app');
  assert.match(await erase(g, { confirmed: true }), /not empty any more/);
});

test('older images are one row that lists each, is capped, and skips a name that moved', async () => {
  const g = get('w: 4 older images'); assert.ok(g && get('Image: w:5'));
  assert.equal(g.size, 6e9); assert.equal(g.level, 'ask');
  assert.ok(sum(S.items.filter((i) => i.images)) <= 6e9);
  assert.equal((await explain(g)).paths.length, 4);
  assert.match(await erase(g, { confirmed: true }), /^1 of 4 kept \(w:3\)/);
  const c = calls('docker'); for (const n of [1, 2, 4]) assert.match(c, new RegExp(`image rm w:${n}$`, 'm')); assert.doesNotMatch(c, /image rm w:[35]/);
});

test('Playwright is listed once', () => assert.equal(S.items.filter((i) => /playwright/i.test(i.name + i.path)).length, 1));

test('Docker images go one by one, without force, and simulators are checked again', async () => {
  assert.equal(await erase(get('Image: old:1'), { confirmed: true }), null); assert.match(calls('docker'), /^--host unix:\/\/\S+ image rm old:1$/m); assert.doesNotMatch(calls('docker'), /volume|system prune|image prune|rm -f|--force/);
  const s = get('Simulator: Mine (iOS 26.1)'), j = fs.readFileSync(p('sims.json'), 'utf8'); text('sims.json', j.replace('"Mine","state":"Shutdown"', '"Mine","state":"Booted"'));
  assert.match(await erase(s, { confirmed: true }), /running/); assert.doesNotMatch(calls('xcrun'), /delete/); text('sims.json', j);
});
test('old logs go, new logs and other files stay', async () => {
  assert.equal(await erase(get(/^Logs and crash/)), null); assert.ok(!exists('Library/Logs/App/old.log')); assert.ok(exists('Library/Logs/App/new.log')); assert.ok(exists('Library/Logs/App/state.db'));
});
test('protected items are not listed', async () => { saveConfig({ ...loadConfig(), keep: [p('apps/fresh/node_modules')] }); await scan(); assert.ok(!get('fresh: node_modules')); assert.ok(get('idle: node_modules')); });
test('if macOS cannot say what is open, nothing is one click', async () => {
  fs.writeFileSync(p('open.txt'), ''); await scan(); assert.ok(S.items.filter((i) => i.kind !== 'cmd').every((i) => ['ask', 'look'].includes(i.level))); setOpen([]);
});
test('a broken settings file stops the scan', async () => { const c = fs.readFileSync(p('.config/debris/config.json'), 'utf8'); text('.config/debris/config.json', '{oops'); await assert.rejects(scan(), /keep list/); text('.config/debris/config.json', c); });
test('automatic cleanup erases only recommended items', async () => {
  age('apps/idle', 40); live.at = 0; await autoRun(); assert.ok(exists('apps/idle/node_modules'), 'does nothing while it is off'); saveConfig({ ...loadConfig(), auto: { every: 'day', at: 12 } });
  await autoRun({ dry: true }); assert.ok(exists('apps/idle/node_modules')); await autoRun();
  assert.ok(!exists('apps/idle/node_modules')); assert.ok(!exists('Library/Caches/Homebrew/downloads/later'));
  for (const k of ['apps/idle/build/a', 'apps/fresh/node_modules/a', 'apps/nolock/node_modules/a', 'apps/edited/node_modules/a', 'apps/jobbed/node_modules/a', 'apps/shared/node_modules/a', 'Documents/_to_delete/blob', '.npm/_cacache/a', '.npm/_npx/abc/package.json', 'Library/Caches/ms-playwright/mcp-chrome-profile/blob', '.cache/mystery/a', 'Library/Caches/com.unknown.app/a', '.vscode/extensions/a.b-2.0.0', '.vscode/extensions/x.y-1.0.0']) assert.ok(exists(k), k);
  assert.match(calls('docker'), /^--host unix:\/\/\S+ builder prune --builder default -f --filter until=168h$/m); assert.ok(loadConfig().lastAuto);
});
test('the schedule turns on and off cleanly', async () => {
  await autoOn({ every: 'week', at: 3, below: 0.001 }); assert.match(calls('launchctl'), /bootstrap gui/); const f = fs.readFileSync(p('Library/LaunchAgents/dev.debris.auto.plist'), 'utf8');
  assert.match(f, /<key>Weekday<\/key>/); assert.match(f, /<integer>3<\/integer>/); assert.ok(exists('Library/Application Support/debris/app/src/cli.mjs')); assert.deepEqual(loadConfig().auto, { every: 'week', at: 3, below: 0.001 });
  assert.match(sh(process.execPath, [p('Library/Application Support/debris/app/src/cli.mjs'), 'auto', 'run']), /Nothing to do|Erased/);
  await autoOff(); assert.ok(!exists('Library/LaunchAgents/dev.debris.auto.plist')); assert.equal(loadConfig().auto, null); await assert.rejects(autoOn({ at: 99 }));
  assert.doesNotMatch(plist({ every: 'day', at: 1 }), /Weekday/);
});
test('the simulator system Xcode builds with is marked', async () => { await scan(); const a = get('Simulator system: iOS 27.1 (24B1)'), b = get('Simulator system: iOS 26.5 (23F7)'); assert.match(a.info, /needs this one to build/); assert.doesNotMatch(b.info, /needs this one/); assert.match(b.after, /builds can stop/); assert.equal(a.level, 'ask'); });
test('a row that turns yellow under an open popup is not confirmed', async () => {
  const { agreed } = await import('../src/ui.mjs'); const a = { level: 'ask' }, b = { level: 'safe' }, c = { ...get('Simulator system: iOS 27.1 (24B1)'), level: 'safe' }, l = [a, b, c], yellow = new Set(l.filter((i) => i.level === 'ask')); c.level = 'ask';
  const r = agreed(l, yellow); assert.deepEqual([r.seen, r.rest, r.green], [[a], [b, c], [b]]); assert.match(await erase(c), /needs your confirmation/);
});
