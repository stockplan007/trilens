import { h, icon, sheet, fmt } from '../lib/dom.js';
import { pageHead, chipGroup, dataTable } from '../lib/ui.js';
import { store } from '../lib/store.js';
import * as sync from '../lib/sync.js';
import { lockScreen, notPublished } from '../lib/bundle.js';
import { watchlists as chartLists } from '../chart/store/library.js';
import { refreshAutoLists, AUTO_LIST_NAMES } from '../chart/store/auto-lists.js';
import { setCell, workspace } from '../chart/store/workspace.js';
import { downloadTradingViewZip } from '../chart/store/tradingview-export.js';

const COUNT = 15;
const KEY = 'watchlists';
const PUSH_DELAY = 1500;
let pageKey = null;
let pageItems = [];
export function cleanup() { if (pageKey) { removeEventListener('keydown', pageKey); pageKey = null; } pageItems = []; }

function defaults() {
  return Array.from({ length: COUNT }, (_, i) => ({ id: 'wl' + (i + 1), name: `Watch list ${i + 1}`, symbols: [] }));
}

function normalizeLists(raw) {
  const lists = Array.isArray(raw) && raw.length === COUNT ? raw : defaults();
  return lists.map((w, i) => ({ id: w?.id || 'wl' + (i + 1), name: w?.name || `Watch list ${i + 1}`, symbols: Array.isArray(w?.symbols) ? w.symbols : [] }));
}

// Local storage holds {updated_at, lists}; an older save from before sync existed was a bare
// array - treat that as updated_at 0 so a connected device's synced copy always wins over it.
function loadLocal() {
  const saved = store.get(KEY, null);
  if (Array.isArray(saved)) return { updated_at: 0, lists: normalizeLists(saved) };
  if (saved && Array.isArray(saved.lists)) return { updated_at: saved.updated_at || 0, lists: normalizeLists(saved.lists) };
  return { updated_at: 0, lists: defaults() };
}

function saveLocal(state) { store.set(KEY, state); }

function normalizeSymbol(s) { return String(s || '').trim().toUpperCase().replace(/\s+/g, ''); }

