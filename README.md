# Satisfactory Forge

A 100% client-side, multi-mod **Satisfactory 1.2+ Factory Modeler & Flow Simulator** built with React, TypeScript, XYFlow, Zustand, and HiGHS WASM running in a dedicated Web Worker.

**Live App:** https://drakkhis.github.io/Satisfactory-Forge/

## Supported Mod Profiles
Switch instantaneously between standalone mod profiles with zero UI branching (all recipes, machines, boilers, themes, logistics tiers, and bilingual aliases are normalized into a unified `ModProfile` schema at ETL time):

- **Vanilla 1.2** — Base Satisfactory 1.2 (`152` items, `22` machines, `282` recipes)
- **Satisfactory Plus (`SF+`)** — Standalone Satisfactory Plus (`342` items, `34` machines, `578` recipes)
- **PEP (Platform Expansion Program)** — Standalone PEP 1.1.5 (`165` items, `21` machines, `296` recipes)
- **FantisFactory** — Standalone FantisFactory with bilingual `[Vanilla]` search aliases and Steam/Mithril/Arcane Boilers (`157` items, `24` machines, `318` recipes)

## Key Features
- **HiGHS WASM Flow Simulator (Web Worker):** Tarjan SCC decomposition, overclocking, Somersloop `2×` output / `4×` power scaling, variable MW ranges, power/boiler ledgers, and bounded iterative max-min splitter fairness.
- **Deadlock Inspector ("Why Is It Zero?"):** Detects cyclic loopback deadlocks (e.g. Alumina water loopback >50%), backed-up multi-output byproducts, starved inputs, and belt/pipe throughput overloads with **1-click Priority Merger / Overflow Sink fixes**.
- **First-Class Sub-Graphs (Outposts):** Group nodes into nested Sub-Graphs, double-click to drill down with breadcrumb navigation, and view rolled-up boundary rates, MW, and health on collapsed macro-nodes.
- **Auto-Expand Production Chain Wizard:** Stateless LP recipe-selection planner + Dagre auto-layout that drops fully wired chains (or wrapped Outpost Sub-Graphs) directly onto the canvas.
- **JSON Save/Load & Undo/Redo:** Portable factory documents tagged with `profileId` and schema version.

## Development
```bash
npm install
npm run dev      # Start local dev server
npm test         # Run all Vitest schema, solver, store, and E2E tests
npm run build    # Type-check and build static site into dist/
npm run etl      # Rebuild public/profiles/*/profile.json from local mod datasets
```
