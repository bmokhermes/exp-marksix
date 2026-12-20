#!/usr/bin/env python3
"""Build data/snapshot.json from the official HKJC GraphQL API.

Source: https://info.cld.hkjc.com/graphql/base/ operation `marksixResult`
(the same query the official bet.hkjc.com results page sends — the endpoint
whitelists the exact query text, so keep QUERY verbatim).

Backfills quarter by quarter from 1993 (date range is capped ~3 months per
request; lastNDraw alone only exposes a recent ~58-draw window).
Raw responses are cached under scripts/.cache/ so a re-run only refetches
the current quarter onwards unless --refresh is given.
"""
import gzip
import io
import json
import os
import re
import sys
import time
import urllib.request
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CACHE = os.path.join(HERE, ".cache")
RAW = os.path.join(CACHE, "hkjc-raw.json")
OUT = os.path.join(ROOT, "data", "snapshot.json")
URL = "https://info.cld.hkjc.com/graphql/base/"

QUERY = """
fragment lotteryDrawsFragment on LotteryDraw {
  id
  year
  no
  openDate
  closeDate
  drawDate
  status
  snowballCode
  snowballName_en
  snowballName_ch
  lotteryPool {
    sell
    status
    totalInvestment
    jackpot
    unitBet
    estimatedPrize
    derivedFirstPrizeDiv
    lotteryPrizes {
      type
      winningUnit
      dividend
    }
  }
  drawResult {
    drawnNo
    xDrawnNo
  }
}

query marksixResult($lastNDraw: Int, $startDate: String, $endDate: String, $drawType: LotteryDrawType) {
  lotteryDraws(
    lastNDraw: $lastNDraw
    startDate: $startDate
    endDate: $endDate
    drawType: $drawType
  ) {
    ...lotteryDrawsFragment
  }
}
"""


def fetch_range(start, end):
    payload = {"operationName": "marksixResult",
               "variables": {"startDate": start, "endDate": end},
               "query": QUERY}
    req = urllib.request.Request(
        URL, data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "Origin": "https://example.com",
                 "Accept-Encoding": "identity", "User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=40) as r:
        body = r.read()
        if r.headers.get("Content-Encoding") == "gzip":
            body = gzip.decompress(body)
    j = json.loads(body)
    if j.get("errors"):
        raise RuntimeError(str(j["errors"])[:200])
    return (j.get("data") or {}).get("lotteryDraws") or []


def quarters(from_year=1993):
    import calendar
    today = date.today()
    y, m = from_year, 1
    while (y, m) <= (today.year, today.month):
        e_y, e_m = (y, m + 2) if m + 2 <= 12 else (y + 1, m - 10)
        e_d = calendar.monthrange(e_y, e_m)[1]
        yield (f"{y:04d}{m:02d}01", f"{e_y:04d}{e_m:02d}{e_d:02d}")
        y, m = e_y, e_m


def load_raw():
    if os.path.exists(RAW):
        return json.load(open(RAW, encoding="utf-8"))
    return {}


def fetch_schedule():
    """Next official draw dates from the HKJC Mark Six home page header list."""
    try:
        req = urllib.request.Request("https://bet.hkjc.com/en/marksix",
                                     headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=30) as r:
            html = r.read().decode("utf-8", "ignore")
    except Exception as e:
        print("schedule fetch failed:", e)
        return []
    seen, out = set(), []
    for d, mo, y in re.findall(r"(\d{2})/(\d{2})/(\d{4})\s*\((?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\)", html):
        iso = f"{y}-{mo}-{d}"
        if iso not in seen:
            seen.add(iso)
            out.append(iso)
    return sorted(out)


def main():
    refresh = "--refresh" in sys.argv
    os.makedirs(CACHE, exist_ok=True)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    raw = {} if refresh else load_raw()
    ranges = list(quarters())
    # always refetch the last two quarters so fresh draws land
    for s, e in ranges:
        if f"{s}:{e}" in raw and (s, e) != ranges[-1] and (s, e) != ranges[-2]:
            continue
        try:
            raw[f"{s}:{e}"] = fetch_range(s, e)
            print(s, e, len(raw[f"{s}:{e}"]))
        except Exception as ex:
            print("FAIL", s, e, ex)
            time.sleep(2)
        time.sleep(0.15)
    json.dump(raw, open(RAW, "w", encoding="utf-8"))

    by_id = {}
    for draws in raw.values():
        for d in draws:
            res = d.get("drawResult") or {}
            if not res.get("drawnNo"):
                continue
            dep = ((d.get("id") or "")[-1:])
            issue = f"{int(d['year']) % 100:02d}/{int(d['no']):03d}"
            pool = d.get("lotteryPool") or {}
            prizes = []
            for p in (pool.get("lotteryPrizes") or [])[:7]:
                prizes.append([p.get("dividend"), p.get("winningUnit")])
            by_id[issue] = [
                issue,
                (d.get("drawDate") or "")[:10],
                [int(n) for n in res["drawnNo"]],
                int(res["xDrawnNo"]) if res.get("xDrawnNo") not in (None, "") else None,
                pool.get("totalInvestment"),
                pool.get("jackpot"),
                d.get("snowballCode") or "",
                d.get("snowballName_ch") or "",
                prizes,
            ]
    draws = sorted(by_id.values(), key=lambda r: (r[1], r[0]), reverse=True)

    # schedule: seed file holds official next dates (HKJC page is JS-rendered);
    # fetch_schedule() is kept for the day the page becomes server-rendered.
    seed_path = os.path.join(HERE, "schedule_seed.json")
    seed, next_issue = [], None
    if os.path.exists(seed_path):
        sj = json.load(open(seed_path, encoding="utf-8"))
        seed = sj.get("dates", [])
        next_issue = sj.get("nextIssue")
    sched = sorted(set([d for d in seed if d >= date.today().isoformat()] + fetch_schedule()))

    snap = {
        "generated": date.today().isoformat(),
        "source": "HKJC GraphQL (info.cld.hkjc.com) via scripts/fetch.py",
        "scheduleOfficial": sched,
        "scheduleNextIssue": next_issue,
        "draws": draws,
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(snap, f, ensure_ascii=False, separators=(",", ":"))
    raw_bytes = os.path.getsize(OUT)
    gz = gzip.compress(open(OUT, "rb").read())
    print(f"draws={len(draws)} range={draws[-1][1]}..{draws[0][1]}")
    print(f"latest={draws[0][0]} {draws[0][1]} {draws[0][2]}+{draws[0][3]}")
    print(f"scheduleOfficial={sched}")
    print(f"snapshot raw={raw_bytes} gz={len(gz)}")


if __name__ == "__main__":
    main()
