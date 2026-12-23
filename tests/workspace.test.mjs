// Tests for multi-chart workspace state, alerts and channel geometry.
// Run with: node --test "tests/*.test.mjs"   (localStorage is absent in Node; the store falls back to memory)
import test from 'node:test';
import assert from 'node:assert/strict';
import { workspace, setCell, setSync, setLayout, setActive, addStudy, removeStudy, applyStudies, activeCell } from '../assets/js/chart/store/workspace.js';
import { alertHit, saveTemplate, templates, addToList, cycleFlag, activeList, FLAGS } from '../assets/js/chart/store/library.js';
import { channelOffset } from '../assets/js/chart/drawings/geometry.js';

test('alerts: crosses needs a previous price and fires from either side, touching counts', () => {
  assert.equal(alertHit('crosses', 100, NaN, 101), false);
  assert.equal(alertHit('crosses', 100, 99, 101), true);
  assert.equal(alertHit('crosses', 100, 101, 99), true);
  assert.equal(alertHit('crosses', 100, 99, 100), true);
  assert.equal(alertHit('crosses', 100, 101, 102), false);
  assert.equal(alertHit('above', 100, NaN, 100), true);
  assert.equal(alertHit('below', 100, NaN, 100.5), false);
});

test('channel offset is measured at the third point time', () => {
  assert.equal(channelOffset({ time: 0, price: 100 }, { time: 10, price: 110 }, { time: 5, price: 120 }), 15);
  assert.equal(channelOffset({ time: 3, price: 100 }, { time: 3, price: 200 }, { time: 3, price: 90 }), -10);
});

test('cells: symbol/timeframe changes stay in one chart unless sync is on', () => {
  setLayout('2x2');
  setSync({ symbol: false, tf: false });
  const before = workspace.get().cells.map((c) => c.symbol);
  setCell(1, { symbol: 'XAUUSDT.P' });
  assert.deepEqual(workspace.get().cells.map((c) => c.symbol), [before[0], 'XAUUSDT.P', before[2], before[3]]);
  setSync({ tf: true });
  setCell(0, { tf: '4h' });
  assert.deepEqual(workspace.get().cells.map((c) => c.tf), ['4h', '4h', '4h', '4h']);
  setLayout('1x2');
  setCell(0, { tf: '1D' }); // only visible charts follow
  assert.deepEqual(workspace.get().cells.map((c) => c.tf), ['1D', '1D', '4h', '4h']);
});

test('studies: add to the focused chart, remove anywhere, templates get fresh ids', () => {
  setActive(1);
  const st = addStudy('builtin:sma_touch');
  assert.ok(workspace.get().cells[1].studies.some((s) => s.uid === st.uid));
  assert.ok(!workspace.get().cells[0].studies.some((s) => s.uid === st.uid));
  const t = saveTemplate('test', activeCell().studies);
  assert.equal(templates.get().at(-1).id, t.id);
  applyStudies(0, t.studies);
  const ids0 = workspace.get().cells[0].studies.map((s) => s.uid), ids1 = workspace.get().cells[1].studies.map((s) => s.uid);
  assert.equal(ids0.length, ids1.length);
  assert.ok(ids0.every((id) => !ids1.includes(id)), 'template copies must not share uids');
  removeStudy(st.uid);
  assert.ok(!workspace.get().cells[1].studies.some((s) => s.uid === st.uid));
});

test('watchlist flags cycle through every colour and back to none', () => {
  const l = activeList();
  addToList(l.id, 'XAUUSDT.P');
  const flag = () => activeList().items.find((x) => x.symbol === 'XAUUSDT.P').flag;
  const seen = [];
  for (let i = 0; i <= FLAGS.length; i++) { cycleFlag(l.id, 'XAUUSDT.P'); seen.push(flag()); }
  assert.deepEqual(seen, [...FLAGS, null]);
});

test('alert messages fill TradingView-style placeholders and keep unknown ones', async () => {
  const { fillMessage } = await import('../assets/js/chart/store/library.js');
  const v = { ticker: 'BTCUSDT.P', interval: '1h', time: 1_700_000_000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 1234.6, fmt: (x, isVol) => (isVol ? String(Math.round(x)) : x.toFixed(2)) };
  assert.equal(fillMessage('{{ticker}} {{interval}} closed {{close}} vol {{ volume }} {{plot_0}}', v), 'BTCUSDT.P 1h closed 1.50 vol 1235 {{plot_0}}');
  assert.equal(fillMessage('at {{time}}', v), 'at 2023-11-14 22:13 UTC');
});

