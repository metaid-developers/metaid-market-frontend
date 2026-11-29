import React, { useEffect, useMemo, useState } from "react";
import { history, useModel } from "umi";
import Trans from "@/components/Trans";
import {
  fetchNftActivity,
  fetchNftCurrencies,
  fetchNftHome,
  fetchNftItem,
  fetchNftListings,
  NftCollection,
  NftCurrency,
  NftListing,
  NftTrade,
} from "@/services/nftApi";
import { NftImage, PriceTag } from "./components";
import { mvcTxUrl, rawToDisplay, shortAddr } from "./utils";
import "./index.less";

type HomeData = Awaited<ReturnType<typeof fetchNftHome>>;

function floorEntries(col: NftCollection) {
  return Object.entries(col.stats?.floors || {}).filter(
    ([, v]) => v && v !== "0",
  );
}

export default function NftHomePage() {
  const { network } = useModel("wallet");
  const [home, setHome] = useState<HomeData>({ banners: [], collections: [] });
  const [listings, setListings] = useState<Record<string, NftListing[]>>({});
  const [activity, setActivity] = useState<NftTrade[]>([]);
  const [activityMeta, setActivityMeta] = useState<Record<string, any>>({});
  const [currencies, setCurrencies] = useState<NftCurrency[]>([]);
  const [slide, setSlide] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const cs = await fetchNftCurrencies(network);
        if (alive) setCurrencies(cs);
        const h = await fetchNftHome(network);
        if (!alive) return;
        setHome(h);
        const pairs = await Promise.all(
          (h.collections || []).map(async (c) => {
            try {
              const l = await fetchNftListings(network, {
                genesis: c.genesis,
                size: 18,
                sort: "newest",
              });
              return [c.genesis, l.items || []] as const;
            } catch {
              return [c.genesis, []] as const;
            }
          }),
        );
        if (alive) setListings(Object.fromEntries(pairs));
        const a: any = await fetchNftActivity(network, undefined, 20);
        const trades = Array.isArray(a) ? a : a.trades || a.items || [];
        if (alive) setActivity(trades);
        const meta: Record<string, any> = {};
        await Promise.all(
          trades.slice(0, 12).map(async (t: NftTrade) => {
            if (!t.genesis) return;
            try {
              meta[`${t.genesis}:${t.tokenIndex}`] = await fetchNftItem(
                network,
                t.genesis,
                t.tokenIndex,
              );
            } catch {
              /* optional */
            }
          }),
        );
        if (alive) setActivityMeta(meta);
      } catch (e: any) {
        if (alive) setError(e.message || "failed");
      }
    })();
    return () => {
      alive = false;
    };
  }, [network]);

  const slides = useMemo(() => {
    if ((home.banners || []).length)
      return home.banners!.map((b) => ({ type: "banner" as const, banner: b }));
    return (home.collections || [])
      .slice(0, 5)
      .map((c) => ({ type: "collection" as const, collection: c }));
  }, [home]);

  useEffect(() => {
    if (slides.length <= 1) return;
    const t = window.setInterval(
      () => setSlide((s) => (s + 1) % slides.length),
      6000,
    );
    return () => window.clearInterval(t);
  }, [slides.length]);

  return (
    <div className="nft-page">
      <div className="container">
        <div className="hero">
          {slides.map((s, i) => {
            const col = s.type === "collection" ? s.collection : undefined;
            const b = s.type === "banner" ? s.banner : undefined;
            const baseImgs = col
              ? ((col.previewImages?.length
                  ? col.previewImages
                  : (listings[col.genesis] || [])
                      .map((x) => x.imageUrl)
                      .filter(Boolean)) as string[])
              : [];
            const imgs = Array.from({ length: 72 }, (_, j) =>
              baseImgs.length ? baseImgs[j % baseImgs.length] : undefined,
            );
            const title = b?.title || col?.name || "NFT";
            const link = b?.linkUrl || (col ? `/nft/${col.genesis}` : "/nft");
            return (
              <div className={`slide ${i === slide ? "on" : ""}`} key={i}>
                {b?.imageUrl ? (
                  <img
                    src={b.imageUrl}
                    alt={title}
                    style={{
                      position: "absolute",
                      inset: 0,
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                    }}
                    loading="lazy"
                  />
                ) : (
                  <div className="collage">
                    {imgs.map((src, j) => (
                      <div className="tile" key={j}>
                        <NftImage src={src} alt="" />
                      </div>
                    ))}
                  </div>
                )}
                <div className="shade" />
                <div className="txt">
                  <div className="eyebrow">
                    <Trans>NFT</Trans> · FEATURED ALBUM
                  </div>
                  <h1>{title}</h1>
                  <div className="sub">
                    {b?.subtitle ||
                      `${col?.stats?.supply?.toLocaleString() || "—"} 枚 · MVC MetaContract`}
                  </div>
                  <div className="cta-row">
                    <button
                      className="btn-lime"
                      onClick={() =>
                        link.startsWith("/nft")
                          ? history.push(link)
                          : window.open(link, "_blank")
                      }
                    >
                      <Trans>进入专辑</Trans>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          {slides.length > 1 && (
            <div className="dots">
              {slides.map((_, i) => (
                <span
                  className={`dot ${i === slide ? "on" : ""}`}
                  key={i}
                  onClick={() => setSlide(i)}
                />
              ))}
            </div>
          )}
        </div>
        {error && <div className="empty">{error}</div>}

        <div className="sec-head">
          <h2>
            <Trans>精选专辑</Trans>
          </h2>
        </div>
        <div className="album-grid">
          {(home.collections || []).map((col) => {
            const items = listings[col.genesis] || [];
            const baseCover = (
              col.previewImages?.length
                ? col.previewImages
                : items.map((x) => x.imageUrl).filter(Boolean)
            ) as string[];
            const cover = Array.from({ length: 24 }, (_, i) =>
              baseCover.length ? baseCover[i % baseCover.length] : undefined,
            );
            const avatar = col.avatarUrl || items[0]?.imageUrl;
            const floors = floorEntries(col);
            const sales24 = Object.values(col.stats?.sales24h || {}).reduce(
              (a, b) => a + Number(b || 0),
              0,
            );
            return (
              <div
                className="acard"
                key={col.genesis}
                onClick={() => history.push(`/nft/${col.genesis}`)}
              >
                <div className="acover">
                  {cover.map((src, i) => (
                    <NftImage key={i} src={src} alt="" />
                  ))}
                </div>
                <div className="abody">
                  {avatar && (
                    <NftImage className="aavatar" src={avatar} alt={col.name} />
                  )}
                  <div className="aname-row">
                    <span className="aname">{col.name}</span>
                    <span className="verified">
                      <Trans>已认证</Trans>
                    </span>
                  </div>
                  <div className="agenesis">
                    Genesis {shortAddr(col.genesis, 8, 6)}
                  </div>
                  <div className="astats">
                    <div className="astat">
                      <div className="k">
                        <Trans>地板</Trans>
                      </div>
                      <div className="v">
                        {floors[0]
                          ? (() => {
                              const floorCur = currencies.find(
                                (c) => c.key === floors[0][0],
                              );
                              return `${rawToDisplay(floors[0][1], floorCur?.decimals ?? 8)} ${floorCur?.symbol || ""}${floors.length > 1 ? ` +${floors.length - 1}` : ""}`;
                            })()
                          : "—"}
                      </div>
                    </div>
                    <div className="astat">
                      <div className="k">
                        <Trans>币种</Trans>
                      </div>
                      <div className="v">{floors.length || "—"}</div>
                    </div>
                    <div className="astat">
                      <div className="k">
                        <Trans>在售 / 总量</Trans>
                      </div>
                      <div className="v">
                        {col.stats?.listedCount ?? 0} /{" "}
                        {col.stats?.supply?.toLocaleString() || "—"}
                      </div>
                    </div>
                    <div className="astat">
                      <div className="k">
                        <Trans>24h 成交</Trans>
                      </div>
                      <div className="v">{sales24}</div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="sec-head">
          <h2>
            <Trans>最新成交</Trans>
          </h2>
          <span className="note">
            <Trans>跨专辑</Trans>
          </span>
        </div>
        <div className="sales-row">
          {activity.map((t, i) => {
            const meta = activityMeta[`${t.genesis}:${t.tokenIndex}`] || {};
            const activityCur = currencies.find((c) => c.key === t.currencyKey);
            return (
              <a
                className="sale-cell"
                key={`${t.txid}-${i}`}
                href={mvcTxUrl(t.txid)}
                target="_blank"
                rel="noreferrer"
                style={{ textDecoration: "none", color: "inherit" }}
              >
                {meta.imageUrl && <NftImage src={meta.imageUrl} alt="" />}
                <div>
                  <div className="sc-id">#{t.tokenIndex}</div>
                  <div className="num" style={{ margin: "3px 0" }}>
                    {rawToDisplay(t.price, activityCur?.decimals ?? 8)}{" "}
                    {activityCur?.symbol || "SPACE"}
                  </div>
                  <div className="sc-time">
                    {t.kind} · {shortAddr(t.buyer || t.seller)}
                  </div>
                </div>
              </a>
            );
          })}
          {!activity.length && (
            <div className="empty">
              <Trans>暂无成交</Trans>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
