/* Test-only Playwright harness. Lives outside src; key material is never printed. */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const pwRequire = createRequire(
  "/Users/tusm/Documents/MetaID_Projects/open-agent-connect/package.json",
);
const { chromium } = pwRequire("playwright");
const coreRequire = createRequire(
  "/Users/tusm/Documents/MetaID_Projects/mvcswap-core-mainnet/package.json",
);
const { mvc, signTx, toHex } = coreRequire("mvc-scrypt");

const ROOT =
  "/Users/tusm/Documents/MetaID_Projects/worktrees/metaid-market-frontend-nft";
const SHOTS = "/tmp/nft-ui-shots";
const BASE = process.env.NFT_UI_BASE || "http://127.0.0.1:8000";
const ADMIN_KEY = process.env.NFT_ADMIN_KEY || "";
const TEST_GENESIS = process.env.NFT_E2E_GENESIS || "ec3efc54467bba3c7d4da63aaa7cd899102ded0b";
const keys = {
  A: JSON.parse(
    fs.readFileSync(
      process.env.NFT_E2E_SELLER_KEY_FILE || "",
      "utf8",
    ),
  ),
  B: JSON.parse(
    fs.readFileSync(
      process.env.NFT_E2E_BUYER_KEY_FILE || "",
      "utf8",
    ),
  ),
};
for (const [k, v] of Object.entries(keys)) {
  v.priv = mvc.PrivateKey.fromWIF(v.wif);
  v.addr = v.priv.toAddress().toString();
}
let active = "A";
const finals = [];
const consoleErrors = [];

function keyFor(name) {
  return keys[name];
}
async function signActive(payload) {
  const tr = payload?.transaction || payload || {};
  const key = keyFor(active).priv;
  const tx = new mvc.Transaction(tr.txHex);
  const script = new mvc.Script(tr.scriptHex);
  const sig = signTx(
    tx,
    key,
    script,
    tr.satoshis,
    tr.inputIndex,
    tr.sigtype ?? 0x41,
  );
  return { signature: { sig: toHex(sig), publicKey: toHex(key.publicKey) } };
}

async function makePage(browser, viewport = { width: 1440, height: 1000 }) {
  const page = await browser.newPage({ viewport });
  page.on("console", (msg) => {
    if (msg.type() === "error")
      consoleErrors.push(`${page.url()}: ${msg.text()}`);
  });
  page.on("pageerror", (err) =>
    consoleErrors.push(`${page.url()}: ${err.message}`),
  );
  page.on("response", async (res) => {
    if (!res.url().includes("/api/v1/nft/finalize")) return;
    try {
      const body = await res.json();
      if (body?.data?.status)
        finals.push({
          url: res.url(),
          status: body.data.status,
          action: body.data.action,
          txids: body.data.txids || [],
          broadcasted: body.data.broadcasted,
          error: body.data.error || "",
          at: Date.now(),
        });
    } catch {}
  });
  await page.exposeFunction("__nftGetAddress", () => keyFor(active).addr);
  await page.exposeFunction("__nftGetPublicKey", () =>
    toHex(keyFor(active).priv.publicKey),
  );
  await page.exposeFunction("__nftSignTransaction", signActive);
  await page.addInitScript(() => {
    window.metaidwallet = {
      connect: async () => true,
      getAddress: async () => window.__nftGetAddress(),
      getPublicKey: async () => window.__nftGetPublicKey(),
      signTransaction: async (payload) => window.__nftSignTransaction(payload),
    };
  });
  return page;
}

