// Saved things that are not the live workspace: watchlists, indicator templates, layout presets
// and price alerts. Each is a small observable store persisted in localStorage (lib/store.js
// never throws). All of it stays in this browser.

import { store } from '../../lib/store.js';
import { TECH_SIGNALS, TECH_TITLES } from '../../lib/signal-catalog.js';
import { createStore, uid, workspace, LAYOUT_CELLS, isKnownRef } from './workspace.js';

const load = (key, fallback, ok) => { const v = store.get(key, fallback); return ok(v) ? v : fallback; };

// ------------------------------------------------------------------ watchlists
/**
 * @typedef {{ symbol: string, flag: string|null }} WatchItem  flag: one of FLAGS or null
 * @typedef {{ id: string, name: string, items: WatchItem[] }} WatchList
 */
export const FLAGS = ['#ff7a73', '#f0b849', '#2fcb92', '#3987e5', '#9085e9'];
const DEFAULT_LISTS = {
  active: 'w1',
  lists: [{ id: 'w1', name: 'Watchlist', items: [] }],
};
export const watchlists = createStore(
  load('chart:watchlists', structuredClone(DEFAULT_LISTS), (v) => v && Array.isArray(v.lists) && v.lists.length && v.lists.every((l) => l.id && Array.isArray(l.items))),
  (s) => store.set('chart:watchlists', s),
);
// Lists saved with older numbering (unnumbered first, then the 01-18 + 19 sequence) are renamed
// in place, so existing lists keep their symbols, flags and position instead of being duplicated.
const LEGACY_SIGNAL_KEYS = [
  ['01 Weinstein Stage-2', 'weinstein'], ['02 Revenue Dip', 'revenue_dip'], ['03 VCP Positional', 'vcp'],
  ['04 BB Ladder', 'bbladder'], ['05 EMA Playbook', 'ema_playbook'], ['06 Master S/R', 'msr'],
  ['07 Pullback-Retest MTF', 'pbmtf'], ['08 Inverse H&S', 'inversehs'], ['09 Break & Retest', 'breakretest'],
  ['10 Market Context', 'context'], ['11 Analog Setup', 'analog'], ['12 Base + Breakout', 'basebreakout'],
  ['13 MTF Trend', 'mtf'], ['14 Logic 3 DBE', 'dbe'], ['15 Double-Bottom Pyramid', 'dbpyramid'],
  ['16 Accumulation Bot', 'accumulation'], ['17 Reversal Bot', 'reversal'],
  ['18. SMA Touch Score (US 3.0/1.5R, IN 75)', 'sma_touch'],
  ['01. Weinstein Stage-2 scanner (30-week MA bull market bottom)', 'weinstein'],
  ['02. Revenue trend and price dip', 'revenue_dip'], ['03. VCP Positional scanner', 'vcp'],
  ['04. BB Ladder', 'bbladder'], ['05. Multi-Timeframe EMA Trade Execution Checklist', 'ema_playbook'],
  ['06. EMA-VCP Positional Strategy', 'ema_vcp'], ['07. Master Support & Resistance Framework', 'msr'],
  ['08. Pullback-Retest MTF Swing Strategy', 'pbmtf'], ['09. Inverse head & shoulders', 'inversehs'],
  ['10. Break & Retest Master Framework', 'breakretest'], ['11. Market context classifier', 'context'],
  ['12. Analog setup scanner', 'analog'], ['13. Base + breakout scanner', 'basebreakout'],
  ['14. MTF Trend Strategy', 'mtf'], ['15. Logic 3 DBE', 'dbe'], ['16. Double-bottom pyramid scanner', 'dbpyramid'],
  ['17. Reversal bot', 'reversal'], ['18. Accumulation bot', 'accumulation'],
  ['18. Reversal bot', 'reversal'], ['19. Accumulation bot', 'accumulation'],
  ['19. SMA Touch Score (US 3.0/1.5R, IN 75)', 'sma_touch'],
];
export const LEGACY_SIGNAL_NAMES = new Map(LEGACY_SIGNAL_KEYS
  .map(([oldName, key]) => [oldName, TECH_TITLES.get(key)])
  .filter(([oldName, next]) => next && oldName !== next));