export async function render(ctx) {
  ctx.setTitle('Watch Lists');
  const state = loadLocal();
  let pushTimer = null;
  let syncMsg = '';

  if (sync.isConnected()) {
    try {
      const remote = await sync.pull();
      if (remote && typeof remote.updated_at === 'number' && Array.isArray(remote.lists)) {
        if (remote.updated_at > state.updated_at) {
          state.lists = normalizeLists(remote.lists);
          state.updated_at = remote.updated_at;
          saveLocal(state);
          syncMsg = 'Pulled your latest watch lists from your other device.';
        } else if (remote.updated_at < state.updated_at) {
          await sync.push(state);
          syncMsg = 'Synced.';
        } else {
          syncMsg = 'Synced.';
        }
      } else {
        await sync.push(state);
        syncMsg = 'Connected - this is now the shared copy.';
      }
    } catch (e) {
      syncMsg = 'Sync failed: ' + e.message;
    }
  }

  let cur = state.lists[0].id;

  const root = h('div');
  const syncLine = h('p', { class: 'tiny muted', style: { margin: '4px 0 0' } });
  root.append(pageHead('Watch Lists', 'The 21 automatic lists built from your Technical signals and stock prices, then your own lists below.',
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Sync across devices', title: 'Sync across devices', onClick: openSyncSheet }, icon('cloud'))));
  root.append(syncLine);

  // ---------------------------------------------------------------- the 21 automatic lists
  const autoBox = h('section', { style: { marginTop: '14px' } });
  const exportMsg = h('p', { class: 'tiny muted', role: 'status', style: { margin: '8px 0' } });
  let autoCur = store.get('wlAutoCur', AUTO_LIST_NAMES[0]);
  const openInChart = (symbol) => { store.set('wlLastOpen', symbol); setCell(workspace.get().active, { symbol }); location.hash = '#/'; };
  const focusSymbol = () => store.get('wlLastOpen', null) || workspace.get().cells[workspace.get().active]?.symbol || null;
  const stepList = (items, dir) => {
    if (items.length < 2) return null;
    const syms = items.map((x) => x.symbol);
    const at = syms.indexOf(focusSymbol());
    return items[(at < 0 ? (dir > 0 ? 0 : syms.length - 1) : (at + dir + syms.length) % syms.length)];
  };

  async function paintAuto(manual = false) {
    const head = (...actions) => h('div', { class: 'row between wrap', style: { gap: '10px' } },
      h('h2', { style: { margin: 0 } }, 'Signal & market lists (21)'),
      actions.some(Boolean) ? h('div', { class: 'row wrap', style: { gap: '8px' } }, actions.filter(Boolean)) : null);
    autoBox.replaceChildren(head(), h('p', { class: 'muted small' }, 'Opening your signal data…'));
    const r = await refreshAutoLists(!manual);
    if (r.state === 'not-published') { pageItems = []; autoBox.replaceChildren(head(), notPublished()); return; }
    if (r.state === 'locked') {
      pageItems = [];
      autoBox.replaceChildren(head(),
        h('p', { class: 'soft small' }, 'These 21 lists are built from your encrypted Technical data: one per signal (18), Crypto, US top 500 and India top 500. Enter your Technical password once; with "Remember on this device" ticked they then refresh by themselves.'),
        lockScreen(r.env, () => paintAuto(true), { title: 'Unlock your 21 watchlists', text: 'Same password as the Technical page. It is checked on your device only.' }));
      return;
    }
    const all = chartLists.get().lists;
    const lists = AUTO_LIST_NAMES.map((name) => all.find((l) => l.name === name) || { id: name, name, items: [] });
    if (!lists.some((l) => l.name === autoCur)) autoCur = lists[0].name;
    const cur = lists.find((l) => l.name === autoCur);
    pageItems = cur.items;
    const refresh = h('button', { class: 'btn', type: 'button', title: 'Rebuild the 21 lists from your latest published data', onClick: () => paintAuto(true) }, 'Refresh');
    const exportBtn = h('button', { class: 'btn', type: 'button', title: 'Download one TradingView import file per automatic list, using the same list names', onClick: () => {
      try {
        const count = downloadTradingViewZip(lists);
        exportMsg.textContent = `Downloaded ${count} files named after these lists. Rename existing TradingView lists to match if needed, then import or replace each one there; this is not an automatic sync.`;
      } catch (e) { exportMsg.textContent = 'Could not export the watch lists: ' + e.message; }
    } }, 'Export 21 for TradingView');
    const focus = focusSymbol();
    const next = stepList(cur.items, 1);
    const nextBtn = next
      ? h('button', { class: 'btn', type: 'button', title: 'Open the next symbol in this list in the chart (keyboard: ↓ or →)', onClick: () => openInChart(next.symbol) }, `Next: ${next.symbol} →`)
      : null;
    const note = cur.name.endsWith('top 500') && !cur.items.length
      ? 'No end-of-day stock prices are published yet. Run PUBLISH.bat on your PC (it needs pandas: python -m pip install pandas).'
      : 'No symbols in this signal right now.';
    const table = cur.items.length
      ? h('div', { class: 'ledger', style: { maxHeight: '60vh', overflow: 'auto' } }, cur.items.map((x) =>
          h('button', { type: 'button', class: 'lrow' + (x.symbol === focus ? ' on' : ''), title: 'Open ' + x.symbol + ' in the chart', 'aria-current': x.symbol === focus ? 'true' : null, style: { width: '100%', textAlign: 'left', minHeight: '46px' }, onClick: () => openInChart(x.symbol) },
            h('span', { class: 'sym' }, x.symbol), h('span', { class: 'muted small' }, 'Chart ›'))))
      : h('div', { class: 'empty' }, h('b', null, 'Empty list'), note);
    autoBox.replaceChildren(head(refresh, nextBtn, exportBtn),
      h('div', { style: { marginTop: '12px' } }, chipGroup(lists.map((l) => ({ id: l.name, label: l.name, count: l.items.length })), autoCur,
        (v) => { autoCur = v; store.set('wlAutoCur', v); paintAuto(); })),
      h('p', { class: 'tiny muted', style: { margin: '10px 0' } }, 'Built locally from your Technical data. Export downloads one file per list with these same names; importing to TradingView is manual, not an automatic sync. Tap a symbol to open it in the chart. Use ↓ / ↑ or Next to move through entries one by one.'),
      exportMsg,
      table);
    if (table.classList.contains('ledger')) {
      const on = table.querySelector('.lrow.on');
      if (on) table.scrollTop = Math.max(0, on.offsetTop - table.clientHeight / 2 + on.offsetHeight / 2);
    }
    const activeChip = autoBox.querySelector('.chip[aria-pressed="true"]');
    if (activeChip && activeChip.parentElement) activeChip.parentElement.scrollLeft = activeChip.offsetLeft - 16;
  }

  const chipsBox = h('div', { style: { marginTop: '14px' } });
  const body = h('div', { style: { marginTop: '18px' } });
  root.append(autoBox, h('h2', { style: { margin: '30px 0 0' } }, 'Your own lists'), chipsBox, body);
  paintAuto();

  function setSyncMsg(msg) { syncMsg = msg; syncLine.textContent = msg; }
  setSyncMsg(syncMsg);

  function persist() {
    state.updated_at = Date.now();
    saveLocal(state);
    if (sync.isConnected()) {
      setSyncMsg('Saving…');
      clearTimeout(pushTimer);
      pushTimer = setTimeout(() => {
        sync.push(state)
          .then(() => setSyncMsg('Synced ' + fmt.rel(new Date(state.updated_at).toISOString())))
          .catch((e) => setSyncMsg('Sync failed: ' + e.message));
      }, PUSH_DELAY);
    }
  }

  function openSyncSheet() {
    const connected = sync.isConnected();
    let bg;
    if (connected) {
      bg = sheet('Sync across devices',
        h('p', { class: 'soft small' }, 'Connected. This browser automatically pushes and pulls your watch lists from a private GitHub Gist whenever they change.'),
        h('div', { class: 'row', style: { marginTop: '14px' } },
          h('button', { class: 'btn', type: 'button', onClick: () => { sync.setToken(''); bg.remove(); setSyncMsg('Disconnected. Changes now stay on this device only.'); } }, 'Disconnect')));
    } else {
      const field = h('input', { class: 'ipt', type: 'password', placeholder: 'ghp_...', autocomplete: 'off', style: { width: '100%', marginTop: '10px' } });
      bg = sheet('Sync across devices',
        h('p', { class: 'soft small' }, 'Paste a GitHub personal access token scoped ONLY to "gist" - it cannot read or change your repos or anything else. Use the same token on every browser/device you want kept in sync.'),
        h('a', { href: 'https://github.com/settings/tokens/new?scopes=gist&description=Trilens%20watch%20list%20sync', target: '_blank', rel: 'noopener noreferrer' }, 'Create a gist-only token on GitHub →'),
        field,
        h('div', { class: 'row', style: { marginTop: '14px' } },
          h('button', { class: 'btn primary', type: 'button', onClick: async () => {
            const v = field.value.trim();
            if (!v) return;
            sync.setToken(v);
            bg.remove();
            setSyncMsg('Connecting…');
            try {
              const remote = await sync.pull();
              if (remote && Array.isArray(remote.lists) && remote.updated_at > state.updated_at) {
                state.lists = normalizeLists(remote.lists);
                state.updated_at = remote.updated_at;
                saveLocal(state);
                cur = state.lists[0].id;
                paintChips(); paintBody();
                setSyncMsg('Connected - pulled your watch lists from GitHub.');
              } else {
                await sync.push(state);
                setSyncMsg('Connected - this is now the shared copy.');
              }
            } catch (e) {
              setSyncMsg('Sync failed: ' + e.message);
            }
          } }, 'Connect')));
      setTimeout(() => field.focus(), 0);
    }
  }

  function paintChips() {
    chipsBox.replaceChildren(chipGroup(
      state.lists.map((w) => ({ id: w.id, label: w.name, count: w.symbols.length })),
      cur,
      (v) => { cur = v; paintBody(); },
    ));
  }

  function openRename(list) {
    const field = h('input', { class: 'ipt', type: 'text', value: list.name, maxlength: 40, style: { width: '100%' } });
    const bg = sheet('Rename watch list',
      field,
      h('div', { class: 'row', style: { marginTop: '14px', justifyContent: 'flex-end' } },
        h('button', { class: 'btn primary', type: 'button', onClick: () => {
          const v = field.value.trim();
          if (v) list.name = v;
          persist();
          bg.remove();
          paintChips(); paintBody();
        } }, 'Save')));
    setTimeout(() => { field.focus(); field.select(); }, 0);
  }

  function addSymbol(list, raw, input) {
    const sym = normalizeSymbol(raw);
    if (!sym) return;
    if (!list.symbols.includes(sym)) { list.symbols.push(sym); list.symbols.sort(); persist(); paintChips(); paintBody(); }
    if (input) input.value = '';
  }

  function removeSymbol(list, sym) {
    list.symbols = list.symbols.filter((s) => s !== sym);
    persist();
    paintChips(); paintBody();
  }

  function paintBody() {
    const list = state.lists.find((w) => w.id === cur) || state.lists[0];
    const input = h('input', { class: 'ipt', type: 'text', placeholder: 'Add symbol, e.g. AAPL', style: { flex: '1', minWidth: '0' } });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addSymbol(list, input.value, input); } });

    const table = list.symbols.length
      ? dataTable([
          { label: 'symbol', render: (s) => h('button', { type: 'button', class: 'cell-btn', title: 'Open ' + s + ' in the chart', onClick: () => openInChart(s) }, s) },
          { label: '', align: 'r', render: (s) => h('button', { class: 'btn', type: 'button', style: { minHeight: '32px', padding: '0 12px' }, onClick: () => removeSymbol(list, s) }, 'Remove') },
        ], list.symbols, { compact: true })
      : h('div', { class: 'empty' }, h('b', null, 'No symbols yet'), 'Add a ticker above to start tracking it here.');

    body.replaceChildren(
      h('div', { class: 'row between wrap', style: { gap: '10px' } },
        h('h2', { style: { margin: 0 } }, list.name),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Rename this watch list', title: 'Rename this watch list', onClick: () => openRename(list) }, icon('edit'))),
      h('div', { class: 'row', style: { marginTop: '14px', gap: '8px' } },
        input,
        h('button', { class: 'btn primary', type: 'button', onClick: () => addSymbol(list, input.value, input) }, 'Add')),
      h('div', { style: { marginTop: '16px' } }, table),
    );
  }

  paintChips();
  paintBody();

  // step through the open list one entry at a time: each arrow opens that symbol's chart
  pageKey = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const dir = (e.key === 'ArrowDown' || e.key === 'ArrowRight') ? 1 : (e.key === 'ArrowUp' || e.key === 'ArrowLeft') ? -1 : 0;
    if (!dir) return;
    const nxt = pageItems.length > 1
      ? stepList(pageItems, dir)
      : (() => { const l = state.lists.find((w) => w.id === cur) || state.lists[0]; return l && l.symbols.length > 1 ? stepList(l.symbols.map((symbol) => ({ symbol })), dir) : null; })();
    if (nxt) { e.preventDefault(); openInChart(nxt.symbol); }
  };
  addEventListener('keydown', pageKey);
  return root;
}
