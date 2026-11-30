import { request } from "umi";

export interface OrderbookPairSummary {
  pairKey: string;
  isTokenPair?: boolean;
  tokenCodeHash: string;
  tokenID: string;
  symbol: string;
  decimals: number;
  quoteTokenCodeHash?: string;
  quoteTokenID?: string;
  quoteSymbol?: string;
  quoteDecimals?: number;
  bestBid: string;
  bestAsk: string;
  lastPrice: string;
  change24hPct: string;
  volume24hToken: number;
  volume24hSats: number;
  askCount: number;
  bidCount: number;
}

export interface OrderbookDepthLevel {
  price: string;
  tokenAmount: number;
  satsTotal: number;
  orderCount: number;
  lockedCount?: number;
  cumulativeToken: number;
  minFillToken?: number;
  maxMinFillToken?: number;
}

export interface OrderbookDepthSnapshot {
  pairKey: string;
  precision: number;
  bestBid: string;
  bestAsk: string;
  spread: string;
  asks: OrderbookDepthLevel[];
  bids: OrderbookDepthLevel[];
  updatedAt: number;
}

export interface OrderbookTradeRecord {
  tradeKey: string;
  txid: string;
  orderOutpoint: string;
  pairKey: string;
  side: "buy" | "sell";
  makerAddr: string;
  takerAddr?: string;
  priceNum: number;
  priceDen: number;
  price: string;
  fillToken: number;
  satsAmount: number;
  feeSats: number;
  isPartial: boolean;
  height: number;
  isMempool: boolean;
  tradeTime: number;
}

export interface OrderbookKlineBar {
  time: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volumeToken: number;
  volumeSats: number;
  tradeCount: number;
}

export interface OrderbookLiveOrder {
  outpoint: string;
  txid: string;
  vout: number;
  tokenTxid?: string;
  tokenVout?: number;
  codeHash: string;
  isTokenOrder?: boolean;
  side: number; // 1=ask, 2=bid
  sideName: "ask" | "bid";
  pairKey: string;
  tokenCodeHash: string;
  tokenID: string;
  quoteTokenCodeHash?: string;
  quoteTokenID?: string;
  sellTokenCodeHash?: string;
  sellTokenID?: string;
  buyTokenCodeHash?: string;
  buyTokenID?: string;
  makerAddr: string;
  makerHash20?: string;
  priceNum: number;
  priceDen: number;
  price: string;
  remainAmount: number;
  remainToken: number;
  remainSats: number;
  minFillAmount: number;
  feeBps: number;
  feeAddr?: string;
  saltHex: string;
  satoshis: number;
  height: number;
  isMempool: boolean;
  createdAt: number;
  softLocked?: boolean;
  // Optional historical MySQL order fields
  origAmount?: number;
  filledAmount?: number;
  status?: string;
}

export interface OrderbookPlannedLeg {
  outpoint: string;
  orderTxid: string;
  orderVout: number;
  tokenTxid?: string;
  tokenVout?: number;
  makerAddr: string;
  priceNum: number;
  priceDen: number;
  price: string;
  fillToken: number;
  satsAmount: number;
  feeSats: number;
  netTakerSats: number;
  isPartial: boolean;
  remainAfter: number;
}

export interface OrderbookRoutePlan {
  pairKey: string;
  side: "buy" | "sell";
  requestedToken: number;
  filledToken: number;
  unfilledToken: number;
  totalSats: number;
  totalFeeSats: number;
  totalTakerSats: number;
  avgPrice: string;
  estimatedMinerFee: number;
  legs: OrderbookPlannedLeg[];
}

export interface OrderbookSignRequestItem {
  txIndex: number;
  inputIndex: number;
  txHex: string;
  scriptHex: string;
  satoshis: number;
  sigtype: number;
  address: string;
  kind: "p2pkh" | "token_p2pkh" | "order_cancel";
  message?: string;
}

export interface OrderbookUserSignatureInput {
  txIndex: number;
  inputIndex: number;
  sig: string;
  publicKey: string;
}

