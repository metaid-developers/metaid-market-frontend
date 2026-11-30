import React from "react";
import { Modal } from "antd";
import Trans from "@/components/Trans";
import { NftCurrency, NftListing } from "@/services/nftApi";
import { currencyIcon, mvcTxUrl, rawToDisplay, shortAddr } from "./utils";

const NFT_IMAGE_PLACEHOLDER = `data:image/svg+xml,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
  <rect width="400" height="400" fill="#11160b" />
  <path
    d="M0 100h400M0 200h400M0 300h400M100 0v400M200 0v400M300 0v400"
    stroke="#263118"
    stroke-width="2"
  />
  <rect x="24" y="24" width="52" height="52" fill="#d4f66b" opacity=".16" />
  <rect x="324" y="324" width="52" height="52" fill="#d4f66b" opacity=".16" />
  <text
    x="200"
    y="222"
    text-anchor="middle"
    font-family="monospace"
    font-size="76"
    font-weight="700"
    fill="#d4f66b"
  >
    NFT
  </text>
</svg>`)}`;

export function PriceTag({
  currency,
  amount,
  compact,
}: {
  currency?: Partial<NftCurrency>;
  amount?: string;
  compact?: boolean;
}) {
  return (
    <span className={`ptag ${compact ? "cpt" : ""}`}>
      <img src={currencyIcon(currency)} alt="" />
      <span className="num">
        {rawToDisplay(amount, currency?.decimals ?? 8)}
      </span>
      <span className="sym">{currency?.symbol || "SPACE"}</span>
    </span>
  );
}

export function NftImage({
  src,
  alt,
  className = "",
}: {
  src?: string;
  alt: string;
  className?: string;
}) {
  const normalized = (src || "").replace(
    "https://metalet.space/",
    "https://www.metalet.space/",
  );
  const valid = normalized && !/\/compress\/?$/.test(normalized);
  return (
    <img
      className={`pix ${className}`}
      src={valid ? normalized : NFT_IMAGE_PLACEHOLDER}
      alt={alt}
      loading="lazy"
    />
  );
}

export interface SignProgressState {
  open: boolean;
  title?: string;
  stage?: string;
  step?: number;
  totalSteps?: number;
  signedInputs?: number;
  totalInputs?: number;
  txids?: string[];
  error?: string;
  refundable?: any;
  onRefund?: () => void;
}

export function SignProgressModal({
  state,
  onClose,
}: {
  state: SignProgressState;
  onClose: () => void;
}) {
  const done = state.stage === "done";
  const failed = state.stage === "error" || state.stage === "failed";
  return (
    <Modal
      open={state.open}
      footer={null}
      onCancel={onClose}
      className="nft-sign-modal"
      width={460}
      centered
      getContainer={false}
    >
      <h3>{state.title || <Trans>Sign transaction</Trans>}</h3>
      {!done && !failed && (
        <div className="steps">
          <div
            className={`step ${state.stage === "signing" ? "doing" : "done"}`}
          >
            <span className="st-ic">1</span>
            <div>
              <div className="st-t">
                <Trans>Sign inputs</Trans>
              </div>
              <div className="st-d">
                <Trans>Step</Trans> {state.step || 1}/{state.totalSteps || 1} ·{" "}
                {state.signedInputs || 0}/{state.totalInputs || 0}
              </div>
            </div>
          </div>
          <div
            className={`step ${state.stage === "finalizing" ? "doing" : ""}`}
          >
            <span className="st-ic">2</span>
            <div>
              <div className="st-t">
                <Trans>Build and broadcast</Trans>
              </div>
              <div className="st-d">
                <Trans>
                  Transactions are broadcast together at the final step
                </Trans>
              </div>
            </div>
          </div>
        </div>
      )}
      {done && (
        <div className="mnote success-note">
          <Trans>Completed</Trans>
          <div className="txids">
            {(state.txids || []).map((t) => (
              <a key={t} href={mvcTxUrl(t)} target="_blank" rel="noreferrer">
                {t}
              </a>
            ))}
          </div>
        </div>
      )}
      {failed && (
        <div className="mnote error-note">
          {state.error}
          {state.refundable && state.onRefund && (
            <button className="btn-lime mcta" onClick={state.onRefund}>
              <Trans>退回</Trans>
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}

export function BuyConfirmModal({
  open,
  listing,
  albumName,
  feeText,
  loading,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  listing: NftListing | null;
  albumName?: string;
  feeText: string;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open={open}
      centered
      footer={null}
      onCancel={onCancel}
      width={420}
      className="nft-modal nft-confirm"
      zIndex={1100}
      getContainer={false}
    >
      {listing && (
        <>
          <div className="cf-head">
            <div className="cf-thumb">
              <NftImage
                src={listing.imageUrl}
                alt={listing.name || `#${listing.tokenIndex}`}
              />
            </div>
            <div className="cf-titles">
              <div className="cf-name">
                {listing.name || `#${listing.tokenIndex}`}
              </div>
              <div className="cf-sub">
                {albumName} · #{listing.tokenIndex}
              </div>
            </div>
          </div>
          <div className="cf-rows">
            <div className="cf-row">
              <span className="k">
                <Trans>价格</Trans>
              </span>
              <span className="v">
                <PriceTag currency={listing.currency} amount={listing.price} compact />
              </span>
            </div>
            <div className="cf-row">
              <span className="k">
                {feeText} <Trans>平台费</Trans>
              </span>
              <span className="v">
                <PriceTag currency={listing.currency} amount={listing.buyerFee} compact />
              </span>
            </div>
            <div className="cf-row total">
              <span className="k">
                <Trans>买家支付</Trans>
              </span>
              <span className="v">
                <PriceTag currency={listing.currency} amount={listing.total} />
              </span>
            </div>
            <div className="cf-row">
              <span className="k">
                <Trans>Seller</Trans>
              </span>
              <span className="v addr">{shortAddr(listing.seller)}</span>
            </div>
          </div>
          <div className="cf-foot">
            <button className="btn-ghost" onClick={onCancel}>
              <Trans>取消</Trans>
            </button>
            <button
              className="btn-lime"
              disabled={loading || listing.locked}
              onClick={onConfirm}
            >
              <Trans>确认购买</Trans>
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

