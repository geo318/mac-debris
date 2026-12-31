#!/usr/bin/env node
import path from 'node:path';
import readline from 'node:readline/promises';
import { VERSION, fmt, clean, loadConfig, diskFree } from './system.mjs';
import { S, scan, sum, where } from './scan.mjs';
import { autoOn, autoOff, autoStatus, autoRun, refreshCopy, describe, rules, NEVER } from './auto.mjs';
import { lock, explain, erase, log } from './erase.mjs';
import { plan } from './plan.mjs';

const HELP = `debris ${VERSION}: find what fills your Mac's disk, and erase it with a click.

  debris                     open the app
  debris --dry-run           open the app, but erase nothing
  debris --root <folder>     also look for projects here (repeatable)
  debris list [--json]       print what it found, erase nothing
      --explain              also every folder that would go, and how safe it is

  debris clean               clean up now: caches and downloads that come back.
                             Unknown things in _to_delete folders go to the Trash
      --aggressive           also what you must install or download again,
                             and finished git worktrees
      --dry-run              show what would go, erase nothing
      --yes                  do not ask to confirm

  debris auto on             clean up by itself, every day at 12:30
      --weekly               every Monday instead
      --at <hour>            another hour, 0 to 23
      --below <GB>           only when less than this much space is free
      --yes                  do not ask to confirm
  debris auto run --dry-run  show what automatic cleanup would erase now
  debris auto status
  debris auto off

  Settings and protected items: ~/.config/debris/config.json
  Log: ~/Library/Logs/debris.log`;
const die = (m) => { console.error(m); process.exit(1); };

const args = process.argv.slice(2), words = [], opt = { roots: [] };
for (let i = 0; i < args.length; i++) {
  const a = args[i], val = () => { const v = args[++i]; if (v === undefined || v.startsWith('--')) die(`${a} needs a value.`); return v; };
  if (a === '--dry-run') opt.dry = true;
  else if (a === '--json') opt.json = true;
  else if (a === '--aggressive') opt.aggressive = true;
  else if (a === '--explain') opt.explain = true;
  else if (a === '--list') words.push('list');
  else if (a === '--yes' || a === '-y') opt.yes = true;
  else if (a === '--weekly') opt.every = 'week';
  else if (a === '--daily') opt.every = 'day';
  else if (a === '--at') opt.at = Number(val());
  else if (a === '--below') opt.below = Number(val());
  else if (a === '--root') opt.roots.push(path.resolve(val()));
  else if (a === '--help' || a === '-h') words.unshift('help');
  else if (a === '--version' || a === '-v') words.unshift('version');
  else if (a[0] === '-') die(`Unknown option ${a}. Try "debris --help".`);
  else words.push(a);
}
const [cmd, sub] = words;
if (opt.aggressive && cmd !== 'clean') die('--aggressive only works with "debris clean".');
if (cmd === 'help') { console.log(HELP); process.exit(0); }
if (cmd === 'version') { console.log(VERSION); process.exit(0); }
if (process.platform !== 'darwin' && !process.env.DEBRIS_TEST) die('debris is for macOS.');
if (process.getuid() === 0) die('Run debris as yourself, not with sudo.');

async function scanWithProgress() {
  const t0 = Date.now(), tick = process.stderr.isTTY && setInterval(() => process.stderr.write(`\r\x1b[K${S.pending ? `Measuring ${S.pending} more folders` : 'Looking around'}, ${S.items.length} found, ${Math.round((Date.now() - t0) / 1000)} s. This can take a few minutes. Ctrl-C stops it.`), 250);
  try { await scan({ roots: opt.roots }); } finally { if (tick) { clearInterval(tick); process.stderr.write('\r\x1b[K'); } }
}
const confirm = async (q) => { if (opt.yes) return true; if (!process.stdin.isTTY) die('Add --yes to confirm.'); const rl = readline.createInterface({ input: process.stdin, output: process.stdout }), a = await rl.question(q + ' (y/n) '); rl.close(); return /^y(es)?$/i.test(a.trim()); };

