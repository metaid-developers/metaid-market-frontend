import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal, Spin, message } from "antd";
import {
  CheckOutlined,
  LoadingOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SwapOutlined,
} from "@ant-design/icons";
import { useModel, useParams } from "umi";
import mvcIcon from "@/assets/mvc.png";
import Trans from "@/components/Trans";
import {
  SwapOperation,
  SwapPoolView,
  SwapPositionsData,
  SwapQuoteData,
  SwapTxRecord,
  cancelSwapSession,
  fetchSwapHistory,
  fetchSwapPools,
  fetchSwapPositions,
  fetchSwapQuote,
  signWithMetaletMvc,
  startSwapSession,
  submitSwapSignature,
} from "@/services/swapApi";
import {
  formatBpsPercent,
  formatRawAmount,
  formatRawInteger,
  formatSpotPrice,
  getMvcExplorerTxUrl,
  getTokenAccentColor,
  parseAmountToRaw,
  shortHash,
} from "./utils";
import "./index.less";

type StudioMode = "swap" | "add" | "remove";

interface SignModalState {
  open: boolean;
  stage: "idle" | "locking" | "signing" | "broadcasting" | "done" | "error";
  signatureCount: number;
  summary: string;
  sessionId?: string;
  execTxid?: string;
  error?: string;
}

const SLIPPAGE_PRESETS = [
  { label: "0.1%", bps: 10 },
  { label: "0.5%", bps: 50 },
  { label: "1.0%", bps: 100 },
];

