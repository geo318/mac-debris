// The full-screen app: areas on the left, items on the right, mouse and keyboard.
import { h, run, fmt, tilde, clean, children, diskFree, du, lst, wid, cw, LOG, loadConfig, saveConfig } from './system.mjs';
import { S, CATS, scan, sum, where } from './scan.mjs';
import { erase, log, explain } from './erase.mjs';
import { plan } from './plan.mjs';
import { autoOn, autoOff, describe, rules, NEVER } from './auto.mjs';

// Yes covers the yellow rows that were yellow when the popup opened. A row that turned yellow later is not confirmed, so erase() keeps it.
export const agreed = (list, yellow) => ({ seen: list.filter((i) => yellow.has(i)), rest: list.filter((i) => !yellow.has(i)), green: list.filter((i) => !yellow.has(i) && i.level !== 'ask') });
export function startUI({ dry, roots }) {
  const queue = []; let working = null, freed = 0, disk = { total: 0, free: 0 }, toast = null;
  const say = (text, color = 'green') => { toast = { text, color, until: Date.now() + 6000 }; dirty = true; };

  async function pump() {
    if (working) return;
    while (queue.length) {
      const it = (working = queue.shift());
      it.state = 'erasing'; dirty = true;
      const before = await diskFree();
      let err = null;
      try { if (!dry) { log(it, null, 'starting'); err = await erase(it, { confirmed: it.confirmed, trash: it.toTrash }); } else await new Promise((r) => setTimeout(r, 60)); } catch (e) { err = e.message; }
      if (!dry) log(it, err, it.toTrash ? 'moved to Trash' : 'erased');
      disk = await diskFree();
      if (!dry) freed += Math.max(0, disk.free - before.free);
      it.state = err ? 'failed' : 'done'; it.error = err; it.sel = false;
      if (err && it.path) it.size = (await du(it.path)) ?? it.size;
      if (!dry && !err) for (const o of S.items) if (o.path && o.state === 'ready' && !lst(o.path)) { o.state = 'done'; o.sel = false; }
      working = null; dirty = true;
    }
  }
  function enqueue(list, { confirmed = false, trash = false } = {}) {
    for (const it of list) if (it.state === 'ready' || it.state === 'failed') { Object.assign(it, { state: 'queued', sel: false, confirmed, toTrash: trash && !!it.trash }); queue.push(it); }
    dirty = true; pump();
  }

  // ── drawing
  const TRUE = /truecolor|24bit/i.test(process.env.COLORTERM || '');
  const PAL = { bg: '1e1e2e', side: '181825', line: '45475a', hover: '313244', sel: '45475a', text: 'cdd6f4', dim: '7f849c', blue: '89b4fa', green: 'a6e3a1', yellow: 'f9e2af', red: 'f38ba8', mauve: 'cba6f7', teal: '94e2d5', dark: '11111b' };
  const C = {};
  for (const [k, v] of Object.entries(PAL)) {
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16)), q = (n) => (n < 48 ? 0 : n < 115 ? 1 : Math.floor((n - 35) / 40));
    const grey = Math.max(r, g, b) - Math.min(r, g, b) < 40 && r < 120;
    C[k] = TRUE ? `2;${r};${g};${b}` : `5;${grey ? Math.min(255, 232 + Math.round((r + g + b) / 3 / 10.5)) : 16 + 36 * q(r) + 6 * q(g) + q(b)}`;
  }
  const LV = { pick: ['★', 'green'], safe: ['●', 'green'], ask: ['●', 'yellow'], look: ['●', 'blue'] };
  let W = 0, H = 0, grid = [], prev = [], hits = [], hover = { x: -1, y: -1 }, dirty = true;
  let cat = 'all', cur = 0, top = 0, modal = null, order = [], lastInput = 0, touched = false, orderAt = 0, spin = 0, pressed = null, quitArmed = false, lines = [], auto = loadConfig().auto;
  function put(x, y, s, fg = 'text', bg = 'bg', bold = false) {
    if (y < 0 || y >= H) return;
    const st = `\x1b[0;${bold ? '1;' : ''}38;${C[fg]};48;${C[bg]}m`;
    for (const ch of clean(s)) { const n = cw(ch); if (x + n > W) break; if (x >= 0) { grid[y][x] = { ch, st }; if (n === 2) grid[y][x + 1] = { ch: '', st }; } x += n; }
  }
  const cut = (s, n) => { s = clean(s); if (wid(s) <= n) return s; let o = '', k = 0; for (const ch of s) { if (k + cw(ch) > n - 1) break; o += ch; k += cw(ch); } return o + '…'; };
  const tail = (s, n) => { const c = [...clean(s)]; let k = 0, i = c.length; while (i > 0 && k + cw(c[i - 1]) <= n - 1) k += cw(c[--i]); return i ? '…' + c.slice(i).join('') : c.join(''); };
  const rect = (x, y, w, n, bg) => { for (let r = 0; r < n; r++) put(x, y + r, ' '.repeat(Math.max(0, w)), 'text', bg); };
  function box(x, y, w, n, title, color = 'line', bg = 'bg') {
    put(x, y, '╭' + '─'.repeat(w - 2) + '╮', color, bg);
    for (let r = 1; r < n - 1; r++) { put(x, y + r, '│', color, bg); put(x + w - 1, y + r, '│', color, bg); }
    put(x, y + n - 1, '╰' + '─'.repeat(w - 2) + '╯', color, bg);
    if (title) put(x + 2, y, ` ${cut(title, w - 6)} `, color === 'line' ? 'text' : color, bg, true);
  }
  const over = (x, y, w) => hover.x >= x && hover.x < x + w && hover.y === y;
  const hit = (x, y, w, id, fn) => hits.push({ x, y, w, id, fn });
  function button(x, y, label, color, id, fn) { const s = ` ${label} `; if (!fn) { put(x, y, s, 'dim', 'side'); return s.length; } put(x, y, s, 'dark', over(x, y, s.length) ? 'text' : color, true); hit(x, y, s.length, id, fn); return s.length; }
  function wrap(s, w) {
    const out = []; let l = '';
    for (let word of clean(s).split(' ')) {
      while (wid(word) > w) { if (l) { out.push(l); l = ''; } let p = ''; for (const ch of word) { if (wid(p) + cw(ch) > w) break; p += ch; } out.push(p); word = word.slice(p.length); }
      if (wid((l + ' ' + word).trim()) > w) { out.push(l); l = word; } else l = (l + ' ' + word).trim();
    }
    if (l) out.push(l); return out;
  }

  const inCat = (c) => S.items.filter((i) => (c === 'all' ? i.level !== 'look' : i.cat === c));
  function reorder(force) {
    // Never shuffle rows under a moving hand: only re-sort after two quiet seconds.
    const want = inCat(cat).sort((a, b) => (b.level === 'pick') - (a.level === 'pick') || (b.size || 0) - (a.size || 0)); // recommended first
    const next = force || Date.now() - lastInput > 2000 ? want : [...order.filter((i) => want.includes(i)), ...want.filter((i) => !order.includes(i))];
    if (next.length !== order.length || next.some((x, i) => x !== order[i])) {
      const keep = lines[cur]?.item;
      if (next.some((x, i) => i < order.length && x !== order[i])) orderAt = Date.now();
      order = next; if (!touched) cur = top = 0; else if (keep && !force) { build(); cur = Math.max(0, lines.findIndex((l) => l.item === keep)); }
    }
    build();
    cur = Math.max(0, Math.min(cur, lines.length - 1));
  }
  // One line per item, plus the lines under each expanded item.
  function build() {
    lines = [];
    const tw = Math.max(20, W - (W >= 110 ? 32 : 28) - 14);
    for (const i of order) {
      lines.push({ item: i });
      if (!i.open) continue;
      if (!i.detail) { lines.push({ item: i, text: 'Looking inside...', color: 'dim' }); continue; }
      for (const [s, c] of i.detail.text) for (const l of wrap(s, tw)) lines.push({ item: i, text: l, color: LV[c]?.[1] || c });
      if (i.detail.head) for (const l of wrap(tilde(i.detail.head).replaceAll(h() + '/', '~/'), tw)) lines.push({ item: i, text: l, color: 'teal' });
      for (const x of i.detail.paths) lines.push({ item: i, text: tilde(x.p), color: 'dim', size: x.size, path: true });
    }
  }
  function expand(i, open = !i.open) {
    i.open = open; dirty = true;
    if (open && !i.detail) i.loading ||= explain(i).then((d) => { i.detail = d; }, (e) => { i.detail = { text: [['Could not look inside: ' + e.message, 'red']], paths: [], head: null }; }).finally(() => { i.loading = null; dirty = true; });
  }
  async function expandAll() { const open = !order.every((i) => i.open); for (const i of order.slice()) { expand(i, open); if (open && i.loading) await i.loading; } }
  const at = () => lines[cur]?.item;
  const selected = () => S.items.filter((i) => i.sel && i.state === 'ready');
  const settled = () => Date.now() - orderAt > 500;
  function open(m) { modal = { ...m, at: Date.now() }; dirty = true; }
  const ready = () => modal && Date.now() - modal.at > 700; // time to read, and to stop typed-ahead keys and double clicks
  function requestErase(list, ask = false) {
    list = list.filter((i) => (i.state === 'ready' || i.state === 'failed') && i.level !== 'look');
    if (!list.length) return;
    if (ask || list.length > 1 || list[0].level === 'ask') open({ type: 'erase', list, yellow: new Set(list.filter((i) => i.level === 'ask')) }); else enqueue(list);
    dirty = true;
  }
  const act = () => { const s = selected(), i = at(); if (s.length) requestErase(s, true); else if (i?.level === 'look') reveal(); else if (i) requestErase([i]); };
  function setCat(c) { cat = c; cur = top = 0; touched = false; reorder(true); dirty = true; }
  const toggle = (i) => { if (i.state === 'ready' && i.level !== 'look') i.sel = !i.sel; };
  const tickPicks = () => { for (const i of S.items) if (i.level === 'pick' && i.state === 'ready') i.sel = true; };

  function draw() {
    W = process.stdout.columns || 80; H = process.stdout.rows || 24;
    grid = Array.from({ length: H }, () => Array.from({ length: W }, () => ({ ch: ' ', st: `\x1b[0;48;${C.bg}m` })));
    hits = [];
    if (W < 76 || H < 22) { put(1, 1, 'Make this window a bit bigger (76 x 22 or more).', 'yellow'); return flush(); }
    reorder(false);
    const SW = W >= 110 ? 32 : 28, sp = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[spin % 10];
    rect(0, 0, SW, H - 1, 'side');
    put(2, 1, 'debris', 'mauve', 'side', true); if (dry) put(10, 1, 'dry run', 'yellow', 'side');
    put(2, 3, 'areas', 'dim', 'side', true);
    CATS.forEach((c, i) => {
      const y = 4 + i, on = c.id === cat, bg = on ? 'sel' : over(0, y, SW) && !modal ? 'hover' : 'side', t = sum(inCat(c.id));
      rect(0, y, SW, 1, bg); put(1, y, on ? '▌' : ' ', 'mauve', bg);
      put(3, y, '●', !t ? 'dim' : c.id === 'look' ? 'blue' : t > 5e9 ? 'red' : t > 1e9 ? 'yellow' : 'green', bg);
      put(5, y, cut(c.name, SW - 15), t || on ? 'text' : 'dim', bg, on);
      const s = t ? fmt(t) : '-'; put(SW - 1 - s.length, y, s, 'dim', bg);
      hit(0, y, SW, 'cat' + c.id, () => setCat(c.id));
    });
    let y = 4 + CATS.length + 1;
    const ab = over(0, y + 1, SW) && !modal ? 'hover' : 'side';
    if (H >= 26) { put(2, y, 'auto cleanup', 'dim', 'side', true); rect(0, y + 1, SW, 1, ab); put(3, y + 1, auto ? '●' : '○', auto ? 'green' : 'dim', ab); put(5, y + 1, cut(auto ? describe(auto) : 'off, click to set up', SW - 7), auto ? 'text' : 'dim', ab); hit(0, y + 1, SW, 'auto', openAuto); y += 3; }
    put(2, y++, 'activity', 'dim', 'side', true);
    const rank = ['erasing', 'queued', 'failed', 'done'], acts = S.items.filter((i) => rank.includes(i.state)).sort((a, b) => rank.indexOf(a.state) - rank.indexOf(b.state));
    if (S.scanning) put(3, y++, `${sp} ${S.pending ? `measuring ${S.pending} more` : 'looking around'}`, 'blue', 'side');
    if (!acts.length && !S.scanning && y < H - 6) put(3, y++, 'nothing erased yet', 'dim', 'side');
    for (const i of acts) {
      if (y >= H - 6) break;
      const [g, col] = { erasing: [sp, 'yellow'], queued: ['○', 'dim'], failed: ['✕', 'red'], done: ['✓', 'green'] }[i.state];
      put(3, y, g, col, 'side'); put(5, y++, cut(i.name, SW - 7), i.state === 'done' ? 'dim' : 'text', 'side');
    }
    const used = disk.total ? 1 - disk.free / disk.total : 0, bw = SW - 4, n = Math.round(used * bw);
    put(2, H - 5, `${fmt(disk.free)} free`, 'text', 'side', true);
    put(2, H - 4, '━'.repeat(n), used > 0.9 ? 'red' : used > 0.75 ? 'yellow' : 'green', 'side'); put(2 + n, H - 4, '━'.repeat(bw - n), 'line', 'side');
    put(2, H - 3, freed ? `${fmt(freed)} freed this session` : `of ${fmt(disk.total)}`, freed ? 'green' : 'dim', 'side');

    // list
    const x = SW, w = W - SW, DH = 8, lh = H - 1 - DH, rows = lh - 3;
    box(x, 0, w, lh, cat === 'look' ? `Worth checking · ${fmt(sum(order))} · debris never erases these` : `${CATS.find((c) => c.id === cat).name} · up to ${fmt(sum(order))}`, 'blue');
    if (cur < top) top = cur; if (cur >= top + rows) top = cur - rows + 1;
    top = Math.max(0, Math.min(top, lines.length - rows));
    const max = Math.max(1, ...order.map((i) => i.size || 0)), barW = w > 140 ? 40 : w > 90 ? 12 : 0, nameW = w - 30 - (barW ? barW + 2 : 0);
    if (!order.length) put(x + 3, 2, S.scanning ? `${sp} Scanning. Results appear here as they are measured.` : 'Nothing here.', 'dim');
    for (let r = 0; r < rows && top + r < lines.length; r++) {
      const ln = lines[top + r], i = ln.item, ry = 1 + r, idx = top + r, on = idx === cur, gone = i.state === 'done';
      const bg = on ? 'sel' : over(x + 1, ry, w - 2) && !modal ? 'hover' : 'bg', [g, gc] = LV[i.level], look = i.level === 'look';
      rect(x + 1, ry, w - 2, 1, bg);
      hit(x + 1, ry, w - 2, 'row' + i.id, () => { cur = idx; });
      if (ln.text !== undefined) {
        put(x + 8, ry, '│', 'line', bg);
        const sz = ln.path && ln.size != null ? fmt(ln.size) : '', room = w - 14 - sz.length, t = ln.path && wid(ln.text) > room ? tail(ln.text, room) : ln.text;
        put(x + 10, ry, cut(t, room), ln.color, bg); put(x + w - 2 - sz.length, ry, sz, 'dim', bg);
        continue;
      }
      put(x + 8, ry, i.open ? '▾' : '▸', 'blue', bg); hit(x + 7, ry, 3, 'exp' + i.id, () => { cur = idx; expand(i); });
      if (!look) { put(x + 2, ry, gone ? '   ' : i.sel ? '[x]' : '[ ]', i.sel ? 'mauve' : 'dim', bg, i.sel); if (!gone) hit(x + 1, ry, 5, 'chk' + i.id, () => { cur = idx; toggle(i); }); }
      put(x + 6, ry, g, gone ? 'dim' : gc, bg);
      put(x + 10, ry, cut(i.name, nameW - 2), gone ? 'dim' : 'text', bg, on);
      if (barW) put(x + 9 + nameW, ry, '▬'.repeat(Math.max(1, Math.round(((i.size || 0) / max) * barW))), gone ? 'line' : 'blue', bg);
      const s = fmt(i.size); put(x + w - 11 - s.length, ry, s, gone ? 'dim' : 'text', bg, !gone);
      const bx = x + w - 9;
      if (look) button(bx, ry, 'Show', 'blue', 'show' + i.id, () => { cur = idx; reveal(); });
      else if (i.state === 'ready') button(bx, ry, 'Erase', gc, 'del' + i.id, () => { cur = idx; if (settled()) requestErase([i]); });
      else if (i.state === 'failed') button(bx, ry, 'Retry', 'red', 'del' + i.id, () => { cur = idx; requestErase([i]); });
      else put(bx, ry, { queued: 'waiting', erasing: `${sp} going`, done: dry ? '✓ dry' : i.toTrash ? '✓ trash' : '✓ gone' }[i.state], gone ? 'green' : 'yellow', bg);
    }
    if (lines.length > rows) { const th = Math.max(1, Math.floor((rows * rows) / lines.length)), ty = Math.round((top / (lines.length - rows)) * (rows - th)); for (let r = 0; r < th; r++) put(x + w - 1, 1 + ty + r, '┃', 'blue'); }
    const sel = selected(), fy = lh - 2; let bx = x + 2;
    if (sel.length) { bx += button(bx, fy, `Erase ${sel.length} ticked · ${fmt(sum(sel))}`, 'mauve', 'delsel', () => requestErase(selected(), true)) + 1; bx += button(bx, fy, 'Untick all', 'dim', 'untick', () => S.items.forEach((i) => (i.sel = false))) + 1; }
    else if (!S.scanning) {
      const a = plan(false), b = plan(true);
      if (a.length) bx += button(bx, fy, `Clean up · ${fmt(sum(a.map((p) => p.it)))}`, 'green', 'clean', () => openClean(false)) + 1;
      if (b.length > a.length) bx += button(bx, fy, 'Aggressive', 'yellow', 'aggr', () => openClean(true)) + 1;
    }
    if (order.length) bx += button(bx, fy, order.every((i) => i.open) ? 'Collapse all' : 'Expand all', 'blue', 'expall', expandAll) + 1;
    for (const [g, c, t] of [['★', 'green', 'recommended'], ['●', 'green', 'can be rebuilt'], ['●', 'yellow', 'asks first']]) { if (bx + t.length + 4 > x + w - 1) break; put(bx + 1, fy, g, c); put(bx + 3, fy, t, 'dim'); bx += t.length + 4; }

    // details
    const d = at(), dy = lh; box(x, dy, w, DH, d ? d.name : 'Details');
    if (d) {
      let ly = dy + 1; const line = (s, c) => { for (const l of wrap(s, w - 4)) if (ly < dy + DH - 1) put(x + 2, ly++, l, c); };
      if (d.error) line('Not erased: ' + d.error, 'red');
      line(where(d), 'teal');
      line(({ pick: 'Recommended. ', safe: 'Can be rebuilt. ', ask: 'Check first. ', look: '' }[d.level]) + (d.info || ''), LV[d.level][1]);
      if (d.after) line(d.after, 'text');
    }
    const note = toast && toast.until > Date.now() ? toast : S.notes.length ? { text: S.notes[Math.floor(spin / 60) % S.notes.length], color: 'yellow' } : null;
    if (note) put(x + 2, dy + DH - 1, ` ${cut(note.text, w - 6)} `, note.color);

    rect(0, H - 1, W, 1, 'side'); let hx = 1;
    if (quitArmed) put(1, H - 1, 'Still erasing. Press q again to stop and quit.', 'red', 'side', true);
    else for (const [k, t, fn] of [['↑↓', 'move'], ['tab', 'area', () => stepCat(1)], ['space', 'tick', () => at() && toggle(at())], ['e', 'expand', () => at() && expand(at())], ['enter', 'erase', act], ['c', 'clean up', () => openClean(false)], ['p', 'protect', protect], ['o', 'Finder', reveal], ['q', 'quit', quit], ['s', 'schedule', openAuto], ['r', 'rescan', rescan]]) {
      if (hx + k.length + t.length + 1 > W) break;
      put(hx, H - 1, k, 'mauve', 'side', true); put(hx + k.length + 1, H - 1, t, 'dim', 'side');
      if (fn) hit(hx, H - 1, k.length + t.length + 1, 'hint' + k, fn);
      hx += k.length + t.length + 3;
    }
    if (modal) ({ auto: drawAuto, clean: drawClean }[modal.type] || drawErase)();
    flush();
  }
  function popup(title, lines, buttons) {
    const w = Math.min(76, W - 6), body = lines.flatMap(([s, c]) => wrap(s, w - 6).map((t) => [t, c])); if (body.length > H - 8) body.splice(H - 9, Infinity, ['... more than fits here. Close this and make the window bigger to see all.', 'red']);
    const n = body.length + 6, x = Math.floor((W - w) / 2), y = Math.floor((H - n) / 2);
    hits = []; rect(x, y, w, n, 'side'); box(x, y, w, n, title, 'yellow', 'side');
    body.forEach(([t, c], i) => put(x + 3, y + 2 + i, t, c, 'side'));
    let bx = x + 3; for (const [label, color, id, fn] of buttons) bx += button(bx, y + n - 2, label, color, id, fn) + 2;
  }
  // Erasing stays off until every yellow row of the list has been on the screen.
  const unread = () => modal?.type === 'erase' && modal.list.length > 1 && (modal.seen || 0) < (modal.mustSee ?? Infinity);
  const greenOnes = () => agreed(modal.list, modal.yellow).green;
  function scrollErase(n) { if (modal?.type === 'erase') { modal.off = Math.max(0, Math.min((modal.off || 0) + n, modal.max || 0, unread() ? modal.seen || 0 : Infinity)); dirty = true; } }
  function answerGreen() { if (!ready() || !greenOnes().length) return; const l = greenOnes(); modal = null; enqueue(l); }
  function answer(yes, trash = false) { if (yes && (!ready() || unread())) return; const m = modal; modal = null; if (yes) { const { seen, rest } = agreed(m.list, m.yellow); enqueue(seen, { confirmed: true, trash }); enqueue(rest, { trash }); } }
  // The whole cleanup in one popup. The list is fixed when it opens, so what you read is what goes.
  function openClean(aggressive) { if (S.scanning || working || queue.length) return; const list = plan(aggressive); if (list.length) open({ type: 'clean', aggressive, list }); else say('Nothing to clean up.'); }
  function answerClean() { if (!ready()) return; const { list } = modal; modal = null; for (const how of ['erase', 'trash']) for (const ask of [false, true]) enqueue(list.filter((p) => p.how === how && (p.it.level === 'ask') === ask).map((p) => p.it), { confirmed: ask, trash: how === 'trash' }); }
  function tickClean() { const { list } = modal; modal = null; for (const p of list) if (p.how === 'erase') p.it.sel = true; }
  function drawClean() {
    const { list, aggressive } = modal, lines = [], gone = list.filter((p) => p.how === 'erase'), kept = list.filter((p) => p.how === 'trash');
    lines.push([aggressive ? 'You will have to install or download some of this again. Finished git worktrees go, their branches stay.' : 'What is erased is not your own work. It comes back by itself or with one install. Old logs do not.', aggressive ? 'yellow' : 'text']);
    for (const c of CATS) { const l = gone.filter((p) => p.it.cat === c.id).map((p) => p.it); if (l.length) lines.push([`● ${c.name}: ${l.length} item${l.length > 1 ? 's' : ''}, ${fmt(sum(l))}`, 'green']); }
    for (const p of kept.slice(0, 3)) lines.push([`↩ ${cut(where(p.it), 40)} goes to the Trash, ${fmt(p.it.size)}`, 'yellow']);
    if (kept.length > 3) lines.push([`↩ and ${kept.length - 3} more to the Trash`, 'yellow']);
    if (kept.length) lines.push(['You can take these back. Their old place is in ~/Library/Logs/debris.log. Empty the Trash to free the space.', 'dim']);
    lines.push(['Not touched: anything in use, simulators with data, backups, Docker images and volumes.', 'dim']);
    popup(`${aggressive ? 'Aggressive cleanup' : 'Clean up'}: up to ${fmt(sum(list.map((p) => p.it)))}`, lines, [[dry ? 'Clean, dry run (y)' : 'Clean up (y)', aggressive ? 'red' : 'green', 'yes', answerClean], ['See the items', 'blue', 'see', tickClean], ['Not now (esc)', 'dim', 'no', () => { modal = null; }]]);
  }
  function drawErase() {
    const l = modal.list, ask = l.filter((i) => modal.yellow.has(i)), others = l.filter((i) => !modal.yellow.has(i)), lines = []; // shadows the list lines on purpose
    if (l.length === 1) { const i = l[0]; lines.push([where(i), 'teal']); if (i.info) lines.push([i.info, 'yellow']); if (i.after) lines.push([i.after, 'text']); lines.push(['Close this and press e to see every folder that goes.', 'dim']); }
    else {
      const wide = Math.min(76, W - 6) - 6, all = [], room = modal.room = Math.max(4, H - 14);
      let text = '';
      for (const i of [...ask, ...others]) {
        all.push([cut(`${LV[i.level][0]} ${cut(i.name, 42)}  ${fmt(i.size)}${i.inUse ? '  IN USE' : ''}`, wide), LV[i.level][1]]);
        if (!modal.yellow.has(i)) continue;
        const why = wrap(i.info || '', wide - 2).filter(Boolean); all.push(...why.map((t) => [`  ${t}`, 'dim'])); text += `${i.name}\n${why.join('\n')}\n`;
      }
      const must = ask.length ? all.length - others.length : 0;
      if (text !== modal.text || room !== modal.shown) Object.assign(modal, { text, shown: room, seen: 0, mustSee: must, at: Date.now() }); // it reads differently now, so start again
      modal.max = Math.max(0, all.length - room); const was = unread(), off = modal.off = Math.min(modal.off || 0, modal.max, was ? modal.seen : Infinity);
      if (off <= modal.seen) modal.seen = Math.max(modal.seen, off + room);
      if (was && !unread() && modal.mustSee > room) modal.at = Date.now(); // the last yellow row only just appeared
      lines.push(...all.slice(off, off + room));
      if (modal.max) lines.push([off < modal.max ? `↓ ${all.length - off - room} more lines. Press space to scroll.${unread() ? ' You can erase after the last yellow one.' : ''}` : '↑ This is the end of the list.', 'blue']);
      if (ask.length) lines.push([`${ask.length} yellow item${ask.length > 1 ? 's are' : ' is'} in use, personal or hard to replace. Untick any you are unsure of.`, 'yellow']);
    }
    const red = [dry ? 'Erase, dry run (y)' : 'Erase for good (y)', unread() ? 'dim' : 'red', 'yes', unread() ? null : () => answer(true)], keep = ['Keep (esc)', 'green', 'no', () => answer(false)];
    // Every button keeps its place while the list scrolls, so repeated clicks never land on another one.
    popup(l.length === 1 ? `Erase ${cut(l[0].name, 44)} (${fmt(l[0].size)})?` : `Erase ${l.length} items (${fmt(sum(l))})?`, lines, l.length === 1
      ? [...(l[0].trash ? [['Move to Trash (t)', 'yellow', 'trash', () => answer(true, true)]] : []), red, keep]
      : [...(modal.max ? [['Scroll', 'blue', 'more', () => scrollErase(modal.room)]] : []), ...(ask.length && others.length ? [['Green only (g)', 'green', 'green', answerGreen]] : []), red, keep]);
  }
  function openAuto() { open({ type: 'auto' }); }
  async function setAuto(opt) {
    if (!ready()) return;
    modal = null;
    if (dry) return say('Dry run: the schedule was not changed.', 'yellow');
    try { if (opt) await autoOn(opt); else await autoOff(); auto = loadConfig().auto; say(auto ? `Automatic cleanup runs ${describe(auto)}.` : 'Automatic cleanup is off.'); } catch (e) { say(e.message, 'red'); }
  }
  function drawAuto() {
    const lines = [...rules(loadConfig()).map((r) => ['★ ' + r, 'green']), [NEVER, 'yellow'], ['It erases for good without asking, and writes everything to the log.', 'text']];
    popup(auto ? `Automatic cleanup: ${describe(auto)}` : 'Automatic cleanup', lines, auto
      ? [['Turn off', 'red', 'aoff', () => setAuto(null)], ['Close (esc)', 'green', 'no', () => { modal = null; }]]
      : [['Every day', 'yellow', 'aday', () => setAuto({ every: 'day' })], ['Every week', 'yellow', 'awk', () => setAuto({ every: 'week' })], ['Not now (esc)', 'green', 'no', () => { modal = null; }]]);
  }
  function flush() {
    let out = '\x1b[?2026h';
    for (let r = 0; r < H; r++) { let s = '', st = ''; for (const c of grid[r]) { if (c.st !== st) s += st = c.st; s += c.ch; } if (prev[r] !== s) out += `\x1b[${r + 1};1H${s}`; prev[r] = s; }
    prev.length = H; process.stdout.write(out + '\x1b[0m\x1b[?2026l');
  }

  // ── input
  const stepCat = (n) => setCat(CATS[(CATS.findIndex((c) => c.id === cat) + n + CATS.length) % CATS.length].id);
  function reveal() { const i = at(), p = i?.path || i?.paths?.[0]; if (p) run('open', ['-R', p], { timeout: 10000 }); }
  function protect() {
    const i = at(); if (!i || i.state !== 'ready' || i.level === 'look') return;
    try { const c = loadConfig(); c.keep = [...new Set([...c.keep, i.id, ...(i.kind === 'files' ? [] : i.paths || [])])]; saveConfig(c); S.items = S.items.filter((x) => x !== i); say(`Protected: ${i.name}. debris will not list it again. Undo it in ~/.config/debris/config.json.`); } catch (e) { say(e.message, 'red'); }
  }
  const startScan = () => scan({ roots }).catch((e) => { S.scanning = false; say(e.message, 'red'); });
  function rescan() { if (working || queue.length || S.scanning) return; cur = top = 0; touched = false; order = []; startScan(); }
  function quit() { if ((working || queue.length) && !quitArmed) { quitArmed = true; setTimeout(() => { quitArmed = false; dirty = true; }, 3000); return; } leave(0); }
  function leave(code) {
    for (const p of children) p.kill('SIGTERM');
    process.stdout.write('\x1b[?2004l\x1b[?1006l\x1b[?1003l\x1b[?1000l\x1b[?25h\x1b[0m\x1b[?1049l');
    if (process.stdin.isTTY) process.stdin.setRawMode(false);
    if (freed) console.log(`debris freed about ${fmt(freed)}. ${fmt(disk.free)} is free now. Log: ${tilde(LOG)}`);
    process.exit(code);
  }
  function key(k) {
    lastInput = Date.now(); touched = true;
    if (k === '\x03') return quit();
    if ((W < 76 || H < 22) && !['q', '\x1b'].includes(k)) return; // nothing is on the screen, so nothing can be confirmed
    if (modal) {
      if (k === '\x1b' || k === 'n' || k === 'q') modal = null;
      else if (modal.type === 'clean' && /^y$/i.test(k)) answerClean();
      else if (modal.type === 'erase' && /^y$/i.test(k)) answer(true);
      else if (modal.type === 'erase' && k === 'g' && modal.list.some((i) => i.level === 'ask') && modal.list.length > 1) answerGreen();
      else if (['\x1b[B', '\x1bOB', 'j'].includes(k)) scrollErase(1);
      else if (['\x1b[A', '\x1bOA', 'k'].includes(k)) scrollErase(-1);
      else if (k === ' ' || k === '\x1b[6~') scrollErase(modal.room || 1);
      else if (k === '\x1b[5~') scrollErase(-(modal.room || 1));
      else if (modal.type === 'erase' && k === 't' && modal.list.length === 1 && modal.list[0].trash) answer(true, true);
      return;
    }
    const page = H - 14;
    switch (k) {
      case '\x1b[A': case '\x1bOA': case 'k': cur--; break;
      case '\x1b[B': case '\x1bOB': case 'j': cur++; break;
      case '\x1b[5~': cur -= page; break;
      case '\x1b[6~': cur += page; break;
      case '\t': case '\x1b[C': case '\x1bOC': case 'l': stepCat(1); break;
      case '\x1b[Z': case '\x1b[D': case '\x1bOD': case 'h': stepCat(-1); break;
      case ' ': if (at()) toggle(at()); if (!at()?.open) cur++; break;
      case 'e': if (at()) { const i = at(); cur = lines.findIndex((l) => l.item === i); expand(i); } break;
      case 'E': expandAll(); break;
      case 'a': tickPicks(); break;
      case 'c': if (settled()) openClean(false); break;
      case 'C': if (settled()) openClean(true); break;
      case '\r': if (settled()) act(); break;
      case 'p': if (settled()) protect(); break;
      case 'o': reveal(); break;
      case 'r': rescan(); break;
      case 's': openAuto(); break;
      case 'q': quit(); break;
    }
    cur = Math.max(0, Math.min(cur, lines.length - 1));
  }
  function mouse(b, x, y, up) {
    lastInput = Date.now(); hover = { x, y };
    if (b & 64) { touched = true; if (modal) scrollErase(b & 1 ? 3 : -3); else cur = Math.max(0, Math.min(lines.length - 1, cur + (b & 1 ? 3 : -3))); return; }
    if (b & 32 || (b & 3) !== 0) return;
    touched = true;
    const z = [...hits].reverse().find((q) => x >= q.x && x < q.x + q.w && y === q.y);
    if (!up) { pressed = z?.id ?? null; return; }
    if (z && z.id === pressed) z.fn(); // press and release must land on the same thing
    pressed = null;
  }
  let buf = '', escT = null, pasting = false, pasteT = null, deafUntil = Date.now() + 700; // a command pasted after "debris" in the shell arrives here
  // Pasted or typed-ahead text must never act: only single key presses, escape codes and the mouse do.
  function feed(s) {
    const lone = [...s].length === 1;
    if (Date.now() < deafUntil && !s.includes('\x03')) { if (!s.startsWith('\x1b[<')) deafUntil = Math.max(deafUntil, Date.now() + 400); if (!/\x1b\[20[01]~/.test(s)) return; }
    buf += s; clearTimeout(escT);
    if (pasting && !buf.includes('\x03')) { const end = buf.indexOf('\x1b[201~'); buf = end >= 0 ? buf.slice(end) : buf.slice(-5); if (end < 0) return; }
    while (buf) {
      let m;
      if ((m = /^\x1b\[20([01])~/.exec(buf))) { pasting = m[1] === '0'; clearTimeout(pasteT); if (pasting) pasteT = setTimeout(() => { pasting = false; buf = ''; }, 1500); }
      else if (buf[0] === '\x03') { pasting = false; m = ['\x03']; key('\x03'); }
      else if (pasting) { m = [buf[0] === '\x1b' && buf.length < 6 ? '' : buf[0]]; if (!m[0]) break; }
      else if ((m = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(buf))) mouse(+m[1], +m[2] - 1, +m[3] - 1, m[4] === 'm');
      else if ((m = /^\x1b\[[0-9;?]*[A-Za-z~]/.exec(buf)) || (m = /^\x1bO[A-Z]/.exec(buf))) key(m[0]);
      else if (/^\x1b(\[[<0-9;?]*|O)?$/.test(buf)) { escT = setTimeout(() => { const esc = buf === '\x1b'; buf = ''; if (esc) { key('\x1b'); draw(); } }, 60); break; }
      else if (lone) { m = [buf[0]]; key(buf[0]); }
      else { m = /^[^\x1b\x03]+/.exec(buf) || [buf[0]]; deafUntil = Date.now() + 400; } // several characters at once: pasted, so ignored, and so is what follows right after
      buf = buf.slice(m[0].length);
    }
    draw();
  }

  S.changed = () => { dirty = true; };
  process.stdout.write('\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1003h\x1b[?1006h\x1b[?2004h');
  process.stdin.setRawMode(true); process.stdin.setEncoding('utf8'); process.stdin.resume(); process.stdin.on('data', feed);
  process.stdout.on('resize', () => { prev = []; process.stdout.write('\x1b[2J'); draw(); });
  for (const s of ['SIGTERM', 'SIGHUP']) process.on(s, () => leave(0));
  for (const s of ['uncaughtException', 'unhandledRejection']) process.on(s, (e) => { process.exitCode = 1; process.stdout.write('\x1b[?2004l\x1b[?1006l\x1b[?1003l\x1b[?1000l\x1b[?25h\x1b[0m\x1b[?1049l'); console.error(e); process.exit(1); });
  setInterval(() => { spin++; if (dirty || S.scanning || working || S.notes.length || toast) { dirty = false; draw(); } }, 100);
  setInterval(async () => { if (!working) { disk = await diskFree(); dirty = true; } }, 15000);
  diskFree().then((d) => { disk = d; dirty = true; });
  startScan();
}
