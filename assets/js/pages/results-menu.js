import { h } from '../lib/dom.js';
import { pageHead } from '../lib/ui.js';

const OPTIONS = [
  {
    title: 'Technical Results',
    description: 'Symbols confirmed by multiple technical scanners and price-action methods.',
    path: '#/scanner-results',
  },
  {
    title: 'Fundamental Results',
    description: 'Symbols confirmed by multiple fundamentals-scoring frameworks.',
    path: '#/fundamental-results',
  },
  {
    title: 'Live Scanner',
    description: 'Stocks whose Entry, Exit or Target signal triggered on the latest completed end-of-day candle in any automatic watchlist.',
    path: '#/live-scanner',
  },
];

export function render(ctx) {
  ctx.setTitle('Results');
  return h('div', null,
    pageHead('Results', 'Choose which combined results page to view.'),
    h('div', { class: 'results-choice-list', role: 'navigation', 'aria-label': 'Results pages' },
      OPTIONS.map((item) => h('a', { class: 'results-choice', href: item.path },
        h('span', { class: 'results-choice-title' }, item.title),
        h('span', { class: 'results-choice-description' }, item.description),
        h('span', { class: 'results-choice-arrow', 'aria-hidden': 'true' }, '›')))));
}
