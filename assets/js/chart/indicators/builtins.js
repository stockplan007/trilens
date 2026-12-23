// Built-in indicators: one per Technical watchlist (20), named identically to the watchlist.
// Each one is a native rule from assets/js/lib/signal-rules (the same single source of truth
// that documents the scanner logic), so it needs no Pine source and runs through the same
// worker, inputs dialog, styles, alerts and chart renderer as a user's Pine scripts.

import { RULES } from '../../lib/signal-rules/index.js';

export const BUILTINS = RULES.map((rule) => ({
  id: rule.id,
  name: rule.name,
  short: rule.short,
  version: rule.version || 1,
  native: true,
}));

export const BUILTIN = Object.fromEntries(BUILTINS.map((b) => [b.id, b]));

/** Starter text for a new script in the editor. */
export const NEW_SCRIPT = `//@version=6
indicator("My script", overlay=true)
fastLen = input.int(9, "Fast EMA", minval=1)
slowLen = input.int(21, "Slow EMA", minval=1)
showSignals = input.bool(true, "Show cross signals")
upColor = input.color(#26a69a, "Bull colour")
dnColor = input.color(#ef5350, "Bear colour")

fast = ta.ema(close, fastLen)
slow = ta.ema(close, slowLen)
plot(fast, "Fast", color=fast > slow ? upColor : dnColor, linewidth=2)
plot(slow, "Slow", color=#787b86)

bull = ta.crossover(fast, slow)
bear = ta.crossunder(fast, slow)
plotshape(showSignals and bull, "Bull cross", style=shape.triangleup, location=location.belowbar, color=upColor, text="Bull")
plotshape(showSignals and bear, "Bear cross", style=shape.triangledown, location=location.abovebar, color=dnColor, text="Bear")
bgcolor(fast > slow ? color.new(upColor, 92) : color.new(dnColor, 92))

// Alerts: choose "Alert" in the toolbar, then one of these conditions
alertcondition(bull, "Bull cross", "{{ticker}} {{interval}}: fast EMA crossed above slow, close {{close}}")
alertcondition(bear, "Bear cross", "{{ticker}} {{interval}}: fast EMA crossed below slow, close {{close}}")
`;
