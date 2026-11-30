import Decimal from "decimal.js";
import BigNumber from "bignumber.js";
import {
  initEccLib,
  networks,
  payments,
  Psbt,
  Transaction,
  address as addressLib,
} from "bitcoinjs-lib";
import * as ecc from "@bitcoin-js/tiny-secp256k1-asmjs";
import mempoolJS from "@mempool/mempool.js";
import {
  BridgeAssetItem,
  BridgeAssetsData,
  BridgeFeeQuoteData,
  BridgeSafeUtxo,
  createPrepayOrderMintBtc,
  createPrepayOrderMintMrc20,
  createPrepayOrderRedeemBtc,
  createPrepayOrderRedeemMrc20,
  fetchBridgeSafeBtcUtxos,
  submitPrepayOrderMintBtc,
  submitPrepayOrderMintMrc20,
  submitPrepayOrderRedeemBtc,
  submitPrepayOrderRedeemMrc20,
} from "@/services/bridgeApi";

export type SupportBridgeBtcAddressType = "P2TR" | "P2WPKH" | "P2PKH";
export const SUPPORTED_BRIDGE_BTC_ADDRESS_TYPES: SupportBridgeBtcAddressType[] = [
  "P2TR",
  "P2WPKH",
  "P2PKH",
];

const SIGHASH_ALL = 0x01;
const DUST_SIZE = 546;
const TX_EMPTY_SIZE = 4 + 1 + 1 + 4;
const TX_INPUT_BASE = 32 + 4 + 1 + 4;
const TX_INPUT_PUBKEYHASH = 107;
const TX_INPUT_SEGWIT = 27;
const TX_INPUT_TAPROOT = 17;
const TX_OUTPUT_BASE = 8 + 1;
const TX_OUTPUT_PUBKEYHASH = 25;
const TX_OUTPUT_SCRIPTHASH = 23;
const TX_OUTPUT_SEGWIT = 22;
const TX_OUTPUT_SEGWIT_SCRIPTHASH = 34;

export interface FeeBreakdownItem {
  label: string;
  value: string;
  sub?: string;
}

export interface ScenarioFeeBreakdown {
  btcRate: number;
  btcServiceFeeSats: number;
  mvcServiceFeeSats: number;
  serviceFeeText: string;
  serviceFeeTooltip: string;
  estMinerBtcSats: number;
  estMinerMvcSats: number;
  minerFeeText: string;
  minerFeeBreakdown: FeeBreakdownItem[];
  btcOrderFeeOutputSats: number;
  mvcOrderFeeOutputSats: number;
  totalOutlayBtcSats: number;
  totalOutlayMvcSats: number;
  totalFeeText: string;
}

export interface BridgeFeeInfo {
  receiveAmount: string;
  minerFee: string;
  bridgeFee: string;
  totalFee: string;
  confirmNumber: number;
  btcBridgeFeeSats: number;
  mvcBridgeFeeSats: number;
  serviceFeeTooltip: string;
  minerFeeBreakdown: FeeBreakdownItem[];
}

export function extractBridgeApiError(error: any): string {
  return (
    error?.response?.data?.message ||
    error?.response?.data?.msg ||
    error?.data?.message ||
    error?.data?.msg ||
    error?.info?.errorMessage ||
    error?.message ||
    error?.msg ||
    "Unknown bridge error"
  );
}

export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs = 5000,
  label = "Wallet request"
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    Promise.resolve(promise).then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function determineBtcAddressType(address: string): string {
  if (!address) return "unknown";
  if (address.startsWith("bc1q") || address.startsWith("tb1q")) return "p2wpkh";
  if (address.startsWith("bc1p") || address.startsWith("tb1p")) return "p2tr";
  if (address.startsWith("1") || address.startsWith("m") || address.startsWith("n")) return "p2pkh";
  if (address.startsWith("3") || address.startsWith("2")) return "p2sh";
  return "unknown";
}

export function formatSatDecimal(value: string | number, dec = 8): string {
  if (value === undefined || value === null || value === "") return "0";
  const v = new BigNumber(value).div(Math.pow(10, dec));
  const str = v.toString();
  const arr = str.split(".");
  if (str.includes("e") || (arr[1] && arr[1].length > dec)) {
    return v.toFixed(dec).replace(/\.?0+$/, "") || "0";
  }
  return str;
}

export function formatSatsInt(sats: number | string): string {
  const n = Math.max(0, Math.round(Number(sats || 0)));
  return n.toLocaleString("en-US");
}

export function amountRaw(amount: string, decimals: number): string {
  return new BigNumber(amount).multipliedBy(Math.pow(10, decimals)).toFixed(0);
}

export function getAssetMaxDecimals(asset?: BridgeAssetItem): number {
  if (!asset) return 8;
  return asset.network === "BTC"
    ? asset.decimals
    : Math.max(0, asset.decimals - asset.trimDecimals);
}

