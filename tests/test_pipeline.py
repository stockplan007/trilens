"""Run:  python -m unittest discover -s tests -v      (from the project folder)"""
import base64
import gzip
import hashlib
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from pipeline import build_technical as bt  # noqa: E402


class Technical(unittest.TestCase):
    def test_num(self):
        self.assertEqual(bt.num("12"), 12)
        self.assertEqual(bt.num("0.12345678"), 0.1235)
        self.assertIsNone(bt.num(""))
        self.assertEqual(bt.num(float("nan")), None)
        self.assertEqual(bt.num(3.0), 3)

    def test_encrypt_roundtrip_matches_browser_scheme(self):
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM

        obj = {"built_at": "2026-10-28T00:00:00Z", "x": [1, 2, 3], "t": "héllo ₹"}
        env = bt.encrypt(obj, "correct horse")
        self.assertTrue(env["enc"] and env["iter"] == 250000 and env["comp"] == "gzip")
        b = base64.b64decode
        key = hashlib.pbkdf2_hmac("sha256", b"correct horse", b(env["salt"]), env["iter"], dklen=32)
        plain = gzip.decompress(AESGCM(key).decrypt(b(env["iv"]), b(env["data"]), None))
        self.assertEqual(json.loads(plain), obj)
        bad = hashlib.pbkdf2_hmac("sha256", b"wrong", b(env["salt"]), env["iter"], dklen=32)
        with self.assertRaises(Exception):
            AESGCM(bad).decrypt(b(env["iv"]), b(env["data"]), None)

    def test_curated_file_is_complete(self):
        cur = json.loads((ROOT / "pipeline" / "technical_curated.json").read_text(encoding="utf-8"))
        ids = [s["id"] for s in cur["strategies"]]
        self.assertEqual(len(ids), len(set(ids)))
        docs = {d["id"] for d in cur["docs"]}
        for s in cur["strategies"]:
            for k in ("name", "status", "headline", "entry", "exit"):
                self.assertTrue(s.get(k), f"{s['id']} missing {k}")
            for d in s.get("docs", []):
                self.assertIn(d, docs)

    def test_acc_row_checks(self):
        r = bt.acc_row({"ticker": "SN", "grade": "A", "risk_pct": "0.0893", "A1": "True", "A3": "False", "A5": ""})
        self.assertEqual(r["risk_pct"], 0.0893)
        self.assertEqual((r["checks"]["A1"], r["checks"]["A3"], r["checks"]["A5"]), (True, False, None))


if __name__ == "__main__":
    unittest.main()


try:
    import pandas as _pd
except ImportError:  # the pipeline only needs pandas for the stock prices
    _pd = None


