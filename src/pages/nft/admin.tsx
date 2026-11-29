import React, { useCallback, useEffect, useState } from "react";
import { useModel } from "umi";
import { message, Tabs } from "antd";
import Trans from "@/components/Trans";
import {
  adminGet,
  adminPost,
  fetchNftCurrencies,
  NftBanner,
  NftCollection,
  NftCurrency,
} from "@/services/nftApi";
import { NftImage } from "./components";
import { currencyIcon, normalizeAllowed } from "./utils";
import "./index.less";

const emptyCollection: any = {
  codeHash: "",
  genesis: "",
  name: "",
  description: "",
  avatarUrl: "",
  bannerUrl: "",
  bannerMobileUrl: "",
  sortOrder: 0,
  visible: 1,
  allowedCurrencies: "[]",
  supplyOverride: 0,
};
const emptyBanner: any = {
  title: "",
  subtitle: "",
  imageUrl: "",
  mobileImageUrl: "",
  linkUrl: "",
  sortOrder: 0,
  visible: 1,
  startAt: 0,
  endAt: 0,
};
const emptyCurrency: any = {
  key: "",
  symbol: "",
  kind: "ft",
  codeHash: "",
  tokenID: "",
  decimals: 8,
  iconUrl: "",
  enabled: 1,
  sortOrder: 0,
};