async function shot(page, name) {
  await page
    .waitForFunction(
      () => {
        const slides = [...document.querySelectorAll(".slide")];
        if (!slides.length) return true;
        return slides.every((slide) => {
          const opacity = Number(getComputedStyle(slide).opacity);
          return slide.classList.contains("on") ? opacity > 0.95 : opacity < 0.05;
        });
      },
      { timeout: 3500 },
    )
    .catch(() => {});
  await page.waitForTimeout(900);
  await page.screenshot({
    path: path.join(SHOTS, `${name}.png`),
    fullPage: true,
  });
  console.log(`screenshot ${name}.png`);
}
async function checkImages(page, label) {
  const broken = await page.$$eval("img", (imgs) =>
    imgs
      .filter((i) => i.src && i.complete && i.naturalWidth === 0)
      .map((i) => i.src),
  );
  if (broken.length)
    consoleErrors.push(
      `${label}: broken images ${broken.slice(0, 5).join(", ")}`,
    );
}
async function waitNftUi(page) {
  await page.waitForSelector(".nft-page", { timeout: 20000 });
  await page
    .waitForLoadState("networkidle", { timeout: 30000 })
    .catch(() => {});
  await page.evaluate(async () => {
    window.scrollTo(0, document.body.scrollHeight);
    await new Promise((r) => setTimeout(r, 500));
    window.scrollTo(0, 0);
  });
  await page
    .waitForLoadState("networkidle", { timeout: 30000 })
    .catch(() => {});
  await page.waitForTimeout(1200);
  const bad = await page.$$eval("img", (imgs) =>
    imgs
      .filter((i) => {
        const r = i.getBoundingClientRect();
        const visible =
          r.width > 0 &&
          r.height > 0 &&
          getComputedStyle(i).visibility !== "hidden";
        return visible && i.src && (!i.complete || i.naturalWidth === 0);
      })
      .map((i) => i.src),
  );
  if (bad.length)
    throw new Error(`unloaded visible images: ${bad.slice(0, 5).join(", ")}`);
}
function lastCompletedSince(marker) {
  return finals
    .slice(marker)
    .find((f) => f.status === "completed" && f.txids?.length);
}
function lastFailureSince(marker) {
  return finals.slice(marker).find((f) => f.status === "failed");
}
async function waitCompletion(marker, timeout = 90000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const done = lastCompletedSince(marker);
    if (done) return done;
    const fail = lastFailureSince(marker);
    if (fail) throw new Error(`finalize failed: ${fail.error}`);
    await new Promise((r) => setTimeout(r, 700));
  }
  throw new Error("timed out waiting for finalize completion");
}
async function closeSuccess(page) {
  const x = page.locator(".nft-sign-modal .ant-modal-close");
  if (await x.count())
    await x
      .first()
      .click()
      .catch(() => {});
}

async function screenshots(browser) {
  const page = await makePage(browser);
  await page.goto(`${BASE}/nft`, { waitUntil: "domcontentloaded" });
  await waitNftUi(page);
  await shot(page, "01-home");
  await checkImages(page, "home");
  for (const [name, genesis] of [
    ["02-album-529cf4", "529cf41a72a1b61fe9c2fb91e7bc05616f9b769c"],
    ["03-album-005d69", "005d69cba8c80e6978157e146f998c21288a9d49"],
    ["04-album-test", TEST_GENESIS],
  ]) {
    await page.goto(`${BASE}/nft/${genesis}`, {
      waitUntil: "domcontentloaded",
    });
    await waitNftUi(page);
    await shot(page, name);
    await checkImages(page, name);
  }
  await page.goto(`${BASE}/nft/529cf41a72a1b61fe9c2fb91e7bc05616f9b769c`, {
    waitUntil: "domcontentloaded",
  });
  await waitNftUi(page);
  const mosaicLoaded = await page.$$eval(
    ".abanner .collage img",
    (imgs) => imgs.filter((i) => i.complete && i.naturalWidth > 0).length,
  );
  if (mosaicLoaded < 8)
    throw new Error(`album mosaic loaded tiles ${mosaicLoaded} < 8`);
  const card = page.locator(".ncard").first();
  if (await card.count()) {
    await card.click();
    await page.waitForSelector(".drawer", { timeout: 8000 }).catch(() => {});
    await shot(page, "05-drawer");
    await page
      .locator(".drawer .dx")
      .click()
      .catch(() => {});
  }
  await page.goto(`${BASE}/nft/${TEST_GENESIS}`, {
    waitUntil: "domcontentloaded",
  });
  await waitNftUi(page);
  await page
    .locator(".tab", { hasText: /我的 NFT|My NFTs/ })
    .first()
    .click()
    .catch(() => {});
  await page.waitForTimeout(1400);
  await shot(page, "06-my-nft");
  const listBtn = page.locator(".ncard .btn-lime").first();
  if (await listBtn.count()) {
    await listBtn.click().catch(() => {});
    await page.waitForTimeout(800);
    await shot(page, "07-list-modal");
    await page
      .locator(".nft-modal .ant-modal-close")
      .click()
      .catch(() => {});
  }
  await page.goto(`${BASE}/nft/admin`, { waitUntil: "domcontentloaded" });
  await waitNftUi(page);
  await page
    .locator(".admin-key input")
    .fill(ADMIN_KEY)
    .catch(() => {});
  await page
    .locator(".admin-key .btn-lime")
    .click()
    .catch(() => {});
  await page.waitForTimeout(1800);
  const sampleImage =
    "https://www.metalet.space/metafile/compress/c0637692232bcdd0342770b4871f2de7f8388c44a105f74ea6aec2bc12feb8b2.png";
  const collectionInputs = page
    .locator(".admin-form")
    .first()
    .locator("input");
  for (const index of [4, 5, 6]) {
    await collectionInputs
      .nth(index)
      .fill(sampleImage)
      .catch(() => {});
  }
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(900);
  const previewCount = await page.locator(".admin-inline-preview").count();
  if (previewCount < 3)
    throw new Error(`admin inline image previews ${previewCount} < 3`);
  await shot(page, "08-admin");
  await page.close();
  const mob = await makePage(browser, { width: 390, height: 844 });
  await mob.goto(`${BASE}/nft/${TEST_GENESIS}`, {
    waitUntil: "domcontentloaded",
  });
  await waitNftUi(mob);
  await shot(mob, "09-mobile-album-390");
  const overflow = await mob.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );
  if (overflow) consoleErrors.push("390px album has horizontal overflow");
  await mob.goto(`${BASE}/nft`, { waitUntil: "domcontentloaded" });
  await waitNftUi(mob);
  await shot(mob, "10-mobile-home-390");
  const homeOverflow = await mob.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );
  if (homeOverflow)
    consoleErrors.push("390px home has horizontal overflow");
  await mob.close();
}

