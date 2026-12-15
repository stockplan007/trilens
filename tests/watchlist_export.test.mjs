import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTradingViewZip } from '../assets/js/chart/store/tradingview-export.js';

test('TradingView archive preserves list names and converts common Trilens symbols', () => {
  const zip = buildTradingViewZip([
    { name: '01 Example Signals', items: [{ symbol: 'CIPLA.NS' }, { symbol: 'MSFT' }] },
    { name: 'Crypto', items: [{ symbol: 'BTCUSDT.P' }, { symbol: 'ETHUSDT.P' }] },
  ]);
  assert.ok(zip instanceof Uint8Array);
  assert.deepEqual([...zip.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04], 'starts with a ZIP local-file header');
  const archive = new TextDecoder().decode(zip);
  assert.match(archive, /01 Example Signals\.txt/);
  assert.match(archive, /NSE:CIPLA\r\nMSFT/);
  assert.match(archive, /Crypto\.txt/);
  assert.match(archive, /BINANCE:BTCUSDT\.P\r\nBINANCE:ETHUSDT\.P/);
  assert.equal((archive.match(/PK\u0003\u0004/g) || []).length, 2, 'one import file per watchlist');
  assert.deepEqual([...zip.slice(-22, -18)], [0x50, 0x4b, 0x05, 0x06], 'ends with a ZIP directory record');
});