/** Rename legacy list names in place; never overwrite a list that already has the new name. */
export function migrateSignalNames(lists) {
  const taken = new Set(lists.map((l) => l.name));
  for (const l of lists) {
    const next = LEGACY_SIGNAL_NAMES.get(l.name);
    if (next && !taken.has(next)) {
      taken.delete(l.name);
      taken.add(next);
      l.name = next;
    }
  }
  return lists;
}

// The Crypto list and the seeded empty "My list 1-5" placeholders were removed from the
// watchlist feature. Drop them from browsers that still hold them, but keep any list that
// has symbols in it so nothing the owner typed is lost.
const RETIRED_NAMES = new Set(['Crypto', 'Crypto perps', 'Majors & gold']);
export function dropRetiredLists(w) {
  const lists = migrateSignalNames(w.lists
    .filter((l) => !RETIRED_NAMES.has(l.name) && !(/^My list [1-5]$/.test(l.name) && !l.items.length))
    .map((l) => ({ ...l })));
  const changed = lists.length !== w.lists.length || lists.some((l, i) => l.name !== w.lists[i].name);
  if (!changed) return w;
  const kept = lists.length ? lists : structuredClone(DEFAULT_LISTS.lists);
  return { ...w, active: kept.some((l) => l.id === w.active) ? w.active : kept[0].id, lists: kept };
}
watchlists.set(dropRetiredLists);
export const activeList = () => { const w = watchlists.get(); return w.lists.find((l) => l.id === w.active) || w.lists[0]; };
const patchList = (id, fn) => watchlists.set((w) => ({ ...w, lists: w.lists.map((l) => (l.id === id ? fn(l) : l)) }));
export function addList(name) { const l = { id: uid('w'), name, items: [] }; watchlists.set((w) => ({ active: l.id, lists: [...w.lists, l] })); return l; }
export function renameList(id, name) { patchList(id, (l) => ({ ...l, name })); }
export function deleteList(id) {
  watchlists.set((w) => {
    const lists = w.lists.filter((l) => l.id !== id);
    if (!lists.length) lists.push({ id: uid('w'), name: 'Watchlist', items: [] });
    return { active: w.active === id ? lists[0].id : w.active, lists };
  });
}
export function selectList(id) { watchlists.set((w) => ({ ...w, active: id })); }
export function addToList(id, symbol) { patchList(id, (l) => (l.items.some((x) => x.symbol === symbol) ? l : { ...l, items: [...l.items, { symbol, flag: null }] })); }
export function removeFromList(id, symbol) { patchList(id, (l) => ({ ...l, items: l.items.filter((x) => x.symbol !== symbol) })); }
export function clearSignalRow(listId, key) {
  patchList(listId, (l) => ({ ...l, items: [] }));
}
/** Cycle an item's colour flag: none -> each flag -> none. */
export function cycleFlag(id, symbol) {
  patchList(id, (l) => ({ ...l, items: l.items.map((x) => {
    if (x.symbol !== symbol) return x;
    const i = x.flag ? FLAGS.indexOf(x.flag) : -1;
    return { ...x, flag: i + 1 < FLAGS.length ? FLAGS[i + 1] : null };
  }) }));
}
export function moveInList(id, symbol, dir) {
  patchList(id, (l) => {
    const i = l.items.findIndex((x) => x.symbol === symbol), j = i + dir;
    if (i < 0 || j < 0 || j >= l.items.length) return l;
    const items = l.items.slice(); [items[i], items[j]] = [items[j], items[i]];
    return { ...l, items };
  });
}

// ------------------------------------------------------------------ indicator templates & layouts
/** @typedef {{ id: string, name: string, studies: { ref: string, inputs: object, styles: object, hidden: boolean }[] }} Template */
// Saved templates/layouts may still mention the retired built-ins (EMA, RSI, …): keep only
// live references (user scripts and the 22 watchlist built-ins) when loading from storage.
const liveStudies = (list) => (Array.isArray(list) ? list.filter((s) => s && isKnownRef(s.ref)) : []);
export const templates = createStore(
  load('chart:templates', [], Array.isArray)
    .filter((t) => t && typeof t === 'object' && t.id)
    .map((t) => ({ ...t, studies: liveStudies(t.studies) })),
  (s) => store.set('chart:templates', s),
);
const strip = (studies) => liveStudies(studies).map(({ ref, inputs, styles, hidden }) => ({ ref, inputs: structuredClone(inputs || {}), styles: structuredClone(styles || {}), hidden: !!hidden }));
export function saveTemplate(name, studies) { const t = { id: uid('t'), name, studies: strip(studies) }; templates.set([...templates.get(), t]); return t; }
export function deleteTemplate(id) { templates.set(templates.get().filter((t) => t.id !== id)); }