@unittest.skipIf(_pd is None, "pandas not installed")
class StockPrices(unittest.TestCase):
    """Made-up symbols only (rule 1)."""

    def frame(self, n=5, base=10.0):
        idx = _pd.date_range("2025-01-06", periods=n, freq="B")
        c = [base + i * 0.5 for i in range(n)]
        return _pd.DataFrame({"Open": [x - 0.1 for x in c], "High": [x + 0.3 for x in c], "Low": [x - 0.4 for x in c],
                              "Close": c, "Adj Close": [x * 0.9 for x in c], "Volume": [1000 + i for i in range(n)]}, index=idx)

    def test_layouts(self):
        pd = _pd
        a, b = self.frame(), self.frame(base=50)
        dict_of = bt.price_frames({"AAA": a, "BBB": b}, pd)
        self.assertEqual(sorted(dict_of), ["AAA", "BBB"])
        self.assertAlmostEqual(dict_of["AAA"]["c"].iloc[-1], 12.0)  # Close, not Adj Close
        wide = pd.concat({"AAA": a, "BBB": b}, axis=1)              # (ticker, field)
        self.assertEqual(sorted(bt.price_frames(wide, pd)), ["AAA", "BBB"])
        self.assertEqual(sorted(bt.price_frames(wide.swaplevel(axis=1), pd)), ["AAA", "BBB"])  # (field, ticker)
        long = pd.concat([a.assign(Symbol="AAA"), b.assign(Symbol="BBB")]).rename_axis("Date").reset_index()
        self.assertEqual(sorted(bt.price_frames(long, pd)), ["AAA", "BBB"])
        closes = pd.DataFrame({"AAA": a["Close"], "BBB": b["Close"]})
        got = bt.price_frames(closes, pd)
        self.assertEqual(sorted(got), ["AAA", "BBB"])
        self.assertTrue((got["BBB"]["o"] == got["BBB"]["c"]).all())
        self.assertEqual(sorted(bt.price_frames({"data": {"AAA": a}}, pd)), ["AAA"])
        self.assertEqual(bt.price_frames(pd.DataFrame({"x": [1, 2]}), pd), {})

    def test_market_and_symbols(self):
        self.assertEqual(bt.price_market("prices_scan_IN", []), "IN")
        self.assertEqual(bt.price_market("prices_scan_US", []), "US")
        self.assertEqual(bt.price_market("prices", ["AAA.NS", "BBB.NS", "CCC"]), "IN")
        self.assertEqual(bt.price_symbol("aaa.ns", "IN"), "AAA.NS")
        self.assertEqual(bt.price_symbol("NSE:AAA", "IN"), "AAA.NS")
        self.assertEqual(bt.price_symbol("bbb", "US"), "BBB")
        sig = {"x": {"US": {"rows": [{"symbol": "aaa"}]}, "IN": {"buys": [{"ticker": "CCC"}]}}}
        self.assertEqual(bt.signal_symbols(sig), {"US": {"AAA"}, "IN": {"CCC.NS"}})

    def test_sma_touch_score_lists(self):
        pd = _pd
        idx = pd.bdate_range("2025-01-06", periods=200)
        flat = pd.DataFrame({"Open": [100.0] * 200, "High": [100.0] * 200, "Low": [100.0] * 200,
                             "Close": [100.0] * 200, "Volume": [1000] * 200}, index=idx)
        hit = flat.copy()
        hit.iloc[-1] = [99.5, 101.0, 99.5, 100.8, 2000]          # green close: SMAs 100.0/100.0/100.0
        old = flat.copy()                                        # flat close: no candle direction
        old.iloc[-1] = [100.0, 100.8, 99.4, 100.0, 2000]
        miss = flat.copy()                                       # range does not touch SMA50 / SMA200
        miss.iloc[-1] = [101.0, 102.0, 100.8, 101.5, 2000]
        bars = bt._ohlcv(hit, pd)
        stale = bars.iloc[:-1]
        prices = {"markets": {
            "US": {"top": ["HIT", "OLD", "MISS", "STALE"], "frames": {"HIT": bars, "OLD": bt._ohlcv(old, pd),
                                                                    "MISS": bt._ohlcv(miss, pd), "STALE": stale},
                   "asof": idx[-1].strftime("%Y-%m-%d")},
            "IN": {"top": ["AAA.NS"], "frames": {"AAA.NS": bars},
                   "asof": idx[-1].strftime("%Y-%m-%d")},
        }}
        got = bt.build_sma_touch(prices)
        self.assertEqual(sorted(got), ["India", "US"])
        us = got["US"]
        self.assertEqual([r["symbol"] for r in us["records"]], ["HIT"])
        self.assertEqual(us["records"][0]["score"], 100)
        self.assertEqual(us["skipped"], 1)   # only STALE lacked the latest session
        self.assertEqual(us["min_score"], 100)
        self.assertEqual([r["symbol"] for r in got["India"]["records"]], ["AAA"])   # frontend adds .NS
        self.assertEqual(got["India"]["min_score"], 75)

    def test_auction_flow_v3_breakout_retest_and_stale(self):
        pd = _pd
        idx = pd.bdate_range("2025-01-06", periods=261)
        rows = []
        for i in range(261):
            if i < 220:
                cl = 50 + i * 0.2
                rows.append([cl - 0.3, cl + 2.0, cl - 2.0, cl, 1000])
            elif i < 240:
                cl = 94 + (i - 220) * 0.05
                rows.append([cl - 1.5, cl + 2.0, cl - 2.0, cl, 1000])
            elif i < 260:
                cl = 101.0 + 0.05 * __import__("math").sin(i)
                rows.append([100.5, 102.0, 100.0, cl, 1000])
            else:
                rows.append([101.0, 106.0, 100.8, 105.5, 5000])
        hit = pd.DataFrame(rows, columns=["Open", "High", "Low", "Close", "Volume"], index=idx)
        retest = hit.copy()
        retest.iloc[259] = [101.0, 103.0, 100.8, 102.8, 5000]     # breakout bar
        retest.iloc[260] = [102.5, 104.5, 101.5, 104.0, 1500]     # touches 102, closes back above
        asof = idx[-1].strftime("%Y-%m-%d")
        frames = {"HIT": bt._ohlcv(hit, pd), "RETEST": bt._ohlcv(retest, pd)}
        stale = bt._ohlcv(hit, pd).iloc[:-1]
        prices = {"markets": {
            "US": {"top": ["HIT", "RETEST", "STALE"], "frames": {**frames, "STALE": stale}, "asof": asof},
            "IN": {"top": ["AAA.NS"], "frames": {"AAA.NS": bt._ohlcv(hit, pd)}, "asof": asof},
        }}
        got = bt.build_auction_flow(prices)
        self.assertEqual(sorted(got), ["India", "US"])
        us = got["US"]
        self.assertEqual(us["skipped"], 1)
        by = {r["symbol"]: r for r in us["records"]}
        self.assertEqual(sorted(by), ["HIT", "RETEST"])
        self.assertEqual(by["HIT"]["modes"], "BREAKOUT")
        self.assertEqual((by["HIT"]["direction"], by["HIT"]["entry_price"], by["HIT"]["tp2"]), ("BUY", 105.5, 107.5))
        self.assertEqual(by["HIT"]["date"], asof)
        self.assertEqual((by["RETEST"]["modes"], by["RETEST"]["entry_date"]), ("BREAKOUT + RETEST", idx[-2].strftime("%Y-%m-%d")))
        self.assertEqual(by["RETEST"]["retest_entry_price"], 104.0)
        self.assertEqual(by["RETEST"]["bars_held"], 1)
        self.assertEqual([r["symbol"] for r in got["India"]["records"]], ["AAA"])   # frontend adds .NS

    def test_rs_swing_v2_screen_fresh_breakout_and_stale(self):
        pd = _pd
        idx = pd.bdate_range("2025-01-06", periods=300)
        rows = []
        for i in range(300):
            cl = 50 + i * 0.2
            rows.append([cl - 0.1, cl + 0.5, cl - 0.5, cl, 1_000_000])
        rows[-1] = [110.0, 112.5, 109.0, 112.0, 3_000_000]
        hit = pd.DataFrame(rows, columns=["Open", "High", "Low", "Close", "Volume"], index=idx)
        calm = hit.copy()
        calm.iloc[-1] = [109.5, 110.1, 109.0, 109.6, 1_000_000]
        illiquid = hit.copy()
        illiquid["Volume"] = 100.0
        asof = idx[-1].strftime("%Y-%m-%d")
        frames = {
            "HIT": bt._ohlcv(hit, pd),
            "CALM": bt._ohlcv(calm, pd),
            "ILLIQUID": bt._ohlcv(illiquid, pd),
            "STALE": bt._ohlcv(hit, pd).iloc[:-1],
        }
        prices = {"markets": {
            "US": {"top": ["HIT", "CALM", "ILLIQUID", "STALE"], "frames": frames, "asof": asof},
            "IN": {"top": ["AAA.NS"], "frames": {"AAA.NS": bt._ohlcv(hit, pd)}, "asof": asof},
        }}
        got = bt.build_rs_swing(prices)
        self.assertEqual(sorted(got), ["India", "US"])
        us = got["US"]
        self.assertEqual((us["asof"], us["universe"], us["skipped"], us["fresh"], us["breakouts"]), (asof, 4, 1, 1, 1))
        self.assertEqual([r["symbol"] for r in us["records"]], ["HIT", "CALM"])
        by = {r["symbol"]: r for r in us["records"]}
        self.assertEqual((by["HIT"]["signal"], by["HIT"]["fresh"], by["HIT"]["breakout"]), ("FRESH BREAKOUT", True, True))
        self.assertAlmostEqual(by["HIT"]["pivot"], 110.1, places=6)
        self.assertAlmostEqual(by["HIT"]["stop"], 112.0 * 0.92, places=6)
        self.assertEqual((by["CALM"]["signal"], by["CALM"]["fresh"], by["CALM"]["breakout"]), ("SCREEN", False, False))
        self.assertEqual([(r["symbol"], r["fresh"]) for r in got["India"]["records"]], [("AAA", True)])

    def test_bull_reversal_v3_sweep_hl_bos_and_stale(self):
        pd = _pd
        import numpy as np
        idx = pd.bdate_range("2022-01-03", periods=296)
        anchors = [(0, 100), (150, 108), (180, 109), (200, 110), (215, 130), (230, 120),
                   (245, 127), (260, 112), (269, 113.8), (270, 114), (282, 111.5),
                   (294, 126.7), (295, 128)]
        cl = np.full(296, np.nan)
        for (i0, p0), (i1, p1) in zip(anchors, anchors[1:]):
            for i in range(i0, i1 + 1):
                cl[i] = p0 + (p1 - p0) * (i - i0) / (i1 - i0)
        o = np.concatenate([[cl[0] - 0.1], cl[:-1]])
        h = cl + 0.4
        l = cl - 0.4
        v = np.full(296, 1_000_000.0)
        h[180] = 250.0     # old major high inside the TP1 window
        l[270] = 109.5     # sweep below the 112 demand zone
        o[295], h[295], l[295], cl[295] = 125.0, 128.5, 124.8, 128.0
        frame = pd.DataFrame({"Open": o, "High": h, "Low": l, "Close": cl, "Volume": v}, index=idx)
        asof = idx[-1].strftime("%Y-%m-%d")
        frames = {"BULL": bt._ohlcv(frame, pd), "STALE": bt._ohlcv(frame, pd).iloc[:-1]}
        prices = {"markets": {
            "US": {"top": ["BULL", "STALE"], "frames": frames, "asof": asof},
            "IN": {"top": ["AAA.NS"], "frames": {"AAA.NS": bt._ohlcv(frame, pd)}, "asof": asof},
        }}
        got = bt.build_bull_reversal(prices)
        self.assertEqual(sorted(got), ["India", "US"])
        us = got["US"]
        self.assertEqual((us["asof"], us["universe"], us["skipped"], us["fresh"], us["awaiting"]), (asof, 2, 1, 1, 0))
        self.assertEqual([r["symbol"] for r in us["records"]], ["BULL"])
        row = us["records"][0]
        self.assertEqual((row["signal"], row["fresh"], row["breakout"]), ("FRESH BREAKOUT", True, True))
        self.assertAlmostEqual(row["bos_level"], 127.4, places=6)
        self.assertAlmostEqual(row["tp1"], 250.0, places=6)
        self.assertLess(row["stop"], row["hl_low"])
        self.assertGreater(row["rr_now"], 2.0)
        self.assertEqual([(r["symbol"], r["fresh"]) for r in got["India"]["records"]], [("AAA", True)])

    def test_encoding_roundtrip(self):
        f = bt._ohlcv(self.frame(8, base=123.45), _pd)
        e = bt.encode_prices("AAA", f)
        rows = bt.decode_prices(e)
        self.assertEqual(len(rows), 8)
        for (t, o, h, l, c, v), (ts, r) in zip(rows, f.iterrows()):
            self.assertEqual(t, int(ts.timestamp()))
            for x, y in ((o, r.o), (h, r.h), (l, r.l), (c, r.c)):
                self.assertAlmostEqual(x, y, places=6)
            self.assertEqual(v, r.v)
        self.assertEqual(len(bt.encode_prices("AAA", f, bars=3)["c"]), 3)


