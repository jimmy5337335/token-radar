# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/jimmy5337335/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/jimmy5337335/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Entry for the make.fun bounty: https://make.fun/bounty/token-radar-01

A token launch radar over the sealed DefiLlama snapshot: it finds the protocols that still record no
token (and are not a wrapped, staked or bridged product of one that trades), prices each one's
hypothetical launch from the market's own multiples, and hands in a static dashboard where every rank
can be re-derived by hand.

**The model (peer-radar-2).** Implied launch value = TVL × peer multiple × momentum × maturity ×
breadth × launch prior. The peer multiple is the median market-cap / TVL of the live-token protocols
in the same category (global median when a category has fewer than three live peers) — the market's
own price for a dollar of TVL in that business. Momentum dampens the 7-day TVL change through a tanh;
maturity follows a survival curve over days tracked; breadth adds 2% per extra chain; points-driven
categories carry a small launch premium. Each row also carries a value band (the category's peer
interquartile range re-priced) and a confidence score from the evidence behind it.

**Coverage.** 198 ranked rows: all 40 watchlist protocols plus 158 earlier pre-token protocols below
the $50M floor. Every row states its factors, a one-line why, and a six-step farm plan derived from
its own category, chains, TVL and age.

**The dashboard** (`dashboard/`, no network): the ranked board with value bands, a model sandbox that
re-prices and re-ranks the whole board from three sliders, filters by category/chain/search, a detail
drawer per protocol (factor breakdown, farm plan, live peers), pin-to-compare, and the live-token
yardstick the multiples come from.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Node 22.18 or later, standard library only — no install, no build. The run writes `out/board.json`,
`out/data.js`, copies `dashboard/` and `screenshots/`, and writes `out/dossier.json` with the vendored
`vendor/makefun-board.ts`. To view the dashboard locally, open `dashboard/index.html` in a browser
(it reads `../data.js`).

## Files

- `main.ts` — entry program: snapshot in, board + dashboard data + dossier out
- `lib/model.ts` — the peer-multiple model, farm-plan derivation and gate self-check
- `vendor/makefun-board.ts` — make.fun's dossier library, byte for byte from the official kit
- `dashboard/` — static page (index.html, app.css, app.js)
- `screenshots/` — board, protocol detail, filtered view (1440×900)
- `board.json`, `data.js`, `dossier.json` — generated outputs for the sealed snapshot, committed for inspection

Implied values are this entry's claim, priced from peer multiples; a protocol may never launch a
token, and farming carries smart-contract and points-dilution risk. Not financial advice.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
