import React from "react";
import { Modal } from "antd";
import {
  CheckOutlined,
  CloseCircleOutlined,
  LoadingOutlined,
  LockOutlined,
} from "@ant-design/icons";
import Trans from "@/components/Trans";
import { formatOrderbookError, getMvcExplorerTxUrl, shortHash } from "../utils";

export interface BookSignModalState {
  open: boolean;
  title: string;
  summary: string;
  hasSoftLock: boolean;
  lockSecondsLeft: number;
  stage: "preparing" | "signing" | "finalizing" | "done" | "error";
  currentStep: number;
  totalSteps: number;
  signedInputs: number;
  totalInputsInStep: number;
  txids: string[];
  error?: string;
}

interface SignModalProps {
  state: BookSignModalState;
  network: API.Network;
  onClose: () => void;
}

export const BookSignModal: React.FC<SignModalProps> = ({
  state,
  network,
  onClose,
}) => {
  const isBusy =
    state.stage === "preparing" ||
    state.stage === "signing" ||
    state.stage === "finalizing";

  const stepStatus = (idx: 1 | 2 | 3) => {
    if (state.stage === "done") return "done";
    if (state.stage === "error") {
      if (idx === 1 && state.signedInputs > 0) return "done";
      return idx === 1 ? "error" : "pending";
    }
    if (idx === 1) {
      return state.stage === "preparing" || state.stage === "signing"
        ? "active"
        : "done";
    }
    if (idx === 2) {
      if (state.stage === "finalizing") return "active";
      return "pending";
    }
    return "pending";
  };

  const renderIcon = (status: string, n: number) => {
    if (status === "done") return <CheckOutlined />;
    if (status === "active") return <LoadingOutlined />;
    if (status === "error") return <CloseCircleOutlined />;
    return n;
  };

  const s1 = stepStatus(1);
  const s2 = stepStatus(2);
  const s3 = stepStatus(3);

  return (
    <Modal
      open={state.open}
      footer={null}
      centered
      closable={!isBusy}
      maskClosable={!isBusy}
      onCancel={onClose}
      width={472}
      className="bookSignModal"
      title={null}
    >
      <div className="bookModalInner">
        <div className="bookModalHead">
          <div className="bookModalTitle">{state.title}</div>
          {!isBusy && (
            <button
              type="button"
              className="bookModalClose"
              onClick={onClose}
              aria-label="Close"
            >
              ×
            </button>
          )}
        </div>

        <div className="bookModalSummary">{state.summary}</div>

        {state.hasSoftLock && state.stage !== "done" && (
          <div className="bookLockBar">
            <span>
              <LockOutlined style={{ marginRight: 6 }} />
              <Trans>Redis Soft-Lock protecting target UTXOs</Trans>
            </span>
            <strong>{state.lockSecondsLeft}s</strong>
          </div>
        )}

        <div className={`bookStepRow ${s1}`}>
          <div className="bookStepNum">{renderIcon(s1, 1)}</div>
          <div className="bookStepBody">
            <div className="bookStepTitle">
              <Trans>Prepare Draft &amp; Local Metalet Sign</Trans>
              {state.totalSteps > 1 && (
                <span className="bookStepBadge">
                  Step {Math.min(state.currentStep + 1, state.totalSteps)}/
                  {state.totalSteps}
                </span>
              )}
            </div>
            <div className="bookStepSub">
              {state.stage === "signing" && state.totalInputsInStep > 0
                ? `window.metaidwallet.signTransaction (${state.signedInputs}/${state.totalInputsInStep})`
                : "window.metaidwallet.signTransaction · Zero private key exposure"}
            </div>
          </div>
        </div>

        <div className={`bookStepRow ${s2}`}>
          <div className="bookStepNum">{renderIcon(s2, 2)}</div>
          <div className="bookStepBody">
            <div className="bookStepTitle">
              <Trans>MVC v10 Txid &amp; Local sCrypt .verify()</Trans>
            </div>
            <div className="bookStepSub">
              POST /api/v1/orderbook/submit · OrderAskV2 / OrderBidV2
            </div>
          </div>
        </div>

        <div className={`bookStepRow ${s3}`}>
          <div className="bookStepNum">{renderIcon(s3, 3)}</div>
          <div className="bookStepBody">
            <div className="bookStepTitle">
              <Trans>0-conf Broadcast &amp; Optimistic Book Sync</Trans>
            </div>
            <div className="bookStepSub">
              Higun /orderbook/events · Instant WebSocket depth update
            </div>
          </div>
        </div>

        {state.stage === "done" && state.txids.length > 0 && (
          <div className="bookModalTxBox">
            <div className="bookModalTxTitle">
              <CheckOutlined style={{ marginRight: 6 }} />
              <Trans>Broadcasted to MVC (0-conf)</Trans>
            </div>
            {state.txids.map((txid) => (
              <a
                key={txid}
                href={getMvcExplorerTxUrl(txid, network)}
                target="_blank"
                rel="noreferrer"
                className="bookModalTxLink"
              >
                {shortHash(txid, 14, 12)} ↗
              </a>
            ))}
          </div>
        )}

        {state.stage === "error" && state.error && (() => {
          const parsed = formatOrderbookError(state.error);
          return (
            <div className="bookModalErrBox">
              <div className="bookModalErrSummary">{parsed.summary}</div>
              {parsed.detail && parsed.detail !== parsed.summary && (
                <div className="bookModalErrDetail">{parsed.detail}</div>
              )}
            </div>
          );
        })()}

        <div className="bookModalFooter">
          <button
            type="button"
            className="bookModalBtn"
            disabled={isBusy}
            onClick={onClose}
          >
            {isBusy ? (
              <Trans>Waiting for Metalet...</Trans>
            ) : state.stage === "done" ? (
              <Trans>Done</Trans>
            ) : (
              <Trans>Close</Trans>
            )}
          </button>
        </div>
      </div>
    </Modal>
  );
};
