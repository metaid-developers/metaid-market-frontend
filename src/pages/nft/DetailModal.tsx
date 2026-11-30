import React, { useEffect, useState } from "react";
import { Modal } from "antd";
import { useModel } from "umi";
import Trans from "@/components/Trans";
import MetaIdAvatar from "@/components/MetaIdAvatar";
import {
  fetchNftItem,
  NftCurrency,
  NftItemDetail,
  NftListing,
} from "@/services/nftApi";
import { NftImage, PriceTag } from "./components";
import { shortAddr } from "./utils";

function shortHash(h?: string) {
  if (!h) return "--";
  return h.length > 18 ? `${h.slice(0, 10)}…${h.slice(-6)}` : h;
}

function ProfileRow({
  label,
  profile,
  loading,
}: {
  label: React.ReactNode;
  profile?: { address: string; name?: string; avatar?: string } | null;
  loading?: boolean;
}) {
  if (loading && !profile) {
    return (
      <div className="dm-profile">
        <div className="dm-plabel">{label}</div>
        <div className="dm-prow">
          <div className="dm-ph" style={{ width: 36, height: 36, borderRadius: "50%" }} />
          <div className="dm-ph" style={{ width: 120, height: 14 }} />
        </div>
      </div>
    );
  }
  if (!profile) return null;
  if (!profile.address && !profile.name) return null;
  return (
    <div className="dm-profile">
      <div className="dm-plabel">{label}</div>
      <div className="dm-prow">
        <MetaIdAvatar avatar={profile.avatar || ""} size={36} />
        <div className="dm-pinfo">
          <div className="dm-pname">
            {profile.name || shortAddr(profile.address)}
          </div>
          {profile.address ? (
            <div className="dm-paddr">{shortAddr(profile.address)}</div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default function NftDetailModal({
  open,
  listing,
  albumName,
  albumDescription,
  currencies,
  feeText,
  address,
  loading,
  onClose,
  onBuy,
  onCancel,
}: {
  open: boolean;
  listing: NftListing | null;
  albumName?: string;
  albumDescription?: string;
  currencies?: NftCurrency[];
  feeText: string;
  address?: string;
  loading?: boolean;
  onClose: () => void;
  onBuy: (l: NftListing) => void;
  onCancel: (l: NftListing) => void;
}) {
  const { network } = useModel("wallet");
  const [detail, setDetail] = useState<NftItemDetail | null>(null);
  const [fetching, setFetching] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!open || !listing) return;
    setDetail(null);
    setExpanded(false);
    setFetching(true);
    fetchNftItem(network, listing.genesis, listing.tokenIndex)
      .then((d) => setDetail(d))
      .catch(() => {})
      .finally(() => setFetching(false));
  }, [open, listing?.outpoint, network]);

  if (!listing) return null;
  const own = address && listing.seller === address;
  const d = detail || {};
  const tokenSupply = d.tokenSupply;
  const description = d.description || "";
  const trades = d.trades || [];

  return (
    <Modal
      open={open}
      centered
      footer={null}
      onCancel={onClose}
      width={1000}
      className="nft-modal nft-detail"
      style={{ maxWidth: "94vw" }}
      getContainer={false}
    >
      <div className="dm-body">
        <div className="dm-imgwrap dm-area-img">
          <NftImage
            src={listing.imageUrl || d.imageUrl}
            alt={listing.name || `#${listing.tokenIndex}`}
            className="dm-img"
          />
        </div>
        <div className="dm-descol dm-area-desc">
            {description && (
              <div className="dm-sec">
                <div className="dm-seclabel"><Trans>NFT 介绍</Trans></div>
                <div className={`dm-desc ${expanded ? "open" : ""}`}>
                  {description}
                </div>
                {description.length > 120 && (
                  <span className="dm-toggle" onClick={() => setExpanded(!expanded)}>
                    {expanded ? <Trans>收起</Trans> : <Trans>展开</Trans>}
                  </span>
                )}
              </div>
            )}

            {albumDescription && (
              <div className="dm-sec">
                <div className="dm-seclabel"><Trans>专辑介绍</Trans></div>
                <div className="dm-desc open">{albumDescription}</div>
              </div>
            )}
          </div>
        <div className="dm-info dm-area-info">
          <div className="dm-album">{albumName}</div>
          <div className="dm-title">
            {listing.name || d.name || `#${listing.tokenIndex}`}
          </div>
          <div className="dm-tid">#{listing.tokenIndex}</div>

          <div className="dm-pricecard">
            <div className="dm-bigprice">
              <PriceTag currency={listing.currency} amount={listing.price} />
            </div>
            <div className="dm-feeline">
              +{feeText} <Trans>平台费</Trans> · <Trans>买家支付</Trans>{" "}
              <PriceTag currency={listing.currency} amount={listing.total} compact />
            </div>
            {own ? (
              <button
                className="btn-ghost dm-cta"
                disabled={loading || listing.locked}
                onClick={() => onCancel(listing)}
              >
                <Trans>撤单</Trans>
              </button>
            ) : (
              <button
                className="btn-lime dm-cta"
                disabled={loading || listing.locked}
                onClick={() => onBuy(listing)}
              >
                {listing.locked ? <Trans>交易中</Trans> : <Trans>立即购买</Trans>}
              </button>
            )}
          </div>

          <div className="dm-profiles">
            <ProfileRow
              label={<Trans>持有者</Trans>}
              profile={d.owner}
              loading={fetching}
            />
            <ProfileRow
              label={<Trans>发行方</Trans>}
              profile={
                d.issuer
                  ? d.issuer
                  : d.issuerName
                  ? { address: "", name: d.issuerName }
                  : null
              }
              loading={fetching}
            />
          </div>

          <div className="dm-grid">
            <div className="dm-cell">
              <div className="k"><Trans>链</Trans></div>
              <div className="v">{d.chain || "MVC"}</div>
            </div>
            <div className="dm-cell">
              <div className="k"><Trans>格式</Trans></div>
              <div className="v">{d.format || "MetaContract"}</div>
            </div>
            <div className="dm-cell">
              <div className="k"><Trans>编号</Trans></div>
              <div className="v">
                #{listing.tokenIndex}
                {tokenSupply ? ` / ${tokenSupply}` : ""}
              </div>
            </div>
            {d.nftId && (
              <div className="dm-cell">
                <div className="k">NFT ID</div>
                <div className="v">
                  <a
                    href={`https://www.mvcscan.com/tx/${d.nftId}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {shortHash(d.nftId)}
                  </a>
                </div>
              </div>
            )}
            <div className="dm-cell">
              <div className="k">Genesis</div>
              <div className="v">{shortHash(listing.genesis)}</div>
            </div>
            <div className="dm-cell">
              <div className="k">Code Hash</div>
              <div className="v">{shortHash(d.codeHash || listing.codeHash)}</div>
            </div>
          </div>

          {trades.filter((t) => t.kind === "sale").length > 0 && (
            <div className="dm-sec">
              <div className="dm-seclabel"><Trans>成交记录</Trans></div>
              {trades
                .filter((t) => t.kind === "sale")
                .slice(0, 10)
                .map((t, i) => {
                  const tcur =
                    (currencies || []).find((c) => c.key === t.currencyKey) ||
                    listing.currency;
                  return (
                    <div className="dm-trade" key={i}>
                      <span className="tt">
                        {t.createdAt
                          ? new Date(Number(t.createdAt)).toLocaleString()
                          : "--"}
                      </span>
                      <PriceTag currency={tcur} amount={t.price} compact />
                      <span className="ta">{shortAddr(t.buyer)}</span>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
