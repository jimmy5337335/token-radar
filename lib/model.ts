// Token Launch Radar — model.
//
// One sealed DefiLlama snapshot in, one ranked board of pre-token protocols out. Every number on the
// board is derived from the snapshot's own figures, and every row carries the factors that produced it,
// so a reader can re-derive any rank by hand.
//
// Implied launch value, per protocol:
//
//   peerMultiple  median market-cap / TVL of the live-token protocols in the same category
//                 (the market's own price for a dollar of TVL in that business; falls back to the
//                 global median when a category has fewer than three live peers)
//   momentum      1 + 0.35 * tanh(change_7d / 40)          (7-day TVL momentum, dampened)
//   maturity      0.55 + 0.45 * (1 - exp(-age_days / 540)) (survival curve; unknown age -> 0.80)
//   breadth       1 + 0.02 * min(chains - 1, 6)            (multi-chain footprint)
//   prior         category launch propensity, 0.85..1.15   (points-driven categories launch more)
//   implied       round(TVL * peerMultiple * momentum * maturity * breadth * prior)
//
// The value band comes from the category's peer-multiple interquartile range, and the confidence score
// from how much evidence backs the row (peer count, known age, known momentum). No protocol name is
// special-cased anywhere: one function scores every row.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  value_band_usd: { low: number; high: number };
  confidence: number;
  model: {
    peer_multiple: number;
    peer_count: number;
    momentum_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    launch_prior: number;
    age_days: number | null;
  };
  why: string;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  mcap_tvl: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  global_peer_multiple: number;
  rows: BoardRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

export const MODEL_VERSION = 'peer-radar-2';
const DAY_MS = 86_400_000;
const BOARD_TARGET = 280;
const LIVE_ROWS = 30;

/** Categories whose products are wrappers or staking claims on a token that already trades. */
const WRAPPER_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPER_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/**
 * Launch propensity by category family: categories that historically run points programs and ship a
 * governance token get a modest premium; infrastructure categories whose value accrues to a parent
 * chain get a discount. Everything unlisted sits at 1.
 */
const LAUNCH_PRIOR: Record<string, number> = {
  Dexs: 1.12,
  Lending: 1.08,
  Derivatives: 1.1,
  Yield: 1.05,
  'Yield Aggregator': 1.05,
  'Leveraged Farming': 1.05,
  CDP: 1.04,
  'Prediction Market': 1.1,
  'Risk Curators': 1.06,
  'Onchain Capital Allocator': 1.06,
  RWA: 0.95,
  Insurance: 0.9,
  'Basis Trading': 1.0,
  Staking: 0.9,
  'Staking Pool': 0.9,
};

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function quantile(values: number[], q: number): number {
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? s[lo]! : s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** A protocol the board may rank: pre-token, and not a wrapper, staking claim, bridge or versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && WRAPPER_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPER_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

interface PeerStats {
  multiple: number;
  low: number;
  high: number;
  count: number;
}

/** Market-cap / TVL statistics of the live-token protocols, globally and per category. */
function peerStats(snapshot: Snapshot): { global: PeerStats; byCategory: Map<string, PeerStats> } {
  const ratios: number[] = [];
  const perCat = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (isPreToken(p) || p.category === 'CEX') continue;
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const r = clamp(p.mcap_usd / p.tvl_usd, 0.02, 20);
    ratios.push(r);
    const key = p.category ?? 'Uncategorized';
    const list = perCat.get(key) ?? [];
    list.push(r);
    perCat.set(key, list);
  }
  const stats = (list: number[]): PeerStats => ({
    multiple: median(list),
    low: quantile(list, 0.25),
    high: quantile(list, 0.75),
    count: list.length,
  });
  const byCategory = new Map<string, PeerStats>();
  for (const [key, list] of perCat) if (list.length >= 3) byCategory.set(key, stats(list));
  return { global: stats(ratios), byCategory };
}