@unittest.skipIf(_pd is None, "pandas not installed")
class StockPriceFieldTables(unittest.TestCase):
    def test_dict_of_field_tables(self):
        pd = _pd
        idx = pd.date_range("2025-01-06", periods=4, freq="B")
        wide = lambda base: pd.DataFrame({"AAA": [base + i for i in range(4)], "BBB": [base * 2 + i for i in range(4)]}, index=idx)
        obj = {"Open": wide(10), "High": wide(12), "Low": wide(9), "Close": wide(11), "Adj Close": wide(5), "Volume": wide(1000), "meta": {"x": 1}}
        got = bt.price_frames(obj, pd)
        self.assertEqual(sorted(got), ["AAA", "BBB"])
        a = got["AAA"]
        self.assertEqual(list(a["o"]), [10, 11, 12, 13])
        self.assertEqual(list(a["h"]), [12, 13, 14, 15])
        self.assertEqual(list(a["l"]), [9, 10, 11, 12])
        self.assertEqual(list(a["c"]), [11, 12, 13, 14])   # Close, not Adj Close
        self.assertEqual(list(a["v"]), [1000, 1001, 1002, 1003])


@unittest.skipIf(_pd is None, "pandas not installed")
class StockPricePieces(unittest.TestCase):
    """History split into encrypted year/month pieces; made-up symbols only."""

    def prices(self):
        pd = _pd
        idx = pd.bdate_range("2023-12-20", "2026-03-10")
        mk = lambda base: bt._ohlcv(pd.DataFrame({"Close": [base + i * 0.01 for i in range(len(idx))], "Volume": [100] * len(idx)}, index=idx), pd)
        return {"built_at": "2026-03-10T00:00:00Z", "markets": {"US": {"top": ["AAA"], "asof": "2026-03-10", "frames": {"AAA": mk(10), "BBB": mk(50)}}}}

    def test_pieces_cover_every_bar_once(self):
        pr = self.prices()
        index, pieces = bt.price_pieces(pr, "pw", bt.date(2026, 3, 11))
        self.assertEqual(index["pieces"], ["m2026-01", "m2026-02", "y2023", "y2024", "y2025"])
        for sym in ("AAA", "BBB"):
            rows = []
            for p in pieces.values():
                for e in p["series"]:
                    if e["s"] == sym:
                        rows += bt.decode_prices(e)
            rec = [r for e in index["recent"] if e["s"] == sym for r in bt.decode_prices(e)]
            self.assertEqual(rec[0][0], rows[-1][0] if rows else None, "recent starts with the last closed bar")
            got = sorted({r[0] for r in rows + rec})
            want = [int(t.timestamp()) for t in pr["markets"]["US"]["frames"][sym].index]
            self.assertEqual(got, want)
        b = {s: bk for s, dp, bk in index["markets"]["US"]["symbols"]}
        self.assertEqual(b["AAA"], bt.bucket_of("AAA", "pw"))
        self.assertTrue(0 <= b["BBB"] < bt.PRICE_BUCKETS)

    def test_write_skips_unchanged_pieces_and_stays_encrypted(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            r1 = bt.write_prices(out, self.prices(), "pw", bt.date(2026, 3, 11))
            self.assertEqual(r1["written"], r1["pieces"])
            r2 = bt.write_prices(out, self.prices(), "pw", bt.date(2026, 3, 11))
            self.assertEqual((r2["written"], r2["kept"], r2["removed"]), (0, r1["pieces"], 0))
            for p in list((out / "prices").glob("*.json")) + [out / "prices.json"]:
                env = json.loads(p.read_text())
                self.assertTrue(env["enc"])
                self.assertNotIn("AAA", p.read_text())
            salts = {json.loads(p.read_text())["salt"] for p in (out / "prices").glob("*.json")}
            self.assertEqual(len(salts), 1, "one salt, so one key derivation in the browser")
            idx = bt.Sealer("pw").open(json.loads((out / "prices.json").read_text()))
            self.assertEqual(idx["v"], 2)
            r3 = bt.write_prices(out, self.prices(), "pw", bt.date(2027, 1, 5))   # new year: months fold into y2026
            self.assertGreater(r3["removed"], 0)
            self.assertFalse(list((out / "prices").glob("m2026-*")))


@unittest.skipIf(_pd is None, "pandas not installed")
class StockPriceWorkbooks(unittest.TestCase):
    def test_history_workbooks_sheet_per_ticker_and_long_table_with_cache(self):
        import tempfile
        pd = _pd
        idx = pd.bdate_range("2001-01-02", periods=30)
        sheet = lambda base: pd.DataFrame({"Date": idx, "Open": base, "High": base + 1, "Low": base - 1, "Close": base + 0.5, "Volume": 1000})
        with tempfile.TemporaryDirectory() as d:
            a = Path(d) / "us_eod.xlsx"
            with pd.ExcelWriter(a) as w:
                sheet(10.0).to_excel(w, sheet_name="AAA", index=False)
                sheet(20.0).to_excel(w, sheet_name="BBB", index=False)
            b = Path(d) / "in_eod.xlsx"
            pd.concat([sheet(30.0).assign(Symbol="CCC.NS"), sheet(40.0).assign(Symbol="DDD.NS")]).to_excel(b, index=False)
            old_root = bt.ROOT
            bt.ROOT = Path(d)
            try:
                cfg = {"price_history_files": {"US": str(a), "IN": str(b)}}
                h1 = bt.read_price_history(cfg, pd)
                self.assertEqual(sorted(h1["US"]), ["AAA", "BBB"])
                self.assertEqual(sorted(h1["IN"]), ["CCC.NS", "DDD.NS"])
                self.assertEqual(float(h1["US"]["BBB"]["h"].iloc[0]), 21.0)
                self.assertTrue(list((Path(d) / ".cache" / "prices").glob("US-*.pkl")))
                h2 = bt.read_price_history(cfg, pd)   # from the cache
                self.assertEqual(len(h2["US"]["AAA"]), 30)
            finally:
                bt.ROOT = old_root
