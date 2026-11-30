import BigNumber from "bignumber.js";
import { getIntl, getLocale } from "umi";
import { NftCurrency } from "@/services/nftApi";
import spaceIcon from "@/assets/nft/space.png";
import wbtcIcon from "@/assets/nft/wbtc.png";
import mcIcon from "@/assets/nft/mc.png";

export function currencyIcon(c?: Partial<NftCurrency>): string {
  if (c?.iconUrl) return c.iconUrl;
  const sym = String(c?.symbol || "").toUpperCase();
  if (sym === "WBTC") return wbtcIcon;
  if (sym === "MC") return mcIcon;
  return spaceIcon;
}

export function rawToDisplay(
  raw: string | number | undefined,
  decimals = 8,
  maxDp = 8,
): string {
  if (raw === undefined || raw === null || raw === "") return "—";
  const v = new BigNumber(String(raw)).shiftedBy(-decimals);
  if (!v.isFinite()) return "—";
  return v
    .decimalPlaces(Math.min(maxDp, decimals), BigNumber.ROUND_DOWN)
    .toFormat();
}

export function displayToRaw(input: string, decimals: number): string | null {
  const cleaned = String(input || "")
    .trim()
    .replace(/,/g, "");
  if (!cleaned || !/^\d*(\.\d*)?$/.test(cleaned)) return null;
  const v = new BigNumber(cleaned);
  if (!v.isFinite() || v.lte(0)) return null;
  const raw = v.shiftedBy(decimals);
  if (!raw.integerValue(BigNumber.ROUND_DOWN).eq(raw)) return null;
  return raw.toFixed(0);
}

export function feeMinRaw(feeMinUnits: string, decimals: number): string {
  const raw = new BigNumber(feeMinUnits || "0").shiftedBy(decimals);
  if (!raw.isFinite() || raw.lte(0)) return "1";
  return BigNumber.maximum(raw.integerValue(BigNumber.ROUND_CEIL), 1).toFixed(
    0,
  );
}

export function buyerTotalRaw(
  priceRaw: string,
  feeBps: number,
  feeMinUnits: string,
  decimals: number,
): { fee: string; total: string } {
  const price = new BigNumber(priceRaw || "0");
  let fee = price.times(feeBps).div(10000).integerValue(BigNumber.ROUND_CEIL);
  const min = new BigNumber(feeMinRaw(feeMinUnits, decimals));
  if (fee.lt(min)) fee = min;
  return { fee: fee.toFixed(0), total: price.plus(fee).toFixed(0) };
}

export function feeRateText(feeBps?: number): string {
  if (!feeBps) return "—";
  return `${new BigNumber(feeBps).div(100).toFormat()}%`;
}

export function shortAddr(v?: string, head = 6, tail = 4): string {
  if (!v) return "—";
  return v.length <= head + tail + 3
    ? v
    : `${v.slice(0, head)}…${v.slice(-tail)}`;
}

export function mvcTxUrl(txid?: string): string {
  return txid ? `https://www.mvcscan.com/tx/${txid}` : "#";
}

// Reads the already-authorized MVC address only. Never call wallet.connect()
// here: browsing must not open a Metalet popup; login belongs to the app shell.
export async function getMvcAddress(): Promise<string> {
  const wallet = (window as any).metaidwallet;
  if (!wallet || typeof wallet.getAddress !== "function") {
    throw new Error("Please install Metalet wallet first.");
  }
  const res = await wallet.getAddress();
  const addr = typeof res === "string" ? res : res?.address || "";
  if (!addr) throw new Error("Please log in first.");
  return addr;
}

export function friendlyNftError(err: any, decimals = 8): string {
  const status = Number((err as any)?.httpStatus || 0);
  const msg = String(err?.message || "Transaction failed");
  if (status === 409) return "该 NFT 正在被他人购买";
  if (status === 503 && msg.includes("fee address")) return "购买暂未开放";
  const intl = getIntl(getLocale());
  if (msg.toLowerCase().includes("already listed")) {
    return intl.formatMessage({ id: "This NFT is already listed" });
  }
  if (msg.includes("txn-mempool-conflict")) {
    return intl.formatMessage({
      id: "An input was already spent by another unconfirmed transaction — the NFT may already be listed; nothing further was broadcast.",
    });
  }
  const shortfall = (err as any)?.fundingShortfall;
  if (shortfall) {
    const need = rawToDisplay(shortfall.need, decimals);
    const have = rawToDisplay(shortfall.have, decimals);
    const merge = shortfall.limit
      ? "；FT 单次最多使用 3 个 UTXO，请先在 Metalet 中合并小额 UTXO"
      : "";
    return `余额不足：需要 ${need}，当前可用 ${have}${merge}`;
  }
  return msg;
}

export function normalizeAllowed(input?: string | string[]): string[] {
  if (!input) return [];
  if (Array.isArray(input)) return input.map(String);
  try {
    const x = JSON.parse(input);
    return Array.isArray(x) ? x.map(String) : [];
  } catch {
    return String(input)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
}
