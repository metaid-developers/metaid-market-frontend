import type { OrderbookPairSummary } from "@/services/orderbookApi";
import { MAINNET_PIN_FEE_ADDRESS, TESTNET_PIN_FEE_ADDRESS } from "@/config";
import { formatRawAmount, getMvcExplorerTxUrl, getTokenAccentColor, parseAmountToRaw, pow10BigInt, shortHash } from "@/pages/swap/utils";

export { formatRawAmount, getMvcExplorerTxUrl, getTokenAccentColor, parseAmountToRaw, pow10BigInt, shortHash };

export const ORDERBOOK_LISTING_FEE_SATS = 300_000;
export function getOrderbookListingFeeAddress(network: API.Network = "mainnet"): string {
  return network === "testnet" ? TESTNET_PIN_FEE_ADDRESS : MAINNET_PIN_FEE_ADDRESS;
}

export const ORDER_ASK_V2_CODEHASH = "2704a8071b898b895b6d7bac3158959cea17c6d7";
export const ORDER_BID_V2_CODEHASH = "fdf3bc81875c241e4bb58c54fe3272ad6bbccebc";
export const ORDER_TOKEN_V2_CODEHASH = "****************************************";
export const SPACE_DECIMALS = 8;

export interface FeaturedOrderbookToken {
  symbol: string;
  name: string;
  codeHash: string;
  tokenID: string;
  decimals: number;
}

export const FEATURED_ORDERBOOK_TOKENS: FeaturedOrderbookToken[] = [
  {
    symbol: "WBTC",
    name: "Wrapped-Bitcoin",
    codeHash: "c9cc7bbd1010b44873959a8b1a2bcedeb62302b7",
    tokenID: "2ee1af1ae2d3605f08894c17358c99f1fc4c1325",
    decimals: 8,
  },
  {
    symbol: "METAID",
    name: "MetaID",
    codeHash: "c9cc7bbd1010b44873959a8b1a2bcedeb62302b7",
    tokenID: "28a481ecdae9499a599a9457ae70b5cf234ef417",
    decimals: 8,
  },
  {
    symbol: "MC",
    name: "MetaCoin",
    codeHash: "a2421f1e90c6048c36745edd44fad682e8644693",
    tokenID: "07e4c5a9f866164108de005be81d40ccbd2e964c",
    decimals: 8,
  },
];

const FEATURED_TOKEN_MAP = new Map<string, FeaturedOrderbookToken>(
  FEATURED_ORDERBOOK_TOKENS.map((t) => [`${t.codeHash}:${t.tokenID}`.toLowerCase(), t])
);

export function lookupFeaturedToken(
  codeHash?: string,
  tokenID?: string
): FeaturedOrderbookToken | undefined {
  if (!codeHash || !tokenID) return undefined;
  return FEATURED_TOKEN_MAP.get(`${codeHash}:${tokenID}`.toLowerCase());
}

function makePresetPair(
  base: FeaturedOrderbookToken,
  quote?: FeaturedOrderbookToken
): OrderbookPairSummary {
  if (quote) {
    return {
      pairKey: `${base.codeHash}:${base.tokenID}/${quote.codeHash}:${quote.tokenID}`.toLowerCase(),
      isTokenPair: true,
      tokenCodeHash: base.codeHash,
      tokenID: base.tokenID,
      symbol: base.symbol,
      decimals: base.decimals,
      quoteTokenCodeHash: quote.codeHash,
      quoteTokenID: quote.tokenID,
      quoteSymbol: quote.symbol,
      quoteDecimals: quote.decimals,
      bestBid: "",
      bestAsk: "",
      lastPrice: "",
      change24hPct: "0",
      volume24hToken: 0,
      volume24hSats: 0,
      askCount: 0,
      bidCount: 0,
    };
  }
  return {
    pairKey: `${base.codeHash}:${base.tokenID}`.toLowerCase(),
    isTokenPair: false,
    tokenCodeHash: base.codeHash,
    tokenID: base.tokenID,
    symbol: base.symbol,
    decimals: base.decimals,
    quoteSymbol: "SPACE",
    quoteDecimals: SPACE_DECIMALS,
    bestBid: "",
    bestAsk: "",
    lastPrice: "",
    change24hPct: "0",
    volume24hToken: 0,
    volume24hSats: 0,
    askCount: 0,
    bidCount: 0,
  };
}

const [TK_WBTC, TK_METAID, TK_MC] = FEATURED_ORDERBOOK_TOKENS;

export const DEFAULT_ORDERBOOK_PAIRS: OrderbookPairSummary[] = [
  makePresetPair(TK_MC),              // MC / SPACE
  makePresetPair(TK_WBTC),            // WBTC / SPACE
  makePresetPair(TK_METAID, TK_WBTC), // METAID / WBTC
];

export function isTokenPairKey(pairKey: string | undefined): boolean {
  return Boolean(pairKey && pairKey.includes("/"));
}

export function getPairUrlSlug(pair: Pick<OrderbookPairSummary, "pairKey" | "isTokenPair" | "symbol" | "quoteSymbol">): string {
  const base = (pair.symbol || "").trim().toUpperCase().replace(/[^A-Z0-9.-]/g, "");
  const isTok = Boolean(pair.isTokenPair || isTokenPairKey(pair.pairKey));
  const quote = (pair.quoteSymbol || (isTok ? "" : "SPACE"))
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9.-]/g, "");
  if (base && quote) {
    return `${base}_${quote}`;
  }
  return pair.pairKey;
}

