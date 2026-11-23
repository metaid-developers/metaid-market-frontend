# Approved Frontend Direction — MetaID.market Swap Column

- **Selected Direction**: Direction 3 — **Tactile Bento Studio** (`swap-v3-bento-studio.html`)
- **Approved by**: User via Frontend Prototype Gate
- **Design System**:
  - Pure obsidian `#000000` canvas, warm graphite tactile cards (`#10120f` / `#161914` with subtle top bevel `rgba(255,255,255,0.11)`), `#d4f66b` electric lime primary accent & active states
  - Top horizontal Pool Switcher Strip (`SPACE / Token` cards with APR, spot rate, TVL)
  - 12-column asymmetric Bento grid (responsive down to single-column mobile):
    - Left 7 cols: Tactile Swap & Liquidity Studio (`Swap` | `Add Liquidity` | `Remove Liquidity`, slippage chips `0.1% / 0.5% / 1.0%`, oversized tabular numeric inputs, direction flip lever, 4-metric preview bar, full-width `#d4f66b` CTA)
    - Right 5 cols: Stacked insight cards — Lime-tinted **Your LP Position** (with direct `+ Add Liquidity` / `- Remove LP` triggers), **Pool Reserve Health** (50/50 bar + R1/R2 reserves + fee split + volume), and **On-Chain Proof & Activity** (`SwapMain` whitelist badge + recent txs)
  - Multi-step **Metalet Non-Custodial Signing Modal** wired to `/api/v1/swap/session/start`, `window.metaidwallet.signTransaction`, and `/api/v1/swap/session/:id/sign`
