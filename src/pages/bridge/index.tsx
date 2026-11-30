import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useModel } from "umi";
import { Input, Modal, Spin, Tooltip, message } from "antd";
import {
  DownOutlined,
  HistoryOutlined,
  QuestionCircleOutlined,
  ReloadOutlined,
  SwapOutlined,
} from "@ant-design/icons";
import Decimal from "decimal.js";
import dayjs from "dayjs";
import btcIcon from "@/assets/btc.png";
import mvcIcon from "@/assets/mvc.png";
import {
  BridgeAssetItem,
  BridgeAssetsData,
  BridgeFeeQuoteData,
  BridgeMrc20BalItem,
  BridgeOrderStatusData,
  BridgeTxOrder,
  fetchBridgeAssets,
  fetchBridgeBtcRecommendedFees,
  fetchBridgeFeeQuote,
  fetchBridgeMrc20Balances,
  fetchBridgeOrderStatus,
  fetchBridgeTransactionsByAddress,
  normalizeBridgeAsset,
} from "@/services/bridgeApi";
import {
  SUPPORTED_BRIDGE_BTC_ADDRESS_TYPES,
  SupportBridgeBtcAddressType,
  amountRaw,
  calcBridgePreview,
  calculateQuantityLimitRange,
  computeScenarioFeeBreakdown,
  determineBtcAddressType,
  executeBridgeMint,
  executeBridgeRedeem,
  extractBridgeApiError,
  formatSatDecimal,
  formatSatsInt,
  getAssetMaxDecimals,
  getBridgeBtcBalanceSats,
  withTimeout,
} from "./bridgeLogic";
import "./index.less";

function shortAddr(addr?: string): string {
  if (!addr) return "";
  if (addr.length <= 14) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-5)}`;
}

function getExplorerTxUrl(chain: "BTC" | "MVC", txid: string, network: API.Network): string {
  if (chain === "BTC") {
    return network === "testnet"
      ? `https://mempool.space/testnet/tx/${txid}`
      : `https://mempool.space/tx/${txid}`;
  }
  return network === "testnet"
    ? `https://test.mvcscan.com/tx/${txid}`
    : `https://www.mvcscan.com/tx/${txid}`;
}

function classifyOrderStatus(status?: string): "done" | "pending" | "failed" {
  const s = String(status || "").toLowerCase();
  if (s === "success" || s === "completed" || s === "done" || s === "paid") return "done";
  if (s.includes("fail") || s.includes("cancel") || s.includes("block") || s.includes("reject")) {
    return "failed";
  }
  return "pending";
}

