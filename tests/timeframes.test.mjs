import test from 'node:test';
import assert from 'node:assert/strict';
import { TIMEFRAMES, MENU_TIMEFRAMES, TF, bucketStart, aggregate, emptyBars } from '../assets/js/chart/data/timeframes.js';

test('chart menu includes requested minute, hour, daily and long-range timeframes', () => {
  const ids = MENU_TIMEFRAMES.map((tf) => tf.id);
  for (const id of ['1m', '5m', '15m', '30m', '1h', '4h', '1D', '1W', '1M', '3M', '6M', '12M']) {
    assert.ok(ids.includes(id), `${id} should be selectable`);
  }
  assert.equal(TF['6M'].mult, 6);
  assert.equal(TF['12M'].label, '1Y');
  assert.equal(TIMEFRAMES.length, Object.keys(TF).length);
});

test('six-month and yearly bars aggregate to calendar half-years and years', () => {
  const src = emptyBars(4);
  const times = [Date.UTC(2025, 0, 3), Date.UTC(2025, 5, 30), Date.UTC(2025, 6, 1), Date.UTC(2025, 11, 30)].map((t) => t / 1000);
  [10, 12, 8, 15].forEach((close, i) => {
    src.time[i] = times[i]; src.open[i] = close - 1; src.high[i] = close + 2;
    src.low[i] = close - 3; src.close[i] = close; src.volume[i] = 100 + i;
  });
  const half = aggregate(src, TF['6M']);
  assert.equal(half.length, 2);
  assert.equal(half.time[0], bucketStart(times[0], TF['6M']));
  assert.equal(half.time[1], bucketStart(times[2], TF['6M']));
  assert.equal(half.open[0], 9);
  assert.equal(half.close[0], 12);
  assert.equal(half.high[0], 14);
  assert.equal(half.low[0], 7);
  const year = aggregate(src, TF['12M']);
  assert.equal(year.length, 1);
  assert.equal(year.open[0], 9);
  assert.equal(year.close[0], 15);
  assert.equal(year.high[0], 17);
  assert.equal(year.low[0], 5);
});
