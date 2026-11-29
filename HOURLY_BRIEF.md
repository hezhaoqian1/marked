# Hourly Brief — Marked Perf & Security Lab (用户可感知边缘场景 Round 20 落地 `3563140` · 反引号代码片段不误触发围栏打断)

> **Theme #1 ReDoS 专题一句话总结（已 100% 收尾，不再扩范围）**：自 `61f021a` 至 `8cbc5ac` 已将 GFM / CommonMark / Breaks / Pedantic 全预设下 `P0-1..P0-6` 与 `P1-1..P1-6`（含 18 条 Pedantic `P1-4` 闭合绕过）全部线性化，达成 `redos-inline-check` **24/24 `LINEAR`**、`redos-scan` **62/62（0 SEVERE / 0 QUADRATIC）**、`redos-regression` **26/26 PASS**，现由回归门禁长期守护。

- **用户可感知边缘场景 Round 20 — CommonMark 0.31.2 §4.5 反引号代码片段不误触发围栏代码块打断已落地（`3563140`，#65）**：
  - **修复问题**：CommonMark 0.31.2 §4.5 规定反引号围栏代码块的 info string 不能包含反引号，因此 ```` ```foo``` ````、```` ````foo```` ````、```` ``` a ` b ```` 属于行内代码片段/普通文本，而非围栏代码块。此前 `src/rules.ts` 中 `createLheading` 与 `other.fencesBeginRegex` 遗漏了 `(?=[^`\n]*(?:\n|$))` 检查：
    - 含三/四反引号代码片段的单行与多行 Setext 标题解析失败（如 ```` ```foo```\n=== ```` 退化为 `<p><code>foo</code>\n===</p>`、```` ````foo````\n--- ```` 被拆成 `<p><code>foo</code></p>\n<hr>`、```` Title\n```foo```\n=== ```` 失败）；
    - `Tokenizer.list`（`endsListItem` 与 `canLazyContinueList`）在列表懒续行遇到三/四反引号代码片段（`- item\n```foo``` `）或列表项首行以反引号代码片段开头（`1. ```foo``` bar\n  baz`、`1. ```foo```\n  [r]: /u`）时误判为围栏代码块，提前截断列表项。
  - **极简改动（`src/rules.ts` 统一 `_fenceOpen`，净省 `-51 B` raw / `-14 B` gz）**：
    - 抽出 `_fenceOpen = '(?:`{3,}(?=[^`\\n]*(?:\\n|$))|~~~)'` 并复用到 `other.fencesBeginRegex` 与 `applyBlockInterrupts`（移除负向前瞻内冗余的 `[^\n]*(?:\n|$)` 并删除 `createLheading` 重复的 `/fences/g`），同时保持 3/4 反引号真围栏及含反引号的 `~~~a`b` 波浪线围栏完整生效。
  - **测试与审计**：新增 `test/specs/new/backtick_codespan_not_fence_interrupt.{md,html}`（12 组 `renderExact` 场景）与 `test/lab/spec-edge-cases.test.js` Round 20（4 预设、`fencesBeginRegex(1..4)` 契约及 3 组 `N=8,000–16,000` O(n) 测试）；同步刷新 `test/lab/oracle-hashes.json` 中受该修复影响的 fuzz 桶（42 篇 CM/GFM/Breaks 与 9 篇 Pedantic fuzz 文档均按 §4.5 修复，**14 篇仓库文档 28/28 零变化**）；`recheck --safe` **9/9 `// safe`**；长驻只读预提交审计 `880cf4fd` 给出 **`VERDICT: APPROVE`**（0 blocking / 0 non-blocking）。
  - **三组硬指标（vs `20e15f0` 永久基线）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`62,471 B` raw（较 Round 19 再降 `-51 B`，`-8,622 B` / `-12.13%` vs 基线） / `23,569 B` gz（`gz9 23,552 B`，较 Round 19 再降 `-14 B` gz，`+9.87%`，距 `23,596 B` 硬上限余量扩至 `+27 B`）**；UMD `63,351 B` raw / `23,964 B` gz。
    - **大文档 1 MB（交替对比基线，8/8 黄金 SHA-256 PASS）**：`realistic` GFM **`1.30×`** / CM **`1.21×`** · `prose` GFM **`3.77×`** / CM **`3.11×`** · `list` **`1.47×`/`1.34×`** · `table` **`1.27×`/`1.38×`** · `inline` **`1.16×`/`0.96×`**。
    - **小文档热态 & 5 进程冷启动**：`chat-1kb` **`1.62×`/`1.47×`** · `comment-5kb` **`1.23×`/`1.26×`** · `readme-20kb` **`0.99×`/`1.23×`** · 5 进程冷启动 1 KB **`24.18 vs 31.83 ms` (`0.76×`，提速 24%，Import `11.44 vs 15.97 ms`)**（快于 `commonmark.js 36.75 ms`、`markdown-it 80.35 ms`）。
  - **全门禁**：`lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · Specs **2095/2095** · Unit **275/276** · Lab **124/124**（Oracle 6/6、Extensions 19/19、Edge-cases 68/68、ReDoS 26/26 PASS、Fuzz 5/5）· `redos-inline-check` 24/24 LINEAR · `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC / 57 LINEAR）**。