export interface OrderbookPrepareResult {
  draftId: string;
  action:
    | "place_ask"
    | "place_bid"
    | "place_token"
    | "take_ask"
    | "take_bid"
    | "take_token"
    | "cancel_ask"
    | "cancel_bid"
    | "cancel_token";
  status: "awaiting_signature";
  step: number;
  totalSteps: number;
  signRequests: OrderbookSignRequestItem[];
  summary?: Record<string, any>;
  expiresAt?: number;
  routePlan?: OrderbookRoutePlan;
  reservationId?: string;
}

export interface OrderbookFinalizeResult {
  draftId: string;
  action: string;
  status: "awaiting_signature" | "completed";
  step?: number;
  totalSteps?: number;
  signRequests?: OrderbookSignRequestItem[];
  txids: string[];
  txHexes?: string[];
  verified: boolean;
  broadcasted: boolean;
}

export interface OrderbookWSMessage {
  channel: "depth" | "trades" | "orders" | "system";
  pair?: string;
  address?: string;
  data: any;
  ts: number;
}

interface OrderbookApiEnvelope<T> {
  code: number;
  message: string;
  data: T;
}

export function getOrderbookApiPrefix(network: API.Network): string {
  const winBase = (window as any).METAID_ORDERBOOK_API_BASE as string | undefined;
  const envBase = process.env.METAID_ORDERBOOK_API_BASE as string | undefined;
  const swapFallback =
    ((window as any).METAID_SWAP_API_BASE as string | undefined) ||
    (process.env.METAID_SWAP_API_BASE as string | undefined);

  const custom = (winBase || envBase || "").replace(/\/+$/, "");
  if (custom) {
    if (custom.endsWith("/api/v1/orderbook")) {
      return custom;
    }
    return `${custom}/api/v1/orderbook`;
  }
  if (swapFallback) {
    const cleaned = swapFallback
      .replace(/\/+$/, "")
      .replace(/\/api\/v1\/swap$/, "")
      .replace(/\/internal\/swap$/, "");
    if (cleaned) {
      return `${cleaned}/api/v1/orderbook`;
    }
  }
  const host =
    network === "testnet"
      ? "https://api.metaid.market/api-market-testnet"
      : "https://api.metaid.market/api-market";
  return `${host}/api/v1/orderbook`;
}

