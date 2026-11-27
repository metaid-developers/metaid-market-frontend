import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { message } from "antd";
import {
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  WalletOutlined,
} from "@ant-design/icons";
import { history, useModel, useParams } from "umi";
import mvcIcon from "@/assets/mvc.png";
import Trans from "@/components/Trans";
import {
  OrderbookDepthSnapshot,
  OrderbookKlineBar,
  OrderbookLiveOrder,
  OrderbookPairSummary,
  OrderbookPrepareResult,
  OrderbookRoutePlan,
  OrderbookSignRequestItem,
  OrderbookTradeRecord,
  OrderbookUserSignatureInput,
  OrderbookWSMessage,
  fetchMetaletMvcBalances,
  fetchOrderbookDepth,
  fetchOrderbookKlines,
  fetchOrderbookOrders,
  fetchOrderbookPairs,
  fetchOrderbookTrades,
  getOrderbookWsUrl,
  prepareOrderbookCancel,
  prepareOrderbookPlace,
  prepareOrderbookTake,
  quoteOrderbookTake,
  signOrderbookInputWithMetalet,
  submitOrderbookFinalize,
} from "@/services/orderbookApi";
import { BookChart } from "./components/BookChart";
import { BookSignModal, BookSignModalState } from "./components/SignModal";
import {
  ORDER_ASK_V2_CODEHASH,
  ORDER_BID_V2_CODEHASH,
  SPACE_DECIMALS,
  formatClockTime,
  formatHumanPriceFromRaw,
  formatHumanPriceNumber,
  formatRawAmount,
  formatSignedPct,
  formatSpreadPct,
  getMvcExplorerTxUrl,
  getTokenAccentColor,
  humanPriceToContractFraction,
  parseAmountToRaw,
  pow10BigInt,
  rawPriceToHumanNumber,
  shortHash,
} from "./utils";
import "./index.less";

const TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
const PRECISION_OPTIONS = [
  { label: "Raw (0)", value: 0 },
  { label: "1e-2", value: 2 },
  { label: "1e-4", value: 4 },
  { label: "1e-6", value: 6 },
  { label: "1e-8", value: 8 },
];

const INITIAL_MODAL: BookSignModalState = {
  open: false,
  title: "",
  summary: "",
  hasSoftLock: false,
  lockSecondsLeft: 25,
  stage: "preparing",
  currentStep: 0,
  totalSteps: 1,
  signedInputs: 0,
  totalInputsInStep: 0,
  txids: [],
};