export function calculateQuantityLimitRange(
  assetInfo?: BridgeAssetsData,
  asset?: BridgeAssetItem
): [number, number] {
  if (!assetInfo || !asset || asset.network !== "BTC") return [0, 0];
  const minAmount = new Decimal(assetInfo.amountLimitMinimum || "10000")
    .div(1e8)
    .toNumber();
  const maxAmount = new Decimal(assetInfo.amountLimitMaximum || "100000000")
    .div(1e8)
    .toNumber();
  return [minAmount, maxAmount];
}

function confirmNumberBySeqAndAmount(
  amountSats: number,
  seq: number[][] | undefined,
  network: "BTC" | "MVC" | "MRC20"
): number {
  if (!Array.isArray(seq)) return 1;
  for (const item of seq) {
    const [start, end, confirmBtc, confirmMvc] = item;
    if (end) {
      if (start <= amountSats && amountSats <= end) {
        return network === "MVC" ? confirmMvc : confirmBtc;
      }
    } else if (start <= amountSats) {
      return network === "MVC" ? confirmMvc : confirmBtc;
    }
  }
  return 2;
}

export function computeScenarioFeeBreakdown(params: {
  protocolType: "btc" | "mrc20";
  bridgeType: "mint" | "redeem";
  userBtcFeeRate?: number;
  quote?: BridgeFeeQuoteData;
  defaultBtcRate?: number;
}): ScenarioFeeBreakdown {
  const { protocolType, bridgeType, userBtcFeeRate, quote, defaultBtcRate } = params;
  const btcRate = Math.min(
    100,
    Math.max(1, Math.ceil(Number(userBtcFeeRate || quote?.btcFeeRate || defaultBtcRate || 2)))
  );
  const svcMult = Number(quote?.serviceFeeMultiplier || 2.0);
  const mult = Number(quote?.safetyMultiplier || 1.0);
  const minCleanBtcSats = Math.max(1000, Number(quote?.minCleanBtcFeeSats || 1000));
  const isRateMatchedQuote = Boolean(quote) && Number(quote?.btcFeeRate) === btcRate;

  if (bridgeType === "mint") {
    if (protocolType === "btc") {
      const walletBtcMinerSats = Math.ceil(160 * btcRate);
      const rawTwoX = Math.ceil(walletBtcMinerSats * svcMult);
      const computedServiceSats = Math.max(minCleanBtcSats, rawTwoX);
      const btcServiceFeeSats =
        isRateMatchedQuote && Number(quote?.btcServiceFeeSats) >= minCleanBtcSats
          ? Number(quote!.btcServiceFeeSats)
          : computedServiceSats;
      const hitFloor = btcServiceFeeSats > rawTwoX;
      return {
        btcRate,
        btcServiceFeeSats,
        mvcServiceFeeSats: 0,
        serviceFeeText: `${formatSatsInt(btcServiceFeeSats)} Sats`,
        serviceFeeTooltip: hitFloor
          ? `Protocol service fee: ${formatSatsInt(btcServiceFeeSats)} Sats (min ${formatSatsInt(minCleanBtcSats)} Sats; 2× network miner fee above threshold). Bridged MBTC arrives 1:1 with zero deduction.`
          : `Protocol service fee (2× estimated network miner fee): ${formatSatsInt(btcServiceFeeSats)} Sats. Bridged MBTC arrives 1:1 with zero deduction.`,
        estMinerBtcSats: walletBtcMinerSats,
        estMinerMvcSats: 0,
        minerFeeText: `~${formatSatsInt(walletBtcMinerSats)} Sats`,
        minerFeeBreakdown: [
          {
            label: `BTC deposit tx (~160 vB × ${btcRate} sat/vB)`,
            value: `~${formatSatsInt(walletBtcMinerSats)} Sats`,
          },
          {
            label: "MVC release gas",
            value: "0 SPACE",
            sub: "Sponsored",
          },
        ],
        btcOrderFeeOutputSats: btcServiceFeeSats,
        mvcOrderFeeOutputSats: 0,
        totalOutlayBtcSats: btcServiceFeeSats + walletBtcMinerSats,
        totalOutlayMvcSats: 0,
        totalFeeText: `~${formatSatsInt(btcServiceFeeSats + walletBtcMinerSats)} Sats`,
      };
    }

    const walletCommitRevealSats = Math.ceil(300 * btcRate);
    const postageSats = 546;
    const estMinerBtcSats = walletCommitRevealSats + postageSats;
    const rawTwoX = Math.ceil(estMinerBtcSats * svcMult);
    const computedServiceSats = Math.max(minCleanBtcSats, rawTwoX);
    const btcServiceFeeSats =
      isRateMatchedQuote && Number(quote?.btcServiceFeeSats) >= minCleanBtcSats
        ? Number(quote!.btcServiceFeeSats)
        : computedServiceSats;
    return {
      btcRate,
      btcServiceFeeSats,
      mvcServiceFeeSats: 0,
      serviceFeeText: `${formatSatsInt(btcServiceFeeSats)} Sats`,
      serviceFeeTooltip: `Protocol service fee (2× estimated network miner fee): ${formatSatsInt(btcServiceFeeSats)} Sats. Bridged token arrives 1:1 with zero deduction.`,
      estMinerBtcSats,
      estMinerMvcSats: 0,
      minerFeeText: `~${formatSatsInt(estMinerBtcSats)} Sats`,
      minerFeeBreakdown: [
        {
          label: `BTC commit + reveal (~300 vB × ${btcRate} sat/vB)`,
          value: `~${formatSatsInt(walletCommitRevealSats)} Sats`,
        },
        {
          label: "MRC20 token UTXO postage",
          value: `${formatSatsInt(postageSats)} Sats`,
        },
        {
          label: "MVC minting gas",
          value: "0 SPACE",
          sub: "Sponsored",
        },
      ],
      btcOrderFeeOutputSats: btcServiceFeeSats,
      mvcOrderFeeOutputSats: 0,
      totalOutlayBtcSats: btcServiceFeeSats + estMinerBtcSats,
      totalOutlayMvcSats: 0,
      totalFeeText: `~${formatSatsInt(btcServiceFeeSats + estMinerBtcSats)} Sats`,
    };
  }

  // Redeem (MVC -> BTC / MVC -> MRC20)
  const bridgeBurnMvcMinerSats = Number(quote?.mvcBridgeMinerFeeSats ?? 20000);
  const walletMvcMinerSats = 25000;
  const estMinerMvcSats = walletMvcMinerSats + bridgeBurnMvcMinerSats;
  const mvcServiceFeeSats =
    quote && Number(quote.mvcServiceFeeSats) > 0
      ? Number(quote.mvcServiceFeeSats)
      : Math.ceil(estMinerMvcSats * svcMult);
  const mvcOrderFeeOutputSats = mvcServiceFeeSats + bridgeBurnMvcMinerSats;
  const walletBtcMinerSats = Math.ceil(150 * btcRate);

  if (protocolType === "btc") {
    const payoutVSize = Number(quote?.btcPayoutVSize || 170);
    const bridgePayoutBtcMinerSats = Math.ceil(payoutVSize * btcRate * mult);
    const estMinerBtcSats = walletBtcMinerSats + bridgePayoutBtcMinerSats;
    const rawTwoX = Math.ceil(estMinerBtcSats * svcMult);
    const computedServiceSats = Math.max(minCleanBtcSats, rawTwoX);
    const btcServiceFeeSats =
      isRateMatchedQuote && Number(quote?.btcServiceFeeSats) >= minCleanBtcSats
        ? Number(quote!.btcServiceFeeSats)
        : computedServiceSats;
    const totalOutlayMvcSats = mvcServiceFeeSats + estMinerMvcSats;
    const totalOutlayBtcSats = btcServiceFeeSats + estMinerBtcSats;
    return {
      btcRate,
      btcServiceFeeSats,
      mvcServiceFeeSats,
      serviceFeeText: `${formatSatDecimal(mvcServiceFeeSats, 8)} SPACE + ${formatSatsInt(btcServiceFeeSats)} Sats`,
      serviceFeeTooltip: `Protocol service fee (2× estimated network miner fee on each chain, min ${formatSatsInt(minCleanBtcSats)} Sats on BTC). BTC arrives 1:1 with zero deduction.`,
      estMinerBtcSats,
      estMinerMvcSats,
      minerFeeText: `~${formatSatDecimal(estMinerMvcSats, 8)} SPACE + ~${formatSatsInt(estMinerBtcSats)} Sats`,
      minerFeeBreakdown: [
        {
          label: `BTC prepay tx (~150 vB × ${btcRate} sat/vB)`,
          value: `~${formatSatsInt(walletBtcMinerSats)} Sats`,
        },
        {
          label: `BTC vault payout (${payoutVSize} vB × ${btcRate} sat/vB)`,
          value: `${formatSatsInt(bridgePayoutBtcMinerSats)} Sats`,
        },
        {
          label: "MVC wallet FT transfer (1 sat/B)",
          value: `~${formatSatDecimal(walletMvcMinerSats, 8)} SPACE`,
        },
        {
          label: "MVC vault pool return (1 sat/B)",
          value: `${formatSatDecimal(bridgeBurnMvcMinerSats, 8)} SPACE`,
        },
      ],
      btcOrderFeeOutputSats: btcServiceFeeSats + bridgePayoutBtcMinerSats,
      mvcOrderFeeOutputSats,
      totalOutlayBtcSats,
      totalOutlayMvcSats,
      totalFeeText: `~${formatSatDecimal(totalOutlayMvcSats, 8)} SPACE + ~${formatSatsInt(totalOutlayBtcSats)} Sats`,
    };
  }

  const payoutVSize = Number(quote?.btcPayoutVSize || 430);
  const bridgePayoutBtcMinerSats = Math.ceil(payoutVSize * btcRate * mult);
  const postageSats = Number(quote?.btcPostageSats ?? 546);
  const estMinerBtcSats = walletBtcMinerSats + bridgePayoutBtcMinerSats + postageSats;
  const rawTwoX = Math.ceil(estMinerBtcSats * svcMult);
  const computedServiceSats = Math.max(minCleanBtcSats, rawTwoX);
  const btcServiceFeeSats =
    isRateMatchedQuote && Number(quote?.btcServiceFeeSats) >= minCleanBtcSats
      ? Number(quote!.btcServiceFeeSats)
      : computedServiceSats;
  const totalOutlayMvcSats = mvcServiceFeeSats + estMinerMvcSats;
  const totalOutlayBtcSats = btcServiceFeeSats + estMinerBtcSats;
  return {
    btcRate,
    btcServiceFeeSats,
    mvcServiceFeeSats,
    serviceFeeText: `${formatSatDecimal(mvcServiceFeeSats, 8)} SPACE + ${formatSatsInt(btcServiceFeeSats)} Sats`,
    serviceFeeTooltip: `Protocol service fee (2× estimated network miner fee on each chain). MRC20 arrives 1:1 with zero deduction.`,
    estMinerBtcSats,
    estMinerMvcSats,
    minerFeeText: `~${formatSatDecimal(estMinerMvcSats, 8)} SPACE + ~${formatSatsInt(estMinerBtcSats)} Sats`,
    minerFeeBreakdown: [
      {
        label: `BTC prepay tx (~150 vB × ${btcRate} sat/vB)`,
        value: `~${formatSatsInt(walletBtcMinerSats)} Sats`,
      },
      {
        label: `BTC commit + reveal (${payoutVSize} vB × ${btcRate} sat/vB)`,
        value: `${formatSatsInt(bridgePayoutBtcMinerSats)} Sats`,
      },
      {
        label: "MRC20 postage (returned to you)",
        value: `${formatSatsInt(postageSats)} Sats`,
      },
      {
        label: "MVC wallet FT transfer (1 sat/B)",
        value: `~${formatSatDecimal(walletMvcMinerSats, 8)} SPACE`,
      },
      {
        label: "MVC contract burn (1 sat/B)",
        value: `${formatSatDecimal(bridgeBurnMvcMinerSats, 8)} SPACE`,
      },
    ],
    btcOrderFeeOutputSats: btcServiceFeeSats + bridgePayoutBtcMinerSats + postageSats,
    mvcOrderFeeOutputSats,
    totalOutlayBtcSats,
    totalOutlayMvcSats,
    totalFeeText: `~${formatSatDecimal(totalOutlayMvcSats, 8)} SPACE + ~${formatSatsInt(totalOutlayBtcSats)} Sats`,
  };
}