/** @typedef {{ id: string, name: string, layout: string, sync: object, cells: { symbol: string, tf: string, studies: any[] }[] }} LayoutPreset */
export const layouts = createStore(
  load('chart:layouts', [], Array.isArray)
    .filter((l) => l && typeof l === 'object' && l.id)
    .map((l) => ({ ...l, cells: Array.isArray(l.cells) ? l.cells.map((c) => ({ ...c, studies: liveStudies(c && c.studies) })) : [] })),
  (s) => store.set('chart:layouts', s),
);
export function saveLayout(name) {
  const w = workspace.get();
  const p = { id: uid('l'), name, layout: w.layout, sync: { ...w.sync }, cells: w.cells.map((c) => ({ symbol: c.symbol, tf: c.tf, studies: strip(c.studies) })) };
  layouts.set([...layouts.get(), p]);
  return p;
}
export function applyLayout(id) {
  const p = layouts.get().find((x) => x.id === id);
  if (!p) return;
  workspace.set((w) => ({
    ...w,
    layout: LAYOUT_CELLS[p.layout] ? p.layout : '1x1',
    active: 0,
    sync: { ...w.sync, ...p.sync },
    cells: w.cells.map((c, i) => {
      const pc = p.cells[i];
      if (!pc) return c;
      return { symbol: pc.symbol, tf: pc.tf, studies: liveStudies(pc.studies).map((s) => ({ uid: uid('s'), ref: s.ref, inputs: structuredClone(s.inputs || {}), styles: structuredClone(s.styles || {}), hidden: !!s.hidden })) };
    }),
  }));
}
export function deleteLayout(id) { layouts.set(layouts.get().filter((x) => x.id !== id)); }

// ------------------------------------------------------------------ alerts
/**
 * @typedef {Object} Alert
 * @property {string} id @property {'price'|'script'} kind @property {string} symbol
 * @property {'crosses'|'above'|'below'} cond  price alerts
 * @property {number} price  price alerts
 * @property {string} tf  script alerts: timeframe the script runs on
 * @property {string} ref  script alerts: 'builtin:x' or 'script:id'
 * @property {Record<string, any>} inputs  script alerts: input overrides
 * @property {string} condTitle  script alerts: the alertcondition() title
 * @property {'once'|'every'} freq  once: switch off after firing; every: fire on every bar close that meets it
 * @property {string} note @property {boolean} active
 * @property {number} created @property {number|null} firedAt @property {number|null} firedPrice
 */
export const alerts = createStore(
  load('chart:alerts', [], Array.isArray)
    .map((a) => ({ kind: 'price', freq: 'once', ...a }))
    .filter((a) => a.kind !== 'script' || isKnownRef(a.ref)),
  (s) => store.set('chart:alerts', s),
);
export function addAlert(fields) {
  const a = { id: uid('a'), kind: 'price', freq: 'once', note: '', active: true, created: Date.now(), firedAt: null, firedPrice: null, ...fields };
  alerts.set([...alerts.get(), a]);
  return a;
}
export function patchAlert(id, patch) { alerts.set(alerts.get().map((a) => (a.id === id ? { ...a, ...patch } : a))); }
export function deleteAlert(id) { alerts.set(alerts.get().filter((a) => a.id !== id)); }

/**
 * Has the alert's condition been met by the move from prev to last? Pure, so it is tested.
 * "crosses" fires when the price passes or touches the level from either side;
 * "above"/"below" fire on the first price at or beyond the level, even with no previous price.
 */
export function alertHit(cond, level, prev, last) {
  if (!Number.isFinite(last)) return false;
  if (cond === 'above') return last >= level;
  if (cond === 'below') return last <= level;
  if (!Number.isFinite(prev)) return false;
  return (prev < level && last >= level) || (prev > level && last <= level);
}

/**
 * Fill TradingView-style placeholders in an alertcondition() message:
 * {{ticker}} {{interval}} {{open}} {{high}} {{low}} {{close}} {{volume}} {{time}}. Unknown ones stay as typed.
 */
