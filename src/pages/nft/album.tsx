import React, { useCallback, useEffect, useMemo, useState } from "react";
import { history, useModel, useParams } from "umi";
import { message, Modal } from "antd";
import Trans from "@/components/Trans";
import {
  fetchNftActivity,
  fetchNftCollection,
  fetchNftConfig,
  fetchNftCurrencies,
  fetchNftItem,
  fetchNftListings,
  fetchNftWallet,
  NftCollection,
  NftConfig,
  NftCurrency,
  NftDeposit,
  NftListing,
  NftOwnedItem,
  NftTrade,
  runNftDraft,
} from "@/services/nftApi";
import {
  NftImage,
  PriceTag,
  SignProgressModal,
  SignProgressState,
} from "./components";
import {
  buyerTotalRaw,
  currencyIcon,
  displayToRaw,
  feeRateText,
  friendlyNftError,
  getMvcAddress,
  normalizeAllowed,
  rawToDisplay,
  shortAddr,
} from "./utils";
import "./index.less";

type WalletData = {
  owned: NftOwnedItem[];
  listings: any[];
  deposits: NftDeposit[];
};

function statCell(k: React.ReactNode, v: React.ReactNode, key?: string) {
  return (
    <div className="stat-cell" key={key}>
      <div className="k">{k}</div>
      <div className="v">{v}</div>
    </div>
  );
}

