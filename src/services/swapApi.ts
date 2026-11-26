import { request } from "umi";

export interface SwapTokenMeta {
  symbol: string;
  name: string;
  decimals: number;
  codeHash?: string;
  genesis?: string;
  tokenID?: string;
  sensibleID?: string;
}

export type SwapPoolType = "space-token" | "token-token";

export interface SwapPoolView {
  poolId: string;
  pairName: string;
  poolType?: SwapPoolType;
  verified: boolean;
  token1: SwapTokenMeta;
  token2: SwapTokenMeta;
  lpToken: SwapTokenMeta;
  swapCodeHash: string;
  swapContractID: string;
  poolTxid: string;
  poolVout: number;
  poolTokenVout: number;
  poolToken2Vout?: number;
  lpGenesisTxid: string;
  lpGenesisVout: number;
  r1: string;
  r2: string;
  lp: string;
  feeRateBps: number;
  projFeeRateBps: number;
  minProjFee: string;
  spotPriceTokenPerSpace?: string;
  updatedAt?: string;
}

export interface SwapQuoteData {
  direction?: "mvcToToken" | "tokenToMvc";
  amountIn?: string;
  amountOut?: string;
  minAmountOut?: string;
  slippageBps?: number;
  projFee?: string;
  lpFee?: string;
  feeRateBps?: number;
  priceImpactBps?: number;
  spotPriceTokenPerSpace?: string;
  executionPriceTokenPerSpace?: string;
  // addLiquidity
  mvcAddAmount?: string;
  tokenAddAmount?: string;
  minTokenRequired?: string;
  maxTokenAllowed?: string;
  lpMinted?: string;
  shareOfPoolBps?: number;
  // removeLiquidity
  lpBurnAmount?: string;
  mvcOut?: string;
  tokenOut?: string;
  shareRemovedBps?: number;
  reservesBefore?: { r1: string; r2: string; lp: string };
  reservesAfter?: { r1: string; r2: string; lp: string };
}

export interface SwapPositionItem {
  poolId: string;
  pairName: string;
  poolType?: SwapPoolType;
  lpTokenID: string;
  lpBalance: string;
  lpUtxoCount: number;
  largestLpUtxo: string;
  shareBps: number;
  underlyingMvc: string;
  underlyingToken: string;
  poolReserves: { r1: string; r2: string; lp: string };
}

export interface SwapPositionsData {
  address: string;
  spaceBalance: string;
  spaceUtxoCount: number;
  tokenBalances: Record<
    string,
    { balance: string; utxoCount: number; largestUtxo: string }
  >;
  positions: SwapPositionItem[];
}

export interface SwapTxRecord {
  txid: string;
  prepTxid?: string;
  depositTxid?: string;
  deposit2Txid?: string;
  poolId: string;
  pairName: string;
  operation: SwapOperation;
  userAddress: string;
  status: string;
  details?: Record<string, string | number>;
  reservesAfter?: { r1: string; r2: string; lp: string };
  createdAt: string;
}

export type SwapOperation =
  | "swapMvcToToken"
  | "swapTokenToMvc"
  | "swapToken1ToToken2"
  | "swapToken2ToToken1"
  | "addLiquidity"
  | "removeLiquidity";

export interface SwapSignRequest {
  txHex: string;
  scriptHex: string;
  inputIndex: number;
  satoshis: number;
  sigtype: number;
  message?: string;
}

export interface SwapSessionStep {
  sessionId: string;
  poolId: string;
  operation: SwapOperation;
  status: "awaiting_signature" | "completed" | "failed" | "cancelled";
  stepIndex: number;
  signRequest?: SwapSignRequest;
  quote?: SwapQuoteData;
  result?: {
    prepTxid: string;
    depositTxid?: string;
    deposit2Txid?: string;
    execTxid: string;
    execSizeBytes: number;
    execFee: number;
    details: Record<string, string | number>;
    newPoolState: {
      poolTxid: string;
      poolVout: number;
      poolTokenVout: number;
      poolToken2Vout?: number;
      lpGenesisTxid: string;
      lpGenesisVout: number;
      r1: string;
      r2: string;
      lp: string;
    };
    broadcasted: boolean;
  };
  error?: string;
}

interface SwapApiEnvelope<T> {
  code: number;
  message: string;
  data: T;
}

export function getSwapApiPrefix(network: API.Network): string {
  const winBase = (window as any).METAID_SWAP_API_BASE as string | undefined;
  const envBase = process.env.METAID_SWAP_API_BASE as string | undefined;
  const custom = (winBase || envBase || "").replace(/\/+$/, "");
  if (custom) {
    // Allow pointing directly to swap-service (/internal/swap) or Go proxy (/api/v1/swap)
    if (custom.endsWith("/internal/swap") || custom.endsWith("/api/v1/swap")) {
      return custom;
    }
    return `${custom}/api/v1/swap`;
  }
  const host =
    network === "testnet"
      ? "https://api.metaid.market/api-market-testnet"
      : "https://api.metaid.market/api-market";
  return `${host}/api/v1/swap`;
}