test('drawing templates: per-tool defaults, cleaned styles, delete', async () => {
  const { drawStyles, saveDrawTemplate, deleteDrawTemplate, setDefaultStyle, defaultStyle } = await import('../assets/js/chart/store/library.js');
  const t = saveDrawTemplate('Thick dashed', 'trend', { color: '#ff7a73', width: 3, dash: 'dashed', junk: 1 });
  assert.deepEqual(t.style, { color: '#ff7a73', width: 3, dash: 'dashed' });
  setDefaultStyle('trend', t.style);
  assert.deepEqual(defaultStyle('trend'), t.style);
  assert.equal(defaultStyle('fib'), null);
  setDefaultStyle('trend', { color: '#fff', width: 9, dash: 'wavy' });
  assert.deepEqual(defaultStyle('trend'), { color: '#fff', width: 2, dash: 'solid' }, 'invalid width/dash fall back');
  setDefaultStyle('trend', null);
  assert.equal(defaultStyle('trend'), null);
  deleteDrawTemplate(t.id);
  assert.ok(!drawStyles.get().list.some((x) => x.id === t.id));
});

test('signal watchlists: symbols from every row shape, India tagged, deduped, refresh keeps flags', async () => {
  const { buildSignalLists, installLists, watchlists, SIGNAL_LISTS } = await import('../assets/js/chart/store/library.js');
  const bundle = { signals: {
    weinstein: { US: { rows: [{ symbol: 'aaa' }, { symbol: 'BBB' }, { symbol: 'AAA' }] }, IN: { rows: [{ symbol: 'CCC' }] } },
    accumulation: { US: { buys: [{ ticker: 'DDD' }], watch: [{ ticker: 'EEE' }] }, IN: { near: [{ ticker: 'FFF.NS' }] } },
    reversal: { US: { configs: { v5: [{ symbol: 'GGG' }], v6: [{ symbol: 'GGG' }, { symbol: 'HHH' }] } } },
    ema_vcp: { US: { records: [{ symbol: 'III' }] }, India: { records: [{ symbol: 'JJJ' }] } },
    sma_touch: { US: { records: [{ symbol: 'KKK' }] }, India: { records: [{ symbol: 'LLL' }] } },
    auction_flow: { US: { records: [{ symbol: 'MMM' }] }, India: { records: [{ symbol: 'NNN' }] } },
    rs_swing: { US: { records: [{ symbol: 'OOO' }] }, India: { records: [{ symbol: 'PPP' }] } },
    bull_reversal: { US: { records: [{ symbol: 'QQQ2' }] }, India: { records: [{ symbol: 'RRR' }] } },
  } };
  const lists = buildSignalLists(bundle);
  assert.equal(lists.length, SIGNAL_LISTS.length);
  const by = Object.fromEntries(lists.map((l) => [l.name, l.symbols]));
  assert.deepEqual(by['02. Weinstein Stage-2 scanner (30-week MA bull market bottom)'], ['AAA', 'BBB', 'CCC.NS']);
  assert.deepEqual(by['18. Accumulation bot'], ['DDD', 'EEE', 'FFF.NS']);
  assert.deepEqual(by['19. Reversal bot'], ['GGG', 'HHH']);
  assert.deepEqual(by['07. EMA-VCP Positional Strategy'], ['III', 'JJJ.NS']);
  assert.deepEqual(by['01. SMA Touch Score (US 3.0/1.5R, IN 75)'], ['KKK', 'LLL.NS']);
  assert.deepEqual(by['20. AUCTION FLOW PRO [Kelly carter]'], ['MMM', 'NNN.NS']);
  assert.deepEqual(by['21. RS Swing Trading: EOD Checklist & Screeners'], ['OOO', 'PPP.NS']);
  assert.deepEqual(by['22. Bullish Reversal (Sweep, HL, BOS, Retest)'], ['QQQ2', 'RRR.NS']);
  assert.deepEqual(by['03. Revenue trend and price dip'], []);
  installLists(lists);
  const wl = () => watchlists.get().lists.find((l) => l.name === '02. Weinstein Stage-2 scanner (30-week MA bull market bottom)');
  const id = wl().id;
  watchlists.set((w) => ({ ...w, lists: w.lists.map((l) => (l.id === id ? { ...l, items: l.items.map((x) => (x.symbol === 'BBB' ? { ...x, flag: '#ff7a73' } : x)) } : l)) }));
  installLists([{ name: '02. Weinstein Stage-2 scanner (30-week MA bull market bottom)', symbols: ['BBB', 'ZZZ'] }]);
  assert.equal(wl().id, id, 'same list, refreshed');
  assert.deepEqual(wl().items, [{ symbol: 'BBB', flag: '#ff7a73' }, { symbol: 'ZZZ', flag: null }]);
});

