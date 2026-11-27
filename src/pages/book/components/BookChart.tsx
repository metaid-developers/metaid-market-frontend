import React, { useEffect, useRef } from "react";
import {
  OrderbookDepthSnapshot,
  OrderbookKlineBar,
} from "@/services/orderbookApi";
import {
  formatHumanPriceNumber,
  rawPriceToHumanNumber,
} from "../utils";

interface BookChartProps {
  mode: "kline" | "depth";
  klines: OrderbookKlineBar[];
  depth: OrderbookDepthSnapshot | null;
  tokenDecimals: number;
  quoteDecimals?: number;
  lastPriceRaw?: string;
}

export const BookChart: React.FC<BookChartProps> = ({
  mode,
  klines,
  depth,
  tokenDecimals,
  quoteDecimals = 8,
  lastPriceRaw,
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const draw = () => {
      const rect = wrap.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 40) return;
      const dpr = window.devicePixelRatio || 1;
      const W = Math.floor(rect.width);
      const H = Math.floor(rect.height);
      canvas.width = W * dpr;
      canvas.height = H * dpr;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      if (mode === "depth") {
        drawDepth(ctx, W, H, depth, tokenDecimals, quoteDecimals, lastPriceRaw);
      } else {
        drawKlines(ctx, W, H, klines, tokenDecimals, quoteDecimals, lastPriceRaw);
      }
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [mode, klines, depth, tokenDecimals, quoteDecimals, lastPriceRaw]);

  return (
    <div className="bookChartCanvasBox" ref={wrapRef}>
      <canvas ref={canvasRef} />
    </div>
  );
};

function drawEmptyState(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  text: string
) {
  ctx.strokeStyle = "rgba(255,255,255,0.045)";
  ctx.lineWidth = 1;
  for (let i = 1; i <= 3; i += 1) {
    const y = (H / 4) * i;
    ctx.beginPath();
    ctx.moveTo(12, y);
    ctx.lineTo(W - 12, y);
    ctx.stroke();
  }
  ctx.fillStyle = "rgba(245,246,241,0.38)";
  ctx.font = '12px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = "center";
  ctx.fillText(text, W / 2, H / 2 + 4);
  ctx.textAlign = "left";
}

