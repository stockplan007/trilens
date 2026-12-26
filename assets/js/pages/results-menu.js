import { h } from '../lib/dom.js';
import { pageHead } from '../lib/ui.js';

const OPTIONS = [
  {
    title: 'Technical',
    description: 'Your price-action scanners, the strategies built from them, and the automation that runs them.',
    path: '#/scanner',
  },
  {
    title: 'Technical Results',
    description: 'Symbols confirmed by multiple technical scanners and price-action methods.',
    path: '#/scanner-results',
  },
  {
    title: 'Fundamental',
    description: 'The multi-factor scoring frameworks that blend fundamentals with technicals, and the automation that runs them.',
    path: '#/fundamentals',
  },
  {
    title: 'Fundamental Results',
    description: 'Symbols confirmed by multiple fundamentals-scoring frameworks.',
    path: '#/fundamental-results',
  },
];

export function render(ctx) {
  ctx.setTitle('Results');
  return h('div', null,
    pageHead('Results', 'Choose which Technical, Fundamental or combined results page to view.'),
    h('div', { class: 'results-choice-list', role: 'navigation', 'aria-label': 'Results pages' },
      OPTIONS.map((item) => h('a', { class: 'results-choice', href: item.path },
        h('span', { class: 'results-choice-title' }, item.title),
        h('span', { class: 'results-choice-description' }, item.description),
        h('span', { class: 'results-choice-arrow', 'aria-hidden': 'true' }, '›')))));
}