export function calcBridgePreview(params: {
  amount: string;
  direction: "mint" | "redeem";
  assetInfo: BridgeAssetsData;
  asset: BridgeAssetItem;
  quote?: BridgeFeeQuoteData;
  userBtcFeeRate?: number;
}): BridgeFeeInfo {
  const { amount, direction, assetInfo, asset, quote, userBtcFeeRate } = params;
  const maxDecimals = getAssetMaxDecimals(asset);
  const [minAmount, maxAmount] = calculateQuantityLimitRange(assetInfo, asset);

  const str = String(amount).trim();
  if (!str || Number.isNaN(Number(str))) {
    throw new Error("Invalid amount");
  }
  const dec = new Decimal(str);
  if (dec.lte(0)) {
    throw new Error("Amount must be greater than 0");
  }
  if (dec.decimalPlaces() > maxDecimals) {
    throw new Error(`Maximum precision is ${maxDecimals} decimals`);
  }
  if (minAmount > 0 && dec.lt(minAmount)) {
    throw new Error(`Minimum amount is ${minAmount} ${direction === "mint" ? asset.originSymbol : asset.targetSymbol}`);
  }
  if (maxAmount > 0 && dec.gt(maxAmount)) {
    throw new Error(`Maximum amount is ${maxAmount} ${direction === "mint" ? asset.originSymbol : asset.targetSymbol}`);
  }

  const breakdown = computeScenarioFeeBreakdown({
    protocolType: asset.network === "BTC" ? "btc" : "mrc20",
    bridgeType: direction,
    userBtcFeeRate,
    quote,
    defaultBtcRate: assetInfo.feeBtc,
  });

  const confirmAmountSats = asset.network === "BTC" ? dec.mul(1e8).toNumber() : 0;
  const confirmNumber = confirmNumberBySeqAndAmount(
    confirmAmountSats,
    assetInfo.confirmSequence,
    direction === "redeem" ? "MVC" : asset.network
  );

  return {
    receiveAmount: dec.toFixed(),
    bridgeFee: breakdown.serviceFeeText,
    minerFee: breakdown.minerFeeText,
    totalFee: breakdown.totalFeeText,
    confirmNumber,
    btcBridgeFeeSats: breakdown.btcServiceFeeSats,
    mvcBridgeFeeSats: breakdown.mvcServiceFeeSats,
    serviceFeeTooltip: breakdown.serviceFeeTooltip,
    minerFeeBreakdown: breakdown.minerFeeBreakdown,
  };
}

