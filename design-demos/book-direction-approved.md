# Approved Frontend Direction — MetaID.market Book Column

- **Selected Direction**: Direction 2 — **Tactile Bento Book** (`design-demos/book-v2-bento-book.html`)
- **Approved by**: User via Frontend Prototype Gate
- **Design System**:
  - Pure obsidian `#000000` canvas, warm graphite tactile cards (`#10120f` / `#161914` with subtle `1px` top bevel `rgba(255,255,255,0.11)`), `#d4f66b` electric lime primary accent (Buy / active states), `#f25555` coral red (Sell / Ask)
  - Top horizontal **Pair Strip** (4-up Bento cards showing pair icons, spot price, 24H change, active UTXO count)
  - 12-column responsive Tactile Bento grid:
    - Left 3 cols: **L2 Aggregated Order Book** (precision selector, Ask/Bid depth bars with UTXO count `×N`, mid-price spread banner, click-to-fill price) + **Live 0-conf Fills** card
    - Center 5 cols: **Chart & Depth Studio** (K-Line / Depth toggle, timeframe pills, 4-metric KPI strip) + **My Active Orders & Partial Fill Tracker** (UTXO chain progress bar, `0-conf` indicator, direct Cancel button)
    - Right 4 cols: **Tactile Execution Studio** (`Limit · Maker 0%` / `Market · Router Sweep`, Buy/Sell segmented control with lime/coral glow, oversized numeric wells, BBO quick fill, percentage pills) + **Smart Order Router & Contract Verification** card (`OrderAskV2: 2704a807…`, `OrderBidV2: fdf3bc81…`)
  - **Metalet 2-Step Non-Custodial Signing Modal** wired to `/api/v1/orderbook/{place,take,cancel}/{prepare,submit}` and `/api/v1/orderbook/ws`, with 25s Redis Soft-Lock countdown and MVC v10 multi-step signing loop.