async function listFirstOwned(page, currencySymbol, price) {
  await page.goto(`${BASE}/nft/${TEST_GENESIS}`, {
    waitUntil: "domcontentloaded",
  });
  await waitNftUi(page);
  await page.locator(".tab").nth(1).click();
  await page.waitForTimeout(2200);
  const btn = page.locator(".ncard .btn-lime").first();
  await btn.waitFor({ timeout: 15000 });
  await btn.click();
  await page.waitForSelector(".nft-modal .pricewrap input", { timeout: 8000 });
  if (currencySymbol !== "SPACE")
    await page
      .locator(".nft-modal .segbtn", { hasText: currencySymbol })
      .click();
  await page.locator(".nft-modal .pricewrap input").fill(price);
  const marker = finals.length;
  await page.locator(".nft-modal .btn-lime").last().click();
  const fin = await waitCompletion(marker);
  await closeSuccess(page);
  return fin;
}
async function buyFirstListing(page) {
  await page.goto(`${BASE}/nft/${TEST_GENESIS}`, {
    waitUntil: "domcontentloaded",
  });
  await waitNftUi(page);
  await page.waitForTimeout(16000); // market snapshot refresh
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitNftUi(page);
  await page.locator(".ncard").first().waitFor({ timeout: 20000 });
  await page.locator(".ncard").first().click();
  await page.waitForSelector(".drawer .btn-lime", { timeout: 8000 });
  const marker = finals.length;
  await page.locator(".drawer .btn-lime").click();
  const fin = await waitCompletion(marker, 120000);
  await closeSuccess(page);
  return fin;
}
async function cancelFirstMine(page) {
  await page.goto(`${BASE}/nft/${TEST_GENESIS}`, {
    waitUntil: "domcontentloaded",
  });
  await waitNftUi(page);
  await page.waitForTimeout(16000);
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitNftUi(page);
  await page.locator(".tab").nth(1).click();
  await page.waitForTimeout(2400);
  const marker = finals.length;
  const cancel = page.locator(".ncard .btn-ghost").first();
  await cancel.waitFor({ timeout: 15000 });
  await cancel.click();
  const fin = await waitCompletion(marker, 120000);
  await closeSuccess(page);
  return fin;
}

async function uiRound(browser) {
  const page = await makePage(browser);
  active = "A";
  const listSpace = await listFirstOwned(page, "SPACE", "0.0001");
  console.log("ui list space txids", listSpace.txids.join(","));
  active = "B";
  const buy = await buyFirstListing(page);
  console.log("ui buy txids", buy.txids.join(","));
  const listFt = await listFirstOwned(page, "TMVA", "0.0001");
  console.log("ui list tmva txids", listFt.txids.join(","));
  const cancel = await cancelFirstMine(page);
  console.log("ui cancel txids", cancel.txids.join(","));
  await page.close();
  return { listSpace, buy, listFt, cancel };
}

async function resumeRound(browser) {
  const page = await makePage(browser);
  active = "B";
  const listFt = await listFirstOwned(page, "TMVA", "0.0001");
  console.log("ui list tmva txids", listFt.txids.join(","));
  const cancel = await cancelFirstMine(page);
  console.log("ui cancel txids", cancel.txids.join(","));
  await page.close();
  return { listFt, cancel };
}

const mode = process.argv[2] || "all";
const browser = await chromium.launch({ headless: true });
try {
  fs.mkdirSync(SHOTS, { recursive: true });
  let round = null;
  if (mode === "screens" || mode === "all") await screenshots(browser);
  if (mode === "round" || mode === "all") round = await uiRound(browser);
  if (mode === "resume") round = await resumeRound(browser);
  fs.writeFileSync(
    "/tmp/nft-ui-e2e-result.json",
    JSON.stringify({ finals, round, consoleErrors }, null, 2),
  );
  console.log("consoleErrors", consoleErrors.length);
  if (consoleErrors.length) console.log(consoleErrors.slice(0, 20).join("\n"));
  if (consoleErrors.length) process.exitCode = 2;
} finally {
  await browser.close();
}
