const ZERO = BigInt(0);
const TEN = BigInt(10);

export function pow10BigInt(decimals: number): bigint {
  let out = BigInt(1);
  for (let i = 0; i < decimals; i += 1) {
    out *= TEN;
  }
  return out;
}

/**
 * Format an integer raw amount (sats or token raw units) into a clean decimal string
 * using pure BigInt arithmetic to prevent precision loss.
 */
export function formatRawAmount(
  raw: string | bigint | undefined,
  decimals = 8,
  maxFractionDigits = 6
): string {
  if (raw === undefined || raw === null || raw === "") return "0";
  let n: bigint;
  try {
    n = typeof raw === "bigint" ? raw : BigInt(raw);
  } catch {
    return "0";
  }
  if (n === ZERO) return "0";
  const neg = n < ZERO;
  const abs = neg ? -n : n;
  const base = pow10BigInt(decimals);
  const whole = abs / base;
  const rem = abs % base;

  const wholeFormatted = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (decimals === 0 || rem === ZERO) {
    return `${neg ? "-" : ""}${wholeFormatted}`;
  }
  let frac = rem.toString().padStart(decimals, "0");
  // Keep more precision for very small non-zero numbers (< 0.01)
  const cap = whole === ZERO ? Math.min(decimals, Math.max(maxFractionDigits, 8)) : Math.min(decimals, maxFractionDigits);
  frac = frac.slice(0, cap).replace(/0+$/, "");
  if (!frac) {
    return `${neg ? "-" : ""}${wholeFormatted}`;
  }
  return `${neg ? "-" : ""}${wholeFormatted}.${frac}`;
}

/**
 * Parse a user decimal input string (e.g. "0.0002") into raw BigInt integer units.
 */
export function parseAmountToRaw(input: string, decimals = 8): bigint {
  const cleaned = (input || "").trim().replace(/,/g, "");
  if (!cleaned || !/^\d*(\.\d*)?$/.test(cleaned)) return ZERO;
  const [wholePart = "0", fracPart = ""] = cleaned.split(".");
  const whole = BigInt(wholePart || "0");
  const paddedFrac = fracPart.slice(0, decimals).padEnd(decimals, "0");
  const frac = decimals > 0 ? BigInt(paddedFrac || "0") : ZERO;
  return whole * pow10BigInt(decimals) + frac;
}

export function formatRawInteger(raw: string | bigint | undefined): string {
  if (raw === undefined || raw === null || raw === "") return "0";
  try {
    const n = typeof raw === "bigint" ? raw : BigInt(raw);
    return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  } catch {
    return String(raw);
  }
}

export function shortHash(hash: string | undefined, head = 8, tail = 6): string {
  if (!hash) return "—";
  if (hash.length <= head + tail + 2) return hash;
  return `${hash.slice(0, head)}…${hash.slice(-tail)}`;
}

export function formatBpsPercent(bps: number | undefined): string {
  if (bps === undefined || !Number.isFinite(bps)) return "0.00%";
  return `${(bps / 100).toFixed(2)}%`;
}

export function getMvcExplorerTxUrl(
  txid: string,
  network: API.Network = "mainnet"
): string {
  if (network === "testnet") {
    return `https://test.mvcscan.com/tx/${txid}`;
  }
  return `https://www.mvcscan.com/tx/${txid}`;
}

/**
 * Compute spot rate (token2 per 1 token1) adjusted for token1 & token2 decimals.
 */
export function formatSpotPrice(
  r1Raw: string,
  r2Raw: string,
  token2Decimals: number,
  token1Decimals = 8
): string {
  try {
    const r1 = BigInt(r1Raw || "0");
    const r2 = BigInt(r2Raw || "0");
    if (r1 <= ZERO || r2 <= ZERO) return "0";
    // 1 token1 = 10^token1Decimals raw units. token2 human units = (10^token1Decimals * r2 / r1) / 10^token2Decimals
    const scale = pow10BigInt(token1Decimals);
    const token2RawPerToken1 = (r2 * scale) / r1;
    return formatRawAmount(token2RawPerToken1, token2Decimals, 4);
  } catch {
    return "0";
  }
}

/**
 * Deterministic accent color per token symbol for crisp token avatars.
 */
export function getTokenAccentColor(symbol: string): string {
  const map: Record<string, string> = {
    MVST: "#38bdf8",
    TMVA: "#34d399",
    TMVB: "#a78bfa",
    MSP: "#a78bfa",
    MC: "#fb923c",
    SHOW: "#f472b6",
  };
  if (map[symbol?.toUpperCase()]) return map[symbol.toUpperCase()];
  const palette = ["#38bdf8", "#a78bfa", "#fb923c", "#f472b6", "#34d399", "#facc15"];
  let h = 0;
  for (let i = 0; i < (symbol || "").length; i += 1) {
    h = (h * 31 + symbol.charCodeAt(i)) % palette.length;
  }
  return palette[Math.abs(h) % palette.length];
}
