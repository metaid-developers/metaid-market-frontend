import { formatRawAmount, getMvcExplorerTxUrl, getTokenAccentColor, parseAmountToRaw, pow10BigInt, shortHash } from "@/pages/swap/utils";

export { formatRawAmount, getMvcExplorerTxUrl, getTokenAccentColor, parseAmountToRaw, pow10BigInt, shortHash };

export const ORDER_ASK_V2_CODEHASH = "2704a8071b898b895b6d7bac3158959cea17c6d7";
export const ORDER_BID_V2_CODEHASH = "fdf3bc81875c241e4bb58c54fe3272ad6bbccebc";
export const SPACE_DECIMALS = 8;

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
  tokenDecimals: number
): { priceNum: string; priceDen: string } | null {
  const cleaned = (humanPriceStr || "").trim().replace(/,/g, "");
  if (!cleaned || !/^\d*(\.\d*)?$/.test(cleaned)) return null;
  const [whole = "0", frac = ""] = cleaned.split(".");
  const fracClean = frac.replace(/0+$/, "");
  const digits = `${whole}${fracClean}`.replace(/^0+/, "");
  if (!digits) return null;

  let num = BigInt(digits);
  let den = pow10BigInt(fracClean.length);

  const expDelta = SPACE_DECIMALS - tokenDecimals;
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
 * Convert raw-unit price string (sats per 1 token raw unit, as returned by Go backend `price`)
 * into human SPACE per 1 human Token.
 */
export function formatHumanPriceFromRaw(
  rawPriceStr: string | undefined,
  tokenDecimals: number
): string {
  if (!rawPriceStr) return "—";
  const raw = Number(rawPriceStr);
  if (!Number.isFinite(raw) || raw <= 0) return "—";
  const human = raw * Math.pow(10, tokenDecimals - SPACE_DECIMALS);
  return formatHumanPriceNumber(human);
}

export function formatHumanPriceNumber(human: number): string {
  if (!Number.isFinite(human) || human <= 0) return "—";
  if (human < 0.001) return human.toFixed(8);
  if (human < 0.1) return human.toFixed(6);
  if (human < 10) return human.toFixed(5);
  if (human < 1000) return human.toFixed(4);
  return human.toFixed(2);
}

export function rawPriceToHumanNumber(
  rawPriceStr: string | undefined,
  tokenDecimals: number
): number {
  const raw = Number(rawPriceStr || "0");
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return raw * Math.pow(10, tokenDecimals - SPACE_DECIMALS);
}

export function formatSpreadPct(
  bestAskRaw: string | undefined,
  bestBidRaw: string | undefined
): string {
  const ask = Number(bestAskRaw || "0");
  const bid = Number(bestBidRaw || "0");
  if (!Number.isFinite(ask) || !Number.isFinite(bid) || ask <= 0 || bid <= 0 || ask < bid) {
    return "—";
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
