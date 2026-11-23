# MetaID.market Swap Column — Brand & Design Spec

## 1. Brand Identity (Extracted from `metaid-market-frontend`)
- **Canvas Background**: `#000000` (Pure Obsidian)
- **Primary Accent**: `#d4f66b` (MetaID Electric Lime — used for active nav state, primary CTA button fill with `#000000` text, positive metrics, progress highlights)
- **Elevated Surfaces**: `#111210` / `#161814` / `rgba(25, 27, 24, 0.84)` (from AntD Card token)
- **Hairline Borders**: `rgba(255, 255, 255, 0.08)` default, `rgba(212, 246, 107, 0.28)` active/focus
- **Semantic Status**:
  - Success / Positive: `#d4f66b` / `#4ade80`
  - Warning (Slippage / Price Impact > 2%): `#f59e0b`
  - Danger / Error (Price Impact > 5% / Insufficient Balance): `#f23a3a`
  - Launch Me gradient accent (preserved in top nav): `linear-gradient(90deg, #ff0f57 5%, #ff6224 108%)`
- **Typography**: `HarmonyOS Sans`, `Inter`, `-apple-system`, system sans; numeric telemetry uses `JetBrains Mono` / `SF Mono` / `ui-monospace` with `font-variant-numeric: tabular-nums`.
- **Navigation Structure**: `MetaID Logo` (left) | `Market` · `Inscribe` · `Launch Me` · `Swap` (active `#d4f66b`) | `EN / 中文` + Metalet MVC Wallet pill (right).
- **Embedded Real Assets**:
  - Official MetaID SVG wordmark (`src/assets/logo.svg`, inline SVG)
  - Official MVC / SPACE token icon (`src/assets/mvc.png`, base64 data URI)

## 2. Real Protocol & Pool Data (MVC Mainnet Verified)
- **AMM Model**: MVCSwap Constant-Product ($x \cdot y = k$), 0.25% total swap fee (`0.20%` LP fee + `0.05%` protocol fee when `amountIn >= 2000` raw units).
- **Security Guarantee**: 100% Non-Custodial — browser calls `window.metaidwallet.signTransaction` per input; `swap-service` never touches private keys; whitelist-verified `SwapMain` (`84c4452c…`).
- **Live Mainnet Pool (`SPACE / MVST`)**:
  - Reserves: `191,011 sats` (`0.00191011 SPACE`) ↔ `1,303,955,585` raw (`13.03955585 MVST`, 8 decimals)
  - LP Total Supply: `120,100`
  - Latest Verified Head Tx: `d3fe473604bc7f223d98d0a8f48efbe6484cc6c3556a1c349cc6eea3ae7ec251`
- **Additional Ecosystem Pools (Mocked realistic liquidity for multi-pool UI preview)**:
  - `SPACE / MSP` (`18,450 SPACE` / `1,420,500 MSP`)
  - `SPACE / MC` (`9,120 SPACE` / `458,200 MC`)
  - `SPACE / SHOW` (`4,820 SPACE` / `2,940,000 SHOW`)

## 3. Three Differentiated Directions
1. **`swap-v1-vault-focus.html`** — *Vault Focus (极简聚焦兑换台)*: Centered 480px focal swap/LP console over obsidian canvas with expandable quote drawer and compact bottom LP/Pools strip.
2. **`swap-v2-pro-terminal.html`** — *Pro AMM Terminal (专业做市交易终端)*: Asymmetric 2-column trading desk with interactive AMM $x \cdot y = k$ bonding curve canvas, live pool/tx telemetry table, and sticky right execution dock.
3. **`swap-v3-bento-studio.html`** — *Tactile Bento Studio (模块化看板工作台)*: 12-column Swiss editorial Bento layout pairing an oversized numeric Swap & LP Studio with live Reserve Health, LP Position breakdown, and Non-Custodial Contract Proof cards.