// ---------- PSBT & Wallet Signing Helpers ----------

function getBtcNetwork(network: API.Network) {
  return network === "testnet" ? networks.testnet : networks.bitcoin;
}

function getUtxoSats(utxo?: Partial<BridgeSafeUtxo> | null): number {
  return Number(utxo?.satoshis ?? utxo?.satoshi ?? utxo?.value ?? 0);
}

function getUtxoVout(utxo: Partial<BridgeSafeUtxo>): number {
  return Number(utxo?.vout ?? utxo?.outputIndex ?? 0);
}

function toXOnly(pubKey: Buffer): Buffer {
  return pubKey.length === 32 ? pubKey : pubKey.slice(1, 33);
}

function normalizeUtxoItem(u: any): BridgeSafeUtxo {
  const txId = String(u?.txId ?? u?.txid ?? "");
  const vout = Number(u?.vout ?? u?.outputIndex ?? 0);
  const satoshis = Number(u?.satoshis ?? u?.satoshi ?? u?.value ?? 0);
  return {
    ...u,
    txId,
    txid: txId,
    vout,
    outputIndex: vout,
    satoshis,
    satoshi: satoshis,
    confirmed: Boolean(u?.confirmed ?? u?.status?.confirmed ?? false),
  };
}

function selectUTXOs(utxos: BridgeSafeUtxo[], targetAmount: Decimal) {
  let totalAmount = new Decimal(0);
  const selectedUtxos: BridgeSafeUtxo[] = [];
  for (const utxo of utxos) {
    selectedUtxos.push(utxo);
    totalAmount = totalAmount.add(getUtxoSats(utxo));
    if (totalAmount.gte(targetAmount)) break;
  }
  if (totalAmount.lt(targetAmount)) {
    throw new Error("Insufficient BTC funds to reach target amount + network fee");
  }
  return selectedUtxos;
}

