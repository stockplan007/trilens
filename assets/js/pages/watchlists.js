import { h, icon } from '../lib/dom.js';
import { pageHead, chipGroup } from '../lib/ui.js';
import { store } from '../lib/store.js';
import { lockScreen, notPublished } from '../lib/bundle.js';
import { watchlists as chartLists } from '../chart/store/library.js';
import { refreshAutoLists, AUTO_LIST_NAMES } from '../chart/store/auto-lists.js';
import { setCell, workspace } from '../chart/store/workspace.js';
import { downloadTradingViewZip } from '../chart/store/tradingview-export.js';

let pageKey = null;
let pageItems = [];
export function cleanup() { if (pageKey) { removeEventListener('keydown', pageKey); pageKey = null; } pageItems = []; }

export async function render(ctx) {
  ctx.setTitle('Watch Lists');

  const root = h('div');
  root.append(pageHead('Watch Lists', 'The 22 automatic lists built from your Technical signals and stock prices.'));

  // ---------------------------------------------------------------- the 23 automatic lists
  const autoBox = h('section', { style: { marginTop: '14px' } });
  const exportMsg = h('p', { class: 'tiny muted', role: 'status', style: { margin: '8px 0' } });
  let autoCur = store.get('wlAutoCur', AUTO_LIST_NAMES[0]);
  const openInChart = (symbol) => { store.set('wlCurrentList', autoCur); store.set('wlLastOpen', symbol); setCell(workspace.get().active, { symbol }); location.hash = '#/'; };
  const focusSymbol = () => store.get('wlLastOpen', null) || workspace.get().cells[workspace.get().active]?.symbol || null;
  const stepList = (items, dir) => {
    if (items.length < 2) return null;
    const syms = items.map((x) => x.symbol);
    const at = syms.indexOf(focusSymbol());
    return items[(at < 0 ? (dir > 0 ? 0 : syms.length - 1) : (at + dir + syms.length) % syms.length)];
  };

  async function paintAuto(manual = false) {
    const head = (...actions) => h('div', { class: 'row between wrap', style: { gap: '10px' } },
      h('h2', { style: { margin: 0 } }, 'Signal & market lists (22)'),
      actions.some(Boolean) ? h('div', { class: 'row wrap', style: { gap: '8px' } }, actions.filter(Boolean)) : null);
    autoBox.replaceChildren(head(), h('p', { class: 'muted small' }, 'Opening your signal data...'));
    const r = await refreshAutoLists(!manual);
    if (r.state === 'not-published') { pageItems = []; autoBox.replaceChildren(head(), notPublished()); return; }
    if (r.state === 'locked') {
      pageItems = [];
      autoBox.replaceChildren(head(),
        h('p', { class: 'soft small' }, 'These 23 lists are built from your encrypted Technical data: one per signal (20), US top 500 and India top 500. Enter your Technical password once; with "Remember on this device" ticked they then refresh by themselves.'),
        lockScreen(r.env, () => paintAuto(true), { title: 'Unlock your 22 watchlists', text: 'Same password as the Technical page. It is checked on your device only.' }));
      return;
    }
    const all = chartLists.get().lists;
    const lists = AUTO_LIST_NAMES.map((name) => all.find((l) => l.name === name) || { id: name, name, items: [] });
    if (!lists.some((l) => l.name === autoCur)) autoCur = lists[0].name;
    const current = lists.find((l) => l.name === autoCur);
    pageItems = current.items;
    const refresh = h('button', { class: 'btn', type: 'button', title: 'Rebuild the 22 lists from your latest published data', onClick: () => paintAuto(true) }, 'Refresh');
    const exportBtn = h('button', { class: 'btn', type: 'button', title: 'Download one TradingView import file per automatic list, using the same list names', onClick: () => {
      try {
        const count = downloadTradingViewZip(lists);
        exportMsg.textContent = `Downloaded ${count} files named after these lists. Rename existing TradingView lists to match if needed, then import or replace each one there; this is not an automatic sync.`;
      } catch (e) { exportMsg.textContent = 'Could not export the watch lists: ' + e.message; }
    } }, 'Export 22 for TradingView');
    const focus = focusSymbol();
    const next = stepList(current.items, 1);
    const nextBtn = next
      ? h('button', { class: 'btn', type: 'button', title: 'Open the next symbol in this list in the chart (keyboard: down or right arrow)', onClick: () => openInChart(next.symbol) }, `Next: ${next.symbol} ->`)
      : null;
    const note = current.name.endsWith('top 500') && !current.items.length
      ? 'No end-of-day stock prices are published yet. Run PUBLISH.bat on your PC (it needs pandas: python -m pip install pandas).'
      : 'No symbols in this signal right now.';
    const table = current.items.length
      ? h('div', { class: 'ledger', style: { maxHeight: '70vh', overflow: 'auto' } }, current.items.map((x) =>
          h('button', { type: 'button', class: 'lrow' + (x.symbol === focus ? ' on' : ''), title: 'Open ' + x.symbol + ' in the chart', 'aria-current': x.symbol === focus ? 'true' : null, style: { width: '100%', textAlign: 'left', minHeight: '46px' }, onClick: () => openInChart(x.symbol) },
            h('span', { class: 'sym' }, x.symbol), h('span', { class: 'muted small' }, 'Chart ->'))))
      : h('div', { class: 'empty' }, h('b', null, 'Empty list'), note);
    const chips = chipGroup(lists.map((l) => ({ id: l.name, label: l.name, count: l.items.length })), autoCur,
      (v) => { autoCur = v; store.set('wlAutoCur', v); paintAuto(); });
    const scrollChips = (dir) => chips.scrollBy({ left: dir * Math.max(180, Math.round(chips.clientWidth * 0.7)), behavior: 'smooth' });
    const prevArrow = h('button', { class: 'chip-arrow', type: 'button', 'aria-label': 'Show earlier watchlists', title: 'Show earlier watchlists', onClick: () => scrollChips(-1) }, icon('back'));
    const nextArrow = h('button', { class: 'chip-arrow next', type: 'button', 'aria-label': 'Show later watchlists', title: 'Show later watchlists', onClick: () => scrollChips(1) }, icon('back'));
    const syncArrows = () => {
      prevArrow.disabled = chips.scrollLeft <= 2;
      nextArrow.disabled = chips.scrollLeft + chips.clientWidth >= chips.scrollWidth - 2;
    };
    chips.addEventListener('scroll', syncArrows, { passive: true });
    const jump = h('select', { class: 'ipt', 'aria-label': 'Jump to a watchlist', style: { flex: '1 1 220px', minWidth: 0, maxWidth: '100%' } },
      lists.map((l) => h('option', { value: l.name }, l.name)));
    jump.value = autoCur;
    jump.addEventListener('change', () => { autoCur = jump.value; store.set('wlAutoCur', autoCur); paintAuto(); });
    const curIdx = lists.findIndex((l) => l.name === autoCur);
    autoBox.replaceChildren(head(refresh, nextBtn, exportBtn),
      h('div', { class: 'chips-nav', style: { marginTop: '12px' } }, prevArrow, chips, nextArrow),
      h('div', { class: 'row wrap', style: { gap: '8px', alignItems: 'center', marginTop: '8px' } },
        h('span', { class: 'tiny muted' }, `List ${curIdx + 1} of ${lists.length}`), jump),
      h('p', { class: 'tiny muted', style: { margin: '10px 0' } }, 'Built locally from your Technical data. Export downloads one file per list with these same names; importing to TradingView is manual, not an automatic sync. Tap a symbol to open it in the chart. Use the arrow keys or Next to move through entries one by one.'),
      exportMsg,
      table);
    if (table.classList.contains('ledger')) {
      const on = table.querySelector('.lrow.on');
      if (on) table.scrollTop = Math.max(0, on.offsetTop - table.clientHeight / 2 + on.offsetHeight / 2);
    }
    const activeChip = autoBox.querySelector('.chip[aria-pressed="true"]');
    if (activeChip && activeChip.parentElement) activeChip.parentElement.scrollLeft = activeChip.offsetLeft - 16;
    syncArrows();
  }

  root.append(autoBox);
  paintAuto();

  // step through the open list one entry at a time: each arrow opens that symbol's chart
  pageKey = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const dir = (e.key === 'ArrowDown' || e.key === 'ArrowRight') ? 1 : (e.key === 'ArrowUp' || e.key === 'ArrowLeft') ? -1 : 0;
    if (!dir) return;
    const nxt = stepList(pageItems, dir);
    if (nxt) { e.preventDefault(); openInChart(nxt.symbol); }
  };
  addEventListener('keydown', pageKey);
  return root;
}