export default function SwapPage() {
  const { network, connected } = useModel("wallet");
  const { poolId: routePoolId } = useParams<{ poolId?: string }>();

  // Pools & Selection
  const [pools, setPools] = useState<SwapPoolView[]>([]);
  const [loadingPools, setLoadingPools] = useState<boolean>(true);
  const [poolsError, setPoolsError] = useState<string>("");
  const [selectedPoolId, setSelectedPoolId] = useState<string>(routePoolId || "");

  // MVC Wallet State (independent of BTC address in wallet model)
  const [mvcAddress, setMvcAddress] = useState<string>("");
  const [connectingMvc, setConnectingMvc] = useState<boolean>(false);
  const [positionsData, setPositionsData] = useState<SwapPositionsData | null>(null);
  const [historyList, setHistoryList] = useState<SwapTxRecord[]>([]);

  // Studio Interaction State
  const [mode, setMode] = useState<StudioMode>("swap");
  const [spaceToToken, setSpaceToToken] = useState<boolean>(true);
  const [slippageBps, setSlippageBps] = useState<number>(50);
  const [swapInput, setSwapInput] = useState<string>("0.00002");
  const [addSpaceInput, setAddSpaceInput] = useState<string>("0.0001");
  const [removePct, setRemovePct] = useState<number>(50);

  // Live Quote State
  const [quote, setQuote] = useState<SwapQuoteData | null>(null);
  const [quoteLoading, setQuoteLoading] = useState<boolean>(false);
  const [quoteError, setQuoteError] = useState<string>("");

  // Non-Custodial Signing Modal State
  const [signModal, setSignModal] = useState<SignModalState>({
    open: false,
    stage: "idle",
    signatureCount: 0,
    summary: "",
  });
  const activeSessionIdRef = useRef<string | undefined>(undefined);

  const activePool = useMemo(() => {
    if (pools.length === 0) return undefined;
    return pools.find((p) => p.poolId === selectedPoolId) || pools[0];
  }, [pools, selectedPoolId]);

  const isTokenTokenPool = activePool?.poolType === "token-token";
  const token1Decimals = activePool?.token1.decimals ?? 8;
  const token1Symbol = activePool?.token1.symbol || "SPACE";
  const tokenDecimals = activePool?.token2.decimals ?? 8;
  const tokenSymbol = activePool?.token2.symbol || "TOKEN";

  const activePosition = useMemo(() => {
    if (!positionsData || !activePool) return undefined;
    return positionsData.positions.find((p) => p.poolId === activePool.poolId);
  }, [positionsData, activePool]);

  const userSpaceRaw = useMemo(
    () => BigInt(positionsData?.spaceBalance || "0"),
    [positionsData]
  );

  const userToken1Raw = useMemo(() => {
    if (!isTokenTokenPool) return userSpaceRaw;
    if (!positionsData || !activePool?.token1.tokenID) return BigInt(0);
    return BigInt(
      positionsData.tokenBalances[activePool.token1.tokenID]?.balance || "0"
    );
  }, [isTokenTokenPool, userSpaceRaw, positionsData, activePool]);

  const userTokenRaw = useMemo(() => {
    if (!positionsData || !activePool?.token2.tokenID) return BigInt(0);
    return BigInt(
      positionsData.tokenBalances[activePool.token2.tokenID]?.balance || "0"
    );
  }, [positionsData, activePool]);

  const userLpRaw = useMemo(
    () => BigInt(activePosition?.lpBalance || "0"),
    [activePosition]
  );

  // Load Pools
  const loadPools = useCallback(
    async (refresh = false) => {
      setLoadingPools(true);
      setPoolsError("");
      try {
        const list = await fetchSwapPools(network, refresh);
        setPools(list);
        if (list.length > 0) {
          setSelectedPoolId((prev) =>
            prev && list.some((p) => p.poolId === prev)
              ? prev
              : routePoolId && list.some((p) => p.poolId === routePoolId)
              ? routePoolId
              : list[0].poolId
          );
        }
      } catch (err: any) {
        setPoolsError(err?.message || "Failed to load Swap pools");
      } finally {
        setLoadingPools(false);
      }
    },
    [network, routePoolId]
  );

  // Load Positions for MVC address
  const loadPositions = useCallback(
    async (addr: string) => {
      if (!addr) {
        setPositionsData(null);
        return;
      }
      try {
        const data = await fetchSwapPositions(network, addr);
        setPositionsData(data);
      } catch (err) {
        console.warn("[swap] failed to load positions:", err);
      }
    },
    [network]
  );

  // Load History for active pool
  const loadHistory = useCallback(
    async (poolId?: string) => {
      try {
        const list = await fetchSwapHistory(network, { poolId, limit: 6 });
        setHistoryList(list);
      } catch (err) {
        console.warn("[swap] failed to load history:", err);
      }
    },
    [network]
  );

  const prevWalletConnectedRef = useRef<boolean>(connected);

  // Auto-detect already-connected Metalet MVC address only when the app wallet is connected.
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
        if (addr && addr.startsWith("1")) {
          setMvcAddress(addr);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [connected]);

  useEffect(() => {
    void loadPools(false);
  }, [loadPools]);

  useEffect(() => {
    if (mvcAddress) {
      void loadPositions(mvcAddress);
    }
  }, [mvcAddress, loadPositions]);

  useEffect(() => {
    if (activePool?.poolId) {
      void loadHistory(activePool.poolId);
    }
  }, [activePool?.poolId, loadHistory]);

  // Connect Metalet MVC Wallet
  const connectMvcWallet = useCallback(async () => {
    const wallet = (window as any).metaidwallet;
    if (!wallet) {
      message.warning("Please install Metalet wallet extension.");
      window.open(
        "https://chromewebstore.google.com/detail/metalet/lbjapbcmmceacocpimbpbidpgmlmoaao",
        "_blank"
      );
      return;
    }
    setConnectingMvc(true);
    try {
      if (typeof wallet.connect === "function") {
        const connRes = await wallet.connect();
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
      message.success(`Connected MVC address ${shortHash(addr, 6, 5)}`);
    } catch (err: any) {
      message.error(err?.message || "Failed to connect Metalet MVC wallet");
    } finally {
      setConnectingMvc(false);
    }
  }, []);

  // Debounced Server Quote Request
  useEffect(() => {
    if (!activePool) {
      setQuote(null);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setQuoteError("");

      try {
        if (mode === "swap") {
          const rawIn = parseAmountToRaw(
            swapInput,
            spaceToToken ? token1Decimals : tokenDecimals
          );
          if (rawIn <= BigInt(0)) {
            setQuote(null);
            return;
          }
          setQuoteLoading(true);
          const swapOp: SwapOperation = isTokenTokenPool
            ? spaceToToken
              ? "swapToken1ToToken2"
              : "swapToken2ToToken1"
            : spaceToToken
            ? "swapMvcToToken"
            : "swapTokenToMvc";
          const q = await fetchSwapQuote(network, {
            poolId: activePool.poolId,
            operation: swapOp,
            amountIn: rawIn.toString(),
            slippageBps,
          });
          if (!cancelled) setQuote(q);
        } else if (mode === "add") {
          const amt1Raw = parseAmountToRaw(addSpaceInput, token1Decimals);
          if (amt1Raw <= BigInt(0)) {
            setQuote(null);
            return;
          }
          setQuoteLoading(true);
          const q = await fetchSwapQuote(network, {
            poolId: activePool.poolId,
            operation: "addLiquidity",
            mvcAddAmount: amt1Raw.toString(),
            token1AddAmount: amt1Raw.toString(),
          });
          if (!cancelled) setQuote(q);
        } else if (mode === "remove") {
          const burnLp = (userLpRaw * BigInt(removePct)) / BigInt(100);
          if (burnLp <= BigInt(0)) {
            setQuote(null);
            return;
          }
          setQuoteLoading(true);
          const q = await fetchSwapQuote(network, {
            poolId: activePool.poolId,
            operation: "removeLiquidity",
            lpBurnAmount: burnLp.toString(),
          });
          if (!cancelled) setQuote(q);
        }
      } catch (err: any) {
        if (!cancelled) {
          setQuote(null);
          setQuoteError(err?.message || "Unable to calculate quote");
        }
      } finally {
        if (!cancelled) setQuoteLoading(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    activePool,
    isTokenTokenPool,
    mode,
    spaceToToken,
    swapInput,
    addSpaceInput,
    removePct,
    slippageBps,
    token1Decimals,
    tokenDecimals,
    userLpRaw,
    network,
  ]);

  // Execute Non-Custodial Interactive Session
  const executeSession = useCallback(
    async (
      operation: SwapOperation,
      summary: string,
      payload: {
        amountIn?: string;
        slippageBps?: number;
        minAmountOut?: string;
        mvcAddAmount?: string;
        tokenAddAmount?: string;
        token1AddAmount?: string;
        token2AddAmount?: string;
        lpBurnAmount?: string;
      }
    ) => {
      if (!activePool) return;
      if (!mvcAddress) {
        await connectMvcWallet();
        return;
      }

      activeSessionIdRef.current = undefined;
      setSignModal({
        open: true,
        stage: "locking",
        signatureCount: 0,
        summary,
      });

      let currentSessionId: string | undefined;
      try {
        let step = await startSwapSession(network, {
          poolId: activePool.poolId,
          operation,
          userAddress: mvcAddress,
          broadcast: true,
          ...payload,
        });
        currentSessionId = step.sessionId;
        activeSessionIdRef.current = currentSessionId;

        let sigCount = 0;
        while (step.status === "awaiting_signature" && step.signRequest) {
          sigCount += 1;
          setSignModal((prev) => ({
            ...prev,
            stage: "signing",
            sessionId: currentSessionId,
            signatureCount: sigCount,
          }));

          const sig = await signWithMetaletMvc(step.signRequest);

          setSignModal((prev) => ({
            ...prev,
            stage: "broadcasting",
          }));

          step = await submitSwapSignature(network, currentSessionId, sig);
        }

        if (step.status === "completed" && step.result) {
          activeSessionIdRef.current = undefined;
          setSignModal((prev) => ({
            ...prev,
            stage: "done",
            execTxid: step.result?.execTxid,
          }));
          message.success("Transaction broadcasted to MVC Mainnet");
          // Refresh live pools, balances, and history
          void loadPools(true);
          void loadPositions(mvcAddress);
          void loadHistory(activePool.poolId);
        } else {
          throw new Error(step.error || `Session ended with status: ${step.status}`);
        }
      } catch (err: any) {
        if (currentSessionId) {
          void cancelSwapSession(network, currentSessionId);
          activeSessionIdRef.current = undefined;
        }
        setSignModal((prev) => ({
          ...prev,
          stage: "error",
          error: err?.message || "Transaction failed or cancelled",
        }));
      }
    },
    [activePool, mvcAddress, connectMvcWallet, network, loadPools, loadPositions, loadHistory]
  );

  const handleCancelSignModal = useCallback(() => {
    const sid = activeSessionIdRef.current;
    if (sid) {
      void cancelSwapSession(network, sid);
      activeSessionIdRef.current = undefined;
    }
    setSignModal((prev) => ({ ...prev, open: false }));
  }, [network]);

  // Action Handlers
  const handleSwapSubmit = () => {
    if (!activePool || !quote?.amountOut) return;
    const rawIn = parseAmountToRaw(
      swapInput,
      spaceToToken ? token1Decimals : tokenDecimals
    );
    const paySym = spaceToToken ? token1Symbol : tokenSymbol;
    const recvSym = spaceToToken ? tokenSymbol : token1Symbol;
    const outDisp = formatRawAmount(
      quote.amountOut,
      spaceToToken ? tokenDecimals : token1Decimals
    );
    const swapOp: SwapOperation = isTokenTokenPool
      ? spaceToToken
        ? "swapToken1ToToken2"
        : "swapToken2ToToken1"
      : spaceToToken
      ? "swapMvcToToken"
      : "swapTokenToMvc";
    void executeSession(
      swapOp,
      `Swap ${swapInput} ${paySym} → ${outDisp} ${recvSym} (Max Slippage ${(
        slippageBps / 100
      ).toFixed(1)}%)`,
      {
        amountIn: rawIn.toString(),
        slippageBps,
        minAmountOut: quote.minAmountOut,
      }
    );
  };

  const handleAddLiquiditySubmit = () => {
    if (!activePool || !quote?.tokenAddAmount) return;
    const amt1Raw = parseAmountToRaw(addSpaceInput, token1Decimals);
    const tokDisp = formatRawAmount(quote.tokenAddAmount, tokenDecimals);
    void executeSession(
      "addLiquidity",
      `Deposit ${addSpaceInput} ${token1Symbol} + ${tokDisp} ${tokenSymbol} → +${formatRawInteger(
        quote.lpMinted
      )} LP`,
      {
        mvcAddAmount: amt1Raw.toString(),
        tokenAddAmount: quote.tokenAddAmount,
        token1AddAmount: amt1Raw.toString(),
        token2AddAmount: quote.tokenAddAmount,
      }
    );
  };

  const handleRemoveLiquiditySubmit = () => {
    if (!activePool || !quote?.lpBurnAmount) return;
    const t1Disp = formatRawAmount(quote.mvcOut, token1Decimals);
    const tkDisp = formatRawAmount(quote.tokenOut, tokenDecimals);
    void executeSession(
      "removeLiquidity",
      `Burn ${formatRawInteger(quote.lpBurnAmount)} LP → ${t1Disp} ${token1Symbol} + ${tkDisp} ${tokenSymbol}`,
      {
        lpBurnAmount: quote.lpBurnAmount,
      }
    );
  };

  const handleFillMaxPay = () => {
    if (!activePool) return;
    if (spaceToToken) {
      if (isTokenTokenPool) {
        setSwapInput(
          formatRawAmount(userToken1Raw, token1Decimals, 8).replace(/,/g, "")
        );
      } else {
        // Keep 25,000 sats gas buffer for MVC covenant tx fees
        const spendable =
          userSpaceRaw > BigInt(25000)
            ? userSpaceRaw - BigInt(25000)
            : BigInt(0);
        setSwapInput(formatRawAmount(spendable, 8, 8).replace(/,/g, ""));
      }
    } else {
      setSwapInput(
        formatRawAmount(userTokenRaw, tokenDecimals, 8).replace(/,/g, "")
      );
    }
  };

  const paySymbol = spaceToToken ? token1Symbol : tokenSymbol;
  const recvSymbol = spaceToToken ? tokenSymbol : token1Symbol;
  const payIsSpace = !isTokenTokenPool && spaceToToken;
  const recvIsSpace = !isTokenTokenPool && !spaceToToken;
  const payDecimals = spaceToToken ? token1Decimals : tokenDecimals;
  const recvDecimals = spaceToToken ? tokenDecimals : token1Decimals;
  const payBalFormatted = spaceToToken
    ? formatRawAmount(userToken1Raw, token1Decimals, 6)
    : formatRawAmount(userTokenRaw, tokenDecimals, 6);
  const recvBalFormatted = spaceToToken
    ? formatRawAmount(userTokenRaw, tokenDecimals, 6)
    : formatRawAmount(userToken1Raw, token1Decimals, 6);

  const payRawBig = parseAmountToRaw(swapInput, payDecimals);
  const insufficientSwapBal =
    Boolean(mvcAddress) &&
    payRawBig > (spaceToToken ? userToken1Raw : userTokenRaw);

  const addToken1RawBig = parseAmountToRaw(addSpaceInput, token1Decimals);
  const addToken2RawBig = quote?.tokenAddAmount
    ? BigInt(quote.tokenAddAmount)
    : BigInt(0);
  const insufficientAddToken1 =
    Boolean(mvcAddress) && addToken1RawBig > userToken1Raw;
  const insufficientAddToken2 =
    Boolean(mvcAddress) &&
    addToken2RawBig > BigInt(0) &&
    addToken2RawBig > userTokenRaw;

  const impactBps = quote?.priceImpactBps ?? 0;
  const impactClass =
    impactBps > 500 ? "danger" : impactBps > 200 ? "warn" : "lime";

  const renderTokenBadge = (sym: string, isSpace: boolean) => (
    <div className="tkBadge">
      {isSpace ? (
        <img className="tkIco" src={mvcIcon} alt="SPACE" />
      ) : (
        <span className="tkIco" style={{ background: getTokenAccentColor(sym) }}>
          {sym.slice(0, 2).toUpperCase()}
        </span>
      )}
      <span>{sym}</span>
    </div>
  );

  return (
    <div className="swapPage">
      <div className="container">
        {/* Compact Top Utility Bar */}
        <div className="masthead">
          <div className="mastBadge">
            <span className="liveDot" />
            <span>
              MVC {network === "testnet" ? "Testnet" : "Mainnet"} · 0.25% AMM ·{" "}
              <Trans>Zero Key Custody</Trans>
            </span>
          </div>
          <div className="mastRight">
            <button
              type="button"
              className="mvcWalletBtn"
              onClick={() => void connectMvcWallet()}
              disabled={connectingMvc}
            >
              <span className="liveDot" />
              {mvcAddress ? (
                <>
                  <span className="bal">
                    {formatRawAmount(userSpaceRaw, 8, 4)} SPACE
                  </span>
                  <span>{shortHash(mvcAddress, 6, 4)}</span>
                </>
              ) : (
                <span>
                  {connectingMvc ? (
                    <Trans>Connecting…</Trans>
                  ) : (
                    <Trans>Connect Metalet (MVC)</Trans>
                  )}
                </span>
              )}
            </button>
            <button
              type="button"
              className="refreshBtn"
              title="Refresh Pool Reserves"
              onClick={() => {
                void loadPools(true);
                if (mvcAddress) void loadPositions(mvcAddress);
                if (activePool?.poolId) void loadHistory(activePool.poolId);
              }}
            >
              <ReloadOutlined spin={loadingPools} />
            </button>
          </div>
        </div>

        {/* Horizontal Pool Switcher Strip */}
        {loadingPools && pools.length === 0 ? (
          <div className="bcard" style={{ textAlign: "center", padding: 48 }}>
            <Spin />
            <div style={{ marginTop: 12, color: "var(--text-2)" }}>
              <Trans>Loading live MVC Swap pools…</Trans>
            </div>
          </div>
        ) : poolsError && pools.length === 0 ? (
          <div className="bcard" style={{ textAlign: "center", padding: 36 }}>
            <div style={{ color: "#ff8080", marginBottom: 12 }}>{poolsError}</div>
            <button
              type="button"
              className="ghostBtn"
              onClick={() => void loadPools(true)}
            >
              <Trans>Retry</Trans>
            </button>
          </div>
        ) : (
          <>
            <section className="poolStrip">
              {pools.map((p) => {
                const isActive = activePool?.poolId === p.poolId;
                const isTT = p.poolType === "token-token";
                const sym1 = p.token1.symbol;
                const sym2 = p.token2.symbol;
                const dec1 = p.token1.decimals ?? 8;
                const dec2 = p.token2.decimals ?? 8;
                const spot = formatSpotPrice(p.r1, p.r2, dec2, dec1);
                const tvlBase = formatRawAmount(BigInt(p.r1) * BigInt(2), dec1, 4);
                return (
                  <div
                    key={p.poolId}
                    className={`poolTile ${isActive ? "active" : ""}`}
                    onClick={() => {
                      setSelectedPoolId(p.poolId);
                      setQuote(null);
                      if (isTT) {
                        setSwapInput("0.01");
                        setAddSpaceInput("0.05");
                      } else {
                        setSwapInput("0.00002");
                        setAddSpaceInput("0.0001");
                      }
                    }}
                  >
                    <div className="ptTop">
                      <div className="ptPair">
                        <div className="ptIcons">
                          {isTT ? (
                            <span
                              className="tkIco"
                              style={{ background: getTokenAccentColor(sym1) }}
                            >
                              {sym1.slice(0, 2).toUpperCase()}
                            </span>
                          ) : (
                            <img className="tkIco" src={mvcIcon} alt="SPACE" />
                          )}
                          <span
                            className="tkIco"
                            style={{ background: getTokenAccentColor(sym2) }}
                          >
                            {sym2.slice(0, 2).toUpperCase()}
                          </span>
                        </div>
                        <span>{p.pairName}</span>
                      </div>
                      <span className="ptTag">
                        {isTT ? "FT/FT · " : ""}
                        {p.verified ? "Verified" : "Pool"} ·{" "}
                        {(p.feeRateBps / 100).toFixed(2)}%
                      </span>
                    </div>
                    <div className="ptBottom">
                      <span className="ptPrice">
                        1 {isTT ? sym1 : "SP"} = {spot} {sym2}
                      </span>
                      <span className="ptTvl">
                        TVL {tvlBase} {isTT ? sym1 : "SP"}
                      </span>
                    </div>
                  </div>
                );
              })}
            </section>

            {/* 12-Col Tactile Bento Grid */}
            {activePool && (
              <section className="bentoGrid">
                {/* LEFT 7 COLS: Tactile Swap & Liquidity Studio */}
                <div className="bentoLeft bcard">
                  <div className="studioHead">
                    <div className="studioTabs">
                      <button
                        type="button"
                        className={`sTab ${mode === "swap" ? "active" : ""}`}
                        onClick={() => setMode("swap")}
                      >
                        <Trans>Swap</Trans>
                      </button>
                      <button
                        type="button"
                        className={`sTab ${mode === "add" ? "active" : ""}`}
                        onClick={() => setMode("add")}
                      >
                        <Trans>Add Liquidity</Trans>
                      </button>
                      <button
                        type="button"
                        className={`sTab ${mode === "remove" ? "active" : ""}`}
                        onClick={() => setMode("remove")}
                      >
                        <Trans>Remove Liquidity</Trans>
                      </button>
                    </div>

                    {mode === "swap" && (
                      <div className="slipGroup">
                        <span>
                          <Trans>Slippage</Trans>
                        </span>
                        {SLIPPAGE_PRESETS.map((preset) => (
                          <button
                            key={preset.bps}
                            type="button"
                            className={`slipPill ${
                              slippageBps === preset.bps ? "active" : ""
                            }`}
                            onClick={() => setSlippageBps(preset.bps)}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* SWAP MODE */}
                  {mode === "swap" && (
                    <div>
                      <div className="tWell">
                        <div className="twTop">
                          <span>
                            <Trans>You Pay</Trans>
                          </span>
                          <span className="twBal">
                            <Trans>Balance</Trans>: {payBalFormatted}
                            {mvcAddress && (
                              <button
                                type="button"
                                className="twQuick"
                                onClick={handleFillMaxPay}
                              >
                                MAX
                              </button>
                            )}
                          </span>
                        </div>
                        <div className="twMain">
                          <input
                            className="bigInput"
                            type="text"
                            inputMode="decimal"
                            value={swapInput}
                            onChange={(e) => setSwapInput(e.target.value)}
                            placeholder="0.00"
                          />
                          {renderTokenBadge(paySymbol, payIsSpace)}
                        </div>
                        <div className="twFoot">
                          <span>
                            {formatRawInteger(payRawBig)}{" "}
                            {payIsSpace ? "sats" : "raw"}
                          </span>
                          <span>
                            <Trans>Pool Reserve</Trans>:{" "}
                            {spaceToToken
                              ? `${formatRawAmount(
                                  activePool.r1,
                                  token1Decimals,
                                  isTokenTokenPool ? 4 : 8
                                )} ${token1Symbol}`
                              : `${formatRawAmount(
                                  activePool.r2,
                                  tokenDecimals,
                                  4
                                )} ${tokenSymbol}`}
                          </span>
                        </div>
                      </div>

                      <div className="leverRow">
                        <button
                          type="button"
                          className="leverBtn"
                          title="Switch Swap Direction"
                          onClick={() => {
                            setSpaceToToken((prev) => !prev);
                            setQuote(null);
                          }}
                        >
                          <SwapOutlined rotate={90} />
                        </button>
                      </div>

                      <div className="tWell">
                        <div className="twTop">
                          <span>
                            <Trans>You Receive (Estimated)</Trans>
                          </span>
                          <span className="twBal">
                            <Trans>Balance</Trans>: {recvBalFormatted}
                          </span>
                        </div>
                        <div className="twMain">
                          <div className="bigOut">
                            {quoteLoading
                              ? "…"
                              : quote?.amountOut
                              ? formatRawAmount(
                                  quote.amountOut,
                                  recvDecimals,
                                  8
                                )
                              : "0.0000"}
                          </div>
                          {renderTokenBadge(recvSymbol, recvIsSpace)}
                        </div>
                        <div className="twFoot">
                          <span>
                            {formatRawInteger(quote?.amountOut || "0")}{" "}
                            {recvIsSpace ? "sats" : "raw"}
                          </span>
                          <span>
                            <Trans>Pool Reserve</Trans>:{" "}
                            {spaceToToken
                              ? `${formatRawAmount(
                                  activePool.r2,
                                  tokenDecimals,
                                  4
                                )} ${tokenSymbol}`
                              : `${formatRawAmount(
                                  activePool.r1,
                                  token1Decimals,
                                  isTokenTokenPool ? 4 : 8
                                )} ${token1Symbol}`}
                          </span>
                        </div>
                      </div>

                      <div className="metricStrip">
                        <div className="mCell">
                          <div className="mK">
                            <Trans>Spot Rate</Trans>
                          </div>
                          <div className="mV">
                            {formatSpotPrice(
                              activePool.r1,
                              activePool.r2,
                              tokenDecimals,
                              token1Decimals
                            )}{" "}
                            {tokenSymbol}
                          </div>
                        </div>
                        <div className="mCell">
                          <div className="mK">
                            <Trans>Price Impact</Trans>
                          </div>
                          <div className={`mV ${impactClass}`}>
                            {formatBpsPercent(impactBps)}
                          </div>
                        </div>
                        <div className="mCell">
                          <div className="mK">
                            <Trans>Min Received</Trans>
                          </div>
                          <div className="mV">
                            {quote?.minAmountOut
                              ? `${formatRawAmount(
                                  quote.minAmountOut,
                                  recvDecimals,
                                  6
                                )} ${recvSymbol}`
                              : "—"}
                          </div>
                        </div>
                        <div className="mCell">
                          <div className="mK">
                            <Trans>Total Fee</Trans>
                          </div>
                          <div className="mV">
                            {(activePool.feeRateBps / 100).toFixed(2)}%
                          </div>
                        </div>
                      </div>

                      {quoteError && (
                        <div className="quoteError">{quoteError}</div>
                      )}

                      <button
                        type="button"
                        className="ctaPrimary"
                        disabled={
                          Boolean(mvcAddress) &&
                          (quoteLoading ||
                            !quote?.amountOut ||
                            Boolean(quoteError) ||
                            insufficientSwapBal)
                        }
                        onClick={
                          mvcAddress
                            ? handleSwapSubmit
                            : () => void connectMvcWallet()
                        }
                      >
                        {!mvcAddress ? (
                          <Trans>Connect Metalet (MVC) to Swap</Trans>
                        ) : insufficientSwapBal ? (
                          `Insufficient ${paySymbol} Balance`
                        ) : quoteLoading ? (
                          <Trans>Fetching Quote…</Trans>
                        ) : (
                          `Swap ${swapInput || "0"} ${paySymbol} → ${recvSymbol}`
                        )}
                      </button>
                    </div>
                  )}

                  {/* ADD LIQUIDITY MODE */}
                  {mode === "add" && (
                    <div>
                      <div className="tWell" style={{ marginBottom: 12 }}>
                        <div className="twTop">
                          <span>
                            <Trans>Deposit</Trans> {token1Symbol} (
                            <Trans>50% Value</Trans>)
                          </span>
                          <span className="twBal">
                            <Trans>Balance</Trans>:{" "}
                            {formatRawAmount(userToken1Raw, token1Decimals, 6)}
                          </span>
                        </div>
                        <div className="twMain">
                          <input
                            className="bigInput"
                            type="text"
                            inputMode="decimal"
                            value={addSpaceInput}
                            onChange={(e) => setAddSpaceInput(e.target.value)}
                            placeholder="0.00"
                          />
                          {renderTokenBadge(token1Symbol, !isTokenTokenPool)}
                        </div>
                        <div className="twFoot">
                          <span>
                            {formatRawInteger(addToken1RawBig)}{" "}
                            {isTokenTokenPool ? "raw" : "sats"}
                          </span>
                          <span>
                            <Trans>Matched proportionally</Trans>
                          </span>
                        </div>
                      </div>

                      <div className="tWell">
                        <div className="twTop">
                          <span>
                            <Trans>Auto-Matched Token</Trans> ({tokenSymbol})
                          </span>
                          <span className="twBal">
                            <Trans>Balance</Trans>:{" "}
                            {formatRawAmount(userTokenRaw, tokenDecimals, 6)}
                          </span>
                        </div>
                        <div className="twMain">
                          <div className="bigOut">
                            {quoteLoading
                              ? "…"
                              : quote?.tokenAddAmount
                              ? formatRawAmount(
                                  quote.tokenAddAmount,
                                  tokenDecimals,
                                  6
                                )
                              : "0.0000"}
                          </div>
                          {renderTokenBadge(tokenSymbol, false)}
                        </div>
                        <div className="twFoot">
                          <span>
                            {formatRawInteger(quote?.tokenAddAmount || "0")} raw
                          </span>
                          <span>
                            <Trans>Covenant Range 100%–105%</Trans>
                          </span>
                        </div>
                      </div>

                      <div className="metricStrip cols3">
                        <div className="mCell">
                          <div className="mK">
                            <Trans>LP Minted</Trans>
                          </div>
                          <div className="mV lime">
                            {quote?.lpMinted
                              ? `${formatRawInteger(quote.lpMinted)} LP`
                              : "—"}
                          </div>
                        </div>
                        <div className="mCell">
                          <div className="mK">
                            <Trans>New Pool Share</Trans>
                          </div>
                          <div className="mV">
                            {formatBpsPercent(quote?.shareOfPoolBps)}
                          </div>
                        </div>
                        <div className="mCell">
                          <div className="mK">
                            <Trans>LP Fee Earned</Trans>
                          </div>
                          <div className="mV">0.20%</div>
                        </div>
                      </div>

                      {quoteError && (
                        <div className="quoteError">{quoteError}</div>
                      )}

                      <button
                        type="button"
                        className="ctaPrimary"
                        disabled={
                          Boolean(mvcAddress) &&
                          (quoteLoading ||
                            !quote?.lpMinted ||
                            Boolean(quoteError) ||
                            insufficientAddToken1 ||
                            insufficientAddToken2)
                        }
                        onClick={
                          mvcAddress
                            ? handleAddLiquiditySubmit
                            : () => void connectMvcWallet()
                        }
                      >
                        {!mvcAddress ? (
                          <Trans>Connect Metalet (MVC) to Add Liquidity</Trans>
                        ) : insufficientAddToken1 ? (
                          `Insufficient ${token1Symbol} Balance`
                        ) : insufficientAddToken2 ? (
                          `Insufficient ${tokenSymbol} Balance`
                        ) : (
                          <Trans>Deposit &amp; Mint LP Tokens</Trans>
                        )}
                      </button>
                    </div>
                  )}

                  {/* REMOVE LIQUIDITY MODE */}
                  {mode === "remove" && (
                    <div>
                      <div className="remRangeCard">
                        <div className="twTop">
                          <span>
                            <Trans>Select LP Share to Burn</Trans>
                          </span>
                          <span className="twBal">
                            <Trans>Available</Trans>: {formatRawInteger(userLpRaw)}{" "}
                            LP
                          </span>
                        </div>
                        <div className="remPctVal">{removePct}%</div>
                        <input
                          type="range"
                          className="remSlider"
                          min={1}
                          max={100}
                          value={removePct}
                          onChange={(e) => setRemovePct(Number(e.target.value))}
                        />
                        <div className="pctPills">
                          {[25, 50, 75, 100].map((pct) => (
                            <button
                              key={pct}
                              type="button"
                              className={`pctPill ${
                                removePct === pct ? "active" : ""
                              }`}
                              onClick={() => setRemovePct(pct)}
                            >
                              {pct === 100 ? "MAX" : `${pct}%`}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="metricStrip cols3">
                        <div className="mCell">
                          <div className="mK">
                            <Trans>Burn LP</Trans>
                          </div>
                          <div className="mV">
                            {formatRawInteger(
                              (userLpRaw * BigInt(removePct)) / BigInt(100)
                            )}{" "}
                            LP
                          </div>
                        </div>
                        <div className="mCell">
                          <div className="mK">
                            <Trans>Claim</Trans> {token1Symbol}
                          </div>
                          <div className="mV lime">
                            {quote?.mvcOut
                              ? `${formatRawAmount(
                                  quote.mvcOut,
                                  token1Decimals,
                                  isTokenTokenPool ? 6 : 8
                                )}`
                              : "0"}
                          </div>
                        </div>
                        <div className="mCell">
                          <div className="mK">
                            <Trans>Claim</Trans> {tokenSymbol}
                          </div>
                          <div className="mV lime">
                            {quote?.tokenOut
                              ? `${formatRawAmount(
                                  quote.tokenOut,
                                  tokenDecimals,
                                  6
                                )}`
                              : "0"}
                          </div>
                        </div>
                      </div>

                      {quoteError && (
                        <div className="quoteError">{quoteError}</div>
                      )}

                      <button
                        type="button"
                        className="ctaPrimary"
                        disabled={
                          Boolean(mvcAddress) &&
                          (userLpRaw <= BigInt(0) ||
                            quoteLoading ||
                            !quote?.lpBurnAmount)
                        }
                        onClick={
                          mvcAddress
                            ? handleRemoveLiquiditySubmit
                            : () => void connectMvcWallet()
                        }
                      >
                        {!mvcAddress ? (
                          <Trans>Connect Metalet (MVC) to Remove LP</Trans>
                        ) : userLpRaw <= BigInt(0) ? (
                          <Trans>No LP Position in This Pool</Trans>
                        ) : (
                          <Trans>Burn LP &amp; Withdraw Assets</Trans>
                        )}
                      </button>
                    </div>
                  )}
                </div>

                {/* RIGHT 5 COLS: Stacked Insight Modules */}
                <div className="bentoRight">
                  {/* Module 1: Your LP Position */}
                  <div className="bcard limeCard">
                    <div className="cardEyebrow">
                      <span>
                        <Trans>Your LP Position</Trans>
                      </span>
                      <span
                        style={{
                          color: "var(--lime)",
                          fontFamily: "var(--mono)",
                        }}
                      >
                        {formatBpsPercent(activePosition?.shareBps ?? 0)} Share
                      </span>
                    </div>
                    <div className="lpBig">
                      {formatRawInteger(userLpRaw)} LP
                    </div>
                    <div className="lpSplit">
                      <div className="lpBox">
                        <div className="lpBoxL">
                          <Trans>Redeemable</Trans> {token1Symbol}
                        </div>
                        <div className="lpBoxV">
                          {formatRawAmount(
                            activePosition?.underlyingMvc || "0",
                            token1Decimals,
                            isTokenTokenPool ? 6 : 8
                          )}{" "}
                          {token1Symbol}
                        </div>
                      </div>
                      <div className="lpBox">
                        <div className="lpBoxL">
                          <Trans>Redeemable</Trans> {tokenSymbol}
                        </div>
                        <div className="lpBoxV">
                          {formatRawAmount(
                            activePosition?.underlyingToken || "0",
                            tokenDecimals,
                            6
                          )}{" "}
                          {tokenSymbol}
                        </div>
                      </div>
                    </div>
                    <div className="lpActions">
                      <button
                        type="button"
                        className="ghostBtn"
                        onClick={() => setMode("add")}
                      >
                        + <Trans>Add Liquidity</Trans>
                      </button>
                      <button
                        type="button"
                        className="ghostBtn sec"
                        onClick={() => setMode("remove")}
                      >
                        - <Trans>Remove LP</Trans>
                      </button>
                    </div>
                  </div>

                  {/* Module 2: Pool Reserve Health */}
                  <div className="bcard">
                    <div className="cardEyebrow">
                      <span>
                        {activePool.pairName} <Trans>Reserve Health</Trans>
                      </span>
                      <span
                        style={{
                          color: "var(--lime)",
                          fontFamily: "var(--mono)",
                        }}
                      >
                        LP {formatRawInteger(activePool.lp)}
                      </span>
                    </div>
                    <div className="ratioBar">
                      <div className="ratioSeg1" />
                      <div className="ratioSeg2" />
                    </div>
                    <div className="kvList">
                      <div className="kvRow">
                        <span>{token1Symbol} Reserve (R1)</span>
                        <strong>
                          {formatRawAmount(
                            activePool.r1,
                            token1Decimals,
                            isTokenTokenPool ? 4 : 8
                          )}{" "}
                          {token1Symbol}
                        </strong>
                      </div>
                      <div className="kvRow">
                        <span>{tokenSymbol} Reserve (R2)</span>
                        <strong>
                          {formatRawAmount(activePool.r2, tokenDecimals, 4)}{" "}
                          {tokenSymbol}
                        </strong>
                      </div>
                      <div className="kvRow">
                        <span>
                          <Trans>Fee Distribution</Trans>
                        </span>
                        <strong>0.20% LP · 0.05% Protocol</strong>
                      </div>
                      <div className="kvRow">
                        <span>
                          <Trans>Total LP Supply</Trans>
                        </span>
                        <strong>{formatRawInteger(activePool.lp)} LP</strong>
                      </div>
                    </div>
                  </div>

                  {/* Module 3: On-Chain Proof & Activity */}
                  <div className="bcard">
                    <div className="cardEyebrow">
                      <span>
                        <Trans>On-Chain Proof &amp; Activity</Trans>
                      </span>
                      <span
                        style={{
                          color: "var(--lime)",
                          fontFamily: "var(--mono)",
                        }}
                      >
                        ● Verified
                      </span>
                    </div>
                    <div className="proofPill">
                      <div className="proofShield">
                        <SafetyCertificateOutlined style={{ fontSize: 16 }} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            color: "var(--text-1)",
                            fontWeight: 700,
                            marginBottom: 2,
                          }}
                        >
                          {isTokenTokenPool
                            ? "TokenSwap Direct Pool · Metalet Local Sign"
                            : "SwapMain Whitelist · Metalet Local Sign"}
                        </div>
                        <div
                          style={{
                            fontFamily: "var(--mono)",
                            fontSize: 11,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          Head:{" "}
                          <a
                            href={getMvcExplorerTxUrl(
                              activePool.poolTxid,
                              network
                            )}
                            target="_blank"
                            rel="noreferrer"
                            style={{ color: "var(--lime)" }}
                          >
                            {shortHash(activePool.poolTxid, 8, 6)}
                          </a>{" "}
                          · Code {shortHash(activePool.swapCodeHash, 8, 4)}
                        </div>
                      </div>
                    </div>

                    {historyList.length === 0 ? (
                      <div className="emptyHint">
                        <Trans>
                          No recent swaps recorded in this session yet.
                        </Trans>
                      </div>
                    ) : (
                      <div className="actList">
                        {historyList.slice(0, 4).map((item) => (
                          <a
                            key={item.txid}
                            className="actRow"
                            href={getMvcExplorerTxUrl(item.txid, network)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <span className="actTag">
                              {item.operation === "swapMvcToToken" ||
                              item.operation === "swapToken1ToToken2"
                                ? "SWAP 1→2"
                                : item.operation === "swapTokenToMvc" ||
                                  item.operation === "swapToken2ToToken1"
                                ? "SWAP 2→1"
                                : item.operation === "addLiquidity"
                                ? "ADD LP"
                                : "REMOVE LP"}
                            </span>
                            <span>{item.pairName}</span>
                            <span style={{ color: "var(--text-3)" }}>
                              {shortHash(item.txid, 8, 5)}
                            </span>
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            )}
          </>
        )}
      </div>

      {/* Non-Custodial Metalet Multi-Step Signing Modal */}
      <Modal
        open={signModal.open}
        onCancel={handleCancelSignModal}
        footer={null}
        centered
        width={460}
        wrapClassName="swapSignModal"
        title={
          <span className="signModalTitleWrap">
            <span className="signTitleBadge">
              <SafetyCertificateOutlined />
            </span>
            <span>
              <Trans>Confirm in Metalet Wallet</Trans>
            </span>
          </span>
        }
      >
        <div className="signModalBody">
          <div className="signSummaryCard">
            <div className="signSummaryLabel">
              <Trans>Order Summary</Trans>
            </div>
            <div className="signSummaryText">{signModal.summary}</div>
          </div>

          <div className="signStepsWrap">
            {(() => {
              const s1Active = signModal.stage === "locking";
              const s1Done =
                signModal.stage === "signing" ||
                signModal.stage === "broadcasting" ||
                signModal.stage === "done";
              const s2Active = signModal.stage === "signing";
              const s2Done =
                signModal.stage === "broadcasting" ||
                signModal.stage === "done";
              const s3Active = signModal.stage === "broadcasting";
              const s3Done = signModal.stage === "done";

              return (
                <>
                  <div
                    className={`stepRow ${
                      s1Active ? "active" : s1Done ? "done" : ""
                    }`}
                  >
                    <div
                      className={`stepNum ${
                        s1Done ? "done" : s1Active ? "active" : ""
                      }`}
                    >
                      {s1Done ? (
                        <CheckOutlined />
                      ) : s1Active ? (
                        <LoadingOutlined spin />
                      ) : (
                        "1"
                      )}
                    </div>
                    <div className="stepContent">
                      <div className="stepTitle">
                        <Trans>Lock Pool Head &amp; Build Transaction</Trans>
                      </div>
                      <div className="stepDesc">
                        <Trans>
                          Queued sequentially on pool UTXO to avoid conflicts
                        </Trans>
                      </div>
                    </div>
                  </div>

                  <div
                    className={`stepRow ${
                      s2Active ? "active" : s2Done ? "done" : ""
                    }`}
                  >
                    <div
                      className={`stepNum ${
                        s2Done ? "done" : s2Active ? "active" : ""
                      }`}
                    >
                      {s2Done ? (
                        <CheckOutlined />
                      ) : s2Active ? (
                        <LoadingOutlined spin />
                      ) : (
                        "2"
                      )}
                    </div>
                    <div className="stepContent">
                      <div className="stepTitle">
                        <Trans>Sign Locally in Metalet</Trans>
                        {signModal.signatureCount > 0 && (
                          <span className="stepSigTag">
                            #{signModal.signatureCount}
                          </span>
                        )}
                      </div>
                      <div className="stepDesc">
                        <Trans>
                          Non-custodial signing · Zero private key exposure
                        </Trans>
                      </div>
                    </div>
                  </div>

                  <div
                    className={`stepRow ${
                      s3Active ? "active" : s3Done ? "done" : ""
                    }`}
                  >
                    <div
                      className={`stepNum ${
                        s3Done ? "done" : s3Active ? "active" : ""
                      }`}
                    >
                      {s3Done ? (
                        <CheckOutlined />
                      ) : s3Active ? (
                        <LoadingOutlined spin />
                      ) : (
                        "3"
                      )}
                    </div>
                    <div className="stepContent">
                      <div className="stepTitle">
                        <Trans>Broadcast to MVC Mainnet</Trans>
                      </div>
                      <div className="stepDesc">
                        <Trans>
                          Instant 0-conf settlement and balance refresh
                        </Trans>
                      </div>
                    </div>
                  </div>
                </>
              );
            })()}
          </div>

          {signModal.stage === "done" && signModal.execTxid && (
            <div className="txConfirmBox">
              <div style={{ marginBottom: 4, fontWeight: 700 }}>
                <Trans>Confirmed on MVC Mainnet</Trans>
              </div>
              <a
                href={getMvcExplorerTxUrl(signModal.execTxid, network)}
                target="_blank"
                rel="noreferrer"
              >
                {signModal.execTxid}
              </a>
            </div>
          )}

          {signModal.stage === "error" && signModal.error && (
            <div className="signErrorBox">{signModal.error}</div>
          )}

          <button
            type="button"
            className={`signFooterBtn ${
              signModal.stage === "done" ? "primary" : "cancel"
            }`}
            onClick={handleCancelSignModal}
          >
            {signModal.stage === "done" ? (
              <Trans>Done</Trans>
            ) : signModal.stage === "error" ? (
              <Trans>Close</Trans>
            ) : (
              <Trans>Cancel Signing</Trans>
            )}
          </button>
        </div>
      </Modal>
    </div>
  );
}