function drawDepth(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  depth: OrderbookDepthSnapshot | null,
  tokenDecimals: number,
  quoteDecimals: number,
  lastPriceRaw?: string
) {
  const bids = depth?.bids || [];
  const asks = depth?.asks || [];
  if (bids.length === 0 && asks.length === 0) {
    drawEmptyState(ctx, W, H, "No live depth levels for this pair yet");
    return;
  }

  const padL = 12;
  const padR = 12;
  const padT = 22;
  const padB = 26;
  const cw = W - padL - padR;
  const ch = H - padT - padB;
  const midX = padL + cw * 0.5;

  ctx.strokeStyle = "rgba(255,255,255,0.05)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 3; i += 1) {
    const y = padT + (ch / 3) * i;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(W - padR, y);
    ctx.stroke();
  }

  let cB = 0;
  const bidPts = bids.map((b) => {
    cB += b.tokenAmount;
    return cB;
  });
  let cA = 0;
  const askPts = asks.map((a) => {
    cA += a.tokenAmount;
    return cA;
  });
  const maxCum = Math.max(cB, cA, 1) * 1.15;

  if (bidPts.length > 0) {
    ctx.beginPath();
    ctx.moveTo(midX - 5, padT + ch);
    bidPts.forEach((v, i) => {
      const x = midX - 5 - ((i + 1) / bidPts.length) * (cw * 0.46);
      const y = padT + ch - (v / maxCum) * ch;
      ctx.lineTo(x, y);
    });
    ctx.lineTo(padL, padT + ch);
    ctx.closePath();
    const gB = ctx.createLinearGradient(0, padT, 0, padT + ch);
    gB.addColorStop(0, "rgba(212,246,107,0.34)");
    gB.addColorStop(1, "rgba(212,246,107,0.02)");
    ctx.fillStyle = gB;
    ctx.fill();
    ctx.strokeStyle = "#d4f66b";
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  if (askPts.length > 0) {
    ctx.beginPath();
    ctx.moveTo(midX + 5, padT + ch);
    askPts.forEach((v, i) => {
      const x = midX + 5 + ((i + 1) / askPts.length) * (cw * 0.46);
      const y = padT + ch - (v / maxCum) * ch;
      ctx.lineTo(x, y);
    });
    ctx.lineTo(W - padR, padT + ch);
    ctx.closePath();
    const gA = ctx.createLinearGradient(0, padT, 0, padT + ch);
    gA.addColorStop(0, "rgba(242,85,85,0.34)");
    gA.addColorStop(1, "rgba(242,85,85,0.02)");
    ctx.fillStyle = gA;
    ctx.fill();
    ctx.strokeStyle = "#f25555";
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  ctx.fillStyle = "rgba(245,246,241,0.52)";
  ctx.font = '10.5px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText("Bid Depth", padL + 6, padT + 12);
  ctx.textAlign = "right";
  ctx.fillText("Ask Depth", W - padR - 6, padT + 12);

  const midHuman = rawPriceToHumanNumber(
    lastPriceRaw || depth?.bestBid || depth?.bestAsk,
    tokenDecimals,
    quoteDecimals
  );
  if (midHuman > 0) {
    ctx.textAlign = "center";
    ctx.fillStyle = "#d4f66b";
    ctx.fillText(formatHumanPriceNumber(midHuman), midX, H - 7);
  }
  ctx.textAlign = "left";
}

function drawKlines(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  klines: OrderbookKlineBar[],
  tokenDecimals: number,
  quoteDecimals: number,
  lastPriceRaw?: string
) {
  if (!klines || klines.length === 0) {
    drawEmptyState(ctx, W, H, "Awaiting on-chain trades to build K-line bars");
    return;
  }

  const parsed = klines
    .map((k) => ({
      o: rawPriceToHumanNumber(k.open, tokenDecimals, quoteDecimals),
      h: rawPriceToHumanNumber(k.high, tokenDecimals, quoteDecimals),
      l: rawPriceToHumanNumber(k.low, tokenDecimals, quoteDecimals),
      c: rawPriceToHumanNumber(k.close, tokenDecimals, quoteDecimals),
      v: Math.max(0, Number(k.volumeToken || 0)),
    }))
    .filter((k) => k.h > 0 && k.l > 0);

  if (parsed.length === 0) {
    drawEmptyState(ctx, W, H, "Awaiting on-chain trades to build K-line bars");
    return;
  }

  const padL = 8;
  const padR = 76;
  const padT = 16;
  const padB = 18;
  const cw = W - padL - padR;
  const ch = H - padT - padB;
  const volH = ch * 0.22;
  const priceH = ch - volH - 10;

  let hi = Math.max(...parsed.map((c) => c.h));
  let lo = Math.min(...parsed.map((c) => c.l));
  if (hi <= lo) {
    hi *= 1.02;
    lo *= 0.98;
  } else {
    const pad = (hi - lo) * 0.08;
    hi += pad;
    lo = Math.max(0, lo - pad);
  }
  const maxV = Math.max(...parsed.map((c) => c.v), 1);
  const yOf = (v: number) => padT + ((hi - v) / (hi - lo)) * priceH;

  const lastClose =
    rawPriceToHumanNumber(lastPriceRaw, tokenDecimals, quoteDecimals) ||
    parsed[parsed.length - 1].c;
  const ly = Math.max(padT + 9, Math.min(padT + priceH - 9, yOf(lastClose)));

  ctx.strokeStyle = "rgba(255,255,255,0.05)";
  ctx.fillStyle = "rgba(245,246,241,0.44)";
  ctx.font = '10.5px "JetBrains Mono", ui-monospace, monospace';
  for (let i = 0; i <= 3; i += 1) {
    const y = padT + (priceH / 3) * i;
    const val = hi - ((hi - lo) / 3) * i;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(W - padR, y);
    ctx.stroke();
    if (Math.abs(y - ly) > 15) {
      ctx.fillText(formatHumanPriceNumber(val), W - padR + 6, y + 3.5);
    }
  }

  const slots = Math.max(parsed.length, 16);
  const step = cw / slots;
  const bw = Math.max(3, Math.min(14, step * 0.6));
  const startOffset = slots - parsed.length;

  parsed.forEach((c, idx) => {
    const x = padL + (startOffset + idx) * step + step * 0.5;
    const up = c.c >= c.o;
    const col = up ? "#d4f66b" : "#f25555";

    ctx.strokeStyle = col;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(x, yOf(c.h));
    ctx.lineTo(x, yOf(c.l));
    ctx.stroke();

    const y1 = yOf(Math.max(c.o, c.c));
    const y2 = yOf(Math.min(c.o, c.c));
    ctx.fillStyle = col;
    ctx.fillRect(x - bw / 2, y1, bw, Math.max(1.8, y2 - y1));

    const vh = (c.v / maxV) * volH;
    ctx.fillStyle = up ? "rgba(212,246,107,0.22)" : "rgba(242,85,85,0.22)";
    ctx.fillRect(x - bw / 2, padT + ch - vh, bw, vh);
  });

  ctx.setLineDash([3, 4]);
  ctx.strokeStyle = "rgba(212,246,107,0.5)";
  ctx.beginPath();
  ctx.moveTo(padL, ly);
  ctx.lineTo(W - padR, ly);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = "#d4f66b";
  ctx.fillRect(W - padR + 2, ly - 9, padR - 4, 18);
  ctx.fillStyle = "#000000";
  ctx.font = 'bold 10px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(formatHumanPriceNumber(lastClose), W - padR + 5, ly + 3.5);
}
