import { request } from "umi";

export interface BridgeAssetItem {
  id: number;
  network: "BTC" | "MRC20";
  originName: string;
  originSymbol: string;
  originTokenId: string;
  originMetaData?: string;
  targetName: string;
  targetSymbol: string;
  targetTokenId: string;
  targetTokenCodeHash: string;
  targetTokenGenesis: string;
  decimals: number;
  trimDecimals: number;
  isEnableMint?: boolean;
  isEnableRedeem?: boolean;
  mintPausedMessage?: string;
  icon?: string;
  haveGenesisPermission?: boolean;
}

export interface BridgeAssetsData {
  assetList: BridgeAssetItem[];
  feeBtc?: number;
  feeMvc?: number;
  amountLimitMinimum?: string | number;
  amountLimitMaximum?: string | number;
  confirmSequence?: number[][];
  mintPaused?: boolean;
  mintPausedMessage?: string;
}

export interface BridgeFeeQuoteData {
  network: "BTC" | "MRC20";
  direction: "mint" | "redeem";
  btcFeeRate: number;
  mvcFeeRate?: number;
  btcServiceFeeSats: number;
  mvcServiceFeeSats: number;
  btcBridgeMinerFeeSats?: number;
  mvcBridgeMinerFeeSats?: number;
  btcPayoutVSize?: number;
  btcPostageSats?: number;
  btcOrderFeeOutputSats?: number;
  mvcOrderFeeOutputSats?: number;
  safetyMultiplier?: number;
  serviceFeeMultiplier?: number;
  minCleanBtcFeeSats?: number;
  maxSingleMintAmount?: string;
  hotVaultReplenishingMessage?: string;
  _originTokenId?: string;
}

export interface BridgeTxOrder {
  orderId: string;
  orderType?: string;
  originTokenId: string;
  originSymbol?: string;
  targetSymbol?: string;
  originNetwork?: string;
  targetNetwork?: string;
  amount: string;
  receiveAmount?: string;
  status: string;
  originTxid?: string;
  targetTxid?: string;
  createTime?: number;
  updateTime?: number;
  confirmations?: number;
  requiredConfirmations?: number;
  fromAddress?: string;
  toAddress?: string;
  decimals?: number;
  trimDecimals?: number;
}

export interface BridgeOrderStatusData {
  orderId: string;
  type: "mint_btc" | "mint_mrc20" | "redeem_btc" | "redeem_mrc20";
  status: string;
  stage?: string;
  stageLabel?: string;
  originTxid?: string;
  targetTxid?: string;
  amount?: string;
  confirmations?: number;
  requiredConfirmations?: number;
  updatedAt?: number;
}

export interface BridgeSafeUtxo {
  txId: string;
  txid?: string;
  vout: number;
  outputIndex?: number;
  satoshis: number;
  satoshi?: number;
  value?: number;
  confirmed?: boolean;
  rawTx?: string;
}

export interface BridgeMrc20BalItem {
  mrc20Id: string;
  tick: string;
  balance: string;
  unconfirmedBalance?: string;
  decimals: number;
}

export interface BridgeEnvelope<T> {
  code?: number;
  success?: boolean;
  msg?: string;
  message?: string;
  data: T;
}

export function getBridgeApiPrefix(network: API.Network): string {
  const winBase =
    typeof window !== "undefined"
      ? ((window as any).METAID_BRIDGE_API_BASE as string | undefined)
      : undefined;
  const envBase = process.env.METAID_BRIDGE_API_BASE as string | undefined;
  const custom = (winBase || envBase || "").trim().replace(/\/+$/, "");
  if (custom) {
    if (custom.endsWith("/api/v1/bridge")) {
      return custom;
    }
    return `${custom}/api/v1/bridge`;
  }
  const host =
    network === "testnet"
      ? "https://api.metaid.market/api-market-testnet"
      : "https://api.metaid.market/api-market";
  return `${host}/api/v1/bridge`;
}

export function normalizeBridgeAsset(item: BridgeAssetItem): BridgeAssetItem {
  const copy = { ...item };
  copy.originName = copy.originName || copy.originSymbol;
  copy.targetName = copy.targetName || copy.targetSymbol;
  if (copy.network === "BTC") {
    // Prefer displaying MBTC (Mapped Bitcoin) on metaid.market/bridge
    copy.originSymbol = copy.originSymbol || "BTC";
    copy.targetSymbol = copy.targetSymbol || "MBTC";
    copy.targetName =
      copy.targetSymbol.toUpperCase() === "MBTC"
        ? "Mapped Bitcoin"
        : copy.targetName;
  }
  return copy;
}

export async function fetchBridgeAssets(
  network: API.Network
): Promise<BridgeEnvelope<BridgeAssetsData>> {
  return request(`${getBridgeApiPrefix(network)}/assetList`, {
    method: "GET",
  });
}