export default function BookPage() {
  const { network } = useModel("wallet");
  const { pair: routePair } = useParams<{ pair?: string }>();

  // Market & Pair state
  const [pairs, setPairs] = useState<OrderbookPairSummary[]>([]);
  const [customPairs, setCustomPairs] = useState<OrderbookPairSummary[]>([]);
  const [lastSeq, setLastSeq] = useState<number>(0);
  const [selectedPairKey, setSelectedPairKey] = useState<string>(
    routePair ? decodeURIComponent(routePair).toLowerCase() : ""
  );
  const [loadingPairs, setLoadingPairs] = useState<boolean>(true);
  const [apiNotice, setApiNotice] = useState<string>("");

  // Custom pair drawer
  const [showCustomPair, setShowCustomPair] = useState<boolean>(false);
  const [customCodeHash, setCustomCodeHash] = useState<string>("");
  const [customTokenID, setCustomTokenID] = useState<string>("");
  const [customSymbol, setCustomSymbol] = useState<string>("");
  const [customDecimals, setCustomDecimals] = useState<string>("8");

  // Live Orderbook / Trades / Klines / User Orders
  const [precision, setPrecision] = useState<number>(0);
  const [depth, setDepth] = useState<OrderbookDepthSnapshot | null>(null);
  const [trades, setTrades] = useState<OrderbookTradeRecord[]>([]);
  const [klines, setKlines] = useState<OrderbookKlineBar[]>([]);
  const [chartTab, setChartTab] = useState<"kline" | "depth">("kline");
  const [timeframe, setTimeframe] = useState<string>("15m");
  const [ordersTab, setOrdersTab] = useState<"open" | "filled">("open");
  const [userOrders, setUserOrders] = useState<OrderbookLiveOrder[]>([]);
  const [wsConnected, setWsConnected] = useState<boolean>(false);

  // Metalet MVC Wallet State
  const [mvcAddress, setMvcAddress] = useState<string>("");
  const [connectingMvc, setConnectingMvc] = useState<boolean>(false);
  const [spaceSats, setSpaceSats] = useState<bigint>(BigInt(0));
  const [tokenBalances, setTokenBalances] = useState<Record<string, bigint>>({});

  // Execution Studio State
  const [orderType, setOrderType] = useState<"limit" | "market">("limit");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [priceInput, setPriceInput] = useState<string>("");
  const [amountInput, setAmountInput] = useState<string>("");
  const [minFillInput, setMinFillInput] = useState<string>("");
  const [activePct, setActivePct] = useState<number | null>(null);

  // Market Smart Order Router Quote
  const [routePlan, setRoutePlan] = useState<OrderbookRoutePlan | null>(null);
  const [quoteLoading, setQuoteLoading] = useState<boolean>(false);
  const [quoteError, setQuoteError] = useState<string>("");

  // 2-Step Signing Modal State
  const [signModal, setSignModal] = useState<BookSignModalState>(INITIAL_MODAL);
  const lockTimerRef = useRef<number | null>(null);

  const allPairs = useMemo(() => {
    const seen = new Set<string>();
    const out: OrderbookPairSummary[] = [];
    for (const p of [...pairs, ...customPairs]) {
      const k = p.pairKey.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push(p);
      }
    }
    return out;
  }, [pairs, customPairs]);

  const activePair = useMemo(() => {
    if (allPairs.length === 0) return undefined;
    return (
      allPairs.find((p) => p.pairKey.toLowerCase() === selectedPairKey) ||
      allPairs[0]
    );
  }, [allPairs, selectedPairKey]);

  const tokenSymbol = activePair?.symbol || "TOKEN";
  const tokenDecimals = activePair?.decimals ?? 8;
  const activePairKey = activePair?.pairKey || "";
  const activeTokenBalanceRaw = activePairKey
    ? tokenBalances[activePairKey.toLowerCase()] || BigInt(0)
    : BigInt(0);

  // Connect Metalet MVC wallet
  const refreshWalletBalances = useCallback(async () => {
    if (!mvcAddress) return;
    const { spaceSats: s, tokensByPairKey } = await fetchMetaletMvcBalances();
    setSpaceSats(s);
    setTokenBalances(tokensByPairKey);
  }, [mvcAddress]);

  const connectMvcWallet = useCallback(async () => {
    const wallet = (window as any).metaidwallet;
    if (!wallet || typeof wallet.getAddress !== "function") {
      message.warning("Please install Metalet wallet extension first.");
      window.open(
        "https://chromewebstore.google.com/detail/metalet/lbjapbcmmceacocpimbpbidpgmlmoaao",
        "_blank"
      );
      return;
    }
    setConnectingMvc(true);
    try {
      if (typeof wallet.connect === "function") {
        await wallet.connect().catch(() => undefined);
      }
      const res = await wallet.getAddress();
      const addr = typeof res === "string" ? res : res?.address || "";
      if (!addr) {
        throw new Error("Unable to read MVC address from Metalet");
      }
      setMvcAddress(addr);
      const { spaceSats: s, tokensByPairKey } = await fetchMetaletMvcBalances();
      setSpaceSats(s);
      setTokenBalances(tokensByPairKey);
    } catch (err: any) {
      message.error(err?.message || "Failed to connect Metalet MVC wallet");
    } finally {
      setConnectingMvc(false);
    }
  }, []);

  // Auto-detect existing Metalet MVC address silently
  useEffect(() => {
    const wallet = (window as any).metaidwallet;
    if (!wallet || typeof wallet.getAddress !== "function") return;
    wallet
      .getAddress()
      .then((res: any) => {
        const addr = typeof res === "string" ? res : res?.address || "";
        if (addr) setMvcAddress(addr);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void refreshWalletBalances();
  }, [refreshWalletBalances]);

  // Load Pairs list
  const loadPairs = useCallback(async () => {
    setLoadingPairs(true);
    try {
      const { pairs: list, lastSeq: seq } = await fetchOrderbookPairs(network);
      setPairs(list);
      setLastSeq(seq);
      setApiNotice("");
      if (!selectedPairKey && list.length > 0) {
        setSelectedPairKey(list[0].pairKey.toLowerCase());
      }
    } catch (err: any) {
      setApiNotice(err?.message || "Orderbook API unreachable");
    } finally {
      setLoadingPairs(false);
    }
  }, [network, selectedPairKey]);

  useEffect(() => {
    void loadPairs();
  }, [loadPairs]);

  // Load Depth / Trades / Klines / User Orders for active pair
  const loadPairData = useCallback(async () => {
    if (!activePairKey) return;
    try {
      const [d, tr, kl] = await Promise.all([
        fetchOrderbookDepth(network, activePairKey, precision, 24),
        fetchOrderbookTrades(network, activePairKey, 40),
        fetchOrderbookKlines(network, activePairKey, timeframe, 120),
      ]);
      setDepth(d);
      setTrades(tr);
      setKlines(kl);
      setApiNotice("");
    } catch (err: any) {
      setApiNotice(err?.message || "Failed to sync orderbook snapshot");
    }
  }, [network, activePairKey, precision, timeframe]);

  const loadUserOrders = useCallback(async () => {
    if (!mvcAddress) {
      setUserOrders([]);
      return;
    }
    try {
      const list = await fetchOrderbookOrders(network, {
        address: mvcAddress,
        status: "open",
      });
      setUserOrders(list);
    } catch {
      // keep previous list on transient error
    }
  }, [network, mvcAddress]);

  useEffect(() => {
    void loadPairData();
  }, [loadPairData]);

  useEffect(() => {
    void loadUserOrders();
  }, [loadUserOrders]);

  // Pre-fill price when switching pair if empty
  useEffect(() => {
    if (!activePair) return;
    const refRaw = activePair.lastPrice || activePair.bestBid || activePair.bestAsk;
    const human = rawPriceToHumanNumber(refRaw, tokenDecimals);
    if (human > 0) {
      setPriceInput(formatHumanPriceNumber(human));
    } else {
      setPriceInput("");
    }
    setRoutePlan(null);
    setQuoteError("");
  }, [activePairKey, tokenDecimals]);

  // Live RFC 6455 WebSocket subscription + reconnect
  useEffect(() => {
    if (!activePairKey) return;
    let ws: WebSocket | null = null;
    let pingTimer: number | null = null;
    let retryTimer: number | null = null;
    let closedByEffect = false;

    const connectWs = () => {
      if (closedByEffect) return;
      try {
        const url = getOrderbookWsUrl(network, activePairKey, mvcAddress || undefined);
        ws = new WebSocket(url);
        ws.onopen = () => {
          setWsConnected(true);
          ws?.send(
            JSON.stringify({ op: "subscribe", channel: "depth", pair: activePairKey })
          );
          ws?.send(
            JSON.stringify({ op: "subscribe", channel: "trades", pair: activePairKey })
          );
          if (mvcAddress) {
            ws?.send(
              JSON.stringify({ op: "subscribe", channel: "orders", address: mvcAddress })
            );
          }
          pingTimer = window.setInterval(() => {
            if (ws?.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ op: "ping" }));
            }
          }, 25000);
        };
        ws.onmessage = (evt) => {
          try {
            const msg = JSON.parse(evt.data) as OrderbookWSMessage;
            if (msg.channel === "depth" && msg.data && precision === 0) {
              setDepth(msg.data as OrderbookDepthSnapshot);
            } else if (msg.channel === "depth") {
              void fetchOrderbookDepth(network, activePairKey, precision, 24)
                .then(setDepth)
                .catch(() => undefined);
            } else if (msg.channel === "trades" && msg.data) {
              const incoming = msg.data as OrderbookTradeRecord;
              setTrades((prev) => {
                const next = [
                  incoming,
                  ...prev.filter((t) => t.tradeKey !== incoming.tradeKey),
                ];
                return next.slice(0, 50);
              });
            } else if (msg.channel === "orders") {
              void loadUserOrders();
            }
          } catch {
            // ignore malformed frame
          }
        };
        ws.onclose = () => {
          setWsConnected(false);
          if (pingTimer) window.clearInterval(pingTimer);
          if (!closedByEffect) {
            retryTimer = window.setTimeout(connectWs, 5000);
          }
        };
        ws.onerror = () => {
          ws?.close();
        };
      } catch {
        setWsConnected(false);
      }
    };

    connectWs();
    return () => {
      closedByEffect = true;
      if (pingTimer) window.clearInterval(pingTimer);
      if (retryTimer) window.clearTimeout(retryTimer);
      ws?.close();
    };
  }, [network, activePairKey, mvcAddress, precision, loadUserOrders]);

  // Periodic fallback polling when WS is offline
  useEffect(() => {
    if (wsConnected || !activePairKey) return;
    const t = window.setInterval(() => {
      void loadPairData();
      void loadUserOrders();
    }, 10000);
    return () => window.clearInterval(t);
  }, [wsConnected, activePairKey, loadPairData, loadUserOrders]);

  // Debounced Market Smart Order Router Quote
  useEffect(() => {
    if (orderType !== "market" || !activePair) {
      setRoutePlan(null);
      setQuoteError("");
      return;
    }
    const targetRaw = parseAmountToRaw(amountInput, tokenDecimals);
    if (targetRaw <= BigInt(0) || targetRaw > BigInt(Number.MAX_SAFE_INTEGER)) {
      setRoutePlan(null);
      setQuoteError("");
      return;
    }

    const timer = window.setTimeout(async () => {
      setQuoteLoading(true);
      setQuoteError("");
      try {
        const plan = await quoteOrderbookTake(network, {
          pairKey: activePair.pairKey,
          tokenCodeHash: activePair.tokenCodeHash,
          tokenID: activePair.tokenID,
          side,
          targetToken: Number(targetRaw),
        });
        setRoutePlan(plan);
      } catch (err: any) {
        setRoutePlan(null);
        setQuoteError(err?.message || "Insufficient liquidity for requested amount");
      } finally {
        setQuoteLoading(false);
      }
    }, 260);

    return () => window.clearTimeout(timer);
  }, [orderType, activePair, amountInput, tokenDecimals, side, network]);

  // Computed KPI values
  const kpiStats = useMemo(() => {
    const highs = klines.map((k) => rawPriceToHumanNumber(k.high, tokenDecimals)).filter((x) => x > 0);
    const lows = klines.map((k) => rawPriceToHumanNumber(k.low, tokenDecimals)).filter((x) => x > 0);
    const high = highs.length > 0 ? formatHumanPriceNumber(Math.max(...highs)) : "—";
    const low = lows.length > 0 ? formatHumanPriceNumber(Math.min(...lows)) : "—";
    const vol = activePair
      ? `${formatRawAmount(String(activePair.volume24hToken || 0), tokenDecimals, 2)} ${tokenSymbol}`
      : "—";
    const utxos = activePair ? `${activePair.askCount}A · ${activePair.bidCount}B` : "0A · 0B";
    return { high, low, vol, utxos };
  }, [klines, tokenDecimals, activePair, tokenSymbol]);

  // Effective estimated SPACE total & fee
  const estimatedTotals = useMemo(() => {
    if (orderType === "market") {
      if (!routePlan) {
        return { totalSpace: "0", feeSpace: "0" };
      }
      return {
        totalSpace: formatRawAmount(String(routePlan.totalTakerSats), SPACE_DECIMALS, 6),
        feeSpace: formatRawAmount(String(routePlan.totalFeeSats), SPACE_DECIMALS, 6),
      };
    }
    const px = Number(priceInput);
    const amt = Number(amountInput);
    if (!Number.isFinite(px) || !Number.isFinite(amt) || px <= 0 || amt <= 0) {
      return { totalSpace: "0", feeSpace: "0" };
    }
    return {
      totalSpace: (px * amt).toFixed(6),
      feeSpace: "0",
    };
  }, [orderType, routePlan, priceInput, amountInput]);

  // Clean up Soft-Lock timer
  const stopLockTimer = useCallback(() => {
    if (lockTimerRef.current) {
      window.clearInterval(lockTimerRef.current);
      lockTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => stopLockTimer(), [stopLockTimer]);

  // Execute 2-Step Non-Custodial Metalet Flow (Place / Take / Cancel)
  const runMetaletOrderbookFlow = useCallback(
    async (opts: {
      kind: "place" | "take" | "cancel";
      title: string;
      summary: string;
      hasSoftLock: boolean;
      prepareFn: () => Promise<OrderbookPrepareResult>;
    }) => {
      stopLockTimer();
      setSignModal({
        open: true,
        title: opts.title,
        summary: opts.summary,
        hasSoftLock: opts.hasSoftLock,
        lockSecondsLeft: 25,
        stage: "preparing",
        currentStep: 0,
        totalSteps: 1,
        signedInputs: 0,
        totalInputsInStep: 0,
        txids: [],
      });

      try {
        const draft = await opts.prepareFn();

        if (opts.hasSoftLock) {
          let sec = 25;
          lockTimerRef.current = window.setInterval(() => {
            sec = Math.max(0, sec - 1);
            setSignModal((prev) => ({ ...prev, lockSecondsLeft: sec }));
          }, 1000);
        }

        let currentStep = draft.step || 0;
        let totalSteps = draft.totalSteps || 1;
        let pendingReqs: OrderbookSignRequestItem[] = draft.signRequests || [];
        let finalTxids: string[] = [];

        while (true) {
          setSignModal((prev) => ({
            ...prev,
            stage: "signing",
            currentStep,
            totalSteps,
            signedInputs: 0,
            totalInputsInStep: pendingReqs.length,
          }));

          const sigs: OrderbookUserSignatureInput[] = [];
          for (let i = 0; i < pendingReqs.length; i += 1) {
            const sig = await signOrderbookInputWithMetalet(pendingReqs[i]);
            sigs.push(sig);
            setSignModal((prev) => ({ ...prev, signedInputs: i + 1 }));
          }

          setSignModal((prev) => ({ ...prev, stage: "finalizing" }));
          const fin = await submitOrderbookFinalize(network, opts.kind, {
            draftId: draft.draftId,
            signatures: sigs,
            broadcast: true,
          });

          if (
            fin.status === "awaiting_signature" &&
            Array.isArray(fin.signRequests) &&
            fin.signRequests.length > 0
          ) {
            currentStep = fin.step ?? currentStep + 1;
            totalSteps = fin.totalSteps ?? Math.max(totalSteps, currentStep + 1);
            pendingReqs = fin.signRequests;
            continue;
          }

          finalTxids = fin.txids || [];
          break;
        }

        stopLockTimer();
        setSignModal((prev) => ({
          ...prev,
          stage: "done",
          txids: finalTxids,
        }));
        message.success("Transaction broadcasted (0-conf)");
        void loadPairData();
        void loadUserOrders();
        void loadPairs();
        void refreshWalletBalances();
      } catch (err: any) {
        stopLockTimer();
        setSignModal((prev) => ({
          ...prev,
          stage: "error",
          error: err?.message || "Orderbook execution failed",
        }));
      }
    },
    [network, stopLockTimer, loadPairData, loadUserOrders, loadPairs, refreshWalletBalances]
  );

  // Submit Limit or Market Order
  const handleSubmitOrder = async () => {
    if (!mvcAddress) {
      await connectMvcWallet();
      return;
    }
    if (!activePair) {
      message.warning("Please select or add a token pair first.");
      return;
    }

    const tokenAmountRaw = parseAmountToRaw(amountInput, tokenDecimals);
    if (tokenAmountRaw <= BigInt(0)) {
      message.warning("Please enter a valid token amount.");
      return;
    }

    if (orderType === "market") {
      if (tokenAmountRaw > BigInt(Number.MAX_SAFE_INTEGER)) {
        message.error("Requested token raw amount exceeds safe range.");
        return;
      }
      await runMetaletOrderbookFlow({
        kind: "take",
        title: `Market ${side === "buy" ? "Buy" : "Sell"} · Smart Order Router`,
        summary: `${side === "buy" ? "Buy" : "Sell"} ${amountInput} ${tokenSymbol} via Smart Order Router (${routePlan?.legs.length || 1} UTXO leg(s), 25s Soft-Lock protected).`,
        hasSoftLock: true,
        prepareFn: () =>
          prepareOrderbookTake(network, {
            takerAddress: mvcAddress,
            pairKey: activePair.pairKey,
            tokenCodeHash: activePair.tokenCodeHash,
            tokenID: activePair.tokenID,
            side,
            targetToken: Number(tokenAmountRaw),
          }),
      });
      return;
    }

    // Limit Order (OrderAskV2 or OrderBidV2)
    const frac = humanPriceToContractFraction(priceInput, tokenDecimals);
    if (!frac) {
      message.warning("Please enter a valid limit price.");
      return;
    }

    const customMinRaw = minFillInput.trim()
      ? parseAmountToRaw(minFillInput, tokenDecimals)
      : BigInt(0);

    if (side === "sell") {
      const defaultMin = tokenAmountRaw / BigInt(100) || BigInt(1);
      const minFillRaw = customMinRaw > BigInt(0) && customMinRaw <= tokenAmountRaw ? customMinRaw : defaultMin;
      await runMetaletOrderbookFlow({
        kind: "place",
        title: `Place Limit Ask · OrderAskV2`,
        summary: `Lock ${amountInput} ${tokenSymbol} at ${priceInput} SPACE/${tokenSymbol} (Maker 0% fee, Partial Fill enabled).`,
        hasSoftLock: false,
        prepareFn: () =>
          prepareOrderbookPlace(network, {
            side: "ask",
            makerAddress: mvcAddress,
            tokenCodeHash: activePair.tokenCodeHash,
            tokenID: activePair.tokenID,
            tokenAmount: tokenAmountRaw.toString(),
            priceNum: frac.priceNum,
            priceDen: frac.priceDen,
            minFillAmount: minFillRaw.toString(),
          }),
      });
    } else {
      // Bid locks SPACE sats = ceil(tokenAmountRaw * priceNum / priceDen)
      const pNum = BigInt(frac.priceNum);
      const pDen = BigInt(frac.priceDen);
      const spendSats = (tokenAmountRaw * pNum + pDen - BigInt(1)) / pDen;
      if (spendSats < BigInt(600)) {
        message.warning("Order total must be at least 600 sats to satisfy MVC dust rules.");
        return;
      }
      const defaultMinSats = spendSats / BigInt(20) > BigInt(600) ? spendSats / BigInt(20) : BigInt(600);
      const minFillSats =
        customMinRaw > BigInt(0)
          ? (customMinRaw * pNum + pDen - BigInt(1)) / pDen
          : defaultMinSats;
      const clampedMinSats = minFillSats > spendSats ? spendSats : minFillSats < BigInt(546) ? BigInt(546) : minFillSats;

      await runMetaletOrderbookFlow({
        kind: "place",
        title: `Place Limit Bid · OrderBidV2`,
        summary: `Lock ${formatRawAmount(spendSats, SPACE_DECIMALS, 6)} SPACE to buy ${amountInput} ${tokenSymbol} at ${priceInput} SPACE (Maker 0% fee, Partial Fill enabled).`,
        hasSoftLock: false,
        prepareFn: () =>
          prepareOrderbookPlace(network, {
            side: "bid",
            makerAddress: mvcAddress,
            tokenCodeHash: activePair.tokenCodeHash,
            tokenID: activePair.tokenID,
            spendSats: spendSats.toString(),
            priceNum: frac.priceNum,
            priceDen: frac.priceDen,
            minFillAmount: clampedMinSats.toString(),
          }),
      });
    }
  };

  // Cancel Live Order
  const handleCancelOrder = async (ord: OrderbookLiveOrder) => {
    if (!mvcAddress) {
      await connectMvcWallet();
      return;
    }
    const ordSide = ord.sideName === "bid" || ord.side === 2 ? "bid" : "ask";
    await runMetaletOrderbookFlow({
      kind: "cancel",
      title: `Cancel ${ordSide === "ask" ? "OrderAskV2" : "OrderBidV2"}`,
      summary: `Unlock outpoint ${shortHash(ord.txid, 8, 6)}:${ord.vout} and return remaining assets directly to ${shortHash(mvcAddress, 8, 6)}.`,
      hasSoftLock: true,
      prepareFn: () =>
        prepareOrderbookCancel(network, {
          makerAddress: mvcAddress,
          side: ordSide,
          orderTxid: ord.txid,
          orderVout: ord.vout,
          tokenTxid: ord.tokenTxid,
          tokenVout: ord.tokenVout,
        }),
    });
  };

  // Percentage quick-fill
  const handlePctSelect = (pct: number) => {
    setActivePct(pct);
    const px = Number(priceInput) || rawPriceToHumanNumber(depth?.bestAsk || depth?.bestBid || activePair?.lastPrice, tokenDecimals);
    if (side === "buy") {
      if (spaceSats <= BigInt(0) || px <= 0) return;
      const spendHuman = (Number(spaceSats) / 1e8) * (pct / 100);
      const qty = Math.max(0, spendHuman / px);
      setAmountInput(qty > 100 ? qty.toFixed(2) : qty.toFixed(4));
    } else {
      if (activeTokenBalanceRaw <= BigInt(0)) return;
      const scaled = (activeTokenBalanceRaw * BigInt(pct)) / BigInt(100);
      setAmountInput(formatRawAmount(scaled, tokenDecimals, 4).replace(/,/g, ""));
    }
  };

  // Fill BBO price
  const handleFillBbo = () => {
    const raw =
      side === "buy"
        ? depth?.bestBid || activePair?.bestBid || depth?.bestAsk || activePair?.lastPrice
        : depth?.bestAsk || activePair?.bestAsk || depth?.bestBid || activePair?.lastPrice;
    const h = rawPriceToHumanNumber(raw, tokenDecimals);
    if (h > 0) setPriceInput(formatHumanPriceNumber(h));
  };

  // Add custom FT pair locally so Maker can bootstrap a new pair
  const handleAddCustomPair = () => {
    const ch = customCodeHash.trim().toLowerCase();
    const tid = customTokenID.trim().toLowerCase();
    const sym = customSymbol.trim().toUpperCase() || "TOKEN";
    const dec = Math.max(0, Math.min(18, parseInt(customDecimals, 10) || 8));
    if (ch.length !== 40 || tid.length !== 40) {
      message.warning("tokenCodeHash and tokenID must each be 40-char hex strings.");
      return;
    }
    const pairKey = `${ch}:${tid}`;
    const newPair: OrderbookPairSummary = {
      pairKey,
      tokenCodeHash: ch,
      tokenID: tid,
      symbol: sym,
      decimals: dec,
      bestBid: "",
      bestAsk: "",
      lastPrice: "",
      change24hPct: "0",
      volume24hToken: 0,
      volume24hSats: 0,
      askCount: 0,
      bidCount: 0,
    };
    setCustomPairs((prev) => [newPair, ...prev.filter((p) => p.pairKey !== pairKey)]);
    setSelectedPairKey(pairKey);
    setShowCustomPair(false);
    history.replace(`/book/${encodeURIComponent(pairKey)}`);
  };

  // Prepare Ask/Bid rows (Asks sorted highest->lowest toward spread)
  const displayAsks = useMemo(() => {
    const list = (depth?.asks || []).slice(0, 8);
    return [...list].reverse();
  }, [depth]);
  const displayBids = useMemo(() => (depth?.bids || []).slice(0, 8), [depth]);
  const maxAskQty = useMemo(
    () => Math.max(...displayAsks.map((x) => x.tokenAmount), 1),
    [displayAsks]
  );
  const maxBidQty = useMemo(
    () => Math.max(...displayBids.map((x) => x.tokenAmount), 1),
    [displayBids]
  );

  const midPriceRaw = activePair?.lastPrice || depth?.bestBid || depth?.bestAsk || "";
  const midPriceHuman = formatHumanPriceFromRaw(midPriceRaw, tokenDecimals);
  const spreadPct = formatSpreadPct(depth?.bestAsk, depth?.bestBid);

  return (
    <div className="bookPage">
      {/* Top Status & MVC Wallet Bar */}
      <div className="bookTopBar">
        <div className="bookTopLeft">
          <div className="bookLiveChip">
            <span className={`bookLiveDot ${wsConnected ? "" : "offline"}`} />
            <span>
              {wsConnected ? "Orderbook V2 · 0-conf WS" : "Orderbook V2 · HTTP Sync"}
              {lastSeq > 0 ? ` · Seq #${lastSeq.toLocaleString()}` : ""}
            </span>
          </div>
          {apiNotice && (
            <div className="bookLiveChip" style={{ color: "#fbbf24", borderColor: "rgba(245,158,11,0.34)" }}>
              {apiNotice}
            </div>
          )}
        </div>

        <div className="bookTopActions">
          <button
            type="button"
            className="bookGhostPill"
            onClick={() => setShowCustomPair((v) => !v)}
          >
            <PlusOutlined />
            <Trans>Custom Pair</Trans>
          </button>
          <button
            type="button"
            className="bookGhostPill"
            onClick={() => {
              void loadPairs();
              void loadPairData();
              void loadUserOrders();
              void refreshWalletBalances();
            }}
          >
            <ReloadOutlined />
            <Trans>Refresh</Trans>
          </button>

          {mvcAddress ? (
            <div className="bookWalletPill">
              <img src={mvcIcon} alt="MVC" className="bookTkIco" style={{ width: 18, height: 18 }} />
              <span>{shortHash(mvcAddress, 5, 4)}</span>
              <span className="bal">
                {formatRawAmount(spaceSats, SPACE_DECIMALS, 4)} SPACE
              </span>
            </div>
          ) : (
            <button
              type="button"
              className="bookWalletPill"
              onClick={() => void connectMvcWallet()}
              disabled={connectingMvc}
            >
              <WalletOutlined style={{ color: "#d4f66b" }} />
              <span>
                {connectingMvc ? (
                  <Trans>Connecting...</Trans>
                ) : (
                  <Trans>Connect Metalet (MVC)</Trans>
                )}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Optional Custom Pair Input Bar */}
      {showCustomPair && (
        <div className="bookCustomPairBar">
          <input
            placeholder="tokenCodeHash (40 hex)"
            value={customCodeHash}
            onChange={(e) => setCustomCodeHash(e.target.value)}
          />
          <input
            placeholder="tokenID / genesis (40 hex)"
            value={customTokenID}
            onChange={(e) => setCustomTokenID(e.target.value)}
          />
          <input
            placeholder="Symbol (e.g. MVST)"
            value={customSymbol}
            onChange={(e) => setCustomSymbol(e.target.value)}
          />
          <input
            placeholder="Decimals"
            value={customDecimals}
            onChange={(e) => setCustomDecimals(e.target.value)}
          />
          <button
            type="button"
            className="bookCustomPairSubmit"
            onClick={handleAddCustomPair}
          >
            <Trans>Load Pair</Trans>
          </button>
        </div>
      )}

      {/* Horizontal 4-Up Pair Strip */}
      <section className="bookPairStrip">
        {allPairs.length > 0 ? (
          allPairs.slice(0, 8).map((p) => {
            const isAct = p.pairKey.toLowerCase() === activePairKey.toLowerCase();
            const chg = formatSignedPct(p.change24hPct);
            const accent = getTokenAccentColor(p.symbol || "TK");
            const pxText = formatHumanPriceFromRaw(
              p.lastPrice || p.bestBid || p.bestAsk,
              p.decimals ?? 8
            );
            return (
              <button
                type="button"
                key={p.pairKey}
                className={`bookPairTile ${isAct ? "active" : ""}`}
                onClick={() => {
                  setSelectedPairKey(p.pairKey.toLowerCase());
                  history.replace(`/book/${encodeURIComponent(p.pairKey)}`);
                }}
              >
                <div className="bookPairTop">
                  <div className="bookPairNameWrap">
                    <div className="bookPairIcons">
                      <span className="bookTkIco" style={{ background: accent }}>
                        {(p.symbol || "TK").slice(0, 2).toUpperCase()}
                      </span>
                      <img src={mvcIcon} alt="SPACE" className="bookTkIco" />
                    </div>
                    <span>{p.symbol || shortHash(p.tokenID, 4, 4)} / SPACE</span>
                  </div>
                  <span className={`bookPairChg ${chg.direction}`}>{chg.text}</span>
                </div>
                <div className="bookPairBot">
                  <span className="bookPairPrice">
                    {pxText}
                    <small>SPACE</small>
                  </span>
                  <span className="bookPairMeta">
                    {(p.askCount || 0) + (p.bidCount || 0)} UTXOs
                  </span>
                </div>
              </button>
            );
          })
        ) : (
          <div className="bookCard" style={{ gridColumn: "1 / -1", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <div className="bookCardTitle">
                {loadingPairs ? (
                  <Trans>Loading live Orderbook V2 pairs...</Trans>
                ) : (
                  <Trans>No live orders indexed on this network yet</Trans>
                )}
              </div>
              <div className="bookCardSub">
                <Trans>Click Custom Pair to enter any MVC MetaContract FT tokenCodeHash &amp; tokenID and place the first order.</Trans>
              </div>
            </div>
            <button
              type="button"
              className="bookGhostPill"
              onClick={() => setShowCustomPair(true)}
            >
              <PlusOutlined />
              <Trans>Custom Pair</Trans>
            </button>
          </div>
        )}
      </section>

      {/* 12-COLUMN TACTILE BENTO BOOK GRID */}
      <section className="bookBentoGrid">
        {/* LEFT 3 COLS: L2 AGGREGATED ORDERBOOK + LIVE FILLS */}
        <div className="bookColLeft">
          <div className="bookCard">
            <div className="bookCardHead">
              <span className="bookCardTitle">
                <Trans>L2 Order Book</Trans>
              </span>
              <select
                className="bookPrecSelect"
                value={precision}
                onChange={(e) => setPrecision(Number(e.target.value))}
              >
                {PRECISION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="bookObHeadRow">
              <span>
                <Trans>Price (SPACE)</Trans>
              </span>
              <span>
                <Trans>Size</Trans> ({tokenSymbol})
              </span>
              <span>
                <Trans>Total</Trans>
              </span>
            </div>

            <div className="bookObStack" style={{ justifyContent: "flex-end" }}>
              {displayAsks.length > 0 ? (
                displayAsks.map((lvl) => {
                  const pctW = Math.min(100, Math.round((lvl.tokenAmount / maxAskQty) * 94));
                  const pHuman = formatHumanPriceFromRaw(lvl.price, tokenDecimals);
                  return (
                    <button
                      type="button"
                      key={`a-${lvl.price}`}
                      className={`bookObRow ask ${(lvl.lockedCount || 0) > 0 ? "locked" : ""}`}
                      onClick={() => {
                        if (pHuman !== "—") setPriceInput(pHuman);
                        setOrderType("limit");
                        setSide("buy");
                      }}
                      title={
                        (lvl.lockedCount || 0) > 0
                          ? `${lvl.lockedCount} UTXO soft-locked (25s)`
                          : "Click to fill price"
                      }
                    >
                      <div className="bar" style={{ width: `${pctW}%` }} />
                      <span className="p">{pHuman}</span>
                      <span>
                        {formatRawAmount(String(lvl.tokenAmount), tokenDecimals, 2)}
                        <i className="cnt">×{lvl.orderCount}</i>
                      </span>
                      <span style={{ color: "var(--book-text-2)" }}>
                        {formatRawAmount(String(lvl.satsTotal), SPACE_DECIMALS, 3)}
                      </span>
                    </button>
                  );
                })
              ) : (
                <div className="bookEmptyHint">
                  <Trans>No open Ask orders</Trans>
                </div>
              )}
            </div>

            <div className="bookMidBanner">
              <div>
                <div className="bookMidPrice">{midPriceHuman}</div>
                <div className="bookMidSub">
                  {activePair ? `${tokenSymbol} / SPACE` : "—"}
                </div>
              </div>
              <div className="bookMidSpread">
                <strong>
                  <Trans>Spread</Trans> {spreadPct}
                </strong>
                <span>
                  <Trans>Click price to fill</Trans>
                </span>
              </div>
            </div>

            <div className="bookObStack">
              {displayBids.length > 0 ? (
                displayBids.map((lvl) => {
                  const pctW = Math.min(100, Math.round((lvl.tokenAmount / maxBidQty) * 94));
                  const pHuman = formatHumanPriceFromRaw(lvl.price, tokenDecimals);
                  return (
                    <button
                      type="button"
                      key={`b-${lvl.price}`}
                      className={`bookObRow bid ${(lvl.lockedCount || 0) > 0 ? "locked" : ""}`}
                      onClick={() => {
                        if (pHuman !== "—") setPriceInput(pHuman);
                        setOrderType("limit");
                        setSide("sell");
                      }}
                    >
                      <div className="bar" style={{ width: `${pctW}%` }} />
                      <span className="p">{pHuman}</span>
                      <span>
                        {formatRawAmount(String(lvl.tokenAmount), tokenDecimals, 2)}
                        <i className="cnt">×{lvl.orderCount}</i>
                      </span>
                      <span style={{ color: "var(--book-text-2)" }}>
                        {formatRawAmount(String(lvl.satsTotal), SPACE_DECIMALS, 3)}
                      </span>
                    </button>
                  );
                })
              ) : (
                <div className="bookEmptyHint">
                  <Trans>No open Bid orders</Trans>
                </div>
              )}
            </div>
          </div>

          {/* Companion Live Fills Bento Card */}
          <div className="bookCard">
            <div className="bookCardHead">
              <span className="bookCardTitle">
                <Trans>Live Fills</Trans>
              </span>
              <span style={{ fontFamily: "var(--book-mono)", fontSize: 10.5, color: "var(--book-lime)" }}>
                ● 0-conf
              </span>
            </div>
            <div className="bookFillsList">
              {trades.length > 0 ? (
                trades.slice(0, 8).map((t) => (
                  <a
                    key={t.tradeKey}
                    href={getMvcExplorerTxUrl(t.txid, network)}
                    target="_blank"
                    rel="noreferrer"
                    className="bookFillRow"
                  >
                    <span
                      style={{
                        color: t.side === "buy" ? "var(--book-lime)" : "#ff6b6b",
                        fontWeight: 700,
                      }}
                    >
                      {formatHumanPriceFromRaw(t.price, tokenDecimals)}
                    </span>
                    <span>
                      {formatRawAmount(String(t.fillToken), tokenDecimals, 2)}
                      {t.isPartial && <i className="bookTagPartial">P</i>}
                    </span>
                    <span style={{ color: "var(--book-text-3)", fontSize: 10.5 }}>
                      {formatClockTime(t.tradeTime)}
                      {t.isMempool && <i className="bookTag0c">0c</i>}
                    </span>
                  </a>
                ))
              ) : (
                <div className="bookEmptyHint">
                  <Trans>No recent trades yet</Trans>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* CENTER 5 COLS: CHART STUDIO + MY ACTIVE ORDERS */}
        <div className="bookColCenter">
          <div className="bookCard">
            <div className="bookCardHead">
              <div className="bookPillTabs">
                <button
                  type="button"
                  className={`bookPTab ${chartTab === "kline" ? "active" : ""}`}
                  onClick={() => setChartTab("kline")}
                >
                  <Trans>K-Line Chart</Trans>
                </button>
                <button
                  type="button"
                  className={`bookPTab ${chartTab === "depth" ? "active" : ""}`}
                  onClick={() => setChartTab("depth")}
                >
                  <Trans>Market Depth</Trans>
                </button>
              </div>

              {chartTab === "kline" && (
                <div className="bookTfPills">
                  {TIMEFRAMES.map((tf) => (
                    <button
                      type="button"
                      key={tf}
                      className={`bookTfBtn ${timeframe === tf ? "active" : ""}`}
                      onClick={() => setTimeframe(tf)}
                    >
                      {tf.toUpperCase()}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="bookKpiStrip">
              <div className="bookKpiCell">
                <div className="bookKpiK">
                  <Trans>24H High</Trans>
                </div>
                <div className="bookKpiV">{kpiStats.high}</div>
              </div>
              <div className="bookKpiCell">
                <div className="bookKpiK">
                  <Trans>24H Low</Trans>
                </div>
                <div className="bookKpiV">{kpiStats.low}</div>
              </div>
              <div className="bookKpiCell">
                <div className="bookKpiK">
                  <Trans>24H Volume</Trans>
                </div>
                <div className="bookKpiV lime">{kpiStats.vol}</div>
              </div>
              <div className="bookKpiCell">
                <div className="bookKpiK">
                  <Trans>Active UTXOs</Trans>
                </div>
                <div className="bookKpiV">{kpiStats.utxos}</div>
              </div>
            </div>

            <BookChart
              mode={chartTab}
              klines={klines}
              depth={depth}
              tokenDecimals={tokenDecimals}
              lastPriceRaw={midPriceRaw}
            />
          </div>

          {/* My Active Orders & Partial Fill UTXO Chain */}
          <div className="bookCard">
            <div className="bookCardHead">
              <div>
                <div className="bookCardTitle">
                  <Trans>My Active Orders</Trans> ({userOrders.length})
                </div>
                <div className="bookCardSub">
                  <Trans>Partial fills auto-continue into a fresh UTXO; cancel anytime with Metalet.</Trans>
                </div>
              </div>
              <div className="bookPillTabs">
                <button
                  type="button"
                  className={`bookPTab ${ordersTab === "open" ? "active" : ""}`}
                  onClick={() => setOrdersTab("open")}
                >
                  <Trans>Open</Trans>
                </button>
                <button
                  type="button"
                  className={`bookPTab ${ordersTab === "filled" ? "active" : ""}`}
                  onClick={() => setOrdersTab("filled")}
                >
                  <Trans>Pair Fills</Trans>
                </button>
              </div>
            </div>

            <div className="bookOrderList">
              {ordersTab === "open" ? (
                !mvcAddress ? (
                  <div className="bookEmptyHint">
                    <Trans>Connect Metalet (MVC) to view and manage your live orders.</Trans>
                  </div>
                ) : userOrders.length === 0 ? (
                  <div className="bookEmptyHint">
                    <Trans>No active orders for this wallet.</Trans>
                  </div>
                ) : (
                  userOrders.map((ord) => {
                    const isAsk = ord.sideName === "ask" || ord.side === 1;
                    const pairInfo = allPairs.find(
                      (p) => p.pairKey.toLowerCase() === ord.pairKey.toLowerCase()
                    );
                    const dec = pairInfo?.decimals ?? tokenDecimals;
                    const sym = pairInfo?.symbol || shortHash(ord.tokenID, 4, 4);
                    const orig = ord.origAmount && ord.origAmount > 0 ? ord.origAmount : ord.remainAmount;
                    const filled = ord.filledAmount || Math.max(0, orig - ord.remainAmount);
                    const pct = orig > 0 ? Math.min(100, Math.round((filled / orig) * 100)) : 0;

                    return (
                      <div key={ord.outpoint} className="bookOrdItem">
                        <div className="bookOrdTop">
                          <div className="bookOrdLeft">
                            <span className={`bookSideBadge ${isAsk ? "ask" : "bid"}`}>
                              {isAsk ? "Ask" : "Bid"}
                            </span>
                            <span className="bookOrdPair">{sym} / SPACE</span>
                            <span className="bookOrdMeta">
                              {isAsk ? "OrderAskV2" : "OrderBidV2"} · {shortHash(ord.txid, 6, 4)}:{ord.vout}
                              {ord.isMempool && <i className="bookTag0c">0-conf</i>}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="bookCancelBtn"
                            disabled={ord.softLocked}
                            onClick={() => void handleCancelOrder(ord)}
                          >
                            {ord.softLocked ? (
                              <Trans>Locked</Trans>
                            ) : (
                              <Trans>Cancel</Trans>
                            )}
                          </button>
                        </div>
                        <div className="bookOrdMid">
                          <span>
                            <Trans>Price</Trans>{" "}
                            <b>{formatHumanPriceFromRaw(ord.price, dec)}</b>
                          </span>
                          <div className="bookProgTrack">
                            <i style={{ width: `${pct}%` }} />
                          </div>
                          <span style={{ color: "var(--book-lime)" }}>{pct}%</span>
                          <span style={{ color: "var(--book-text-2)" }}>
                            <Trans>Left</Trans>{" "}
                            {formatRawAmount(String(ord.remainToken), dec, 2)} {sym}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )
              ) : trades.length > 0 ? (
                trades.slice(0, 6).map((t) => (
                  <div key={t.tradeKey} className="bookOrdItem">
                    <div className="bookOrdTop">
                      <div className="bookOrdLeft">
                        <span className={`bookSideBadge ${t.side === "buy" ? "bid" : "ask"}`}>
                          {t.side === "buy" ? "TakeAsk" : "TakeBid"}
                        </span>
                        <span className="bookOrdPair">{tokenSymbol} / SPACE</span>
                        {t.isMempool && <i className="bookTag0c">0-conf</i>}
                      </div>
                      <a
                        href={getMvcExplorerTxUrl(t.txid, network)}
                        target="_blank"
                        rel="noreferrer"
                        className="bookOrdMeta"
                      >
                        {formatClockTime(t.tradeTime)} · {shortHash(t.txid, 6, 4)} ↗
                      </a>
                    </div>
                    <div className="bookOrdMid">
                      <span>
                        <Trans>Price</Trans>{" "}
                        <b>{formatHumanPriceFromRaw(t.price, tokenDecimals)}</b>
                      </span>
                      <span>
                        <b>
                          {formatRawAmount(String(t.fillToken), tokenDecimals, 4)} {tokenSymbol}
                        </b>
                      </span>
                      <span style={{ color: t.isPartial ? "var(--book-warn)" : "var(--book-lime)" }}>
                        {t.isPartial ? "Partial Fill" : "Full Fill"}
                      </span>
                    </div>
                  </div>
                ))
              ) : (
                <div className="bookEmptyHint">
                  <Trans>No filled trades recorded for this pair yet.</Trans>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* RIGHT 4 COLS: TACTILE EXECUTION STUDIO + SMART ORDER ROUTER */}
        <div className="bookColRight">
          <div className={`bookCard ${side === "buy" ? "limeGlow" : "coralGlow"}`}>
            <div className="bookCardHead">
              <div className="bookPillTabs">
                <button
                  type="button"
                  className={`bookPTab ${orderType === "limit" ? "active" : ""}`}
                  onClick={() => setOrderType("limit")}
                >
                  <Trans>Limit · 0% Fee</Trans>
                </button>
                <button
                  type="button"
                  className={`bookPTab ${orderType === "market" ? "active" : ""}`}
                  onClick={() => setOrderType("market")}
                >
                  <Trans>Market · Router</Trans>
                </button>
              </div>
              <span style={{ fontFamily: "var(--book-mono)", fontSize: 11, color: "var(--book-lime)" }}>
                {orderType === "limit" ? "Maker 0%" : "Taker Router"}
              </span>
            </div>

            <div className="bookSideSeg">
              <button
                type="button"
                className={`bookSegBtn buy ${side === "buy" ? "active" : ""}`}
                onClick={() => {
                  setSide("buy");
                  setActivePct(null);
                }}
              >
                <Trans>Buy</Trans> {tokenSymbol}
              </button>
              <button
                type="button"
                className={`bookSegBtn sell ${side === "sell" ? "active" : ""}`}
                onClick={() => {
                  setSide("sell");
                  setActivePct(null);
                }}
              >
                <Trans>Sell</Trans> {tokenSymbol}
              </button>
            </div>

            {/* Tactile Price Well */}
            <div className={`bookWell ${orderType === "market" ? "disabled" : ""}`}>
              <div className="bookWellTop">
                <span>
                  {orderType === "market" ? (
                    <Trans>Estimated Avg Price (SPACE)</Trans>
                  ) : (
                    <Trans>Limit Price (SPACE)</Trans>
                  )}
                </span>
                {orderType === "limit" && (
                  <button
                    type="button"
                    className="bookQuickChip"
                    onClick={handleFillBbo}
                  >
                    BBO
                  </button>
                )}
              </div>
              <div className="bookWellMain">
                <input
                  className="bookBigInput"
                  type="number"
                  step="any"
                  min="0"
                  readOnly={orderType === "market"}
                  placeholder="0.000000"
                  value={
                    orderType === "market"
                      ? routePlan?.avgPrice
                        ? formatHumanPriceFromRaw(routePlan.avgPrice, tokenDecimals)
                        : ""
                      : priceInput
                  }
                  onChange={(e) => setPriceInput(e.target.value)}
                />
                <div className="bookUnitPill">
                  <img src={mvcIcon} alt="SPACE" className="bookTkIco" style={{ width: 17, height: 17 }} />
                  <span>SPACE</span>
                </div>
              </div>
            </div>

            {/* Tactile Amount Well */}
            <div className="bookWell">
              <div className="bookWellTop">
                <span>
                  <Trans>Order Amount</Trans>
                </span>
                <span style={{ fontFamily: "var(--book-mono)", color: "var(--book-text-2)" }}>
                  <Trans>Avail</Trans>:{" "}
                  {side === "buy"
                    ? `${formatRawAmount(spaceSats, SPACE_DECIMALS, 4)} SPACE`
                    : `${formatRawAmount(activeTokenBalanceRaw, tokenDecimals, 4)} ${tokenSymbol}`}
                </span>
              </div>
              <div className="bookWellMain">
                <input
                  className="bookBigInput"
                  type="number"
                  step="any"
                  min="0"
                  placeholder="0"
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setActivePct(null);
                  }}
                />
                <div className="bookUnitPill">
                  <span
                    className="bookTkIco"
                    style={{
                      width: 17,
                      height: 17,
                      background: getTokenAccentColor(tokenSymbol),
                    }}
                  >
                    {tokenSymbol.slice(0, 2).toUpperCase()}
                  </span>
                  <span>{tokenSymbol}</span>
                </div>
              </div>
            </div>

            <div className="bookPctPills">
              {[25, 50, 75, 100].map((pct) => (
                <button
                  type="button"
                  key={pct}
                  className={`bookPctBtn ${activePct === pct ? "active" : ""}`}
                  onClick={() => handlePctSelect(pct)}
                >
                  {pct === 100 ? "MAX" : `${pct}%`}
                </button>
              ))}
            </div>

            {orderType === "limit" && (
              <div className="bookMinFillRow">
                <span>
                  <Trans>Min Fill Dust Guard</Trans> ({tokenSymbol})
                </span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  placeholder="Auto (1%)"
                  value={minFillInput}
                  onChange={(e) => setMinFillInput(e.target.value)}
                />
              </div>
            )}

            {quoteError && orderType === "market" && (
              <div className="bookInlineWarn">{quoteError}</div>
            )}

            <div className="bookSummaryGrid">
              <div className="bookSgCell">
                <div className="bookSgK">
                  <Trans>Est. Total</Trans>
                </div>
                <div className="bookSgV lime">{estimatedTotals.totalSpace} SPACE</div>
              </div>
              <div className="bookSgCell">
                <div className="bookSgK">
                  <Trans>Protocol Fee</Trans>
                </div>
                <div className="bookSgV">
                  {orderType === "limit"
                    ? "0 SPACE (Maker)"
                    : `${estimatedTotals.feeSpace} SPACE`}
                </div>
              </div>
            </div>

            <button
              type="button"
              className={`bookCtaMain ${side}`}
              disabled={
                !activePair ||
                (orderType === "market" && (quoteLoading || !routePlan || routePlan.legs.length === 0))
              }
              onClick={() => void handleSubmitOrder()}
            >
              {!mvcAddress ? (
                <Trans>Connect Metalet (MVC) to Trade</Trans>
              ) : orderType === "market" ? (
                quoteLoading ? (
                  <Trans>Routing UTXO Legs...</Trans>
                ) : side === "buy" ? (
                  `Market Buy ${tokenSymbol} (TakeAsk)`
                ) : (
                  `Market Sell ${tokenSymbol} (TakeBid)`
                )
              ) : side === "buy" ? (
                `Place Bid · Buy ${tokenSymbol} (OrderBidV2)`
              ) : (
                `Place Ask · Sell ${tokenSymbol} (OrderAskV2)`
              )}
            </button>
          </div>

          {/* Smart Order Router & Contract Verification Card */}
          <div className="bookCard">
            <div className="bookCardHead">
              <span className="bookCardTitle">
                {orderType === "market" ? (
                  <Trans>Smart Order Router Plan</Trans>
                ) : side === "buy" ? (
                  <Trans>OrderBidV2 Covenant Rules</Trans>
                ) : (
                  <Trans>OrderAskV2 Covenant Rules</Trans>
                )}
              </span>
              <span style={{ fontFamily: "var(--book-mono)", fontSize: 11, color: "var(--book-lime)" }}>
                {orderType === "market"
                  ? `${routePlan?.legs.length || 0} UTXO Legs`
                  : "Partial Fill V2"}
              </span>
            </div>

            {orderType === "market" ? (
              routePlan && routePlan.legs.length > 0 ? (
                <>
                  {routePlan.legs.map((leg, i) => (
                    <div key={leg.outpoint} className="bookLegCard">
                      <span>
                        Leg #{i + 1} · {formatHumanPriceFromRaw(leg.price, tokenDecimals)}
                      </span>
                      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <b>
                          {formatRawAmount(String(leg.fillToken), tokenDecimals, 2)} {tokenSymbol}
                        </b>
                        <span className={`bookLegBadge ${leg.isPartial ? "part" : "full"}`}>
                          {leg.isPartial ? "Partial" : "Full"}
                        </span>
                      </span>
                    </div>
                  ))}
                  {routePlan.unfilledToken > 0 && (
                    <div className="bookInlineWarn" style={{ marginTop: 6, marginBottom: 0 }}>
                      <Trans>Partial depth available</Trans>:{" "}
                      {formatRawAmount(String(routePlan.unfilledToken), tokenDecimals, 2)}{" "}
                      {tokenSymbol} <Trans>unfilled</Trans>
                    </div>
                  )}
                </>
              ) : (
                <div className="bookLegCard">
                  <span style={{ color: "var(--book-text-3)" }}>
                    <Trans>Enter an amount to preview multi-UTXO sweep legs.</Trans>
                  </span>
                </div>
              )
            ) : (
              <>
                <div className="bookLegCard">
                  <span style={{ color: "var(--book-text-3)" }}>
                    <Trans>Covenant Asset Lock</Trans>
                  </span>
                  <b>
                    {side === "buy"
                      ? `${estimatedTotals.totalSpace} SPACE`
                      : `${amountInput || "0"} ${tokenSymbol}`}
                  </b>
                </div>
                <div className="bookLegCard">
                  <span style={{ color: "var(--book-text-3)" }}>
                    <Trans>Rounding &amp; Continuation</Trans>
                  </span>
                  <b>{side === "buy" ? "Floor · Auto-Continue" : "Ceil · Maker Protected"}</b>
                </div>
                <div className="bookLegCard">
                  <span style={{ color: "var(--book-text-3)" }}>
                    <Trans>Signing Flow</Trans>
                  </span>
                  <b>Metalet Local Sign · 0-conf</b>
                </div>
              </>
            )}

            <div className="bookProofStrip">
              <div className="bookProofIco">
                <SafetyCertificateOutlined />
              </div>
              <div>
                <div style={{ fontWeight: 700, color: "var(--book-text-1)", marginBottom: 2 }}>
                  <Trans>100% Non-Custodial MetaContract · Metalet Sign</Trans>
                </div>
                <div style={{ fontFamily: "var(--book-mono)", fontSize: 10.5, color: "var(--book-text-2)" }}>
                  AskV2 {shortHash(ORDER_ASK_V2_CODEHASH, 8, 4)} · BidV2{" "}
                  {shortHash(ORDER_BID_V2_CODEHASH, 8, 4)} · 25s Soft-Lock
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <BookSignModal
        state={signModal}
        network={network}
        onClose={() => {
          stopLockTimer();
          setSignModal((prev) => ({ ...prev, open: false }));
        }}
      />
    </div>
  );
}
