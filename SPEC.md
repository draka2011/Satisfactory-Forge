# Multi-Mod Satisfactory Factory Modeler & Flow Simulator (`ModelerPlus`)

## Architecture Overview
- **100% Client-Side Static Web App** (Vite + React 18 + TypeScript + Tailwind CSS + Zustand + `@xyflow/react` + HiGHS WASM in a Web Worker).
- **Zero Mod-Specific Branching in UI:** Vanilla 1.2, Satisfactory Plus (`sf_plus`), Platform Expansion Program (`pep`), and FantisFactory (`fantisfactory`) are normalized at build/ETL time into `public/profiles/{vanilla,sf_plus,pep,fantisfactory}/profile.json` adhering to `ModProfile`.
- **Headless Solver Pipeline (`src/solver/`):**
  1. Sub-Graph Flattening (preserving node/edge IDs and macro-node boundary ports)
  2. Tarjan SCC Decomposition
  3. HiGHS WASM (`float64`) Steady-State Max-Flow LP (overclocking, Somersloops `2x` output / `(1 + ratio)^2` power, variable power, power/boiler generation)
  4. Bounded Iterative Max-Min Splitter Fairness Pass (max 16 iterations)
  5. Deadlock & Bottleneck Diagnostics (`STARVED_INPUT`, `BACKED_UP_BYPRODUCT`, `CYCLIC_DEADLOCK`, `BELT_PIPE_EXCEEDED`) with 1-click fix metadata (`INSERT_PRIORITY_MERGER`, `INSERT_OVERFLOW_SINK`)
  6. Continued-Fraction Rational Snapping (`maxDen <= 1000`, `eps = 1e-7`)
- **Decoupled Auto-Expand Wizard (`src/wizard/`):** Stateless recipe-selection LP + Dagre auto-layout generating wired nodes or a collapsed Sub-Graph onto the live canvas.
