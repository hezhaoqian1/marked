# Marked Deep Evolution Roadmap (`ai-lab/marked-perf-security`)

Updated per **Decisions D5, D6 & D7 (2026-11-27 17:43 +08:00)** — North Star: **1–10 MB Document Throughput EXCEEDS `commonmark.js` AND Approaches/Beats `markdown-it` (in both Node.js & Headless Chromium)** with **0-byte diff across 2,028 differential oracle parses + 8/8 golden SHA-256**, **2053/2053 spec tests green**, **20/20 Ecosystem Extension Compatibility Gate (`test/lab/extensions-compat.test.js`)**, and **0 runtime dependencies**. Every commit is pushed to `github` (`hezhaoqian1/marked`, NEVER upstream, NEVER force push).

---

## Gate 0 — D3 6-Hazard Closure, Split Commits & D6 Qualification Harness (COMPLETE)
- [x] **Commit #1 (`61f021a`)**: `fix: linearize GFM URL autolink and backpedal to O(n)` (`P0-3`, ~628x drop on entities, 4 `recheck` rules SAFE).
- [x] **Commit #2 (`d61313f`)**: `test(lab): add ReDoS scanner, throughput bench, fuzzer, and differential oracle`.
- [x] **Commit #3 (`9e92d8c`)**: `fix: match cloned _backpedal rules and guard empty backpedal result` (Hazard 6).
- [x] **Commit #4 (`93fc9fa`)**: `fix: eliminate cubic HR rescanning and cache list item regexes in Tokenizer.list` (PR #2A `P0-2` split commit).
- [x] **Commit #5 (`31585c2`)**: `fix: eliminate exponential backtracking in Tokenizer.blockquote` (PR #2B `P0-1` split commit).
- [x] **Commit #6 (`308bd2b`)**: `test(lab): add hotpath profiler, commonmark comparison, and D3 6-hazard regressions`.
- [x] **Commit #7 (`914eac5`)**: `test(lab): add ecosystem extension compatibility suite` (`test/lab/extensions-compat.test.js`, 20/20 PASS, 7 ecosystem patterns + 6 lethal fast-path edge cases).
- [x] **Commit #8 (`ceb12c2`)**: `perf: optimize escapeHtmlEntities, splitCells, trimTrailingBlankLines, and Parser/Renderer hot paths` (`src/helpers.ts`, `src/Parser.ts`, `src/Renderer.ts`; red-team APPROVED; 2053/2053 specs + 47/47 lab + 0 lint PASS).
- [x] **Commit #9 (`af14ba6`)**: `test(lab): add D6/D7 bake-off runner, inline ReDoS check, and extension hardening` (`benchmarks/lab/bakeoff.js`, `benchmarks/lab/redos-inline-check.js`, `test/lab/extensions-compat.test.js`; red-team APPROVED; pushed to `github`).
- [x] **Commit #10 (`d9a40b9`)**: `test(lab): add headless Chromium 1-10 MB browser benchmark` (`benchmarks/lab/browser-bench.js`; red-team APPROVED; pushed to `github`).

---

## Unified North-Star Track — Sticky `/y` Cursor Lexer + Char-Code Dispatch + InlineLexer Linearization + Zero-Alloc Throughput (Beat `commonmark.js` on 1–10 MB!)

Strategy: Race **3 parallel worktree Explorers (`workspace: "share"`)** + **Track 1** under the **D6 Hard Qualification Bar** (2053/2053 specs + 2,028/2,028 oracle + `extensions-compat.test.js` + apples-to-apples 1/5/10 MB controlled `--expose-gc` bake-off), then synthesize winners into granular, independently reviewable commits:

### Wave 1 — Parallel Multi-Way Architecture Prototypes (COMPLETE — D8/D9 Bake-Off Resolved)
- **Track 1 (`ceb12c2`)**: Landed zero-alloc `escapeHtmlEntities`, `decodeNumericCharacterReferences`, single-pass `splitCells`, `trimTrailingBlankLines`, `Parser`/`Renderer` hot-path wins.
- **Explorer A / B / C Bake-Off (D8/D9)**: Rejected Explorer C monolith (120 KB bloat, spec drifts, extension bypasses); adopted Explorer B inline linearization backbone + selective clean speedups within D10 gzip cap; cleaned up worktrees.

## Wave 2 — D10 Gzip-Budgeted Surgical Synthesis (COMPLETE — `23,583 B` gz / `13 B` headroom under `23,596 B` cap)
- [x] **Commit #11 (`dd017fe`)**: `test(lab): fix proto ref assertion and CLI guards in redos-inline-check` (pushed to `github`).
- [x] **Commit #12 (`20e15f0`)**: `test(lab): add spec edge-case and live-rules mutation regression guards` (`71,093 B` raw / `21,451 B` gz permanent baseline; pushed to `github`).
- [x] **Commit #13 (`d42db0a`)**: `test(lab): add 1/5/20 KB small-document and cold-start benchmark` (pushed to `github`).
- [x] **Commit #14 (`0c5a244`)**: `fix(inline): linearize P0-4/P0-6/P1-1/P1-2/P1-5 ReDoS and close D12 hazards #1-#4, #7` (`22,992 B` gz; pushed to `github`).
- [x] **Commit #15 (`cf7c314`)**: `fix(blockquote): linearize blockquote scanning via lazy line puller and close D17 audit hazards` (`23,084 B` gz; pushed to `github`).
- [x] **Commit #16 (`7d7facd`)**: `fix(inline): linearize emStrong/del ReDoS (P0-5) and compact delimiter scanners` (`23,575 B` gz; 20/20 inline ReDoS LINEAR).
- [x] **Commit #17 (`5cb8631`)**: `refactor: compact rules, closer hints, and tokenizer helpers (-263 B gzip)` (`23,312 B` gz, `284 B` headroom).
- [x] **Commit #18 (`6c3826c`)**: `fix(block): linearize P1-3/P1-6 lheading ReDoS and add #maskBlocks fast skip` (`23,473 B` gz, `123 B` headroom).
- [x] **Commit #19 (`a776449`)**: `perf: fast-path plain inline spans, inlineText, tab expansion, and Parser.parse` (`23,587 B` gz; 1 MB GFM `1.28×` / CM `1.39×`, cold-start `0.66×`).
- [x] **Commit #20 (`8cbc5ac`)**: `fix(pedantic): linearize all P1-4 lheading closer-bypasses and compact Parser/Renderer/Instance (-4 B gz)` (**`66,891 B` raw `-4,202 B` / `23,583 B` gz `+9.94%`, `13 B` headroom**; 100% ReDoS closure `24/24 LINEAR` & `62/62` scan = `0 SEVERE / 0 QUADRATIC`, 1 MB GFM `1.29×` / CM `1.38×` / prose `1.57×–1.63×` / list `1.43×–1.57×`).
- [x] **Commit #21 (Docs/Oracle Sync)**: Track lab docs (`BASELINE.md`, `DECISIONS.md`, `HOURLY_BRIEF.md`, `MEMORY.md`, `ROADMAP.md`), `AGENTS.md` subagent policy, and sync `AGENTS.md` oracle hash against `baseline-20e15f0` (`differential-oracle` 6/6 PASS / 0/2,028 diffs).