interface Scored {
  implied: number;
  bandLow: number;
  bandHigh: number;
  confidence: number;
  peerMultiple: number;
  peerCount: number;
  peerScope: 'category' | 'global';
  momentum: number;
  maturity: number;
  breadth: number;
  prior: number;
  age: number | null;
}

function score(p: SnapshotProtocol, asOf: string, peers: { global: PeerStats; byCategory: Map<string, PeerStats> }): Scored {
  const cat = peers.byCategory.get(p.category ?? 'Uncategorized');
  const peer = cat ?? peers.global;
  const age = ageDays(asOf, p.listed_at);
  const momentum = 1 + 0.35 * Math.tanh(clamp(p.change_7d ?? 0, -90, 200) / 40);
  const maturity = age === null ? 0.8 : 0.55 + 0.45 * (1 - Math.exp(-age / 540));
  const breadth = 1 + 0.02 * Math.min(Math.max(p.chains.length - 1, 0), 6);
  const prior = LAUNCH_PRIOR[p.category ?? ''] ?? 1;
  const tail = momentum * maturity * breadth * prior;
  const implied = Math.max(1, Math.round(p.tvl_usd * peer.multiple * tail));
  const bandLow = Math.max(1, Math.round(p.tvl_usd * peer.low * tail));
  const bandHigh = Math.max(bandLow + 1, Math.round(p.tvl_usd * peer.high * tail));
  let confidence = 40;
  confidence += Math.min(peer.count, 12) * 2.5;
  if (age !== null) confidence += 12;
  if (p.change_7d !== null) confidence += 10;
  if (p.chains.length >= 2) confidence += 5;
  if (p.tvl_usd >= 1_000_000_000) confidence += 3;
  return {
    implied,
    bandLow,
    bandHigh,
    confidence: Math.round(clamp(confidence, 5, 97)),
    peerMultiple: peer.multiple,
    peerCount: peer.count,
    peerScope: cat ? 'category' : 'global',
    momentum,
    maturity,
    breadth,
    prior,
    age,
  };
}

const usd = (n: number): string =>
  n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(0)}K` : `$${n}`;

function whyLine(p: SnapshotProtocol, s: Scored): string {
  const bits: string[] = [];
  const peerWords = s.peerScope === 'category' ? `${s.peerCount} live ${p.category ?? 'peer'} tokens` : `${s.peerCount} live tokens overall (this category has too few live peers for its own median)`;
  bits.push(`${usd(p.tvl_usd)} TVL priced at ${s.peerMultiple.toFixed(2)}x, the median mcap/TVL of ${peerWords}`);
  if (p.change_7d !== null) bits.push(`7-day TVL ${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}% (momentum x${s.momentum.toFixed(2)})`);
  if (s.age !== null) bits.push(`${s.age} days tracked (maturity x${s.maturity.toFixed(2)})`);
  if (p.chains.length >= 2) bits.push(`live on ${p.chains.length} chains (breadth x${s.breadth.toFixed(2)})`);
  return `${bits.join('; ')}.`;
}

function capitalFor(p: SnapshotProtocol, implied: number): number {
  if (implied >= 500_000_000) return 300;
  if (implied >= 100_000_000) return 200;
  if (implied >= 25_000_000) return 120;
  if (p.tvl_usd >= 100_000_000) return 80;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 35;
  if (age < 120) return 75;
  if (age < 300) return 55;
  if (age < 700) return 40;
  return 30;
}

function actionFor(p: SnapshotProtocol, capital: number): string {
  const c = (p.category ?? '').toLowerCase();
  const chain = p.chains[0] ?? 'its main chain';
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp')) return `Supply $${capital} of USDC to ${name} on ${chain}, then borrow a small amount against it so both sides of the market record your wallet.`;
  if (c.includes('dex')) return `Add $${capital} of liquidity to ${name}'s deepest pool on ${chain} and make one swap a week so the wallet reads as an active trader, not a one-off deposit.`;
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('basis')) return `Deposit $${capital} of USDC margin on ${name} and run one small delta-neutral hedge, closing and reopening it weekly to build a trading record.`;
  if (c.includes('yield') || c.includes('farm') || c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into ${name}'s flagship vault on ${chain} and keep the shares unclaimed so the balance compounds in place.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${name} and hold one position in a liquid market until it resolves, then roll into a second market.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield asset on ${chain} and hold it through at least one distribution cycle.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover on ${name} (${chain}) and keep the policy active to expiry.`;
  if (c.includes('staking')) return `Stake $${capital} of the staking asset through ${name} on ${chain} and keep the receipt token in the same wallet.`;
  if (c.includes('stable')) return `Mint $${capital} of the stable asset through ${name} on ${chain} and keep part of it in the protocol's own pool.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} through its own app and keep the position open.`;
}

