import type {
  OrderbookKlineBar,
  OrderbookPairSummary,
  OrderbookTradeRecord,
} from "@/services/orderbookApi";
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

const WIN_MBTC_TOKEN_ID =
  typeof window !== "undefined"
    ? ((window as any).METAID_MBTC_TOKEN_ID as string | undefined)
    : undefined;
const ENV_MBTC_TOKEN_ID = (
  WIN_MBTC_TOKEN_ID ||
  (process.env.METAID_MBTC_TOKEN_ID as string | undefined) ||
  ""
)
  .trim()
  .toLowerCase();

const PRIMARY_BTC_QUOTE_TOKEN: FeaturedOrderbookToken = ENV_MBTC_TOKEN_ID
  ? {
      symbol: "MBTC",
      name: "Mapped Bitcoin",
      codeHash: "c9cc7bbd1010b44873959a8b1a2bcedeb62302b7",
      tokenID: ENV_MBTC_TOKEN_ID,
      decimals: 8,
    }
  : {
      symbol: "WBTC",
      name: "Wrapped-Bitcoin",
      codeHash: "c9cc7bbd1010b44873959a8b1a2bcedeb62302b7",
      tokenID: "2ee1af1ae2d3605f08894c17358c99f1fc4c1325",
      decimals: 8,
    };

export const FEATURED_ORDERBOOK_TOKENS: FeaturedOrderbookToken[] = [
  PRIMARY_BTC_QUOTE_TOKEN,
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

export function klineIntervalToMs(interval: string): number {
  switch ((interval || "").trim().toLowerCase()) {
    case "1m":
      return 60_000;
    case "5m":
      return 5 * 60_000;
    case "15m":
      return 15 * 60_000;
    case "1h":
      return 60 * 60_000;
    case "4h":
      return 4 * 60 * 60_000;
    case "1d":
      return 24 * 60 * 60_000;
    default:
      return 15 * 60_000;
  }
}

/**
 * Incrementally merge a live WebSocket trade into the current K-line candle array,
 * using the exact same bucket alignment (`floor(tradeTime / stepMs) * stepMs`) as the Go backend.
 */
export function mergeTradeIntoKlines(
  prev: OrderbookKlineBar[],
  trade: OrderbookTradeRecord,
  interval: string,
  maxBars = 120
): OrderbookKlineBar[] {
  if (!trade || !trade.price) return prev;
  const pxNum = Number(trade.price);
  if (!Number.isFinite(pxNum) || pxNum <= 0) return prev;
  const stepMs = klineIntervalToMs(interval);
  const rawTs = Number(trade.tradeTime || Date.now());
  const tsMs = rawTs > 1e12 ? rawTs : rawTs * 1000;
  const bucketTs = Math.floor(tsMs / stepMs) * stepMs;
  const volToken = Number(trade.fillToken || 0);
  const volSats = Number(trade.satsAmount || 0);

  const next = [...prev];
  const idx = next.findIndex((b) => b.time === bucketTs);
  if (idx >= 0) {
    const cur = next[idx];
    const curHigh = Number(cur.high);
    const curLow = Number(cur.low);
    next[idx] = {
      ...cur,
      high: Number.isFinite(curHigh) && curHigh >= pxNum ? cur.high : trade.price,
      low: Number.isFinite(curLow) && curLow <= pxNum ? cur.low : trade.price,
      close: trade.price,
      volumeToken: (cur.volumeToken || 0) + volToken,
      volumeSats: (cur.volumeSats || 0) + volSats,
      tradeCount: (cur.tradeCount || 0) + 1,
    };
  } else {
    next.push({
      time: bucketTs,
      open: trade.price,
      high: trade.price,
      low: trade.price,
      close: trade.price,
      volumeToken: volToken,
      volumeSats: volSats,
      tradeCount: 1,
    });
    next.sort((a, b) => a.time - b.time);
  }
  if (next.length > maxBars) {
    return next.slice(next.length - maxBars);
  }
  return next;
}

export interface FormattedOrderbookError {
  summary: string;
  detail?: string;
}

/**
 * Translate low-level MVC RPC / sidecar errors into clear, actionable guidance while
 * preserving the original error string for troubleshooting.
 */
export function formatOrderbookError(rawMsg: string): FormattedOrderbookError {
  const raw = (rawMsg || "").trim();
  if (!raw) {
    return { summary: "Orderbook execution failed. Please try again." };
  }
  const lower = raw.toLowerCase();

  if (
    lower.includes("txn-mempool-conflict") ||
    lower.includes("bad-txns-inputs-missingorspent") ||
    lower.includes("missing inputs")
  ) {
    return {
      summary:
        "交易输入在内存池中发生冲突（可能是操作过快、上一笔交易的找零 UTXO 尚未同步，或目标挂单刚被其他用户抢先成交）。盘口与余额已自动刷新，请等待 2–3 秒后重试。",
      detail: raw,
    };
  }

  if (
    lower.includes("token utxos fragmented") ||
    lower.includes("insufficient token balance (in <=3 utxos)")
  ) {
    return {
      summary:
        "Token 余额分散在过多小额 UTXO 中（单笔合约交易最多合并 3 个 Token UTXO）。请在 Metalet 钱包整理/合并 Token UTXO 或调小下单数量后重试。",
      detail: raw,
    };
  }

  if (lower.includes("insufficient token balance")) {
    return {
      summary: "钱包内该 Token 可用余额不足，请检查余额并等待上一笔交易同步后重试。",
      detail: raw,
    };
  }

  if (
    lower.includes("insufficient mvc") ||
    lower.includes("insufficient space") ||
    lower.includes("not enough satoshis")
  ) {
    return {
      summary: "钱包内 SPACE 余额不足以支付订单金额与链上手续费，请补充 SPACE 后重试。",
      detail: raw,
    };
  }

  if (lower.includes("soft-lock") || lower.includes("locked by another")) {
    return {
      summary: "目标挂单正被其他用户撮合锁定中，盘口已自动刷新，请稍后重试。",
      detail: raw,
    };
  }

  if (lower.includes("insufficient priority")) {
    return {
      summary: "链上手续费率低于节点内存池门槛，请稍后重试。",
      detail: raw,
    };
  }

  if (lower.includes("minfill") || lower.includes("min fill")) {
    return {
      summary:
        "当前输入数量低于对手盘历史旧挂单在链上设定的最小成交量，请适当调大数量或选择其他档位成交。",
      detail: raw,
    };
  }

  if (lower.includes("user reject") || lower.includes("cancelled") || lower.includes("canceled")) {
    return {
      summary: "已取消钱包签名。",
      detail: raw,
    };
  }

  return { summary: raw };
}