- **前期已落地里程碑**：
  - **Round 1 (`8a9ea36`, #25)**：HTML/注释/CDATA/PI/声明/自动链接在链接文本中的优先级。
  - **Round 2 (`598b09f`, #27)**：链接 `href`/`title`、`def` 与围栏 info string 的转义 + 数字字符引用单遍解析。
  - **Round 3 (`687ca64`, #29)**：GFM §6.9 扩展 `www.` 自动链接前导边界强制检查。
  - **Round 4 (`d6764cc`, #31)**：CommonMark §4.7 / §6.3 链接引用定义标题/标签及 `parseInline` 标题拒绝跨空行。
  - **质量回溯严审 #1 (`b498402`, #33)**：只读审计 `3efd4cc2` 检出 10 项真问题全部先补复现测试并闭环，获 **`VERDICT: APPROVE`**。
  - **Round 5 (`dfb7ee8`, #35)**：GFM §4.10 表格制表符 `\t` 完整支持（`recheck` 8/8 safe，`880cf4fd` APPROVE）。
  - **Round 6 (`2365349`, #37)**：CommonMark 0.31.2 §4.7 链接引用定义 `def` 制表符 `\t` 支持（`-4 B` gz，`880cf4fd` APPROVE）。
  - **Round 7 (`45cf59e`, #39)**：GFM §6.9 扩展 URL 协议自动链接前缀边界（`sftp://`/`tftp://`/`foohttp://` 修复，`880cf4fd` APPROVE）。
  - **Round 8 (`2fa0493`, #41)**：CommonMark §6.2 / GFM §6.5 代理对字符 `prevChar` 强调/删除线修复（`-7 B` gz，`880cf4fd` APPROVE）。
  - **Round 9 (`72f412c`, #43)**：CommonMark §6.3 / RFC 3986 `cleanUrl` 裸 `%` 规范编码修复（`recheck` safe，`880cf4fd` APPROVE）。
  - **Round 10 (`7827e1b`, #45)**：CommonMark 0.31.2 §4.6 HTML Block Type 7 闭合标签单行边界修复（`recheck` 2/2 safe，`880cf4fd` APPROVE）。
  - **Round 11 (`939852f`, #47)**：CommonMark 0.31.2 §4.6 Type 1–6 HTML 块大小写/多行/EOF 打断统一修复（净省 `-36 B` gz，`recheck` 7/7 safe，`880cf4fd` APPROVE）。
  - **Round 12 (`e4648c6`, #49)**：CommonMark 0.31.2 §4.2 ATX 标题 ASCII 空格/制表符边界与首尾修剪修复（`recheck` 7/7 safe，`880cf4fd` APPROVE）。
  - **Round 13 (`ac71291`, #51)**：CommonMark 0.31.2 §6.6 内联 HTML 声明规范化（`-2 B` gz，`recheck` 2/2 safe，`880cf4fd` APPROVE）。
  - **Round 14 (`eea056a`, #53)**：CommonMark 0.31.2 §5.2 前导零 `0{0,8}1[.)]` 有序列表打断段落/列表/表格修复（`recheck` 4/4 safe，`880cf4fd` APPROVE）。
  - **Round 15 (`c0b7ebe`, #55)**：CommonMark 0.31.2 §4.7 / §6.3 链接引用定义与行内链接裸目标 `[\x00-\x20\x7f]` 对齐修复（`recheck` 2/2 safe，`880cf4fd` APPROVE）。
  - **Round 16 (`8cb93a4`, #57)**：CommonMark 0.31.2 §6.5 / §2.1 尖括号 URI 自动链接非 ASCII 空白与 DEL 边界修复（`-2 B` gz，`recheck` 2/2 safe，`880cf4fd` APPROVE）。
  - **Round 17 (`2a77997`, #59)**：CommonMark 0.31.2 §6.5 尖括号邮箱自动链接单段域名支持（`-5 B` gz，`recheck` 2/2 safe，`880cf4fd` APPROVE）。
  - **Round 18 (`27449b1`, #61)**：CommonMark 0.31.2 §6.3 行内链接与图片目标非 ASCII 空白保留（`0 B` raw，17/17 基准全胜，`880cf4fd` APPROVE）。
  - **Round 19 (`ae281f7`, #63)**：CommonMark 0.31.2 §4.3 / §5.2 Setext 标题列表打断与 ASCII 空行边界对齐（`-117 B` raw / `-5 B` gz，17/17 基准全胜，`recheck` 6/6 safe，`880cf4fd` APPROVE）。
  - **下一轮候选（已写入 `MEMORY.md`）**：当前 **`+27 B`** gzip 余量（近 15 轮最高充裕空间），可优先评估 CommonMark §4.3 Setext 标题首尾仅修剪 ASCII `[ \t]`、§4.7 `def` 999 字符标签上限、或再做一轮独立质量回溯审计 / 性能回退收回；另已记录 `8a9ea36` 引起的 `CM-652` `+38%` 性能回退二分定位结果，留待性能专题收回。
- **Updated**: `2026-11-29 21:33 +08:00` | **Branch**: `ai-lab/marked-perf-security` (HEAD `3563140` + docs sync; **0 dirty/untracked files**; 51 local commits awaiting GitHub re-auth to push)
- **Active Hard Rules (D1–D19 + `SUBAGENT_POLICY.md`)**: 0 runtime deps · 2095/2095 specs · 6/6 oracle · 19/19 `extensions-compat` · **D10/D15** (`lib/marked.esm.js` gzip hard cap **`<= 23,596 B` / `<= +10.0%`** over `21,451 B` baseline) · **D11/D13** (large-doc, small-doc, cold-start + bundle size in every `src/` commit) · **D18 + `SUBAGENT_POLICY.md`** (15-min quiet heartbeat `task-6464`, long-lived read-only Auditors `880cf4fd` & `3efd4cc2`, explicit `VERDICT: APPROVE` before commit).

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
4. **未改动历史遗留正则的静态 `recheck` 证明**：已对本次及历轮新增/改动的关键规则验证 `recheck` safe（含 Round 4 验证的 `block.normal.def`、`inline.normal.{link,reflink,nolink}` 与 Round 5 验证的 `other.tableHeader`/`tableAlign*`、`block.gfm.{table,lheading,paragraph}` 8/8 `// safe`），历史未改动的 `block.pedantic.html` 保持原样以维持规格兼容与体积预算（实测在 62 条扫描向量下均为 `LINEAR`）。

---

## 4. 工作区状态与待用户操作

- **工作区已完全清空（`git status` = 0 脏/未跟踪文件）**：
  - Theme #1 ReDoS 专题已完全收尾；用户可感知边缘场景 Round 1（`8a9ea36`）至 Round 20（`3563140`，反引号代码片段不误触发围栏打断）及质量回溯严审 #1（`b498402`）均已审计通过并提交，文档同步后工作区清零；15 分钟静默心跳运行于 `task-6464`。
- **推送本地已验证提交到 `github`**（51 笔本地提交，`7d7facd`..最新提交）：
  ```powershell
  gh auth refresh -h github.com
  git push github ai-lab/marked-perf-security
  ```