export default function NftAlbumPage() {
  const { genesis = "" } = useParams<{ genesis: string }>();
  const { network, connected, connect } = useModel("wallet");
  const [collection, setCollection] = useState<NftCollection | null>(null);
  const [currencies, setCurrencies] = useState<NftCurrency[]>([]);
  const [feeConfig, setFeeConfig] = useState<NftConfig>({
    feeBps: 0,
    feeMinUnits: "0",
  });
  const [listings, setListings] = useState<NftListing[]>([]);
  const [total, setTotal] = useState(0);
  const [trades, setTrades] = useState<NftTrade[]>([]);
  const [tab, setTab] = useState<"sale" | "mine" | "trades">("sale");
  const [currency, setCurrency] = useState("all");
  const [sort, setSort] = useState("newest");
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState("");
  const [address, setAddress] = useState("");
  const [wallet, setWallet] = useState<WalletData>({
    owned: [],
    listings: [],
    deposits: [],
  });
  const [ownedMeta, setOwnedMeta] = useState<Record<string, any>>({});
  const [drawer, setDrawer] = useState<NftListing | null>(null);
  const [listFor, setListFor] = useState<NftOwnedItem | null>(null);
  const [sign, setSign] = useState<SignProgressState>({ open: false });
  const [loading, setLoading] = useState(false);

  const loadCollection = useCallback(async () => {
    const [c, cur, cfg] = await Promise.all([
      fetchNftCollection(network, genesis),
      fetchNftCurrencies(network),
      fetchNftConfig(network),
    ]);
    setCollection(c);
    setCurrencies(cur || []);
    setFeeConfig(cfg);
  }, [network, genesis]);

  const loadListings = useCallback(
    async (reset = true) => {
      const apiSort =
        sort === "price_asc" || sort === "price_desc" ? sort : "newest";
      const res = await fetchNftListings(network, {
        genesis,
        currency: currency === "all" ? undefined : currency,
        sort: apiSort,
        q: q || undefined,
        cursor: reset ? undefined : cursor || undefined,
        size: 200,
      });
      setTotal(res.total || 0);
      setCursor(res.nextCursor || "");
      setListings((old) =>
        reset ? res.items || [] : old.concat(res.items || []),
      );
    },
    [network, genesis, currency, sort, q, cursor],
  );

  const loadTrades = useCallback(async () => {
    const a: any = await fetchNftActivity(network, genesis, 50);
    setTrades(Array.isArray(a) ? a : a.trades || a.items || []);
  }, [network, genesis]);

  const loadWallet = useCallback(
    async (addr = address) => {
      if (!addr) {
        setWallet({ owned: [], listings: [], deposits: [] });
        return;
      }
      const w = await fetchNftWallet(network, addr, genesis);
      setWallet({
        owned: w.owned || [],
        listings: w.listings || [],
        deposits: w.deposits || [],
      });
      const meta: Record<string, any> = {};
      await Promise.all(
        (w.owned || [])
          .slice(0, 80)
          .filter((o) => !o.imageUrl || !o.name)
          .map(async (o) => {
            try {
              meta[String(o.tokenIndex)] = await fetchNftItem(
                network,
                genesis,
                o.tokenIndex,
              );
            } catch {
              /* optional */
            }
          }),
      );
      setOwnedMeta(meta);
    },
    [network, genesis, address],
  );

  useEffect(() => {
    loadCollection().catch((e) => message.error(e.message));
  }, [loadCollection]);
  useEffect(() => {
    loadListings(true).catch((e) => message.error(e.message));
  }, [currency, sort, q, genesis, network]);
  useEffect(() => {
    loadTrades().catch(() => undefined);
  }, [loadTrades]);
  useEffect(() => {
    if (!connected) {
      setAddress("");
      setWallet({ owned: [], listings: [], deposits: [] });
      return;
    }
    let cancelled = false;
    getMvcAddress()
      .then((a) => {
        if (!cancelled) setAddress(a);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [connected]);
  useEffect(() => {
    if (address) loadWallet(address).catch(() => undefined);
  }, [address, loadWallet]);

  const allowed = useMemo(() => {
    const keys = normalizeAllowed(collection?.allowedCurrencies as any);
    const enabled = (currencies || []).filter(
      (c) => c.enabled === undefined || Number(c.enabled) === 1,
    );
    if (!keys.length) return enabled;
    return enabled.filter((c) => keys.includes(c.key));
  }, [collection, currencies]);

  const sortedListings = useMemo(() => {
    const arr = listings.slice();
    if (sort === "token")
      arr.sort((a, b) => Number(a.tokenIndex) - Number(b.tokenIndex));
    return arr;
  }, [listings, sort]);

  const myListingTokens = useMemo(
    () =>
      new Set((wallet.listings || []).map((l: any) => String(l.tokenIndex))),
    [wallet],
  );
  const supply = collection?.stats?.supply || collection?.supplyOverride || 0;
  const floors = collection?.stats?.floors || {};
  const sales24 = Object.values(collection?.stats?.sales24h || {}).reduce(
    (a, b) => a + Number(b || 0),
    0,
  );

  const refreshAll = useCallback(async () => {
    const jobs = [
      loadCollection().catch(() => undefined),
      loadListings(true).catch(() => undefined),
      loadTrades().catch(() => undefined),
    ];
    if (address) jobs.push(loadWallet(address).catch(() => undefined));
    await Promise.all(jobs);
  }, [loadCollection, loadListings, loadTrades, loadWallet, address]);

  const pollForListing = useCallback(
    async (outpoint?: string) => {
      for (let i = 0; i < 10; i++) {
        await new Promise((r) => window.setTimeout(r, i === 0 ? 1000 : 2000));
        await refreshAll();
        if (!outpoint) continue;
        try {
          const res = await fetchNftListings(network, { genesis, size: 200 });
          if ((res.items || []).some((l) => l.outpoint === outpoint)) {
            await refreshAll();
            return;
          }
        } catch {
          /* keep polling */
        }
      }
    },
    [refreshAll, fetchNftListings, network, genesis],
  );

  const execute = useCallback(
    async (
      action: "list" | "buy" | "cancel" | "refund",
      body: any,
      title: string,
    ) => {
      setLoading(true);
      setSign({ open: true, title, stage: "preparing" });
      try {
        const fin = await runNftDraft(network, action, body, {
          onStep: (s) =>
            setSign((prev) => ({ ...prev, open: true, title, ...s })),
        });
        if (fin.status === "failed") {
          setSign((prev) => ({
            ...prev,
            stage: "failed",
            error: fin.error || "failed",
            refundable: fin.result?.refundable ? fin.result : undefined,
          }));
        } else {
          setSign((prev) => ({
            ...prev,
            stage: "done",
            txids: fin.txids || [],
          }));
        }
        if (fin.status === "completed" && action === "list") {
          setTab("sale");
          setCurrency("all");
          const finalTxid = fin.txids?.[fin.txids.length - 1];
          void pollForListing(finalTxid ? `${finalTxid}:0` : undefined);
        } else {
          window.setTimeout(() => void refreshAll(), 1500);
        }
        return fin;
      } catch (e: any) {
        setSign((prev) => ({
          ...prev,
          stage: "error",
          error: friendlyNftError(e),
        }));
        return null;
      } finally {
        setLoading(false);
      }
    },
    [network, refreshAll, pollForListing],
  );

  const ensureAddr = async () => {
    if (!connected) await connect();
    const a = await getMvcAddress();
    setAddress(a);
    return a;
  };

  const buy = async (l: NftListing) => {
    try {
      const buyerAddress = await ensureAddr();
      setDrawer(null);
      await execute(
        "buy",
        { buyerAddress, listing: { txid: l.txid, vout: l.vout } },
        "Buy NFT",
      );
    } catch (e: any) {
      message.warning(e.message);
    }
  };

  const cancel = async (l: any) => {
    try {
      const sellerAddress = await ensureAddr();
      await execute(
        "cancel",
        { sellerAddress, listing: { txid: l.txid, vout: Number(l.vout) } },
        "Cancel listing",
      );
    } catch (e: any) {
      message.warning(e.message);
    }
  };

  const refund = async (d: NftDeposit) => {
    try {
      const buyerAddress = await ensureAddr();
      await execute(
        "refund",
        {
          buyerAddress,
          deposit: {
            contractTxid: d.contractTxid,
            contractVout: d.contractVout,
            tokenTxid: d.tokenTxid,
            tokenVout: d.tokenVout,
          },
        },
        "Refund deposit",
      );
    } catch (e: any) {
      message.warning(e.message);
    }
  };

  const openList = async (item?: NftOwnedItem) => {
    try {
      setAddress(await ensureAddr());
    } catch (e: any) {
      message.warning(e.message);
      return;
    }
    const target =
      item ||
      wallet.owned.find((o) => !myListingTokens.has(String(o.tokenIndex)));
    if (!target) {
      message.info("No unlisted NFT available");
      return;
    }
    setListFor(target);
  };

  const listModalSubmit = async (
    cur: NftCurrency,
    priceInput: string,
    item: NftOwnedItem,
  ) => {
    if (!collection) return;
    const raw = displayToRaw(priceInput, cur.decimals);
    if (!raw) {
      message.warning("Invalid price");
      return;
    }
    const body: any = {
      kind: cur.kind === "ft" || cur.key.includes(":") ? "ft" : "space",
      sellerAddress: address,
      codeHash: collection.codeHash,
      genesis: collection.genesis,
      tokenIndex: Number(item.tokenIndex),
      price: raw,
    };
    if (body.kind === "ft") {
      body.ftCodeHash = cur.codeHash || cur.key.split(":")[0];
      body.ftTokenID = cur.tokenId || cur.tokenID || cur.key.split(":")[1];
    }
    setListFor(null);
    const fin = await execute("list", body, "List NFT");
    if (fin?.status === "completed") {
      // optimistic: the NFT is inside the listing contract now — drop it from
      // the local wallet/picker state before the refresh round-trip
      setWallet((w) => ({
        ...w,
        owned: w.owned.filter(
          (o) =>
            !(
              Number(o.tokenIndex) === Number(item.tokenIndex) &&
              String(o.genesis) === genesis
            ),
        ),
      }));
    }
  };

  const visibleOwned = wallet.owned.filter(
    (o) => String(o.genesis) === genesis,
  );
  const myListings = listings.filter((l) => address && l.seller === address);

  if (!collection)
    return (
      <div className="nft-page">
        <div className="container">
          <div className="empty">Loading…</div>
        </div>
      </div>
    );
  const baseBannerImgs = (
    collection.previewImages?.length
      ? collection.previewImages
      : sortedListings.map((x) => x.imageUrl).filter(Boolean)
  ) as string[];
  const bannerImgs = Array.from({ length: 72 }, (_, i) =>
    baseBannerImgs.length
      ? baseBannerImgs[i % baseBannerImgs.length]
      : undefined,
  );
  const avatar = collection.avatarUrl || sortedListings[0]?.imageUrl;

  return (
    <div className="nft-page">
      <div className="container">
        <div
          className="abanner"
          style={
            collection.bannerUrl
              ? { backgroundImage: `url(${collection.bannerUrl})` }
              : undefined
          }
        >
          {!collection.bannerUrl && (
            <div className="collage">
              {bannerImgs.map((src, i) => (
                <div className="tile" key={i}>
                  <NftImage src={src} alt="" />
                </div>
              ))}
            </div>
          )}
          <div className="shade" />
        </div>
        <div className="ahead">
          {avatar && (
            <NftImage className="aavatar" src={avatar} alt={collection.name} />
          )}
          <div className="ainfo">
            <h1>{collection.name}</h1>
            <div className="desc">
              {collection.description || "MVC MetaContract NFT collection"}
            </div>
            <div className="chain-row">
              <span>Genesis {shortAddr(collection.genesis, 10, 8)}</span>
              <span>Codehash {shortAddr(collection.codeHash, 10, 8)}</span>
              <span>MVC · MetaContract</span>
            </div>
          </div>
          <div className="act">
            <button className="btn-lime" onClick={() => openList()}>
              <Trans>挂单出售</Trans>
            </button>
          </div>
        </div>
        <div className="stats-strip">
          {Object.entries(floors)
            .slice(0, 3)
            .map(([key, price]) => {
              const cur = currencies.find((c) => c.key === key);
              return statCell(
                <>
                  <Trans>地板价</Trans> · {cur?.symbol || key}
                </>,
                rawToDisplay(price, cur?.decimals ?? 8),
                key,
              );
            })}
          {statCell(
            <Trans>在售 / 总量</Trans>,
            `${collection.stats?.listedCount ?? total} / ${supply?.toLocaleString?.() || "—"}`,
          )}
          {statCell(<Trans>24h 成交</Trans>, sales24)}
        </div>

        <div className="toolbar">
          <div className="tabs">
            <span
              className={`tab ${tab === "sale" ? "on" : ""}`}
              onClick={() => setTab("sale")}
            >
              <Trans>在售</Trans>
              <span className="cnt">{total}</span>
            </span>
            <span
              className={`tab ${tab === "mine" ? "on" : ""}`}
              onClick={() => setTab("mine")}
            >
              <Trans>我的 NFT</Trans>
              <span className="cnt">{visibleOwned.length}</span>
            </span>
            <span
              className={`tab ${tab === "trades" ? "on" : ""}`}
              onClick={() => setTab("trades")}
            >
              <Trans>动态</Trans>
            </span>
          </div>
          <div className="tool-right">
            <span
              className={`pill ${currency === "all" ? "on" : ""}`}
              onClick={() => setCurrency("all")}
            >
              <Trans>全部</Trans>
              <span className="n">{total}</span>
            </span>
            {allowed.map((c) => (
              <span
                key={c.key}
                className={`pill ${currency === c.key ? "on" : ""}`}
                onClick={() => setCurrency(c.key)}
              >
                <img src={currencyIcon(c)} alt="" />
                {c.symbol}
              </span>
            ))}
            <select
              className="sel"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
            >
              <option value="newest">
                <Trans>最新上架</Trans>
              </option>
              <option value="price_asc">
                <Trans>价格 ↑</Trans>
              </option>
              <option value="price_desc">
                <Trans>价格 ↓</Trans>
              </option>
              <option value="token">Token #</option>
            </select>
            <input
              className="search"
              placeholder="#编号 / name"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </div>

        {tab === "sale" && (
          <>
            {!sortedListings.length && (
              <div className="empty">
                <Trans>没有符合条件的挂单</Trans>
              </div>
            )}
            <div className="nft-grid">
              {sortedListings.map((l) => (
                <div
                  className="ncard"
                  key={l.outpoint}
                  onClick={() => setDrawer(l)}
                >
                  <div className="nimg">
                    <NftImage
                      src={l.imageUrl}
                      alt={l.name || `#${l.tokenIndex}`}
                    />
                    {l.locked && (
                      <span className="locked-badge">
                        <Trans>交易中</Trans>
                      </span>
                    )}
                  </div>
                  <div className="nbody">
                    <div className="nid">#{l.tokenIndex}</div>
                    <div className="nname">{l.name || collection.name}</div>
                    <div className="nprice">
                      <PriceTag currency={l.currency} amount={l.price} />
                    </div>
                  </div>
                </div>
              ))}
            </div>
            {cursor && (
              <button
                className="btn-ghost loadmore"
                onClick={() => loadListings(false)}
              >
                <Trans>Load more</Trans>
              </button>
            )}
          </>
        )}

        {tab === "mine" && (
          <div>
            {!address && (
              <div className="empty">
                <button
                  className="btn-lime"
                  onClick={() =>
                    ensureAddr()
                      .then(setAddress)
                      .catch((e) => message.warning(e.message))
                  }
                >
                  <Trans>连接钱包</Trans>
                </button>
              </div>
            )}
            {address && (
              <>
                <div className="sec-head">
                  <h2>
                    <Trans>我的 NFT</Trans>
                  </h2>
                  <span className="note">{shortAddr(address)}</span>
                </div>
                {!visibleOwned.length && (
                  <div className="empty">
                    <Trans>暂无持有 NFT</Trans>
                  </div>
                )}
                <div className="nft-grid">
                  {visibleOwned.map((o) => {
                    const meta = ownedMeta[String(o.tokenIndex)] || {};
                    const active = myListings.find(
                      (l) => Number(l.tokenIndex) === Number(o.tokenIndex),
                    );
                    return (
                      <div
                        className="ncard"
                        key={`${o.txid}:${o.vout}:${o.tokenIndex}`}
                      >
                        <div className="nimg">
                          <NftImage
                            src={o.imageUrl || meta.imageUrl}
                            alt={o.name || meta.name || `#${o.tokenIndex}`}
                          />
                        </div>
                        <div className="nbody">
                          <div className="nid">#{o.tokenIndex}</div>
                          <div className="nname">
                            {o.name || meta.name || collection.name}
                          </div>
                          {active ? (
                            <>
                              <div className="nprice">
                                <PriceTag
                                  currency={active.currency}
                                  amount={active.price}
                                />
                              </div>
                              <button
                                className="btn-ghost mcta"
                                disabled={loading}
                                onClick={() => cancel(active)}
                              >
                                <Trans>撤单</Trans>
                              </button>
                            </>
                          ) : (
                            <button
                              className="btn-lime mcta"
                              disabled={loading}
                              onClick={() => openList(o)}
                            >
                              <Trans>挂单</Trans>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="sec-head">
                  <h2>
                    <Trans>我的挂单</Trans>
                  </h2>
                </div>
                {!myListings.length && (
                  <div className="empty">
                    <Trans>暂无挂单</Trans>
                  </div>
                )}
                <div className="nft-grid">
                  {myListings.map((l) => (
                    <div className="ncard" key={l.outpoint}>
                      <div className="nimg">
                        <NftImage
                          src={l.imageUrl}
                          alt={l.name || `#${l.tokenIndex}`}
                        />
                        {l.locked && (
                          <span className="locked-badge">
                            <Trans>交易中</Trans>
                          </span>
                        )}
                      </div>
                      <div className="nbody">
                        <div className="nid">#{l.tokenIndex}</div>
                        <div className="nname">{l.name || collection.name}</div>
                        <div className="nprice">
                          <PriceTag currency={l.currency} amount={l.price} />
                        </div>
                        <button
                          className="btn-ghost mcta"
                          disabled={loading || l.locked}
                          onClick={() => cancel(l)}
                        >
                          <Trans>撤单</Trans>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="sec-head">
                  <h2>
                    <Trans>可退押金</Trans>
                  </h2>
                </div>
                {!wallet.deposits.length && (
                  <div className="empty">
                    <Trans>暂无可退押金</Trans>
                  </div>
                )}
                {wallet.deposits.map((d, i) => (
                  <div
                    className="sale-cell"
                    key={i}
                    style={{ marginBottom: 10 }}
                  >
                    <div style={{ flex: 1 }}>
                      <div className="num">{d.amount} raw</div>
                      <div className="sc-time">
                        {shortAddr(d.contractTxid)}:{d.contractVout}
                      </div>
                    </div>
                    <button
                      className="btn-lime"
                      disabled={loading}
                      onClick={() => refund(d)}
                    >
                      <Trans>退回</Trans>
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        )}

        {tab === "trades" && (
          <div style={{ marginTop: 22 }}>
            {!trades.length && (
              <div className="empty">
                <Trans>暂无成交</Trans>
              </div>
            )}
            {trades.map((t, i) => {
              const tradeCur = currencies.find((c) => c.key === t.currencyKey);
              return (
                <div
                  className="sale-cell"
                  key={`${t.txid}-${i}`}
                  style={{ marginBottom: 10, display: "flex" }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 14,
                      flex: 1,
                      flexWrap: "wrap",
                    }}
                  >
                    <span className="sc-id">#{t.tokenIndex}</span>
                    <span className="num">
                      {rawToDisplay(t.price, tradeCur?.decimals ?? 8)}{" "}
                      {tradeCur?.symbol || "SPACE"}
                    </span>
                    <span>{t.kind}</span>
                    <span className="sc-time">
                      {shortAddr(t.buyer || t.seller)}
                    </span>
                    <a
                      style={{ marginLeft: "auto" }}
                      href={`https://www.mvcscan.com/tx/${t.txid}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      tx
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {drawer && (
        <>
          <div className="drawer-mask" onClick={() => setDrawer(null)} />
          <div className="drawer">
            <button className="dx" onClick={() => setDrawer(null)}>
              ×
            </button>
            <NftImage
              className="dimg"
              src={drawer.imageUrl}
              alt={drawer.name || `#${drawer.tokenIndex}`}
            />
            <div className="dtitle">
              {drawer.name || `${collection.name} #${drawer.tokenIndex}`}
            </div>
            <div className="drow">
              <span className="k">
                <Trans>系列</Trans>
              </span>
              <span className="v">{collection.name}</span>
            </div>
            <div className="drow">
              <span className="k">#</span>
              <span className="v">{drawer.tokenIndex}</span>
            </div>
            <div className="drow">
              <span className="k">
                <Trans>Seller</Trans>
              </span>
              <span className="v">{shortAddr(drawer.seller)}</span>
            </div>
            <div className="bd" style={{ marginTop: 14 }}>
              <div className="drow">
                <span className="k">
                  <Trans>价格</Trans>
                </span>
                <span className="v">
                  <PriceTag
                    currency={drawer.currency}
                    amount={drawer.price}
                    compact
                  />
                </span>
              </div>
              <div className="drow">
                <span className="k">
                  {feeRateText(feeConfig.feeBps)} <Trans>平台费</Trans>
                </span>
                <span className="v">
                  <PriceTag
                    currency={drawer.currency}
                    amount={drawer.buyerFee}
                    compact
                  />
                </span>
              </div>
              <div className="drow">
                <span className="k">
                  <Trans>买家支付</Trans>
                </span>
                <span className="v">
                  <PriceTag currency={drawer.currency} amount={drawer.total} />
                </span>
              </div>
            </div>
            {address && drawer.seller === address ? (
              <button
                className="btn-ghost mcta"
                disabled={loading || drawer.locked}
                onClick={() => cancel(drawer)}
              >
                <Trans>撤单</Trans>
              </button>
            ) : (
              <button
                className="btn-lime mcta"
                disabled={loading || drawer.locked}
                onClick={() => buy(drawer)}
              >
                {drawer.locked ? <Trans>交易中</Trans> : <Trans>Buy</Trans>}
              </button>
            )}
          </div>
        </>
      )}

      {listFor && (
        <ListModal
          collection={collection}
          items={visibleOwned.filter(
            (o) => !myListingTokens.has(String(o.tokenIndex)),
          )}
          initialItem={listFor}
          metaByToken={ownedMeta}
          currencies={allowed}
          feeConfig={feeConfig}
          onCancel={() => setListFor(null)}
          onSubmit={listModalSubmit}
          busy={loading}
        />
      )}
      <SignProgressModal
        state={sign}
        onClose={() => setSign({ open: false })}
      />
    </div>
  );
}

function ListModal({
  collection,
  items,
  initialItem,
  metaByToken,
  currencies,
  feeConfig,
  onCancel,
  onSubmit,
  busy,
}: {
  collection: NftCollection;
  items: NftOwnedItem[];
  initialItem: NftOwnedItem;
  metaByToken: Record<string, any>;
  currencies: NftCurrency[];
  feeConfig: NftConfig;
  onCancel: () => void;
  onSubmit: (c: NftCurrency, price: string, item: NftOwnedItem) => void;
  busy?: boolean;
}) {
  const [curKey, setCurKey] = useState(currencies[0]?.key || "SPACE");
  const [price, setPrice] = useState("");
  const [tokenQuery, setTokenQuery] = useState("");
  const [selectedToken, setSelectedToken] = useState(
    String(initialItem.tokenIndex),
  );
  const cur = currencies.find((c) => c.key === curKey) || currencies[0];
  const selected =
    items.find((o) => String(o.tokenIndex) === selectedToken) ||
    items.find(
      (o) => String(o.tokenIndex) === String(initialItem.tokenIndex),
    ) ||
    items[0];
  const meta = selected ? metaByToken[String(selected.tokenIndex)] || {} : {};
  const imageUrl = selected?.imageUrl || meta.imageUrl;
  const name = selected?.name || meta.name || collection.name;
  const raw = displayToRaw(price, cur?.decimals ?? 8);
  const bd =
    raw && cur && feeConfig.feeBps
      ? buyerTotalRaw(
          raw,
          feeConfig.feeBps,
          feeConfig.feeMinUnits,
          cur.decimals,
        )
      : null;
  const pickerItems = items.filter((o) =>
    String(o.tokenIndex).includes(tokenQuery.trim()),
  );
  return (
    <Modal
      open
      footer={null}
      onCancel={onCancel}
      className="nft-modal"
      width={640}
      centered
      getContainer={false}
    >
      <h3>
        <Trans>挂单出售</Trans>
      </h3>
      <div className="msub">{collection.name}</div>
      <div className="mlabel">
        <Trans>选择 NFT</Trans>
      </div>
      <input
        className="search picker-search"
        placeholder="#编号"
        value={tokenQuery}
        onChange={(e) => setTokenQuery(e.target.value)}
      />
      <div className="picker-grid">
        {pickerItems.map((o) => {
          const m = metaByToken[String(o.tokenIndex)] || {};
          const img = o.imageUrl || m.imageUrl;
          const on =
            selected && String(selected.tokenIndex) === String(o.tokenIndex);
          return (
            <button
              type="button"
              key={`${o.txid}:${o.vout}:${o.tokenIndex}`}
              className={`picker-item ${on ? "on" : ""}`}
              onClick={() => setSelectedToken(String(o.tokenIndex))}
            >
              <NftImage src={img} alt={o.name || `#${o.tokenIndex}`} />
              <span>#{o.tokenIndex}</span>
            </button>
          );
        })}
        {!pickerItems.length && (
          <div className="empty picker-empty">
            <Trans>暂无持有 NFT</Trans>
          </div>
        )}
      </div>
      {selected && (
        <div className="picker-summary">
          <NftImage src={imageUrl} alt="" className="mini-preview" />
          <div>
            <div className="nid">#{selected.tokenIndex}</div>
            <div className="nname">{name}</div>
          </div>
        </div>
      )}
      <div className="mlabel">
        <Trans>币种</Trans>
      </div>
      <div className="seg">
        {currencies.map((c) => (
          <button
            key={c.key}
            className={`segbtn ${c.key === curKey ? "on" : ""}`}
            onClick={() => setCurKey(c.key)}
          >
            <img src={currencyIcon(c)} alt="" />
            {c.symbol}
          </button>
        ))}
      </div>
      <div className="mlabel">
        <Trans>价格</Trans>
      </div>
      <div className="pricewrap">
        <img src={currencyIcon(cur)} alt="" />
        <input
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          placeholder="0.00"
        />
        <span className="unit">{cur?.symbol}</span>
      </div>
      {bd && cur && (
        <div className="bd">
          <div className="drow">
            <span className="k">
              {feeRateText(feeConfig.feeBps)} <Trans>平台费</Trans>（
              <Trans>最低</Trans> {feeConfig.feeMinUnits} {cur.symbol}）
            </span>
            <span className="v">
              {rawToDisplay(bd.fee, cur.decimals)} {cur.symbol}
            </span>
          </div>
          <div className="drow">
            <span className="k">
              <Trans>买家支付</Trans>
            </span>
            <span className="v">
              {rawToDisplay(bd.total, cur.decimals)} {cur.symbol}
            </span>
          </div>
          <div className="drow">
            <span className="k">
              <Trans>你收到</Trans>
            </span>
            <span className="v">
              {rawToDisplay(raw, cur.decimals)} {cur.symbol}
            </span>
          </div>
        </div>
      )}
      <div className="mnote">
        {feeRateText(feeConfig.feeBps)} <Trans>平台费</Trans>（
        <Trans>最低</Trans> {feeConfig.feeMinUnits} {cur?.symbol}），
        <Trans>你收到标价</Trans>
      </div>
      <button
        className="btn-lime mcta"
        disabled={!raw || !selected || busy}
        onClick={() => selected && onSubmit(cur, price, selected)}
      >
        <Trans>签名挂单</Trans>
      </button>
    </Modal>
  );
}
