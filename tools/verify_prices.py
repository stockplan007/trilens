"""Verify the published site carries the EOD stock prices and the precomputed Live Scanner scan.

data/technical/prices.json and data/technical/live-scan.json must exist as encrypted
envelopes with a top-level built_at, and neither may lag meta.json's built_at by more than
an hour: within one publish they are built seconds around the bundle, so a gap means the
stock prices or the scan result were not published with the page.
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timedelta

STALE = timedelta(hours=1)


def ts(s: str):
    try:
        return datetime.fromisoformat(str(s).replace('Z', '+00:00'))
    except Exception:
        return None


def sealed(path: str, plain_keys: tuple[str, ...]):
    """-> (envelope, error)."""
    try:
        env = json.load(open(path, encoding='utf-8'))
    except FileNotFoundError:
        return None, f'{path} is missing from the site repository'
    except Exception as exc:
        return None, f'{path} is not valid JSON: {exc}'
    if not isinstance(env, dict) or not env.get('built_at'):
        return None, f'{path} is not a sealed envelope (no built_at)'
    if env.get('enc') is not True or not env.get('data') or any(k in env for k in plain_keys):
        return None, f'{path} is NOT encrypted'
    if env.get('iter', 0) < 100000:
        return None, f'{path} uses too few key-stretching rounds'
    return env, None


def main() -> int:
    problems: list[str] = []
    prices, err = sealed('data/technical/prices.json', ('markets', 'series', 'recent'))
    if err:
        problems.append(err)
    live, err = sealed('data/technical/live-scan.json', ('rows', 'lists', 'marketLatest'))
    if err:
        problems.append(err)

    try:
        meta = json.load(open('data/technical/meta.json', encoding='utf-8'))
    except FileNotFoundError:
        meta = None
    mb = meta.get('built_at') if isinstance(meta, dict) else None

    labels = [('stock prices', prices), ('live scan report', live)]
    for label, env in labels:
        if not env:
            continue
        if mb:
            t = ts(mb) - ts(env['built_at'])
            if t is not None and t > STALE:
                problems.append(f'{label} (built {env["built_at"]}) lag the page (meta {mb}) by {t}')
        elif env is live:
            problems.append('live-scan.json present but meta.json is missing')

    if problems:
        for p in problems:
            print('::error::' + p)
        return 1
    print(f'prices.json built {prices["built_at"]}; live-scan.json built {live["built_at"]}; meta built_at {mb}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
