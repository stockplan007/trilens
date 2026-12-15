import { tvSymbol } from '../../pages/tv.js';

const encoder = new TextEncoder();
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u16(n) { return [n & 0xff, (n >>> 8) & 0xff]; }
function u32(n) { return [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]; }
function bytes(...parts) {
  const flat = parts.flatMap((part) => part instanceof Uint8Array ? Array.from(part) : part);
  return Uint8Array.from(flat);
}
function safeName(name) {
  return String(name || 'Watchlist').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/[. ]+$/g, '').trim() || 'Watchlist';
}

/** Create a ZIP archive of TradingView-importable, one-symbol-per-line text lists. */
export function buildTradingViewZip(lists) {
  const local = [], central = [];
  let offset = 0;
  for (const list of lists || []) {
    const name = encoder.encode(`${safeName(list.name)}.txt`);
    const source = list.items || list.symbols || [];
    const symbols = source.map((item) => typeof item === 'string' ? item : item && item.symbol)
      .filter(Boolean).map(tvSymbol);
    const data = encoder.encode(symbols.join('\r\n') + (symbols.length ? '\r\n' : ''));
    const crc = crc32(data), flags = 0x0800, method = 0, time = 0, date = 0x0021;
    const header = bytes(
      u32(0x04034b50), u16(20), u16(flags), u16(method), u16(time), u16(date), u32(crc),
      u32(data.length), u32(data.length), u16(name.length), u16(0), name, data,
    );
    local.push(header);
    central.push(bytes(
      u32(0x02014b50), u16(20), u16(20), u16(flags), u16(method), u16(time), u16(date), u32(crc),
      u32(data.length), u32(data.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), name,
    ));
    offset += header.length;
  }
  const directory = bytes(...central);
  const end = bytes(u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length), u32(directory.length), u32(offset), u16(0));
  return bytes(...local, directory, end);
}

/** Download locally; list contents are not sent to Trilens or TradingView by this helper. */
export function downloadTradingViewZip(lists, now = new Date()) {
  const bytesOut = buildTradingViewZip(lists);
  const day = now.toISOString().slice(0, 10);
  const url = URL.createObjectURL(new Blob([bytesOut], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `Trilens Watch Lists ${day}.zip`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return (lists || []).length;
}