function calcPsbtFee(psbt: Psbt, feeRate: number): number {
  let bytes = TX_EMPTY_SIZE;
  for (const input of psbt.data.inputs) {
    bytes +=
      TX_INPUT_BASE +
      (input.redeemScript ? input.redeemScript.length : 0) +
      (input.witnessScript
        ? Math.floor(input.witnessScript.length / 4)
        : input.tapInternalKey
        ? TX_INPUT_TAPROOT
        : input.witnessUtxo
        ? TX_INPUT_SEGWIT
        : TX_INPUT_PUBKEYHASH);
  }
  for (const output of psbt.txOutputs) {
    bytes +=
      TX_OUTPUT_BASE +
      (output.script
        ? output.script.length
        : output.address?.startsWith("bc1") || output.address?.startsWith("tb1")
        ? output.address.length === 42
          ? TX_OUTPUT_SEGWIT
          : TX_OUTPUT_SEGWIT_SCRIPTHASH
        : output.address?.startsWith("3") || output.address?.startsWith("2")
        ? TX_OUTPUT_SCRIPTHASH
        : TX_OUTPUT_PUBKEYHASH);
  }
  return Math.ceil(bytes * feeRate);
}

export async function getBridgeBtcUtxos(
  address: string,
  network: API.Network
): Promise<BridgeSafeUtxo[]> {
  const wallet = (window as any).metaidwallet;
  const addressType = determineBtcAddressType(address).toUpperCase();
  if (wallet?.btc?.getUtxos) {
    try {
      const utxos = await withTimeout(
        wallet.btc.getUtxos({
          needRawTx: addressType === "P2PKH",
          useUnconfirmed: true,
        }),
        3500,
        "btc.getUtxos"
      );
      if (Array.isArray(utxos) && utxos.length > 0) {
        return utxos.map(normalizeUtxoItem);
      }
    } catch {
      // Fall back to bridge safe UTXO endpoint
    }
  }
  const resp = await fetchBridgeSafeBtcUtxos(network, address, true);
  const list = resp?.data?.list;
  return Array.isArray(list) ? list.map(normalizeUtxoItem) : [];
}

export async function getBridgeBtcBalanceSats(
  address: string,
  network: API.Network
): Promise<number> {
  if (!address) return 0;
  try {
    const resp = await fetchBridgeSafeBtcUtxos(network, address, true);
    if (resp?.data && Array.isArray(resp.data.list)) {
      return Number(
        resp.data.totalSats ??
          resp.data.list.reduce((acc, cur) => acc + getUtxoSats(cur), 0)
      );
    }
  } catch {
    // fallback
  }
  try {
    const utxos = await getBridgeBtcUtxos(address, network);
    return utxos.reduce((acc, cur) => acc + getUtxoSats(cur), 0);
  } catch {
    return 0;
  }
}

async function addBridgeUtxoSafe(
  address: string,
  utxos: { txId: string; vout: number }[]
) {
  const wallet = (window as any).metaidwallet;
  if (!wallet?.btc?.addSafeUtxo) return;
  for (const u of utxos) {
    try {
      await withTimeout(
        wallet.btc.addSafeUtxo({
          address,
          unspentOutput: `${u.txId}:${u.vout}`,
        }),
        3000,
        "btc.addSafeUtxo"
      );
    } catch {
      // ignore non-critical cache failure
    }
  }
}

