"""Verify the published site carries the end-of-day stock prices.

data/technical/prices.json must exist (an encrypted envelope, with a top-level
built_at) and its built_at must not lag data/technical/meta.json's built_at by
more than an hour: within one publish the page is built seconds after the
prices, so a gap of over an hour means the stock prices were not published.
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timedelta


def ts(s: str):
    try:
        return datetime.fromisoformat(str(s).replace('Z', '+00:00'))
    except Exception:
        return None


def main() -> int:
    try:
        env = json.load(open('data/technical/prices.json', encoding='utf-8'))
    except FileNotFoundError:
        print('::error::data/technical/prices.json is missing from the site repository')
        return 1
    if not isinstance(env, dict) or not env.get('built_at'):
        print('::error::data/technical/prices.json is not a sealed envelope (no built_at)')
        return 1
    try:
        meta = json.load(open('data/technical/meta.json', encoding='utf-8'))
    except FileNotFoundError:
        print(f'prices.json present (built {env["built_at"]}); no meta.json to compare')
        return 0
    mb = meta.get('built_at')
    pb = env['built_at']
    t = ts(mb) - ts(pb) if (mb and pb) else timedelta(0)
    if t > timedelta(hours=1):
        print(f'::error::stock prices (built {pb}) lag the page (meta {mb}) by {t}')
        return 1
    print(f'prices.json present (built {pb}); meta built_at {mb}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
