import { request } from "umi";
import { signOrderbookInputWithMetalet } from "@/services/orderbookApi";

export interface NftCurrency {
  key: string;
  symbol: string;
  kind?: "space" | "ft";
  codeHash?: string;
  tokenId?: string;
  tokenID?: string;
  decimals: number;
  iconUrl?: string;
  enabled?: number;
  sortOrder?: number;
}

export interface NftConfig {
  feeBps: number;
  feeMinUnits: string;
}

export interface NftCollection {
  id?: number;
  codeHash: string;
  genesis: string;
  name: string;
  description?: string;
  avatarUrl?: string;
  bannerUrl?: string;
  bannerMobileUrl?: string;
  sortOrder?: number;
  visible?: number | boolean;
  allowedCurrencies?: string | string[];
  supplyOverride?: number;
  previewImages?: string[];
  stats?: NftCollectionStats;
}

export interface NftCollectionStats {
  listedCount?: number;
  floors?: Record<string, string>;
  supply?: number;
  volume24h?: Record<string, string>;
  sales24h?: Record<string, number>;
}

export interface NftBanner {
  id?: number;
  title?: string;
  subtitle?: string;
  imageUrl?: string;
  mobileImageUrl?: string;
  linkUrl?: string;
  sortOrder?: number;
  visible?: number | boolean;
  startAt?: number;
  endAt?: number;
}

export interface NftListing {
  outpoint: string;
  txid: string;
  vout: number;
  kind: "space" | "ft";
  codeHash: string;
  genesis: string;
  tokenIndex: number;
  seller: string;
  contractAddress: string;
  currency: NftCurrency;
  price: string;
  buyerFee: string;
  total: string;
  name?: string;
  imageUrl?: string;
  confirmed?: boolean;
  locked?: boolean;
  height?: number;
}

export interface NftTrade {
  outpoint?: string;
  kind: "sale" | "cancel";
  codeHash?: string;
  genesis?: string;
  tokenIndex: number;
  currencyKey?: string;
  currency?: NftCurrency;
  price: string;
  fee?: string;
  seller?: string;
  buyer?: string;
  txid?: string;
  source?: string;
  createdAt?: number;
  name?: string;
  imageUrl?: string;
}

export interface NftOwnedItem {
  codeHash: string;
  genesis: string;
  tokenIndex: number;
  name?: string;
  imageUrl?: string;
  txid?: string;
  vout?: number;
  address?: string;
}

export interface NftDeposit {
  buyer?: string;
  listingOutpoint?: string;
  contractTxid: string;
  contractVout: number;
  tokenTxid: string;
  tokenVout: number;
  currencyKey?: string;
  amount?: string;
  status?: string;
  settleTxid?: string;
  refundTxid?: string;
}

export interface NftSignRequestItem {
  txIndex: number;
  inputIndex: number;
  txHex: string;
  scriptHex: string;
  satoshis: number;
  sigtype?: number;
  address?: string;
  kind?: string;
  message?: string;
}

export interface NftDraftResult {
  draftId: string;
  action?: string;
  status: "awaiting_signature" | "completed" | "failed";
  step?: number;
  totalSteps?: number;
  txids?: string[];
  txHexes?: string[];
  verified?: boolean;
  broadcasted?: boolean;
  error?: string;
  result?: any;
  signRequests?: NftSignRequestItem[];
}

interface Envelope<T> {
  code: number;
  message?: string;
  data: T;
}

export function getNftApiPrefix(network: API.Network): string {
  const custom = (
    (window as any).NFT_API_BASE ||
    process.env.NFT_API_BASE ||
    ""
  ).replace(/\/+$/, "");
  if (custom) {
    return custom.endsWith("/api/v1/nft") ? custom : `${custom}/api/v1/nft`;
  }
  const host =
    network === "testnet"
      ? "https://api.metaid.market/api-market-testnet"
      : "https://api.metaid.market/api-market";
  return `${host}/api/v1/nft`;
}

function extractMessage(err: any): string {
  return String(
    err?.response?.data?.message ||
      err?.data?.message ||
      err?.info?.message ||
      err?.message ||
      "NFT market request failed",
  );
}

function attachErrorDetails(err: any, out: Error): Error {
  const data = err?.response?.data || err?.data;
  if (data?.fundingShortfall)
    (out as any).fundingShortfall = data.fundingShortfall;
  if (err?.response?.status) (out as any).httpStatus = err.response.status;
  else if (data?.code) (out as any).httpStatus = data.code;
  return out;
}

function unwrap<T>(res: Envelope<T>): T {
  if (!res || typeof res.code !== "number")
    throw new Error("Invalid response from NFT market API");
  if (res.code !== 0) {
    const e = new Error(
      res.message || `NFT market API error (code ${res.code})`,
    );
    (e as any).httpStatus = res.code;
    throw e;
  }
  return res.data;
}

async function nftRequest<T>(
  path: string,
  options: Record<string, any> = {},
  adminKey?: string,
): Promise<T> {
  try {
    const res = await request<Envelope<T>>(path, {
      skipErrorHandler: true,
      ...options,
      headers: {
        ...(options.headers || {}),
        ...(adminKey ? { Authorization: `Bearer ${adminKey}` } : {}),
      },
    });
    return unwrap(res);
  } catch (err: any) {
    if (err?.response?.data && typeof err.response.data.code === "number") {
      const e = new Error(extractMessage(err));
      throw attachErrorDetails(err, e);
    }
    throw attachErrorDetails(err, new Error(extractMessage(err)));
  }
}