async function createPsbtInput(params: {
  utxo: BridgeSafeUtxo;
  addressType: SupportBridgeBtcAddressType;
  publicKey: Buffer;
  script: Buffer;
  network: API.Network;
}) {
  const { utxo, addressType, publicKey, script, network } = params;
  const sats = getUtxoSats(utxo);
  const vout = getUtxoVout(utxo);
  const payInput: any = {
    hash: utxo.txId,
    index: vout,
    sequence: 0xffffffff,
    sighashType: SIGHASH_ALL,
  };
  if (addressType === "P2TR") {
    payInput.tapInternalKey = toXOnly(publicKey);
    payInput.witnessUtxo = { value: sats, script };
  } else if (addressType === "P2WPKH") {
    payInput.witnessUtxo = { value: sats, script };
  } else if (addressType === "P2PKH") {
    let rawTx = utxo.rawTx;
    if (!rawTx) {
      const mempool = mempoolJS({
        hostname: "mempool.space",
        network: network === "testnet" ? "testnet" : "main",
      });
      rawTx = await mempool.bitcoin.transactions.getTxHex({ txid: utxo.txId });
    }
    payInput.nonWitnessUtxo = Transaction.fromHex(rawTx).toBuffer();
  }
  return payInput;
}

async function buildAndSignBtcTransfer(params: {
  transfers: { toAddress: string; satoshis: number }[];
  address: string;
  feeRate: number;
  addressType: SupportBridgeBtcAddressType;
  network: API.Network;
}): Promise<{
  rawTx: string;
  txId: string;
  changeUtxo?: { txId: string; vout: number };
}> {
  initEccLib(ecc);
  const { transfers, address, feeRate, addressType, network } = params;
  const wallet = (window as any).metaidwallet;
  const targetAmount = new Decimal(
    transfers.reduce((acc, cur) => acc + Math.round(cur.satoshis), 0)
  );
  const utxos = (await getBridgeBtcUtxos(address, network)).sort(
    (a, b) => getUtxoSats(b) - getUtxoSats(a)
  );
  const publicKeyHex = await wallet.btc.getPublicKey();
  const publicKey = Buffer.from(publicKeyHex, "hex");
  const btcNet = getBtcNetwork(network);
  const script = addressLib.toOutputScript(address, btcNet);
  const rate = Math.max(1, Math.ceil(feeRate || 2));

  const buildPsbt = async (
    selected: BridgeSafeUtxo[],
    change: Decimal,
    needChange: boolean
  ) => {
    const psbt = new Psbt({ network: btcNet });
    for (const utxo of selected) {
      const inp = await createPsbtInput({
        utxo,
        addressType,
        publicKey,
        script,
        network,
      });
      psbt.addInput(inp);
    }
    for (const t of transfers) {
      psbt.addOutput({ address: t.toAddress, value: Math.round(t.satoshis) });
    }
    if (needChange || change.gt(DUST_SIZE)) {
      psbt.addOutput({ address, value: Math.floor(change.toNumber()) });
    }
    return psbt;
  };

  let selected = selectUTXOs(utxos, targetAmount);
  let total = new Decimal(selected.reduce((s, u) => s + getUtxoSats(u), 0));
  let psbt = await buildPsbt(selected, total.minus(targetAmount), true);
  let fee = calcPsbtFee(psbt, rate);
  let change = total.minus(targetAmount).minus(fee);

  while (change.lt(0)) {
    selected = selectUTXOs(utxos, targetAmount.add(fee));
    total = new Decimal(selected.reduce((s, u) => s + getUtxoSats(u), 0));
    psbt = await buildPsbt(selected, total.minus(targetAmount).minus(fee), true);
    fee = calcPsbtFee(psbt, rate);
    change = total.minus(targetAmount).minus(fee);
  }

  const finalPsbt = await buildPsbt(selected, change, change.gt(DUST_SIZE));
  const signedHex = await wallet.btc.signPsbt({
    psbtHex: finalPsbt.toHex(),
    options: { autoFinalized: true },
  });
  if (typeof signedHex === "object") {
    if (signedHex?.status === "canceled") throw new Error("canceled");
    throw new Error(signedHex?.status || "BTC PSBT signing rejected");
  }
  const signed = Psbt.fromHex(signedHex);
  const tx = signed.extractTransaction(true);
  const txId = tx.getId();
  const lastIndex = signed.txOutputs.length - 1;
  const changeUtxo =
    lastIndex >= transfers.length &&
    signed.txOutputs[lastIndex]?.address === address
      ? { txId, vout: lastIndex }
      : undefined;

  return { rawTx: tx.toHex(), txId, changeUtxo };
}