test('signal catalog numbers Technical signals 01-22 and matches the automatic list names', async () => {
  const { TECH_TITLES } = await import('../assets/js/lib/signal-catalog.js');
  const { AUTO_LIST_NAMES } = await import('../assets/js/chart/store/auto-lists.js');
  const titles = [...TECH_TITLES.values()];
  assert.equal(titles.length, 22);
  titles.forEach((t, i) => assert.ok(t.startsWith(String(i + 1).padStart(2, '0') + '. '), t));
  assert.equal(AUTO_LIST_NAMES.length, 24);
  assert.deepEqual(AUTO_LIST_NAMES.slice(0, 22), titles);
  assert.equal(AUTO_LIST_NAMES[0], '01. SMA Touch Score (US 3.0/1.5R, IN 75)');
  assert.equal(AUTO_LIST_NAMES[1], '02. Weinstein Stage-2 scanner (30-week MA bull market bottom)');
  assert.equal(AUTO_LIST_NAMES[19], '20. AUCTION FLOW PRO [Kelly carter]');
  assert.equal(AUTO_LIST_NAMES[20], '21. RS Swing Trading: EOD Checklist & Screeners');
  assert.equal(AUTO_LIST_NAMES[21], '22. Bullish Reversal (Sweep, HL, BOS, Retest)');
  assert.deepEqual(AUTO_LIST_NAMES.slice(22), ['US top 500', 'India top 500']);
});

test('legacy signal list names are renamed in place, keeping symbols and flags', async () => {
  const { installLists, watchlists } = await import('../assets/js/chart/store/library.js');
  watchlists.set({ active: 'x', lists: [{ id: 'x', name: '06 Master S/R', items: [{ symbol: 'AAA', flag: '#ff7a73' }] }] });
  installLists([{ name: '08. Master Support & Resistance Framework', symbols: ['AAA', 'BBB'] }]);
  const l = watchlists.get().lists.find((x) => x.id === 'x');
  assert.equal(l.name, '08. Master Support & Resistance Framework');
  assert.deepEqual(l.items, [{ symbol: 'AAA', flag: '#ff7a73' }, { symbol: 'BBB', flag: null }]);
});

test('RS Swing automatic list refreshes in place without duplicates and keeps flags', async () => {
  const { installLists, watchlists } = await import('../assets/js/chart/store/library.js');
  watchlists.set({ active: 'x', lists: [] });
  const name = '21. RS Swing Trading: EOD Checklist & Screeners';
  installLists([{ name, symbols: ['OOO', 'PPP'] }]);
  const first = watchlists.get().lists.find((l) => l.name === name);
  watchlists.set((w) => ({ ...w, lists: w.lists.map((l) => (l.id === first.id ? { ...l, items: l.items.map((it) => (it.symbol === 'OOO' ? { ...it, flag: '#ff7a73' } : it)) } : l)) }));
  installLists([{ name, symbols: ['OOO', 'QQQ'] }]);
  const lists = watchlists.get().lists;
  assert.equal(lists.filter((l) => l.name === name).length, 1);
  assert.equal(lists.length, 1);
  assert.equal(lists[0].id, first.id);
  assert.deepEqual(lists[0].items, [{ symbol: 'OOO', flag: '#ff7a73' }, { symbol: 'QQQ', flag: null }]);
});

test('previous 19-list sequence is renamed to the new order without collisions', async () => {
  const { installLists, watchlists } = await import('../assets/js/chart/store/library.js');
  watchlists.set({ active: 'a', lists: [
    { id: 'a', name: '01. Weinstein Stage-2 scanner (30-week MA bull market bottom)', items: [] },
    { id: 'b', name: '02. Revenue trend and price dip', items: [] },
    { id: 'c', name: '19. SMA Touch Score (US 3.0/1.5R, IN 75)', items: [] },
  ] });
  installLists([
    { name: '01. SMA Touch Score (US 3.0/1.5R, IN 75)', symbols: ['KKK'] },
    { name: '02. Weinstein Stage-2 scanner (30-week MA bull market bottom)', symbols: ['AAA'] },
    { name: '03. Revenue trend and price dip', symbols: ['BBB'] },
  ]);
  const byId = Object.fromEntries(watchlists.get().lists.map((l) => [l.id, l.name]));
  assert.equal(byId.a, '02. Weinstein Stage-2 scanner (30-week MA bull market bottom)');
  assert.equal(byId.b, '03. Revenue trend and price dip');
  assert.equal(byId.c, '01. SMA Touch Score (US 3.0/1.5R, IN 75)');
  assert.equal(watchlists.get().lists.length, 3);
});

test('retired Crypto and empty seeded lists are dropped; lists with symbols are kept', async () => {
  const { dropRetiredLists } = await import('../assets/js/chart/store/library.js');
  const next = dropRetiredLists({
    active: 'a',
    lists: [
      { id: 'a', name: 'Crypto', items: [{ symbol: 'BTCUSDT.P', flag: null }] },
      { id: 'b', name: 'My list 1', items: [] },
      { id: 'c', name: 'My list 2', items: [{ symbol: 'TEST', flag: null }] },
      { id: 'd', name: '01 Weinstein Stage-2', items: [] },
    ],
  });
  assert.deepEqual(next.lists.map((l) => l.name), ['My list 2', '02. Weinstein Stage-2 scanner (30-week MA bull market bottom)']);
  assert.equal(next.active, 'c');
});
