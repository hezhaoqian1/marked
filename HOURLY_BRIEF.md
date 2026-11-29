# Hourly Brief — Marked Perf & Security Lab (质量回溯严审 #1 10 项问题全部闭环落地 `b498402` · 暂停新主题)

> **Theme #1 ReDoS 专题一句话总结（已 100% 收尾，不再扩范围）**：自 `61f021a` 至 `8cbc5ac` 已将 GFM / CommonMark / Breaks / Pedantic 全预设下 `P0-1..P0-6` 与 `P1-1..P1-6`（含 18 条 Pedantic `P1-4` 闭合绕过）全部线性化，达成 `redos-inline-check` **24/24 `LINEAR`**、`redos-scan` **62/62（0 SEVERE / 0 QUADRATIC）**、`redos-regression` **26/26 PASS**，现由回归门禁长期守护。

- **质量回溯严审 #1 — 全部 10 项真问题先补复现再修复，已干净落地（`b498402`，#33）**：
  - **独立只读审计（`3efd4cc2-0b78-4727-a995-4d38f292acb8`）**：对最近 7 笔核心提交（`8cbc5ac`..`d6764cc`）逐项严审，检出 **10 项真问题**（2 项 CRITICAL O(n²)、3 项 HIGH Spec/扩展、4 项 MEDIUM Spec/扩展/体积、1 项 LOW Spec），全部先补失败复现测试、修复后重审拿到 **`VERDICT: APPROVE`**。
  - **关键修复**：
    1. **#1 [CRITICAL O(n²)]** `src/Tokenizer.ts` / `src/Lexer.ts`：消除 `execMaskedLink` 与 `#maskSrc` 中等长不同字符串的 O(n) 比较，且 `!mRef` 拼接加 `mSrc` 差异与 `ri.reflink.test(cap[0] + '[a]')` 守护（16k 样本 `87.9→31.5 ms`、`176.6→35.7 ms`）。
    2. **#2 [CRITICAL O(n²)]** `src/Tokenizer.ts` `url()`：被阻止 `www.` 邮箱回退改为单 `@` 前缀 `/^[\w.+-]+@[\w.-]+/`（16k `@www.+` `524.2→18.3 ms`）。
    3. **#3 / #5 [HIGH Spec]** `src/helpers.ts` `scanLinkSpans`：Mode 1 对 HTML/注释/自动链接内的反引号 `` ` `` 也做遮蔽（顺带把 Fuzz Doc #383 & #462 修至与 `commonmark.js` 逐字节一致）；Mode 2 补 `else { i++; }` 跳过转义反引号 `` \` ``，保住代码跨度内 `\[`/`\]`。
    4. **#4 [HIGH Extension]** `src/Lexer.ts` / `src/Tokenizer.ts`：删除模块全局 `urlNoWww`，迁入 `Lexer.state.urlNoWww` 并在 `inlineTokens` `try/finally` 保存恢复，隔离重入与独立 `Tokenizer` 实例。
    5. **#6 / #11 [MEDIUM / LOW Spec]** `src/Lexer.ts` `#maskSrc` / `#resolveRef` / `linkInText`：改为显式 `reflinkSearch.exec` 循环，O(n) 还原被截断的 Mode-1 HTML 尾部，重置 `matchAll` 前 `lastIndex`，并正确遮蔽折叠引用链接 `[label][]`。
    6. **#7 / #8 [MEDIUM Spec/Extension]** `src/helpers.ts` `decodeNumericCharacterReferences`：拦截 `&\#65;` / `&#65\;` / `&amp\;` 伪造实体，并兼容无 `g`/带 `y`/任意捕获组数（含命名组）的自定义 `rules.inline.anyPunctuation`。
    7. **#9 [MEDIUM Spec]** `src/Lexer.ts` `lexInline`：通过 `normCr` 统一归一化 `\r\n|\r → \n`，阻止 `parseInline` 链接标题跨 CRLF 空行。
    8. **#10 [Bundle]** 非热路径零行为压缩（`trimCell` 原生 `.trim()`、`imageTextTokens`、`stepListLine`、`swapCloserFrame`、`lastToken` 复用、`Instance` 统一 hook/fallback），未动任何 `rules.other` 导出键。
  - **三组硬指标（vs `20e15f0` 永久基线）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`62,631 B` raw（`-8,462 B` / `-11.90%` vs 基线；`-582 B` vs `d6764cc`） / `23,584 B` gz（`gz9 23,570 B`，`+9.94%`，较 `23,596 B` 硬上限留出 `+12 B` 余量，比 `d6764cc` 反减 `-11 B`）**；UMD `63,511 B` raw / `23,978 B` gz。
    - **大文档 1 MB（交替对比基线，10/10 全胜，8/8 黄金 SHA-256 PASS）**：`realistic` GFM **`9.76 MB/s (1.31×)`** / CM **`17.87 MB/s (1.31×)`** · `prose` GFM **`163.27 MB/s (4.50×)`** / CM **`216.50 MB/s (3.26×)`** · `list` **`1.42×`/`1.15×`** · `table` **`1.36×`/`1.61×`** · `inline` **`1.12×`/`1.05×`**。
    - **小文档热态 & 冷启动**：`chat-1kb` **`58.2 / 46.3 us` (`1.53×`/`1.50×`)** · `comment-5kb` **`351.4 / 257.1 us` (`1.37×`/`1.57×`)** · `readme-20kb` **`1689.4 / 1367.0 us` (`0.98×`/`0.99×`)** · 5 进程冷启动 1 KB **`34.68 ms`**（快于 `commonmark.js 45.40 ms`、`markdown-it 90.84 ms`）。
  - **全门禁**：`lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · Specs **2063/2063** · Unit **275/276** · Lab **92/92**（Oracle 6/6 仅同步 Doc #383 & #462、Extensions 20/20、Edge-cases 35/35、ReDoS 26/26、Fuzz 5/5）· `redos-inline-check` **24/24 LINEAR** · `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC）**。