async function signDualPublicKeys(direction: "mint" | "redeem") {
  const wallet = (window as any).metaidwallet;
  if (direction === "mint") {
    const publicKeyReceive = await wallet.getPublicKey();
    const publicKey = await wallet.btc.getPublicKey();
    const publicKeySign: any = await wallet.btc.signMessage(publicKey);
    if (typeof publicKeySign === "object" && publicKeySign?.status === "canceled") {
      throw new Error("canceled");
    }
    const ret: any = await wallet.signMessage({
      message: publicKeyReceive,
      encoding: "base64",
    });
    if (ret?.status === "canceled") throw new Error("canceled");
    const publicKeyReceiveSign =
      typeof ret?.signature === "string"
        ? ret.signature
        : ret?.signature?.signature;
    return {
      publicKey,
      publicKeySign: String(publicKeySign),
      publicKeyReceive,
      publicKeyReceiveSign,
    };
  }

  const publicKey = await wallet.getPublicKey();
  const publicKeyReceive = await wallet.btc.getPublicKey();
  const publicKeyReceiveSign: any = await wallet.btc.signMessage(publicKeyReceive);
  if (typeof publicKeyReceiveSign === "object" && publicKeyReceiveSign?.status === "canceled") {
    throw new Error("canceled");
  }
  const ret: any = await wallet.signMessage({
    message: publicKey,
    encoding: "base64",
  });
  if (ret?.status === "canceled") throw new Error("canceled");
  const publicKeySign =
    typeof ret?.signature === "string"
      ? ret.signature
      : ret?.signature?.signature;
  return {
    publicKey,
    publicKeySign,
    publicKeyReceive,
    publicKeyReceiveSign: String(publicKeyReceiveSign),
  };
}

async function signMvcRedeemBundle(params: {
  redeemAmount: string;
  bridgeAddress: string;
  targetTokenCodeHash: string;
  targetTokenGenesis: string;
  tokenDecimal: number;
  mvcFeeSats: number;
  mvcFeeAddress: string;
}): Promise<{ mvcFeeTxHex?: string; txHexList: string[]; txid: string }> {
  const wallet = (window as any).metaidwallet;
  const tasks: any[] = [];
  const needSpaceFee = params.mvcFeeSats > 0 && Boolean(params.mvcFeeAddress);
  if (needSpaceFee) {
    tasks.push({
      type: "space",
      receivers: [
        {
          address: params.mvcFeeAddress,
          amount: String(params.mvcFeeSats),
          decimal: 8,
        },
      ],
    });
  }
  tasks.push({
    type: "token",
    codehash: params.targetTokenCodeHash,
    genesis: params.targetTokenGenesis,
    receivers: [
      {
        address: params.bridgeAddress,
        amount: String(params.redeemAmount),
        decimal: params.tokenDecimal,
      },
    ],
  });

  const res = await wallet
    .transfer({ broadcast: false, tasks })
    .catch((e: any) => {
      throw new Error(extractBridgeApiError(e));
    });
  if (res?.status) throw new Error(res.status);
  if (!Array.isArray(res?.res) || res.res.length < tasks.length) {
    throw new Error("MVC transaction signing canceled or incomplete");
  }
  const mvcFeeTxHex = needSpaceFee ? res.res[0]?.txHex : undefined;
  const ftResult = needSpaceFee ? res.res[1] : res.res[0];
  if (!ftResult?.txHex || !ftResult?.txid) {
    throw new Error("Failed to sign MVC token redeem transaction");
  }
  const txHexList = ftResult.routeCheckTxHex
    ? [ftResult.routeCheckTxHex, ftResult.txHex]
    : [ftResult.txHex];
  return { mvcFeeTxHex, txHexList, txid: ftResult.txid };
}