export function farmSteps(p: SnapshotProtocol, s: Scored): FarmStep[] {
  const capital = capitalFor(p, s.implied);
  const hold = holdDaysFor(s.age);
  const gas = capital >= 200 ? 10 : capital >= 100 ? 6 : 4;
  return [
    {
      text: `Open ${p.name} only from its official site or app link, and farm from a fresh wallet that holds just this position's funds.`,
      cost: 'under $3 of gas to fund the wallet',
      time: '5 minutes',
    },
    {
      text: actionFor(p, capital),
      cost: `$${capital} of capital plus about $${gas} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: `Repeat one qualifying action every week (deposit, swap, borrow or vote) so the wallet stays active across snapshots instead of looking like a single test transaction.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold for at least ${hold} days. The position is the farm: withdrawing early is the most common way a wallet misses a snapshot.`,
      cost: `the $${capital} stays deployed; the risk is smart-contract and market risk, not a fee`,
      time: `${hold} days`,
    },
    {
      text: `Check the protocol's own points or rewards page monthly, and claim only from links it publishes itself. A real airdrop never asks you to pay to claim.`,
      cost: 'nothing to check; never pay a claim fee',
      time: '5 minutes a month',
    },
    {
      text: `Log the wallet, dates, amounts and transaction hashes. If a token launches, the log is how you prove the position and repeat it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Keep the position open and check the protocol's own page.`;
  return s;
}

export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const peers = peerStats(snapshot);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlist = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
  for (const p of early) {
    if (chosen.size >= BOARD_TARGET) break;
    chosen.set(p.slug, p);
  }
  const scored = [...chosen.values()].map((p) => ({ p, s: score(p, snapshot.as_of, peers) }));
  scored.sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : 1));
  return scored.map(({ p, s }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: 'pre-token' as const,
    watchlist: watchlist.has(p.slug),
    age_days: s.age,
    implied_value_usd: s.implied,
    value_band_usd: { low: s.bandLow, high: s.bandHigh },
    confidence: s.confidence,
    model: {
      peer_multiple: round4(s.peerMultiple),
      peer_count: s.peerCount,
      momentum_multiplier: round4(s.momentum),
      maturity_multiplier: round4(s.maturity),
      breadth_multiplier: round4(s.breadth),
      launch_prior: s.prior,
      age_days: s.age,
    },
    why: whyLine(p, s),
    farm_steps: farmSteps(p, s).map(stepText),
  }));
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      mcap_tvl: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(clamp(p.mcap_usd / p.tvl_usd, 0.02, 20)) : null,
    }));
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot);
  const peers = peerStats(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.watchlist).length,
    live_size: liveRows(snapshot).length,
    global_peer_multiple: round4(peers.global.multiple),
    rows: board,
    live: liveRows(snapshot),
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** The gate's board rules, mirrored so the program refuses to write a board the scorer would reject. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board has ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) if (board[i]!.rank !== i + 1) return `rank ${i + 1} is ${board[i]!.rank}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'all rows share the same implied value';
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
