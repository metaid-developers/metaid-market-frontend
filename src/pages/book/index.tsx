import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Tooltip, message } from "antd";
import {
  LinkOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  WalletOutlined,
} from "@ant-design/icons";
import { Psbt, address as btcAddressLib } from "bitcoinjs-lib";
import { Decimal } from "decimal.js";
import { history, useModel, useParams } from "umi";
import mvcIcon from "@/assets/mvc.png";
import Trans from "@/components/Trans";
import {
  DEFAULT_ORDERBOOK_PRECISION,
  MetaletTokenBalanceItem,
  OrderbookDepthLevel,
  OrderbookDepthSnapshot,
  OrderbookKlineBar,
  OrderbookLiveOrder,
  OrderbookPairSummary,
  OrderbookPrepareResult,
  OrderbookRefundableFiller,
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
  fetchOrderbookRefundableFillers,
  fetchOrderbookTrades,
  getOrderbookWsUrl,
  listCustomOrderbookPair,
  prepareOrderbookCancel,
  prepareOrderbookPlace,
  prepareOrderbookRefund,
  prepareOrderbookTake,
  quoteOrderbookTake,
  signOrderbookInputWithMetalet,
  submitOrderbookFinalize,
} from "@/services/orderbookApi";
import { buildTx, createPsbtInput, getNetworks, getUtxos } from "@/utils/psbtBuild";
import { determineAddressInfo } from "@/utils/utlis";
import { BookChart } from "./components/BookChart";
import { BookSignModal, BookSignModalState } from "./components/SignModal";
import {
  DEFAULT_ORDERBOOK_PAIRS,
  FEATURED_ORDERBOOK_TOKENS,
  ORDERBOOK_LISTING_FEE_SATS,
  ORDER_ASK_V2_CODEHASH,
  ORDER_BID_V2_CODEHASH,
  ORDER_TOKEN_V2_CODEHASH,
  SPACE_DECIMALS,
  formatClockTime,
  formatHumanPriceFromRaw,
  formatHumanPriceNumber,
  formatRawAmount,
  formatRawToInputString,
  formatSignedPct,
  formatSpreadPct,
  getMvcExplorerTxUrl,
  getOrderbookListingFeeAddress,
  getPairUrlSlug,
  getTokenAccentColor,
  humanPriceToContractFraction,
  isTokenPairKey,
  lookupFeaturedToken,
  mergeTradeIntoKlines,
  parseAmountToRaw,
  pow10BigInt,
  rawPriceToHumanNumber,
  resolvePairFromRoute,
  shortHash,
} from "./utils";
import "./index.less";

const TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
const PRECISION_OPTIONS = [
  { label: "Exact", value: DEFAULT_ORDERBOOK_PRECISION },
  { label: "1e-8", value: 8 },
  { label: "1e-6", value: 6 },
  { label: "1e-4", value: 4 },
  { label: "1e-2", value: 2 },
  { label: "1", value: 0 },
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
  const { network, connected, feeRate: walletFeeRate } = useModel("wallet");
  const { pair: routePair, quote: routeQuote } = useParams<{
    pair?: string;
    quote?: string;
  }>();

  const rawRouteParam = useMemo(() => {
    if (routePair && routeQuote) {
      return `${decodeURIComponent(routePair)}/${decodeURIComponent(routeQuote)}`.trim();
    }
    if (routePair) {
      return decodeURIComponent(routePair).trim();
    }
    if (typeof window !== "undefined") {
      const qp = new URLSearchParams(window.location.search).get("pair");
      if (qp) return qp.trim();
    }
    return "";
  }, [routePair, routeQuote]);

  const initialSelectedPairKey = (() => {
    const matched = resolvePairFromRoute(rawRouteParam, DEFAULT_ORDERBOOK_PAIRS);
    if (matched) return matched.pairKey.toLowerCase();
    return rawRouteParam.toLowerCase();
  })();

  const syncPairUrl = useCallback(
    (pair: Pick<OrderbookPairSummary, "pairKey" | "isTokenPair" | "symbol" | "quoteSymbol">, mode: "push" | "replace" = "push") => {
      if (!pair?.pairKey) return;
      const slug = getPairUrlSlug(pair);
      const nextPath = `/book/${encodeURIComponent(slug)}`;
      if (typeof window !== "undefined" && window.location.pathname === nextPath && !window.location.search) {
        return;
      }
      if (mode === "replace") {
        history.replace(nextPath);
      } else {
        history.push(nextPath);
      }
    },
    []
  );

  // Market & Pair state
  const [pairs, setPairs] = useState<OrderbookPairSummary[]>([]);
  const [customPairs, setCustomPairs] = useState<OrderbookPairSummary[]>([]);
  const [lastSeq, setLastSeq] = useState<number>(0);
  const [listingFeeSats, setListingFeeSats] = useState<number>(ORDERBOOK_LISTING_FEE_SATS);
  const [listingFeeAddress, setListingFeeAddress] = useState<string>(
    getOrderbookListingFeeAddress(network)
  );
  const [listingCustomPair, setListingCustomPair] = useState<boolean>(false);
  const [selectedPairKey, setSelectedPairKey] = useState<string>(initialSelectedPairKey);
  const [loadingPairs, setLoadingPairs] = useState<boolean>(true);
  const [apiNotice, setApiNotice] = useState<string>("");

  // Custom pair drawer (SPACE-quoted or FT-quoted e.g. WBTC)
  const [showCustomPair, setShowCustomPair] = useState<boolean>(false);
  const [customQuoteMode, setCustomQuoteMode] = useState<"space" | "token">("token");
  const [customCodeHash, setCustomCodeHash] = useState<string>("");
  const [customTokenID, setCustomTokenID] = useState<string>("");
  const [customSymbol, setCustomSymbol] = useState<string>("");
  const [customDecimals, setCustomDecimals] = useState<string>("8");
  const [customQuoteCodeHash, setCustomQuoteCodeHash] = useState<string>(
    FEATURED_ORDERBOOK_TOKENS[0].codeHash
  );
  const [customQuoteTokenID, setCustomQuoteTokenID] = useState<string>(
    FEATURED_ORDERBOOK_TOKENS[0].tokenID
  );
  const [customQuoteSymbol, setCustomQuoteSymbol] = useState<string>(
    FEATURED_ORDERBOOK_TOKENS[0].symbol
  );
  const [customQuoteDecimals, setCustomQuoteDecimals] = useState<string>(
    String(FEATURED_ORDERBOOK_TOKENS[0].decimals)
  );

  // Live Orderbook / Trades / Klines / User Orders
  const [precision, setPrecision] = useState<number>(DEFAULT_ORDERBOOK_PRECISION);
  const [depth, setDepth] = useState<OrderbookDepthSnapshot | null>(null);
  const [trades, setTrades] = useState<OrderbookTradeRecord[]>([]);
  const [klines, setKlines] = useState<OrderbookKlineBar[]>([]);
  const [chartTab, setChartTab] = useState<"kline" | "depth">("kline");
  const [timeframe, setTimeframe] = useState<string>("15m");
  const timeframeRef = useRef<string>(timeframe);
  useEffect(() => {
    timeframeRef.current = timeframe;
  }, [timeframe]);
  const [ordersTab, setOrdersTab] = useState<"open" | "filled" | "refund">("open");
  const [userOrders, setUserOrders] = useState<OrderbookLiveOrder[]>([]);
  const [refundableFillers, setRefundableFillers] = useState<OrderbookRefundableFiller[]>([]);
  const [loadingRefunds, setLoadingRefunds] = useState<boolean>(false);
  const [wsConnected, setWsConnected] = useState<boolean>(false);

  // Metalet MVC Wallet State
  const [mvcAddress, setMvcAddress] = useState<string>("");
  const [connectingMvc, setConnectingMvc] = useState<boolean>(false);
  const [spaceSats, setSpaceSats] = useState<bigint>(BigInt(0));
  const [tokenBalances, setTokenBalances] = useState<Record<string, bigint>>({});
  const [walletTokenList, setWalletTokenList] = useState<MetaletTokenBalanceItem[]>([]);

  // Execution Studio State
  const [orderType, setOrderType] = useState<"limit" | "market">("limit");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [priceInput, setPriceInput] = useState<string>("");
  const [amountInput, setAmountInput] = useState<string>("");
  const [activePct, setActivePct] = useState<number | null>(null);

  // Market Smart Order Router Quote & Limit Crossing Quote
  const [routePlan, setRoutePlan] = useState<OrderbookRoutePlan | null>(null);
  const [quoteLoading, setQuoteLoading] = useState<boolean>(false);
  const [quoteError, setQuoteError] = useState<string>("");
  const [limitCrossPlan, setLimitCrossPlan] = useState<OrderbookRoutePlan | null>(null);
  const [limitCrossLoading, setLimitCrossLoading] = useState<boolean>(false);
  const [limitCrossNote, setLimitCrossNote] = useState<string>("");

  // 2-Step Signing Modal State
  const [signModal, setSignModal] = useState<BookSignModalState>(INITIAL_MODAL);
  const lockTimerRef = useRef<number | null>(null);

  const allPairs = useMemo(() => {
    const seen = new Set<string>();
    const out: OrderbookPairSummary[] = [];
    const enrich = (p: OrderbookPairSummary): OrderbookPairSummary => {
      const baseKnown = lookupFeaturedToken(p.tokenCodeHash, p.tokenID);
      const quoteKnown = lookupFeaturedToken(p.quoteTokenCodeHash, p.quoteTokenID);
      return {
        ...p,
        symbol: p.symbol || baseKnown?.symbol || "",
        decimals: p.decimals || baseKnown?.decimals || 8,
        quoteSymbol:
          p.quoteSymbol ||
          quoteKnown?.symbol ||
          (p.isTokenPair || isTokenPairKey(p.pairKey) ? "" : "SPACE"),
        quoteDecimals: p.quoteDecimals || quoteKnown?.decimals || SPACE_DECIMALS,
      };
    };
    for (const p of [...pairs, ...DEFAULT_ORDERBOOK_PAIRS, ...customPairs]) {
      const k = p.pairKey.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push(enrich(p));
      }
    }
    return out;
  }, [pairs, customPairs]);

  const activePair = useMemo(() => {
    if (allPairs.length === 0) return undefined;
    return (
      allPairs.find((p) => p.pairKey.toLowerCase() === selectedPairKey) ||
      resolvePairFromRoute(rawRouteParam, allPairs) ||
      allPairs[0]
    );
  }, [allPairs, selectedPairKey, rawRouteParam]);

  // Keep selectedPairKey synchronized with /book/TOKEN1_TOKEN2 route param (including browser Back/Forward)
  useEffect(() => {
    if (allPairs.length === 0) return;
    if (rawRouteParam) {
      const matched = resolvePairFromRoute(rawRouteParam, allPairs);
      if (matched) {
        const keyLow = matched.pairKey.toLowerCase();
        if (keyLow !== selectedPairKey) {
          setSelectedPairKey(keyLow);
        }
        // Normalize legacy /book/<pairKey> or lowercase /book/mc_space to canonical /book/MC_SPACE
        const canonicalSlug = getPairUrlSlug(matched);
        if (rawRouteParam !== canonicalSlug) {
          syncPairUrl(matched, "replace");
        }
      }
      return;
    }
    if (activePair) {
      syncPairUrl(activePair, "replace");
    }
  }, [rawRouteParam, allPairs, activePair, selectedPairKey, syncPairUrl]);

  const activePairKey = activePair?.pairKey || "";
  const isTokenPair = Boolean(
    activePair?.isTokenPair || isTokenPairKey(activePairKey)
  );
  const tokenSymbol =
    activePair?.symbol ||
    (activePair?.tokenID ? shortHash(activePair.tokenID, 4, 4) : "TOKEN");
  const tokenDecimals = activePair?.decimals ?? 8;
  const quoteSymbol =
    activePair?.quoteSymbol ||
    (isTokenPair
      ? shortHash(activePair?.quoteTokenID || "", 4, 4)
      : "SPACE");
  const quoteDecimals = activePair?.quoteDecimals ?? SPACE_DECIMALS;

  const baseBalanceKey = activePair
    ? `${activePair.tokenCodeHash}:${activePair.tokenID}`.toLowerCase()
    : "";
  const quoteBalanceKey =
    activePair && isTokenPair && activePair.quoteTokenCodeHash && activePair.quoteTokenID
      ? `${activePair.quoteTokenCodeHash}:${activePair.quoteTokenID}`.toLowerCase()
      : "";
  const activeTokenBalanceRaw = baseBalanceKey
    ? tokenBalances[baseBalanceKey] || BigInt(0)
    : BigInt(0);
  const activeQuoteBalanceRaw = isTokenPair
    ? quoteBalanceKey
      ? tokenBalances[quoteBalanceKey] || BigInt(0)
      : BigInt(0)
    : spaceSats;

  // Connect Metalet MVC wallet
  const refreshWalletBalances = useCallback(async () => {
    if (!mvcAddress) return;
    const { spaceSats: s, tokensByPairKey, tokenList } = await fetchMetaletMvcBalances();
    setSpaceSats(s);
    setTokenBalances(tokensByPairKey);
    setWalletTokenList(tokenList);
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
        const connRes = await wallet.connect().catch(() => undefined);
        if (
          connRes?.status === "locked" ||
          connRes?.status === "canceled" ||
          connRes?.status === "no-wallets" ||
          connRes?.status === "not-logged-in"
        ) {
          return;
        }
      }
      const res = await wallet.getAddress();
      const addr = typeof res === "string" ? res : res?.address || "";
      if (!addr) {
        throw new Error("Unable to read MVC address from Metalet");
      }
      setMvcAddress(addr);
      const { spaceSats: s, tokensByPairKey, tokenList } = await fetchMetaletMvcBalances();
      setSpaceSats(s);
      setTokenBalances(tokensByPairKey);
      setWalletTokenList(tokenList);
    } catch (err: any) {
      message.error(err?.message || "Failed to connect Metalet MVC wallet");
    } finally {
      setConnectingMvc(false);
    }
  }, []);

  const prevWalletConnectedRef = useRef<boolean>(connected);

  // Auto-detect existing Metalet MVC address only when the app wallet is connected.
  // Calling wallet.getAddress() before login can trigger Metalet unlock popups.
  useEffect(() => {
    const wasConnected = prevWalletConnectedRef.current;
    prevWalletConnectedRef.current = connected;
    if (!connected) {
      if (wasConnected) setMvcAddress("");
      return;
    }
    const wallet = (window as any).metaidwallet;
    if (!wallet || typeof wallet.getAddress !== "function") return;
    let cancelled = false;
    wallet
      .getAddress()
      .then((res: any) => {
        if (cancelled) return;
        const addr = typeof res === "string" ? res : res?.address || "";
        if (addr) setMvcAddress(addr);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [connected]);

  useEffect(() => {
    void refreshWalletBalances();
  }, [refreshWalletBalances]);

  // Load Pairs list
  const loadPairs = useCallback(async () => {
    setLoadingPairs(true);
    try {
      const {
        pairs: list,
        lastSeq: seq,
        listingFeeSats: feeSats,
        listingFeeAddress: feeAddr,
      } = await fetchOrderbookPairs(network);
      setPairs(list);
      setLastSeq(seq);
      if (feeSats && feeSats > 0) setListingFeeSats(feeSats);
      if (feeAddr) setListingFeeAddress(feeAddr);
      setApiNotice("");
      if (!selectedPairKey && !rawRouteParam && list.length > 0) {
        setSelectedPairKey(list[0].pairKey.toLowerCase());
      }
    } catch (err: any) {
      setApiNotice(err?.message || "Orderbook API unreachable");
    } finally {
      setLoadingPairs(false);
    }
  }, [network, selectedPairKey, rawRouteParam]);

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

  const loadRefundableFillers = useCallback(async () => {
    if (!mvcAddress) {
      setRefundableFillers([]);
      return;
    }
    setLoadingRefunds(true);
    try {
      const list = await fetchOrderbookRefundableFillers(network, mvcAddress, 80);
      setRefundableFillers(list);
    } catch {
      // keep previous list on transient error
    } finally {
      setLoadingRefunds(false);
    }
  }, [network, mvcAddress]);

  useEffect(() => {
    void loadPairData();
  }, [loadPairData]);

  useEffect(() => {
    void loadUserOrders();
  }, [loadUserOrders]);

  useEffect(() => {
    void loadRefundableFillers();
  }, [loadRefundableFillers]);

  // Pre-fill price when switching pair if empty
  useEffect(() => {
    if (!activePair) return;
    const refRaw = activePair.lastPrice || activePair.bestBid || activePair.bestAsk;
    const human = rawPriceToHumanNumber(refRaw, tokenDecimals, quoteDecimals);
    if (human > 0) {
      setPriceInput(formatHumanPriceNumber(human));
    } else {
      setPriceInput("");
    }
    setRoutePlan(null);
    setQuoteError("");
    setLimitCrossPlan(null);
    setLimitCrossNote("");
  }, [activePairKey, tokenDecimals, quoteDecimals]);

  // Live RFC 6455 WebSocket subscription + reconnect
  useEffect(() => {
    if (!activePairKey) return;
    let ws: WebSocket | null = null;
    let pingTimer: number | null = null;
    let retryTimer: number | null = null;
    let tradeSyncTimer: number | null = null;
    let closedByEffect = false;
    const seenWsTradeKeys = new Set<string>();

    const applyDepthToPairs = (snap: OrderbookDepthSnapshot) => {
      const snapKey = (snap.pairKey || activePairKey || "").toLowerCase();
      if (!snapKey) return;
      setPairs((prev) =>
        prev.map((p) => {
          if (p.pairKey.toLowerCase() !== snapKey) return p;
          return {
            ...p,
            bestBid: snap.bestBid || "",
            bestAsk: snap.bestAsk || "",
            askCount: Array.isArray(snap.asks)
              ? snap.asks.reduce((acc, lvl) => acc + (lvl.orderCount || 0), 0)
              : p.askCount,
            bidCount: Array.isArray(snap.bids)
              ? snap.bids.reduce((acc, lvl) => acc + (lvl.orderCount || 0), 0)
              : p.bidCount,
          };
        })
      );
    };

    const scheduleTradeStatsSync = () => {
      if (tradeSyncTimer) window.clearTimeout(tradeSyncTimer);
      tradeSyncTimer = window.setTimeout(() => {
        if (closedByEffect) return;
        const tf = timeframeRef.current;
        void fetchOrderbookKlines(network, activePairKey, tf, 120)
          .then((kl) => {
            if (!closedByEffect && timeframeRef.current === tf) setKlines(kl);
          })
          .catch(() => undefined);
        void fetchOrderbookPairs(network)
          .then(({ pairs: list, lastSeq: seq }) => {
            if (!closedByEffect) {
              setPairs(list);
              setLastSeq(seq);
            }
          })
          .catch(() => undefined);
      }, 500);
    };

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
            if (msg.channel === "depth" && msg.data) {
              const snap = msg.data as OrderbookDepthSnapshot;
              applyDepthToPairs(snap);
              if (snap.precision === precision) {
                setDepth(snap);
              } else {
                void fetchOrderbookDepth(network, activePairKey, precision, 24)
                  .then((d) => {
                    setDepth(d);
                    applyDepthToPairs(d);
                  })
                  .catch(() => undefined);
              }
            } else if (msg.channel === "depth") {
              void fetchOrderbookDepth(network, activePairKey, precision, 24)
                .then((d) => {
                  setDepth(d);
                  applyDepthToPairs(d);
                })
                .catch(() => undefined);
            } else if (msg.channel === "trades" && msg.data) {
              const incoming = msg.data as OrderbookTradeRecord;
              const incomingPair = (incoming.pairKey || activePairKey || "").toLowerCase();
              const isNewTrade = !incoming.tradeKey || !seenWsTradeKeys.has(incoming.tradeKey);
              if (incoming.tradeKey) {
                seenWsTradeKeys.add(incoming.tradeKey);
                if (seenWsTradeKeys.size > 200) {
                  const firstKey = seenWsTradeKeys.values().next().value;
                  if (firstKey) seenWsTradeKeys.delete(firstKey);
                }
              }
              setTrades((prev) => {
                const next = [
                  incoming,
                  ...prev.filter((t) => t.tradeKey !== incoming.tradeKey),
                ];
                return next.slice(0, 50);
              });
              if (isNewTrade) {
                if (incomingPair === activePairKey) {
                  setKlines((prev) =>
                    mergeTradeIntoKlines(prev, incoming, timeframeRef.current, 120)
                  );
                }
                if (incoming.price) {
                  setPairs((prev) =>
                    prev.map((p) => {
                      if (p.pairKey.toLowerCase() !== incomingPair) return p;
                      return {
                        ...p,
                        lastPrice: incoming.price,
                        volume24hToken:
                          (p.volume24hToken || 0) + Number(incoming.fillToken || 0),
                        volume24hSats:
                          (p.volume24hSats || 0) + Number(incoming.satsAmount || 0),
                      };
                    })
                  );
                }
                scheduleTradeStatsSync();
              }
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
      if (tradeSyncTimer) window.clearTimeout(tradeSyncTimer);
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
    const hasCounterLiquidity =
      side === "buy"
        ? (depth?.asks?.length || 0) > 0 || (activePair.askCount || 0) > 0
        : (depth?.bids?.length || 0) > 0 || (activePair.bidCount || 0) > 0;
    if (!hasCounterLiquidity) {
      setRoutePlan(null);
      setQuoteLoading(false);
      setQuoteError(
        `No open ${side === "buy" ? "Ask" : "Bid"} orders on ${tokenSymbol} / ${quoteSymbol} yet. Switch to Limit to post a resting order.`
      );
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
        const msg = err?.message || "Insufficient liquidity for requested amount";
        if (/no available (buy|sell) liquidity/i.test(msg)) {
          setQuoteError(
            `No open ${side === "buy" ? "Ask" : "Bid"} orders on ${tokenSymbol} / ${quoteSymbol} yet. Switch to Limit to post a resting order.`
          );
        } else {
          setQuoteError(msg);
        }
      } finally {
        setQuoteLoading(false);
      }
    }, 260);

    return () => window.clearTimeout(timer);
  }, [orderType, activePair, depth, amountInput, tokenDecimals, tokenSymbol, quoteSymbol, side, network]);

  // Debounced Limit Crossing Quote (detects when Limit Buy >= Best Ask or Limit Sell <= Best Bid)
  useEffect(() => {
    if (orderType !== "limit" || !activePair) {
      setLimitCrossPlan(null);
      setLimitCrossLoading(false);
      setLimitCrossNote("");
      return;
    }
    const frac = humanPriceToContractFraction(priceInput, tokenDecimals, quoteDecimals);
    const targetRaw = parseAmountToRaw(amountInput, tokenDecimals);
    if (
      !frac ||
      targetRaw <= BigInt(0) ||
      targetRaw > BigInt(Number.MAX_SAFE_INTEGER) ||
      BigInt(frac.priceNum) > BigInt(Number.MAX_SAFE_INTEGER) ||
      BigInt(frac.priceDen) > BigInt(Number.MAX_SAFE_INTEGER)
    ) {
      setLimitCrossPlan(null);
      setLimitCrossLoading(false);
      setLimitCrossNote("");
      return;
    }

    const limitRawPx = Number(frac.priceNum) / Number(frac.priceDen);
    const counterBestRaw =
      side === "buy"
        ? Number(depth?.bestAsk || activePair.bestAsk || "0")
        : Number(depth?.bestBid || activePair.bestBid || "0");
    const hasCounterLiquidity =
      side === "buy"
        ? (depth?.asks?.length || 0) > 0 || (activePair.askCount || 0) > 0
        : (depth?.bids?.length || 0) > 0 || (activePair.bidCount || 0) > 0;
    const priceCrosses =
      hasCounterLiquidity &&
      counterBestRaw > 0 &&
      (side === "buy"
        ? limitRawPx >= counterBestRaw * (1 - 1e-12)
        : limitRawPx <= counterBestRaw * (1 + 1e-12));

    if (!priceCrosses) {
      setLimitCrossPlan(null);
      setLimitCrossLoading(false);
      setLimitCrossNote("");
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLimitCrossLoading(true);
      try {
        const plan = await quoteOrderbookTake(network, {
          pairKey: activePair.pairKey,
          tokenCodeHash: activePair.tokenCodeHash,
          tokenID: activePair.tokenID,
          side,
          targetToken: Number(targetRaw),
          ...(side === "buy"
            ? { maxPriceNum: Number(frac.priceNum), maxPriceDen: Number(frac.priceDen) }
            : { minPriceNum: Number(frac.priceNum), minPriceDen: Number(frac.priceDen) }),
        });
        if (!cancelled) {
          setLimitCrossPlan(plan && plan.legs.length > 0 ? plan : null);
          setLimitCrossNote("");
        }
      } catch (err: any) {
        if (!cancelled) {
          setLimitCrossPlan(null);
          const msg = String(err?.message || "");
          if (/minfill|dust/i.test(msg)) {
            setLimitCrossNote(
              `Limit price crosses an existing order, but ${amountInput} ${tokenSymbol} is below that legacy order's on-chain minimum fill size — will post as a resting order.`
            );
          } else {
            setLimitCrossNote("");
          }
        }
      } finally {
        if (!cancelled) setLimitCrossLoading(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    orderType,
    activePair,
    depth,
    priceInput,
    amountInput,
    tokenDecimals,
    quoteDecimals,
    tokenSymbol,
    side,
    network,
  ]);

  // Computed KPI values
  const kpiStats = useMemo(() => {
    const highs = klines.map((k) => rawPriceToHumanNumber(k.high, tokenDecimals, quoteDecimals)).filter((x) => x > 0);
    const lows = klines.map((k) => rawPriceToHumanNumber(k.low, tokenDecimals, quoteDecimals)).filter((x) => x > 0);
    const high = highs.length > 0 ? formatHumanPriceNumber(Math.max(...highs)) : "—";
    const low = lows.length > 0 ? formatHumanPriceNumber(Math.min(...lows)) : "—";
    const vol = activePair
      ? `${formatRawAmount(String(activePair.volume24hToken || 0), tokenDecimals, 2)} ${tokenSymbol}`
      : "—";
    const utxos = activePair ? `${activePair.askCount}A · ${activePair.bidCount}B` : "0A · 0B";
    return { high, low, vol, utxos };
  }, [klines, tokenDecimals, quoteDecimals, activePair, tokenSymbol]);

  // Effective estimated Quote total & fee
  const estimatedTotals = useMemo(() => {
    const activeTakePlan = orderType === "market" ? routePlan : limitCrossPlan;
    if (orderType === "market") {
      if (!activeTakePlan) {
        return { totalQuote: "0", feeQuote: "0", feeUnit: quoteSymbol };
      }
      const feeDec = isTokenPair && side === "sell" ? tokenDecimals : quoteDecimals;
      const feeUnit = isTokenPair && side === "sell" ? tokenSymbol : quoteSymbol;
      return {
        totalQuote: formatRawAmount(String(activeTakePlan.totalTakerSats), quoteDecimals, 6),
        feeQuote: formatRawAmount(String(activeTakePlan.totalFeeSats), feeDec, 6),
        feeUnit,
      };
    }
    if (activeTakePlan && activeTakePlan.legs.length > 0 && activeTakePlan.unfilledToken === 0) {
      const feeDec = isTokenPair && side === "sell" ? tokenDecimals : quoteDecimals;
      const feeUnit = isTokenPair && side === "sell" ? tokenSymbol : quoteSymbol;
      return {
        totalQuote: formatRawAmount(String(activeTakePlan.totalTakerSats), quoteDecimals, 6),
        feeQuote: formatRawAmount(String(activeTakePlan.totalFeeSats), feeDec, 6),
        feeUnit,
      };
    }
    const px = Number(priceInput);
    const amt = Number(amountInput);
    if (!Number.isFinite(px) || !Number.isFinite(amt) || px <= 0 || amt <= 0) {
      return { totalQuote: "0", feeQuote: "0", feeUnit: quoteSymbol };
    }
    return {
      totalQuote: (px * amt).toFixed(6),
      feeQuote: "0",
      feeUnit: quoteSymbol,
    };
  }, [orderType, routePlan, limitCrossPlan, priceInput, amountInput, quoteDecimals, tokenDecimals, quoteSymbol, tokenSymbol, isTokenPair, side]);

  // Clean up Soft-Lock timer
  const stopLockTimer = useCallback(() => {
    if (lockTimerRef.current) {
      window.clearInterval(lockTimerRef.current);
      lockTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => stopLockTimer(), [stopLockTimer]);

  // Execute 2-Step Non-Custodial Metalet Flow (Place / Take / Cancel / Refund)
  const runMetaletOrderbookFlow = useCallback(
    async (opts: {
      kind: "place" | "take" | "cancel" | "refund";
      title: string;
      summary: string;
      hasSoftLock: boolean;
      prepareFn: () => Promise<OrderbookPrepareResult>;
    }): Promise<{ ok: boolean; draft?: OrderbookPrepareResult; txids: string[] }> => {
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
        void loadRefundableFillers();
        void refreshWalletBalances();
        return { ok: true, draft, txids: finalTxids };
      } catch (err: any) {
        stopLockTimer();
        setSignModal((prev) => ({
          ...prev,
          stage: "error",
          error: err?.message || "Orderbook execution failed",
        }));
        // Always refresh book/orders/balances/escrows on failure so any evicted stale outpoints
        // (e.g. txn-mempool-conflict) disappear and any stranded escrow becomes refundable immediately.
        void loadPairData();
        void loadUserOrders();
        void loadPairs();
        void loadRefundableFillers();
        void refreshWalletBalances();
        return { ok: false, txids: [] };
      }
    },
    [
      network,
      stopLockTimer,
      loadPairData,
      loadUserOrders,
      loadPairs,
      loadRefundableFillers,
      refreshWalletBalances,
    ]
  );

  // Place a resting Limit order (OrderTokenV2 for FT/FT, OrderAskV2 / OrderBidV2 for FT/SPACE)
  const placeRestingLimitOrder = async (
    orderAmountRaw: bigint,
    frac: { priceNum: string; priceDen: string },
    matchedBeforeRaw: bigint = BigInt(0)
  ) => {
    if (!activePair) return;
    // Dust-safe minimum fill floor (~1,000 sats = 0.00001 SPACE) for SPACE/FT pairs
    // and 1 raw unit for FT/FT pairs so large maker orders never block small taker fills.
    const MIN_FILL_SATS_FLOOR = BigInt(1000);
    const displayAmt = formatRawToInputString(orderAmountRaw, tokenDecimals) || amountInput;

    if (isTokenPair) {
      if (!activePair.quoteTokenCodeHash || !activePair.quoteTokenID) {
        message.error("Quote token metadata is missing for this FT/FT pair.");
        return;
      }
      const pNum = BigInt(frac.priceNum);
      const pDen = BigInt(frac.priceDen);

      if (side === "sell") {
        // Canonical FT/FT Ask: lock Base FT (sellToken), require Quote FT (buyToken)
        const minFillRaw = BigInt(1);
        await runMetaletOrderbookFlow({
          kind: "place",
          title: `Place FT/FT Ask · OrderTokenV2`,
          summary: `Lock ${displayAmt} ${tokenSymbol} at ${priceInput} ${quoteSymbol}/${tokenSymbol} (Maker 0% fee, Partial Fill enabled).`,
          hasSoftLock: false,
          prepareFn: () =>
            prepareOrderbookPlace(network, {
              side: "token",
              makerAddress: mvcAddress,
              sellTokenCodeHash: activePair.tokenCodeHash,
              sellTokenID: activePair.tokenID,
              buyTokenCodeHash: activePair.quoteTokenCodeHash,
              buyTokenID: activePair.quoteTokenID,
              sellAmount: orderAmountRaw.toString(),
              priceNum: frac.priceNum,
              priceDen: frac.priceDen,
              minFillAmount: minFillRaw.toString(),
            }),
        });
      } else {
        // Canonical FT/FT Bid: lock Quote FT (sellToken), require Base FT (buyToken) at reciprocal priceDen/priceNum
        const sellQuoteRaw = (orderAmountRaw * pNum + pDen - BigInt(1)) / pDen;
        if (sellQuoteRaw <= BigInt(0)) {
          if (matchedBeforeRaw > BigInt(0)) {
            message.info("Matched available liquidity; tiny remainder was not posted.");
          } else {
            message.warning(`Order total in ${quoteSymbol} must be positive.`);
          }
          return;
        }
        const clampedMinQuote = BigInt(1);

        await runMetaletOrderbookFlow({
          kind: "place",
          title: `Place FT/FT Bid · OrderTokenV2`,
          summary: `Lock ${formatRawAmount(sellQuoteRaw, quoteDecimals, 6)} ${quoteSymbol} to buy ${displayAmt} ${tokenSymbol} at ${priceInput} ${quoteSymbol} (Maker 0% fee, Partial Fill enabled).`,
          hasSoftLock: false,
          prepareFn: () =>
            prepareOrderbookPlace(network, {
              side: "token",
              makerAddress: mvcAddress,
              sellTokenCodeHash: activePair.quoteTokenCodeHash,
              sellTokenID: activePair.quoteTokenID,
              buyTokenCodeHash: activePair.tokenCodeHash,
              buyTokenID: activePair.tokenID,
              sellAmount: sellQuoteRaw.toString(),
              priceNum: frac.priceDen,
              priceDen: frac.priceNum,
              minFillAmount: clampedMinQuote.toString(),
            }),
        });
      }
      return;
    }

    if (side === "sell") {
      const pNum = BigInt(frac.priceNum);
      const pDen = BigInt(frac.priceDen);
      const dustFloorToken = (MIN_FILL_SATS_FLOOR * pDen + pNum - BigInt(1)) / pNum;
      const minFillRaw =
        dustFloorToken > orderAmountRaw
          ? orderAmountRaw
          : dustFloorToken < BigInt(1)
            ? BigInt(1)
            : dustFloorToken;
      await runMetaletOrderbookFlow({
        kind: "place",
        title: `Place Limit Ask · OrderAskV2`,
        summary: `Lock ${displayAmt} ${tokenSymbol} at ${priceInput} SPACE/${tokenSymbol} (Maker 0% fee, Partial Fill enabled).`,
        hasSoftLock: false,
        prepareFn: () =>
          prepareOrderbookPlace(network, {
            side: "ask",
            makerAddress: mvcAddress,
            tokenCodeHash: activePair.tokenCodeHash,
            tokenID: activePair.tokenID,
            tokenAmount: orderAmountRaw.toString(),
            priceNum: frac.priceNum,
            priceDen: frac.priceDen,
            minFillAmount: minFillRaw.toString(),
          }),
      });
    } else {
      // Bid locks SPACE sats = ceil(orderAmountRaw * priceNum / priceDen)
      // OrderBidV2.minFillAmount is in BASE TOKEN raw units (not sats).
      const pNum = BigInt(frac.priceNum);
      const pDen = BigInt(frac.priceDen);
      const spendSats = (orderAmountRaw * pNum + pDen - BigInt(1)) / pDen;
      if (spendSats < BigInt(600)) {
        if (matchedBeforeRaw > BigInt(0)) {
          message.info("Matched available liquidity; tiny remainder (< 600 sats) was not posted.");
        } else {
          message.warning("Order total must be at least 600 sats to satisfy MVC dust rules.");
        }
        return;
      }
      const maxTokenForBid = (spendSats * pDen) / pNum;
      const dustFloorToken = (MIN_FILL_SATS_FLOOR * pDen + pNum - BigInt(1)) / pNum;
      const clampedMinToken =
        dustFloorToken > maxTokenForBid
          ? maxTokenForBid > BigInt(0)
            ? maxTokenForBid
            : BigInt(1)
          : dustFloorToken < BigInt(1)
            ? BigInt(1)
            : dustFloorToken;

      await runMetaletOrderbookFlow({
        kind: "place",
        title: `Place Limit Bid · OrderBidV2`,
        summary: `Lock ${formatRawAmount(spendSats, SPACE_DECIMALS, 6)} SPACE to buy ${displayAmt} ${tokenSymbol} at ${priceInput} SPACE (Maker 0% fee, Partial Fill enabled).`,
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
            minFillAmount: clampedMinToken.toString(),
          }),
      });
    }
  };

  // Submit Limit (with automatic Price-Time crossing!) or Market Order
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
      let remainingRaw = tokenAmountRaw;
      let batchIdx = 0;
      const maxBatches = 5;
      while (remainingRaw > BigInt(0) && batchIdx < maxBatches) {
        let freshPlan: OrderbookRoutePlan | null = null;
        try {
          freshPlan = await quoteOrderbookTake(network, {
            pairKey: activePair.pairKey,
            tokenCodeHash: activePair.tokenCodeHash,
            tokenID: activePair.tokenID,
            side,
            targetToken: Number(remainingRaw),
          });
        } catch {
          freshPlan = null;
        }
        if (!freshPlan || freshPlan.legs.length === 0 || freshPlan.filledToken <= 0) {
          if (batchIdx === 0) {
            message.warning(
              `No fillable ${side === "buy" ? "Ask" : "Bid"} liquidity on ${tokenSymbol} / ${quoteSymbol}.`
            );
          }
          break;
        }
        const batchTarget = Number(remainingRaw);
        const batchQtyText = formatRawToInputString(freshPlan.filledToken, tokenDecimals);
        const res = await runMetaletOrderbookFlow({
          kind: "take",
          title:
            batchIdx === 0
              ? `Market ${side === "buy" ? "Buy" : "Sell"} · Smart Order Router`
              : `Market ${side === "buy" ? "Buy" : "Sell"} · Batch #${batchIdx + 1}`,
          summary: `${side === "buy" ? "Buy" : "Sell"} ${batchQtyText} ${tokenSymbol} via Smart Order Router (${freshPlan.legs.length} UTXO leg(s), 25s Soft-Lock protected).`,
          hasSoftLock: true,
          prepareFn: () =>
            prepareOrderbookTake(network, {
              takerAddress: mvcAddress,
              pairKey: activePair.pairKey,
              tokenCodeHash: activePair.tokenCodeHash,
              tokenID: activePair.tokenID,
              side,
              targetToken: batchTarget,
            }),
        });
        if (!res.ok) return;
        const filledRaw = BigInt(res.draft?.routePlan?.filledToken || freshPlan.filledToken);
        if (filledRaw <= BigInt(0)) break;
        remainingRaw = remainingRaw > filledRaw ? remainingRaw - filledRaw : BigInt(0);
        batchIdx += 1;
        if (remainingRaw > BigInt(0)) {
          await new Promise((resolve) => window.setTimeout(resolve, 500));
        }
      }
      return;
    }

    // Limit Order: First auto-match any crossing opposite orders (price-time priority),
    // then post only the unfilled remainder (if any) as a resting Limit order.
    const frac = humanPriceToContractFraction(priceInput, tokenDecimals, quoteDecimals);
    if (!frac) {
      message.warning("Please enter a valid limit price.");
      return;
    }

    let remainingRaw = tokenAmountRaw;
    let matchedTotalRaw = BigInt(0);

    const canCheckCross =
      remainingRaw <= BigInt(Number.MAX_SAFE_INTEGER) &&
      BigInt(frac.priceNum) <= BigInt(Number.MAX_SAFE_INTEGER) &&
      BigInt(frac.priceDen) <= BigInt(Number.MAX_SAFE_INTEGER);

    if (canCheckCross) {
      const priceLimitPayload =
        side === "buy"
          ? { maxPriceNum: Number(frac.priceNum), maxPriceDen: Number(frac.priceDen) }
          : { minPriceNum: Number(frac.priceNum), minPriceDen: Number(frac.priceDen) };

      let batchIdx = 0;
      const maxBatches = 5;
      while (remainingRaw > BigInt(0) && batchIdx < maxBatches) {
        let crossQuote: OrderbookRoutePlan | null = null;
        try {
          crossQuote = await quoteOrderbookTake(network, {
            pairKey: activePair.pairKey,
            tokenCodeHash: activePair.tokenCodeHash,
            tokenID: activePair.tokenID,
            side,
            targetToken: Number(remainingRaw),
            ...priceLimitPayload,
          });
        } catch (err: any) {
          const msg = String(err?.message || "");
          // Expected "no crossing / no fillable counterparty" responses from RouteTake mean
          // nothing matches at this limit price — break out and post the resting Limit order.
          if (
            /no available (buy|sell) liquidity|no fillable orders satisfy minfill\/dust/i.test(msg)
          ) {
            break;
          }
          message.error(
            msg || "Failed to check crossing orders; please refresh and retry."
          );
          void loadPairData();
          return;
        }
        if (!crossQuote || crossQuote.legs.length === 0 || crossQuote.filledToken <= 0) {
          break;
        }
        const batchTarget = Number(remainingRaw);
        const batchQtyText = formatRawToInputString(crossQuote.filledToken, tokenDecimals);
        const batchAvgHuman = formatHumanPriceFromRaw(
          crossQuote.avgPrice,
          tokenDecimals,
          quoteDecimals
        );
        const res = await runMetaletOrderbookFlow({
          kind: "take",
          title:
            crossQuote.unfilledToken === 0
              ? `Limit ${side === "buy" ? "Buy" : "Sell"} · Instant Match`
              : `Limit ${side === "buy" ? "Buy" : "Sell"} · Match Batch #${batchIdx + 1}`,
          summary: `Match ${batchQtyText} ${tokenSymbol} across ${crossQuote.legs.length} crossing order(s) @ avg ${batchAvgHuman} ${quoteSymbol} (limit ${priceInput} ${quoteSymbol}).`,
          hasSoftLock: true,
          prepareFn: () =>
            prepareOrderbookTake(network, {
              takerAddress: mvcAddress,
              pairKey: activePair.pairKey,
              tokenCodeHash: activePair.tokenCodeHash,
              tokenID: activePair.tokenID,
              side,
              targetToken: batchTarget,
              ...priceLimitPayload,
            }),
        });
        if (!res.ok) return;
        const filledRaw = BigInt(res.draft?.routePlan?.filledToken || crossQuote.filledToken);
        if (filledRaw <= BigInt(0)) break;
        matchedTotalRaw += filledRaw;
        remainingRaw = remainingRaw > filledRaw ? remainingRaw - filledRaw : BigInt(0);
        batchIdx += 1;
        if (remainingRaw > BigInt(0)) {
          await new Promise((resolve) => window.setTimeout(resolve, 600));
        }
      }
    }

    if (remainingRaw <= BigInt(0)) {
      setLimitCrossPlan(null);
      return;
    }

    await placeRestingLimitOrder(remainingRaw, frac, matchedTotalRaw);
  };

  // Cancel Live Order
  const handleCancelOrder = async (ord: OrderbookLiveOrder) => {
    if (!mvcAddress) {
      await connectMvcWallet();
      return;
    }
    const isTok = Boolean(ord.isTokenOrder || isTokenPairKey(ord.pairKey));
    const ordSide: "ask" | "bid" | "token" = isTok
      ? "token"
      : ord.sideName === "bid" || ord.side === 2
        ? "bid"
        : "ask";
    await runMetaletOrderbookFlow({
      kind: "cancel",
      title: `Cancel ${isTok ? "OrderTokenV2" : ordSide === "ask" ? "OrderAskV2" : "OrderBidV2"}`,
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

  // Summarize total recoverable tokens across stranded escrows (e.g. "40 MC")
  const refundableSummaryText = useMemo(() => {
    if (refundableFillers.length === 0) return "";
    const totals = new Map<string, { symbol: string; decimals: number; raw: bigint }>();
    for (const item of refundableFillers) {
      const key = `${item.tokenCodeHash}:${item.tokenID}`.toLowerCase();
      const prev = totals.get(key) || {
        symbol: item.tokenSymbol || "TOKEN",
        decimals: item.tokenDecimals ?? 8,
        raw: BigInt(0),
      };
      prev.raw += BigInt(item.tokenAmount || "0");
      totals.set(key, prev);
    }
    return Array.from(totals.values())
      .map((t) => `${formatRawAmount(t.raw.toString(), t.decimals, 4)} ${t.symbol}`)
      .join(" + ");
  }, [refundableFillers]);

  // One-click non-custodial OP_REFUND for 1 or all stranded OrderBidFiller / OrderTokenFiller escrows
  const handleRefundFillers = async (items: OrderbookRefundableFiller[]) => {
    if (!mvcAddress) {
      await connectMvcWallet();
      return;
    }
    if (!items || items.length === 0) return;

    const totalBatches = Math.ceil(items.length / 4);
    for (let b = 0; b < totalBatches; b++) {
      const batch = items.slice(b * 4, (b + 1) * 4);
      const batchTotals = new Map<string, { symbol: string; decimals: number; raw: bigint }>();
      for (const it of batch) {
        const key = `${it.tokenCodeHash}:${it.tokenID}`.toLowerCase();
        const prev = batchTotals.get(key) || {
          symbol: it.tokenSymbol || "TOKEN",
          decimals: it.tokenDecimals ?? 8,
          raw: BigInt(0),
        };
        prev.raw += BigInt(it.tokenAmount || "0");
        batchTotals.set(key, prev);
      }
      const amtText = Array.from(batchTotals.values())
        .map((t) => `${formatRawAmount(t.raw.toString(), t.decimals, 4)} ${t.symbol}`)
        .join(" + ");

      const res = await runMetaletOrderbookFlow({
        kind: "refund",
        title:
          totalBatches > 1
            ? `Escrow OP_REFUND · Batch ${b + 1}/${totalBatches}`
            : `Escrow OP_REFUND · Reclaim ${amtText}`,
        summary: `Reclaim ${amtText} from ${batch.length} stranded escrow contract(s) directly back to ${shortHash(mvcAddress, 8, 6)}.`,
        hasSoftLock: false,
        prepareFn: () =>
          prepareOrderbookRefund(network, {
            takerAddress: mvcAddress,
            items: batch.map((it) => ({
              kind: it.kind,
              fillerTxid: it.fillerTxid,
              fillerVout: it.fillerVout,
              tokenTxid: it.tokenTxid,
              tokenVout: it.tokenVout,
            })),
          }),
      });
      if (!res.ok) return;
      if (b + 1 < totalBatches) {
        await new Promise((resolve) => window.setTimeout(resolve, 600));
      }
    }
  };

  // Percentage quick-fill
  const handlePctSelect = (pct: number) => {
    setActivePct(pct);
    const px =
      Number(priceInput) ||
      rawPriceToHumanNumber(
        depth?.bestAsk || depth?.bestBid || activePair?.lastPrice,
        tokenDecimals,
        quoteDecimals
      );
    if (side === "buy") {
      if (activeQuoteBalanceRaw <= BigInt(0) || px <= 0) return;
      const spendHuman =
        (Number(activeQuoteBalanceRaw) / Math.pow(10, quoteDecimals)) * (pct / 100);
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
    const h = rawPriceToHumanNumber(raw, tokenDecimals, quoteDecimals);
    if (h > 0) setPriceInput(formatHumanPriceNumber(h));
  };

  // List a custom SPACE/FT or FT/FT pair by paying the 300,000 sats BTC platform listing fee
  const handleAddCustomPair = async () => {
    if (listingCustomPair) return;
    const ch = customCodeHash.trim().toLowerCase();
    const tid = customTokenID.trim().toLowerCase();
    const sym = customSymbol.trim().toUpperCase();
    const dec = Math.max(0, Math.min(18, parseInt(customDecimals, 10) || 8));
    if (ch.length !== 40 || tid.length !== 40 || !/^[0-9a-f]{40}$/.test(ch) || !/^[0-9a-f]{40}$/.test(tid)) {
      message.warning("Base tokenCodeHash and tokenID must each be 40-char hex strings.");
      return;
    }
    if (!sym || sym.length > 24) {
      message.warning("Please enter a valid Base Symbol (e.g. MC, 1-24 chars).");
      return;
    }

    let pairKey = `${ch}:${tid}`;
    let qch = "";
    let qtid = "";
    let qsym = "SPACE";
    let qdec = SPACE_DECIMALS;

    if (customQuoteMode === "token") {
      qch = customQuoteCodeHash.trim().toLowerCase();
      qtid = customQuoteTokenID.trim().toLowerCase();
      qsym = customQuoteSymbol.trim().toUpperCase();
      qdec = Math.max(0, Math.min(18, parseInt(customQuoteDecimals, 10) || 8));
      if (qch.length !== 40 || qtid.length !== 40 || !/^[0-9a-f]{40}$/.test(qch) || !/^[0-9a-f]{40}$/.test(qtid)) {
        message.warning("Quote tokenCodeHash and tokenID must each be 40-char hex strings.");
        return;
      }
      if (!qsym || qsym.length > 24) {
        message.warning("Please enter a valid Quote Symbol (e.g. WBTC, 1-24 chars).");
        return;
      }
      if (ch === qch && tid === qtid) {
        message.warning("Base token and Quote token must be distinct.");
        return;
      }
      pairKey = `${ch}:${tid}/${qch}:${qtid}`;
    }

    // If this pair is already listed, jump straight to it without charging a listing fee
    const alreadyListed = allPairs.find((p) => p.pairKey.toLowerCase() === pairKey);
    if (alreadyListed) {
      message.info(
        `${alreadyListed.symbol || sym} / ${alreadyListed.quoteSymbol || qsym} is already listed — switched directly (no fee required).`
      );
      setSelectedPairKey(alreadyListed.pairKey.toLowerCase());
      setShowCustomPair(false);
      syncPairUrl(alreadyListed, "push");
      return;
    }

    const wallet = (window as any).metaidwallet;
    if (!wallet?.btc || typeof wallet.btc.signPsbt !== "function") {
      message.warning("Please install and unlock Metalet wallet (BTC) to pay the listing fee.");
      return;
    }

    const requiredFeeSats = listingFeeSats || ORDERBOOK_LISTING_FEE_SATS;
    const targetFeeAddr = listingFeeAddress || getOrderbookListingFeeAddress(network);

    setListingCustomPair(true);
    try {
      let payerAddr = "";
      try {
        payerAddr = await wallet.btc.getAddress();
      } catch {
        // will connect below
      }
      if (!payerAddr && typeof wallet.btc.connect === "function") {
        const conn = await wallet.btc.connect();
        payerAddr = conn?.address || (await wallet.btc.getAddress());
      }
      if (!payerAddr) {
        throw new Error("Unable to read BTC address from Metalet wallet");
      }
      const pubKeyHex = await wallet.btc.getPublicKey();
      if (!pubKeyHex) {
        throw new Error("Unable to read BTC public key from Metalet wallet");
      }

      const rawUtxos = await getUtxos(payerAddr, network);
      const spendableUtxos = (rawUtxos || [])
        .map((u: any) => {
          const val = Number(u?.satoshis ?? u?.satoshi ?? 0);
          return {
            ...u,
            satoshis: val,
            satoshi: val,
          };
        })
        .filter((u: any) => u.satoshis > 600);

      if (spendableUtxos.length === 0) {
        throw new Error(
          `Insufficient BTC balance. Custom pair listing requires ${(requiredFeeSats / 1e8).toFixed(4)} BTC (${requiredFeeSats.toLocaleString()} sats) + miner fee.`
        );
      }

      const btcFeeRate = Math.max(Number(walletFeeRate) || 5, 1);
      const btcNet = getNetworks(network);
      const addrType = determineAddressInfo(payerAddr).toUpperCase();
      const payerScript = btcAddressLib.toOutputScript(payerAddr, btcNet);
      const pubKeyBuf = Buffer.from(pubKeyHex, "hex");

      const payRes = await buildTx(
        spendableUtxos,
        new Decimal(requiredFeeSats),
        btcFeeRate,
        { feeAddress: targetFeeAddr, feeSats: requiredFeeSats },
        payerAddr,
        async (params, selectedUTXOs, change, needChange, signPsbtFlag) => {
          const psbt = new Psbt({ network: btcNet });
          for (const u of selectedUTXOs) {
            const inp = await createPsbtInput({
              utxo: u,
              addressType: addrType,
              publicKey: pubKeyBuf,
              script: payerScript,
              network,
            });
            psbt.addInput(inp);
          }
          psbt.addOutput({
            address: params.feeAddress,
            value: params.feeSats,
          });
          const changeSats = Math.floor(change.toNumber());
          if (needChange) {
            psbt.addOutput({
              address: payerAddr,
              value: Math.max(546, changeSats),
            });
          } else if (changeSats >= 546) {
            psbt.addOutput({
              address: payerAddr,
              value: changeSats,
            });
          }
          if (!signPsbtFlag) return psbt;

          const signedHex = await wallet.btc.signPsbt({
            psbtHex: psbt.toHex(),
            options: { autoFinalized: true },
          });
          if (typeof signedHex === "object") {
            if ((signedHex as any)?.status === "canceled") {
              throw new Error("BTC listing fee signature canceled");
            }
            throw new Error((signedHex as any)?.message || "Failed to sign BTC listing payment");
          }
          return Psbt.fromHex(signedHex);
        },
        true,
        true
      );

      const listed = await listCustomOrderbookPair(network, {
        tokenCodeHash: ch,
        tokenID: tid,
        symbol: sym,
        decimals: dec,
        ...(customQuoteMode === "token"
          ? {
              quoteTokenCodeHash: qch,
              quoteTokenID: qtid,
              quoteSymbol: qsym,
              quoteDecimals: qdec,
            }
          : {}),
        payerAddress: payerAddr,
        rawTx: payRes.rawTx,
      });

      const newPair: OrderbookPairSummary = listed.pair || {
        pairKey: listed.pairKey || pairKey,
        isTokenPair: customQuoteMode === "token",
        tokenCodeHash: ch,
        tokenID: tid,
        symbol: sym,
        decimals: dec,
        ...(customQuoteMode === "token"
          ? {
              quoteTokenCodeHash: qch,
              quoteTokenID: qtid,
              quoteSymbol: qsym,
              quoteDecimals: qdec,
            }
          : {
              quoteSymbol: "SPACE",
              quoteDecimals: SPACE_DECIMALS,
            }),
        bestBid: "",
        bestAsk: "",
        lastPrice: "",
        change24hPct: "0",
        volume24hToken: 0,
        volume24hSats: 0,
        askCount: 0,
        bidCount: 0,
      };

      setCustomPairs((prev) => [
        newPair,
        ...prev.filter((p) => p.pairKey.toLowerCase() !== newPair.pairKey.toLowerCase()),
      ]);
      setSelectedPairKey(newPair.pairKey.toLowerCase());
      setShowCustomPair(false);
      syncPairUrl(newPair, "push");
      void loadPairs();
      message.success(
        `Listed ${newPair.symbol} / ${newPair.quoteSymbol}! BTC fee tx: ${shortHash(listed.paymentTxid, 8, 6)}`
      );
    } catch (err: any) {
      message.error(err?.message || "Failed to pay BTC listing fee or list custom pair");
    } finally {
      setListingCustomPair(false);
    }
  };

  // Prepare Ask/Bid rows (Asks sorted highest->lowest toward spread)
  const getLevelMinFillWall = useCallback(
    (lvl: OrderbookDepthLevel) => {
      const minRaw = Number(lvl.minFillToken || 0);
      if (!Number.isFinite(minRaw) || minRaw <= 0) return null;
      const maxRaw = Number(lvl.maxMinFillToken || 0);
      const priceNum = Number(lvl.price);
      let isWall = false;
      let estQuoteHuman: string | null = null;
      if (isTokenPair) {
        const unitThreshold = Math.pow(10, Math.max(0, tokenDecimals - 2));
        isWall = minRaw > 100 && (minRaw >= unitThreshold || minRaw >= lvl.tokenAmount * 0.005);
      } else {
        const minFillSats = Number.isFinite(priceNum) && priceNum > 0 ? minRaw * priceNum : 0;
        isWall =
          minFillSats >= 1_000_000 ||
          (lvl.tokenAmount > 0 && minRaw >= lvl.tokenAmount * 0.5 && minFillSats >= 100_000);
        if (minFillSats > 0) {
          estQuoteHuman = formatRawAmount(String(Math.ceil(minFillSats)), quoteDecimals, 4);
        }
      }
      if (!isWall) return null;
      const minHuman = formatRawAmount(String(minRaw), tokenDecimals, 4);
      const maxHuman =
        maxRaw > minRaw ? formatRawAmount(String(maxRaw), tokenDecimals, 4) : null;
      return {
        minRaw,
        maxRaw,
        minHuman,
        maxHuman,
        estQuoteHuman,
      };
    },
    [isTokenPair, tokenDecimals, quoteDecimals]
  );

  const renderLevelWallTooltip = (
    lvl: OrderbookDepthLevel,
    lvlSide: "ask" | "bid",
    wall: NonNullable<ReturnType<typeof getLevelMinFillWall>>
  ) => (
    <div className="bookWallTipBody">
      <div className="bookWallTipHead">
        <span className="dot" />
        <span>单笔最小成交限制（合约门槛）</span>
      </div>
      <div className="bookWallTipMain">
        <span>{lvlSide === "ask" ? "最少单笔买入" : "最少单笔卖出"}</span>
        <strong>
          ≥ {wall.minHuman} {tokenSymbol}
        </strong>
      </div>
      {wall.estQuoteHuman && (
        <div className="bookWallTipSub">
          约合 {wall.estQuoteHuman} {quoteSymbol}
        </div>
      )}
      {wall.maxHuman && (
        <div className="bookWallTipSub">
          该档位共 {lvl.orderCount} 笔挂单，大单门槛最高 ≥ {wall.maxHuman} {tokenSymbol}
        </div>
      )}
      <div className="bookWallTipFoot">
        链上合约限制：低于该数量无法吃此档位挂单；可调大数量或点击右侧改挂限价单。
      </div>
      {(lvl.lockedCount || 0) > 0 && (
        <div className="bookWallTipLock">
          另有 {lvl.lockedCount} 笔 UTXO 正在签单软锁中（25s）
        </div>
      )}
    </div>
  );

  const renderWallBadgeIcon = () => (
    <span className="bookMinWallIcon" aria-label="Min fill restriction">
      <svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <rect x="1" y="2" width="4.4" height="2.4" rx="0.5" fill="currentColor" />
        <rect x="6.6" y="2" width="4.4" height="2.4" rx="0.5" fill="currentColor" />
        <rect x="1" y="5.4" width="2.4" height="2.4" rx="0.5" fill="currentColor" />
        <rect x="4.5" y="5.4" width="4.6" height="2.4" rx="0.5" fill="currentColor" />
        <rect x="10.1" y="5.4" width="0.9" height="2.4" rx="0.4" fill="currentColor" />
        <rect x="1" y="8.8" width="4.4" height="2.2" rx="0.5" fill="currentColor" />
        <rect x="6.6" y="8.8" width="4.4" height="2.2" rx="0.5" fill="currentColor" />
      </svg>
    </span>
  );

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

  const latestTradePrice =
    trades.length > 0 &&
    (trades[0].pairKey || "").toLowerCase() === activePairKey &&
    trades[0].price
      ? trades[0].price
      : "";
  const midPriceRaw =
    latestTradePrice || activePair?.lastPrice || depth?.bestBid || depth?.bestAsk || "";
  const midPriceHuman = formatHumanPriceFromRaw(midPriceRaw, tokenDecimals, quoteDecimals);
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

      {/* Optional Custom Pair Input Bar (SPACE-quoted or FT/FT e.g. WBTC) */}
      {showCustomPair && (
        <div className="bookCustomPairWrap">
          <div className="bookCustomPairHead">
            <div className="bookPillTabs">
              <button
                type="button"
                className={`bookPTab ${customQuoteMode === "token" ? "active" : ""}`}
                onClick={() => setCustomQuoteMode("token")}
              >
                <Trans>FT / FT (e.g. WBTC)</Trans>
              </button>
              <button
                type="button"
                className={`bookPTab ${customQuoteMode === "space" ? "active" : ""}`}
                onClick={() => setCustomQuoteMode("space")}
              >
                <Trans>FT / SPACE</Trans>
              </button>
            </div>
            <div className="bookWalletChips">
              <span style={{ fontSize: 11, color: "var(--book-text-3)" }}>
                <Trans>Featured FTs</Trans>:
              </span>
              {FEATURED_ORDERBOOK_TOKENS.map((tk) => (
                <button
                  key={`feat-${tk.codeHash}:${tk.tokenID}`}
                  type="button"
                  className="bookWalletChip"
                  title="Click to fill Base; Shift+Click to fill Quote"
                  onClick={(e) => {
                    if (e.shiftKey && customQuoteMode === "token") {
                      setCustomQuoteCodeHash(tk.codeHash);
                      setCustomQuoteTokenID(tk.tokenID);
                      setCustomQuoteSymbol(tk.symbol);
                      setCustomQuoteDecimals(String(tk.decimals));
                    } else {
                      setCustomCodeHash(tk.codeHash);
                      setCustomTokenID(tk.tokenID);
                      setCustomSymbol(tk.symbol);
                      setCustomDecimals(String(tk.decimals));
                    }
                  }}
                >
                  {tk.symbol}
                </button>
              ))}
              {customQuoteMode === "token" && (
                <button
                  type="button"
                  className="bookWalletChip"
                  title="Use WBTC as Quote token"
                  onClick={() => {
                    const wbtc = FEATURED_ORDERBOOK_TOKENS[0];
                    setCustomQuoteCodeHash(wbtc.codeHash);
                    setCustomQuoteTokenID(wbtc.tokenID);
                    setCustomQuoteSymbol(wbtc.symbol);
                    setCustomQuoteDecimals(String(wbtc.decimals));
                  }}
                >
                  Quote: WBTC
                </button>
              )}
            </div>
            {walletTokenList.length > 0 && (
              <div className="bookWalletChips">
                <span style={{ fontSize: 11, color: "var(--book-text-3)" }}>
                  <Trans>Wallet FTs</Trans>:
                </span>
                {walletTokenList.slice(0, 6).map((tk) => (
                  <button
                    key={`${tk.codeHash}:${tk.tokenID}`}
                    type="button"
                    className="bookWalletChip"
                    title="Click to fill Base; Shift+Click to fill Quote"
                    onClick={(e) => {
                      if (e.shiftKey && customQuoteMode === "token") {
                        setCustomQuoteCodeHash(tk.codeHash);
                        setCustomQuoteTokenID(tk.tokenID);
                        setCustomQuoteSymbol(tk.symbol);
                        setCustomQuoteDecimals(String(tk.decimals));
                      } else {
                        setCustomCodeHash(tk.codeHash);
                        setCustomTokenID(tk.tokenID);
                        setCustomSymbol(tk.symbol);
                        setCustomDecimals(String(tk.decimals));
                      }
                    }}
                  >
                    {tk.symbol} ({formatRawAmount(tk.balanceRaw, tk.decimals, 2)})
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="bookCustomFeeNotice">
            <span>
              <Trans>Custom Pair Listing Fee</Trans>:{" "}
              <b>
                {(listingFeeSats / 1e8).toFixed(4)} BTC ({listingFeeSats.toLocaleString()} sats)
              </b>
            </span>
            <span>
              <Trans>Platform BTC Address</Trans>: <code>{listingFeeAddress}</code>
            </span>
          </div>

          <div className="bookCustomPairBar">
            <input
              placeholder="Base tokenCodeHash (40 hex)"
              value={customCodeHash}
              onChange={(e) => setCustomCodeHash(e.target.value)}
            />
            <input
              placeholder="Base tokenID / genesis (40 hex)"
              value={customTokenID}
              onChange={(e) => setCustomTokenID(e.target.value)}
            />
            <input
              placeholder="Base Symbol (e.g. MC)"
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
              disabled={listingCustomPair}
              onClick={() => void handleAddCustomPair()}
            >
              {listingCustomPair ? (
                <Trans>Paying & Listing...</Trans>
              ) : (
                <>
                  <Trans>Pay</Trans> {(listingFeeSats / 1e8).toFixed(3)} BTC &amp;{" "}
                  <Trans>List</Trans>
                </>
              )}
            </button>
          </div>

          {customQuoteMode === "token" && (
            <div className="bookCustomPairBar">
              <input
                placeholder="Quote tokenCodeHash (40 hex, e.g. WBTC)"
                value={customQuoteCodeHash}
                onChange={(e) => setCustomQuoteCodeHash(e.target.value)}
              />
              <input
                placeholder="Quote tokenID / genesis (40 hex)"
                value={customQuoteTokenID}
                onChange={(e) => setCustomQuoteTokenID(e.target.value)}
              />
              <input
                placeholder="Quote Symbol (e.g. WBTC)"
                value={customQuoteSymbol}
                onChange={(e) => setCustomQuoteSymbol(e.target.value)}
              />
              <input
                placeholder="Quote Decimals"
                value={customQuoteDecimals}
                onChange={(e) => setCustomQuoteDecimals(e.target.value)}
              />
              <span style={{ fontSize: 11, color: "var(--book-text-3)", alignSelf: "center" }}>
                OrderTokenV2
              </span>
            </div>
          )}
        </div>
      )}

      {/* Horizontal 4-Up Pair Strip */}
      <section className="bookPairStrip">
        {allPairs.length > 0 ? (
          allPairs.slice(0, 8).map((p) => {
            const isAct = p.pairKey.toLowerCase() === activePairKey.toLowerCase();
            const pIsTok = Boolean(p.isTokenPair || isTokenPairKey(p.pairKey));
            const pQuoteSym =
              p.quoteSymbol || (pIsTok ? shortHash(p.quoteTokenID || "", 4, 4) : "SPACE");
            const pQuoteDec = p.quoteDecimals ?? SPACE_DECIMALS;
            const chg = formatSignedPct(p.change24hPct);
            const accent = getTokenAccentColor(p.symbol || "TK");
            const qAccent = getTokenAccentColor(pQuoteSym);
            const pxText = formatHumanPriceFromRaw(
              p.lastPrice || p.bestBid || p.bestAsk,
              p.decimals ?? 8,
              pQuoteDec
            );
            return (
              <button
                type="button"
                key={p.pairKey}
                className={`bookPairTile ${isAct ? "active" : ""}`}
                onClick={() => {
                  setSelectedPairKey(p.pairKey.toLowerCase());
                  syncPairUrl(p, "push");
                }}
              >
                <div className="bookPairTop">
                  <div className="bookPairNameWrap">
                    <div className="bookPairIcons">
                      <span className="bookTkIco" style={{ background: accent }}>
                        {(p.symbol || "TK").slice(0, 2).toUpperCase()}
                      </span>
                      {pIsTok ? (
                        <span className="bookTkIco" style={{ background: qAccent }}>
                          {pQuoteSym.slice(0, 2).toUpperCase()}
                        </span>
                      ) : (
                        <img src={mvcIcon} alt="SPACE" className="bookTkIco" />
                      )}
                    </div>
                    <span>
                      {p.symbol || shortHash(p.tokenID, 4, 4)} / {pQuoteSym}
                    </span>
                  </div>
                  <span className={`bookPairChg ${chg.direction}`}>{chg.text}</span>
                </div>
                <div className="bookPairBot">
                  <span className="bookPairPrice">
                    {pxText}
                    <small>{pQuoteSym}</small>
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
                <Trans>Price</Trans> ({quoteSymbol})
              </span>
              <span>
                <Trans>Size</Trans> ({tokenSymbol})
              </span>
              <span>
                <Trans>Total</Trans> ({quoteSymbol})
              </span>
            </div>

            <div className="bookObStack" style={{ justifyContent: "flex-end" }}>
              {displayAsks.length > 0 ? (
                displayAsks.map((lvl) => {
                  const pctW = Math.min(100, Math.round((lvl.tokenAmount / maxAskQty) * 94));
                  const pHuman = formatHumanPriceFromRaw(lvl.price, tokenDecimals, quoteDecimals);
                  const wall = getLevelMinFillWall(lvl);
                  const rowBtn = (
                    <button
                      type="button"
                      key={`a-${lvl.price}`}
                      className={`bookObRow ask ${(lvl.lockedCount || 0) > 0 ? "locked" : ""} ${
                        wall ? "hasMinWall" : ""
                      }`}
                      onClick={() => {
                        if (pHuman !== "—") setPriceInput(pHuman);
                        setSide("buy");
                        if (orderType === "market" || !amountInput.trim()) {
                          const qtyStr = formatRawToInputString(lvl.tokenAmount, tokenDecimals);
                          if (qtyStr) {
                            setAmountInput(qtyStr);
                            setActivePct(null);
                          }
                        }
                      }}
                      title={
                        wall
                          ? undefined
                          : (lvl.lockedCount || 0) > 0
                            ? `${lvl.lockedCount} UTXO soft-locked (25s)`
                            : "Click to fill price"
                      }
                    >
                      <div className="bar" style={{ width: `${pctW}%` }} />
                      <span className="p">
                        <span>{pHuman}</span>
                        {wall && renderWallBadgeIcon()}
                      </span>
                      <span>
                        {formatRawAmount(String(lvl.tokenAmount), tokenDecimals, 2)}
                        <i className="cnt">×{lvl.orderCount}</i>
                      </span>
                      <span style={{ color: "var(--book-text-2)" }}>
                        {formatRawAmount(String(lvl.satsTotal), quoteDecimals, 4)}
                      </span>
                    </button>
                  );
                  return wall ? (
                    <Tooltip
                      key={`a-${lvl.price}`}
                      placement="right"
                      color="#161922"
                      overlayClassName="bookWallTooltip"
                      title={renderLevelWallTooltip(lvl, "ask", wall)}
                    >
                      {rowBtn}
                    </Tooltip>
                  ) : (
                    rowBtn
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
                  {activePair ? `${tokenSymbol} / ${quoteSymbol}` : "—"}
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
                  const pHuman = formatHumanPriceFromRaw(lvl.price, tokenDecimals, quoteDecimals);
                  const wall = getLevelMinFillWall(lvl);
                  const rowBtn = (
                    <button
                      type="button"
                      key={`b-${lvl.price}`}
                      className={`bookObRow bid ${(lvl.lockedCount || 0) > 0 ? "locked" : ""} ${
                        wall ? "hasMinWall" : ""
                      }`}
                      onClick={() => {
                        if (pHuman !== "—") setPriceInput(pHuman);
                        setSide("sell");
                        if (orderType === "market" || !amountInput.trim()) {
                          const qtyStr = formatRawToInputString(lvl.tokenAmount, tokenDecimals);
                          if (qtyStr) {
                            setAmountInput(qtyStr);
                            setActivePct(null);
                          }
                        }
                      }}
                      title={
                        wall
                          ? undefined
                          : (lvl.lockedCount || 0) > 0
                            ? `${lvl.lockedCount} UTXO soft-locked (25s)`
                            : "Click to fill price"
                      }
                    >
                      <div className="bar" style={{ width: `${pctW}%` }} />
                      <span className="p">
                        <span>{pHuman}</span>
                        {wall && renderWallBadgeIcon()}
                      </span>
                      <span>
                        {formatRawAmount(String(lvl.tokenAmount), tokenDecimals, 2)}
                        <i className="cnt">×{lvl.orderCount}</i>
                      </span>
                      <span style={{ color: "var(--book-text-2)" }}>
                        {formatRawAmount(String(lvl.satsTotal), quoteDecimals, 4)}
                      </span>
                    </button>
                  );
                  return wall ? (
                    <Tooltip
                      key={`b-${lvl.price}`}
                      placement="right"
                      color="#161922"
                      overlayClassName="bookWallTooltip"
                      title={renderLevelWallTooltip(lvl, "bid", wall)}
                    >
                      {rowBtn}
                    </Tooltip>
                  ) : (
                    rowBtn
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
                      {formatHumanPriceFromRaw(t.price, tokenDecimals, quoteDecimals)}
                    </span>
                    <span>
                      {formatRawAmount(String(t.fillToken), tokenDecimals, 2)}
                      {t.isPartial && <i className="bookTagPartial">P</i>}
                    </span>
                    <span style={{ color: "var(--book-text-3)", fontSize: 10.5 }}>
                      {formatClockTime(t.tradeTime)}
                      {t.isMempool && <i className="bookTag0c">0c</i>}
                    </span>
                    <span
                      className="bookTxIconBadge"
                      title={`View on MVCScan: ${t.txid}`}
                    >
                      <LinkOutlined />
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
              quoteDecimals={quoteDecimals}
              lastPriceRaw={midPriceRaw}
            />
          </div>

          {/* My Active Orders & Partial Fill UTXO Chain */}
          <div className="bookCard bookOrdersCard">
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
                <button
                  type="button"
                  className={`bookPTab ${ordersTab === "refund" ? "active" : ""}`}
                  onClick={() => setOrdersTab("refund")}
                >
                  <Trans>Escrow Refund</Trans>
                  {refundableFillers.length > 0 && (
                    <span className="bookRefundTabBadge">{refundableFillers.length}</span>
                  )}
                </button>
              </div>
            </div>

            {mvcAddress && refundableFillers.length > 0 && ordersTab !== "refund" && (
              <div className="bookRefundBanner">
                <div className="bookRefundBannerText">
                  <b>
                    <Trans>Recoverable Escrow Assets</Trans>: {refundableSummaryText} (
                    {refundableFillers.length})
                  </b>
                  <span>
                    <Trans>
                      Tokens locked in interrupted Take transactions can be reclaimed directly to your wallet via OP_REFUND.
                    </Trans>
                  </span>
                </div>
                <div className="bookRefundActions">
                  <button
                    type="button"
                    className="bookRefundBtn"
                    onClick={() => setOrdersTab("refund")}
                  >
                    <Trans>Details</Trans>
                  </button>
                  <button
                    type="button"
                    className="bookRefundAllBtn"
                    onClick={() => void handleRefundFillers(refundableFillers)}
                  >
                    <Trans>One-Click Refund All</Trans>
                  </button>
                </div>
              </div>
            )}

            <div className="bookOrderList">
              {ordersTab === "refund" ? (
                !mvcAddress ? (
                  <div className="bookEmptyHint">
                    <Trans>Connect Metalet (MVC) to scan and reclaim stranded escrow assets.</Trans>
                  </div>
                ) : (
                  <>
                    <div className="bookRefundToolbar">
                      <span>
                        {loadingRefunds
                          ? "Scanning recent MVC transactions for stranded escrows..."
                          : refundableFillers.length > 0
                            ? `${refundableFillers.length} refundable escrow(s) · ${refundableSummaryText}`
                            : "No stranded escrow contracts found in recent transactions."}
                      </span>
                      <div className="bookRefundActions">
                        <button
                          type="button"
                          className="bookScanBtn"
                          disabled={loadingRefunds}
                          onClick={() => void loadRefundableFillers()}
                        >
                          <ReloadOutlined spin={loadingRefunds} />{" "}
                          <Trans>Rescan</Trans>
                        </button>
                        {refundableFillers.length > 0 && (
                          <button
                            type="button"
                            className="bookRefundAllBtn"
                            onClick={() => void handleRefundFillers(refundableFillers)}
                          >
                            <Trans>One-Click Refund All</Trans> ({refundableFillers.length})
                          </button>
                        )}
                      </div>
                    </div>
                    {refundableFillers.length === 0 && !loadingRefunds ? (
                      <div className="bookEmptyHint">
                        <Trans>All your Take transactions settled cleanly — no refund needed.</Trans>
                      </div>
                    ) : (
                      refundableFillers.map((item) => {
                        const key = `${item.fillerTxid}:${item.fillerVout}:${item.tokenTxid}:${item.tokenVout}`;
                        const isTokFiller = item.kind === "token_filler";
                        const dec = item.tokenDecimals ?? 8;
                        const sym = item.tokenSymbol || shortHash(item.tokenID, 4, 4);
                        return (
                          <div key={key} className="bookOrdItem">
                            <div className="bookOrdTop">
                              <div className="bookOrdLeft">
                                <span className={`bookSideBadge ${isTokFiller ? "ask" : "bid"}`}>
                                  {isTokFiller ? "Token Escrow" : "Bid Escrow"}
                                </span>
                                <span className="bookOrdPair">
                                  {formatRawAmount(item.tokenAmount, dec, 4)} {sym}
                                </span>
                                <a
                                  href={getMvcExplorerTxUrl(item.tokenTxid, network)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="bookTxIconLink"
                                  title={`View on MVCScan: ${item.tokenTxid}`}
                                >
                                  <LinkOutlined />
                                  <span>
                                    {shortHash(item.tokenTxid, 6, 4)}:{item.tokenVout}
                                  </span>
                                </a>
                              </div>
                              <button
                                type="button"
                                className="bookRefundBtn"
                                onClick={() => void handleRefundFillers([item])}
                              >
                                <Trans>Refund</Trans>
                              </button>
                            </div>
                            <div className="bookOrdMid">
                              <span>
                                <Trans>Escrow</Trans>{" "}
                                <a
                                  href={getMvcExplorerTxUrl(item.fillerTxid, network)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="bookTxIconLink"
                                  title={`View on MVCScan: ${item.fillerTxid}`}
                                >
                                  <LinkOutlined />
                                  <span>
                                    {shortHash(item.fillerTxid, 6, 4)}:{item.fillerVout}
                                  </span>
                                </a>
                              </span>
                              {isTokFiller && item.fillerSatoshis > 546 && (
                                <span style={{ color: "var(--book-lime)" }}>
                                  + {formatRawAmount(String(item.fillerSatoshis), SPACE_DECIMALS, 5)}{" "}
                                  SPACE
                                </span>
                              )}
                              <span style={{ color: "var(--book-text-3)" }}>
                                {item.time ? formatClockTime(item.time * 1000) : "—"}
                              </span>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </>
                )
              ) : ordersTab === "open" ? (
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
                    const isTok = Boolean(ord.isTokenOrder || isTokenPairKey(ord.pairKey));
                    const pairInfo = allPairs.find(
                      (p) => p.pairKey.toLowerCase() === ord.pairKey.toLowerCase()
                    );
                    const dec = pairInfo?.decimals ?? tokenDecimals;
                    const qDec = pairInfo?.quoteDecimals ?? quoteDecimals;
                    const sym = pairInfo?.symbol || shortHash(ord.tokenID, 4, 4);
                    const qSym = pairInfo?.quoteSymbol || (isTok ? shortHash(ord.quoteTokenID || "", 4, 4) : "SPACE");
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
                            <span className="bookOrdPair">
                              {sym} / {qSym}
                            </span>
                            <span className="bookOrdMeta">
                              {isTok ? "OrderTokenV2" : isAsk ? "OrderAskV2" : "OrderBidV2"}
                            </span>
                            <a
                              href={getMvcExplorerTxUrl(ord.txid, network)}
                              target="_blank"
                              rel="noreferrer"
                              className="bookTxIconLink"
                              title={`View on MVCScan: ${ord.txid}`}
                            >
                              <LinkOutlined />
                              <span>
                                {shortHash(ord.txid, 6, 4)}:{ord.vout}
                              </span>
                            </a>
                            {ord.isMempool && <i className="bookTag0c">0-conf</i>}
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
                            <b>{formatHumanPriceFromRaw(ord.price, dec, qDec)}</b>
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
                        <span className="bookOrdPair">
                          {tokenSymbol} / {quoteSymbol}
                        </span>
                        {t.isMempool && <i className="bookTag0c">0-conf</i>}
                      </div>
                      <a
                        href={getMvcExplorerTxUrl(t.txid, network)}
                        target="_blank"
                        rel="noreferrer"
                        className="bookTxIconLink"
                        title={`View on MVCScan: ${t.txid}`}
                      >
                        <LinkOutlined />
                        <span>
                          {formatClockTime(t.tradeTime)} · {shortHash(t.txid, 6, 4)}
                        </span>
                      </a>
                    </div>
                    <div className="bookOrdMid">
                      <span>
                        <Trans>Price</Trans>{" "}
                        <b>{formatHumanPriceFromRaw(t.price, tokenDecimals, quoteDecimals)}</b>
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
                    <>
                      <Trans>Estimated Avg Price</Trans> ({quoteSymbol})
                    </>
                  ) : (
                    <>
                      <Trans>Limit Price</Trans> ({quoteSymbol})
                    </>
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
                        ? formatHumanPriceFromRaw(routePlan.avgPrice, tokenDecimals, quoteDecimals)
                        : ""
                      : priceInput
                  }
                  onChange={(e) => setPriceInput(e.target.value)}
                />
                <div className="bookUnitPill">
                  {isTokenPair ? (
                    <span
                      className="bookTkIco"
                      style={{
                        width: 17,
                        height: 17,
                        background: getTokenAccentColor(quoteSymbol),
                      }}
                    >
                      {quoteSymbol.slice(0, 2).toUpperCase()}
                    </span>
                  ) : (
                    <img src={mvcIcon} alt="SPACE" className="bookTkIco" style={{ width: 17, height: 17 }} />
                  )}
                  <span>{quoteSymbol}</span>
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
                    ? `${formatRawAmount(activeQuoteBalanceRaw, quoteDecimals, 4)} ${quoteSymbol}`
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

            {quoteError && orderType === "market" && (
              <div className="bookInlineWarn">{quoteError}</div>
            )}

            {orderType === "limit" && limitCrossPlan && limitCrossPlan.legs.length > 0 && (
              <div className="bookInlineMatch">
                {limitCrossPlan.unfilledToken === 0 ? (
                  <>
                    <b>Instant Match</b> · Will take{" "}
                    <b>
                      {formatRawAmount(String(limitCrossPlan.filledToken), tokenDecimals, 4)}{" "}
                      {tokenSymbol}
                    </b>{" "}
                    across {limitCrossPlan.legs.length} order(s) @ avg{" "}
                    <b>
                      {formatHumanPriceFromRaw(
                        limitCrossPlan.avgPrice,
                        tokenDecimals,
                        quoteDecimals
                      )}{" "}
                      {quoteSymbol}
                    </b>
                  </>
                ) : (
                  <>
                    <b>Cross &amp; Post</b> · Take{" "}
                    <b>
                      {formatRawAmount(String(limitCrossPlan.filledToken), tokenDecimals, 4)}{" "}
                      {tokenSymbol}
                    </b>{" "}
                    now @ avg{" "}
                    <b>
                      {formatHumanPriceFromRaw(
                        limitCrossPlan.avgPrice,
                        tokenDecimals,
                        quoteDecimals
                      )}{" "}
                      {quoteSymbol}
                    </b>
                    , then post{" "}
                    <b>
                      {formatRawAmount(String(limitCrossPlan.unfilledToken), tokenDecimals, 4)}{" "}
                      {tokenSymbol}
                    </b>{" "}
                    resting {side === "buy" ? "Bid" : "Ask"} @ {priceInput}
                  </>
                )}
              </div>
            )}

            {orderType === "limit" && limitCrossNote && !limitCrossPlan && (
              <div className="bookInlineWarn">{limitCrossNote}</div>
            )}

            <div className="bookSummaryGrid">
              <div className="bookSgCell">
                <div className="bookSgK">
                  <Trans>Est. Total</Trans>
                </div>
                <div className="bookSgV lime">
                  {estimatedTotals.totalQuote} {quoteSymbol}
                </div>
              </div>
              <div className="bookSgCell">
                <div className="bookSgK">
                  <Trans>Protocol Fee</Trans>
                </div>
                <div className="bookSgV">
                  {orderType === "limit" && !(limitCrossPlan && limitCrossPlan.legs.length > 0)
                    ? `0 ${quoteSymbol} (Maker)`
                    : `${estimatedTotals.feeQuote} ${estimatedTotals.feeUnit}`}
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
                  `Market Buy ${tokenSymbol} (${isTokenPair ? "OrderTokenV2" : "TakeAsk"})`
                ) : (
                  `Market Sell ${tokenSymbol} (${isTokenPair ? "OrderTokenV2" : "TakeBid"})`
                )
              ) : limitCrossLoading ? (
                <Trans>Checking Order Book Match...</Trans>
              ) : limitCrossPlan && limitCrossPlan.legs.length > 0 ? (
                limitCrossPlan.unfilledToken === 0 ? (
                  `${side === "buy" ? "Buy" : "Sell"} ${tokenSymbol} · Instant Match (${formatRawToInputString(limitCrossPlan.filledToken, tokenDecimals)} ${tokenSymbol})`
                ) : (
                  `Match ${formatRawToInputString(limitCrossPlan.filledToken, tokenDecimals)} + Post ${formatRawToInputString(limitCrossPlan.unfilledToken, tokenDecimals)} ${tokenSymbol}`
                )
              ) : side === "buy" ? (
                `Place Bid · Buy ${tokenSymbol} (${isTokenPair ? "OrderTokenV2" : "OrderBidV2"})`
              ) : (
                `Place Ask · Sell ${tokenSymbol} (${isTokenPair ? "OrderTokenV2" : "OrderAskV2"})`
              )}
            </button>
          </div>

          {/* Smart Order Router & Contract Verification Card */}
          <div className="bookCard">
            <div className="bookCardHead">
              <span className="bookCardTitle">
                {orderType === "market" || (limitCrossPlan && limitCrossPlan.legs.length > 0) ? (
                  <Trans>Smart Order Router Plan</Trans>
                ) : isTokenPair ? (
                  <Trans>OrderTokenV2 Covenant Rules</Trans>
                ) : side === "buy" ? (
                  <Trans>OrderBidV2 Covenant Rules</Trans>
                ) : (
                  <Trans>OrderAskV2 Covenant Rules</Trans>
                )}
              </span>
              <span style={{ fontFamily: "var(--book-mono)", fontSize: 11, color: "var(--book-lime)" }}>
                {orderType === "market"
                  ? `${routePlan?.legs.length || 0} UTXO Legs`
                  : limitCrossPlan && limitCrossPlan.legs.length > 0
                    ? `${limitCrossPlan.legs.length} Crossing Legs`
                    : "Partial Fill V2"}
              </span>
            </div>

            {orderType === "market" || (limitCrossPlan && limitCrossPlan.legs.length > 0) ? (
              (() => {
                const activePlan = orderType === "market" ? routePlan : limitCrossPlan;
                return activePlan && activePlan.legs.length > 0 ? (
                  <>
                    {activePlan.legs.map((leg, i) => (
                      <div key={leg.outpoint} className="bookLegCard">
                        <span>
                          Leg #{i + 1} · {formatHumanPriceFromRaw(leg.price, tokenDecimals, quoteDecimals)}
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
                    {activePlan.unfilledToken > 0 && (
                      <div className="bookInlineWarn" style={{ marginTop: 6, marginBottom: 0 }}>
                        {orderType === "limit" ? (
                          <>
                            <Trans>Remaining will post as Limit {side === "buy" ? "Bid" : "Ask"}</Trans>:{" "}
                            {formatRawAmount(String(activePlan.unfilledToken), tokenDecimals, 2)}{" "}
                            {tokenSymbol} @ {priceInput}
                          </>
                        ) : (
                          <>
                            <Trans>Partial depth available</Trans>:{" "}
                            {formatRawAmount(String(activePlan.unfilledToken), tokenDecimals, 2)}{" "}
                            {tokenSymbol} <Trans>unfilled</Trans>
                          </>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="bookLegCard">
                    <span style={{ color: "var(--book-text-3)" }}>
                      <Trans>Enter an amount to preview multi-UTXO sweep legs.</Trans>
                    </span>
                  </div>
                );
              })()
            ) : (
              <>
                <div className="bookLegCard">
                  <span style={{ color: "var(--book-text-3)" }}>
                    <Trans>Covenant Asset Lock</Trans>
                  </span>
                  <b>
                    {side === "buy"
                      ? `${estimatedTotals.totalQuote} ${quoteSymbol}`
                      : `${amountInput || "0"} ${tokenSymbol}`}
                  </b>
                </div>
                <div className="bookLegCard">
                  <span style={{ color: "var(--book-text-3)" }}>
                    <Trans>Rounding &amp; Continuation</Trans>
                  </span>
                  <b>
                    {isTokenPair
                      ? "Ceil · Dual-FT 0-sig Settle"
                      : side === "buy"
                        ? "Floor · Auto-Continue"
                        : "Ceil · Maker Protected"}
                  </b>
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
                  AskV2 {shortHash(ORDER_ASK_V2_CODEHASH, 6, 4)} · BidV2{" "}
                  {shortHash(ORDER_BID_V2_CODEHASH, 6, 4)} · TokenV2{" "}
                  {shortHash(ORDER_TOKEN_V2_CODEHASH, 6, 4)}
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