try {
  if (!cmd) {
    if (!process.stdout.isTTY || !process.stdin.isTTY) die('debris needs a terminal window. For plain output use "debris list".');
    if (!opt.dry && !lock()) die('debris is already running. Close the other window, or wait for automatic cleanup to finish.');
    refreshCopy();
    const { startUI } = await import('./ui.mjs');
    startUI({ dry: opt.dry, roots: opt.roots });
  } else if (cmd === 'list') {
    await scanWithProgress();
    const list = S.items.sort((a, b) => (b.size || 0) - (a.size || 0));
    if (opt.explain) for (const i of list) i.detail = await explain(i);
    if (opt.json) console.log(JSON.stringify({ version: VERSION, upTo: sum(list), notes: S.notes, items: list.map((i) => ({ area: i.cat, level: i.level, name: i.name, bytes: i.size, where: where(i), path: i.path, info: i.info, after: i.after, checks: i.checks, ...(i.detail && { runs: i.kind === 'cmd' ? [i.cmd, ...i.args] : undefined, erases: i.detail.paths }) })) }, null, 2));
    else {
      const tag = { pick: 'recommended', safe: 'rebuildable', ask: 'asks first', look: 'check' };
      for (const i of list) {
        console.log(`${fmt(i.size).padStart(9)}  ${tag[i.level].padEnd(11)}  ${clean(i.name)}  ${clean(where(i))}`);
        if (i.detail) { for (const [t] of i.detail.text) console.log('             ' + clean(t)); if (i.detail.head) console.log('             ' + clean(i.detail.head)); for (const x of i.detail.paths) console.log(`             ${fmt(x.size).padStart(9)}  ${clean(x.p)}`); }
      }
      console.log(`${fmt(sum(list)).padStart(9)}  total, at most (without "check" rows)`); S.notes.forEach((n) => console.log(n));
    }
  } else if (cmd === 'clean') {
    if (!opt.dry && !lock()) die('debris is already running. Close the other window first.');
    await scanWithProgress();
    const list = plan(opt.aggressive), gone = list.filter((x) => x.how === 'erase'), kept = list.filter((x) => x.how === 'trash');
    const show = (title, l) => { if (!l.length) return; console.log(`\n${title}: ${l.length} item${l.length === 1 ? '' : 's'}, up to ${fmt(sum(l.map((x) => x.it)))}`); for (const { it } of l) console.log(`${fmt(it.size).padStart(9)}  ${clean(it.name)}  ${clean(where(it))}`); };
    show('Erased for good, but can be downloaded, installed or built again', gone); show('Moved to the Trash, you can put it back', kept);
    S.notes.forEach((n) => console.log(n));
    if (!list.length) { console.log('Nothing to clean up.'); process.exit(0); }
    if (opt.dry) { console.log('\nDry run: nothing was erased.'); process.exit(0); }
    if (!(await confirm(`\n${opt.aggressive ? 'Aggressive cleanup' : 'Clean up'}?`))) { console.log('Nothing was erased.'); process.exit(0); }
    const before = await diskFree(); let bad = 0, moved = 0;
    for (const { it, how } of list) {
      const trash = how === 'trash'; log(it, null, 'starting'); let e; try { e = await erase(it, { confirmed: it.level === 'ask', trash }); } catch (x) { e = x.message; }
      log(it, e, trash ? 'moved to Trash' : 'erased'); if (!e && trash) moved++; if (e) { bad++; console.log(`Kept ${clean(it.name)}: ${clean(e)}`); }
    }
    console.log(`Done. About ${fmt(Math.max(0, (await diskFree()).free - before.free))} freed${bad ? `, ${bad} kept` : ''}.${moved ? ' Empty the Trash to free the rest. The log has the old place of everything: ~/Library/Logs/debris.log' : ''}`);
  } else if (cmd === 'auto') {
    if (sub === 'run') await autoRun({ dry: opt.dry });
    else if (sub === 'off') { await autoOff(); console.log('Automatic cleanup is off.'); }
    else if (sub === 'status' || !sub) console.log(await autoStatus());
    else if (sub === 'on') {
      const sched = { every: opt.every || 'day', at: opt.at ?? 12, below: opt.below ?? null };
      console.log(`Automatic cleanup ${describe(sched)} erases these for good, without asking:\n${rules(loadConfig()).map((r) => '  - ' + r).join('\n')}\n${NEVER}\n`);
      if (opt.dry) { console.log('Dry run: nothing was turned on.'); process.exit(0); }
      if (!(await confirm('Turn it on?'))) { console.log('Nothing changed.'); process.exit(0); }
      await autoOn(sched); console.log(`Automatic cleanup runs ${describe(sched)}. Turn it off any time with "debris auto off".`);
    } else die(`Unknown command "auto ${sub}". Try "debris --help".`);
  } else die(`Unknown command "${cmd}". Try "debris --help".`);
} catch (e) { die(e.message); }