- **用户可感知边缘场景专题（Round 1–4 已落地；Round 5 暂存 stash，本轮不碰新主题）**：
  - **Round 1 (`8a9ea36`, #25)**：HTML/注释/CDATA/PI/声明/自动链接在链接文本中的优先级。
  - **Round 2 (`598b09f`, #27)**：链接 `href`/`title`、`def` 与围栏 info string 的转义 + 数字字符引用单遍解析。
  - **Round 3 (`687ca64`, #29)**：GFM §6.9 扩展 `www.` 自动链接前导边界强制检查。
  - **Round 4 (`d6764cc`, #31)**：CommonMark §4.7 / §6.3 链接引用定义标题/标签及 `parseInline` 标题拒绝跨空行。
  - **待办清单（已写入 `MEMORY.md`）**：GitHub 推送重新鉴权、`stash@{0}` Round 5 域名校验、截断 HTML 注释内嵌套第二链接残留、Theme #2 Batch C 提速项。
- **Updated**: `2026-11-29 12:24 +08:00` | **Branch**: `ai-lab/marked-perf-security` (HEAD `b498402` + docs sync; **0 dirty/untracked files**; 19 local commits awaiting GitHub re-auth to push)
- **Active Hard Rules (D1–D19 + `SUBAGENT_POLICY.md`)**: 0 runtime deps · 2063/2063 specs · 6/6 oracle · 20/20 `extensions-compat` · **D10/D15** (`lib/marked.esm.js` gzip hard cap **`<= 23,596 B` / `<= +10.0%`** over `21,451 B` baseline) · **D11/D13** (large-doc, small-doc, cold-start + bundle size in every `src/` commit) · **D18 + `SUBAGENT_POLICY.md`** (15-min quiet heartbeat `task-4029`, long-lived read-only Auditors `880cf4fd` & `3efd4cc2`, explicit `VERDICT: APPROVE` before commit).

---

## 1. D19 预算与 ROI 结论（决策摘要）

- **最终交付结果**：在严格守住 **`<= 23,596 B`** gzip 硬上限（当前 **`23,583 B` gz / `+9.94%`，余量 `13 B`**；Raw 体积 **`66,891 B` 比基线反而大幅缩小 `-4,202 B`**）的前提下，实现了 **ReDoS 全线（含默认 GFM/CM 及非默认 Pedantic `P1-4` 全部闭合绕过）100% 收尾** + **1 MB 真实/压力语料 `1.29×–1.63×`、小文档最高 `1.33×` 的用户可感知提速**。
- **采用的高 ROI 组合（4 笔小而干净的提交）**：
  1. `5cb8631`（#17）：规则/closer-hint/helper 零行为变化压缩（`-263 B` gz，省去 `28,804` 次数组分配/MB）。
  2. `6c3826c`（#18）：非 Pedantic `lheading` 线性化（`P1-3`/`P1-6` 全闭合绕过）+ `#maskBlocks` 55.5% 快跳。
  3. `a776449`（#19）：`Lexer.lex` `\r` 快跳、`inlineTokens` 纯文本整段快退 + `FAST_TEXT_RE` + `IS_TOK` 查表分派、`expandLeadingTabs` `\t` 快跳。
  4. **`8cbc5ac`（#20）**：用单调 `pedEnd` + 复用 `hasSetext` + sticky `lhLead` 闭合最后 18 条 **Pedantic `P1-4` 闭合绕过变体**（严格 `O(n)`），同时合并 `Parser.parse`/`parseInline` 与精简 `Renderer`/`Instance`/`Tokenizer`，**体积反而再缩小 `-4 B` gzip**。
- **拒绝（低 ROI / 高风险）**：`URI_UNSAFE_RE`（`+32 B` gz 仅换 `0.34 ms`）、全量 `d10-p3-lazy-mask-uri.patch`（`+230 B` gz）。

---

## 2. Theme #2 最新提交 `d6e6ac6`（#23）三组基准 + 官方 `test/bench.js` + 体积对比

- **Recent Theme #2 Commits**:
  - `f2b298c`（#22）：`perf: replace WeakMap closer-hint stack, fast-path text rendering, and remove per-parse closures (-3 B gz)`（4 files `+62/-72`；审计 `880cf4fd` **VERDICT: APPROVE**；`23,580 B` gz；`realistic-1mb` GFM `1.45×`、`stress-table-1mb` GFM `1.64×`、冷启动 `0.59×`）。
  - **`d6e6ac6`（#23）**：`perf(block): add IS_BLK first-char skip, O(1) table fast-reject, and compact Tokenizer/helpers`（4 files `+453/-833`，净删 380 行；审计 `880cf4fd` **VERDICT: APPROVE**）。
- **打包体积 (`lib/marked.esm.js` vs `20e15f0` 永久基线 `71,093 B` raw / `21,451 B` gz)**：
  - Raw：**`65,647 B`**（比基线 **`-5,446 B`**，比 `f2b298c` 再减 `-1,297 B`）
  - Gzip：**`23,596 B`**（gz9 `23,577 B`；`+10.00%`，精准守住 `<= 23,596 B` 硬上限，余量 `0 B` — 下一笔 Batch C 需先配对压缩腾出余量）
- **官方 `node test/bench.js`（652 CommonMark Specs × 1000 轮）**：
  - `marked` **`2005 ms`** (99.54%) vs `commonmark` **`1837 ms`** (100%) vs `markdown-it` **`4178 ms`** (88.96%) → **`+9% slower than commonmark`**（较基线 `+62%` 暴降 53 个百分点，且比 `markdown-it` 快 **`2.08×`**）
- **大文档 1 MB（5 轮交替 vs `baseline-20e15f0`，10/10 全胜，SHA-256 PASS）**：
  - `realistic-1mb`：GFM **`12.78 → 19.53 MB/s` (`1.53×`)** · CM **`19.03 → 23.56 MB/s` (`1.24×`)**
  - `stress-prose-1mb`：GFM **`38.21 → 76.19 MB/s` (`1.99×`)** · CM **`60.24 → 110.66 MB/s` (`1.84×`)**
  - `stress-list-1mb`：GFM **`11.63 → 18.25 MB/s` (`1.57×`)** · CM **`11.96 → 18.96 MB/s` (`1.58×`)**
  - `stress-table-1mb`：GFM **`10.06 → 16.30 MB/s` (`1.62×`)** · CM **`12.47 → 16.67 MB/s` (`1.34×`)**
  - `stress-inline-1mb`：GFM **`9.65 → 11.63 MB/s` (`1.21×`)** · CM **`13.83 → 18.47 MB/s` (`1.34×`)**
- **小文档热态（`small-doc-bench.js`, `rounds=3`, 6/6 全胜, SHA-256 PASS）**：
  - `chat-1kb` (1,008 B)：GFM **`55.8 → 48.8 µs` (`1.14×`, p95 `116.0 → 82.1 µs`)** · CM **`40.8 → 37.1 µs` (`1.10×`)**
  - `comment-5kb` (5,031 B)：GFM **`323.2 → 256.2 µs` (`1.26×`, p95 `518.6 → 445.4 µs`)** · CM **`252.5 → 166.0 µs` (`1.52×`, p95 `412.5 → 259.1 µs`)**
  - `readme-20kb` (20,516 B)：GFM **`1275.5 → 1220.3 µs` (`1.05×`)** · CM **`1151.2 → 954.9 µs` (`1.21×`, p95 `1723.6 → 1258.3 µs`)**
- **冷启动 1 KB（5 个独立全新 Node 进程）**：
  - Total：**`28.68 → 23.13 ms` (`0.81×`)**（Import `13.56 → 11.57 ms`）
- **全量门禁**：Specs **2053/2053** · Unit **275/276**（0 fail, 1 win32 skip）· Lab **80/80 PASS**（6/6 `differential-oracle` 0/2,028 diffs，20/20 extensions，23/23 spec-edge-cases，26/26 redos-regression，5/5 fuzz）· UMD/CJS/Types/Lint **全部 PASS** · `redos-inline-check` **24/24 `LINEAR` + 12/12 Semantic PASS**。

---

## 3. ReDoS 专题最终收尾盘点：已覆盖 vs 仍未覆盖边界

### 已 100% 覆盖并线性化（ReDoS 专题全部收尾）
- **`redos-inline-check.js`**：**24/24 `LINEAR`** + **12/12 Semantic PASS**
- **`redos-scan.js`（62 条全量向量）**：**`0 SEVERE/TIMEOUT` · `0 QUADRATIC/SUPERLINEAR` · `3 BORDERLINE/WATCH` · `59 LINEAR`**
- **`test/lab/redos-regression.test.js`**：**26/26 严格 `O(n)` 回归测试 PASS**
- **全部已闭合向量（默认 GFM/CM + Breaks + Pedantic 全预设）**：
  - `P0-1`（`blockquote` 指数级 / 懒续行 / 嵌套 / 不可续行头与分割线）
  - `P0-2`（`list` 三次方 HR 重扫与正则缓存）
  - `P0-3`（`gfmBackpedal` URL 回溯，含实体/括号/标点与克隆规则）
  - `P0-4`（GFM email 与 `inline.gfm.text` 下划线/`!@`）
  - `P0-5`（`emStrong`/`del` 闭合绕过与词内运行，全 4 套预设）
  - `P0-6`（`link` 括号标题与 pedantic 缺 `)` 扫描）
  - `P1-1`（未闭合内联 HTML comment/PI/decl/CDATA、`#maskBlocks`、`isLabelEndInsideToken`）
  - `P1-2`（`br` 与 `breaks: true` 尾随空白）
  - `P1-3`（GFM 拒绝表头 `lheadingGfm` 及全部 8 类打断符 + `\u2028`/`\u2029`/`\r` 闭合绕过）
  - **`P1-4`（Pedantic 基础型 + 全部 17 类闭合绕过变体：`blank`/`multipara`/`#`/`***`/`>`/`<div>`/`2. x`/` ``` `/` - x`/`\u00a0`/`\u2028`/`0\n`/` a\n`/`*a\n`/`plain tail`/`repeated #`/`repeated ***`，均 `0.04–5.40 ms @ n=2000`）**
  - `P1-5`（`codespan` 互异未闭合反引号串）
  - `P1-6`（`list` 懒续行/多行 `lheading` 及全部 8 类打断符 + `\u2028`/`\u2029`/`\r` 闭合绕过）
  - D12 突击审计 #2 **7/7 CLOSED**；D17 突击审计 #3 **7/7 CLOSED**。

### 明确仍未覆盖的边界（透明记录，不再隐瞒）
1. **3 条 `BORDERLINE/WATCH` 轻微亚二次增长项（均 `<10 ms @ n=4000`，非正则回溯）**：
   - `p0-2-list-deep-lazy-cubic`（嵌套列表逐层去缩进的固有 `O(d·n)` 容器结构开销，约 `5.9 ms @ d=320`）；
   - `list-lazy-continuation`（逐行拼接与续行检查开销，约 `9.2 ms @ n=4000`）；
   - `link-nested-open-parens` / `table-many-columns`（多层括号前瞻与数千单元格分配的 GC 波动，`<5 ms @ n=4000`）。
2. **任意深度嵌套容器递归（`O(d·n)`）**：深度嵌套列表/引用块（如 `> > > ...`、`- - - ...`）逐层剥离前缀本质与深度成正比，未引入硬深度截断以保持 CommonMark 规格兼容。
3. **用户自定义 / 原地热改正则及非常规手工混搭规则**：
   - 按扩展兼容不变式，一旦用户通过 `marked.use({ tokenizer })` 或原地改写 `rules.*` 替换内置规则，对应 `stock*` 快路径主动退回用户正则，复杂度由调用方正则决定；
   - 理论边角：如果手工同时开启 `pedantic: true` 且原地把 `rules.block.lheading` 改写为 `origLheadingGfm`（非标准预设组合），`nextBlank` 会在 `lhSep[0]` 与 `lhSep[1]` 之间共享缓存（不影响任何内置预设）。
4. **未改动历史遗留正则的静态 `recheck` 证明**：已对本次及历轮新增/改动的关键规则验证 `recheck` safe（含 Round 4 新增验证通过的 `block.normal.def`、`inline.normal.link`、`inline.normal.reflink`、`inline.normal.nolink`），历史未改动的 `block.pedantic.html` 保持原样以维持规格兼容与体积预算（实测在 62 条扫描向量下均为 `LINEAR`）。

---

## 4. 工作区状态与待用户操作

- **工作区已完全清空（`git status` = 0 脏/未跟踪文件）**：
  - Theme #1 ReDoS 专题已完全收尾并总结于顶部；用户可感知边缘场景 Round 1（`8a9ea36`）、Round 2（`598b09f`）、Round 3（`687ca64`）与 Round 4（`d6764cc`，CommonMark §4.7/§6.3 链接引用定义标题与标签跨空行吞段落修复）均已审计通过并提交，文档同步后工作区清零；15 分钟静默心跳运行于 `task-4029`。
- **推送本地已验证提交到 `github`**（`7d7facd`..最新提交）：
  ```powershell
  gh auth refresh -h github.com
  git push github ai-lab/marked-perf-security
  ```
