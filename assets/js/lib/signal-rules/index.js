// Watchlist indicators: one built-in indicator per Technical watchlist, named identically to
// the watchlist (numbered from the shared signal catalog), all driven by the rule definitions
// in rules1..rules5. The chart, the indicator picker, saved alerts and the parity tests all read
// this registry, so the indicator and the watchlist can never drift apart in name or order.

import { TECH_SIGNALS, TECH_TITLES } from '../signal-catalog.js';
import { runRule } from './engine.js';
import * as r1 from './rules1.js';
import * as r2 from './rules2.js';
import * as r3 from './rules3.js';
import * as r4 from './rules4.js';
import * as r5 from './rules5.js';

const byId = {};
for (const group of [r1, r2, r3, r4, r5]) {
  for (const [key, rule] of Object.entries(group)) {
    if (rule && typeof rule === 'object' && rule.id === key && typeof rule.compute === 'function') byId[key] = rule;
  }
}

/** The 20 watchlist rules, in the shared catalog's order, named exactly like TECH_TITLES. */
// Native (chart) indicators exist for the 20 signals that have a JS rule. The 21st catalog
// entry (rzi, "Reversal Zone Intelligence") is delivered as a Pine script (rzi_indicator.pine)
// and has no native rule, so it is skipped here rather than crashing the registry.
export const RULES = TECH_SIGNALS
  .filter(({ key }) => byId[key])
  .map(({ key }) => ({ ...byId[key], id: key, name: TECH_TITLES.get(key), category: 'technical' }));

export const RULE_BY_ID = Object.fromEntries(RULES.map((r) => [r.id, r]));

/** Run a rule over columnar bars; returns a Pine-runtime-shaped result for the chart renderer. */
export function runNative(ruleId, bars, inputs = {}, context = {}) {
  const rule = RULE_BY_ID[ruleId];
  if (!rule) {
    return {
      ok: false, meta: null, plots: [], subPlots: [], shapes: [], hlines: [], alertconds: [], inputs: [],
      bgcolors: null, barcolors: null, bars: bars ? bars.length : 0, ran: 0, ms: 0,
      firstTime: bars && bars.length ? bars.time[0] : 0,
      diagnostics: [{ severity: 'error', line: 1, col: 1, message: `Unknown built-in indicator: ${ruleId}` }],
    };
  }
  return runRule(rule, bars, inputs, context);
}

/** "01. Name" for each rule; identical to the Technical watchlists. */
export const RULE_TITLES = TECH_TITLES;
export { TECH_SIGNALS };