export async function fetchBridgeFeeQuote(
  network: API.Network,
  params: {
    network: "BTC" | "MRC20";
    direction: "mint" | "redeem";
    originTokenId?: string;
    btcFeeRate?: number;
  }
): Promise<BridgeEnvelope<BridgeFeeQuoteData>> {
  return request(`${getBridgeApiPrefix(network)}/feeQuote`, {
    method: "GET",
    params,
  });
}

export async function fetchBridgeOrderStatus(
  network: API.Network,
  params: { orderId?: string; txid?: string }
): Promise<BridgeEnvelope<BridgeOrderStatusData>> {
  return request(`${getBridgeApiPrefix(network)}/orderStatus`, {
    method: "GET",
    params,
  });
}

export async function fetchBridgeTransactionsByAddress(
  network: API.Network,
  params: {
    address: string;
    page?: number;
    pageSize?: number;
  }
): Promise<BridgeEnvelope<{ list?: BridgeTxOrder[]; orders?: BridgeTxOrder[]; total?: number }>> {
  return request(`${getBridgeApiPrefix(network)}/queryTransactionsByAddress`, {
    method: "GET",
    params: {
      page: 1,
      pageSize: 30,
      ...params,
    },
  });
}

export async function fetchBridgeSafeBtcUtxos(
  network: API.Network,
  address: string,
  unconfirmed = true
): Promise<BridgeEnvelope<{ list: BridgeSafeUtxo[]; totalSats?: number }>> {
  return request(`${getBridgeApiPrefix(network)}/btc/address/utxo`, {
    method: "GET",
    params: { address, unconfirmed: unconfirmed ? "1" : "0" },
  });
}

export async function fetchBridgeMrc20Balances(
  network: API.Network,
  address: string
): Promise<BridgeEnvelope<{ list: BridgeMrc20BalItem[] }>> {
  return request(`${getBridgeApiPrefix(network)}/mrc20/address/balance-list`, {
    method: "GET",
    params: { address, cursor: 0, size: 100 },
  });
}

export async function fetchBridgeBtcRecommendedFees(
  network: API.Network
): Promise<BridgeEnvelope<{ fastestFee?: number; halfHourFee?: number; hourFee?: number; economyFee?: number }>> {
  return request(`${getBridgeApiPrefix(network)}/btc/fee/recommended`, {
    method: "GET",
  });
}

export async function createPrepayOrderMintBtc(
  network: API.Network,
  data: Record<string, any>
): Promise<BridgeEnvelope<any>> {
  return request(`${getBridgeApiPrefix(network)}/createPrepayOrderMintBtc`, {
    method: "POST",
    data,
  });
}

export async function submitPrepayOrderMintBtc(
  network: API.Network,
  data: { orderId: string; txHex: string }
): Promise<BridgeEnvelope<any>> {
  return request(`${getBridgeApiPrefix(network)}/submitPrepayOrderMintBtc`, {
    method: "POST",
    data,
  });
}

export async function createPrepayOrderMintMrc20(
  network: API.Network,
  data: Record<string, any>
): Promise<BridgeEnvelope<any>> {
  return request(`${getBridgeApiPrefix(network)}/createPrepayOrderMintMrc20`, {
    method: "POST",
    data,
  });
}

export async function submitPrepayOrderMintMrc20(
  network: API.Network,
  data: { orderId: string; txHexList: string[] }
): Promise<BridgeEnvelope<any>> {
  return request(`${getBridgeApiPrefix(network)}/submitPrepayOrderMintMrc20`, {
    method: "POST",
    data,
  });
}

export async function createPrepayOrderRedeemBtc(
  network: API.Network,
  data: Record<string, any>
): Promise<BridgeEnvelope<any>> {
  return request(`${getBridgeApiPrefix(network)}/createPrepayOrderRedeemBtc`, {
    method: "POST",
    data,
  });
}

export async function submitPrepayOrderRedeemBtc(
  network: API.Network,
  data: {
    orderId: string;
    txid: string;
    txHexList: string[];
    mvcFeeTxHex?: string;
    btcFeeTxHex?: string;
  }
): Promise<BridgeEnvelope<any>> {
  return request(`${getBridgeApiPrefix(network)}/submitPrepayOrderRedeemBtc`, {
    method: "POST",
    data,
  });
}

export async function createPrepayOrderRedeemMrc20(
  network: API.Network,
  data: Record<string, any>
): Promise<BridgeEnvelope<any>> {
  return request(`${getBridgeApiPrefix(network)}/createPrepayOrderRedeemMrc20`, {
    method: "POST",
    data,
  });
}

export async function submitPrepayOrderRedeemMrc20(
  network: API.Network,
  data: {
    orderId: string;
    txid: string;
    txHexList: string[];
    mvcFeeTxHex?: string;
    btcFeeTxHex?: string;
  }
): Promise<BridgeEnvelope<any>> {
  return request(`${getBridgeApiPrefix(network)}/submitPrepayOrderRedeemMrc20`, {
    method: "POST",
    data,
  });
}