export async function executeBridgeMint(params: {
  amountDisplay: string;
  asset: BridgeAssetItem;
  assetInfo: BridgeAssetsData;
  addressType: SupportBridgeBtcAddressType;
  network: API.Network;
  btcFeeRate: number;
}): Promise<{ orderId: string }> {
  const { amountDisplay, asset, assetInfo, addressType, network, btcFeeRate } = params;
  const wallet = (window as any).metaidwallet;
  const chosenBtcRate = Math.max(1, Math.ceil(btcFeeRate || assetInfo.feeBtc || 2));
  const keys = await signDualPublicKeys("mint");

  if (asset.network === "BTC") {
    const rawSats = amountRaw(amountDisplay, 8);
    const { data: createResp } = await createPrepayOrderMintBtc(network, {
      amount: rawSats,
      originTokenId: asset.originTokenId,
      addressType,
      ...keys,
      btcFeeRate: chosenBtcRate,
    });
    const serviceAddress = createResp.btcFeeAddress || createResp.bridgeRuleServiceAddress;
    const serviceFeeSats = Number(
      createResp.btcFeeSats ?? createResp.bridgeRuleServiceMintFee ?? 0
    );
    const transfers = [{ toAddress: createResp.bridgeAddress, satoshis: Number(rawSats) }];
    if (serviceAddress && serviceFeeSats > 0) {
      transfers.push({ toAddress: serviceAddress, satoshis: serviceFeeSats });
    }
    const btcAddress = await wallet.btc.getAddress();
    const { rawTx, changeUtxo } = await buildAndSignBtcTransfer({
      transfers,
      address: btcAddress,
      feeRate: chosenBtcRate,
      addressType,
      network,
    });
    const submitRes = await submitPrepayOrderMintBtc(network, {
      orderId: createResp.orderId,
      txHex: rawTx,
    });
    if (submitRes?.success === false) {
      throw new Error(submitRes.msg || submitRes.message || "Mint BTC submission failed");
    }
    if (changeUtxo) {
      await addBridgeUtxoSafe(btcAddress, [changeUtxo]);
    }
    return { orderId: createResp.orderId };
  }

  // MRC20 Mint
  const amountStr = String(amountDisplay).trim();
  const { data: createResp } = await createPrepayOrderMintMrc20(network, {
    amount: amountStr,
    originTokenId: asset.originTokenId,
    addressType,
    ...keys,
    btcFeeRate: chosenBtcRate,
  });
  const serviceAddress = createResp.btcFeeAddress || createResp.bridgeRuleServiceAddress;
  const serviceFeeSats = Number(
    createResp.btcFeeSats ?? createResp.bridgeRuleServiceMintFee ?? 0
  );
  const transferParams: any = {
    body: JSON.stringify([{ amount: amountStr, vout: 1, id: asset.originTokenId }]),
    amount: amountStr,
    mrc20TickId: asset.originTokenId,
    flag: "metaid",
    revealAddr: createResp.bridgeAddress,
    commitFeeRate: chosenBtcRate,
    revealFeeRate: chosenBtcRate,
  };
  if (serviceAddress && serviceFeeSats > 0) {
    transferParams.service = {
      address: serviceAddress,
      satoshis: String(serviceFeeSats),
    };
  }
  const mrc20Transfer = await wallet.btc.transferMRC20(transferParams).catch((e: any) => {
    throw new Error(extractBridgeApiError(e));
  });
  if (mrc20Transfer?.status) throw new Error(mrc20Transfer.status);
  const submitRes = await submitPrepayOrderMintMrc20(network, {
    orderId: createResp.orderId,
    txHexList: [mrc20Transfer.commitTx.rawTx, mrc20Transfer.revealTx.rawTx],
  });
  if (submitRes?.success === false) {
    throw new Error(submitRes.msg || submitRes.message || "Mint MRC20 submission failed");
  }
  return { orderId: createResp.orderId };
}

export async function executeBridgeRedeem(params: {
  amountDisplay: string;
  asset: BridgeAssetItem;
  assetInfo: BridgeAssetsData;
  addressType: SupportBridgeBtcAddressType;
  network: API.Network;
  btcFeeRate: number;
}): Promise<{ orderId: string; txid: string }> {
  const { amountDisplay, asset, assetInfo, addressType, network, btcFeeRate } = params;
  const wallet = (window as any).metaidwallet;
  const chosenBtcRate = Math.max(1, Math.ceil(btcFeeRate || assetInfo.feeBtc || 2));
  const keys = await signDualPublicKeys("redeem");
  const tokenDecimal = Math.max(0, asset.decimals - asset.trimDecimals);
  const rawUnits = amountRaw(amountDisplay, tokenDecimal);

  const createFn =
    asset.network === "BTC" ? createPrepayOrderRedeemBtc : createPrepayOrderRedeemMrc20;
  const submitFn =
    asset.network === "BTC" ? submitPrepayOrderRedeemBtc : submitPrepayOrderRedeemMrc20;

  const { data: createResp } = await createFn(network, {
    amount: rawUnits,
    originTokenId: asset.originTokenId,
    addressType,
    ...keys,
    btcFeeRate: chosenBtcRate,
  });

  const { mvcFeeTxHex, txHexList, txid } = await signMvcRedeemBundle({
    redeemAmount: rawUnits,
    bridgeAddress: createResp.bridgeAddress,
    targetTokenCodeHash: asset.targetTokenCodeHash,
    targetTokenGenesis: asset.targetTokenGenesis,
    tokenDecimal,
    mvcFeeSats: Number(createResp.mvcFeeSats || 0),
    mvcFeeAddress: createResp.mvcFeeAddress || "",
  });

  const btcAddress = await wallet.btc.getAddress();
  let btcFeeTxHex: string | undefined;
  let btcChangeUtxo: { txId: string; vout: number } | undefined;
  if (Number(createResp.btcFeeSats || 0) > 0 && createResp.btcFeeAddress) {
    const btcFeeTx = await buildAndSignBtcTransfer({
      transfers: [
        {
          toAddress: createResp.btcFeeAddress,
          satoshis: Number(createResp.btcFeeSats),
        },
      ],
      address: btcAddress,
      feeRate: chosenBtcRate,
      addressType,
      network,
    });
    btcFeeTxHex = btcFeeTx.rawTx;
    btcChangeUtxo = btcFeeTx.changeUtxo;
  }

  const submitRes = await submitFn(network, {
    orderId: createResp.orderId,
    txid,
    txHexList,
    mvcFeeTxHex,
    btcFeeTxHex,
  });
  if (submitRes?.success === false) {
    throw new Error(submitRes.msg || submitRes.message || "Redeem submission failed");
  }
  if (btcChangeUtxo) {
    await addBridgeUtxoSafe(btcAddress, [btcChangeUtxo]);
  }
  return { orderId: createResp.orderId, txid };
}
