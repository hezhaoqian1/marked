# Marked Lab — Agent Architecture, Handoff Archive & Working Memory

## Branch & Operating Rules (D1–D19 + `SUBAGENT_POLICY.md`)
- **Branch**: `ai-lab/marked-perf-security` (branched off `master` @ `393e1dc`, synced to `github` = `https://github.com/hezhaoqian1/marked.git`).
- **Heartbeat Task (D18)**: `bd209d96-b6c4-4587-a6a5-46e0c5c5541a/task-5682` (`*/15 * * * *`, `IsDaemon: true`; rebuilt after 16:53 server restart). Keep long-lived; if nothing requires action on heartbeat, end the turn immediately with ZERO tool calls and NO progress recap (`HEARTBEAT_OK`). Update `HOURLY_BRIEF.md` ONLY on new commits, milestones, or decisions.
- **Subagent Policy (`D:\oss-labs\SUBAGENT_POLICY.md`, Effective 2026-11-29)**:
  - **One long-lived session per role, reused across commits — DO NOT rotate by time or per milestone!**
  - Only rotate a role session in 3 cases: (1) context pressure/compaction/forgetting prior interfaces, (2) stuck for 2 consecutive rounds with zero verifiable output, (3) role completely switches track. Before rotating, write a concise handoff note in `MEMORY.md` (done w/ commit hashes, undone w/ paths, pitfalls, next steps, repro commands).
  - **Active Long-Lived Role Sessions**:
    - **Pre-Commit Auditor (`research`, read-only)**: `880cf4fd-56f8-4c1e-a43b-214d8b6a7f29` (deep context on `src/Lexer.ts`, `src/Tokenizer.ts`, `src/Parser.ts`, `src/Renderer.ts`, `src/Instance.ts`, `src/rules.ts`, `src/helpers.ts`; `VERDICT: APPROVE` on Commits #20–#31, #35 `dfb7ee8`, #37 `2365349`, #39 `45cf59e`, #41 `2fa0493`, #43 `72f412c`, #45 `7827e1b`, #47 `939852f`, #49 `e4648c6`, #51 `ac71291`, and #53 `eea056a`). Reuse via `send_message` for pre-commit diff audits!
    - **Retrospective Quality Auditor (`research`, read-only)**: `3efd4cc2-0b78-4727-a995-4d38f292acb8` (performed full retrospective audit of `8cbc5ac`..`d6764cc`, identified 10 genuine bugs across ReDoS/O(n²), Spec, Extension/API, and Bundle budget, and verified all 10 closed with `VERDICT: APPROVE` on `b498402`). Reuse via `send_message` for periodic quality audits!
- **Pre-Commit & Push Gate (D7 / D10 / D11 / D13 / D18)**:
  - Hard D10/D15 bundle ceiling: `lib/marked.esm.js` gzipped MUST NOT exceed **`23,596 B`** (`<= +10.0%` over `21,451 B` baseline at `20e15f0`). Current HEAD `eea056a` sits at **`23,585 B` gz (`+11 B` headroom)**, raw **`62,625 B`** (`-8,468 B` vs baseline).
  - Every `src/` commit requires: (1) full serialized gate (`npm.cmd run build` + specs 2053/2053 + unit 275/276 + all lab suites + umd/cjs/types/lint), (2) D13 3-metric benchmark (`realistic-1mb` interleaved + `small-doc-bench.js` 1/5/20 KB + 5-proc cold-start vs `scratch\baseline-20e15f0`), (3) read-only auditor explicit `VERDICT: APPROVE`.
  - Commit WITHOUT `--no-verify`, then push to `github` (`ai-lab/marked-perf-security`). **NEVER force push** and **NEVER push to `origin` (`markedjs/marked`)**.
- **Windows & D1 Resource Rules**:
  - PowerShell 5.1 blocks `npm.ps1` -> always use `npm.cmd`, `npx.cmd`, `node`; use `;` + `$LASTEXITCODE` (not `&&`).
  - Cap Node test runner concurrency at `--test-concurrency=1` or `2`; serialize heavy builds/tests/benchmarks.

---

## Retired Legacy Subagents (Final Handoff Archive — Do NOT Reuse)

| Legacy Slot | Agent Type | Conversation ID | Final State & Work Handed Off |
| :--- | :--- | :--- | :--- |
| Slot 1 | `marked-core-agent` | `ac081a2f-b0aa-4480-b5a8-d850e840d222` | Completed Commits #1–#15 (`cf7c314`); stopped on HTTP 429. Retired. |
| Slot 2 | `marked-fuzz-bench-agent` | `a0231064-27eb-429c-aa46-38e5dc91669d` | Completed all lab test & benchmark harnesses through Commit #15. Idle, retired. |
| Slot 3 | `reviewer-agent` | `4af1a646-0ad2-4637-b715-b5137bc3119c` | Audited Commits #1–#15 (D12 & D17 audits). Idle, retired. |
| Exp A/B/C | `marked-core-agent` (`share`) | `f735f464`, `0e33a691`, `8399f446` | Completed D6/D7 bake-offs; killed & worktrees cleaned up. |
| Ephemeral #16–#19 | `DeepCoder` / `research` | `fee33959`, `e2d546c9`, `ec65ac38`, `5bb6c4e4`, `6fde96e5`, `1d3c0d4d` | Pre-`SUBAGENT_POLICY.md` single-commit workers/auditors through Commit #19 (`a776449`). Superseded by long-lived Auditor `880cf4fd`. |

---

## Architecture Notes & Key Invariants
- `lib/`, `public/`, `man/marked.1`, `vuln.js` are in `.gitignore`. Never edit `lib/` directly; always run `npm.cmd run build:esbuild` (or `npm.cmd run build`) before running tests.
- Permanent baseline bundle for D11/D13 comparisons: `C:\Users\hezha\.gemini\antigravity-cli\brain\bd209d96-b6c4-4587-a6a5-46e0c5c5541a\scratch\baseline-20e15f0\lib\marked.esm.js` (`71,093 B` raw / `21,451 B` gz).
- `esbuild.config.js` banner + sourcemap adds `~+307 B` raw / `~+290 B` gz over bare `esbuild.build()`; always verify final gzip directly on `lib/marked.esm.js` built by `npm.cmd run build`.
- Immutable `orig*` rule snapshots in `src/rules.ts` allow esbuild identifier minification and guarantee live in-place `rules.*` mutations never get bypassed.
- `SETEXT_RE` in `src/Lexer.ts` MUST use `.` (`/.\n {0,3}(?:=+|-+)[ \t]*(?:\n|$)/g`, NOT `[^\n]`) so its first char is disjoint from `getLhSep(r)` (`[\r\u2028\u2029]|\n(?=...)`), making `nextBlank === nextSetext` impossible on `\r`/`\u2028`/`\u2029`.
- In `src/Lexer.ts` `inlineTokens`, `st.emSkip = 0` MUST run right before `t.emStrong` inside `IS_TOK` AND `emSkip` consumption MUST guard `(firstCode === 42 || firstCode === 95)` so nested `outputLink` bailouts and `t.url` matches never leak `st.emSkip`.
- `differential-oracle.test.js` note: `AGENTS.md` (`Subagent Policy 2026-11-29`, +2 lines) oracle hash in `test/lab/oracle-hashes.json` was synced directly against `baseline-20e15f0` (`13261 B`, `eea8d4975c5d250df13471cc8c2ed0cb427aea228d373f9fe797a7a00fb50d1e`, verified 0-byte diff vs current `lib/marked.esm.js`); `differential-oracle.test.js` passes **6/6 (0/2,028 oracle diffs)**.

---

## Next Checklist (Post-ReDoS Closure)

**Current Status (`2026-11-29 18:29 +08:00`)**:
- **Theme #1 (ReDoS) 100% CLOSED** (`P0-1..P0-6` + `P1-1..P1-6` incl. all 18 Pedantic `P1-4` closer-bypasses; `redos-inline-check` 24/24 LINEAR, `redos-scan` 62/62 = `0 SEVERE, 0 QUADRATIC`, `redos-regression` 26/26 PASS).
- **Retrospective Quality Audit #1 — 10/10 Findings Fixed & COMMITTED (`b498402`, #33)**:
  - Audited `8cbc5ac`..`d6764cc` via independent read-only subagent `3efd4cc2-0b78-4727-a995-4d38f292acb8`; reproduced and closed all 10 actionable bugs, verified with `VERDICT: APPROVE`.
- **User-Perceptible Edge-Case Theme (Rounds 1–14 Landed)**:
  - **Round 1 COMMITTED (`8a9ea36`, #25)**: Inline HTML tags/comments/CDATA/PIs/declarations and autolinks take precedence over link/image label brackets (`[`, `]`, `` ` ``) and `\[`/`\]` escapes (CommonMark §6.3/§6.4/§6.6/§6.7).
  - **Round 2 COMMITTED (`598b09f`, #27)**: Single-pass backslash-escape + numeric character reference (`&#...;` / `&#x...;`) decoding in link/image `href`/`title`, link reference definitions (`def`), and fenced code info strings (`fences`).
  - **Round 3 COMMITTED (`687ca64`, #29)**: GFM §6.9 extended `www.` autolink preceding-boundary enforcement after `text`/`escape` tokens.
  - **Round 4 COMMITTED (`d6764cc`, #31)**: CommonMark §4.7 / §6.3 blank-line rejection in link reference definition titles (`"..."`, `'...'`, `(...)`), link labels (`_blockLabel`), and `parseInline` link titles.
  - **Round 5 COMMITTED (`dfb7ee8`, #35)**: GFM §4.10 full tab (`\t`) support in table delimiter rows, alignment cells, setext-interrupting table headers, and tab-only/mixed blank-line termination.
  - **Round 6 COMMITTED (`2365349`, #37)**: CommonMark 0.31.2 §4.7 full tab (`\t`) support in link reference definitions (`def`, `-4 B` gz).
  - **Round 7 COMMITTED (`45cf59e`, #39)**: GFM §6.9 extended URL protocol preceding-boundary enforcement (`sftp://` / `tftp://` / `foohttp://` corruption fix, unifying `urlStart` in `src/rules.ts:555-565`).
  - **Round 8 COMMITTED (`2fa0493`, #41)**: CommonMark §6.2 / GFM §6.5 full astral Unicode surrogate-pair `prevChar` via `lastCodePoint(raw, raw.length)` in `src/Lexer.ts:700` (`-7 B` gz).
  - **Round 9 COMMITTED (`72f412c`, #43)**: CommonMark §6.3 / RFC 3986 bare percent `%` encoding in `cleanUrl` via `other.percentDecode: /%25(?=[a-fA-F0-9]{2})/g` (`src/rules.ts:106`, 1 line).
  - **Round 10 COMMITTED (`7827e1b`, #45)**: CommonMark 0.31.2 §4.6 HTML Block Type 7 single-line closing tag boundary (`src/rules.ts:196`, 1 line `\\s*` -> `[ \\t]*`).
  - **Round 11 COMMITTED (`939852f`, #47)**: CommonMark 0.31.2 §4.6 case-insensitive, multi-line, and EOF HTML block (Types 1–6) interruption unified via `_htmlInterruptCore` (`-36 B` gz).
  - **Round 12 COMMITTED (`e4648c6`, #49)**: CommonMark 0.31.2 §4.2 ATX heading ASCII-only space/tab delimiter and leading/trailing trim (`_heading` in `src/rules.ts`, generalized internal `rtrim` in `src/helpers.ts`, `Tokenizer.heading` in `src/Tokenizer.ts`).
  - **Round 13 COMMITTED (`ac71291`, #51)**: CommonMark 0.31.2 §6.6 inline HTML declaration `|^<![a-zA-Z][^>]*>` (`src/rules.ts:433`, 1 line, `-2 B` gz).
  - **Round 14 COMMITTED (`eea056a`, #53)**: CommonMark 0.31.2 §5.2 leading-zero `0{0,8}1[.)]` ordered-list interruption of paragraphs, tight list text, and GFM tables (`src/rules.ts:54,271`, 2 lines; `recheck --safe` 4/4 safe; `880cf4fd` `VERDICT: APPROVE`; `lib/marked.esm.js` = `62,625 B` raw / **`23,585 B` gz (`+11 B` headroom)**; specs **2083/2083**, unit 275/276, lab **112/112** with 0/2,028 oracle diffs, `redos-scan` 62/62 `0 SEVERE/0 QUADRATIC`, 8/8 golden SHA-256, 1 MB realistic/prose/list/table `1.23×–3.35×` & inline `1.18×/0.99×`, small-doc **6/6 wins** `1.34×–1.94×`, cold-start 1 KB `23.97 vs 31.46 ms` `0.76×`).
- **Gzip headroom**: **`+11 B`** (`23,585 B` vs `23,596 B` hard cap; raw `62,625 B` = `-8,468 B` vs baseline).
- **Working tree**: 100% clean (0 dirty/untracked files after docs commit).

### Remaining Backlog Checklist
1. **GitHub Push Sync (User Action Required)**: 39 local verified commits (`7d7facd`..HEAD) awaiting `gh auth refresh -h github.com && git push github ai-lab/marked-perf-security`.
2. **Next Edge-Case Round Candidates (One Clean Round at a Time)**:
   - **Round 15 Candidates to Scout Next** (**`+11 B` gz headroom** available!):
     - CommonMark §6.3 bare link destination balanced parens depth >3 (`src/rules.ts:452`: loop `i < 3` -> verify if increasing depth or scanner helps `[a](a(b(c(d(e)))))` without hurting speed/size).
     - `parseInline` inline link blank-line rejection (`src/rules.ts:461`).
     - GFM `MAILTO:` / `XMPP:` case-insensitive extended autolink schemes (`src/rules.ts:496,564`) — verify GFM 0.29 / `cmark-gfm` spec first.
     - Fresh deep CommonMark 0.31.2 / GFM 0.29 edge-case scout.
   - **Stashed GFM Autolink Domain Validation (`stash@{0}`)**: `stash@{0}: On ai-lab/marked-perf-security: wip: round 5 gfm autolink domain validation` — deferred because valid-domain validation costs `+189` to `+288 B` gz vs `+11 B` headroom; keep intact until gzip budget is freed.
3. **Perf Bisect Discovery (High Priority When Switching Back to Perf)**:
   - Interleaved cross-commit bisect (`scratch/bisect-perf.mjs` over `20e15f0..b498402`) showed `d6e6ac6` ran `CM-652 x60` in **`252.6 ms`** and `readme-20kb x100` in **`126.6 ms`** (vs `20e15f0` `340.5 ms`), whereas Commit #25 (`8a9ea36`) regressed `CM-652` to **`347.7 ms` (+38%)** and `readme-20kb` to **`150.7 ms` (+19%)** (shifting official `test/bench.js` from `+9%` vs `commonmark.js` to `+59%`).
   - Root causes to fix in a future perf round: `sameProps` / `isStockInline` megamorphic keyed property lookup in `src/Lexer.ts` + `scanLinkSpans` / `st.htmlMasked` setup + sequential block/inline dispatch in `Lexer.ts`, alongside Theme #2 Batch C (`URL_CUE` fast-text, direct char-code dispatch, zero-closure `Tokenizer.table` body loop) -> target beating `commonmark.js` (`< 0%`) while reclaiming gzip headroom!
4. **Non-Blocking Residual Edge-Case from Audit #1 (`3efd4cc2` note)**:
   - `src/Lexer.ts` `#maskSrc`: if a second link/reflink sits inside a severed HTML comment (`*[x][<!--][r*]-->` with `[<!--]: /u` and `[r*]: /v`), `scanLinkSpans` pre-masked the unsevered comment so only the first reflink is masked during the emphasis pass (pre-existing limitation, non-regression).
5. **Low-Priority Minor Polish Notes**:
   - `src/helpers.ts`: `emStrongMask` length-shrinking `Math.max(0, windowStart)` clamp (contract requires length preservation); `builtIn[1]` `'y'` vs `'yu'` (equivalent for ASCII `*`/`_`).
   - `src/Lexer.ts`: contrived manual mix of `pedantic: true` + manually mutating `rules.block.lheading = origLheadingGfm` would share `nextBlank` between `lhSep[0]` and `lhSep[1]` (impossible in standard presets).

---

## Commit Log (`ai-lab/marked-perf-security`)
1. `61f021a` — `fix: linearize GFM URL autolink and backpedal to O(n)` (pushed)
2. `d61313f` — `test(lab): add ReDoS scanner, throughput bench, fuzzer, and differential oracle` (pushed)
3. `9e92d8c` — `fix: match cloned _backpedal rules and guard empty backpedal result` (pushed)
4. `93fc9fa` — `fix: eliminate cubic HR rescanning and cache list item regexes in Tokenizer.list` (pushed)
5. `31585c2` — `fix: eliminate exponential backtracking in Tokenizer.blockquote` (pushed)
6. `308bd2b` — `test(lab): add hotpath profiler, commonmark comparison, and D3 6-hazard regressions` (pushed)
7. `914eac5` — `test(lab): add ecosystem extension compatibility suite` (pushed)
8. `ceb12c2` — `perf: optimize escapeHtmlEntities, splitCells, trimTrailingBlankLines, and Parser/Renderer hot paths` (pushed)
9. `af14ba6` — `test(lab): add D6/D7 bake-off runner, inline ReDoS check, and extension hardening` (pushed)
10. `d9a40b9` — `test(lab): add headless Chromium 1-10 MB browser benchmark` (pushed)
11. `dd017fe` — `test(lab): fix proto ref assertion and CLI guards in redos-inline-check` (pushed)
12. `20e15f0` — `test(lab): add spec edge-case and live-rules mutation regression guards` (`71,093 B` raw / `21,451 B` gz permanent baseline; pushed)
13. `d42db0a` — `test(lab): add 1/5/20 KB small-document and cold-start benchmark` (pushed)
14. `0c5a244` — `fix(inline): linearize P0-4/P0-6/P1-1/P1-2/P1-5 ReDoS and close D12 hazards #1-#4, #7` (`73,932 B` raw / `22,992 B` gz `+7.18%`, `604 B` headroom; pushed)
15. `cf7c314` — `fix(blockquote): linearize blockquote scanning via lazy line puller and close D17 audit hazards` (`73,422 B` raw / `23,084 B` gz `+7.61%`, `512 B` headroom; pushed)
16. `7d7facd` — `fix(inline): linearize emStrong/del ReDoS (P0-5) and compact delimiter scanners` (**local, pending push**; `70,892 B` raw / `23,575 B` gz `+9.90%`, `21 B` headroom; 20/20 inline ReDoS LINEAR, 7/7 D12 hazards CLOSED)
17. `5cb8631` — `refactor: compact rules, closer hints, and tokenizer helpers (-263 B gzip)` (**local, pending push**; `67,813 B` raw `-3,280 B` / `23,312 B` gz `+8.68%`, `284 B` headroom; `ec65ac38` APPROVE)
18. `6c3826c` — `fix(block): linearize P1-3/P1-6 lheading ReDoS and add #maskBlocks fast skip` (**local, pending push**; `68,226 B` raw `-2,867 B` / `23,473 B` gz `+9.43%`, `123 B` headroom; `6fde96e5` APPROVE)
19. `a776449` — `perf: fast-path plain inline spans, inlineText, tab expansion, and Parser.parse` (**local, pending push**; `67,807 B` raw `-3,286 B` / `23,587 B` gz `+9.96%`, `9 B` headroom; 1 MB GFM `1.28×` / CM `1.39×`, bakeoff GFM `1.16×` / CM `1.25×`, cold-start `0.66×`; `1d3c0d4d` APPROVE)
20. `8cbc5ac` — `fix(pedantic): linearize all P1-4 lheading closer-bypasses and compact Parser/Renderer/Instance (-4 B gz)` (**local, pending push**; `66,891 B` raw `-4,202 B` / **`23,583 B` gz** `+9.94%`, `-4 B` vs `a776449`, **`13 B` headroom**; 100% ReDoS closure incl. all 18 Pedantic P1-4 closer-bypasses; `redos-scan` 62/62 = `0 SEVERE, 0 QUADRATIC`, 24/24 LINEAR; 1 MB interleaved GFM `1.29×` / CM `1.38×` / prose `1.57×`/`1.63×` / list `1.57×`/`1.43×`, small-doc `comment-5kb` `1.33×`/`1.29×`, `chat-1kb` `1.05×`/`1.11×`, cold-start `0.96×`; `880cf4fd` APPROVE)
21. `034e3bd` — `docs(lab): track lab briefs, subagent policy, and refresh AGENTS.md oracle hash` (**local, pending push**; docs + `test/lab/oracle-hashes.json` `AGENTS.md` entry synced to `baseline-20e15f0`, restoring `differential-oracle` 6/6 PASS / 0/2,028 diffs)
22. `f2b298c` — `perf: replace WeakMap closer-hint stack, fast-path text rendering, and remove per-parse closures (-3 B gz)` (**local, pending push**; `66,944 B` raw / `23,580 B` gz `+9.92%`, `16 B` headroom; `realistic-1mb` GFM `1.45×`, `stress-table-1mb` GFM `1.64×`, cold-start `0.59×`; `880cf4fd` APPROVE)
23. `d6e6ac6` — `perf(block): add IS_BLK first-char skip, O(1) table fast-reject, and compact Tokenizer/helpers` (**local, pending push**; `65,647 B` raw `-5,446 B` / **`23,596 B` gz** `+10.00%`, `0 B` headroom; official `test/bench.js` **`+9%` vs `commonmark.js`** & `2.08×` faster than `markdown-it`, 17/17 1 MB + small-doc + cold-start wins; `880cf4fd` APPROVE)
24. `8d4924c` — `docs(lab): update HOURLY_BRIEF and MEMORY for Commit #23 and ReDoS closure summary` (**local, pending push**)
25. `8a9ea36` — `fix(inline): respect HTML and autolink bracket/escape precedence in links` (**local, pending push**; Edge-Case Theme Round 1; `64,753 B` raw `-6,340 B` / **`23,595 B` gz** `+9.99%`, `+1 B` headroom, `-1 B` vs `d6e6ac6`; specs 2054/2054 +44 exact cases, lab 82/82, 8/8 golden SHA-256, 24/24 LINEAR, 62/62 scan `0 SEVERE/0 QUADRATIC`, 10/10 1 MB interleaved wins, 7/7 small-doc + cold-start wins; `880cf4fd` APPROVE)
26. `ea63538` — `docs(lab): update HOURLY_BRIEF and MEMORY for Round 1 commit 8a9ea36` (**local, pending push**)
27. `598b09f` — `fix(inline): decode numeric character references in link href/title, defs, and fence info` (**local, pending push**; Edge-Case Theme Round 2; `64,477 B` raw `-6,616 B` / **`23,592 B` gz** `+9.98%`, `+4 B` headroom, `-3 B` vs `8a9ea36`; specs 2057/2057 +52 exact cases, unit 275/276, lab 84/84, oracle updated ONLY for Fuzz Doc #419 `-4 B`, 24/24 LINEAR, 62/62 scan `0 SEVERE/0 QUADRATIC`, 8/8 golden SHA-256, 10/10 1 MB interleaved wins `1.04×–4.20×`; `880cf4fd` APPROVE)
28. `6322322` — `docs(lab): update HOURLY_BRIEF and MEMORY for Round 2 commit 598b09f` (**local, pending push**)
29. `687ca64` — `fix(inline): enforce GFM 6.9 preceding boundary on www. extended autolinks` (**local, pending push**; Edge-Case Theme Round 3; `63,210 B` raw `-7,883 B` / **`23,591 B` gz** `+9.98%`, `+5 B` headroom, `-1 B` vs `598b09f`; 233/233 regex eq 0 diffs, specs 2059/2059 +40 exact cases, unit 275/276, lab 86/86, oracle synced ONLY for 7 GFM/breaks fuzz docs #8/#12/#83/#170/#227/#269/#308, 24/24 LINEAR, 62/62 scan `0 SEVERE/0 QUADRATIC`, 8/8 golden SHA-256, 10/10 1 MB interleaved wins `1.09×–3.64×`, 5-proc cold-start `0.66×`; `880cf4fd` APPROVE)
30. `43b413b` — `docs(lab): update HOURLY_BRIEF and MEMORY for Round 3 commit 687ca64` (**local, pending push**)
31. `d6764cc` — `fix(block): reject blank lines in link reference definition titles` (**local, pending push**; Edge-Case Theme Round 4; `src/rules.ts` 5 lines changed; `63,213 B` raw `-7,880 B` / **`23,595 B` gz** `+9.99%`, `+1 B` headroom, gz9 `23,574 B`; `recheck --safe` 4/4 safe; specs 2061/2061, unit 275/276, lab 88/88, 0/500 oracle diffs, 24/24 LINEAR, 62/62 scan `0 SEVERE/0 QUADRATIC`, 8/8 golden SHA-256, 10/10 1 MB interleaved wins `1.01×–3.17×`, 6/6 warm small-doc wins `1.28×–1.90×`, cold-start 1 KB `34.22 ms`; `880cf4fd` APPROVE)
32. `7023961` — `docs(lab): update HOURLY_BRIEF and MEMORY for Round 4 commit d6764cc` (**local, pending push**)
33. `b498402` — `fix: resolve retrospective quality audit O(n^2), re-entrancy, HTML/NCR, and CRLF defects` (**local, pending push**; Retrospective Quality Audit #1 closure — all 10 findings from `3efd4cc2` fixed with repro-first tests + `VERDICT: APPROVE`; `62,631 B` raw `-8,462 B` / **`23,584 B` gz** `gz9 23,570 B`, `+9.94%`, `+12 B` headroom, `-11 B` vs `d6764cc`; specs 2063/2063, unit 275/276, lab 92/92, oracle updated ONLY for Doc #383 & #462 matching `commonmark.js`, 24/24 LINEAR, 62/62 scan `0 SEVERE/0 QUADRATIC`, 8/8 golden SHA-256, 10/10 1 MB interleaved wins `1.05×–4.50×`, small-doc `chat-1kb` `1.53×/1.50×` / `comment-5kb` `1.37×/1.57×` / `readme-20kb` `0.98×/0.99×`, cold-start 1 KB `34.68 ms`)
34. `6a2cbc4` — `docs(lab): update HOURLY_BRIEF and MEMORY for quality audit fix b498402` (**local, pending push**)
35. `dfb7ee8` — `fix(block): support tabs in GFM table delimiters, alignments, and blank-line termination` (**local, pending push**; Edge-Case Theme Round 5; `src/rules.ts` 7 lines ONLY; `recheck --safe` 8/8 safe; `62,693 B` raw `-8,400 B` / **`23,590 B` gz** `gz9 23,573 B`, `+9.97%`, `+6 B` headroom; specs 2065/2065, unit 275/276, lab 94/94, 0/500 oracle diffs, 24/24 LINEAR, 62/62 scan `0 SEVERE/0 QUADRATIC`, 8/8 golden SHA-256, 10/10 1 MB interleaved wins `1.08×–3.33×`, 6/6 warm small-doc wins `1.17×–1.53×`, cold-start 1 KB `51.12 vs 55.10 ms` (`0.93×`); `880cf4fd` APPROVE)
36. `326eacf` — `docs(lab): update HOURLY_BRIEF and MEMORY for Round 5 commit dfb7ee8` (**local, pending push**)
37. `2365349` — `fix(block): support tabs in CommonMark link reference definitions` (**local, pending push**; Edge-Case Theme Round 6; `src/rules.ts:177` 1 line ONLY; `recheck --safe` `block.normal.def // safe`; `62,703 B` raw `-8,390 B` / **`23,586 B` gz** `gz9 23,568 B`, `+9.95%`, **`-4 B` vs `dfb7ee8`, `+10 B` headroom**; specs 2067/2067, unit 275/276, lab 96/96, 0/500 oracle diffs, 24/24 LINEAR, 62/62 scan `0 SEVERE/0 QUADRATIC`, 8/8 golden SHA-256, 10/10 1 MB interleaved wins `1.11×–3.44×`, small-doc `chat-1kb` `1.20×/1.16×` / `comment-5kb` `0.86×/0.90×` / `readme-20kb` `1.15×/1.22×`, cold-start 1 KB `24.19 vs 29.59 ms` (`0.82×`); `880cf4fd` APPROVE)
38. `efa88bb` — `docs(lab): update HOURLY_BRIEF and MEMORY for Round 6 commit 2365349` (**local, pending push**)
39. `45cf59e` — `fix(inline): enforce preceding boundary on GFM protocol autolinks` (**local, pending push**; Edge-Case Theme Round 7; `src/rules.ts:555-565` unified `urlStart` blocking `[a-zA-Z0-9]` before `http(s)://`/`ftp://`/`mailto:`/`xmpp:` and removing two duplicated `emailProtocol` branches; `recheck --safe` 2/2 safe; `62,712 B` raw `-8,381 B` / **`23,590 B` gz** `gz9 23,576 B`, `+9.97%`, `+6 B` headroom; specs 2069/2069, unit 275/276, lab 98/98, oracle synced ONLY for 13 `[a-zA-Z0-9]https://` fuzz docs `-715 B` in gfm/breaks, 24/24 LINEAR, 62/62 scan `0 SEVERE/0 QUADRATIC`, 8/8 golden SHA-256, 10/10 1 MB interleaved wins `1.06×–3.45×`, small-doc `chat-1kb` `1.23×/1.27×` / `comment-5kb` `1.31×/1.18×` / `readme-20kb` `0.79×/0.93×`, cold-start 1 KB `27.25 vs 30.84 ms` (`0.88×`); `880cf4fd` APPROVE)
40. `d1d154c` — `docs(lab): update HOURLY_BRIEF and MEMORY for Round 7 commit 45cf59e` (**local, pending push**)
41. `2fa0493` — `fix(inline): preserve full astral Unicode code points in inlineTokens prevChar` (**local, pending push**; Edge-Case Theme Round 8; `src/Lexer.ts` 2 lines — reuse `lastCodePoint(raw, raw.length)` instead of `raw.slice(-1)`; fixes `🚀**「新功能」**` / `🔥**#1**` / `🎉**(party)**🎉` / `😀*!wow!*` / `🚀~~(old)~~` / `𠀀_foo_` / `𝐀_bar_`, restores `setEmSkip` for astral chars; `62,715 B` raw `-8,378 B` / **`23,583 B` gz** `gz9 23,565 B`, `+9.94%`, **`-7 B` vs `45cf59e`, `+13 B` headroom**; specs 2071/2071, unit 275/276, lab 100/100, oracle synced ONLY for single bucket `fuzz.pedantic` `docs-450-499` Doc #479 `+20 B`, 24/24 LINEAR, 62/62 scan `0 SEVERE/0 QUADRATIC`, 8/8 golden SHA-256, 10/10 1 MB interleaved wins `1.06×–3.22×`, small-doc `chat-1kb` `1.25×/1.15×` / `comment-5kb` `1.18×/1.08×` / `readme-20kb` `0.94×/1.30×`, cold-start 1 KB `33.57 vs 38.93 ms` (`0.86×`); `880cf4fd` APPROVE)
42. `cb41c1e` — `docs(lab): update HOURLY_BRIEF and MEMORY for Round 8 commit 2fa0493` (**local, pending push**)
43. `72f412c` — `fix(renderer): percent-encode bare % in cleanUrl while preserving valid %XX escapes` (**local, pending push**; Edge-Case Theme Round 9; `src/rules.ts:106` 1 line ONLY — `other.percentDecode: /%25(?=[a-fA-F0-9]{2})/g`; `recheck --safe` safe; `62,733 B` raw `-8,360 B` / **`23,589 B` gz** `gz9 23,570 B`, `+9.97%`, `+7 B` headroom; specs 2073/2073, unit 275/276, lab 102/102, 0/2,028 oracle diffs, `redos-scan` 62/62 `0 SEVERE/0 QUADRATIC`, 8/8 golden SHA-256, **17/17 benchmark wins**: 1 MB `1.07×–3.31×`, small-doc `1.33×–1.70×`, cold-start 1 KB `36.44 vs 45.30 ms` (`0.80×`); `880cf4fd` APPROVE)
44. `9e26d66` — `docs(lab): update HOURLY_BRIEF and MEMORY for Round 9 commit 72f412c` (**local, pending push**)
45. `7827e1b` — `fix(block): require single-line HTML block Type 7 closing tags` (**local, pending push**; Edge-Case Theme Round 10; `src/rules.ts:196` 1 line ONLY — `\\s*` -> `[ \\t]*`; `recheck --safe` `block.normal.html` & `block.gfm.html` safe; `62,736 B` raw `-8,357 B` / **`23,592 B` gz** `gz9 23,574 B`, `+9.98%`, `+4 B` headroom; specs 2075/2075, unit 275/276, lab 104/104, 0/2,028 oracle diffs, `redos-scan` 62/62 `0 SEVERE/0 QUADRATIC`, 8/8 golden SHA-256, **17/17 benchmark wins**: 1 MB `1.19×–3.27×`, small-doc `1.24×–1.60×`, cold-start 1 KB `24.84 vs 30.98 ms` (`0.80×`); `880cf4fd` APPROVE)
46. `7e1dadb` — `docs(lab): update HOURLY_BRIEF and MEMORY for Round 10 commit 7827e1b` (**local, pending push**)
47. `939852f` — `fix(block): handle case-insensitive, multi-line, and EOF HTML block interruption` (**local, pending push**; Edge-Case Theme Round 11; unified `_htmlInterruptCore` in `src/rules.ts` + `'i'` on block interrupts/pedantic + `|$` on Type 1 `block.html` + `src/Lexer.ts` `getLhSep`/`lhLead` `'gi'`/`'yi'` + `src/Tokenizer.ts` `ro.htmlBeginRegex(4).test(line)` removing `origHtmlInterrupt`/`htmlInterruptY`; `recheck --safe` 7/7 safe; **`62,606 B` raw `-8,487 B` / `23,556 B` gz `gz9 23,538 B` (`-36 B` gz vs Round 10, `+40 B` headroom)**; specs 2077/2077, unit 275/276, lab 106/106, 0/2,028 oracle diffs, `redos-scan` 62/62 `0 SEVERE/0 QUADRATIC`, 8/8 golden SHA-256, 1 MB 10/10 wins `1.11×–3.78×`, small-doc 6/6 wins `1.32×–2.09×`, cold-start 1 KB `29.58 vs 29.50 ms` (`1.00×` / `0.88×`); `880cf4fd` APPROVE)
48. `eabbd99` — `docs(lab): update HOURLY_BRIEF and MEMORY for Round 11 commit 939852f` (**local, pending push**)
49. `e4648c6` — `fix(block): require ASCII space or tab in ATX heading delimiters and trimming` (**local, pending push**; Edge-Case Theme Round 12; `_heading` in `src/rules.ts` + generalized internal `rtrim(str, c)` in `src/helpers.ts` + ASCII `[ \t]` trim in `Tokenizer.heading`; `recheck --safe` 7/7 safe; **`62,622 B` raw `-8,471 B` / `23,582 B` gz `gz9 23,565 B` (`+14 B` headroom)**; specs 2079/2079, unit 275/276, lab 108/108, oracle synced ONLY for `docs-0-49` `+6 B` across gfm/cm/breaks for Docs #0/#32/#37 NBSP headings, `redos-scan` 62/62 `0 SEVERE/0 QUADRATIC`, 8/8 golden SHA-256, 1 MB realistic/prose/list/table `1.28×–3.49×` & inline `1.02×/0.98×`, small-doc 6/6 wins `1.42×–2.30×`, cold-start 1 KB `42.70 vs 45.96 ms` (`0.93×`); `880cf4fd` APPROVE)
50. `ffc6888` — `docs(lab): update HOURLY_BRIEF and MEMORY for Round 12 commit e4648c6` (**local, pending push**)
51. `ac71291` — `fix(inline): match CommonMark 0.31.2 §6.6 inline HTML declarations` (**local, pending push**; Edge-Case Theme Round 13; `src/rules.ts:433` 1 line `|^<![a-zA-Z][^>]*>`; `recheck --safe` 2/2 safe; **`62,613 B` raw `-8,480 B` / `23,580 B` gz `gz9 23,564 B` (`-2 B` gz vs Round 12, `+16 B` headroom)**; specs 2081/2081, unit 275/276, lab 110/110, 0/2,028 oracle diffs, `redos-scan` 62/62 `0 SEVERE/0 QUADRATIC`, 8/8 golden SHA-256, 1 MB **10/10 wins** `1.09×–3.95×`, small-doc chat `1.02×/1.27×` / comment `0.93×/1.24×` / readme `1.08×/1.10×`, cold-start 1 KB `50.64 vs 49.45 ms` (`1.02×`); `880cf4fd` APPROVE)
52. `bd8b421` — `docs(lab): update HOURLY_BRIEF and MEMORY for Round 13 commit ac71291` (**local, pending push**)
53. `eea056a` — `fix(block): allow leading-zero start=1 ordered lists to interrupt paragraphs and tables` (**local, pending push**; Edge-Case Theme Round 14; `src/rules.ts:54,271` 2 lines `0{0,8}1[.)]`; `recheck --safe` 4/4 safe; **`62,625 B` raw `-8,468 B` / `23,585 B` gz `gz9 23,569 B` (`+11 B` headroom)**; specs 2083/2083, unit 275/276, lab 112/112, 0/2,028 oracle diffs, `redos-scan` 62/62 `0 SEVERE/0 QUADRATIC`, 8/8 golden SHA-256, 1 MB realistic/prose/list/table `1.23×–3.35×` & inline `1.18×/0.99×`, small-doc **6/6 wins** `1.34×–1.94×`, cold-start 1 KB `23.97 vs 31.46 ms` (`0.76×`); `880cf4fd` APPROVE)