export function getOrderbookWsUrl(
  network: API.Network,
  pair?: string,
  address?: string
): string {
  const prefix = getOrderbookApiPrefix(network);
  let wsBase = prefix.replace(/^http:\/\//i, "ws://").replace(/^https:\/\//i, "wss://");
  if (!/^wss?:\/\//i.test(wsBase)) {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    wsBase = `${proto}//${window.location.host}${wsBase.startsWith("/") ? "" : "/"}${wsBase}`;
  }
  const qs = new URLSearchParams();
  if (pair) qs.set("pair", pair);
  if (address) qs.set("address", address);
  const query = qs.toString();
  return `${wsBase}/ws${query ? `?${query}` : ""}`;
}

function extractOrderbookErrorMessage(err: any): string {
  const fromResp =
    err?.response?.data?.message ||
    err?.data?.message ||
    err?.info?.message ||
    (typeof err?.response?.data === "string" ? err.response.data : "");
  if (fromResp && typeof fromResp === "string") {
    return fromResp.trim();
  }
  if (err?.message && typeof err.message === "string") {
    return err.message;
  }
  return "Orderbook API request failed";
}

function unwrap<T>(res: OrderbookApiEnvelope<T>): T {
  if (!res || typeof res.code !== "number") {
    throw new Error("Invalid response from Orderbook API");
  }
  if (res.code !== 0) {
    throw new Error(res.message || `Orderbook API error (code ${res.code})`);
  }
  return res.data;
}

async function obRequest<T>(url: string, options: Record<string, any>): Promise<T> {
  try {
    const res = await request<OrderbookApiEnvelope<T>>(url, {
      skipErrorHandler: true,
      ...options,
    });
    return unwrap(res);
  } catch (err: any) {
    throw new Error(extractOrderbookErrorMessage(err));
  }
}

export async function fetchOrderbookPairs(
  network: API.Network
): Promise<{
  pairs: OrderbookPairSummary[];
  lastSeq: number;
  listingFeeSats?: number;
  listingFeeAddress?: string;
}> {
  const prefix = getOrderbookApiPrefix(network);
  const data = await obRequest<{
    pairs: OrderbookPairSummary[];
    lastSeq: number;
    listingFeeSats?: number;
    listingFeeAddress?: string;
  }>(`${prefix}/pairs`, { method: "GET" });
  return {
    pairs: Array.isArray(data?.pairs) ? data.pairs : [],
    lastSeq: typeof data?.lastSeq === "number" ? data.lastSeq : 0,
    listingFeeSats:
      typeof data?.listingFeeSats === "number" && data.listingFeeSats > 0
        ? data.listingFeeSats
        : undefined,
    listingFeeAddress:
      typeof data?.listingFeeAddress === "string" && data.listingFeeAddress.trim()
        ? data.listingFeeAddress.trim()
        : undefined,
  };
}

export async function listCustomOrderbookPair(
  network: API.Network,
  payload: {
    tokenCodeHash: string;
    tokenID: string;
    symbol: string;
    decimals: number;
    quoteTokenCodeHash?: string;
    quoteTokenID?: string;
    quoteSymbol?: string;
    quoteDecimals?: number;
    payerAddress?: string;
    rawTx: string;
  }
): Promise<{
  pairKey: string;
  pair?: OrderbookPairSummary;
  paymentTxid: string;
  paidSats: number;
}> {
  const prefix = getOrderbookApiPrefix(network);
  return obRequest(`${prefix}/pairs/list`, {
    method: "POST",
    data: payload,
  });
}

export const DEFAULT_ORDERBOOK_PRECISION = 12;

export async function fetchOrderbookDepth(
  network: API.Network,
  pair: string,
  precision = DEFAULT_ORDERBOOK_PRECISION,
  limit = 30
): Promise<OrderbookDepthSnapshot> {
  const prefix = getOrderbookApiPrefix(network);
  return obRequest<OrderbookDepthSnapshot>(`${prefix}/depth`, {
    method: "GET",
    params: { pair, precision, limit },
  });
}

export async function fetchOrderbookTrades(
  network: API.Network,
  pair: string,
  limit = 50
): Promise<OrderbookTradeRecord[]> {
  const prefix = getOrderbookApiPrefix(network);
  const data = await obRequest<{ pairKey: string; trades: OrderbookTradeRecord[] }>(
    `${prefix}/trades`,
    {
      method: "GET",
      params: { pair, limit },
    }
  );
  return data.trades || [];
}

export async function fetchOrderbookKlines(
  network: API.Network,
  pair: string,
  interval = "15m",
  limit = 120
): Promise<OrderbookKlineBar[]> {
  const prefix = getOrderbookApiPrefix(network);
  const data = await obRequest<{
    pairKey: string;
    interval: string;
    klines: OrderbookKlineBar[];
  }>(`${prefix}/klines`, {
    method: "GET",
    params: { pair, interval, limit },
  });
  return data.klines || [];
}

export async function fetchOrderbookOrders(
  network: API.Network,
  params: {
    address?: string;
    pair?: string;
    side?: "ask" | "bid";
    status?: "open" | "all";
  }
): Promise<OrderbookLiveOrder[]> {
  const prefix = getOrderbookApiPrefix(network);
  const data = await obRequest<{ orders: OrderbookLiveOrder[] }>(`${prefix}/orders`, {
    method: "GET",
    params,
  });
  return data.orders || [];
}

export async function quoteOrderbookTake(
  network: API.Network,
  payload: {
    pairKey: string;
    tokenCodeHash?: string;
    tokenID?: string;
    side: "buy" | "sell";
    targetToken: number;
    maxPriceNum?: number;
    maxPriceDen?: number;
    minPriceNum?: number;
    minPriceDen?: number;
    maxLegs?: number;
  }
): Promise<OrderbookRoutePlan> {
  const prefix = getOrderbookApiPrefix(network);
  return obRequest<OrderbookRoutePlan>(`${prefix}/take/quote`, {
    method: "POST",
    data: payload,
  });
}

export async function prepareOrderbookPlace(
  network: API.Network,
  payload: {
    side: "ask" | "bid" | "token";
    makerAddress: string;
    tokenCodeHash?: string;
    tokenID?: string;
    tokenAmount?: string;
    spendSats?: string;
    sellTokenCodeHash?: string;
    sellTokenID?: string;
    buyTokenCodeHash?: string;
    buyTokenID?: string;
    sellAmount?: string;
    priceNum: string;
    priceDen: string;
    minFillAmount: string;
    feeBps?: number;
    feeAddress?: string;
    saltHex?: string;
    feeRate?: number;
  }
): Promise<OrderbookPrepareResult> {
  const prefix = getOrderbookApiPrefix(network);
  return obRequest<OrderbookPrepareResult>(`${prefix}/place/prepare`, {
    method: "POST",
    data: payload,
  });
}

export async function prepareOrderbookTake(
  network: API.Network,
  payload: {
    takerAddress: string;
    pairKey: string;
    tokenCodeHash: string;
    tokenID: string;
    side: "buy" | "sell";
    targetToken: number;
    maxPriceNum?: number;
    maxPriceDen?: number;
    minPriceNum?: number;
    minPriceDen?: number;
    maxLegs?: number;
    feeRate?: number;
  }
): Promise<OrderbookPrepareResult> {
  const prefix = getOrderbookApiPrefix(network);
  return obRequest<OrderbookPrepareResult>(`${prefix}/take/prepare`, {
    method: "POST",
    data: payload,
  });
}

export async function prepareOrderbookCancel(
  network: API.Network,
  payload: {
    makerAddress: string;
    side: "ask" | "bid" | "token";
    orderTxid: string;
    orderVout: number;
    tokenTxid?: string;
    tokenVout?: number;
    feeRate?: number;
  }
): Promise<OrderbookPrepareResult> {
  const prefix = getOrderbookApiPrefix(network);
  return obRequest<OrderbookPrepareResult>(`${prefix}/cancel/prepare`, {
    method: "POST",
    data: payload,
  });
}

export interface OrderbookRefundableFiller {
  kind: "bid_filler" | "token_filler";
  fillerTxid: string;
  fillerVout: number;
  fillerSatoshis: number;
  tokenTxid: string;
  tokenVout: number;
  tokenCodeHash: string;
  tokenID: string;
  tokenSymbol: string;
  tokenDecimals: number;
  tokenAmount: string;
  time: number;
}

export async function fetchOrderbookRefundableFillers(
  network: API.Network,
  address: string,
  limit = 80
): Promise<OrderbookRefundableFiller[]> {
  const prefix = getOrderbookApiPrefix(network);
  const data = await obRequest<{
    address: string;
    items: OrderbookRefundableFiller[];
  }>(`${prefix}/refund/list`, {
    method: "GET",
    params: { address, limit },
  });
  return Array.isArray(data?.items) ? data.items : [];
}

export async function prepareOrderbookRefund(
  network: API.Network,
  payload: {
    takerAddress: string;
    items: Array<{
      kind?: "bid_filler" | "token_filler";
      fillerTxid: string;
      fillerVout: number;
      tokenTxid: string;
      tokenVout: number;
    }>;
    feeRate?: number;
  }
): Promise<OrderbookPrepareResult> {
  const prefix = getOrderbookApiPrefix(network);
  return obRequest<OrderbookPrepareResult>(`${prefix}/refund/prepare`, {
    method: "POST",
    data: payload,
  });
}

export async function submitOrderbookFinalize(
  network: API.Network,
  kind: "place" | "take" | "cancel" | "refund",
  payload: {
    draftId: string;
    signatures: OrderbookUserSignatureInput[];
    broadcast?: boolean;
  }
): Promise<OrderbookFinalizeResult> {
  const prefix = getOrderbookApiPrefix(network);
  return obRequest<OrderbookFinalizeResult>(`${prefix}/${kind}/submit`, {
    method: "POST",
    data: {
      draftId: payload.draftId,
      signatures: payload.signatures,
      broadcast: payload.broadcast ?? true,
    },
  });
}

/**
 * Call Metalet's non-custodial MVC signTransaction API for one input.
 * Uses `scriptHex` (never `scryptHex`) and returns DER+sighash hex + compressed pubkey.
 */
export async function signOrderbookInputWithMetalet(
  req: OrderbookSignRequestItem
): Promise<OrderbookUserSignatureInput> {
  const wallet = (window as any).metaidwallet;
  if (!wallet || typeof wallet.signTransaction !== "function") {
    throw new Error(
      "Metalet wallet extension with MVC signTransaction support is required."
    );
  }
  const res = await wallet.signTransaction({
    transaction: {
      txHex: req.txHex,
      scriptHex: req.scriptHex,
      inputIndex: req.inputIndex,
      satoshis: req.satoshis,
      sigtype: req.sigtype ?? 0x41,
    },
  });
  if (!res || res.status === "canceled" || res.error) {
    throw new Error(res?.error || "User cancelled signature in Metalet");
  }
  const sigObj = res.signature || res;
  if (!sigObj || !sigObj.sig || !sigObj.publicKey) {
    throw new Error("Metalet returned an invalid signature payload");
  }
  return {
    txIndex: req.txIndex,
    inputIndex: req.inputIndex,
    sig: sigObj.sig,
    publicKey: sigObj.publicKey,
  };
}

export interface MetaletTokenBalanceItem {
  codeHash: string;
  tokenID: string;
  symbol: string;
  decimals: number;
  balanceRaw: bigint;
}

/**
 * Query Metalet MVC SPACE & FT token balances directly from the browser wallet if available.
 */
export async function fetchMetaletMvcBalances(): Promise<{
  spaceSats: bigint;
  tokensByPairKey: Record<string, bigint>;
  tokenList: MetaletTokenBalanceItem[];
}> {
  const wallet = (window as any).metaidwallet;
  let spaceSats = BigInt(0);
  const tokensByPairKey: Record<string, bigint> = {};
  const tokenList: MetaletTokenBalanceItem[] = [];
  if (!wallet) return { spaceSats, tokensByPairKey, tokenList };

  try {
    if (typeof wallet.getBalance === "function") {
      const bal = await wallet.getBalance();
      const total = Number(bal?.total ?? bal?.confirmed ?? 0);
      if (Number.isFinite(total) && total > 0) {
        spaceSats = BigInt(Math.round(total));
      }
    }
  } catch {
    // ignore wallet balance fetch errors
  }

  try {
    if (wallet.token && typeof wallet.token.getBalance === "function") {
      const list = await wallet.token.getBalance();
      if (Array.isArray(list)) {
        for (const item of list) {
          const ch = String(item?.codeHash || "").toLowerCase();
          const tid = String(item?.genesis || item?.tokenID || "").toLowerCase();
          if (!ch || !tid) continue;
          const confirmed = BigInt(item?.confirmedString || item?.confirmed || 0);
          const unconfirmed = BigInt(item?.unconfirmedString || item?.unconfirmed || 0);
          const sum = confirmed + unconfirmed;
          const bal = sum > BigInt(0) ? sum : BigInt(0);
          tokensByPairKey[`${ch}:${tid}`] = bal;
          tokenList.push({
            codeHash: ch,
            tokenID: tid,
            symbol: String(item?.symbol || item?.name || tid.slice(0, 6)).toUpperCase(),
            decimals: Number.isFinite(Number(item?.decimal)) ? Number(item.decimal) : 8,
            balanceRaw: bal,
          });
        }
      }
    }
  } catch {
    // ignore token balance fetch errors
  }

  return { spaceSats, tokensByPairKey, tokenList };
}