export default function NftAdminPage() {
  const { network } = useModel("wallet");
  const [key, setKey] = useState(
    () => sessionStorage.getItem("nftAdminKey") || "",
  );
  const [authed, setAuthed] = useState(false);
  const [tab, setTab] = useState("collections");
  const [collections, setCollections] = useState<any[]>([]);
  const [banners, setBanners] = useState<any[]>([]);
  const [currencies, setCurrencies] = useState<any[]>([]);
  const [colForm, setColForm] = useState<any>(emptyCollection);
  const [bannerForm, setBannerForm] = useState<any>(emptyBanner);
  const [curForm, setCurForm] = useState<any>(emptyCurrency);
  const [probe, setProbe] = useState<any>(null);
  const inlinePreview = (url: string) =>
    url ? <NftImage src={url} className="admin-inline-preview" /> : null;

  const load = useCallback(
    async (k = key) => {
      if (!k) return;
      try {
        const [c, b, u] = await Promise.all([
          adminGet<{ collections: any[] }>(network, "/collections", k),
          adminGet<{ banners: any[] }>(network, "/banners", k),
          adminGet<{ currencies: any[] }>(network, "/currencies", k),
        ]);
        setCollections(c.collections || []);
        setBanners(b.banners || []);
        setCurrencies(u.currencies || []);
        setAuthed(true);
      } catch (e: any) {
        setAuthed(false);
        message.error(e.message);
      }
    },
    [network, key],
  );

  useEffect(() => {
    if (key) load(key);
  }, []);

  const saveKey = () => {
    sessionStorage.setItem("nftAdminKey", key);
    load(key);
  };
  const post = async (path: string, body: any, ok = "saved") => {
    try {
      await adminPost(network, path, key, body);
      message.success(ok);
      await load();
      return true;
    } catch (e: any) {
      message.error(e.message);
      return false;
    }
  };

  if (!authed)
    return (
      <div className="nft-page">
        <div className="container">
          <div className="admin-key">
            <h2>NFT Admin</h2>
            <div className="msub">
              <Trans>Admin key is kept in sessionStorage only</Trans>
            </div>
            <input
              type="password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="Admin key"
            />
            <button className="btn-lime mcta" onClick={saveKey}>
              <Trans>Enter</Trans>
            </button>
          </div>
        </div>
      </div>
    );

  return (
    <div className="nft-page">
      <div className="container">
        <div className="sec-head">
          <h2>NFT Admin</h2>
        </div>
        <Tabs
          activeKey={tab}
          onChange={setTab}
          items={[
            {
              key: "collections",
              label: <Trans>专辑</Trans>,
              children: (
                <>
                  <h3>
                    <Trans>Add / edit collection</Trans>
                  </h3>
                  <div className="admin-form">
                    <label>
                      <Trans>codeHash</Trans>
                      <input
                        className="admin-input"
                        value={colForm.codeHash}
                        onChange={(e) =>
                          setColForm({
                            ...colForm,
                            codeHash: e.target.value.trim(),
                          })
                        }
                      />
                    </label>
                    <label>
                      <Trans>genesis</Trans>
                      <input
                        className="admin-input"
                        value={colForm.genesis}
                        onChange={(e) =>
                          setColForm({
                            ...colForm,
                            genesis: e.target.value.trim(),
                          })
                        }
                      />
                    </label>
                    <label>
                      <Trans>name</Trans>
                      <input
                        className="admin-input"
                        value={colForm.name}
                        onChange={(e) =>
                          setColForm({ ...colForm, name: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      <Trans>sort</Trans>
                      <input
                        className="admin-input"
                        type="number"
                        value={colForm.sortOrder}
                        onChange={(e) =>
                          setColForm({
                            ...colForm,
                            sortOrder: Number(e.target.value),
                          })
                        }
                      />
                    </label>
                    <label>
                      <Trans>avatar URL</Trans>
                      <div className="input-with-preview">
                        <input
                          className="admin-input"
                          value={colForm.avatarUrl}
                          onChange={(e) =>
                            setColForm({
                              ...colForm,
                              avatarUrl: e.target.value,
                            })
                          }
                        />
                        {inlinePreview(colForm.avatarUrl)}
                      </div>
                    </label>
                    <label>
                      <Trans>banner URL</Trans>
                      <div className="input-with-preview">
                        <input
                          className="admin-input"
                          value={colForm.bannerUrl}
                          onChange={(e) =>
                            setColForm({
                              ...colForm,
                              bannerUrl: e.target.value,
                            })
                          }
                        />
                        {inlinePreview(colForm.bannerUrl)}
                      </div>
                    </label>
                    <label>
                      <Trans>mobile banner URL</Trans>
                      <div className="input-with-preview">
                        <input
                          className="admin-input"
                          value={colForm.bannerMobileUrl}
                          onChange={(e) =>
                            setColForm({
                              ...colForm,
                              bannerMobileUrl: e.target.value,
                            })
                          }
                        />
                        {inlinePreview(colForm.bannerMobileUrl)}
                      </div>
                    </label>
                    <label>
                      <Trans>supply override</Trans>
                      <input
                        className="admin-input"
                        type="number"
                        value={colForm.supplyOverride}
                        onChange={(e) =>
                          setColForm({
                            ...colForm,
                            supplyOverride: Number(e.target.value),
                          })
                        }
                      />
                    </label>
                    <label>
                      <Trans>visible</Trans>
                      <select
                        className="admin-input"
                        value={colForm.visible}
                        onChange={(e) =>
                          setColForm({
                            ...colForm,
                            visible: Number(e.target.value),
                          })
                        }
                      >
                        <option value={1}>
                          <Trans>visible</Trans>
                        </option>
                        <option value={0}>
                          <Trans>hidden</Trans>
                        </option>
                      </select>
                    </label>
                    <div className="field-span">
                      <div className="flabel">
                        <Trans>allowed currencies</Trans>
                      </div>
                      <div className="check-grid">
                        {currencies.map((c) => {
                          const selected = normalizeAllowed(
                            colForm.allowedCurrencies,
                          ).includes(c.key);
                          return (
                            <label className="check-currency" key={c.key}>
                              <input
                                type="checkbox"
                                checked={selected}
                                onChange={(e) => {
                                  const cur = normalizeAllowed(
                                    colForm.allowedCurrencies,
                                  );
                                  const next = e.target.checked
                                    ? [...cur, c.key]
                                    : cur.filter((x) => x !== c.key);
                                  setColForm({
                                    ...colForm,
                                    allowedCurrencies: JSON.stringify(next),
                                  });
                                }}
                              />
                              <img src={currencyIcon(c)} alt="" />
                              <span>{c.symbol}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                    <textarea
                      placeholder="description"
                      value={colForm.description}
                      onChange={(e) =>
                        setColForm({ ...colForm, description: e.target.value })
                      }
                    />
                  </div>
                  <div
                    style={{
                      display: "flex",
                      gap: 12,
                      alignItems: "center",
                      flexWrap: "wrap",
                    }}
                  >
                    <button
                      className="btn-ghost"
                      onClick={async () => {
                        try {
                          const p = await adminPost<any>(
                            network,
                            "/collections/probe",
                            key,
                            {
                              codeHash: colForm.codeHash,
                              genesis: colForm.genesis,
                            },
                          );
                          setProbe(p);
                          if (!colForm.name && p.seriesName)
                            setColForm({
                              ...colForm,
                              name: p.seriesName,
                              avatarUrl:
                                colForm.avatarUrl || p.sampleImage || "",
                            });
                        } catch (e: any) {
                          message.error(e.message);
                        }
                      }}
                    >
                      <Trans>Probe prefill</Trans>
                    </button>
                    <button
                      className="btn-lime"
                      onClick={() =>
                        post("/collections/upsert", {
                          ...colForm,
                          visible: Number(colForm.visible),
                        }).then((ok) => ok && setColForm(emptyCollection))
                      }
                    >
                      <Trans>Save collection</Trans>
                    </button>
                  </div>
                  {probe && (
                    <div className="mnote">
                      probe: {probe.sampleName}{" "}
                      {probe.sampleImage && (
                        <img
                          className="mini-preview"
                          src={probe.sampleImage}
                          alt="sample"
                        />
                      )}
                    </div>
                  )}
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>
                          <Trans>专辑</Trans>
                        </th>
                        <th>
                          <Trans>genesis</Trans>
                        </th>
                        <th>
                          <Trans>visible</Trans>
                        </th>
                        <th>
                          <Trans>sort</Trans>
                        </th>
                        <th>
                          <Trans>currencies</Trans>
                        </th>
                        <th>
                          <Trans>actions</Trans>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {collections.map((c) => (
                        <tr key={`${c.codeHash}:${c.genesis}`}>
                          <td>
                            <div
                              style={{
                                display: "flex",
                                gap: 8,
                                alignItems: "center",
                              }}
                            >
                              {c.avatarUrl && <img src={c.avatarUrl} alt="" />}
                              {c.name}
                            </div>
                          </td>
                          <td className="num">{c.genesis}</td>
                          <td>{String(c.visible)}</td>
                          <td>{c.sortOrder}</td>
                          <td>
                            {normalizeAllowed(c.allowedCurrencies)
                              .map(
                                (k) =>
                                  currencies.find((u) => u.key === k)?.symbol ||
                                  k,
                              )
                              .join(", ")}
                          </td>
                          <td className="admin-actions">
                            <button
                              className="btn-ghost"
                              onClick={() =>
                                setColForm({
                                  ...emptyCollection,
                                  ...c,
                                  visible:
                                    c.visible === true ? 1 : Number(c.visible),
                                })
                              }
                            >
                              <Trans>Edit</Trans>
                            </button>
                            <button
                              className="btn-ghost"
                              onClick={() => {
                                if (window.confirm(`Delete ${c.name}?`))
                                  post("/collections/delete", {
                                    codeHash: c.codeHash,
                                    genesis: c.genesis,
                                  });
                              }}
                            >
                              <Trans>Delete</Trans>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              ),
            },
            {
              key: "banners",
              label: <Trans>Banner</Trans>,
              children: (
                <>
                  <div className="admin-form">
                    <label>
                      <Trans>title</Trans>
                      <input
                        className="admin-input"
                        value={bannerForm.title}
                        onChange={(e) =>
                          setBannerForm({
                            ...bannerForm,
                            title: e.target.value,
                          })
                        }
                      />
                    </label>
                    <label>
                      <Trans>subtitle</Trans>
                      <input
                        className="admin-input"
                        value={bannerForm.subtitle}
                        onChange={(e) =>
                          setBannerForm({
                            ...bannerForm,
                            subtitle: e.target.value,
                          })
                        }
                      />
                    </label>
                    <label>
                      <Trans>image URL</Trans>
                      <div className="input-with-preview">
                        <input
                          className="admin-input"
                          value={bannerForm.imageUrl}
                          onChange={(e) =>
                            setBannerForm({
                              ...bannerForm,
                              imageUrl: e.target.value,
                            })
                          }
                        />
                        {inlinePreview(bannerForm.imageUrl)}
                      </div>
                    </label>
                    <label>
                      <Trans>mobile image URL</Trans>
                      <div className="input-with-preview">
                        <input
                          className="admin-input"
                          value={bannerForm.mobileImageUrl}
                          onChange={(e) =>
                            setBannerForm({
                              ...bannerForm,
                              mobileImageUrl: e.target.value,
                            })
                          }
                        />
                        {inlinePreview(bannerForm.mobileImageUrl)}
                      </div>
                    </label>
                    <label>
                      <Trans>link URL</Trans>
                      <input
                        className="admin-input"
                        value={bannerForm.linkUrl}
                        onChange={(e) =>
                          setBannerForm({
                            ...bannerForm,
                            linkUrl: e.target.value,
                          })
                        }
                      />
                    </label>
                    <label>
                      <Trans>sort</Trans>
                      <input
                        className="admin-input"
                        type="number"
                        value={bannerForm.sortOrder}
                        onChange={(e) =>
                          setBannerForm({
                            ...bannerForm,
                            sortOrder: Number(e.target.value),
                          })
                        }
                      />
                    </label>
                    <label>
                      <Trans>visible</Trans>
                      <select
                        className="admin-input"
                        value={bannerForm.visible}
                        onChange={(e) =>
                          setBannerForm({
                            ...bannerForm,
                            visible: Number(e.target.value),
                          })
                        }
                      >
                        <option value={1}>
                          <Trans>visible</Trans>
                        </option>
                        <option value={0}>
                          <Trans>hidden</Trans>
                        </option>
                      </select>
                    </label>
                    <label>
                      <Trans>startAt ms</Trans>
                      <input
                        className="admin-input"
                        type="number"
                        value={bannerForm.startAt}
                        onChange={(e) =>
                          setBannerForm({
                            ...bannerForm,
                            startAt: Number(e.target.value),
                          })
                        }
                      />
                    </label>
                    <label>
                      <Trans>endAt ms</Trans>
                      <input
                        className="admin-input"
                        type="number"
                        value={bannerForm.endAt}
                        onChange={(e) =>
                          setBannerForm({
                            ...bannerForm,
                            endAt: Number(e.target.value),
                          })
                        }
                      />
                    </label>
                  </div>
                  <button
                    className="btn-lime"
                    onClick={() =>
                      post("/banners/upsert", bannerForm).then(
                        (ok) => ok && setBannerForm(emptyBanner),
                      )
                    }
                  >
                    <Trans>Save banner</Trans>
                  </button>
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>
                          <Trans>banner</Trans>
                        </th>
                        <th>
                          <Trans>window</Trans>
                        </th>
                        <th>
                          <Trans>visible</Trans>
                        </th>
                        <th>
                          <Trans>sort</Trans>
                        </th>
                        <th>
                          <Trans>actions</Trans>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {banners.map((b) => (
                        <tr key={b.id}>
                          <td>
                            <div
                              style={{
                                display: "flex",
                                gap: 8,
                                alignItems: "center",
                              }}
                            >
                              {b.imageUrl && <img src={b.imageUrl} alt="" />}
                              {b.title}
                            </div>
                          </td>
                          <td className="num">
                            {b.startAt}–{b.endAt}
                          </td>
                          <td>{String(b.visible)}</td>
                          <td>{b.sortOrder}</td>
                          <td className="admin-actions">
                            <button
                              className="btn-ghost"
                              onClick={() =>
                                setBannerForm({ ...emptyBanner, ...b })
                              }
                            >
                              <Trans>Edit</Trans>
                            </button>
                            <button
                              className="btn-ghost"
                              onClick={() => {
                                if (window.confirm(`Delete banner ${b.title}?`))
                                  post("/banners/delete", { id: b.id });
                              }}
                            >
                              <Trans>Delete</Trans>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              ),
            },
            {
              key: "currencies",
              label: <Trans>币种</Trans>,
              children: (
                <>
                  <div className="admin-form">
                    <label>
                      <Trans>key</Trans>
                      <input
                        className="admin-input"
                        value={curForm.key}
                        onChange={(e) =>
                          setCurForm({ ...curForm, key: e.target.value.trim() })
                        }
                        placeholder="SPACE or codeHash:tokenID"
                      />
                    </label>
                    <label>
                      <Trans>symbol</Trans>
                      <input
                        className="admin-input"
                        value={curForm.symbol}
                        onChange={(e) =>
                          setCurForm({ ...curForm, symbol: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      <Trans>kind</Trans>
                      <select
                        className="admin-input"
                        value={curForm.kind}
                        onChange={(e) =>
                          setCurForm({ ...curForm, kind: e.target.value })
                        }
                      >
                        <option value="space">space</option>
                        <option value="ft">ft</option>
                      </select>
                    </label>
                    <label>
                      <Trans>decimals</Trans>
                      <input
                        className="admin-input"
                        type="number"
                        value={curForm.decimals}
                        onChange={(e) =>
                          setCurForm({
                            ...curForm,
                            decimals: Number(e.target.value),
                          })
                        }
                      />
                    </label>
                    <label>
                      <Trans>codeHash</Trans>
                      <input
                        className="admin-input"
                        value={curForm.codeHash}
                        onChange={(e) =>
                          setCurForm({
                            ...curForm,
                            codeHash: e.target.value.trim(),
                          })
                        }
                      />
                    </label>
                    <label>
                      <Trans>tokenID</Trans>
                      <input
                        className="admin-input"
                        value={curForm.tokenID || curForm.tokenId || ""}
                        onChange={(e) =>
                          setCurForm({
                            ...curForm,
                            tokenID: e.target.value.trim(),
                          })
                        }
                      />
                    </label>
                    <label>
                      <Trans>icon URL</Trans>
                      <input
                        className="admin-input"
                        value={curForm.iconUrl}
                        onChange={(e) =>
                          setCurForm({ ...curForm, iconUrl: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      <Trans>sort</Trans>
                      <input
                        className="admin-input"
                        type="number"
                        value={curForm.sortOrder}
                        onChange={(e) =>
                          setCurForm({
                            ...curForm,
                            sortOrder: Number(e.target.value),
                          })
                        }
                      />
                    </label>
                    <label>
                      <Trans>enabled</Trans>
                      <select
                        className="admin-input"
                        value={curForm.enabled}
                        onChange={(e) =>
                          setCurForm({
                            ...curForm,
                            enabled: Number(e.target.value),
                          })
                        }
                      >
                        <option value={1}>
                          <Trans>enabled</Trans>
                        </option>
                        <option value={0}>
                          <Trans>disabled</Trans>
                        </option>
                      </select>
                    </label>
                  </div>
                  <button
                    className="btn-lime"
                    onClick={() =>
                      post("/currencies/upsert", {
                        ...curForm,
                        tokenId: curForm.tokenID || curForm.tokenId || "",
                      }).then((ok) => ok && setCurForm(emptyCurrency))
                    }
                  >
                    <Trans>Save currency</Trans>
                  </button>
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>
                          <Trans>currency</Trans>
                        </th>
                        <th>
                          <Trans>key</Trans>
                        </th>
                        <th>
                          <Trans>decimals</Trans>
                        </th>
                        <th>
                          <Trans>enabled</Trans>
                        </th>
                        <th>
                          <Trans>actions</Trans>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {currencies.map((c) => (
                        <tr key={c.key}>
                          <td>
                            <div
                              style={{
                                display: "flex",
                                gap: 8,
                                alignItems: "center",
                              }}
                            >
                              <img src={currencyIcon(c)} alt="" />
                              {c.symbol}
                            </div>
                          </td>
                          <td className="num">{c.key}</td>
                          <td>{c.decimals}</td>
                          <td>{String(c.enabled)}</td>
                          <td className="admin-actions">
                            <button
                              className="btn-ghost"
                              onClick={() =>
                                setCurForm({
                                  ...emptyCurrency,
                                  ...c,
                                  tokenID: c.tokenID || c.tokenId || "",
                                })
                              }
                            >
                              <Trans>Edit</Trans>
                            </button>
                            {c.key !== "SPACE" && (
                              <button
                                className="btn-ghost"
                                onClick={() => {
                                  if (window.confirm(`Delete ${c.symbol}?`))
                                    post("/currencies/delete", { key: c.key });
                                }}
                              >
                                <Trans>Delete</Trans>
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}