export function fillMessage(tpl, v) {
  return String(tpl || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => {
    const key = k.toLowerCase();
    if (key === 'ticker') return v.ticker;
    if (key === 'interval') return v.interval;
    if (key === 'time') return new Date(v.time * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
    if (['open', 'high', 'low', 'close', 'volume'].includes(key)) return v.fmt(v[key], key === 'volume');
    return m;
  });
}

// ------------------------------------------------------------------ drawing style templates
/**
 * @typedef {{ color: string, width: number, dash: 'solid'|'dashed'|'dotted' }} DrawStyle
 * @typedef {{ id: string, name: string, type: string, style: DrawStyle }} DrawTemplate
 * Templates are per tool (a trend-line template applies to trend lines). A tool's default style is
 * used for every new drawing of that tool.
 */
const cleanStyle = (s) => ({ color: typeof s.color === 'string' ? s.color : '#f0b849', width: [1, 2, 3, 4].includes(s.width) ? s.width : 2, dash: ['solid', 'dashed', 'dotted'].includes(s.dash) ? s.dash : 'solid' });
export const drawStyles = createStore(
  load('chart:drawStyles', { defaults: {}, list: [] }, (v) => v && typeof v.defaults === 'object' && Array.isArray(v.list)),
  (s) => store.set('chart:drawStyles', s),
);
export function saveDrawTemplate(name, type, style) {
  const t = { id: uid('dt'), name, type, style: cleanStyle(style) };
  drawStyles.set((s) => ({ ...s, list: [...s.list, t] }));
  return t;
}
export function deleteDrawTemplate(id) { drawStyles.set((s) => ({ ...s, list: s.list.filter((t) => t.id !== id) })); }
export function setDefaultStyle(type, style) {
  drawStyles.set((s) => {
    const defaults = { ...s.defaults };
    if (style) defaults[type] = cleanStyle(style); else delete defaults[type];
    return { ...s, defaults };
  });
}
/** @returns {DrawStyle|null} */
export const defaultStyle = (type) => drawStyles.get().defaults[type] || null;

// ------------------------------------------------------------------ watchlists from your signals
// Built in the browser from the unlocked Technical bundle (the Scanner page's data), so the
// symbols never pass through the public repository. One list per Technical signal, in the
// Signals tab's order, with exactly the same numbered names. India symbols get ".NS" so the
// two markets stay apart.
export const SIGNAL_LISTS = TECH_SIGNALS
  .filter(({ key }) => !(key === 'accumulation' || key === 'reversal'))
  .map(({ key }) => [key, TECH_TITLES.get(key)]);
const isIndia = (k) => /^(in|ind|india|nse|bse)$/i.test(String(k));

/** Every symbol/ticker field under one signal's data, India tagged by its market key. */
export function symbolsOf(node, market = '', out = [], depth = 0) {
  if (!node || typeof node !== 'object' || depth > 8) return out;
  if (Array.isArray(node)) { for (const x of node) symbolsOf(x, market, out, depth + 1); return out; }
  const raw = typeof node.symbol === 'string' ? node.symbol : typeof node.ticker === 'string' ? node.ticker : null;
  if (raw && raw.trim()) {
    let s = raw.trim().toUpperCase();
    if (isIndia(market) && !/\.(NS|BO)$/.test(s)) s += '.NS';
    out.push(s);
  }
  for (const [k, v] of Object.entries(node)) if (v && typeof v === 'object') symbolsOf(v, isIndia(k) || /^(us|usa)$/i.test(k) ? k : market, out, depth + 1);
  return out;
}

/** @returns {{ name: string, symbols: string[] }[]} the 22 signal lists (empty ones included) */
export function buildSignalLists(bundle) {
  const sg = (bundle && bundle.signals) || {};
  return SIGNAL_LISTS.map(([key, name]) => ({ name, symbols: [...new Set(symbolsOf(sg[key]))] }));
}

/** Add or refresh lists by name: an existing list keeps its id and flags, its symbols are replaced. */
export function installLists(lists) {
  watchlists.set((w) => {
    const next = migrateSignalNames(w.lists.map((l) => ({ ...l })));
    for (const { name, symbols } of lists) {
      const ex = next.find((l) => l.name === name);
      if (ex) {
        const flags = new Map(ex.items.map((x) => [x.symbol, x.flag]));
        ex.items = symbols.map((symbol) => ({ symbol, flag: flags.get(symbol) || null }));
      } else next.push({ id: uid('w'), name, items: symbols.map((symbol) => ({ symbol, flag: null })) });
    }
    return { ...w, lists: next };
  });
}