function unwrap<T>(res: SwapApiEnvelope<T>): T {
  if (!res || typeof res.code !== "number") {
    throw new Error("Invalid response from Swap API");
  }
  if (res.code !== 0) {
    throw new Error(res.message || `Swap API error (code ${res.code})`);
  }
  return res.data;
}

export async function fetchSwapPools(
  network: API.Network,
  refresh = false
): Promise<SwapPoolView[]> {
  const prefix = getSwapApiPrefix(network);
  const res = await request<SwapApiEnvelope<{ pools: SwapPoolView[] }>>(
    `${prefix}/pools`,
    {
      method: "GET",
      params: refresh ? { refresh: "1" } : undefined,
    }
  );
  return unwrap(res).pools || [];
}

export async function fetchSwapPoolDetail(
  network: API.Network,
  poolId: string,
  refresh = false
): Promise<{ pool: SwapPoolView; queueDepth: number }> {
  const prefix = getSwapApiPrefix(network);
  const res = await request<
    SwapApiEnvelope<{ pool: SwapPoolView; queueDepth: number }>
  >(`${prefix}/pools/${encodeURIComponent(poolId)}`, {
    method: "GET",
    params: refresh ? { refresh: "1" } : undefined,
  });
  return unwrap(res);
}

export async function fetchSwapQuote(
  network: API.Network,
  body: {
    poolId: string;
    operation: SwapOperation;
    amountIn?: string;
    slippageBps?: number;
    mvcAddAmount?: string;
    tokenAddAmount?: string;
    token1AddAmount?: string;
    token2AddAmount?: string;
    lpBurnAmount?: string;
  }
): Promise<SwapQuoteData> {
  const prefix = getSwapApiPrefix(network);
  const res = await request<SwapApiEnvelope<SwapQuoteData>>(`${prefix}/quote`, {
    method: "POST",
    data: body,
  });
  return unwrap(res);
}

export async function fetchSwapPositions(
  network: API.Network,
  address: string
): Promise<SwapPositionsData> {
  const prefix = getSwapApiPrefix(network);
  const res = await request<SwapApiEnvelope<SwapPositionsData>>(
    `${prefix}/positions`,
    {
      method: "GET",
      params: { address },
    }
  );
  return unwrap(res);
}

export async function fetchSwapHistory(
  network: API.Network,
  params?: { address?: string; poolId?: string; limit?: number }
): Promise<SwapTxRecord[]> {
  const prefix = getSwapApiPrefix(network);
  const res = await request<SwapApiEnvelope<{ list: SwapTxRecord[] }>>(
    `${prefix}/history`,
    {
      method: "GET",
      params,
    }
  );
  return unwrap(res).list || [];
}

export async function startSwapSession(
  network: API.Network,
  payload: {
    poolId: string;
    operation: SwapOperation;
    userAddress: string;
    amountIn?: string;
    slippageBps?: number;
    minAmountOut?: string;
    mvcAddAmount?: string;
    tokenAddAmount?: string;
    token1AddAmount?: string;
    token2AddAmount?: string;
    lpBurnAmount?: string;
    broadcast?: boolean;
  }
): Promise<SwapSessionStep> {
  const prefix = getSwapApiPrefix(network);
  const res = await request<SwapApiEnvelope<SwapSessionStep>>(
    `${prefix}/session/start`,
    {
      method: "POST",
      data: payload,
    }
  );
  return unwrap(res);
}

export async function submitSwapSignature(
  network: API.Network,
  sessionId: string,
  signature: {
    publicKey: string;
    r: string;
    s: string;
    sig: string;
    sigtype: number;
    txid: string;
  }
): Promise<SwapSessionStep> {
  const prefix = getSwapApiPrefix(network);
  const res = await request<SwapApiEnvelope<SwapSessionStep>>(
    `${prefix}/session/${encodeURIComponent(sessionId)}/sign`,
    {
      method: "POST",
      data: { signature },
    }
  );
  return unwrap(res);
}

export async function cancelSwapSession(
  network: API.Network,
  sessionId: string
): Promise<void> {
  const prefix = getSwapApiPrefix(network);
  await request(`${prefix}/session/${encodeURIComponent(sessionId)}/cancel`, {
    method: "POST",
  }).catch(() => undefined);
}

/**
 * Call Metalet's non-custodial MVC signTransaction API for a single input.
 * Uses `scriptHex` (NEVER `scryptHex`) and `returnsTransaction=false` semantics
 * verified on MVC mainnet during Phase 0.
 */
export async function signWithMetaletMvc(req: SwapSignRequest): Promise<{
  publicKey: string;
  r: string;
  s: string;
  sig: string;
  sigtype: number;
  txid: string;
}> {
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
  if (!res.signature || !res.signature.sig) {
    throw new Error("Metalet returned an invalid signature payload");
  }
  return res.signature;
}