const api = (network: API.Network, path: string) =>
  `${getNftApiPrefix(network)}${path}`;

export async function fetchNftHome(network: API.Network) {
  return nftRequest<{ banners: NftBanner[]; collections: NftCollection[] }>(
    api(network, "/home"),
  );
}

export async function fetchNftCollection(
  network: API.Network,
  genesis: string,
) {
  return nftRequest<NftCollection>(api(network, `/collections/${genesis}`));
}

export async function fetchNftListings(
  network: API.Network,
  params: Record<string, any>,
) {
  return nftRequest<{
    items: NftListing[];
    total: number;
    nextCursor?: string;
  }>(api(network, "/listings"), { params });
}

export type NftProfile = {
  address: string;
  name?: string;
  avatar?: string;
  metaid?: string;
};

export type NftItemDetail = {
  genesis?: string;
  codeHash?: string;
  tokenIndex?: number;
  name?: string;
  imageUrl?: string;
  icon?: string;
  description?: string;
  website?: string;
  issuerName?: string;
  nftId?: string;
  metaOutputIndex?: number;
  sensibleId?: string;
  tokenSupply?: number;
  chain?: string;
  format?: string;
  owner?: NftProfile | null;
  issuer?: NftProfile | null;
  listing?: NftListing;
  trades?: NftTrade[];
};

export async function fetchNftItem(
  network: API.Network,
  genesis: string,
  tokenIndex: number | string,
) {
  return nftRequest<NftItemDetail>(api(network, `/items/${genesis}/${tokenIndex}`));
}

export async function fetchNftWallet(
  network: API.Network,
  address: string,
  genesis?: string,
) {
  return nftRequest<{
    owned: NftOwnedItem[];
    listings: NftListing[];
    deposits: NftDeposit[];
  }>(api(network, "/wallet"), { params: { address, genesis } });
}

export async function fetchNftActivity(
  network: API.Network,
  genesis?: string,
  size = 30,
) {
  return nftRequest<{ trades?: NftTrade[]; items?: NftTrade[] } | NftTrade[]>(
    api(network, "/activity"),
    { params: { genesis, size } },
  );
}

export async function fetchNftConfig(network: API.Network) {
  return nftRequest<NftConfig>(api(network, "/config"));
}

export async function fetchNftCurrencies(network: API.Network) {
  const data = await nftRequest<NftCurrency[] | { items?: NftCurrency[] }>(
    api(network, "/currencies"),
  );
  return Array.isArray(data) ? data : data.currencies || data.items || [];
}

export async function prepareNft(
  network: API.Network,
  action: "list" | "buy" | "cancel" | "refund",
  body: any,
) {
  return nftRequest<NftDraftResult>(api(network, `/${action}/prepare`), {
    method: "POST",
    data: body,
  });
}

export async function finalizeNft(
  network: API.Network,
  body: { draftId: string; signatures: any[] },
) {
  return nftRequest<NftDraftResult>(api(network, "/finalize"), {
    method: "POST",
    data: body,
  });
}

export interface NftRunCallbacks {
  onStep?: (state: {
    step?: number;
    totalSteps?: number;
    signedInputs: number;
    totalInputs: number;
    stage: string;
  }) => void;
}

export async function runNftDraft(
  network: API.Network,
  action: "list" | "buy" | "cancel" | "refund",
  body: any,
  callbacks: NftRunCallbacks = {},
): Promise<NftDraftResult> {
  let draft = await prepareNft(network, action, body);
  let reqs = draft.signRequests || [];
  while (true) {
    callbacks.onStep?.({
      step: draft.step || 1,
      totalSteps: draft.totalSteps || 1,
      signedInputs: 0,
      totalInputs: reqs.length,
      stage: "signing",
    });
    const signatures = [];
    for (let i = 0; i < reqs.length; i += 1) {
      signatures.push(await signOrderbookInputWithMetalet(reqs[i] as any));
      callbacks.onStep?.({
        step: draft.step || 1,
        totalSteps: draft.totalSteps || 1,
        signedInputs: i + 1,
        totalInputs: reqs.length,
        stage: "signing",
      });
    }
    callbacks.onStep?.({
      step: draft.step,
      totalSteps: draft.totalSteps,
      signedInputs: reqs.length,
      totalInputs: reqs.length,
      stage: "finalizing",
    });
    const fin = await finalizeNft(network, {
      draftId: draft.draftId,
      signatures,
    });
    if (fin.status === "awaiting_signature" && fin.signRequests?.length) {
      draft = fin;
      reqs = fin.signRequests;
      continue;
    }
    return fin;
  }
}

/* Admin API */
export async function adminGet<T>(
  network: API.Network,
  path: string,
  key: string,
) {
  return nftRequest<T>(`${getNftApiPrefix(network)}/admin${path}`, {}, key);
}
export async function adminPost<T>(
  network: API.Network,
  path: string,
  key: string,
  data: any,
) {
  return nftRequest<T>(
    `${getNftApiPrefix(network)}/admin${path}`,
    { method: "POST", data },
    key,
  );
}
