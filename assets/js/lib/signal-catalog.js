// One ordered catalog for the signal sections and their matching watchlists, so the number and
// the name are identical on the Technical page, the Fundamental page and in Watch Lists.
// The Technical page shows these 22 in this order; the automatic lists use the same names,
// plus US top 500 and India top 500 (24 lists in total).

export const TECH_SIGNALS = [
  { key: 'sma_touch', name: 'SMA Touch Score (US 3.0/1.5R, IN 75)' },
  { key: 'weinstein', name: 'Weinstein Stage-2 scanner (30-week MA bull market bottom)' },
  { key: 'revenue_dip', name: 'Revenue trend and price dip' },
  { key: 'vcp', name: 'VCP Positional scanner' },
  { key: 'bbladder', name: 'BB Ladder' },
  { key: 'ema_playbook', name: 'Multi-Timeframe EMA Trade Execution Checklist' },
  { key: 'ema_vcp', name: 'EMA-VCP Positional Strategy' },
  { key: 'msr', name: 'Master Support & Resistance Framework' },
  { key: 'pbmtf', name: 'Pullback-Retest MTF Swing Strategy' },
  { key: 'inversehs', name: 'Inverse head & shoulders' },
  { key: 'breakretest', name: 'Break & Retest Master Framework' },
  { key: 'context', name: 'Market context classifier' },
  { key: 'analog', name: 'Analog setup scanner' },
  { key: 'basebreakout', name: 'Base + breakout scanner' },
  { key: 'mtf', name: 'MTF Trend Strategy' },
  { key: 'dbe', name: 'Logic 3 DBE' },
  { key: 'dbpyramid', name: 'Double-bottom pyramid scanner' },
  { key: 'accumulation', name: 'Accumulation bot' },
  { key: 'reversal', name: 'Reversal bot' },
  { key: 'auction_flow', name: 'AUCTION FLOW PRO [Kelly carter]' },
  { key: 'rs_swing', name: 'RS Swing Trading: EOD Checklist & Screeners' },
  { key: 'bull_reversal', name: 'Bullish Reversal (Sweep, HL, BOS, Retest)' },
];

export const FUND_SIGNALS = [
  { key: 'master_framework', name: 'Fundamental Analysis Master Framework' },
  { key: 'alpha_framework', name: 'Ultimate Hedge Fund Manager Alpha Framework (Multi-Market)' },
  { key: 'fundamental', name: 'Fundamental Analysis screen' },
  { key: 'akshat', name: 'Akshat Shrivastava Fundamental + VCP Hybrid' },
  { key: 'tef', name: 'Master Stock Analysis & Trade Execution Framework' },
  { key: 'rachana_tps', name: 'CA Rachana Ranade Combined Framework' },
];

/** key -> "01. Name", numbered from 1 in catalog order. */
export function signalTitles(signals) {
  return new Map(signals.map((s, i) => [s.key, `${String(i + 1).padStart(2, '0')}. ${s.name}`]));
}

export const TECH_TITLES = signalTitles(TECH_SIGNALS);
export const FUND_TITLES = signalTitles(FUND_SIGNALS);