export function resolvePairFromRoute(
  routeParam: string | undefined,
  pairsList: OrderbookPairSummary[]
): OrderbookPairSummary | undefined {
  if (!routeParam || pairsList.length === 0) return undefined;
  const cleaned = routeParam.trim().toLowerCase();
  if (!cleaned) return undefined;
  // 1. Exact pairKey match (backward compatibility)
  const exactKey = pairsList.find((p) => p.pairKey.toLowerCase() === cleaned);
  if (exactKey) return exactKey;
  // 2. Human slug match e.g. MC_SPACE, WBTC_SPACE, METAID_WBTC (also accept MC-SPACE)
  const slugTarget = cleaned.replace(/-/g, "_");
  return pairsList.find((p) => getPairUrlSlug(p).toLowerCase() === slugTarget);
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < BigInt(0) ? -a : a;
  let y = b < BigInt(0) ? -b : b;
  while (y !== BigInt(0)) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === BigInt(0) ? BigInt(1) : x;
}

/**
 * Convert a human price (SPACE per 1 human Token) into contract uint64 rational
 * `(priceNum / priceDen)` in raw units (`sats / tokenRawUnit`).
 *
 * Contract equation:
 *   sats / tokenRaw = priceNum / priceDen
 * Since 1 SPACE = 10^8 sats and 1 human Token = 10^tokenDecimals raw units:
 *   humanPrice = (sats / 10^8) / (tokenRaw / 10^tokenDecimals)
 *   => sats / tokenRaw = humanPrice * 10^(8 - tokenDecimals)
 */
export function humanPriceToContractFraction(
  humanPriceStr: string,
  tokenDecimals: number,
  quoteDecimals: number = SPACE_DECIMALS
): { priceNum: string; priceDen: string } | null {
  const cleaned = (humanPriceStr || "").trim().replace(/,/g, "");
  if (!cleaned || !/^\d*(\.\d*)?$/.test(cleaned)) return null;
  const [whole = "0", frac = ""] = cleaned.split(".");
  const fracClean = frac.replace(/0+$/, "");
  const digits = `${whole}${fracClean}`.replace(/^0+/, "");
  if (!digits) return null;

  let num = BigInt(digits);
  let den = pow10BigInt(fracClean.length);

  const expDelta = quoteDecimals - tokenDecimals;
  if (expDelta > 0) {
    num *= pow10BigInt(expDelta);
  } else if (expDelta < 0) {
    den *= pow10BigInt(-expDelta);
  }

  const g = gcdBigInt(num, den);
  num /= g;
  den /= g;

  const MAX_U64 = (BigInt(1) << BigInt(64)) - BigInt(1);
  if (num <= BigInt(0) || den <= BigInt(0) || num > MAX_U64 || den > MAX_U64) {
    return null;
  }
  return { priceNum: num.toString(), priceDen: den.toString() };
}

/**
 * Convert raw-unit price string (quoteRaw per 1 baseRaw, as returned by Go backend `price`)
 * into human Quote per 1 human Base Token.
 */
export function formatHumanPriceFromRaw(
  rawPriceStr: string | undefined,
  tokenDecimals: number,
  quoteDecimals: number = SPACE_DECIMALS
): string {
  if (!rawPriceStr) return "—";
  const raw = Number(rawPriceStr);
  if (!Number.isFinite(raw) || raw <= 0) return "—";
  const human = raw * Math.pow(10, tokenDecimals - quoteDecimals);
  return formatHumanPriceNumber(human);
}

export function formatHumanPriceNumber(human: number): string {
  if (!Number.isFinite(human) || human <= 0) return "—";
  if (human < 0.000001) {
    const fixed = human.toFixed(12).replace(/\.?0+$/, "");
    return fixed === "0" ? human.toPrecision(4) : fixed;
  }
  if (human < 0.001) return human.toFixed(8);
  if (human < 0.1) return human.toFixed(6);
  if (human < 10) return human.toFixed(5);
  if (human < 1000) return human.toFixed(4);
  return human.toFixed(2);
}

export function rawPriceToHumanNumber(
  rawPriceStr: string | undefined,
  tokenDecimals: number,
  quoteDecimals: number = SPACE_DECIMALS
): number {
  const raw = Number(rawPriceStr || "0");
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return raw * Math.pow(10, tokenDecimals - quoteDecimals);
}

export function formatRawToInputString(
  raw: bigint | string | number,
  decimals: number
): string {
  const s = formatRawAmount(String(raw), decimals, Math.min(8, Math.max(2, decimals)))
    .replace(/,/g, "")
    .trim();
  if (!s || s === "—") return "";
  if (s.includes(".")) {
    return s.replace(/\.?0+$/, "");
  }
  return s;
}

export function formatSpreadPct(
  bestAskRaw: string | undefined,
  bestBidRaw: string | undefined
): string {
  const ask = Number(bestAskRaw || "0");
  const bid = Number(bestBidRaw || "0");
  if (!Number.isFinite(ask) || !Number.isFinite(bid) || ask <= 0 || bid <= 0) {
    return "—";
  }
  if (ask < bid) {
    return "Crossed";
  }
  return `${(((ask - bid) / ask) * 100).toFixed(2)}%`;
}

export function formatClockTime(tsMs: number): string {
  if (!tsMs) return "—";
  const d = new Date(tsMs > 1e12 ? tsMs : tsMs * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatSignedPct(pctStr: string | undefined): {
  text: string;
  direction: "up" | "down" | "flat";
} {
  const n = Number(pctStr ?? "0");
  if (!Number.isFinite(n) || Math.abs(n) < 0.005) {
    return { text: "0.00%", direction: "flat" };
  }
  return {
    text: `${n > 0 ? "+" : ""}${n.toFixed(2)}%`,
    direction: n > 0 ? "up" : "down",
  };
}