export default function BridgePage() {
  const { network, btcAddress, connected, connect } = useModel("wallet");

  // Direction: "mint" = BTC -> MVC, "redeem" = MVC -> BTC
  const [direction, setDirection] = useState<"mint" | "redeem">("mint");
  const [assetsInfo, setAssetsInfo] = useState<BridgeAssetsData | null>(null);
  const [assets, setAssets] = useState<BridgeAssetItem[]>([]);
  const [selectedAsset, setSelectedAsset] = useState<BridgeAssetItem | null>(null);
  const [loadingAssets, setLoadingAssets] = useState(true);
  const [bridgeOnline, setBridgeOnline] = useState(true);

  // Dual-chain wallet state
  const [mvcAddress, setMvcAddress] = useState<string>("");
  const [btcBalanceSats, setBtcBalanceSats] = useState<number>(0);
  const [spaceBalanceSats, setSpaceBalanceSats] = useState<number>(0);
  const [mvcFtBalances, setMvcFtBalances] = useState<Record<string, string>>({});
  const [mrc20Balances, setMrc20Balances] = useState<BridgeMrc20BalItem[]>([]);
  const [loadingBalances, setLoadingBalances] = useState(false);

  // Fee rates
  const [feeTiers, setFeeTiers] = useState<{ label: string; value: number }[]>([
    { label: "Slow", value: 2 },
    { label: "Avg", value: 4 },
    { label: "Fast", value: 8 },
  ]);
  const [feeTierLabel, setFeeTierLabel] = useState<string>("Avg");
  const [btcFeeRate, setBtcFeeRate] = useState<number>(4);
  const [customFeeModalOpen, setCustomFeeModalOpen] = useState(false);
  const [customFeeInput, setCustomFeeInput] = useState("4");

  // Quote & form
  const [feeQuote, setFeeQuote] = useState<BridgeFeeQuoteData | undefined>();
  const [amount, setAmount] = useState<string>("");
  const [assetModalOpen, setAssetModalOpen] = useState(false);
  const [assetSearch, setAssetSearch] = useState("");
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // History & live order tracking
  const [orders, setOrders] = useState<BridgeTxOrder[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [trackedOrderId, setTrackedOrderId] = useState<string>("");
  const [trackedStatus, setTrackedStatus] = useState<BridgeOrderStatusData | null>(null);

  // 1. Load bridge asset list & recommended BTC fee rates
  const loadBridgeAssets = useCallback(async () => {
    try {
      const res = await fetchBridgeAssets(network);
      if (res?.data) {
        const normalized = (res.data.assetList || [])
          .map(normalizeBridgeAsset)
          .sort((a, b) => {
            // Put BTC <-> MBTC first
            if (a.network === "BTC" && b.network !== "BTC") return -1;
            if (b.network === "BTC" && a.network !== "BTC") return 1;
            return a.originSymbol.localeCompare(b.originSymbol);
          });
        setAssetsInfo(res.data);
        setAssets(normalized);
        setBridgeOnline(true);
        setSelectedAsset((prev) => {
          if (prev) {
            const match = normalized.find(
              (x) =>
                x.originTokenId === prev.originTokenId &&
                x.targetTokenGenesis === prev.targetTokenGenesis
            );
            if (match) return match;
          }
          return normalized[0] || null;
        });
      }
    } catch {
      setBridgeOnline(false);
    } finally {
      setLoadingAssets(false);
    }
  }, [network]);

  useEffect(() => {
    void loadBridgeAssets();
    const timer = window.setInterval(loadBridgeAssets, 30000);
    return () => window.clearInterval(timer);
  }, [loadBridgeAssets]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchBridgeBtcRecommendedFees(network);
        const d = res?.data;
        if (!cancelled && d) {
          const slow = Math.max(1, Math.ceil(Number(d.hourFee || d.economyFee || 2)));
          const avg = Math.max(slow, Math.ceil(Number(d.halfHourFee || slow + 1)));
          const fast = Math.max(avg, Math.ceil(Number(d.fastestFee || avg + 2)));
          setFeeTiers([
            { label: "Slow", value: slow },
            { label: "Avg", value: avg },
            { label: "Fast", value: fast },
          ]);
          setFeeTierLabel((cur) => {
            if (cur === "Avg") setBtcFeeRate(avg);
            return cur;
          });
        }
      } catch {
        // keep sensible defaults
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [network]);

  // 2. Sync Metalet MVC + BTC addresses & balances
  const refreshBalances = useCallback(async () => {
    const wallet = (window as any).metaidwallet;
    if (!connected || !wallet) {
      setMvcAddress("");
      setBtcBalanceSats(0);
      setSpaceBalanceSats(0);
      setMvcFtBalances({});
      setMrc20Balances([]);
      return;
    }
    setLoadingBalances(true);
    try {
      let curMvcAddr = mvcAddress;
      if (typeof wallet.getAddress === "function") {
        try {
          const addr = await withTimeout(wallet.getAddress(), 3500, "mvc.getAddress");
          if (typeof addr === "string" && addr) {
            curMvcAddr = addr;
            setMvcAddress(addr);
          }
        } catch {
          // ignore
        }
      }

      if (btcAddress) {
        const sats = await getBridgeBtcBalanceSats(btcAddress, network);
        setBtcBalanceSats(sats);
        try {
          const mrcRes = await fetchBridgeMrc20Balances(network, btcAddress);
          setMrc20Balances(Array.isArray(mrcRes?.data?.list) ? mrcRes.data.list : []);
        } catch {
          setMrc20Balances([]);
        }
      }

      if (typeof wallet.getBalance === "function") {
        try {
          const bal: any = await withTimeout(wallet.getBalance(), 3500, "mvc.getBalance");
          setSpaceBalanceSats(Number(bal?.total ?? bal?.confirmed ?? 0));
        } catch {
          // ignore
        }
      }

      if (typeof wallet.token?.getBalance === "function") {
        try {
          const tokenList: any = await withTimeout(
            wallet.token.getBalance(),
            4000,
            "mvc.token.getBalance"
          );
          if (Array.isArray(tokenList)) {
            const map: Record<string, string> = {};
            for (const item of tokenList) {
              const genesis = item?.genesis || item?.tokenId;
              if (!genesis) continue;
              const dec = Number(item?.decimal ?? 8);
              const totalUnits = new Decimal(item?.confirmed || 0).add(
                item?.unconfirmed || 0
              );
              map[genesis] = totalUnits.div(new Decimal(10).pow(dec)).toFixed();
            }
            setMvcFtBalances(map);
          }
        } catch {
          // ignore
        }
      }
    } finally {
      setLoadingBalances(false);
    }
  }, [connected, btcAddress, network, mvcAddress]);

  useEffect(() => {
    void refreshBalances();
  }, [refreshBalances]);

  // 3. Fetch live fee quote whenever asset / direction / feeRate changes
  useEffect(() => {
    if (!selectedAsset) {
      setFeeQuote(undefined);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetchBridgeFeeQuote(network, {
          network: selectedAsset.network,
          direction,
          originTokenId: selectedAsset.originTokenId,
          btcFeeRate,
        });
        if (!cancelled && res?.data) {
          setFeeQuote({
            ...res.data,
            _originTokenId: selectedAsset.originTokenId,
          });
        }
      } catch {
        // fall back to local formula
      }
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [network, selectedAsset, direction, btcFeeRate]);

  // 4. Fetch recent orders for connected addresses
  const loadOrderHistory = useCallback(async () => {
    const addrs = Array.from(new Set([btcAddress, mvcAddress].filter(Boolean) as string[]));
    if (addrs.length === 0) {
      setOrders([]);
      return;
    }
    setLoadingOrders(true);
    try {
      const results = await Promise.all(
        addrs.map((address) =>
          fetchBridgeTransactionsByAddress(network, { address, page: 1, pageSize: 20 })
            .then((r) => r?.data?.list || r?.data?.orders || [])
            .catch(() => [] as BridgeTxOrder[])
        )
      );
      const dedup = new Map<string, BridgeTxOrder>();
      for (const list of results) {
        for (const item of list) {
          if (item?.orderId) dedup.set(item.orderId, item);
        }
      }
      const sorted = Array.from(dedup.values()).sort(
        (a, b) => Number(b.createTime || 0) - Number(a.createTime || 0)
      );
      setOrders(sorted.slice(0, 25));
    } finally {
      setLoadingOrders(false);
    }
  }, [btcAddress, mvcAddress, network]);

  useEffect(() => {
    void loadOrderHistory();
  }, [loadOrderHistory]);

  // Poll live status for active/latest submitted order
  useEffect(() => {
    if (!trackedOrderId) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetchBridgeOrderStatus(network, { orderId: trackedOrderId });
        if (!cancelled && res?.data) {
          setTrackedStatus(res.data);
          if (classifyOrderStatus(res.data.status) !== "pending") {
            void loadOrderHistory();
            void refreshBalances();
          }
        }
      } catch {
        // retry on next tick
      }
    };
    void poll();
    const id = window.setInterval(poll, 10000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [trackedOrderId, network, loadOrderHistory, refreshBalances]);

  // Derived values
  const protocolType: "btc" | "mrc20" =
    selectedAsset?.network === "MRC20" ? "mrc20" : "btc";
  const maxDecimals = useMemo(
    () => getAssetMaxDecimals(selectedAsset || undefined),
    [selectedAsset]
  );

  const getAssetBalance = useCallback(
    (item: BridgeAssetItem, dir: "mint" | "redeem"): string => {
      if (dir === "redeem") {
        return mvcFtBalances[item.targetTokenGenesis] || "0";
      }
      if (item.network === "BTC") {
        return formatSatDecimal(btcBalanceSats, 8);
      }
      const found = mrc20Balances.find((m) => m.mrc20Id === item.originTokenId);
      return found ? String(found.balance || "0") : "0";
    },
    [btcBalanceSats, mrc20Balances, mvcFtBalances]
  );

  const sendBalance = useMemo(() => {
    if (!selectedAsset) return "0";
    return getAssetBalance(selectedAsset, direction);
  }, [selectedAsset, direction, getAssetBalance]);

  const sendSymbol = useMemo(() => {
    if (!selectedAsset) return direction === "mint" ? "BTC" : "MBTC";
    return direction === "mint"
      ? selectedAsset.originSymbol
      : selectedAsset.targetSymbol;
  }, [selectedAsset, direction]);

  const receiveSymbol = useMemo(() => {
    if (!selectedAsset) return direction === "mint" ? "MBTC" : "BTC";
    return direction === "mint"
      ? selectedAsset.targetSymbol
      : selectedAsset.originSymbol;
  }, [selectedAsset, direction]);

  const matchedQuote = useMemo(() => {
    if (!feeQuote || !selectedAsset) return undefined;
    if (
      feeQuote.network !== selectedAsset.network ||
      feeQuote.direction !== direction
    ) {
      return undefined;
    }
    if (
      selectedAsset.network === "MRC20" &&
      feeQuote._originTokenId &&
      feeQuote._originTokenId !== selectedAsset.originTokenId
    ) {
      return undefined;
    }
    return feeQuote;
  }, [feeQuote, selectedAsset, direction]);

  const liveFeeBreakdown = useMemo(
    () =>
      computeScenarioFeeBreakdown({
        protocolType,
        bridgeType: direction,
        userBtcFeeRate: btcFeeRate,
        quote: matchedQuote,
        defaultBtcRate: assetsInfo?.feeBtc,
      }),
    [protocolType, direction, btcFeeRate, matchedQuote, assetsInfo?.feeBtc]
  );

  const [minLimit, maxLimit] = useMemo(
    () => calculateQuantityLimitRange(assetsInfo || undefined, selectedAsset || undefined),
    [assetsInfo, selectedAsset]
  );

  const previewResult = useMemo(() => {
    if (!amount.trim() || !assetsInfo || !selectedAsset) {
      return { preview: null, error: "" };
    }
    try {
      const preview = calcBridgePreview({
        amount,
        direction,
        assetInfo: assetsInfo,
        asset: selectedAsset,
        quote: matchedQuote,
        userBtcFeeRate: btcFeeRate,
      });
      return { preview, error: "" };
    } catch (err: any) {
      return { preview: null, error: err?.message || "Invalid amount" };
    }
  }, [amount, assetsInfo, selectedAsset, direction, matchedQuote, btcFeeRate]);

  // Safety Guards
  const unsupportedBtcAddrMsg = useMemo(() => {
    if (!connected || !btcAddress) return "";
    const t = determineBtcAddressType(btcAddress).toUpperCase() as SupportBridgeBtcAddressType;
    if (!SUPPORTED_BRIDGE_BTC_ADDRESS_TYPES.includes(t)) {
      return "Unsupported BTC address type (P2SH 3...). Please switch your BTC address in Metalet to Native SegWit (bc1q...), Taproot (bc1p...), or Legacy (1...).";
    }
    return "";
  }, [connected, btcAddress]);

  const mintPausedMsg = useMemo(() => {
    if (direction !== "mint") return "";
    if (selectedAsset?.isEnableMint === false) {
      return (
        selectedAsset.mintPausedMessage ||
        `${selectedAsset.originSymbol} → ${selectedAsset.targetSymbol} minting is temporarily paused.`
      );
    }
    if (assetsInfo?.mintPaused) {
      return (
        assetsInfo.mintPausedMessage ||
        "BTC → MVC bridging is temporarily paused for maintenance."
      );
    }
    return "";
  }, [direction, selectedAsset, assetsInfo]);

  const singleMintCapMsg = useMemo(() => {
    if (direction !== "mint" || !selectedAsset || !amount.trim()) return "";
    const capStr = matchedQuote?.maxSingleMintAmount;
    if (capStr === undefined || capStr === null || capStr === "") return "";
    try {
      const decAmt = new Decimal(amount.trim());
      const decCap = new Decimal(String(capStr));
      if (decAmt.gt(decCap)) {
        return (
          matchedQuote?.hotVaultReplenishingMessage ||
          `Current hot-pool single-order cap is ${capStr} ${selectedAsset.originSymbol}. Please enter a smaller amount or wait for vault replenishment.`
        );
      }
    } catch {
      // ignore
    }
    return "";
  }, [direction, selectedAsset, amount, matchedQuote]);

  const balanceCheckMsg = useMemo(() => {
    if (!connected || !selectedAsset || !amount.trim() || previewResult.error) return "";
    let decAmt: Decimal;
    try {
      decAmt = new Decimal(amount.trim());
      if (decAmt.lte(0)) return "";
    } catch {
      return "";
    }
    if (direction === "mint") {
      if (selectedAsset.network === "BTC") {
        const requiredSats =
          Number(amountRaw(decAmt.toFixed(), 8)) + liveFeeBreakdown.totalOutlayBtcSats;
        if (btcBalanceSats < requiredSats) {
          return `Insufficient BTC: need ~${formatSatDecimal(requiredSats, 8)} BTC (including service & miner fees), available ${formatSatDecimal(btcBalanceSats, 8)} BTC.`;
        }
      } else {
        const avail = new Decimal(sendBalance || "0");
        if (decAmt.gt(avail)) {
          return `Insufficient ${selectedAsset.originSymbol} balance (available ${sendBalance}).`;
        }
        if (btcBalanceSats < liveFeeBreakdown.totalOutlayBtcSats) {
          return `Insufficient BTC gas: need ~${formatSatsInt(liveFeeBreakdown.totalOutlayBtcSats)} Sats, available ${formatSatsInt(btcBalanceSats)} Sats.`;
        }
      }
    } else {
      const avail = new Decimal(sendBalance || "0");
      if (decAmt.gt(avail)) {
        return `Insufficient ${selectedAsset.targetSymbol} balance on MVC (available ${sendBalance}).`;
      }
      if (spaceBalanceSats < liveFeeBreakdown.totalOutlayMvcSats) {
        return `Insufficient SPACE gas on MVC: need ~${formatSatDecimal(liveFeeBreakdown.totalOutlayMvcSats, 8)} SPACE, available ${formatSatDecimal(spaceBalanceSats, 8)} SPACE.`;
      }
      if (btcBalanceSats < liveFeeBreakdown.totalOutlayBtcSats) {
        return `Insufficient BTC fee balance: need ~${formatSatsInt(liveFeeBreakdown.totalOutlayBtcSats)} Sats, available ${formatSatsInt(btcBalanceSats)} Sats.`;
      }
    }
    return "";
  }, [
    connected,
    selectedAsset,
    amount,
    previewResult.error,
    direction,
    liveFeeBreakdown,
    btcBalanceSats,
    spaceBalanceSats,
    sendBalance,
  ]);

  const blockingError =
    mintPausedMsg ||
    unsupportedBtcAddrMsg ||
    previewResult.error ||
    singleMintCapMsg ||
    balanceCheckMsg;

  const handleFlipDirection = () => {
    setDirection((prev) => (prev === "mint" ? "redeem" : "mint"));
    setAmount("");
  };

  const handleQuickPercent = (ratio: number) => {
    if (!selectedAsset) return;
    const total = new Decimal(sendBalance || "0");
    if (total.lte(0)) {
      setAmount("");
      return;
    }
    if (direction === "mint" && selectedAsset.network === "BTC" && ratio === 1) {
      const reserve = new Decimal(
        liveFeeBreakdown.btcServiceFeeSats + Math.ceil(190 * liveFeeBreakdown.btcRate)
      ).div(1e8);
      const maxSend = Decimal.max(0, total.minus(reserve));
      setAmount(maxSend.toDP(maxDecimals, Decimal.ROUND_DOWN).toString());
      return;
    }
    setAmount(total.mul(ratio).toDP(maxDecimals, Decimal.ROUND_DOWN).toString());
  };

  const handleConnectWallet = async () => {
    try {
      await connect();
      setTimeout(() => {
        void refreshBalances();
      }, 400);
    } catch (err: any) {
      message.error(extractBridgeApiError(err));
    }
  };

  const handleSubmitConfirmed = async () => {
    if (!selectedAsset || !assetsInfo || !btcAddress) return;
    const addrType = determineBtcAddressType(btcAddress).toUpperCase() as SupportBridgeBtcAddressType;
    if (!SUPPORTED_BRIDGE_BTC_ADDRESS_TYPES.includes(addrType)) {
      message.warning(unsupportedBtcAddrMsg || "Unsupported BTC address type");
      return;
    }
    setSubmitting(true);
    try {
      const res =
        direction === "mint"
          ? await executeBridgeMint({
              amountDisplay: amount.trim(),
              asset: selectedAsset,
              assetInfo: assetsInfo,
              addressType: addrType,
              network,
              btcFeeRate,
            })
          : await executeBridgeRedeem({
              amountDisplay: amount.trim(),
              asset: selectedAsset,
              assetInfo: assetsInfo,
              addressType: addrType,
              network,
              btcFeeRate,
            });
      setConfirmModalOpen(false);
      setAmount("");
      setTrackedOrderId(res.orderId);
      message.success(`Bridge order submitted! Order ID: ${shortAddr(res.orderId)}`);
      void loadOrderHistory();
      void refreshBalances();
    } catch (err: any) {
      const msg = extractBridgeApiError(err);
      if (msg === "canceled") {
        message.info("Signing canceled");
      } else {
        message.error(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const filteredAssets = useMemo(() => {
    const q = assetSearch.trim().toLowerCase();
    if (!q) return assets;
    return assets.filter(
      (a) =>
        a.originSymbol.toLowerCase().includes(q) ||
        a.targetSymbol.toLowerCase().includes(q) ||
        a.originName.toLowerCase().includes(q) ||
        a.targetName.toLowerCase().includes(q)
    );
  }, [assets, assetSearch]);

  const ctaLabel = useMemo(() => {
    if (!connected) return "Connect Metalet Wallet";
    if (mintPausedMsg) return "Bridging Temporarily Paused";
    if (unsupportedBtcAddrMsg) return "Switch BTC Address Type in Metalet";
    if (!amount.trim() || Number(amount) <= 0) return "Enter Amount";
    if (previewResult.error) return previewResult.error;
    if (singleMintCapMsg) return "Exceeds Hot-Pool Order Cap";
    if (balanceCheckMsg) return "Insufficient Balance / Gas";
    return direction === "mint"
      ? `Bridge ${sendSymbol} → ${receiveSymbol}`
      : `Redeem ${sendSymbol} → ${receiveSymbol}`;
  }, [
    connected,
    mintPausedMsg,
    unsupportedBtcAddrMsg,
    amount,
    previewResult.error,
    singleMintCapMsg,
    balanceCheckMsg,
    direction,
    sendSymbol,
    receiveSymbol,
  ]);

  return (
    <div className="bridgePage">
      {/* Top Status & Wallet Strip */}
      <div className="bridgeTopBar">
        <div className="bridgeTopLeft">
          <div className="bridgeLiveChip">
            <span className={`bridgeLiveDot ${bridgeOnline ? "" : "offline"}`} />
            <span>
              {bridgeOnline ? "Bridge Live · Mainnet" : "Bridge Reconnecting"}
            </span>
          </div>
          <div className="bridgeLiveChip">
            <span>BTC Gas · {btcFeeRate} sat/vB</span>
          </div>
        </div>

        <div className="bridgeTopRight">
          {connected ? (
            <>
              <button
                type="button"
                className="bridgePillBtn"
                onClick={() => void refreshBalances()}
                title="Refresh BTC & MVC balances"
              >
                <ReloadOutlined spin={loadingBalances} />
                <span>BTC {shortAddr(btcAddress)}</span>
              </button>
              {mvcAddress && (
                <div className="bridgeLiveChip">
                  <span>MVC {shortAddr(mvcAddress)}</span>
                </div>
              )}
            </>
          ) : (
            <button
              type="button"
              className="bridgePillBtn active"
              onClick={() => void handleConnectWallet()}
            >
              Connect Metalet
            </button>
          )}
        </div>
      </div>

      {/* Main Two-Column Studio */}
      <div className="bridgeMainGrid">
        {/* Left: Unified Bridge Card */}
        <div className="bridgeCard">
          <Spin spinning={loadingAssets}>
            <div className="bridgeCardHeader">
              <div className="bridgeTitleWrap">
                <h1>MetaID Bridge</h1>
                <span className="bridgeLimeBadge">1:1 Zero-Deduction</span>
              </div>
              <button
                type="button"
                className="bridgePillBtn"
                onClick={() => void loadOrderHistory()}
              >
                <HistoryOutlined />
                <span>Orders</span>
              </button>
            </div>

            {/* Chain Direction Bar */}
            <div className="bridgeChainBar">
              <div className="bridgeChainNode">
                <img src={direction === "mint" ? btcIcon : mvcIcon} alt="" />
                <div className="bridgeChainMeta">
                  <div className="dir">From</div>
                  <div className="name">
                    {direction === "mint" ? "Bitcoin" : "MVC Network"}
                  </div>
                </div>
              </div>

              <button
                type="button"
                className="bridgeFlipBtn"
                onClick={handleFlipDirection}
                title="Switch bridge direction"
              >
                <SwapOutlined />
              </button>

              <div className="bridgeChainNode">
                <img src={direction === "mint" ? mvcIcon : btcIcon} alt="" />
                <div className="bridgeChainMeta">
                  <div className="dir">To</div>
                  <div className="name">
                    {direction === "mint" ? "MVC Network" : "Bitcoin"}
                  </div>
                </div>
              </div>
            </div>

            {/* You Send Box */}
            <div className="bridgeBox">
              <div className="bridgeBoxTop">
                <span>You Send</span>
                <div className="bridgeQuickBtns">
                  <button
                    type="button"
                    className="bridgeQuickChip"
                    onClick={() => handleQuickPercent(0.25)}
                  >
                    25%
                  </button>
                  <button
                    type="button"
                    className="bridgeQuickChip"
                    onClick={() => handleQuickPercent(0.5)}
                  >
                    50%
                  </button>
                  <button
                    type="button"
                    className="bridgeQuickChip"
                    onClick={() => handleQuickPercent(1)}
                  >
                    MAX
                  </button>
                </div>
              </div>

              <div className="bridgeInputRow">
                <button
                  type="button"
                  className="bridgeAssetTrigger"
                  onClick={() => setAssetModalOpen(true)}
                >
                  <span className="tokenAvatar">
                    {selectedAsset?.network === "BTC" ? (
                      <img src={btcIcon} alt="" />
                    ) : (
                      (sendSymbol || "T").slice(0, 2).toUpperCase()
                    )}
                  </span>
                  <div style={{ textAlign: "left" }}>
                    <div className="tokenSym">{sendSymbol}</div>
                    <div className="tokenTag">
                      {selectedAsset?.network === "BTC"
                        ? direction === "mint"
                          ? "Native BTC"
                          : "Mapped Bitcoin"
                        : direction === "mint"
                        ? "MRC20"
                        : "MVC FT"}
                    </div>
                  </div>
                  <DownOutlined style={{ fontSize: 11, color: "rgba(245,246,241,0.55)" }} />
                </button>

                <input
                  className="bridgeAmountInput"
                  type="text"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => {
                    const v = e.target.value.replace(/[^0-9.]/g, "");
                    if ((v.match(/\./g) || []).length > 1) return;
                    setAmount(v);
                  }}
                />
              </div>

              <div className="bridgeBalRow">
                <span>
                  Balance: {loadingBalances ? "..." : sendBalance} {sendSymbol}
                </span>
                {connected && (
                  <span>
                    Gas: {formatSatDecimal(spaceBalanceSats, 8)} SPACE ·{" "}
                    {formatSatsInt(btcBalanceSats)} Sats
                  </span>
                )}
              </div>
            </div>

            {/* You Receive Box */}
            <div className="bridgeBox">
              <div className="bridgeBoxTop">
                <span>You Receive (1:1 Exact Arrival)</span>
                <span style={{ fontFamily: "var(--br-mono)", color: "var(--br-lime)" }}>
                  0% Slippage
                </span>
              </div>

              <div className="bridgeInputRow">
                <button
                  type="button"
                  className="bridgeAssetTrigger"
                  onClick={() => setAssetModalOpen(true)}
                >
                  <span className="tokenAvatar">
                    {selectedAsset?.network === "BTC" ? (
                      <img src={direction === "mint" ? mvcIcon : btcIcon} alt="" />
                    ) : (
                      (receiveSymbol || "T").slice(0, 2).toUpperCase()
                    )}
                  </span>
                  <div style={{ textAlign: "left" }}>
                    <div className="tokenSym">{receiveSymbol}</div>
                    <div className="tokenTag">
                      {selectedAsset?.network === "BTC"
                        ? direction === "mint"
                          ? "Mapped Bitcoin"
                          : "Native BTC"
                        : direction === "mint"
                        ? "MVC FT"
                        : "MRC20"}
                    </div>
                  </div>
                  <DownOutlined style={{ fontSize: 11, color: "rgba(245,246,241,0.55)" }} />
                </button>

                <input
                  className="bridgeAmountInput"
                  type="text"
                  value={previewResult.preview?.receiveAmount || ""}
                  placeholder="0.00"
                  disabled
                />
              </div>
            </div>

            {/* Fee Rate Selector & Transparent Fee Breakdown */}
            <div className="bridgeFeePanel">
              <div className="bridgeFeeTierHeader">
                <span>BTC Network Fee Rate</span>
                <span className="bridgeMvcTag">MVC · 1 sat/B</span>
              </div>
              <div className="bridgeFeeTiers">
                {feeTiers.map((tier) => (
                  <button
                    key={tier.label}
                    type="button"
                    className={`bridgeFeeChip ${feeTierLabel === tier.label ? "active" : ""}`}
                    onClick={() => {
                      setFeeTierLabel(tier.label);
                      setBtcFeeRate(tier.value);
                    }}
                  >
                    <span className="tierName">{tier.label}</span>
                    <span className="tierVal">{tier.value} sat/vB</span>
                  </button>
                ))}
                <button
                  type="button"
                  className={`bridgeFeeChip ${feeTierLabel === "Custom" ? "active" : ""}`}
                  onClick={() => {
                    setCustomFeeInput(String(btcFeeRate));
                    setCustomFeeModalOpen(true);
                  }}
                >
                  <span className="tierName">Custom</span>
                  <span className="tierVal">{btcFeeRate} sat/vB</span>
                </button>
              </div>

              <div className="bridgeInfoList">
                {minLimit > 0 && maxLimit > 0 && (
                  <div className="bridgeInfoRow">
                    <span className="k">Bridging Limits</span>
                    <span className="v">
                      {minLimit} – {maxLimit} {sendSymbol}
                    </span>
                  </div>
                )}

                {direction === "mint" && matchedQuote?.maxSingleMintAmount && (
                  <div className="bridgeInfoRow">
                    <span className="k">Hot-Pool Single Cap</span>
                    <span className="v" style={{ color: "var(--br-lime)" }}>
                      {matchedQuote.maxSingleMintAmount} {sendSymbol}
                    </span>
                  </div>
                )}

                <div className="bridgeInfoRow">
                  <span className="k">
                    <span>Bridge Service Fee</span>
                    <Tooltip title={liveFeeBreakdown.serviceFeeTooltip}>
                      <QuestionCircleOutlined style={{ cursor: "help" }} />
                    </Tooltip>
                  </span>
                  <span className="v">{liveFeeBreakdown.serviceFeeText}</span>
                </div>

                <div className="bridgeInfoRow">
                  <span className="k">
                    <span>Est. Network Miner Fee</span>
                    <Tooltip
                      title={
                        <div style={{ fontSize: 12 }}>
                          {liveFeeBreakdown.minerFeeBreakdown.map((row) => (
                            <div
                              key={row.label}
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                gap: 14,
                                marginBottom: 4,
                              }}
                            >
                              <span>{row.label}</span>
                              <b>{row.value}</b>
                            </div>
                          ))}
                        </div>
                      }
                    >
                      <QuestionCircleOutlined style={{ cursor: "help" }} />
                    </Tooltip>
                  </span>
                  <span className="v">{liveFeeBreakdown.minerFeeText}</span>
                </div>

                {previewResult.preview && (
                  <div className="bridgeInfoRow">
                    <span className="k">Est. Confirmations</span>
                    <span className="v">
                      {previewResult.preview.confirmNumber} block(s)
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Inline Safety Warnings */}
            {blockingError && (
              <div
                className={`bridgeAlert ${
                  unsupportedBtcAddrMsg || balanceCheckMsg ? "danger" : ""
                }`}
              >
                {blockingError}
              </div>
            )}

            {/* Primary CTA */}
            <button
              type="button"
              className="bridgePrimaryBtn"
              disabled={
                connected &&
                (Boolean(blockingError) || !amount.trim() || Number(amount) <= 0 || !selectedAsset)
              }
              onClick={() => {
                if (!connected) {
                  void handleConnectWallet();
                  return;
                }
                setConfirmModalOpen(true);
              }}
            >
              {ctaLabel}
            </button>

            {/* Discreet Legacy WBTC Redemption Footer */}
            <div className="bridgeLegacyFoot">
              Holding legacy <b>WBTC</b> from Octopus Bridge? Redeem WBTC → BTC 1:1 on{" "}
              <a
                href="https://octopus.space/wrapping"
                target="_blank"
                rel="noreferrer"
              >
                octopus.space
              </a>
              .
            </div>
          </Spin>
        </div>

        {/* Right: Asset Security Specs & Live Order History */}
        <div className="bridgeSideStack">
          <div className="bridgePanel">
            <div className="bridgePanelHeader">
              <h2>
                {selectedAsset?.network === "BTC"
                  ? "MBTC · Mapped Bitcoin Architecture"
                  : `${selectedAsset?.originSymbol || "Asset"} · Bridge Specs`}
              </h2>
              <span className="bridgeLimeBadge">
                {selectedAsset?.network === "BTC" ? "Fixed 21M · Sealed" : "1:1 Backed"}
              </span>
            </div>

            <div className="bridgeSpecGrid">
              <div className="bridgeSpecItem">
                <div className="sk">Supply Model</div>
                <div className="sv">
                  {selectedAsset?.network === "BTC"
                    ? "21,000,000 Fixed Cap"
                    : "1:1 Reserve Vault"}
                </div>
              </div>
              <div className="bridgeSpecItem">
                <div className="sk">Genesis Issuance</div>
                <div className="sv">
                  {selectedAsset?.network === "BTC"
                    ? "Permanently Sealed"
                    : "Key-Rotated Contract"}
                </div>
              </div>
              <div className="bridgeSpecItem">
                <div className="sk">MVC CodeHash</div>
                <div className="sv">
                  {selectedAsset?.targetTokenCodeHash
                    ? shortAddr(selectedAsset.targetTokenCodeHash)
                    : "—"}
                </div>
              </div>
              <div className="bridgeSpecItem">
                <div className="sk">MVC Genesis</div>
                <div className="sv">
                  {selectedAsset?.targetTokenGenesis
                    ? shortAddr(selectedAsset.targetTokenGenesis)
                    : "—"}
                </div>
              </div>
            </div>
          </div>

          {trackedStatus && (
            <div className="bridgePanel">
              <div className="bridgePanelHeader">
                <h2>Live Order Tracker</h2>
                <span
                  className={`bridgeOrderStatus ${classifyOrderStatus(trackedStatus.status)}`}
                >
                  {trackedStatus.stageLabel || trackedStatus.status}
                </span>
              </div>
              <div className="bridgeOrderItem">
                <div className="bridgeOrderMeta">
                  <span>Order: {shortAddr(trackedStatus.orderId)}</span>
                  {trackedStatus.requiredConfirmations ? (
                    <span>
                      Confirms: {trackedStatus.confirmations ?? 0}/
                      {trackedStatus.requiredConfirmations}
                    </span>
                  ) : null}
                </div>
                <div className="bridgeOrderMeta">
                  {trackedStatus.originTxid && (
                    <a
                      href={getExplorerTxUrl(
                        trackedStatus.type.startsWith("mint") ? "BTC" : "MVC",
                        trackedStatus.originTxid,
                        network
                      )}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Source Tx ↗
                    </a>
                  )}
                  {trackedStatus.targetTxid && (
                    <a
                      href={getExplorerTxUrl(
                        trackedStatus.type.startsWith("mint") ? "MVC" : "BTC",
                        trackedStatus.targetTxid,
                        network
                      )}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Destination Tx ↗
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="bridgePanel">
            <div className="bridgePanelHeader">
              <h2>Recent Bridge Activity</h2>
              <button
                type="button"
                className="bridgePillBtn"
                onClick={() => void loadOrderHistory()}
              >
                <ReloadOutlined spin={loadingOrders} />
                <span>Refresh</span>
              </button>
            </div>

            {!connected ? (
              <div style={{ fontSize: 12.5, color: "var(--br-text-3)", padding: "14px 0" }}>
                Connect Metalet to view your BTC ⇄ MVC bridge history.
              </div>
            ) : orders.length === 0 ? (
              <div style={{ fontSize: 12.5, color: "var(--br-text-3)", padding: "14px 0" }}>
                No bridge transactions found for this wallet yet.
              </div>
            ) : (
              <div className="bridgeOrderList">
                {orders.map((ord) => {
                  const isMint = String(ord.orderType || "").toLowerCase().includes("mint");
                  const statusTone = classifyOrderStatus(ord.status);
                  const dec = Math.max(0, Number(ord.decimals ?? 8) - Number(ord.trimDecimals ?? 0));
                  const displayAmt =
                    String(ord.amount || "").includes(".")
                      ? ord.amount
                      : formatSatDecimal(ord.amount || "0", dec);
                  return (
                    <div
                      key={ord.orderId}
                      className="bridgeOrderItem"
                      onClick={() => setTrackedOrderId(ord.orderId)}
                      style={{ cursor: "pointer" }}
                    >
                      <div className="bridgeOrderTop">
                        <span className="bridgeOrderPair">
                          {displayAmt} {ord.originSymbol || "BTC"} →{" "}
                          {ord.targetSymbol || "MBTC"}
                        </span>
                        <span className={`bridgeOrderStatus ${statusTone}`}>
                          {ord.status}
                        </span>
                      </div>
                      <div className="bridgeOrderMeta">
                        <span>
                          {ord.createTime
                            ? dayjs(ord.createTime).format("MM-DD HH:mm:ss")
                            : shortAddr(ord.orderId)}
                        </span>
                        <span style={{ display: "inline-flex", gap: 10 }}>
                          {ord.originTxid && (
                            <a
                              href={getExplorerTxUrl(
                                isMint ? "BTC" : "MVC",
                                ord.originTxid,
                                network
                              )}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                            >
                              In Tx ↗
                            </a>
                          )}
                          {ord.targetTxid && (
                            <a
                              href={getExplorerTxUrl(
                                isMint ? "MVC" : "BTC",
                                ord.targetTxid,
                                network
                              )}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                            >
                              Out Tx ↗
                            </a>
                          )}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Unified Asset Selector Modal */}
      <Modal
        open={assetModalOpen}
        onCancel={() => setAssetModalOpen(false)}
        footer={null}
        title="Select Bridge Asset"
        width={440}
      >
        <Input
          placeholder="Search BTC, MBTC, MC, METAID..."
          value={assetSearch}
          onChange={(e) => setAssetSearch(e.target.value)}
          allowClear
        />
        <div className="bridgeAssetModalList">
          {filteredAssets.map((item) => {
            const selected =
              selectedAsset?.originTokenId === item.originTokenId &&
              selectedAsset?.targetTokenGenesis === item.targetTokenGenesis;
            const bal = getAssetBalance(item, direction);
            const primarySym =
              direction === "mint" ? item.originSymbol : item.targetSymbol;
            const counterpartSym =
              direction === "mint" ? item.targetSymbol : item.originSymbol;
            return (
              <button
                key={`${item.originTokenId}-${item.targetTokenGenesis}`}
                type="button"
                className={`bridgeAssetOption ${selected ? "selected" : ""}`}
                onClick={() => {
                  setSelectedAsset(item);
                  setAmount("");
                  setAssetModalOpen(false);
                }}
              >
                <div className="left">
                  <div
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: "50%",
                      background: "rgba(212,246,107,0.12)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontWeight: 800,
                      fontSize: 12,
                      color: "#d4f66b",
                      overflow: "hidden",
                    }}
                  >
                    {item.network === "BTC" ? (
                      <img src={btcIcon} alt="" style={{ width: 30, height: 30 }} />
                    ) : (
                      primarySym.slice(0, 2).toUpperCase()
                    )}
                  </div>
                  <div>
                    <div className="title">
                      <span>
                        {primarySym} → {counterpartSym}
                      </span>
                      {item.network === "BTC" && (
                        <span className="bridgeLimeBadge" style={{ fontSize: 10, padding: "1px 6px" }}>
                          21M Sealed
                        </span>
                      )}
                    </div>
                    <div className="sub">
                      {item.network === "BTC" ? "Mapped Bitcoin (MBTC)" : `MRC20 · ${item.originName}`}
                    </div>
                  </div>
                </div>
                <div className="bal">{bal}</div>
              </button>
            );
          })}
        </div>
      </Modal>

      {/* Custom BTC Fee Rate Modal */}
      <Modal
        open={customFeeModalOpen}
        onCancel={() => setCustomFeeModalOpen(false)}
        title="Custom BTC Fee Rate (sat/vB)"
        width={360}
        onOk={() => {
          const v = Math.min(100, Math.max(1, Math.ceil(Number(customFeeInput) || 1)));
          setBtcFeeRate(v);
          setFeeTierLabel("Custom");
          setCustomFeeModalOpen(false);
        }}
      >
        <Input
          type="number"
          min={1}
          max={100}
          value={customFeeInput}
          onChange={(e) => setCustomFeeInput(e.target.value)}
          suffix="sat/vB"
        />
      </Modal>

      {/* Confirmation Summary Modal */}
      <Modal
        open={confirmModalOpen}
        onCancel={() => !submitting && setConfirmModalOpen(false)}
        title="Confirm Cross-Chain Bridge"
        width={460}
        okText={submitting ? "Signing in Metalet..." : "Confirm & Sign"}
        okButtonProps={{ loading: submitting }}
        onOk={() => void handleSubmitConfirmed()}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingTop: 6 }}>
          <div className="bridgeInfoRow">
            <span className="k">Direction</span>
            <span className="v">
              {direction === "mint" ? "Bitcoin → MVC" : "MVC → Bitcoin"}
            </span>
          </div>
          <div className="bridgeInfoRow">
            <span className="k">You Send</span>
            <span className="v">
              {amount} {sendSymbol}
            </span>
          </div>
          <div className="bridgeInfoRow">
            <span className="k">You Receive (1:1)</span>
            <span className="v" style={{ color: "#d4f66b" }}>
              {previewResult.preview?.receiveAmount || amount} {receiveSymbol}
            </span>
          </div>
          <div className="bridgeInfoRow">
            <span className="k">Destination Address</span>
            <span className="v">
              {shortAddr(direction === "mint" ? mvcAddress : btcAddress)}
            </span>
          </div>
          <div className="bridgeInfoRow">
            <span className="k">Bridge Service Fee</span>
            <span className="v">{liveFeeBreakdown.serviceFeeText}</span>
          </div>
          <div className="bridgeInfoRow">
            <span className="k">Est. Network Miner Fee</span>
            <span className="v">{liveFeeBreakdown.minerFeeText}</span>
          </div>
        </div>
      </Modal>
    </div>
  );
}
