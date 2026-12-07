# Hourly Brief — Marked Perf & Security Lab (V8 Cuts 7–12 + Batch 10A–10C 全程推送 `c8e73ca..9316bde` · 累计堆降 `-15.4%~-26.2%`)

## 0F. V8 Profiler 第二轮单刀优化 Cuts 7–12 + Batch 10A–10C + 严格回溯审计 #15（`8a7da40..9316bde`）

> **分支与远端同步**：`ai-lab/marked-perf-security`，`HEAD = 9316bde`（已纯快进同步 `0/0` 至 `github` fork `hezhaoqian1/marked.git`；上游 `origin` 未触碰）。
> **严格回溯审计 #15（`63e369d8` · 覆盖 `b33c719` + `ea723d4`）**：**`VERDICT: APPROVE`**（`0` P0/P1/P2；跨 5 预设 `0/6,000` diff、88 组定向边界用例 `0/440` diff、`redos-inline-check` 64/64、`extensions-compat` 35/35、`matchesFreshBuild: true`）。

### 1. 本轮 10 笔连续提交总表（全部经 `Pre-Commit Auditor` `APPROVE` + 全门禁逐刀推送）

| Commit | 阶段 / 改动 | `lib/marked.esm.js` (`raw` / `gz6` / `gz9` / HR) | 单项 vs 上一提交（`gc=0` 堆 & 延迟） | 小文档 & 冷启动 (`5r`) |
|---|---|---|---|---|
| **`8a7da40`** | `test(lab)`: Audit #14 `[P3-1]` `median3` + 交叉采样 `median3Pair`（10 处单次计时稳固化） | `70,637 / 27,447 / 27,437` (`+53` HR) | 100% 宿主机负载下 7/7 定向测试 + `eslint` 全过 | — |
| **`c8e73ca`** | **V8 Cut 7** (`Parser.ts`): `parseTokens` 本地栈扁平化（`+7/-6` 行，去元组与解构迭代器） | `70,640` (`+3`) / **`27,451`** (`+4`, `+49` HR) / `27,443` | **6/7 堆齐降**：`bq-code -2.95 MB (-7.49%)`、`ALL-10 -1.74 MB (-5.06%)`、`prose -4.58%`、`real-1mb -3.57%`、`inline -2.62%`、`list -2.54%` | 冷启动 **`39.13 ms`** |
| **`9c38872`** | **Batch 10A** (`marked.ts`): export-on-assign 去重 6 处 ESM 尾部重绑 `var` | `70,579` (`-61`) / **`27,432`** (`-19`, `+68` HR) / `27,423` | 仅模块初始化；18/18 ESM & 16/16 `marked.*` `===`；`test:umd` & `test:cjs` PASS | 零运行时影响 |
| **`65d7a8c`** | **Batch 10B** (`rules.ts`/`Tokenizer.ts`/`Lexer.ts`): 内联 3 处一次性 `edit()` 占位 + 去 6 处重复 `orig*` 别名 | `70,552` (`-27`) / **`27,379`** (`-53`, **`+121` HR**) / `27,372` | **176/176 编译正则字节一致**；对比 Cut 7 实测零堆/零速退步（`real-1mb 43.29 === 43.29 MB`） | 零运行时影响 |
| **`d5750a5`** | **V8 Cut 8** (`Lexer.ts`): `leadAt` 改 sticky `EMAIL_LOCAL_RE`/`EMAIL_DOM_RE` `.test()` | `70,580` (`+28`) / **`27,392`** (`+13`, **`+108` HR**) / `27,386` | **`inline` 堆 `-8.09 MB (-11.14%)`、中位 `+28.7%`（min `+44.0%`）**；`real-1mb -1.84%`、`bq -2.20%`、`ALL-10 -0.93%` | `chat 12.86/19.37`、`5kb 13.06 MB/s`、冷 `41.04 ms` |
| **`e49965d`** | **V8 Cut 9** (`Tokenizer.ts`): `appendBq` 首块跳过 `WeakMap` `tailCache.set`（2 行） | `70,587` (`+7`) / **`27,394`** (`+2`, **`+106` HR**) / `27,388` | **`bq-code` 中位 `+30.8%` (`140.5 vs 203.1 ms`, min `+17.3%`)、堆 `-1.62%`**；`ALL-10` GFM `+11.6%` / CM `+25.7%`；长行引用线性 `1.09×–1.50×` | `chat 11.08/16.42`、`5kb 10.19 MB/s`、冷 `42.05 ms` |
| **`607a7b3`** | **V8 Cut 10** (`Lexer.ts`): `lex()` `inlineQueue` 改下标循环去 `try/finally` `ArrayIterator` | `70,612` (`+25`) / **`27,408`** (`+14`, **`+92` HR**) / `27,402` | **7/7 堆齐降**：`table -1.57 MB (-2.06%)` / `+17.5%` med、`ALL-10 -1.69%`、`real-1mb -1.61%`、`prose -1.36%` | `readme-20kb 4.80/6.00 MB/s`、冷 `41.18 ms` |
| **`51d90c0`** | **V8 Cut 11** (`Renderer.ts`): `table()` 下标循环共享 `row()`（严格保留 header→body 调用序） | `70,605` (`-7`) / **`27,423`** (`+15`, **`+77` HR**) / `27,416` | **raw `-7 B` 且 7/7 堆齐降**：`table -2.90 MB (-3.88%)` / `+15.2%` med、`real-1mb -1.24%` / `+22.7%` med | 冷启动 **`39.06 ms`** 新低、`readme 4.30/8.06 MB/s` |
| **`23c4d40`** | **Batch 10C** (`Tokenizer`/`Lexer`/`helpers`): 去死代码 `queueStarts.push(-1)` + `for` 循环 + `btState` 下标 | `70,592` (`-13`) / **`27,411`** (`-12`, **`+89` HR**) / `27,404` | **省体积又提速降堆**：`list -1.21 MB (-1.89%)` / `+6.0%` med、`ALL-10 -1.17%` / `+2.3%`、`table +12.9%`、`prose +12.0%` | `chat 11.59/15.96 MB/s`、冷 `40.15 ms` |
| **`9316bde`** | **V8 Cut 12** (`Lexer.ts`): `#blockTokens` `frames.pop()` 5/11 元分分支下标读取 | **`70,650`** (`+58`, `+443` HR) / **`27,482`** (`+71`, **`+18` HR**) / **`27,471`** | **`list -5.02 MB (-8.15%)`、`bq-code -2.75 MB (-7.44%)`、`ALL-10 -1.87 MB (-5.78%)` / GFM `+19.7%`、`real-1mb -1.81 MB (-4.39%)`** | 同进程交叉 A/B 复核：`chat` 堆 `-17.32%`、`5kb` 堆 `-3.36%`（累 `-19.69%`）、`readme-20kb` 堆 **`-5.53%`**（累 **`-20.41%`**）、min `+8.4%`；冷 `42.07 ms` |

### 2. V8 Cuts 1–12 最终累计收益 vs `150df48` 固定底线（净 `+130 B gz6`，仍留 `+18 B` D20 HR / `+443 B` raw HR，11/11 SAME）

| 语料 | `150df48` 底线 (`gc=0` 堆) | **`9316bde` (Cut 12) `gc=0` 堆** | **累计堆降幅 vs `150df48`** | 备注 |
|---|---:|---:|---:|---|
| **`ALL-10-REAL` (853 KB)** | `38.82 MB` | **`30.53 MB`** | **`-8.30 MB (-21.37%)`** | GFM `1.68×` vs `20e15f0` |
| **`realistic-1mb`** | `50.31 MB` | **`39.44 MB`** | **`-10.87 MB (-21.60%)`** | `1.88×` vs `20e15f0` |
| **`stress-prose-1mb`** | `7.04 MB` | **`5.86 MB`** | **`-1.18 MB (-16.81%)`** | `1.92×` vs `20e15f0` |
| **`stress-list-1mb`** | `69.63 MB` | **`56.63 MB`** | **`-13.00 MB (-18.67%)`** | 单 Cut 12 降 `-5.02 MB` |
| **`stress-table-1mb`** | `90.00 MB` | **`71.84 MB`** | **`-18.17 MB (-20.19%)`** | `2.42×` vs `20e15f0` |
| **`stress-blockquote-code-1mb`** | `40.40 MB` | **`34.16 MB`** | **`-6.24 MB (-15.44%)`** | `1.91×` vs `20e15f0` |
| **`stress-inline-1mb`** | `87.33 MB` | **`64.41 MB`** | **`-22.92 MB (-26.24%)`** | 单 Cut 8 降 `-8.09 MB` |
| **`comment-5kb` / `readme-20kb` (小文档同进程 `gc=0`)** | `258.8 / 1,127.2 KB` | **`207.9 / 897.1 KB`** | **`-19.69% / -20.41%`** | `readme-20kb` `1.53× / 1.28×` vs `markdown-it` |

---

## 0E. V8 Profiler 单项优化总表（Cut 1–5 累计 + Cut 6 单项收官，`8154d85..ea723d4`，全部相对 `150df48` 固定底线）

> **分支与远端同步**：`ai-lab/marked-perf-security`，`HEAD = ea723d4`（已纯快进同步 `0/0` 至 `github` fork `hezhaoqian1/marked.git`；上游 `origin` 未触碰）。
> **执行纪律**：6 刀全部独立对照冻结的 **`150df48`**（Batch 9B）基线与上一提交，收益在噪声里的 **Cut 4（`inLink`/`paren` `+14 B gz6`）主动舍弃**；保留的 5 刀（Cut 1, 2, 3, 5, 6）每刀均经完整 3 组基准、`gc=0` 确定性堆对比、全量 2,474 门禁与预提交/回溯审计 `VERDICT: APPROVE`。

### 1. Cut 1–6 逐刀决策与体积/收益总表（含 Cut 1–5 累计小计 & Cut 1–6 最终累计）

| 阶段 / Commit | 改动 | 决策 | `lib/marked.esm.js`（`raw` / `gz6` / `gz9`） | 单项 vs 上一提交（`gc=0` 堆 & 延迟） | 累计 vs `150df48` 固定底线 | 审计 |
|---|---|---|---|---|---|---|
| **`150df48`**（固定底线） | Batch 9B 回收后基线 | BASE | `70,326` (`+767` HR) / **`27,352`** (`+148` HR) / `27,345` | — | `gc=0` 7/7 零触发基线 | `fd934308` + `63e369d8` `APPROVE` |
| **Cut 1** (`8154d85`) | `Renderer.ts`: `table()` `.map().join('')` → 内联 `for..of` | **KEEP** | `70,395` (`+69`) / **`27,360`** (`+8`, `+140` HR) / `27,354` | `table` **`+19.3%` med (`+6.6%` min)**、堆 **`-0.98 MB (-1.08%)`**；`real-1mb` 堆 `-1.16 MB` | `table -1.08%` 堆、`ALL-10` GFM `min +12.2%` / CM `+20.9%`；冷启动 `41.63 ms` | `fd934308` + `63e369d8` `APPROVE` |
| **Cut 2** (`e8d727e`) | `Lexer.ts:635`: `activeInlineDefer` 解构 → 下标读取（1 行） | **KEEP** | `70,402` (`+7`) / **`27,363`** (`+3`, `+137` HR) / `27,357` | **7/7 堆齐降**：`table -6.38 MB (-7.26%)`、`list -3.85 MB`、`ALL-10 -1.91 MB (-5.04%)`、`real-1mb -1.33 MB` | `table -8.72 MB (-9.67%)`、`real-1mb -3.00 MB (-5.98%)`、`ALL-10 -1.38 MB (-3.70%)`；冷启动 `40.19 ms` | `fd934308` + `63e369d8` `APPROVE` |
| **Cut 3** (`dab42a5`) | `Lexer.ts`: `FAST_TEXT_RE` → `/y` sticky + `.test(fullSrc)`（4 行） | **KEEP** | `70,443` (`+41`) / **`27,364`** (`+1`, `+136` HR) / `27,355` (`-2`) | **7/7 堆再齐降**：`inline -5.63 MB (-6.52%)`、`table -3.32 MB (-4.05%)`、`ALL-10 -1.53 MB (-4.21%)`、`real-1mb -1.66 MB`、`prose -6.08%` | `table -11.41 MB (-12.68%)`、`prose -9.08%`、`ALL-10 -3.29 MB (-8.66%)`、`real-1mb -4.33 MB (-8.56%)`、`inline -6.49 MB (-7.44%)` | `63e369d8` (Audit #14) `APPROVE` |
| **Cut 4** *(已回退)* | `Lexer.ts`: `inLink`/`paren` 预检守卫 | **DROP** | `70,486` (`+43`) / `27,378` (`+14`) *(已撤回)* | **0/7 堆下降**（`ALL-10 +1.18 MB`、`inline +1.28 MB`），延迟落入噪声 | 主动舍弃，保住 `14 B gz6` | — |
| **Cut 5** (`b33c719`) | `Lexer.ts:805-806`: `isPfx` 首字符门控（`H/h/F/f` 与 `m/x`，2 行） | **KEEP** | `70,493` (`+50`) / **`27,392`** (`+28`, **`+108` HR**) / `27,384` | **`inline` `+8.1%` med (`+10.3%` min)、堆 `-6.05 MB (-7.45%)`**；`ALL-10` GFM `+12.7%` med、堆 **`-1.04 MB (-2.92%)`**；`real-1mb` 堆 `-0.37 MB` | **【Cut 1–5 累计】**：仅 **`+167 B raw / +40 B gz6`**（`+108 B` HR）！`inline` **`+16.5%` med / `-11.49 MB (-13.25%)`**、`table` `-10.08 MB (-11.22%)`、`prose` `-10.07%`、`real-1mb` `-4.51 MB (-8.97%)`、`ALL-10` `-2.75 MB (-7.38%)`；冷启动 **`39.89 ms`**（`chat-1kb 74.8/53.8 µs`、`comment-5kb 444.9 µs`） | `fd934308` `APPROVE`（65,536 UTF-16 穷举 0 差异） |
| **Cut 6** (`ea723d4`) | `helpers`/`Tokenizer`/`Lexer`: 3 元组 `BacktickState [null,0,0]` + `matchCodespan` 直出 `codespan` | **KEEP** | **`70,637`** (`+144`, 累 `+311`, **`+456` HR**) / **`27,447`** (`+55`, 累 **`+95`**, **`+53` HR**) / **`27,437`** | **`ALL-10` GFM `+14.5%` med (`+5.1%` min)、堆 `-0.78 MB (-2.25%)`**；**`table` 堆 `-2.66 MB (-3.36%)` / `+4.1%` med (`+8.5%` min)**；`real-1mb` `+5.0%` med (`+18.1%` min)；`list` 堆 `-4.97 MB (-7.07%)` | **【Cut 1–6 最终累计】**：详见下表（仅 **`+95 B gz6`**，仍留 **`+53 B` gz6 / `+456 B` raw** 余量） | `fd934308` `APPROVE`（5,000 随机反引号差分 0 diff、40/40 边界全过） |

### 2. Cut 1–5 累计 vs Cut 1–6 最终累计对比（全语料相对 `150df48` 固定底线，`11/11 SAME`）

| 语料 | 体积 | `150df48` 底线 (`gc=0` 堆) | Cut 1–5 (`b33c719`) 相对底线 | **Cut 1–6 (`ea723d4`) 相对底线（堆 & 延迟）** | vs `20e15f0` |
|---|---:|---:|---|---|---:|
| **`ALL-10-REAL` (GFM)** | 846 KB | `37.94 MB` | 堆 `-7.38%` (`-2.75 MB`) · `min +4.4%` | 堆 **`-4.05 MB (-10.67%)`** · GFM **`+8.9%` med (`84.0ms`, `min 79.4ms +6.7%`)** · CM **`+5.3%` med (`min +11.4%`)** | **1.72×** |
| **`realistic-1mb`** | 1,025 KB | `49.21 MB` | 堆 `-8.97%` (`-4.51 MB`) · `+3.6%` med | 堆 **`-4.10 MB (-8.33%)`** · **`+16.7%` med (`112.5ms`, `min 88.0ms +16.1%`)** | **1.70×** |
| **`stress-table-1mb`** | 1,025 KB | `89.17 MB` | 堆 `-11.22%` (`-10.08 MB`) · `min +8.4%` | 堆 **`-12.72 MB (-14.27%)`** · **`min 101.5ms (+8.8%)`** | **1.69×** |
| **`stress-inline-1mb`** | 1,024 KB | `87.81 MB` | 堆 **`-13.25%` (`-11.49 MB`)** · **`+16.5%` med (`+14.6%` min)** | 堆 **`-12.43 MB (-14.16%)`** · **`+18.0%` med (`142.3ms`, `min +7.2%`)** | **1.68×** |
| **`stress-list-1mb`** | 1,024 KB | `72.11 MB` | `+3.0%` med | 堆 **`-6.83 MB (-9.47%)`** · **`+13.2%` med (`150.1ms`)** | **1.66×** |
| **`stress-prose-1mb`** | 1,024 KB | `6.99 MB` | 堆 `-10.07%` · `+4.5%` med | 堆 **`-0.76 MB (-10.85%)`** · **`+3.7%` med (`23.1ms`)** | **2.40×** |
| **`stress-blockquote-code-1mb`** | 1,024 KB | `41.66 MB` | 堆 `-7.19%` · `+8.1%` med | 堆 **`-1.62 MB (-3.88%)`** | **1.12×** |
| **冷启动 1 KB / 小文档 (5r)** | 1–20 KB | `41.09 ms` | 冷启动 **`39.89 ms` (`0.77×`)** · `chat-1kb 74.8/53.8 µs` · `comment-5kb 444.9 µs` | 冷启动 `44.17 ms` (`0.78×`) · `chat-1kb 96.4/57.8 µs` (`1.41×/1.76×`) · `comment-5kb 575.8/643.9 µs` (`2.08×/1.19×`) | **0.78×** 冷启动 |
| **体积 (`lib/marked.esm.js`)** | — | `70,326 / 27,352 B` (`+148` HR) | `70,493 / 27,392 B` (`+40 B gz6`, **`+108 B` HR**) | **`70,637 / 27,447 B`** (`+95 B gz6`, **`+53 B` D20 HR** / `+456 B` raw HR) · `.d.ts` `3` `#private;` / `0` 泄漏 | `< 20e` (`71,093 B`) |

*(注：Cut 6 实测期间抓到一个 V8 隐藏陷阱：2 元组 `[null, 0]` 写入 `state[2]` 触发数组扩容重分配，白吃 ~1.2 MB 堆；改为固定 3 元组字面量 `[null, 0, 0]` 后，`stress-table-1mb` 单项堆立降 `-2.94 MB`，释放全部收益。)*

---

## 0D. V8 Profiler 单项优化 Cuts 1–3 (`8154d85..dab42a5`) & 严格回溯质量审计 #14 (`VERDICT: APPROVE`)

> **分支与远端同步**：`ai-lab/marked-perf-security`，`HEAD = dab42a5`（已纯快进同步 `0/0` 至 `github` fork `hezhaoqian1/marked.git`；上游 `origin` 未触碰）。本轮按要求暂缓 Cut 4–6，回头完成全维度质量严审。

### V8 Cuts 1–3 单项落地与相对 `150df48` 固定底线收益（每刀独立交错 bench + `gc=0` 堆对比）

| Cut / Commit | 改动 | 体积（`raw` / `gz6` / `gz9`） | 单项 vs 上一提交（`gc=0` 堆 / 延迟） | 累计 vs `150df48` 底线 | 审计 |
|---|---|---|---|---|---|
| **`150df48`**（固定底线） | Batch 9B 回收后基准 | `70,326` (`+767` HR) / **`27,352`** (`+148` HR) / `27,345` | — | 基准 (`gc=0` 7/7) | `fd934308` + `63e369d8` `APPROVE` |
| **Cut 1** (`8154d85`) | `src/Renderer.ts`: `table()` `.map().join('')` → 内联 `for..of` | `70,395` (`+69`) / **`27,360`** (`+8`, `+140` HR) / `27,354` | `stress-table-1mb` **`+19.3%` med (`+6.6%` min)**、堆 **`-0.98 MB (-1.08%)`**；`realistic-1mb` 堆 **`-1.16 MB (-2.35%)`** | 同左；`ALL-10-REAL` GFM `min +12.2%` / CM `+20.9%`；冷启动 `41.63 ms` | `fd934308` + `63e369d8` `APPROVE` |
| **Cut 2** (`e8d727e`) | `src/Lexer.ts`: `activeInlineDefer` 解构 → 下标读取（1 行） | `70,402` (`+7`) / **`27,363`** (`+3`, `+137` HR) / `27,357` | **7/7 语料齐降**：`table -6.38 MB (-7.26%)`、`list -3.85 MB (-5.31%)`、`ALL-10 -1.91 MB (-5.04%)`、`real-1mb -1.33 MB (-2.74%)` | `table -8.72 MB (-9.67%)`、`real-1mb -3.00 MB (-5.98%)`、`ALL-10 -1.38 MB (-3.70%)`；冷启动 **`40.19 ms`** | `fd934308` + `63e369d8` `APPROVE` |
| **Cut 3** (`dab42a5`) | `src/Lexer.ts`: `FAST_TEXT_RE` 改 `/y` sticky + `.test(fullSrc)`（4 行） | `70,443` (`+41`, 累 `+117`, `+650` HR) / **`27,364`** (`+1`, 累 **`+12`**, **`+136` HR**) / **`27,355`** (`-2`) | **7/7 语料再齐降**：`inline -5.63 MB (-6.52%)`、`table -3.32 MB (-4.05%)`、`ALL-10 -1.53 MB (-4.21%)`、`real-1mb -1.66 MB (-3.47%)`、`prose -6.08%` | **`table -11.41 MB (-12.68%)`**、**`prose -9.08%`**、**`ALL-10 -3.29 MB (-8.66%)` (`+23.3%` med)**、**`real-1mb -4.33 MB (-8.56%)` (`min +14.2%`)**、**`inline -6.49 MB (-7.44%)` (`min +16.3%`)**；小文档 `chat-1kb 81.7/56.9 µs` (`2.03×/2.51×` vs `markdown-it`)、`comment-5kb 529.1/509.1 µs`、`readme-20kb 3,336.3/2,990.7 µs` | `63e369d8` (Audit #14) **`APPROVE`** |

### 严格回溯质量审计 #14（只读子代理 `63e369d8` · 覆盖 `7d3eb9d..dab42a5` 全部 7 笔核心改动）
- **最终结论**：**`VERDICT: APPROVE`** — **`0` `[P0]`、`0` `[P1]`、`0` `[P2]`**，全部 4 大审查维度 PASS：
  1. **规范测试退步**：**PASS** — `0 / 5,000` 篇差分 vs `150df48`（5 预设含 `\r\n`/`\0`/代理对/孤立反引号/波浪号/`urlFailEnd`/`iFrames`/`pairMap`/表格）；`0 / 192` `isHrLine`+`trimTrailingBlankLines` 差分 vs `20e15f0` & CM 0.31.2；`0 / 114` `Lexer.rules` 正则差分；`differential-oracle` **6/6 PASS**（2,028 篇 SHA-256 逐字节一致）；`test:specs` + `test:unit` + `oracle` + `ext` + `fuzz` **2,474/2,474 PASS**。
  2. **正则卡死 / ReDoS / `O(n²)`**：**PASS** — `recheck` 编程扫描 **10/10 SAFE/LINEAR**（`FAST_TEXT_RE /y`、`EMAIL_LEAD_RE`、`URL_CUE_RE` 等全安全）；`redos-inline-check.js` **64/64 PASS（0 SUPERLINEAR，12/12 语义/安全 PASS）**；新增 **13/13** Cut 3 & Batch 9B 扩展向量全部线性（`0.07×–2.16×`）。
  3. **打包体积预算 & `.d.ts` 卫生**：**PASS** — 磁盘 `lib/marked.esm.js` = **`70,443 B` raw (`+650 B` HR) / `27,364 B` gz6 (`+136 B` HR) / `27,355 B` gz9**，`matchesFreshBuild: true`（`70,443 === 70,443`）；`lib/marked.d.ts` 精确 `3` 处 `#private;`、`0` 内部字段泄漏；`test:budget` 2/2、`test:lint` 0 警、`test:types` PASS。
  4. **扩展兼容**：**PASS** — `extensions-compat` **35/35 PASS**；`hooks: { emStrongMask: undefined/null/false/0/'' }` 10/10 对齐 `20e15f0`；事后 monkey-patch `Hooks.prototype.emStrongMask` 生效；8 条畸形自定义 inline 正则（含负 `lLength` 前瞻 `/^\*(?=(.+))/`）安全收敛；`Renderer.table` 子类 `null`/`undefined`/`''`/number/`return false`/稀疏数组 7/7 对齐 `20e15f0`。
- **非阻塞 `[P3]` 记录**：
  - `[P3-1]`：`test/lab/spec-edge-cases.test.js` 中 5 处单次 `performance.now()` 计时断言在 Windows GC 尖峰下偶发抖动（`redos-inline-check.js` 中位数计时 64/64 稳定通过），后续可改为 3 次中位数消抖。
  - `[P3-2]`：`Renderer.table` `for..of` 恢复上游 `20e15f0` 的 `+=` 语义并额外支持 `Set` 等可迭代对象（信息提示）。

---

## 0C. Batch 9A/9B 可读瘦身（`-305 B raw / -144 B gz6`，余量回到 `+148 B`）& V8 Profiler 固定基线 (`150df48`)

> **分支与远端同步**：`ai-lab/marked-perf-security`，`HEAD = 150df48`（已纯快进同步 `0/0` 至 `github` fork `hezhaoqian1/marked.git`；上游 `origin` 未触碰）。

### 核心提交清单（`57ec421..150df48`）

| Commit | 摘要 | `lib/marked.esm.js` (`raw` / `gz6` / `gz9`) | 审计与门禁 |
|---|---|---|---|
| **`57ec421`** | `refactor(lexer)`: **Batch 9A**（仅 `src/Lexer.ts`）：删 `V7m` 遗留死函数 `delimMask`、简化 `emStrongMask` 空值合并、复用局部 `t`、去 Pass-2 `pv` 临时变量、合并 `leadAt` 守卫、删 `activeInlineDefer[1]` 恒真分支、收口 `openMask`/`pfxOk`（短路 `wwwBadAt`）、`#maskBlocks` 改 `len` | `70,479` (`-152`, `+614` HR) / **`27,395`** (`-101`, **`+105` HR**) / `27,387` | `fd934308` **`APPROVE`**；5,000 篇差分 0 diff；`test:specs` 2,156/2,156、`test:unit` 277/277、`oracle` 6/6、`extensions` 35/35 |
| **`306843a`** | `test(gfm)`: 恢复 `em-www-und-email`（`_www._a@b.com_`）双端对齐断言（`7d3eb9d` 已修复匹配 CM/mdit/`20e15f0`/`mExt`） | 同 `57ec421` | `spec-edge-cases` GFM §6.9 PASS、`eslint` 0 警 |
| **`150df48`** | `refactor`: **Batch 9B**（`Tokenizer.ts` / `helpers.ts` / `Parser.ts` / `rules.ts`）：`execMaskedLink` 提 `.exec(mSrc)`、`isHrLine` 合并首字符判断、`appendBq`/`stripQuoteMarkers` 简化、`#appendDedentedLinesToItem` 必传 `dedentedStr`、`list` `const bull` 与 `deferItems` 去冗余参数、`#delimSpan` 去恒真 `text.length < src.length`、`trimTrailingBlankLines` 合并 `nl < 0`、`Parser` 提 `isFmt`、`rules` `edit()` 非变异循环（主动回退会破坏按索引拷贝单测的 `Instance.pushValues` `for..of` 与慢 `1.32×` 的 `lastCodePoint` slice） | **`70,326`** (`-153`, 累 `-305`, **`+767` HR**) / **`27,352`** (`-43`, 累 **`-144`**, **`+148` HR**) / **`27,345`** | `fd934308` **`APPROVE`**；**292/292** 编译正则逐字节一致；`test:specs` 2,157/2,157、`unit`+`oracle`+`ext`+`fuzz` 317/317、3,000 篇差分 0 diff |

### 冻结 V8 Profiler 前置基准底线（`HEAD = 150df48`，后续每项单独对比此底线）
- **产物快照**：`scratch/150df48-esm.js` · 基线存档：`scratch/v8-perf-baseline.{txt,json}` & `scratch/v8-perf-baseline-small.txt`
- **Group 3（体积 & `.d.ts`）**：**`70,326 B` raw（`+767 B` HR `<= 71,093 B`）/ `27,352 B` gz6（`+148 B` HR `<= 27,500 B`）/ `27,345 B` gz9**；`.d.ts` 精确 `3` 处 `#private;`、`0` 内部泄漏。
- **Group 1A–1D（9 轮交替大文档 + `--max-semi-space-size=512` 5 轮中位数 `gc=0` 确定性堆分配）**：

| 语料 | 体积 | `20e15f0` med (min) | **`150df48` med (min)** | vs `20e15f0` | **`150df48` `gc=0` 堆分配** |
|---|---:|---:|---:|---:|---:|
| `real-readme` (4 docs) | 248 KB | 36.9ms (27.2) | **27.5ms (21.6)** | 1.34× | — |
| `real-longdoc` (3 docs) | 254 KB | 62.5ms (45.6) | **36.4ms (27.7)** | 1.72× | — |
| `real-changelog` (3 docs) | 335 KB | 143.8ms (61.8) | **81.7ms (42.7)** | 1.76× | — |
| **`ALL-10-REAL` (GFM)** | **837 KB** | 402.5ms (272.4) | **245.3ms (133.0)** | **1.64×** | **`37.88 MB` (`gc=0`)** |
| `ALL-10-REAL` (CM) | 837 KB | 229.6ms (153.3) | 256.7ms (**124.4**) | 0.89× (`min 1.23×`) | — |
| `realistic-1mb` | 1,025 KB | 265.4ms (196.9) | **172.9ms (150.1)** | **1.53×** | **`50.48 MB` (`gc=0`)** |
| `stress-prose-1mb` | 1,024 KB | 69.6ms (60.5) | **31.6ms (26.3)** | **2.20×** | **`7.06 MB` (`gc=0`)** |
| `stress-list-1mb` | 1,024 KB | 236.5ms (226.0) | **176.3ms (149.4)** | **1.34×** | **`72.00 MB` (`gc=0`)** |
| `stress-table-1mb` | 1,025 KB | 278.3ms (240.3) | **155.3ms (137.8)** | **1.79×** | **`90.37 MB` (`gc=0`)** |
| `stress-blockquote-code-1mb` | 1,024 KB | 115.8ms (112.2) | **92.9ms (70.9)** | **1.25×** | **`41.96 MB` (`gc=0`)** |
| `stress-inline-1mb` | 1,024 KB | 265.4ms (244.0) | **197.1ms (174.3)** | **1.35×** | **`87.35 MB` (`gc=0`)** |

- **Group 2（小文档 & 冷启动，5r）**：冷启动 1 KB **`41.09 ms`**（`import 22.90 + parse 18.16`，快于 `commonmark.js 65.84 ms`、`markdown-it 95.89 ms`）；`chat-1kb` `139.4 / 109.9 µs`（`6.90 / 8.75 MB/s`）；`comment-5kb` `860.6 / 685.6 µs`（`5.57 / 7.00 MB/s`）；`readme-20kb` `4,276.8 / 3,571.2 µs`（`4.57 / 5.48 MB/s`）。

---

## 0B. 审计 #12 (7/7) + Batch 8A/8B/8C + 审计 #13 (`7d3eb9d` Two-Pass `pairMap` · 双审 `VERDICT: APPROVE`)

> **分支与远端同步**：`ai-lab/marked-perf-security`，`HEAD = 7d3eb9d`（已纯快进同步 `0/0` 至 `github` fork `hezhaoqian1/marked.git`；上游 `origin` 未触碰）。

### 核心提交清单（`d9f39c3..7d3eb9d`）

| Commit | 摘要 | `lib/marked.esm.js` (`raw` / `gz6` / `gz9`) | 审计与门禁 |
|---|---|---|---|
| **`d9f39c3`** | 关闭 Audit #12 `[P1-2]`（7/7 全清：`LeadMap V9d` + 单调 `leadChk` + `origN` + `i = li.e`）+ `Parser.ts` `TextRenderer` 主渲染防爆栈 + `T1–T5` 瘦身 | `70,942` (`+151`) / `27,471` (`+29`) / `27,457` | `fd934308` + `63e369d8` 双 `APPROVE`；10k split-closer fuzz `0` diff |
| **`6cb1b86`** | `refactor`: **Batch 8A** (`rules`/`helpers`/`Instance`/`Renderer`)：合并 `buildRDelim`、派生 `lheadingGfm`、Smi-safe `splitCells`（`i < len ? charCodeAt(i) : -1`，修复越界 `NaN` 去优化） | `70,840` (`-102`) / `27,414` (`-57`, `+86` HR) / `27,399` | `292/292` 正则一致；3,308 篇 0 diff；`fd934308` + `63e369d8` `APPROVE` |
| **`97f5ec0`** | `refactor`: **Batch 8B** (`Tokenizer.ts`)：去 sticky `TBL_L2`、无分支 `lastLineOf`、缓存 `r/ped/bqS/st`、提取 `isEscEnd` | `70,615` (`-225`) / `27,385` (`-29`, `+115` HR) / `27,374` | 3,308 篇 0 diff；`stress-table-1mb +6.5%`；`fd934308` + `63e369d8` `APPROVE` |
| **`15e2e8a`** | `refactor`: **Batch 8C** (`Lexer.ts`)：清冗余别名（保留提升的 `URL_CUE_RE` 与 `ext?.startInline` 守卫）、删死分支 `nextSetext === Infinity` | `70,547` (`-68`, 累 `-395`) / `27,346` (`-39`, 累 `-125`, `+154` HR) / `27,338` | 3,308 篇 0 diff；`stress-inline-1mb +11.8%`；`fd934308` + `63e369d8` `APPROVE` |
| **`7d3eb9d`** | `fix(gfm)`: **关闭 Audit #13 `[P1-1]`（`V7m` 精确两趟 `pairMap` 取代启发式 `openMask` 扫描）**：`leadAt()` sticky `EMAIL_LEAD_RE`、Pass 2 LIFO `pStack`（含 `pStack.at(-1) < pos` 过期帧清理防崩溃/截断）、`pm[pos + n] > 0` 拆分开符保护、`end > leadChk + 3` + `noEmailDot`/`noEmailEnd`、`wwwBadAt()` + `pairMap[-end]` 帧级缓存（`urlBadLim`, `split('.', 3)`） | **`70,631`** (`+462` HR) / **`27,496`** (`+4` HR) / **`27,484`** | **`fd934308` + `63e369d8` 双 `APPROVE`**；`test:specs` 2,156/2,156、`test:unit` 277/277、`lint` 0 警、`A13` ReDoS **14/14 `LINEAR`** |

### 为何用 `V7m` 替代 `V6` & 50,000 纯 Email 对抗样本 10 条差异核查结论
- 此前 `V6` 在双审中被 **BLOCK**（检出 3 类 Email-only `[P1]` 缺陷：`@` 前超量闭合符吞强调 `_x ._a__@b.c`、`f === 3` Rule 9/10 漏检 `__x ._@b.c___`、`http://`/`www.` 正负缓存互染 `_x http://a_b.c/._d@e.f_` / `__b*www.a@b.c-\_x/__\_!`）。`V7m` 用统一精确两趟 `pairMap` 一次性全部根除，顺带解决 `http://`/`www.` 幽灵开符（`_x http://a.b/_c_`、`*x http://a.b/*c*`、`~~x http://a.b/~~c~~`），且 `raw` 体积比 `V6` 反小 **`-152 B`**。
- Round-2 双审检出的 2 个 `[P0]`（`[P0-1]` 反引号/`\`+`<` 跳过闭合符导致 `pStack` 过期抛 `TypeError` 或 URL 截断、`[P0-2]` 同 `end` 帧重复 `_www.` `42.7×` `O(N²)`）已在 `7d3eb9d` 全数根除（`same-end-dots-4n` @ 16k `3,179.5 ms → 141.3 ms`，`1.49×` 线性；Oracle `doc 328` 自动恢复原 SHA-256）。
- **50,000 篇纯 Email 对抗差分中 10 条 `old === mExt && V7 !== mExt` 差异逐条核查（对比 `mExt`、`20e15f0`、`commonmark@0.31.2`、`markdown-it`）：`0` 条真退化**：
  - **8 / 10（#2, #3, #4, #5, #6, #8, #9, #10）**：`V7` 与 **`commonmark@0.31.2` 和 `markdown-it` 逐字节完全一致**（如 `***_____@b.c_*xmpp:._@b.c___` → `***___<strong>@b.c_*xmpp:.<em>@b.c</em></strong>`），属于修复 `mExt`/`20e15f0` 在 `_____`（`n=5`）`f===3` 上的旧 Rule 9/10 缺陷。
  - **2 / 10（#1 `_____!+@mailto:_@b.c___mailto:@b.c_\_-`、#7 `_\_-__@b.c_axmpp:__***@__@b.c_+@`）**：`V7` 同样与 **`commonmark@0.31.2` 和 `markdown-it` 的外层强调配对一致**（`_____` 不配对、`***@` 不加粗）；`mExt` 是因 `t.url` 吞掉内层 `_` 后误配了外层定界符。
- **已登记的微小非阻塞边界**：
  - `test/lab/oracle-hashes.json` 全量 2,028 篇仅变 2 篇（净 `-1 B / 771,317 B`，仓内 14 篇 / CM 500 篇 / Pedantic 500 篇全 0 变化）：`doc 88`（`+6 B`，`V7m === mExt` 正向修复）、`doc 33`（`-7 B`，`P2` 畸形未闭合反引号内嵌于 `https://` URL 导致 Pass-2 反引号奇偶翻转）。
  - `P3`：`wwwBadAt` 为保持跨嵌套 `_` 闭合符不相交 `O(n)` 仅剥离尾 `.` 不剥 `_`，外层失败 `www.` 域内嵌套以 Rule 9/10 阻塞的 `__..` 结尾的 `www.`（如 `_www.x._www.a.__.._.e_`）保持纯文本。

### 三组强制基准（`HEAD = 7d3eb9d`，共享宿主机负载较高，已配 `gc=0` 精确堆分配佐证）

#### Group 1：10 篇真实大文档（`828 KB`，9 轮交替，Parity `10/10 SAME`）+ 1 MB 合成语料（`6/6 SAME`）
| 语料 | 体积 | `20e15f0` (ms) | `ceb4c39` (ms) | `7d3eb9d` (ms) | vs `ceb4c39` | vs `20e15f0` | `gc=0` 堆分配 vs `15e2e8a` |
|---|---:|---:|---:|---:|---:|---:|---:|
| Real README (4 docs) | 248 KB | 70.50 | 64.52 | **42.02** | **+34.9%** | **1.68×** | — |
| Real LongDoc (3 docs) | 245 KB | 132.65 | 104.74 | **86.86** | **+17.1%** | **1.53×** | — |
| Real CHANGELOG (3 docs) | 335 KB | 195.96 | 163.00 | **145.59** | **+10.7%** | **1.35×** | — |
| **ALL 10 Real Docs (GFM)** | **828 KB** | **464.46** | **323.57** | **280.68** | **+13.3%** | **1.65×** | `-1.1%` |
| ALL 10 Real Docs (CM) | 828 KB | 410.32 | 273.50 | 315.43 | -15.3%* | 1.30× | — |
| `realistic-1mb` | 1,025 KB | 454.64 | 355.63 | **297.78** | **+16.3%** | **1.53×** | **`-6.64%`** (`-1.97 MB`) |
| `stress-table-1mb` | 1,025 KB | 738.57 | 481.12 | **456.27** | **+5.2%** | **1.62×** | `84.04 MB` (基线 `84.22 MB`) |
| `stress-list-1mb` | 1,024 KB | 613.00 | 467.57 | **464.40** | **+0.7%** | **1.32×** | — |
| `stress-prose-1mb` | 1,024 KB | 135.31 | 60.12 | 79.18 | -31.7%* | 1.71× | — |
| `stress-blockquote-code-1mb` | 1,024 KB | 281.16 | 209.71 | 237.17 | -13.1%* | 1.19× | — |
| `stress-inline-1mb` | 1,024 KB | 424.30 | 420.73 | 533.65 | -26.8%* | 0.80×* | **`-7.41%`** (`93.38→86.46 MB`, **`-6.92 MB`!**) |

*\*宿主机本轮存在并发抢占（未改动的 `stress-prose-1mb` 与 CM 同步抖动）；`gc=0` 单线程堆分配证实 `7d3eb9d` 因内置 `leadAt` sticky `EMAIL_LEAD_RE` 消除了 6 万+ 次无效 `t.url()`，`stress-inline-1mb` 净降 **-6.92 MB (-7.41%)**、`realistic-1mb` 净降 **-1.97 MB (-6.64%)**。*

#### Group 2：小文档与冷启动（`small-doc-bench.js --rounds 5`，vs `20e15f0`）
- **冷启动 1 KB（5 独立进程中位数）**：`51.15 →` **`40.75 ms`**（**`0.80×` / `-20.3%`**；快于 `commonmark.js` `62.23 ms` 与 `markdown-it` `113.72 ms`）
- **`chat-1kb` (1,008 B)**：GFM **`79.1 µs` (`12.15 MB/s`, `1.73×`)** / CM **`57.4 µs` (`16.75 MB/s`, `1.66×`)**（`2.11× / 1.98×` vs `markdown-it`）
- **`comment-5kb` (5,031 B)**：GFM **`547.7 µs` (`8.76 MB/s`, `3.29×`)** / CM **`567.5 µs` (`8.45 MB/s`, `3.26×`)**（`1.84× / 1.26×` vs `markdown-it`）
- **`readme-20kb` (20,516 B)**：GFM **`3,110.9 µs` (`6.29 MB/s`, `2.54×`)** / CM **`2,377.0 µs` (`8.23 MB/s`, `1.78×`)**（`1.70× / 1.71×` vs `markdown-it`）

#### Group 3：打包体积与 `.d.ts` 卫生（`lib/marked.esm.js`）
- `20e15f0`（上游基线）：`71,093 B` raw / `21,451 B` gz6 / `21,399 B` gz9
- `ceb4c39`（Batch 5–7 前）：`69,158 B` raw / `27,458 B` gz6 / `27,444 B` gz9
- **`7d3eb9d`（当前 `HEAD`）**：**`70,631 B` raw（`+462 B` 余量）/ `27,496 B` gz6（`+4 B` D20 余量）/ `27,484 B` gz9**；`lib/marked.d.ts` 精确 `3` 处 `#private;`，`0` 内部字段泄漏。

### V8 Perf Profiler（`d4d64d1a`）热点清单 & 下一步优化路线
- 基线 `15e2e8a` 证实 `stress-table-1mb` 的 GC 大头（23.3%–29.2%）**不在 `Tokenizer.table` `splitCells`（仅 `-0.4%` 堆）**，而在 **`Renderer.table` 每行 `.map().join('')` 闭包+数组**（4.6% CPU，`-2.1 MB`）和 **`inlineTokens` 每次调用的解构/正则数组分配**（53,752 次/篇）。
- Top 5 候选（`#4b` `EMAIL_LEAD_RE` 已随 `7d3eb9d` 落地）：
  1. `Lexer.ts` `activeInlineDefer` 解构改下标（`+1 B gz6`）：全语料堆降 **`-1.4% ~ -3.5%`**（`table -1.19 MB`）。
  2. `Lexer.ts` `FAST_TEXT_RE` 改 `/y` sticky + `.test(fullSrc)`（`+7 B gz6`）：堆降 **`-3.2% ~ -5.9%`**（`inline -5.5 MB`、`table -2.7 MB`）。
  3. `Renderer.ts` `table` `.map().join('')` 改 `for..of`（`+4 B gz6`）：`table` 堆降 **`-2.6%` (`-2.1 MB`)**、省 4.6% CPU。
  4. `Lexer.ts` `isPfx` 首字符门控（`+28 B gz6`）：`inline` 堆降 **`-7.4%` (`-6.9 MB`)**。
  5. `Tokenizer.ts`/`Lexer.ts` 复用 `findClosingBackticks` 直出 `codespan`（`+67 B gz6`）：`real-10docs`（8,774 处）堆降 **`-2.9%` (`-1.06 MB`)**。
- **下一步**：当前 D20 余量仅 **`+4 B` gz6**，先用小步可读重构腾出 `~30–60 B` gz6，再逐笔落地 `Renderer.table for..of` → `activeInlineDefer` 下标 + `FAST_TEXT_RE /y` → `isPfx` 门控，每笔带齐 3 组基准 + 预提交审计 + 立即推送 `github`。

---

## 0A. 严格回溯审计 #10 全闭环（`21f02bf` + `796cfa0` + `bundle-budget.test.js` · 双审 `VERDICT: APPROVE`）

- **双审全闭环**：`Pre-Commit Auditor`（`fd934308`）逐笔 `VERDICT: APPROVE`；`Strict Retrospective Auditor`（`4478a01a`）对 `ba8433f..855c7d1` 与新增自动化体积门禁 `test/lab/bundle-budget.test.js` 一次给出 **`VERDICT: APPROVE`（0 阻塞 / 0 回归）**：6,000 篇 4 预设 HTML + AST 差分 `0/6,000` 差异、BMP 穷举 `0/131,072` 差异、全 24 方法 `return false` 扩展 `0/96` 差异、`recheck` 全部 safe、`matchesFreshBuild: true`、`.d.ts` 0 泄漏。
- **动手前实测基线剖面（`5e79a50`，V8 `inspector` CPU Profiler + 真实 `for-of` 队列分阶段计时）**：
  - `realistic-1mb`：`block 29%` · **`inlineTokens 60%`**（`iq=14,635`）· `render 11%`；V8 自耗时 `inlineTokens 22.1%` + `GC 10.5%` + `lex 5.0%`
  - `stress-table-1mb`：`block 16%` · **`inlineTokens 62%`**（`iq=45,684`）· `render 22%`；V8 自耗时 `inlineTokens 25.3%` + **`GC 20.0%`** + `lex 7.7%`
  - `stress-inline-1mb`：`block 4%` · **`inlineTokens 86%`**（`iq=2,440`）· `render 10%`；V8 自耗时 **`GC 25.2%`** + `inlineTokens 24.9%` + `lex 6.1%`
  - `stress-list-1mb`：**`block 58%`** · `inlineTokens 33%`（`iq=12,792`）· `render 9%`（根因：`TBL_L2` 在 0 表文档误触 `4,264` 次 `tableHeader.exec`，`SETEXT_RE` 单行项空跑 `7,337` 次）
  - `readme-20kb`：`block 38%` · **`inlineTokens 54%`**（`iq=318`）· `render 9%`；包体前三模块：`Tokenizer.ts 39.9% (27,362 B)`、`Lexer.ts 22.0% (15,078 B)`、`rules.ts 15.3% (10,517 B)`。
- **两笔本地提交 + 自动化体积预算门禁**：
  1. **`21f02bf`** — `refactor: compact countdown loops, optional chains, and helper bindings (-60 B gz6)`：`69,251 → 69,098 B` raw（`-153 B`） / **`27,489 → 27,429 B` gz6（`-60 B`，余量 `71 B`）** / `27,414 B` gz9。
  2. **`796cfa0`** — `perf: tighten table align lookahead, skip single-line setext scans, and remove inline fast-path allocations`（2 文件 `+13/-10` 行）：`69,098 → 69,158 B` raw（较 `ba8433f` **`-93 B`**） / **`27,429 → 27,458 B` gz6（`+29 B`；较 `ba8433f` 净减 `-31 B`，距 `27,500 B` 硬上限余量 `42 B`）** / `27,444 B` gz9。
  3. **`test/lab/bundle-budget.test.js`**：自动化断言 `lib/marked.esm.js` `gz6 <= 27,500 B`、`raw <= 71,093 B`、`lib/marked.d.ts` 零内部泄漏（2/2 PASS）。
- **本轮完整同进程 3 路轮换 Before（`ba8433f`）→ Mid（`21f02bf`）→ After（`796cfa0`）实测（全部 12 项语料 Parity 100% PASS）**：
  - **1 MB（7 轮交替）**：`stress-prose-1mb` `186.1 → 112.0 → 126.4 ms`（`1.47×` vs `ba8433f`） · `stress-table-1mb` `344.7 → 354.9 → 275.5 ms`（**`1.25×` / `1.29×` vs `21f02bf`**） · `stress-list-1mb` `341.9 → 322.0 → 291.7 ms`（**`1.17×` / `1.10×`**；静载 2 路 `185.4→143.8 ms 1.29×`） · `stress-inline-1mb` `358.2 → 282.1 → 328.5 ms`（`1.09×`；静载 2 路 `217.9→194.4 ms 1.12×`） · `stress-blockquote-code-1mb` `200.7 → 152.1 → 197.1 ms`（`1.02×`） · `realistic-1mb` `158.3 → 207.2 → 195.9 ms`（`1.06×` vs `21f02bf`；静载分阶段 `block 38.38→34.34 ms 1.12×` / `inline 75.64→71.02 ms 1.06×` / `total 134.74→123.58 ms 1.09×`）；vs `20e15f0`：`list-1mb 1.53×/1.45×`、`table-1mb GFM 1.19×`、`inline-1mb 1.38×/1.20×`、`prose-1mb 2.94×/1.92×`、`realistic-1mb CM 1.15×`。
  - **小文档（25 轮交替）+ 冷启动**：`readme-20kb` GFM `15,224 → 19,591 → 9,448 µs`（**`1.61× / 2.07×`**）· CM `2,162 → 2,175 → 1,922 µs`（**`1.12× / 1.13×`**）· `chat-1kb` CM `260 → 316 → 252 µs`（`1.03× / 1.25×`）· `comment-5kb` GFM/CM `1.01× / 1.03×` vs `21f02bf`；vs `20e15f0`：冷启动 1 KB **`57.96 → 42.26 ms (0.73×)`** · `chat-1kb 1.52×/1.48×` · `comment-5kb 1.29×/1.11×` · `readme-20kb` 交替 `1.01×/1.07×`。

---

## 0. 严格质量回溯审计 #9 全闭环（`b31b4fd` + `ba8433f` · 双审 `VERDICT: APPROVE`）

- **双审计全闭环**：针对用户抽查并要求的只读严格质量复审（覆盖规范回归、ReDoS/复杂度、打包体积超预算、扩展兼容四维），`Strict Retrospective Auditor`（`4478a01a`）首轮检出 5 项真实问题（`1 [P0]` + `4 [P1]`）、次轮与 `Pre-Commit Auditor`（`fd934308`）共同检出 2 项新增回归（`1 [P0]` Mod-3 水位线覆写、`1 [P1]` `>\t\t` 列位偏移）。全部 7 项问题已于 **`ba8433f`** 根除并获双审最终 **`VERDICT: APPROVE`**。
- **核心改动摘要**：
  1. **`[P0]` 消除 `noUrlEnd` & Mod-3 `O(n²)` 水位线覆写 (`src/Lexer.ts`)**：`open` 扩为 `Int32Array(40)`（`[0..13]` 计数、`[14..27]` 统一 `/[\s<]/` + 任意活跃闭合符裁剪缓存、`[28..33]` 分 `_` 桶 `urlBadEnd`、`[34..39]` 分 `_` 桶 `noEmailBefore`），合并更新与 `minU` 选择循环，引入 `delimMask` `O(1)` 预检并收紧 `URL_PREFIX_RE` / `mailto:` / `xmpp:`；所有对抗向量精确 `2.00×` 线性（`fnEmail` `5,981→31.7 ms` `189×`、`audit-3-www-plus` `2,884→25.1 ms` `115×`、`star-mailto-tilde` `1,469→18.9 ms` `78×`），缓存关闭纯优化不变式 `0 / 15,013` 差异；`benchmarks/lab/redos-inline-check.js` 扩至 **38 向量**（`37 LINEAR / 1 WATCH (3.48ms) / 0 SUPERLINEAR`, `12/12` 语义 PASS）。
  2. **`[P1]` CommonMark Rule 9/10 `urlCloseMask` & pre-`@` 闭合符 (`src/Lexer.ts`)**：14 槽 `delimSlot`/`urlCloseMask` 与摊还 `O(1)` `opStack` 弹栈统一至 `processDelims` 与 `inlineTokens`，移除 pre-`@` 跳过与伪 fallback 重试；`0/17` 精确对齐 `mExt`、`0/120` 全 24 方法 no-op `return false` 差异，修复 Oracle `#394/#406`。
  3. **`[P1]` CommonMark §2.2 引用块多列表项、双 Tab 与 HR (`src/helpers.ts`)**：`listLim = lm[0].length` + `fDepth` + `!other.hrRegex(4).test(content)` + `col < contentCol + listLim + 4` 保持 `>\t\t` 列位 + `depth !== fDepth` 重置；3,000 篇随机差分 vs `commonmark@0.31.2` **`750` 修复 / `0` 回归**；`test/specs/new/blockquote_tab_before_list.{md,html}` 新增 10 条 `renderExact: true` 用例；同步 15 篇经核实 fuzz Oracle 文档（`0/28` 仓内文档、`0/500` pedantic）。
  4. **`[P1]` `mergePara` 扩展兼容 (`src/Lexer.ts`, `src/Tokenizer.ts`)**：绑定 `origGfmParagraph` / `stockLhRule` 与 `activeDefer[2]` built-in token 身份（`finally` 清零），自定义 `rules.block.{paragraph,lheading}` 与 `return false` 透传均与 `20e15f0` 逐字节一致。
  5. **`[P1]` 零行为变更体积压缩 (`src/{Instance,Lexer,Parser,Renderer,Tokenizer,helpers,rules}.ts`)**：`b31b4fd`（`-58 B` gz6）+ `ba8433f` 压舱后严守 D20 `<= 27,500 B` 硬上限。
- **三组强制指标（`HEAD = ba8433f`）**：
  - **打包体积（`lib/marked.esm.js`）**：**`69,251 B` raw（`-2.6%` vs `20e15f0` `71,093 B`） / `27,489 B` gz6（距 `27,500 B` 上限余量 `11 B`） / `27,474 B` gz9**；`lib/marked.d.ts` **0 内部泄漏**（仅 3 处上游 `#private;`）。
  - **1 MB 大文档**：7 轮交替 vs `b31b4fd` 零回退（`realistic 1.04×`、`list 1.06×`、`table 1.00×`、`inline 0.99×`）；交替 vs `20e15f0`：`realistic GFM 1.05×`、`prose 3.09× / 3.25×`、`list 1.06× / 1.25×`、`table CM 1.14×`、`inline 1.31× / 1.62×`；`recheck -- inline.gfm.url` SAFE。
  - **小文档 & 冷启动（5 轮，vs `20e15f0`）**：冷启动 1 KB **`51.29 → 40.16 ms (0.78×)`**（快于 `commonmark.js` `64.71 ms` 与 `markdown-it` `92.11 ms`）· `chat-1kb` **`1.50× / 1.77×`** · `comment-5kb` **`1.71× / 1.24×`** · `readme-20kb` GFM **`2.04×`**（11 轮交替 CM vs `b31b4fd` **`1.01×`**）。
  - **全量门禁**：`build` / `test:lint` / `test:types`（`tsc` + `attw`） / `test:specs`（100%，CM Emphasis 132/132，GFM Autolinks 14/14） / `test:unit`（277/277） / `test:umd` / `test:cjs` / `differential-oracle`（6/6） / `extensions-compat`（22/22） / `fuzz`（5/5） / `Strict Audit remediation` PASS / `redos-inline-check`（38 向量 0 SUPERLINEAR）。

---

## 1. 深层嵌套防爆栈（递归改迭代）全闭环总结（`#111 af3c47a` / `#114 58a8357` → `38db235`）

- **双审计闭环**：全部 `src/` 提交均经 `Pre-Commit Auditor`（`fd934308`）逐笔 `VERDICT: APPROVE`，全区间 `0efbcd3..38db235` 经只读严格回溯审查（`4478a01a`）独立跑完 7,500+ 条差分/模糊测试（0 差异）与全部深层嵌套复现后给出最终 **`VERDICT: APPROVE`**。
- **体积硬上限校准（D20，已写入 `DECISIONS.md`）**：用户拍板保留全部 8 条防爆栈迭代引擎，将 `lib/marked.esm.js` `gz6` 硬上限由 `24,500 B` 校准为 **`<= 27,500 B`**，且后续大文档 `O(n²)` 优化需顺手回收字节、严守余量。当前 `HEAD = 38db235`：**`69,739 B` raw（`-1.9%` vs `20e15f0`） / `27,482 B` gz6（`-18 B` 余量） / `27,478 B` gz9**；`lib/marked.d.ts` **0 内部字段泄漏**。

### 全部已改迭代路径与最大实测深度清单

| # | 改造路径与模块 | 提交 | 实测通过最大深度（原递归爆栈阈值） |
|---|---|---|---|
| 1 | 标准非 pedantic 行内强调/删除线 `processDelims`（`src/Lexer.ts`） | `#111 af3c47a` | **`10,000` 层 `*`/`_`/`~~`**（原 `~1,800` 爆栈） |
| 2 | 列表词法化 + `Parser.parse` / `Parser.parseInline` 渲染（`src/Lexer.ts`, `src/Tokenizer.ts`, `src/Parser.ts`） | `#114 58a8357` | **`3,000` 层列表 / `10,000` 层内联渲染**（原 `~700–1,200` 爆栈） |
| 3 | 引用块与引用-列表基础嵌套词法化（`src/Lexer.ts`, `src/Tokenizer.ts`） | `#115 0efbcd3` | **`3,000` 层纯引用块 / `1,600` 层交替引用-列表**（原 `~500` 爆栈） |
| 4 | 审计基础设施硬化：冻结原型快照、`silent: true` `frameStart` 回滚、移除 `Lexer.state._bf`（`src/Parser.ts`, `src/Lexer.ts`, `src/Tokenizer.ts`） | `461cb03` | 消除活 `*.prototype` 绕过、容器截断外层兄弟与 `.d.ts` 泄漏 |
| 5 | 图片 `alt` 文本化 `imageTextTokens` + `TextRenderer` 行内渲染（`src/Renderer.ts`, `src/Parser.ts`） | `24cf57a` | **`10,000` 层 `*` / `5,000` 层 `~~` 图片 `alt`**（原 `~1,800` 爆栈） |
| 6 | AST 遍历 `Marked.prototype.walkTokens`（`src/Instance.ts`） | `9f0c081` | **`3,000` 层列表 / `3,000` 层引用块 / `10,000` 层强调 / `2,500` 层 async** |
| 7 | 嵌套多段引用块 `#continueBlockquote` + `#continueChild`（`src/Tokenizer.ts`） | `522b38d` | **`850` 层 GFM & Pedantic（实测探顶 `1,200` 层）**（原 `~350` 爆栈） |
| 8 | 嵌套惰性列表 `#continueList` + `#appendDedentedLinesToItem`（`src/Tokenizer.ts`） | `87aad67` | **`850` 层嵌套惰性列表（实测探顶 `1,000` 层）**（原 `~350` 爆栈） |
| 9 | Pedantic & 行内扩展 `#delimSpan` 迭代化（`Lexer.inlineTokens` `iFrames` 工作栈 + `WeakMap` `delimCache` 保存/恢复；顺手修复缓存驱逐 `O(n²)` `1,632→60.5 ms` 与 `iFrames` 恢复缓存丢失 `3,434→25.9 ms`） | `bd06afe` | **`5,000` 层 pedantic `*`/`_`、`5,000` 层扩展 `*`、`3,000` 层扩展 `~~`**（原 `~1,200–2,000` 爆栈）；`0/2,028` Oracle 差异（含 500 篇 pedantic） |
| 10 | 交替惰性嵌套 `- >` / `> -` 全链路迭代化 + 零拷贝 `makePuller.s` 切片 + 零正则引用块剥离（`src/Tokenizer.ts`, `src/Lexer.ts`） | `38db235` | **`850` 层交替 `- >`、`850` 层交替 `> -`、`600` 层三路混嵌、`800` 层混合 Repro #3 无 4 GB OOM**；递减引用阶梯比 `0efbcd3` 快 **`3.75×`（`S=500`）/ `4.33×`（`S=1000`）/ `4.95×`（`S=2000`, `23.2s → 4.69s`）** |

- **递归收口 `HEAD = 38db235` 全门禁 & 三组硬指标（vs `20e15f0` 基线 `71,093 B` raw / `21,451 B` gz6）**：
  - **门禁**：`build` / `lint` / `types` (`attw`) / `specs` (100%, CM Emphasis 132/132) / `unit` / Lab **143/143**（Oracle **0/2,028**、Extensions、Fuzz、Edge-cases 110/110）/ `redos-inline-check` **24/24 LINEAR** / CM 0.31.2 千样本差分 **`32/1,000`（真实差异 `1/1,000`，0 回归）**。
  - **1 MB 交替对比 `20e15f0`（10/10 全胜）**：`realistic` GFM `1.20×` / CM `1.25×` · `prose` `2.89×`/`2.28×` · `list` `1.28×`/`1.07×` · `table` `1.02×`/`1.31×` · `inline` `1.36×`/`1.53×`。
  - **小文档 & 冷启动（7/7 全胜）**：5 进程冷启动 1 KB **`24.42 vs 35.08 ms (0.70×)`** · `chat-1kb` `1.81×`/`1.74×` · `comment-5kb` `1.38×`/`1.60×` · `readme-20kb` `1.39×`/`1.28×`。
  - **打包体积**：**`69,739 B` raw (`-1.9%`) / `27,482 B` gz6 (`<= 27,500 B`) / `27,478 B` gz9**。

---

## 2. 大文档总体耗时与 `O(n²)` 消除赛道 — 1 MB 真实文档基线（`HEAD = 38db235`）

> 后续每一刀优化均以 `38db235` 为起点，逐刀给出 **优化前/后耗时（ms & MB/s）与打包字节（raw / gz6 / gz9）**，并严格满足 `gz6 <= 27,500 B`（优先净减字节）。

### 2.1 `throughput-bench.js --expose-gc` 独享基线（`38db235`）

| 语料 | 体积 | Parse 中位数 (ms) | Parse 吞吐 (MB/s) | Lex 中位数 (ms) | Lex 吞吐 (MB/s) | Heap dMB | SHA-256 (前 16 位) |
|---|---:|---:|---:|---:|---:|---:|---|
| **`realistic-1mb`** | 1.00 MB | **`84.4`** | **`11.86`** | `69.9` | `14.33` | `+51.3` | `ba8d554d6b937ff2` |
| `realistic-5mb` | 5.00 MB | `462.2` | `10.82` | `317.4` | `15.75` | `+96.1` | `94142205245d173c` |
| `realistic-10mb` | 10.00 MB | `962.5` | `10.39` | `754.0` | `13.26` | `+199.8` | `e5f151e453c2bfbf` |
| `stress-prose-1mb` | 1.00 MB | `24.9` | `40.22` | `17.4` | `57.45` | `+6.8` | `3071aa05954a979a` |
| `stress-list-1mb` | 1.00 MB | `113.3` | `8.82` | `100.4` | `9.96` | `+63.3` | `9afbbc2d95c7f181` |
| `stress-table-1mb` | 1.00 MB | `114.7` | `8.72` | `94.6` | `10.58` | `+65.1` | `151396cb422913ba` |
| `stress-blockquote-code-1mb` | 1.00 MB | `66.4` | `15.07` | `50.2` | `19.94` | `+37.5` | `4b627d1a796463c0` |
| `stress-inline-1mb` | 1.00 MB | `123.7` | `8.08` | `101.5` | `9.86` | `+28.6` | `05f00e86731d68db` |

### 2.2 已定位的超线性 `O(n²)` 与 1 MB 核心热点（`fae404f4` V8 CPU Profile + 基线复现）

| 目标项 | 基线 (`38db235`) 实测 / 热点占比 | 状态 / 切刀顺序 |
|---|---|---|
| `URL_CUE_RE` 对 `[text](https://...)` 误报 + `processDelims` 2-delim 零分配快路径 + 字节回收 | `prose-1mb` **20.1%**、`table-1mb` **25.9% GC**、`inline-1mb` **23.3%** | **✅ Cut 1 (`49260bf`)** |
| 含邮箱段落 `FAST_TEXT_RE` 解锁（仅 `_` 边界回退）+ `trimCell` 零正则 + `cleanUrl` ASCII 快路径 + `list()` `mIndent` 缓存/`pedNorm` 零数组分配/`Tokenizer.text` EOF 早退 | `inline-1mb` `inlineText` **10.6%**、`table-1mb` `trimCell` **4.6%** + `cleanUrl` **2.1–3.1%**、`list-1mb` **50%** | **✅ Cut 2 (`7fd05b0`)** |
| 深度字节回收（`-258 B` gz6）+ `blockPedantic.html`（Branch 2 & 3）/ `blockPedantic.def` / `stripTaskPrefix` 真 `O(N²)` 根除 | `html <div a="\n\n` ×5k **`343.7 ms`**、`<div \n\n` ×5k **`294.3 ms`**、`<div>\n\n` ×5k **`36.5 ms`**、`def` ×8k **`150.8–159.1 ms`**、`stripTaskPrefix` **`122.8 ms`**（全为真 `O(N²)`） | **✅ Cut 3 (`528fe0a`)** |
| 后续可选：`#clipExt`（仅自定义 `startBlock`/`startInline` 扩展）与上游 Issue Batch #3–#5（`#4050`/`#4201`/`#4252`，需先回收 `gz6` 余量） | 标准内置块/行内路径已 **100% 严格 `O(N)`**；`gz6` 余量 `1 B` | **待排期** |

### 2.3 逐刀 1 MB 前后耗时与打包字节记录

#### Cut 1 (`49260bf`) — `perf(inline): bypass URL_CUE_RE link false positives with O(n) watermark, add 2-delim processDelims fast path, and reclaim bundle bytes`
- **改动要点**：
  1. `Lexer.inlineTokens` 用互斥区间水位线 `urlFailEnd` + 非全局 `URL_CUE_RE.test()` 消除 `[text](https://...)` 导致的 `FAST_TEXT_RE` 回退，数学保证严格 `O(n)`（`'a mailto:'.repeat(8000)` `< 13 ms`）；
  2. `processDelims` 模块级复用 `DELIM_BOTTOM = new Int32Array(14)` + 零分配 2-delim 快路径 + 懒分配 `open`；
  3. 同步回收内部冗余（`appendBq` 去重、`listBulletPrefix`、移除 `#continueChild` 冗余微跳过等），为后续切刀腾出 `gz6` 余量。
- **7 轮交替 1 MB 前后对比（Before `38db235` vs After `49260bf`，输出 Hash 6/6 PASS）**：

| 1 MB 语料 | Before (`38db235`) | After (`49260bf`) | 提速 / 耗时变化 | After 吞吐 | Parity |
|---|---:|---:|---:|---:|---|
| **`realistic-1mb`** | **`61.9 ms`** | **`52.4 ms`** | **`1.18×` (`-15.3%`)** | **`19.08 MB/s`** | PASS |
| **`stress-table-1mb`** | **`91.6 ms`** | **`84.7 ms`** | **`1.08×` (`-7.5%`)** | **`11.81 MB/s`** | PASS |
| `stress-inline-1mb` | `96.1 ms` | `94.1 ms` | `1.02×` (`-2.1%`) | `10.63 MB/s` | PASS |
| `stress-prose-1mb` | `15.0 ms` | `15.1 ms` | `0.99×` | `66.40 MB/s` | PASS |
| `stress-blockquote-code-1mb` | `40.2 ms` | `40.5 ms` | `0.99×` | `24.69 MB/s` | PASS |
| `stress-list-1mb` | `55.7 ms` | `57.3 ms` | `0.97×` | `17.45 MB/s` | PASS |

- **三组硬指标（`49260bf`，`fd934308` `VERDICT: APPROVE`，144/144 Lab / 0/2,028 Oracle / 24/24 LINEAR）**：
  - **打包字节（`lib/marked.esm.js`）**：`69,739 B` raw / `27,482 B` gz6 / `27,478 B` gz9 → **`69,441 B` raw (`-298 B`) / `27,422 B` gz6 (`-60 B`, 距 `27,500 B` 上限余量 `78 B`) / `27,412 B` gz9**；`lib/marked.d.ts` **0 泄漏**。
  - **1 MB 交替对比 `20e15f0`（10/10 全胜）**：`realistic` `1.22×`/`1.12×` · `prose` `3.41×` (`110.62 MB/s`)/`2.46×` · `list` `1.63×`/`1.49×` · `table` `1.24×`/`1.52×` · `inline` `1.46×`/`1.37×`。
  - **小文档 & 冷启动（7/7 全胜）**：5 进程冷启动 1 KB **`20.60 vs 25.72 ms (0.80×)`** · `chat-1kb` `1.68×`/`1.62×` · `comment-5kb` `1.52×`/`1.49×` · `readme-20kb` `1.70×`/`1.41×`。

#### Cut 2 (`7fd05b0`) — `perf: unlock email-adjacent FAST_TEXT_RE, restore zero-regex trimCell, add cleanUrl ASCII fast path, and cache list matchers`
- **改动要点**：
  1. `Lexer.inlineTokens` 仅在 `FAST_TEXT_RE` 停止符为 `_`（charCode `95`，`[A-Za-z0-9._+-]` 唯一落入停止集的字符）时受 `pos >= lastAt` 约束，并保留 `urlFailEnd` 严格 `O(n)`（`'foo_bar '.repeat(4000) + 'a@b.com'` `< 23 ms`），彻底释放含邮箱段落的 `FAST_TEXT_RE` 快路径；
  2. `helpers.ts` 恢复零正则 ASCII 空白循环 `trimCell`（保真 `#4297` Unicode 空白与 `\|` 转义）+ `cleanUrl` 保守 ASCII 快路径 `CLEAN_URL_RE = /^[\w:/.\-?#&=]*$/`（跳过常规 URL 的 `encodeURI` + 正则扫描）+ `lastCodePoint` 位移紧凑化；
  3. `Tokenizer.ts` `list()` 单槽 `mIndent` 复用 `makeListMatchers`、`pedNorm` 替换 `normListLine` 消除列表每行 `[nl, noTabs]` 数组分配并延迟 `expandLeadingTabs`、`Tokenizer.text` 增 `raw.length < src.length` EOF 早退。
- **独立进程 1 MB 三方对比（`--expose-gc` 7 轮中位数：Before `38db235` / Cut 1 `49260bf` vs After `7fd05b0`，输出 6/6 PASS）**：

| 1 MB 语料 | `38db235` 基线 | Cut 1 (`49260bf`) | Cut 2 (`7fd05b0`) | Cut 2 / Cut 1 | Cut 2 / `38db235` | After 吞吐 | Parity |
|---|---:|---:|---:|---:|---:|---:|---|
| **`realistic-1mb`** | `89.5 ms` | `69.5 ms` | **`61.3 ms`** | **`1.13×`** | **`1.46×` (`-31.5%`)** | **`16.31 MB/s`** | PASS |
| **`stress-inline-1mb`** | `117.3 ms` | `142.6 ms` | **`118.3 ms`** | **`1.21×`** | `0.99×` | `8.46 MB/s` | PASS |
| **`stress-table-1mb`** | `106.5 ms` | `92.0 ms` | **`88.6 ms`** | **`1.04×`** | **`1.20×` (`-16.8%`)** | `11.30 MB/s` | PASS |
| `stress-list-1mb` | `89.4 ms` | `76.2 ms` | **`76.1 ms`** | `1.00×` | **`1.18×` (`-14.9%`)** | `13.15 MB/s` | PASS |
| `stress-blockquote-code-1mb` | `62.8 ms` | `58.4 ms` | **`55.4 ms`** | **`1.05×`** | **`1.13×` (`-11.8%`)** | `18.05 MB/s` | PASS |
| `stress-prose-1mb` | `20.6 ms` | `15.5 ms` | **`15.3 ms`** | `1.02×` | **`1.35×` (`-25.7%`)** | `65.42 MB/s` | PASS |

- **三组硬指标（`7fd05b0`，`fd934308` `VERDICT: APPROVE`，145/145 Lab / 0/2,028 Oracle / 24/24 LINEAR）**：
  - **打包字节（`lib/marked.esm.js`）**：`69,441 B` raw / `27,422 B` gz6 → **`69,601 B` raw (`-138 B` vs `38db235`) / `27,494 B` gz6 (`+72 B` vs Cut 1, 距 `27,500 B` 上限余量 `6 B`) / `27,486 B` gz9**；`lib/marked.d.ts` **0 泄漏**。
  - **1 MB 交替对比 `20e15f0`（10/10 全胜）**：`realistic` `1.16×`/`1.32×` · `prose` **`4.62×` (`222.37 MB/s`)**/`2.15×` · `list` `1.45×`/`1.35×` · `table` `1.16×`/`1.33×` · `inline` `1.48×`/`1.26×`。
  - **小文档 & 冷启动（7/7 全胜）**：5 进程冷启动 1 KB **`18.14 vs 23.33 ms (0.78×)`**（快于 `commonmark.js` `28.61 ms` 与 `markdown-it` `40.62 ms`）· `chat-1kb` **`2.00×` (`32.89 MB/s`)**/`1.73×` · `comment-5kb` `1.65×`/`1.68×` · `readme-20kb` `1.76×`/`1.54×`（CM 也快过 `markdown-it` `1.15×`）。

#### Cut 3 (`528fe0a`) — `fix(block): eliminate O(n^2) in blockPedantic.html/def and stripTaskPrefix while reclaiming bundle bytes`
- **改动要点**：
  1. `blockPedantic.html`（Branch 2 & 新发现的 Branch 3）真 `O(N²)` 根除：`src/rules.ts` 拆出 `pedHtml(closed?)` 并导出 `origBlockPed` / `origPedHtmlOpen`；`src/Lexer.ts` 新增模块级 `PED_CLOSE_RE = /(?:<\/(\w+))?>(?: *\n{2,}|\s*$)/g`（`recheck`: `safe linear`）与提升至模块级的 `pedHtml(t, fSrc, fullSrc, pos, pedCl)`（避免捕获 `fSrc` 导致 V8 堆 Context 退化），用原型安全 `Object.create(null)` 缓存 `pedCl` 跳过无闭合的重复扫描；
  2. `blockPedantic.def` 真 `O(N²)` 根除：`Lexer.#blockTokens` 维护单调水位线 `pedDef = (fullSrc.indexOf(']', pos) + 1) || Infinity`，100% 保留多行 pedantic def（`[a\nb]: /u "t"`、`pedantic docs-400-449` 0 diff），并将 `pedDef`/`pedCl` 存入 `BlockFrame`（`next[9]`/`next[10]`）保证容器嵌套下严格 `O(n)`；
  3. `stripTaskPrefix` 降为 `O(1)`：`src/Tokenizer.ts` 直接比对 `inlineQueue[queueStart]?.tokens === tok.tokens`，消除自定义 `text` tokenizer 下的 `O(N²)` 扫描（`122.8 → 25.1 ms`）；
  4. 零行为变更深度字节回收（`~258 B` gz6）：跨 `Tokenizer.ts` / `Lexer.ts` / `Parser.ts` / `Renderer.ts` / `helpers.ts` / `Instance.ts` 精简内部冗余，稳守 `gz6 <= 27,500 B`。
- **对抗性 `O(N²)` 根除实测（Before `7fd05b0` vs After `528fe0a`，输出 100% 等价）**：

| 对抗输入 | Before (`7fd05b0`) | After (`528fe0a`) | 提速倍数 |
|---|---:|---:|---:|
| `pedantic` `<div a="\n\n` × 5,000（Branch 3） | `343.7 ms` | **`9.8 ms`** | **`35.1×`** |
| `pedantic` `<div \n\n` × 5,000（Branch 3） | `294.3 ms` | **`17.7 ms`** | **`16.6×`** |
| `pedantic` `<div>\n\n` × 5,000（Branch 2） | `36.5 ms` | **`8.2 ms`** | **`4.4×`** |
| `pedantic` `<div>\n\n` × 5,000 + `</div>x` | `35.3 ms` | **`8.7 ms`** | **`4.1×`** |
| `pedantic` `[a\n\n` × 8,000（`def`） | `150.8 ms` | **`23.5 ms`** | **`6.4×`** |
| `pedantic` `[a\n\n` × 8,000 + `]:\n`（`def`） | `159.1 ms` | **`13.7 ms`** | **`11.6×`** |
| 自定义 `text` + 任务列表 `stripTaskPrefix` | `122.8 ms` | **`25.1 ms`** | **`4.9×`** |

- **三方交替 1 MB（`--expose-gc` 7 轮中位数，Before `38db235` / Cut 2 `7fd05b0` vs Cut 3 `528fe0a`，Parity 6/6 PASS）**：
  - `realistic-1mb`: `82.1 → 67.0 → 74.1 ms`（`1.11×` vs `38db235`）· `stress-prose-1mb`: `28.6 → 24.8 → 23.5 ms`（`1.06×` vs Cut 2 / `1.22×` vs `38db235`）· `stress-list-1mb`: `122.3 → 111.4 → 114.9 ms`（`1.06×` vs `38db235`）· `stress-table-1mb`: `117.7 → 125.4 → 130.1 ms`（注：交替池下 V8 跨候选态抖动，独享 `throughput-bench.js` 下为 `79.4 ms` / `lex 44.9 ms` `2.11×`）· `stress-blockquote-code-1mb`: `61.2 → 70.8 → 62.1 ms`（`1.14×` vs Cut 2）· `stress-inline-1mb`: `149.2 → 137.3 → 145.1 ms`（`1.03×` vs `38db235`）。
- **三组硬指标（`528fe0a`，`fd934308` `VERDICT: APPROVE`，全量 `npm run test` PASS、Lab 146/146、Oracle 0/2,028、`redos-inline-check` 24/24 LINEAR + 12/12 PASS、`recheck` 3/3 `safe linear`）**：
  - **打包字节（`lib/marked.esm.js`）**：`69,601 B` raw / `27,494 B` gz6 → **`69,575 B` raw (`-26 B` vs Cut 2 / `-164 B` vs `38db235` / `-2.1%` vs `20e15f0`) / `27,499 B` gz6（`<= 27,500 B`, 余量 `1 B`） / `27,496 B` gz9**；`lib/marked.d.ts` **0 泄漏**。
  - **1 MB 交替对比 `20e15f0`（10/10 全胜）**：`realistic` `1.29×`/`1.18×` · `prose` `2.95×`/`3.39×`（**`236.31 MB/s`**）· `list` `1.47×`/`1.24×` · `table` `1.04×`/`1.40×` · `inline` `1.45×`/`1.25×`。
  - **小文档 & 冷启动（7/7 全胜）**：5 进程冷启动 1 KB **`21.80 vs 32.13 ms (0.68×)`**（快于 `commonmark.js` `33.42 ms` 与 `markdown-it` `66.35 ms`）· `chat-1kb` `1.35×`/`1.14×` · `comment-5kb` `1.10×`/`1.00×` · `readme-20kb` **`1.70×`/`1.73×`**。

### 2.4 大文档赛道三刀收官总览（`38db235 → 528fe0a`，`throughput-bench.js --expose-gc` 1 / 5 / 10 MB）

> **诚实口径说明**：下表对比均来自 `node --expose-gc benchmarks/lab/throughput-bench.js` 独享测试（8/8 语料全量 HTML SHA-256 与 `38db235` **字节级完全一致**）。需说明的是，`38db235` 独享基线采集时后台曾存在 1 个已清理的僵死进程（`task-3104`），因此真实纯算法提速幅度应以同进程/同负载交替 A/B 为准（Cut 1 `realistic-1mb 1.18×`、Cut 2 累计 `1.46×`、Cut 3 相对 `20e15f0` `10/10` 全胜 + `7/7` 小文档全胜），独享表展示当前 `528fe0a` 的绝对吞吐与堆分配表现。

| 语料 | 体积 | Before Parse (`38db235`) | After Parse (`528fe0a`) | 绝对吞吐 (MB/s) | Before → After Lex (ms) | Heap dMB | SHA-256 Parity |
|---|---:|---:|---:|---:|---:|---:|---|
| **`realistic-1mb`** | 1.00 MB | `84.4 ms (11.86 MB/s)` | **`45.0 ms`** | **`22.23`** (`1.88×`) | `69.9 → 38.2 ms` | `+51.3 → +41.9` | **PASS** (`ba8d554d6b937ff2`) |
| **`realistic-5mb`** | 5.00 MB | `462.2 ms (10.82 MB/s)` | **`218.3 ms`** | **`22.90`** (`2.12×`) | `317.4 → 142.6 ms` | `+96.1 → +97.8` | **PASS** (`94142205245d173c`) |
| **`realistic-10mb`** | 10.00 MB | `962.5 ms (10.39 MB/s)` | **`510.9 ms`** | **`19.57`** (`1.88×`) | `754.0 → 459.8 ms` | `+199.8 → +185.6` | **PASS** (`e5f151e453c2bfbf`) |
| `stress-prose-1mb` | 1.00 MB | `24.9 ms (40.22 MB/s)` | **`15.0 ms`** | **`66.76`** (`1.66×`) | `17.4 → 13.4 ms` | `+6.8 → +6.2` | **PASS** (`3071aa05954a979a`) |
| `stress-list-1mb` | 1.00 MB | `113.3 ms (8.82 MB/s)` | **`78.5 ms`** | **`12.73`** (`1.44×`) | `100.4 → 58.6 ms` | `+63.3 → +56.8` | **PASS** (`9afbbc2d95c7f181`) |
| `stress-table-1mb` | 1.00 MB | `114.7 ms (8.72 MB/s)` | **`79.4 ms`** | **`12.60`** (`1.44×`) | `94.6 → 44.9 ms` (`2.11×`) | **`+65.1 → +42.5` (`-35%`)** | **PASS** (`151396cb422913ba`) |
| `stress-blockquote-code-1mb` | 1.00 MB | `66.4 ms (15.07 MB/s)` | **`45.5 ms`** | **`22.00`** (`1.46×`) | `50.2 → 35.4 ms` | `+37.5 → +34.2` | **PASS** (`4b627d1a796463c0`) |
| `stress-inline-1mb` | 1.00 MB | `123.7 ms (8.08 MB/s)` | **`87.8 ms`** | **`11.39`** (`1.41×`) | `101.5 → 66.5 ms` | `+28.6 → +25.4` | **PASS** (`05f00e86731d68db`) |

- **体积演进（`lib/marked.esm.js`）**：`38db235` `69,739 B` raw / `27,482 B` gz6 → Cut 1 `69,441 B` / `27,422 B` → Cut 2 `69,601 B` / `27,494 B` → **Cut 3 `528fe0a` `69,575 B` raw（`-164 B` vs `38db235` / `-2.1%` vs `20e15f0`）/ `27,499 B` gz6（`<= 27,500 B`）/ `27,496 B` gz9**，`lib/marked.d.ts` **0 泄漏**。
- **线性度收口**：全部标准内置块/行内路径均已验证为严格 `O(N)`（`realistic 1→5→10 MB` 稳定在 `19.57–22.90 MB/s`；全部 7 条 `blockPedantic.html`/`def`/`stripTaskPrefix` 对抗输入降至 `8–25 ms`）。

---

## 3. 体积余量回收、上游 `#4252` 与严格回溯审计 #4 全闭环（`e510382` → `fe1ebc2` → `f9e8f17`）

### `e510382` — `refactor: hoist block appendTok and deduplicate container helpers`
- **改动要点**：将 `#blockTokens` 内 `appendTok` 提升至模块级并内联 3 处 `push`（释放 `fToks`/`lastEndsNl`/`iq` 脱离 V8 堆 Context）；在 `blockTokens` `try` 统一初始化 `activeDefer[0]`/`[1]`；提取 `mkDelimTok` / `INL_DEF_KEYS` / `maskRefs` `sub` / `isCont` / `bqLast` 并合并 `computeListItemIndent` 缓存查找；`isBqLineInterrupted` 顶层列表早退。
- **三组硬指标（`fd934308` `VERDICT: APPROVE`，全量 `npm run test` + 146/146 Lab + 24/24 LINEAR）**：
  - **打包体积 (`lib/marked.esm.js`)**：`69,575 B` raw / `27,499 B` gz6 → **`69,410 B` raw (`-165 B`) / `27,450 B` gz6 (`-49 B`, 余量 `50 B`) / `27,440 B` gz9**；`.d.ts` **0 泄漏**。
  - **vs `20e15f0` 基线**：1 MB 交替 **10/10 全胜**（`realistic` `1.32×`/`1.09×`、`prose` `4.17×`/`2.56×`、`list` `1.38×`/`1.22×`、`table` `1.39×`/`1.38×`、`inline` `1.48×`/`1.18×`）；小文档 & 冷启动 **7/7 全胜**（5 进程冷启动 1 KB **`18.35 vs 23.17 ms (0.79×)`**、`chat-1kb` `1.54×`/`1.63×`、`comment-5kb` `1.48×`/`1.55×`、`readme-20kb` `1.64×`/`1.28×`）。

### `fe1ebc2` — `fix: replace NUL characters with U+FFFD per CommonMark §2.3 (#4252)`
- **改动要点**：`src/Lexer.ts` 将 `normCr` 升级为 `normSrc`（`.replaceAll('\0', '\uFFFD')`），统一覆盖 `Lexer.lex` / `Lexer.lexInline` / `Marked.parse` / `Marked.parseInline` 及 `hooks.preprocess` 后输出，符合 CommonMark 0.31.2 §2.3 安全规范（`20/20` 对照 `commonmark@0.31.2` 字节一致，100k NUL 解析 `4.28 ms` 严格 `O(n)`，1 MB 无 NUL 仅增 `0.04 ms`）；新增 `test/unit/Lexer.test.js` 与 `test/lab/spec-edge-cases.test.js` 全预设及 `afterDef` 哨兵回归测试（0 字面 `0x00` 字节）。
- **三组硬指标（`fd934308` `VERDICT: APPROVE`，全量 `npm run test` + 147/147 Lab + 0/2,028 Oracle + 24/24 LINEAR）**：
  - **打包体积 (`lib/marked.esm.js`)**：**`69,438 B` raw (`-137 B` vs `528fe0a`) / `27,469 B` gz6（余量 `31 B` `<= 27,500 B`） / `27,460 B` gz9**；`.d.ts` **0 泄漏**。
  - **vs `20e15f0` 基线**：1 MB 交替 **10/10 全胜**（`realistic` `1.24×`/`1.26×`、`prose` `4.30×`/`2.45×`、`list` `1.58×`/`1.47×`、`table` `1.27×`/`1.32×`、`inline` `1.47×`/`1.42×`）；小文档 & 冷启动 **7/7 全胜**（5 进程冷启动 1 KB **`21.10 vs 26.23 ms (0.80×)`**、`chat-1kb` `1.69×`/`1.43×`、`comment-5kb` `1.59×`/`1.50×`、`readme-20kb` `1.10×`/`1.50×`）。
  - **1 MB 交替对比 `528fe0a`（`--expose-gc` 7 轮，6/6 SHA-256 PASS）**：`realistic-1mb` `65.1 → 70.7 ms (14.15 MB/s)` · `stress-prose-1mb` `15.8 → 16.2 ms (61.64 MB/s)` · `stress-list-1mb` `74.5 → 78.3 ms (12.76 MB/s)` · `stress-table-1mb` `81.5 → 78.6 ms (1.04×)` · `stress-blockquote-code-1mb` `50.4 → 52.6 ms` · `stress-inline-1mb` `88.8 → 83.8 ms (1.06×)`。

### `f9e8f17` — `fix: close Audit #4 findings in pedHtml, pushNode, and task lists while reclaiming bundle bytes`（双审全闭环 `38db235..f9e8f17`）
- **双审结论**：`Pre-Commit Auditor`（`fd934308`）逐笔 `VERDICT: APPROVE`；`Strict Retrospective Auditor`（`4478a01a`）对全区间 `38db235..f9e8f17` 完成 5,000 篇 pedantic HTML 高危差分模糊（0 差异）与全量复测后给出最终 **`VERDICT: APPROVE`**。
- **全部 4 条审计发现一次清零**：
  1. **P1-1 (`src/rules.ts`, `src/Lexer.ts`)**：彻底移除 `rb.html` 原地写（`Object.freeze(Lexer.rules.block.pedantic)` 安全），用单趟 sticky `PED_ATTR_RE = /"[^"]*"|'[^']*'|(\s[^'"/>\s]*)|(\/?>(?: *\n{2,}|\s*$))/y`（`recheck: safe`）+ 引号外 `<` 失败标记根除 Branch 3 残余 `O(N²)`（`div-a-p N=8000`：**`851.8 ms → 19.41 ms`** `44×`，`N=16,000` 仅 `34.00 ms`；单/双/混引号与嵌套引用全严格 `O(n)`）；
  2. **P1-2 (`src/Lexer.ts`)**：`pushNode` 增加 `fromDelim?: boolean` 守卫，仅在 `processDelims` 内部转换 `'delim' -> 'text'`，保护自定义 `{ type: 'delim' }` token（`inlineText` 与 `reflink` 均验证一致）；
  3. **P2-3 (`src/Tokenizer.ts`)**：`list()` `finalize()` 倒序维护互不相交的 `[qs, qEnd)` 区间，兼顾自定义 `tokenizer.text` 额外入队 `inline()` 与交替自定义任务列表严格 `O(n)`；
  4. **P2-4 (`src/Tokenizer.ts`)**：恢复 `ro.listTaskCheckbox.exec(item.raw)` 兼容自定义复选框规则。
- **配套安全字节回收**：结合 `fae404f4` 实测方案（`Renderer.image()` 不可变 `out[]`、`Parser.ts` 无原型 `ORIG_R`/`ORIG_T` 推导 `isBuiltin`、`Instance.ts` `use()` 单次展开、`Lexer.ts`/`Tokenizer.ts`/`helpers.ts` 死初始化与局部清理），净减 `-9 B` gz6。
- **三组硬指标（`f9e8f17`，全量 `npm run test` + 148/148 Lab + 0/2,028 Oracle + 24/24 LINEAR）**：
  - **打包体积 (`lib/marked.esm.js`)**：**`69,546 B` raw（`-193 B` vs `38db235` / `-2.2%` vs `20e15f0`） / `27,460 B` gz6（`-9 B` vs `fe1ebc2`，余量 `40 B` `<= 27,500 B`） / `27,450 B` gz9**；`.d.ts` **0 泄漏**。
  - **vs `20e15f0` 基线**：1 MB 交替 **10/10 全胜**（`realistic` **`1.51×`**/`1.21×`、`prose` `3.04×`/`2.70×`、`list` **`1.49×`/`1.56×`**、`table` **`1.44×`/`1.45×`**、`inline` `1.39×`/`1.31×`）；小文档 & 冷启动 **7/7 全胜**（5 进程冷启动 1 KB **`28.54 vs 33.12 ms (0.86×)`**、`chat-1kb` `1.62×`/`1.42×`、`comment-5kb` `1.35×`/`1.29×`、`readme-20kb` `1.24×`/`1.39×`）。
  - **1 MB 交替复测 vs `528fe0a`（`--expose-gc` 11 轮）**：`realistic-1mb` `49.7 → 52.5 ms (19.05 MB/s)` · `stress-prose-1mb` `12.6 → 13.2 ms (75.76 MB/s)` · `stress-list-1mb` `60.6 → 61.3 ms (0.99×)` · `stress-table-1mb` `1.01×` · `stress-inline-1mb` `1.02×`。

---

## 4. CommonMark 0.31.2 三方差分规范修复 & Audit #5 双审全闭环（`f9e8f17..1faf8a9`）

> **Audit #5 双审闭环结论**：`Pre-Commit Auditor` (`fd934308`) 逐笔 `VERDICT: APPROVE` + `Strict Retrospective Auditor` (`4478a01a`) 对全区间 `f9e8f17..1faf8a9` 最终给出 **`VERDICT: APPROVE`**（期间 `4478a01a` 独立抓出 `20bc81f` 的 4 空格/tab `startBlock` 裁剪回归及 `cc5e20b` 的远距离 `@ext` GFM 表格副作用，均已由 `1faf8a9` 彻底清零并通过 23/23 全预设验证）。

### `20bc81f` — `fix: stop paragraphs before whitespace-only blank lines at EOF`
- **改动要点**：`src/rules.ts:152` `_paragraph` 将 `[ \t]+\n` 改为 `[ \t]+(?:\n|$)`，使文件末尾无换行的纯空格/制表符空白行（`a\n   `、`a\n\t`、`a\\\n   `、`> a\n>   `、`breaks: true`）按 CommonMark 0.31.2 §4.8 正确终止段落而非吞入 `<p>`；新增 `test/specs/new/paragraph_eof_blank_line.{md,html}` 与 `test/lab/spec-edge-cases.test.js` 全预设/引用/token 边界/`startBlock` 用例，并同步更新 `test/lab/oracle-hashes.json` 中 2 篇被连带修好的 fuzz 文档（`docs-200-249` #200 与 `docs-300-349` #337，各 `-3 B`，与 `commonmark.js` 逐字节一致）。
- **三组硬指标（`fd934308` `VERDICT: APPROVE`，全量 `npm run test` + `recheck` SAFE + Oracle 6/6 + `extensions-compat` 100% + `spec-edge-cases` 100% + `redos-inline-check` 24/24 LINEAR）**：
  - **打包体积 (`lib/marked.esm.js`)**：**`69,552 B` raw (`+6 B`) / `27,461 B` gz6 (`+1 B`, 余量 `39 B` `<= 27,500 B`) / `27,452 B` gz9**；`.d.ts` **0 泄漏**。
  - **vs `20e15f0` 基线**：1 MB 交替 **10/10 全胜**（`realistic` `118.1 → 81.8 ms (10.94 MB/s, 1.44×)` / `59.1 → 52.5 ms (17.06 MB/s, 1.13×)`、`prose` `3.53×`/`3.10×`、`list` `1.36×`/`1.24×`、`table` `1.16×`/`1.39×`、`inline` `1.58×`/`1.31×`）；5 轮小文档 & 冷启动：冷启动 1 KB **`31.01 → 18.05 ms (0.58×)`**、`chat-1kb` `58.6 → 42.5 µs (1.38×)` / `45.5 → 30.9 µs (1.47×)`、`comment-5kb` `313.5 → 234.7 µs (1.34×)` / `268.5 → 195.5 µs (1.37×)`、`readme-20kb` `1388.4 → 1427.8 µs (0.97×)` / `1195.1 → 1049.8 µs (1.14×)`。
  - **1 MB 交替对比 `38db235`（7 轮）**：`realistic-1mb` **`52.3 → 45.0 ms (22.25 MB/s, 1.16×)`** · `stress-prose-1mb` `15.3 → 12.6 ms (79.70 MB/s, 1.22×)` · `stress-table-1mb` **`80.3 → 52.8 ms (18.95 MB/s, 1.52×)`** · `stress-blockquote-code-1mb` `29.7 → 29.7 ms (33.64 MB/s, 1.00×)` · `stress-inline-1mb` `73.9 → 65.9 ms (15.17 MB/s, 1.12×)`。

### `eb26f79` — `fix: enforce CommonMark §4.7 999-character link label limit`
- **改动要点**：`src/rules.ts:154,364` 将 `_blockLabel` 与 `_boundedBlockLabel` 收敛为 `{1,999}(?=\])(?<=(?<!\\)(?:\\\\)*\[[\s\S]{1,999})` 后置 lookbehind，按 CommonMark 0.31.2 §4.7 严格以实际字符数（含转义符、空白与换行）执行 999 字符上限，统一覆盖 `def`、`nolink`、`reflink`、图片引用与 `#maskSrc` `reflinkSearch`（支持超限第二括号 `[x][b*1000]` 回退短引用 `[x]`，同时保留超长链接文本 `[x*2000][a]`）；预审初轮抓到的未闭合 `[` 多扫回归经后置 lookbehind 彻底根除（`15k [\] + def` `#maskSrc` 从 `74.8 ms → 6.9 ms`，优于 `20e15f0` 的 `16.3 ms`）；新增 `test/specs/new/link_label_max_length.{md,html}` 与 `test/lab/spec-edge-cases.test.js` 22 组边界 + `#maskSrc` 线性时间守卫。
- **三组硬指标（`fd934308` 复审 `VERDICT: APPROVE`，全量 `npm run test` + `recheck` SAFE + 0/2,028 Oracle + 145/145 Lab + `redos-inline-check` 24/24 LINEAR）**：
  - **打包体积 (`lib/marked.esm.js`)**：**`69,642 B` raw (`+90 B`) / `27,484 B` gz6 (`+23 B`, 余量 `16 B` `<= 27,500 B`) / `27,474 B` gz9**；`.d.ts` **0 泄漏**。
  - **vs `20e15f0` 基线**：1 MB 交替 **10/10 全胜**（`realistic` `122.8 → 101.3 ms (8.84 MB/s, 1.21×)` / `86.6 → 73.0 ms (12.27 MB/s, 1.19×)`、`prose` `3.26×`/`2.23×`、`list` `1.60×`/`1.40×`、`table` `1.06×`/`1.50×`、`inline` `1.51×`/`1.20×`）；5 轮小文档 & 冷启动 **7/7 全胜**（冷启动 1 KB **`37.82 → 25.73 ms (0.68×)`**、`chat-1kb` `71.9 → 53.6 µs (1.34×)` / `64.9 → 39.2 µs (1.65×)`、`comment-5kb` `409.5 → 271.2 µs (1.51×)` / `341.0 → 252.9 µs (1.35×)`、`readme-20kb` `2097.7 → 1587.6 µs (1.32×)` / `1502.3 → 1246.7 µs (1.21×)`）。
  - **1 MB 交替对比 `38db235`（7 轮）**：`realistic-1mb` **`60.5 → 52.6 ms (19.01 MB/s, 1.15×)`** · `stress-prose-1mb` `17.1 → 15.9 ms (62.88 MB/s, 1.08×)` · `stress-table-1mb` **`79.4 → 60.7 ms (16.47 MB/s, 1.31×)`** · `stress-inline-1mb` **`117.7 → 86.5 ms (11.56 MB/s, 1.36×)`**。

### `cc5e20b` + `1faf8a9` — Audit #5 P1 闭环：`startBlock` 缩进裁剪守卫与零热路径开销微收口
- **改动要点**：
  - `cc5e20b`：将 `src/Lexer.ts` `#blockTokens` 的 `clipped` 升级为 3 态数字（`0` 未裁剪、`1` blockquote 续行、`2` `startBlock` 裁剪），在 `clipped > 1 && lt === 'paragraph'` 时跳过 `t.code`，修复 `20bc81f` 引入的 4 空格/tab 缩进 `startBlock` 扩展（`a\n    @ext\n`、`a\n\t@ext\n`、`a\n  \t@ext\n`）被 `t.code` 吞掉的 P1 回归。
  - `1faf8a9`：按 `4478a01a` 复审发现将 `src/Lexer.ts:567` 精确收紧为 `clipped = cutSrc.length < fSrc.length ? (/^\n[ \t]+$/.test(cutSrc.slice(token.raw.length)) ? 2 : 1) : 0`，仅在 `t.paragraph(cutSrc)` 恰好停于合成空白尾 `\n[ \t]+$` 前时置 `clipped = 2`，彻底根除远距离 `@ext` 对前文 GFM 缩进表格行（`a\n    b | c\n- | -\n\n@ext\n` 等）的副作用；并附 4 处零热路径开销等价收口（`Instance.ts:151`、`helpers.ts:100,117`、`Tokenizer.ts:1114`）及全预设单测/lab 用例。
- **三组硬指标（`fd934308` + `4478a01a` 双 `VERDICT: APPROVE`，全量 `npm run test` + 145/145 Lab + 0/2,028 Oracle + `redos-inline-check` 24/24 LINEAR）**：
  - **打包体积 (`lib/marked.esm.js`)**：**`69,677 B` raw (`+35 B` vs `eb26f79`) / `27,495 B` gz6 (`+11 B` vs `eb26f79`, 余量 `5 B` `<= 27,500 B`) / `27,486 B` gz9**；`.d.ts` **0 泄漏**。
  - **vs `20e15f0` 基线**：1 MB 交替 **10/10 全胜**（`realistic` `168.5 → 144.7 ms (6.19 MB/s, 1.16×)` / `141.9 → 95.2 ms (9.40 MB/s, 1.49×)`、`prose` `3.38×`/`2.16×`、`list` `1.26×`/`1.27×`、`table` `1.31×`/`1.41×`、`inline` `1.56×`/`1.21×`）；5 轮小文档 & 冷启动 **7/7 全胜**（冷启动 1 KB **`32.71 → 29.10 ms (0.89×)`**、`chat-1kb` `1.68×`/`1.33×`、`comment-5kb` `1.26×`/`1.93×`、`readme-20kb` `1.28×`/`1.19×`）。
  - **1 MB 交替对比 `38db235`（7 轮）**：`realistic-1mb` **`93.0 → 84.1 ms (11.90 MB/s, 1.11×)`** · `stress-prose-1mb` `27.1 → 19.2 ms (52.04 MB/s, 1.41×)` · `stress-table-1mb` **`130.8 → 86.8 ms (11.53 MB/s, 1.51×)`** · `stress-blockquote-code-1mb` `53.7 → 50.4 ms (19.86 MB/s, 1.07×)` · `stress-inline-1mb` `123.6 → 103.9 ms (1.19×)`。

---

## 5. 安全结构体积回收 & Blockquote 懒 4 空格续行规范修复 & Audit #6 双审全闭环（`1faf8a9..a3d4eef`）

> **Audit #6 双审闭环结论**：`Pre-Commit Auditor` (`fd934308`) 逐笔 `VERDICT: APPROVE` + `Strict Retrospective Auditor` (`4478a01a`) 对全区间 `1faf8a9..a3d4eef`（`dd84504` + `a3d4eef`）完成 2,000 篇 4 预设差分（0/2,000 差异）、1,500 篇 blockquote 懒续行差分（30 处 CM 0.31.2 修复、0 回归）、`startBlock`/自定义规则/独立 `Tokenizer`/线性扩展复测与 exact `esbuild` 体积验证后给出最终 **`VERDICT: APPROVE`**（0 阻塞 / 0 回归；另附非阻塞信息备忘：`> a\n    b\n>      ` 无尾换行 EOF 空白行仍留尾空格，可后续顺手收口）。

### `dd84504` — `refactor: deduplicate container continuation loops and frame pops (-80 B gz6)`
- **改动要点**：纯内部结构去重（`0` 公共 API / `.d.ts` / `rules.other` / Oracle 变更，将 D20 余量从 `5 B` 扩至 **`85 B`**）：`Tokenizer.#continueList` 将 3 处重复 6 步读行前导收口为零分配局部 `read()` + `do..while`（消除首行重复计算）；`Tokenizer.#continueChild` 统一 `blockquote`/`list` 两分支公共守卫与尾部更新、`joinStrippedLines` 内置单行短路；`Lexer.#blockTokens` 合并 5 元子帧与 11 元父帧带默认值弹栈解构；移除 `setDelimCache` 包装改用直接 `delimCache.set(this, ...)`；`helpers.expandBlockquoteTabs` 去除 `depth === 0` 冗余分支。
- **三组硬指标（`fd934308` `VERDICT: APPROVE`，全量 build/specs/unit 277/278/umd/cjs/types+attw/lint + 145/145 Lab 0/2,028 Oracle + `redos-inline-check` 24/24 LINEAR）**：
  - **打包体积 (`lib/marked.esm.js`)**：**`69,346 B` raw (`-331 B`) / `27,415 B` gz6 (`-80 B`, 余量 `85 B` `<= 27,500 B`) / `27,406 B` gz9**；`.d.ts` **0 泄漏**。
  - **vs `20e15f0` 基线**：1 MB 交替 **10/10 全胜**（`realistic` `142.0 → 97.2 ms (9.20 MB/s, 1.46×)` / `80.7 → 65.1 ms (13.74 MB/s, 1.24×)`、`prose` `3.93×`/`2.48×`、`list` `1.49×`/`1.42×`、`table` `1.30×`/`1.33×`、`inline` `1.42×`/`1.24×`）；5 轮小文档 & 冷启动 **7/7 全胜**（冷启动 1 KB **`24.65 → 19.39 ms (0.79×)`**、`chat-1kb` `1.64×`/`1.37×`、`comment-5kb` `1.24×`/`1.18×`、`readme-20kb` `1.34×`/`1.05×`）。
  - **1 MB 交替对比 `38db235`（7 轮，6/6 全胜）**：`realistic-1mb` **`67.3 → 57.4 ms (17.43 MB/s, 1.17×)`** · `stress-prose-1mb` `16.3 → 12.8 ms (78.37 MB/s, 1.28×)` · `stress-list-1mb` `57.7 → 55.4 ms (1.04×)` · `stress-table-1mb` **`92.2 → 76.5 ms (1.21×)`** · `stress-blockquote-code-1mb` **`47.1 → 40.7 ms (1.16×)`** · `stress-inline-1mb` `90.9 → 88.5 ms (1.03×)`。

### `a3d4eef` — `fix: handle lazy 4-space blockquote continuations before setext, blank code, and lists`
- **改动要点**：修复 8,000 样本三方差分新发现的 3 类 CommonMark 0.31.2 缺陷（4,000 样本三方共识结构差分从 **`73 → 1`**、`0` 回归）：
  1. `src/Tokenizer.ts` (`code`)：非 pedantic 下且 `lastToken` 为文本/段落时在首个空行 `/\n[ \t]*\n[\s\S]*/`（`recheck` SAFE）截断，根治 `> a\n    b\n>\n>     c` 等场景跨空行把缩进代码块吞入 `<p>`。
  2. `src/Lexer.ts` (`#blockTokens:456,511`)：非 pedantic 的 `clipped` 段落续行命中 `hasLh(pos, rb.lheading)` 时跳过 `t.code` 并允许 `t.lheading('\0' + fSrc)`，修复 `> a\n    b\n> ===`、`> ---`、`> -`、`\tb`、`> > a\n    b\n> > ===`、`- > a\n      b\n  > ===`，同时保留普通 `> a\n    b` (`<p>a\nb</p>`)、GFM 表格中断与 `startBlock` 语义。
  3. `src/Tokenizer.ts` (`list:1110`)：`listGuard` 补齐 `'paragraph'`（`isTextToken(lt) || lt?.type === 'def'`），修复 `> a\n    b\n> 2. x`、`> *`、`> 1.` 误打断段落。
  4. 新增官方 spec `test/specs/new/blockquote_lazy_indented_continuation.{md,html}` 与 `test/lab/spec-edge-cases.test.js` 26+ 用例及 2,000 块线性守卫；仅刷新 `test/lab/oracle-hashes.json` 中 `docs-300-349`（fuzz 文档 `#302` & `#348`，修复被吞入 `<p>` 的 `<pre><code>code line 3\n</code></pre>`，与 `commonmark.js` 一致）。
- **三组硬指标（`fd934308` + `4478a01a` 双 `VERDICT: APPROVE`，全量 `npm run test` + 146/146 Lab + `recheck` SAFE + `redos-inline-check` 24/24 LINEAR）**：
  - **打包体积 (`lib/marked.esm.js`)**：**`69,496 B` raw (`-181 B` vs `1faf8a9`) / `27,472 B` gz6 (`-23 B` vs `1faf8a9`, 余量 `28 B` `<= 27,500 B`) / `27,460 B` gz9**；`.d.ts` **0 泄漏**。
  - **vs `20e15f0` 基线**：1 MB 交替 **10/10 全胜**（`realistic` `99.2 → 72.3 ms (12.38 MB/s, 1.37×)` / `60.0 → 45.9 ms (19.49 MB/s, 1.31×)`、`prose` `3.70×`/`2.95×`、`list` `1.17×`/`1.40×`、`table` `1.19×`/`1.33×`、`inline` `1.61×`/`1.22×`）；5 轮小文档 & 冷启动 **7/7 全胜**（冷启动 1 KB **`27.70 → 16.77 ms (0.61×)`**、`chat-1kb` `1.42×`/`1.52×`、`comment-5kb` `1.22×`/`1.12×`、`readme-20kb` `1.32×`/`1.26×`）。
  - **1 MB 交替对比 `38db235`（7 轮）**：`realistic-1mb` **`44.9 → 41.4 ms (24.15 MB/s, 1.08×)`** · `stress-prose-1mb` `12.1 → 9.1 ms (110.16 MB/s, 1.33×)` · `stress-table-1mb` **`68.5 → 49.9 ms (1.37×)`** · `stress-inline-1mb` `87.1 → 75.9 ms (1.15×)`。

---

## 6. 结构空间回收 + 3-Way 共识清零（`1 → 0`）+ GFM §6.9 域名下划线修复 & Audit #7 双审全闭环（`a3d4eef..10a10b4`）

> **Audit #7 双审闭环结论**：`Pre-Commit Auditor` (`fd934308`) 逐笔 `VERDICT: APPROVE` + `Strict Retrospective Auditor` (`4478a01a`) 对全区间 `a3d4eef..10a10b4`（`2a2e0c4` + `26bd737` + `1f9969a` + `5ae677b` + `10a10b4`）给出最终 **`VERDICT: APPROVE`**（期间 `4478a01a` 独立抓出 `1f9969a` `urlBadEnd` 对 `www._`/`www..` 与尾 `[._]` 误跳，随后 `fd934308` 50,030 样本不变式模糊再抓出混写 `wWW.` 与域内 `_` 强调 `openMask & 2` 边界，均已由 `10a10b4` 彻底清零；最终 `4478a01a` 20,000 篇 stock GFM + 5,000 篇 `mExt` 纯优化不变式核验 **`0/25,000` 差异**、`5ae677b` `0/2,000` 4 预设差异、`27,480 B` gz6 余量 `20 B`）。

### `2a2e0c4` — `refactor: remove dead continuation slots, closures, and cache lookups (-68 B gz6)`
- **改动要点**：纯内部零语义变更减负（0 公共 API / `.d.ts` / `rules.other` / Oracle 变更，D20 余量从 `28 B` 扩至 **`96 B`**）：`Tokenizer.#appendDedentedLinesToItem` 消除每调用 `prependRaw` 闭包改用 `oldRaw`、`#appendDedentedLinesToItem`/`#continueList` 改用 `tailCache.has(...)`、`#continueChild` 删除未读 `chain` 槽 `e[2]` 与死变量 `leafOldLen`、`list` `finishItem` 简化为 `isLazy: boolean`、`def` 改用 `.split(..., 1)[0]`、`emStrong` 默认 `after = ''`；`Lexer` 简化 `pos >= pedCl['']` 与 `clipped > 0`；`helpers.decodeNumericCharacterReferences` 合并 `!n` 分支。
- **三组硬指标（`fd934308` `VERDICT: APPROVE`，全量 build/types+attw/lint/specs 2,149/unit/umd/cjs + Lab `0/2,028` Oracle + `redos-inline-check` 24/24 LINEAR）**：
  - **打包体积 (`lib/marked.esm.js`)**：**`69,382 B` raw (`-114 B`) / `27,404 B` gz6 (`-68 B`, 余量 `96 B` `<= 27,500 B`) / `27,393 B` gz9**；`.d.ts` **0 泄漏**。
  - **vs `20e15f0` 基线**：1 MB 交替 **10/10 全胜**（`realistic` `1.33×`/`1.43×`、`prose` `3.36×`/`2.16×`、`list` `1.83×`/`1.41×`、`table` `1.35×`/`1.33×`、`inline` `1.54×`/`1.34×`）；冷启动 1 KB **`42.31 → 24.96 ms (0.59×)`**、`comment-5kb` `1.56×`/`2.42×`、`readme-20kb` `2.09×`/`2.09×`；7 轮 1 MB vs `a3d4eef`/`38db235` 6/6 SHA-256 一致（`realistic` `1.10×` vs `38db235` / `0.98×` vs `a3d4eef`）。

### `26bd737` — `fix: propagate list minIndent into nested lazy blockquotes and strip EOF blank lines in lazy code`
- **改动要点**：彻底清零 4,000 样本三方共识（3,851 篇 `commonmark.js === markdown-it`）最后 1 例结构差分（**`1 → 0`**，0 回归），并关闭 Audit #6 非阻塞备忘 #1：
  1. `src/Tokenizer.ts`（`interruptsBlockquoteParagraph`、`#continueChild`、`#continueBlockquote`）：引入可选 `minIndent = Infinity`（顶层引用块零开销），当懒引用续行前导空格或 Tab 缩进 `>= minIndent` 时中断并退回 `#continueList` 去缩进，同时移除 `#continueChild` 错误重置 `if (clt === 'list') min = Infinity;`（修复 `- > a\na\n    # h`、`    - b`、`    ---`、`    ``` `、`    > b`、`\t# h` 及 3 层嵌套 `- - - > a`、`- > - a`、`- > > a`、`1000. > a`，同时保持 `1000. > a\na\n     # h` 与 `> - > a\na\n    # h` 懒续行；33/33 对齐 `commonmark@0.31.2`，99/99 defer/sync 一致）。
  2. `src/Tokenizer.ts`（`code`）：将懒代码空行截断收紧为 `/\n[ \t]*(?:\n[\s\S]*|$)/`（`recheck: safe`），修剪 `> a\n    b\n>      ` 与 `> a\n    b\n>   \t` 无尾换行 EOF 纯空白行。
  3. 新增 `test/specs/new/list_blockquote_lazy_indent.{md,html}`（10 用例）与 `test/lab/spec-edge-cases.test.js` 23 组用例 + 2,000 行交替懒/4-space 线性守卫。
- **三组硬指标（`fd934308` `VERDICT: APPROVE`，全量 build/types+attw/lint/specs 2,151/unit/umd/cjs + Lab `0/2,028` Oracle + `redos-inline-check` 24/24 LINEAR）**：
  - **打包体积 (`lib/marked.esm.js`)**：**`69,467 B` raw (`-29 B` vs `a3d4eef`) / `27,447 B` gz6 (`-25 B` vs `a3d4eef`, 余量 `53 B` `<= 27,500 B`) / `27,435 B` gz9**；`.d.ts` **0 泄漏**。
  - **vs `20e15f0` 基线**：1 MB 交替 **10/10 全胜**（`realistic` `1.39×`/`1.54×`、`prose` `3.44×`/`2.65×`、`list` `1.30×`/`1.16×`、`table` `1.42×`/`1.32×`、`inline` `1.52×`/`1.43×`）；小文档 & 冷启动 **7/7 全胜**（冷启动 1 KB **`31.35 → 23.46 ms (0.75×)`**、`chat-1kb` `1.79×`/`1.73×`、`comment-5kb` `1.49×`/`1.82×`、`readme-20kb` `1.17×`/`1.16×`）；7 轮 1 MB vs `2a2e0c4` 6/6 SHA-256 一致（`0.95×–1.02×`）。

### `1f9969a` — `fix: reject underscores in last two domain segments of GFM extended autolinks (§6.9)`
- **改动要点**：落实 GFM 0.29 §6.9 扩展自动链接域名末两段禁止下划线规则，全路径严格 `O(n)` 且兼容单段域名、邮箱域名下划线、自定义 `rules.inline.url` 与独立 `Tokenizer.url`：
  1. `src/rules.ts`（`inlineGfm.url`、`_extendedEmail`、`inlineTextGfm`）：在 `inlineGfm.url` 内置 `recheck: safe` 合并负向回溯断言 `(?<!_[^._]*(?:\.[^._]*)?[a-zA-Z0-9-][._]*|_[._]*(?![?!.,:;*_'"~)]*(?:[\s<]|$)))`，拒绝 `www.a_b.com`/`www.a.b_c`/`www.a_b.c.`/`http://a_b.com`/`http://a.com_/foo` 且不扫描后段 `[^\s<]*`，同时保留 `www.a_b.c.com`/`http://a.com/a_b`/`_www.example.com_`/`www.example.com_`/`http://x`/`www.custom`/`www.a_b@c.com` 回退邮箱；同步将 `_extendedEmail` 与 `inlineTextGfm` 字符类等价收紧为 `\w`。
  2. `src/Lexer.ts`（`inlineTokens`）：新增经 `InlineFrame` 保存/恢复的单调 `urlBadEnd` 水位线，确保 `'www.a_b_'.repeat(3000)`、`'www.a_b.com_'.repeat(3000)` 与带 inline 扩展的 `'www.a_b._a_._'.repeat(4000)`（`163.63 ms @ 2k → 14.44 ms @ 2k / 21.18 ms @ 4k`）均严格线性，且放行末下划线后的合法后缀 `www.a_b_www.com`；同步微收口 `helpers.matchHtmlOrAutolinkLen` 与 `Tokenizer` `takeDefer`/`makePuller`。
  3. 新增 `test/specs/new/gfm_autolink_domain_underscore.{md,html}`（28 用例，`renderExact: true`）与 `test/lab/spec-edge-cases.test.js` 20 组多预设/独立/自定义规则用例 + 6 条对抗 `O(n)` 向量 + inline 扩展 `iFrames`/无状态 `HTML_LABEL_SPECIAL_RE` 回归守卫。
- **三组硬指标（`fd934308` 复审 `VERDICT: APPROVE`，全量 build/types+attw/lint/specs 2,152/unit/umd/cjs + Lab **153/153** `0/2,028` Oracle + `redos-inline-check` 24/24 LINEAR + `recheck: safe`）**：
  - **打包体积 (`lib/marked.esm.js`)**：**`69,601 B` raw (`+134 B` vs `26bd737`) / `27,500 B` gz6（严守 D20 `<= 27,500 B`，余量 `0 B`）/ `27,486 B` gz9**；`.d.ts` **0 泄漏**。
  - **vs `20e15f0` 基线**：1 MB 交替 **10/10 全胜**（`realistic` `1.20×`/`1.05×`、`prose` `3.21×`/`2.24×`、`list` `1.28×`/`1.33×`、`table` `1.59×`/`1.29×`、`inline` `1.55×`/`1.06×`）；小文档 & 冷启动 **7/7 全胜**（冷启动 1 KB **`33.02 → 29.72 ms (0.90×)`**，`chat-1kb` `1.59×`/`1.82×`、`comment-5kb` `1.73×`/`1.22×`、`readme-20kb` `1.06×`/`1.50×`）；7 轮 1 MB vs `38db235`/`26bd737` 6/6 SHA-256 一致（`realistic` `1.15×` vs `38db235` / `0.96×` vs `26bd737`）。

### `5ae677b` + `10a10b4` — 结构空间回收 (`-70 B` gz6) + Audit #7 `[P1]` `urlBadEnd` 全面硬化闭环
- **改动要点**：
  - `5ae677b`：纯内部零行为变更空间回收（`rules.ts` `edit()` / `blockSkip` `\1` / `a-zA-Z` LZ77 对齐、`Tokenizer.ts` `execMaskedLink` `rCap?.[1]` / `#continueChild` `curBq` / `#continueList` `trimStart()`、`helpers.ts` `expandBlockquoteTabs` / `scanLinkSpans` `isTick` / `pat`、`Lexer.ts` `classifyDelimRun`、`Parser.ts`、`Renderer.ts`），将 `gz6` 由 `27,500 B` 压至 **`27,430 B`（`-70 B`）**，经 `4478a01a` 2,000 篇 4 预设差分 `0/2,000` 差异、`recheck: safe`。
  - `10a10b4`：彻底修复 Audit #7 `[P1]` 与 50,030 样本不变式模糊发现的 3 类 `urlBadEnd` 边界：`Lexer.ts:668,768-773,813-817` 复用小写 `isWww` 并守卫 `!'._'.includes(urlSrc[4])`、以 `rtrim(..., '._')` 修剪尾部回退字符后再取 `lastIndexOf('_')`、按 `openMask & 2` 拆分 `urlBadEnd` 与 `urlBadEndU` 双水位线；增补 11 组 spec 与 22 组 stock-vs-`mExt` 一致性 + 6 条 `O(n)` 回归守卫；`4478a01a` 纯优化不变式核验 **0/20,000 stock + 0/5,000 `mExt` 差异**，4 条对抗向量在 `N=4,000` 均 `1.32–13.04 ms`。
- **三组硬指标（`fd934308` + `4478a01a` 双 `VERDICT: APPROVE`，全量 build/types+attw/lint/specs 2,152/unit/umd/cjs + Lab **153/153** `0/2,028` Oracle + `redos-inline-check` 24/24 LINEAR）**：
  - **打包体积 (`lib/marked.esm.js`)**：**`69,430 B` raw (`-171 B` vs `1f9969a`) / `27,480 B` gz6 (`-20 B` vs `1f9969a`, 余量 `20 B` `<= 27,500 B`) / `27,465 B` gz9**；`.d.ts` **0 泄漏**。
  - **vs `20e15f0` 基线**：1 MB 交替 **10/10 全胜**（`realistic` `1.38×`/`1.28×`、`prose` `3.29×`/`2.31×`、`list` `1.76×`/`1.34×`、`table` `1.31×`/`1.43×`、`inline` `1.41×`/`1.39×`）；小文档 & 冷启动 **7/7 全胜**（冷启动 1 KB **`29.37 → 25.26 ms (0.86×)`**，`chat-1kb` `1.55×`/`1.69×`、`comment-5kb` `1.35×`/`1.05×`、`readme-20kb` `1.11×`/`1.06×`）。

---

## 7. CommonMark §2.2 引用块列表前 Tab + `www._`×N `O(N²)` 安全闭环 + GFM 失败表头 Setext 合并 & Audit #8 双审全闭环（`10a10b4..45bafa4`）

> **Audit #8 双审闭环结论**：`Pre-Commit Auditor` (`fd934308`) 逐笔 `VERDICT: APPROVE` + `Strict Retrospective Auditor` (`4478a01a`) 对全区间 `10a10b4..45bafa4`（`c8cdb6d` + `1762648` + `45bafa4`）完成 2,000 篇引用块 Tab 差分（611 处 CommonMark 修复 / 0 回归）、25,000 篇 `urlBadEnd`/`isWww` 纯优化不变式核验（0/20,000 stock + 0/5,000 `mExt` 差异）、8 条 `N=8,000` `O(n)` 压测（`www._`×8000 `322.86 → 10.12 ms`，32× 加速）、2,000 篇 GFM 表格+Setext 差分（20 修复 / 0 回归）、Oracle `doc #6` 逐字节核验与 exact `esbuild` 体积验证后给出最终 **`VERDICT: APPROVE`**（0 阻塞 / 0 回归）。

### `c8cdb6d` — `fix: preserve expanded tab indentation before list markers in blockquotes (CommonMark §2.2)`
- **改动要点**：`src/helpers.ts` (`expandBlockquoteTabs:181,213-214`) 在首个命中 `other.blockquoteListItemStart` 的引用块行不再直接丢弃已展开的 `prefix + indent` 返回原始 `line`，而是返回 `prefix + indent + rest`（同时置 `inList = true` 且跳过外层围栏开启，后续行继续走 `if (inList) return line;` 以保护列表嵌套围栏内的字面 Tab），解决 `> \t*`、`> \t-`、`>  \t*`、`>a\n> \t- d`、`>\tfoo\n> \t-`、`> \t- - -`、`>> \t*`、` > \t*` 误判为缩进代码块；新增 `test/specs/new/blockquote_tab_before_list.{md,html}`（16 用例，`renderExact: true`）与 `spec-edge-cases.test.js` 全预设用例；5,000 篇随机引用块+Tab 差分 vs `commonmark@0.31.2`：**422 精确 / 445 结构修复、0 回归**（`4478a01a` 独立 2,000 篇 611 修复 / 0 回归）。
- **三组硬指标（`fd934308` + `4478a01a` 双 `VERDICT: APPROVE`，全量 build/types+attw/lint/specs/unit/umd/cjs + Lab `0/2,028` Oracle + `redos-inline-check` 24/24 LINEAR）**：
  - **打包体积 (`lib/marked.esm.js`)**：**`69,428 B` raw (`-2 B`) / `27,479 B` gz6 (`-1 B`, 余量 `21 B <= 27,500 B`) / `27,464 B` gz9**；`.d.ts` **0 泄漏**。
  - **vs `20e15f0` 基线**：1 MB 交替 **10/10 全胜**（`realistic` `126.0 → 93.9 ms (9.53 MB/s, 1.34×)` / `90.0 → 61.6 ms (14.53 MB/s, 1.46×)`、`prose` `2.62×`/`3.33× (190.29 MB/s)`、`list` `1.55×`/`1.45×`、`table` `1.39×`/`1.49×`、`inline` `1.54×`/`1.28×`）；5 轮小文档 & 冷启动 **7/7 全胜**（冷启动 1 KB **`30.18 → 21.87 ms (0.72×)`**，`chat-1kb` `1.20×`/`1.25×`、`comment-5kb` `1.33×`/`1.33×`、`readme-20kb` `1.09×`/`1.15×`）；7 轮 1 MB vs `38db235` **6/6 全胜**（`realistic` `59.7 → 53.0 ms (1.13×, 18.87 MB/s)`、`prose` `1.65× (93.31 MB/s)`、`table` `1.33×`、`inline` `1.09×`，6/6 SHA-256 PASS）。

### `1762648` — `fix(security): eliminate O(n^2) email-branch rescan on www._, www.._, and mixed-case wWW. prefixes`
- **改动要点**：彻底关闭 Audit #7 顺带发现的既有 L0/ReDoS：`src/Lexer.ts` (`URL_PREFIX_RE:46`, `inlineTokens:768-771,815`) 将 `www\.` 移出忽略大小写的 `URL_PREFIX_RE`，把 `isWww` 收紧为 `firstCode === 119 && /^www\.[a-zA-Z0-9-]/.test(src)` 并令 `isPfx = !bw && (isWww || URL_PREFIX_RE.test(src))`，同时删去已冗余的 `&& !'._'.includes(urlSrc[4])`。非合法域名前缀 `www._` / `www..` / 混写 `wWW.` / `Www.` 不再绕过 `noEmailBefore`/`lastAt` 或污染 `noUrlEnd` 缓存（修复 `wWW.__@http://wWW.__` 等），`N=8,000` 对抗耗时大幅线性化（`www._`×8000 `239.4 → 12.95 ms`、`www.._`×8000 `313.7 → 17.68 ms`、`wWW.a_`×8000+cue `354.0 → 7.01 ms`、`Www.a_`×8000+cue `428.5 → 3.19 ms`、`www._`×4000+`a@!` `61.6 → 6.12 ms`）；纯优化不变式核验 **0/20,000 stock + 0/5,000 `mExt` 差异**，`recheck` 全 `safe`。
- **三组硬指标（`fd934308` + `4478a01a` 双 `VERDICT: APPROVE`，全量门禁 + `0/2,028` Oracle + `redos-inline-check` 24/24 LINEAR）**：
  - **打包体积 (`lib/marked.esm.js`)**：**`69,412 B` raw (`-16 B`) / `27,487 B` gz6 (`+8 B`, 余量 `13 B <= 27,500 B`) / `27,472 B` gz9**；`.d.ts` **0 泄漏**。
  - **vs `20e15f0` 基线**：1 MB 交替 **10/10 全胜**（`realistic` `165.4 → 132.4 ms (6.76 MB/s, 1.25×)` / `104.2 → 83.4 ms (10.74 MB/s, 1.25×)`、`prose` `2.53×`/`2.27×`、`list` `1.69×`/`1.45×`、`table` `1.31×`/`1.35×`、`inline` `1.56×`/`1.20×`）；5 轮冷启动 1 KB **`33.47 → 23.50 ms (0.70×)`**（`chat-1kb` `1.08×`/`1.14×`、`comment-5kb` `1.12×`/p95 `425.4→301.9 µs`、`readme-20kb` `1.19×`/`1.07×`）；7 轮 1 MB vs `38db235`（`realistic` `61.2 → 50.3 ms (1.22×, 19.88 MB/s)`、`prose` `1.22×`、`table` `1.23×`、`inline` `1.20×`，6/6 SHA-256 PASS）。

### `45bafa4` — `fix: merge GFM rejected table headers into following setext headings (§4.10/§4.3)`
- **改动要点**：`src/Lexer.ts` (`#blockTokens:507,518,560`) 提取 `const mergePara = lt === 'paragraph' && (clipped > 0 || (lastToken === lastParagraph && mergeAdjacentParagraphs));` 并同时用于 `lheading` 合并（保留 `!ped`、`token.type === 'heading'`、`t.lheading === p.lheading` 与 `iq.at(-2)?.tokens === lastToken!.tokens` 守卫）和段落合并，修复 GFM 失败表头接 Setext 下划线（`a | b\n--- | --- | ---\nc\n---`、`| a|b |\n| :---\nc\n---` 等）误裂为 `<p>...</p>\n<h2>...</h2>` 的缺陷；5,000 篇随机表格+Setext 差分 vs `markdown-it`：**66 修复 / 0 回归**；新增 `test/specs/new/gfm_failed_table_setext_heading.{md,html}`（8 用例，`renderExact: true`）与多预设/自定义覆盖/`O(n)` Lab 用例；仅刷新 `test/lab/oracle-hashes.json` 中 `gfm docs-0-49` 与 `breaks docs-0-49`（各 `+8 B`，严格对应 fuzz `doc #6` 合并为单个 `<h2>` 并正确解析跨行 `[...][ref2]`，与 `markdown-it` 逐字节一致）。
- **三组硬指标（`fd934308` + `4478a01a` 双 `VERDICT: APPROVE`，全量门禁 + Oracle 6/6 + `redos-inline-check` 24/24 LINEAR）**：
  - **打包体积 (`lib/marked.esm.js`)**：**`69,409 B` raw (`-3 B`) / `27,490 B` gz6 (`+3 B`, 余量 `10 B <= 27,500 B`) / `27,475 B` gz9**；`.d.ts` **0 泄漏**。
  - **vs `20e15f0` 基线**：1 MB 交替 **10/10 全胜**（`realistic` `129.2 → 86.8 ms (10.31 MB/s, 1.49×)` / `78.6 → 75.8 ms (11.82 MB/s, 1.04×)`、`prose` `3.27×`/`2.25× (104.72/128.50 MB/s)`、`list` `1.42×`/`1.40×`、`table` `1.30×`/`1.33×`、`inline` `1.49×`/`1.39×`）；5 轮小文档 & 冷启动 **7/7 全胜**（冷启动 1 KB **`30.97 → 21.99 ms (0.71×)`**，`chat-1kb` `1.29×`/`1.69×`、`comment-5kb` `1.62×`/`1.48×`、`readme-20kb` `1.22×`/`1.51×`）；7 轮 1 MB vs `38db235` **6/6 全胜**（`realistic` `68.7 → 64.9 ms (1.06×, 15.41 MB/s)`、`prose` `1.38× (80.51 MB/s)`、`list` `1.04×`、`table` `1.34×`、`blockquote-code` `1.10×`、`inline` `1.02×`，6/6 SHA-256 PASS）。

---

# 历史归档：CommonMark 千样本差分闭环 `#105–#112` + 上游 `#4286` 迭代栈 + 上游 5 Bug `#99–#103`

> **Theme #1 ReDoS 专题一句话总结（已 100% 收尾，不再扩范围）**：自 `61f021a` 至 `8cbc5ac` 已将 GFM / CommonMark / Breaks / Pedantic 全预设下 `P0-1..P0-6` 与 `P1-1..P1-6`（含 18 条 Pedantic `P1-4` 闭合绕过）全部线性化，并随 `#111 af3c47a` 根治上游 `#4286` 递归栈溢出与 O(n²) 退化；现维持 `redos-inline-check` **24/24 `LINEAR`**、`redos-scan` **62/62（0 SEVERE / 0 QUADRATIC / 3 BORDERLINE / 59 LINEAR）**，由回归门禁长期守护。

- **CommonMark 0.31.2 千样本差分测试与 Rank #1–#7（含上游 `#4286`）全闭环（`#105 2681e8c` → `#112 8fd2513`；全部 8 笔 `src/` 提交均获只读审计明确 `VERDICT: APPROVE`；仅本地提交，零 `git push`）**：
  - **1,000 样本差分收口曲线（`diff-cm-1000*.mjs`，对照 `commonmark.js` 0.31.2，`0` 崩溃）**：
    - **基线（`42c4745`）**：总语义差异 **`67/1,000 (6.7%)`**，真实 Marked 差异 **`38/1,000 (3.8%)`**。
    - **Rank #1–#4 后（`d3da278`）**：总语义差异 **`51/1,000 (5.1%)`**，真实 Marked 差异 **`22/1,000 (2.2%)`**。
    - **Rank #6 + Rank #7 (`#4286`) 后（`af3c47a`）**：总语义差异 **`36/1,000 (3.6%)`**，真实 Marked 差异 **`6/1,000 (0.6%)`**（Cat C `0/250`、Cat D `0/250`）。
    - **本轮收官（`#112 8fd2513`，Rank #5 落地后）**：总语义差异 **`32/1,000 (3.2%)`**（原始 HTML 差异 `596/1,000`），其中 **31 例为非 Marked 差异**（21 例 EOF 未闭合原始 HTML 尾 `\n` + 10 例 `commonmark.js` 自身未转义 `alt="<tag a="">"` 属性缺陷），**真实 Marked 差异降至 `1/1,000 (0.1%)`**（仅余 `A #91` `[*>**]()` 孤立链接标签无外侧 `[` / `]` 上下文的极端 Rule 9/10 边界）；分类明细：**Cat A `11/250 (4.4%)`（含 10 例 `commonmark.js` `alt` bug + 1 例 `[*>**]()`）、Cat B `21/250 (8.4%)`（全部为 EOF 尾 `\n`）、Cat C `0/250 (0.0%)`、Cat D `0/250 (0.0%)`、`0` 崩溃**。
  - **已本地提交的 8 笔实现（`#105–#112`）**：
    1. **#105 `2681e8c`（Rank #1）** — `fix(block): preserve trailing hard-break spaces in nested and blockquote lists`：新增 `trimTrailingBlankLines(str, keep = 1)` 并在 `Lexer.lex` 经 `trimInline` `WeakSet` 延迟裁剪列表尾叶子空白，保留嵌套/引用块列表硬换行双空格；新增 22 场景 `list_nested_trailing_spaces.{md,html}`（`renderExact: true`）；ESM `23,536 B` gz。
    2. **#106 `73b6f33`（Rank #2）** — `fix(block): prevent non-interrupting blocks immediately after link definitions`：非 pedantic 下追踪 `afterDef = lt === 'def'`，禁止紧随链接定义后的缩进代码/未中断 Setext/非中断列表/HTML Type 7 误起块；新增 47 场景 `def_followed_by_non_interrupting.{md,html}`；ESM `23,569 B` gz。
    3. **#107 `b18985b`（Rank #3 + Tier 1 内部瘦身）** — `fix(block): flush multiline blockquote link defs before following blocks`：泛化 `#finishDef(toks, end)` 与 Setext `hCut` 截断，并在 `#continueBlockquote` 新块/Setext 落盘前结算挂起多行定义，同步落地 16 项纯内部减负；新增 30 场景 `blockquote_multiline_def_before_block.{md,html}`；ESM `23,540 B` gz。
    4. **#108 `d3da278`（Rank #4）** — `fix(renderer): trim soft line-break spaces in image alt text`：`src/Renderer.ts` 新增 O(n) `SOFT_BREAK_RE = /(?<! ) +\n[ \t]*|\n[ \t]+/g` 在 `imageTextTokens` 中对非 pedantic 多行图片 `alt` 修剪软换行前后 ASCII 空格/Tab（保留 `&#10;` 周边空格与 `&#32;`）；新增 `image_alt_soft_break_spaces.{md,html}`；`f9f9f1f2` `VERDICT: APPROVE`。
    5. **#109 `3bce8f7`（内部压舱）** — `refactor: compact internal hot paths for bundle headroom`：纯内部零行为变更减负（无公共 API / `rules.ts` 变更），为 Rank #6 留出充足 gzip 余量；`f9f9f1f2` `VERDICT: APPROVE`。
    6. **#110 `0c65933`（Rank #6）** — `fix(block): parse indented link definitions immediately after def`：紧随链接定义后的 4+ 空格缩进定义不再被吞成缩进代码块，同时保持 pedantic、AST `raw` 与自定义 `def` 覆盖兼容；`f9f9f1f2` `VERDICT: APPROVE`。
    7. **#111 `af3c47a`（Rank #7 / 上游 `#4286`）** — `fix(inline): replace recursive emStrong/del with iterative delimiter stack (#4286)`：在标准非 pedantic 行内路径引入迭代 CommonMark §6.2 + GFM §6.5 定界符栈（`processDelims` 14 槽 `bottom` 严格 O(n)、`classifyDelimRun`、`delimCharClass`），彻底消除 `#4286`（`"*a ".repeat(n) + "b" + " c*".repeat(n)`）在 `n=2000` 触发的栈溢出与 O(n²) 退化，CommonMark Emphasis 达 **132/132 (100%)** 并清零全部 15 例 Cat C/D 差异；保留 pedantic / 自定义规则 / 行内扩展兼容的 O(n) 缓存 `#delimSpan`（`st._c`）；同时在 Audit #4 两轮复审中堵住全部 6 处边界/L0 隐患（`#delimSpan` `st._c` 缓存与 `lastIndexOf` 缓存、单调 `noUrlEnd`/`noUrlMask`/`noUrlClip` URL 截断缓存、裸邮箱双 `@` O(1) 截断、CJK/标点/方括号邻接 GFM 强调 URL、`hooks.emStrongMask` 兼容）；新增 `emphasis_delimiter_stack.{md,html}` 与 10+ 条 O(n) 压测；获用户批复将 gzip 上限放宽至 **`24,500 B`**（实测 `63,167 B` raw `-11.1%` / `24,481 B` gz6 / `24,467 B` gz9；17/17 基准全胜基线）；`f9f9f1f2` `VERDICT: APPROVE`。
    8. **#112 `8fd2513`（Rank #5）** — `fix(inline): allow hard line breaks at end of link and image labels`：`Lexer.state._b` 在 `Tokenizer.#outputLink` 内经 `try/finally` 置位为 `!this.options.pedantic` 并在 `trailingWsStart` 放行，使链接/图片标签尾部的硬换行（`  \n`、`\\\n` 及 `breaks: true` 下的 `\n`）在 `Tokenizer.br` 中直接以无前瞻 O(n) 正则匹配（保留 pedantic、自定义 `rules.inline.br` 与自定义 `tokenizer.br`，`0/28` 仓库文档、`0/500` pedantic 变动）；配套零分配内部整理（提升 `buildDelimEv` 消除闭包、内联 `hasTableL2`/`delimSlot`/`escRep`、`sameProps` `.every`、`trimCell` 复用 `rtrim`）；新增 20 场景 `link_image_trailing_hard_break.{md,html}`（`renderExact: true`）、多预设/扩展/异常恢复单测与 6 条 O(n) 压测（含 `parseInline`）；`f9f9f1f2` `VERDICT: APPROVE`。
  - **最终 HEAD `8fd2513` 硬指标（vs `20e15f0` 基线 `71,093 B` raw / `21,451 B` gz）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`63,240 B` raw（`-7,853 B` / `-11.0%` vs 基线） / `24,500 B` gz6（`gz9 24,489 B`，满足用户批准的 `24,500 B` 上限）**。
    - **大文档 1 MB（交替对比 `20e15f0` 基线，10/10 持平或胜出）**：`realistic` GFM **`9.40 vs 8.11 MB/s (1.16×)`** / CM **`16.55 vs 12.52 (1.32×)`** · `prose` **`4.97×`/`3.00×`** · `list` **`1.53×`/`1.04×`** · `table` **`1.00×`/`1.32×`**（注：`trimCell` 改用 `^[ \t]+` 正则将 `table-1mb GFM` 从 `1.30×` 拉回 `1.00×`，后续有余量时可恢复零正则循环）· `inline` **`1.31×`/`1.25×`**。
    - **小文档热态 & 5 进程冷启动（Hash 6/6 PASS）**：冷启动 1 KB **`22.29 vs 27.22 ms (0.82×)`**（快于 `commonmark.js` `32.97 ms` 与 `markdown-it` `42.64 ms`）· `chat-1kb` **`1.20×`/`1.06×`** · `comment-5kb` **`0.98×`/`1.21×`** · `readme-20kb` **`1.21×`/`2.44×`**。
    - **全门禁（HEAD `8fd2513`）**：`npm run test` 全绿（Specs 含 CM Emphasis **132/132**、Unit `275/276` 0 fail、UMD、CJS、`tsc`+`attw`、ESLint 0）· Lab `131/131`（Oracle 6/6、Extensions、Edge-cases、Fuzz）· `redos-inline-check` **24/24 LINEAR** · `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC）**。

- **上游 5 个开放渲染类 Bug 逐一复现、修复、审计并本地提交（`#99 8e140f9` → `#100 c9e6369` → `#101 aa2ed4d` → `#102 9088874` → `#103 42c4745`；全部 5 笔均获 `880cf4fd` 明确 `VERDICT: APPROVE`；零 `git push`）**：
  - **上游 PR 复用总览（可直接按单笔提交拆成独立 PR 提给 `markedjs/marked`）**：
    1. **#99 `8e140f9` — Upstream `#4298`（GFM §6.5 / CommonMark §6.2 标点后紧接 `~` 时强调无法闭合）**：
       - **用户现象 / 最小复现**：`*"a"*~b~`、`***"a"***~~b~~`、`**(x)**~y~`、`*"a"*~` 在 GFM 下外层 `*`/`**` 无法闭合，而 CommonMark 与 GitHub 均正常渲染为 `<em>&quot;a&quot;</em>...`。
       - **根因**：`src/rules.ts` `buildRDelim` 在 GFM 模式下将右分隔符 Rules 3–5 的右侧前瞻也替换为把 `~` 视为非标点的 `J`/`K`，导致右定界符遇到右侧 `~` 时匹配失败。
       - **最小修法（`src/rules.ts` `+7/-23`）**：`buildRDelim(core, gfm?)` 仅在左侧（`J`/`K`/`M`）与 Rule 6 保留 GFM `~` 语义（保真 `b**~~a~~**b`、`**~a~**b`），右侧前瞻（Rules 3–5）改用 CommonMark `N`（`_notPunctuationOrSpace`）与 `R`（`_punctuation`，含 `~`）；其余 5 条 `buildRDelim` 规则编译结果字节级不变。
       - **验证与单测**：新增 `test/specs/new/gfm_em_close_before_tilde.{md,html}`（`renderExact: true`，14 组用例）；`test:recheck --safe` PASS；Oracle 同步 5 篇验证对齐 GitHub/GFM 的 fuzz 文档（`#164/#292/#307/#421/#481`）；ESM `61,312 B` raw / `23,575 B` gz。
    2. **#100 `c9e6369` — Upstream `#4297`（GFM §4.10 表格单元格吞掉 Unicode 空白字符）**：
       - **用户现象 / 最小复现**：表格单元格含 `\u00a0`（NBSP）、`\u3000`（全角空格）或无外管道的纯 NBSP 表体行（如 `| \u00a0a\u00a0 |`、`\u00a0 | \u00a0`）被错误删空或整行丢弃。
       - **根因**：`src/helpers.ts` `trimCell` 与 `src/Tokenizer.ts` `Tokenizer.table` 使用了 JS `.trim()`，把所有 Unicode `\s` 当作表格分隔空白，违背 GFM §4.10 仅修剪 ASCII 空格 `' '` 与制表符 `'\t'` 的规定。
       - **最小修法（`src/helpers.ts`、`src/Tokenizer.ts`）**：`trimCell` 改为仅循环跳过 `' \t'.includes(str[...])`；`Tokenizer.table` 行非空判断由 `cap[3]?.trim()` 改为 `cap[3] && rtrim(cap[3])`（仅修剪 ASCII `' \t\n'`），防止纯 Unicode 空白表体行被丢弃。
       - **验证与单测**：新增 `test/specs/new/gfm_table_unicode_whitespace.{md,html}`（`renderExact: true`，7 张表格）；Oracle 同步 8 篇验证保留字面 `\u00a0` 的 GFM/breaks fuzz 文档（`#12/#28/#76/#152/#153/#252/#302/#322`）；`table-1mb GFM` 相对 `9a81164` `1.02×`；ESM `61,378 B` raw / `23,595 B` gz。
    3. **#101 `aa2ed4d` — Upstream `#4236`（CommonMark §6.2 词内字面 `_` 后紧跟 `*` / `~` 强调无法开启）**：
       - **用户现象 / 最小复现**：`b_*_*`、`b_**_**`、`b___*_*`、`b_~~(x)~~_`、`b_~(x)~_` 均漏开内层 `*`/`**`/`~~`/`~`，而 `a_b_c`..`a____b____c` 词内下划线串仍须保持字面。
       - **根因**：`src/Lexer.ts` 在文本循环末尾无条件用 `if (lc !== '_') prevChar = lc;` 冻结 `prevChar`，导致字面 `_` 串结束后进入紧随的 `*` 或 `~` 时，`Tokenizer.emStrong`/`del` 看到的仍是下划线前的字母 `b` 而非标点 `_`。
       - **最小修法（`src/Lexer.ts:678` 1 行）**：改为 `if (lc !== '_' || src[0] !== '_') prevChar = lc;`——仅在连续 `_` 串尚未结束（下一字符仍为 `_`）时保留串前字符，串尾落盘时立即更新 `prevChar = '_'`；顺带移除 `ListMatchers` 未用第 9 槽与合并 `appendListRaw` 重复 `tailCache.set`。
       - **验证与单测**：新增 `test/specs/new/underscore_before_star_emphasis.{md,html}`（`renderExact: true`，18 组用例含 `b_~~(x)~~_` 与 `b_~(x)~_`）；Oracle 仅同步 1 篇与 `commonmark.js` 字节一致的 fuzz 文档（`DOC #59`, `+7 B`）；ESM `61,371 B` raw / `23,595 B` gz。
    4. **#102 `9088874` — Upstream `#4295`（CommonMark §6.2 Rules 9–10 串内开定界符遇被阻塞的中段定界符过早放弃）**：
       - **用户现象 / 最小复现**：`****x**x*`、`*****x*x**`、`****x**y**z**`、`****x**y*z**`、`****x**y*z*`、`****x**y **a** z*`、`*******x**x*` 在 Marked 中全部无法闭合外层 `*`/`**`，而 `****x**x**`、`**a*a*`、`****x**y*****z**` 必须继续保持内层配对。
       - **根因**：`src/helpers.ts` `scanDelimClose` 在 `midRun && evKind === 2` 遇到 `(runLength + rLength) % 3 === 0` 的阻塞中段定界符时直接 `return` 放弃扫描，未允许后续同余闭合符与外层定界符配对；同时 `getMaxCloseable` 对 `midRun && k === 2` 清零 `mc` 会在前置开定界符（如 `****a *b x**y c* d* e*`）下产生假阴性拒绝。
       - **最小修法（`src/helpers.ts` `getMaxCloseable` & `scanDelimClose`）**：
         1. 在 `scanDelimClose` 中追踪 `midOpen = Math.abs(midOpen - rLength)` 并继续扫描；当后续有效闭合符使 `delimTotal - rLength < lLength` 时，若 `rLength % 3 !== rem` 才提前退出（保留内层配对）并在 `!pedantic` 下通过 `setEmSkip(..., minDelim)` 一次跳过同串所有必然同样退出的短前缀（严格 O(n)），否则清零 `midOpen = 0` 允许外层闭合。
         2. `getMaxCloseable` 移除 `midRun` 位（`classId = (rem << 1) | (openerCanClose ? 1 : 0)`）并停止在 `k === 2` 清零 `mc`，成为数学上严格无假阴性的上界；循环外提升 `const rem = runLength % 3`。
         3. 配套零分配减负：`Tokenizer.ts` `ListMatchers` 8→6 元组与内联 `origHr` 判断、`Lexer.ts` 去冗余 `c0` 预检、`rules.ts` `gfmUrl` 去重 `_extendedEmail`（编译正则字节级 0 diff）。
       - **验证与单测**：新增 `test/specs/new/em_rules9_10_midrun_opener.{md,html}`（`renderExact: true`，23/23 与 `commonmark.js` 0.31.2 字节级一致）；40,000 条随机 + 30,000 条审计定向对抗 fuzz **205 fix / 0 回归**；`redos-regression` 新增 2 条 O(n) 压测；Oracle 仅同步 1 篇更贴近 CommonMark 的 `DOC #170`（`+20 B`）；ESM `61,262 B` raw / `23,583 B` gz。
    5. **#103 `42c4745` — Upstream `#4267`（CommonMark §4.7 多行链接引用定义不得跨越块起始或 Setext 下划线）**：
       - **用户现象 / 最小复现**：`[foo\n# bar]: /url`、`[foo\n- bar]: /url`、`[foo\n> bar]: /url`、`[foo\n```\ncode\n```]: /url`、`[foo\n===\n]: /url`、`[foo]:\n===\n`、`[foo]:\n---\n`、`[foo]: /url\n"t1\n# h"`、`[foo]: /url\n"t1\n===\nt2"`、`[foo]: /url "t1\n# h"`、`[gfm\na | b\n--- | ---\n]: /gfm` 此前被 `r.block.def` 整段吞噬或误解析为链接定义（造成静默吞块）。
       - **根因**：`Tokenizer.def` 仅检查了 `r.block.def` 的无空行限制，未遵守 CommonMark §4.7“链接引用定义只能从段落块开头提取”的块边界约束。
       - **最小修法（`src/Tokenizer.ts` `Tokenizer.def` / `#finishDef` / `isTableInterrupt`、`src/rules.ts`）**：
         1. 仅在 `!this.options.pedantic && !inFinishDef && raw.includes('\n')`（单行 def 与 pedantic 零开销）时：先用 `origBlockNormal.paragraph`（或自定义 `r.block.paragraph`）截断全部标准块中断，再用 `ro.blockquoteSetextReplace` 截断 Setext 下划线；在标准 GFM 模式下若含 `:`/`|`，再以与 `#appendDedentedLinesToItem` 共享的 `isTableInterrupt`（校验非 4 空格缩进 + `parseTableHeader` 列数匹配）精准识别真实 GFM 表格中断而不误伤错列表格行（如 `[foo\nbar\n--- | ---\n]: /u`、`"bar\n--- | ---\nbaz"`）；若截断后变短则对截断前缀重跑 `r.block.def.exec(s)`（使 `[t1]: /t1\n"a\n# h"` 自然回退为无标题 def，而 `[t6]: /t6 "a\n# h"` 整段拒绝）。
         2. `#finishDef` 用 `try/finally` 保存并置位模块级 `inFinishDef`，保护 CommonMark §5.1 Ex. 239 懒惰引用续行（`> [a]:\n===`、`> [a\n===\n]: /u`、`> > [a]:\n===`）不被误判为 Setext 下划线，同时不影响真实引用/缩进下划线（`> [a]:\n> ===`、`- [a]:\n  ===`）。
         3. 配套零开销减负：`src/rules.ts` 内联单用临时常量并移除 `cachedIndentRegex` 死参 `opt`（编译后 `Lexer.rules` 0 diff）、`src/Tokenizer.ts` 内联 3 个单用正则与延迟 `linkRe`、`src/Renderer.ts` 内联 `unicodeSpace`。
       - **验证与单测**：新增 `test/specs/new/def_no_span_block_start.{md,html}`（`renderExact: true`，47 场景：36 组 CommonMark 0.31.2 字节一致 + 懒惰引用续行 + 嵌套列表 + GFM 表格/错列表格回归）；`redos-regression` 新增 3 条 O(n) 压测（含 `bar\n--- | ---\n` × `n`，`n=4000` `0.3–1.4 ms`）；`differential-oracle` **6/6 零 hash 漂移**；ESM `61,488 B` raw / `23,570 B` gz。

- **上游开放 Issue 现状备忘（供后续提上游 PR / Issue 回复参考）**：
  - **本分支已线性化的上游复杂度 Issue**：
    - **Upstream `#4272`**（`"*a*".repeat(n)` / `"a_".repeat(n)`）：本分支**已严格线性 O(n)**（`n = 20,000` 仅 **`12.7 ms` / `7.5 ms`**，受益于 `scanDelimClose` 惰性索引 + `lastCloser` 帧缓存）。
    - **Upstream `#4231`**（`"    x\n>     y\n".repeat(n)`）：本分支**已严格线性 O(n)**（`n = 8,000` 仅 **`42.7 ms`**，受益于 `Tokenizer.blockquote` 拉流器 + `origBlockquoteStart` 快路径）。
  - **本分支已顺带修复的上游开放渲染 Issue**：`#4293`、`#4253`、`#4176`、`#4257`、`#4240`、`#4050` Ex 6 / Ex 318（且 `#4299` 无崩溃）。
  - **已于 `#111 af3c47a` 彻底根治的原超线性项**：**Upstream `#4286`**（`"*a ".repeat(n) + "b" + " c*".repeat(n)`）已通过迭代 CommonMark §6.2 + GFM §6.5 定界符栈根治，`n = 4,000` 稳定在个位数毫秒且无栈溢出。

- **10 MB 超大文档解析线性度画像（`1 → 2.5 → 5 → 10 MB` 实测）**：
  - **混合真实文档 `realistic-10mb`（GFM）**：
    - `1.00 MB`：`69.8 ms`（`14.32 MB/s`；block `22.9ms` 31% / inline `42.1ms` 56% / render `9.8ms` 13%）
    - `2.50 MB`：`147.9 ms`（`16.90 MB/s`, `p = 0.82`；block `50.7ms` / inline `86.3ms` / render `37.5ms`）
    - `5.00 MB`：`278.5 ms`（`17.95 MB/s`, `p = 0.91`；block `88.3ms` / inline `187.4ms` / render `45.8ms`）
    - **`10.00 MB`：`639.4 ms`（`15.64 MB/s`；block `254.0ms` 37% / inline `317.2ms` 46% / render `117.3ms` 17%）**
    - 全程 `1 → 10 MB` 幂律指数 **`p = 0.96`**（`block 1.04`、`inline 0.88`、`render 1.08`）——**严格线性 O(n)**。
  - **10 类单特性 10 MB 压力测试（`1 → 5 → 10 MB`，`--expose-gc` 清堆指数全在 `0.89–1.16`，无超线性瓶颈）**：
    - `html-blocks` `121.3 ms (p=1.04)` · `prose` `171.5 ms (p=0.91)` · `blockquote+code` `452.9 ms (p=0.94)` · `long-single-para` `682.8 ms (p=1.06)` · `lists` `695.2 ms (p=0.91)` · `unique-reflinks` `752.2 ms (p=1.13)` · `tables` `880.1 ms (p=1.07；未清堆时因 150–300 MB 活跃 AST 堆 GC 压力呈 p=1.26)` · `inline-mix` `1,010.0 ms (p=0.97)` · `huge-single-table` `1,108.7 ms (p=1.16)` · `huge-single-list` `1,253.5 ms (p=0.89)`。

- **HEAD `42c4745` 最终三组硬指标（vs `20e15f0` 永久基线 `71,093 B` raw / `21,451 B` gz；17/17 基准全胜）**：
  - **打包体积 (`lib/marked.esm.js`)**：**`61,488 B` raw（`-9,605 B` / `-13.51%` vs 基线） / `23,570 B` gz（`gz9 23,556 B`，`+9.88%`，低于 `23,596 B` 硬上限 `+26 B` 余量）**；UMD `62,368 B` raw / `23,968 B` gz（`gz9 23,957 B`）。
  - **大文档 1 MB（交替对比 `20e15f0` 基线，10/10 全胜）**：`realistic` GFM **`8.51 vs 5.98 MB/s (1.42×)`** / CM **`14.93 vs 7.88 (1.89×)`** · `prose` **`3.00×`/`2.44×`** · `list` **`1.43×`/`1.35×`** · `table` **`1.22×`/`1.59×`** · `inline` **`1.31×`/`1.06×`**。
  - **小文档热态 & 5 进程冷启动（vs `20e15f0` 7/7 全胜，Hash 6/6 PASS）**：`chat-1kb` **`14.49 vs 6.98 MB/s (2.08×)`** / **`22.68 vs 9.86 (2.30×)`** · `comment-5kb` **`14.43 vs 6.29 (2.29×)`** / **`19.28 vs 9.32 (2.07×)`** · `readme-20kb` **`10.78 vs 6.60 (1.63×)`** / **`13.76 vs 9.69 (1.42×)`** · 5 进程冷启动 1 KB **`32.49 vs 50.64 ms (0.64×)`**（Import **`14.86 vs 23.86 ms`**，显著快于 `commonmark.js` `56.01 ms` 与 `markdown-it` `56.40 ms`）。
  - **全门禁（HEAD `42c4745`）**：`build` PASS · `lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · Specs **2,127/2,127** · Unit **275/276**（0 fail）· Oracle **6/6** · Extensions PASS · Edge-cases PASS · Fuzz PASS · `redos-inline-check` **24/24 LINEAR** · `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC / 3 BORDERLINE / 59 LINEAR）**。

- **回顾审计 Audit #3（6/6）& 阻塞修复 & 热路径零分配恢复已全部本地落地（`3bbfaaa` #95、`833097e` #96、`c9e3b49` #97；三笔提交均获 `880cf4fd` 明确 `VERDICT: APPROVE`）**：
  - **三笔拆清提交内容**：
    1. **#95 `3bbfaaa`** — `fix: close def-table ReDoS bypass, preserve multi-line lazy link defs, and compact bundle`：
       - **Blocking #1（L0 `def`+表格 O(n²) ReDoS 绕过）**：`src/Lexer.ts` `// def` 仅在 `lastToken?.type !== 'text'` 时放行（精准保真 `paragraph` 语义与 `DOC #171`）；`src/Tokenizer.ts` 用 `defLinks` `WeakSet` 追踪列表项内新增定义并同步封堵 1/2/3 行 `def`+表格绕过（新增 11 条线性压测）。
       - **Blocking #2（CommonMark §4.7 多行懒续行链接定义）**：`src/Tokenizer.ts` 新增 `#finishDef` + `tailTokens`，在列表项/引用块内补齐跨懒续行标题/URL 的链接定义，并修复审查检出的两处边界（引用块内 `#lexItem(..., lc.type === 'paragraph')` 保留 `<p>`、以及 `#finishDef` 后按 `isTextToken(toks.at(-1))` 决定 `needsRelex` 避免吞噬紧随 Setext/表格）。
       - **安全压舱与审查修复**：共享 sticky `PED_LINK_TAIL_RE`（`recheck: safe`）统一 `pedFastLink`；`src/helpers.ts` 代理项判断改用精确 `(code >> 11) === 27`（避免 `(code & 0xf800) === 0xd800` 误伤 32,768 个星界码位 `&#x1d800;..&#x10dfff;`）；`Tokenizer.list` 懒路径合入 `#continueList` + `makePuller`；修复 `tailCache` 尾空行、`#continueList` 嵌套 `lazyOnly = true`、`#continueBlockquote` `!allowQuoted` Setext 截断、及 `Tokenizer.table` `!tableRule.source` 兼容 spy 与自定义 RegExp；ESM 压至 `60,973 B` raw / `23,492 B` gz（`+104 B` 余量）。
    2. **#96 `833097e`** — `fix: restore Rules.other API keys and pedantic scanLinkSpans tail skip`：
       - **Audit #3 F6**：`src/rules.ts` 原样恢复 `20e15f0` 全部 8 个上游 `Rules['other']` 正则键（`outputLinkReplace`/`escapeReplace`/`escapeTestNoEncode`/`escapeReplaceNoEncode`/`findPipe`/`splitPipe`/`notSpaceStart`/`endingNewline`），`escapeHtmlEntities` 复用 `other.escapeReplace*`，移除未用 `origNestedBlockMarker`（`extensions-compat` 新增 8 键验证）。
       - **Audit #3 F5**：`src/helpers.ts` `scanLinkSpans` 在 `pedantic` 模式下复用共享 sticky `PED_LINK_TAIL_RE` 跳过已完成 `(...)` 链接尾，修复 `[a](url with spaces "`") [`x`](u)` 与未闭合 `[a](` 后接 real link 场景（`spec-edge-cases` 新增 6 组回归，全部老 pedantic spec 100% 通过）；ESM `61,222 B` raw / `23,567 B` gz（`+29 B` 余量）。
    3. **#97 `c9e3b49`** — `perf: eliminate hot-path array allocations in helpers`：
       - **提交后基准拦截的回归与修复**：对 `#96 833097e` 跑 `9a81164` 交替基准时发现 5/10 项 1 MB 语料变慢 `-10%..-14%`（`realistic CM 0.86×`、`table GFM/CM 0.87×`、`inline CM 0.86×`、`list GFM 0.90×`）；定位到压体积时 `src/helpers.ts` 引入的热路径数组分配（`readDelim` 每次匹配分配 `[len, kind]`、`scanLinkSpans` 每次无条件分配 `bt`/`hints`、`splitCells` `i <= len` 三元判断）。仅改 `src/helpers.ts`（`+30/-21`）恢复零分配实现，仅增 `+1 B` gz，将 1 MB 相对 `9a81164` 的几何平均吞吐直接拉回 **`1.061×`**。
  - **三组硬指标（HEAD `c9e3b49` vs `20e15f0` 永久基线 `71,093 B` raw / `21,451 B` gz；17/17 基准全胜）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`61,309 B` raw（较 `9a81164` 再减 `-129 B`，`-9,784 B` / `-13.76%` vs 基线） / `23,568 B` gz（`gz9 23,553 B`，较 `9a81164` 再降 `-2 B`，`+9.87%`，低于 `23,596 B` 硬上限 `+28 B` 余量）**；UMD `62,189 B` raw / `23,978 B` gz（`gz9 23,963 B`）。
    - **大文档 1 MB（交替对比 `20e15f0` 基线，10/10 全胜，8/8 黄金 SHA-256 PASS）**：`realistic` GFM **`7.81 vs 5.74 MB/s (1.36×)`** / CM **`12.16 vs 9.53 (1.28×)`** · `prose` **`3.32×`/`2.47×`** · `list` **`1.27×`/`1.32×`** · `table` **`1.21×`/`1.23×`** · `inline` **`1.34×`/`1.09×`**。
    - **小文档热态 & 5 进程冷启动（vs `20e15f0` 7/7 全胜，Hash 6/6 PASS）**：`chat-1kb` **`17.45 vs 12.59 MB/s (1.39×)`** / **`29.37 vs 16.18 (1.81×)`** · `comment-5kb` **`17.53 vs 11.50 (1.52×)`** / **`24.19 vs 14.67 (1.65×)`** · `readme-20kb` **`16.78 vs 10.57 (1.59×)`** / **`20.40 vs 13.53 (1.51×)`** · 5 进程冷启动 1 KB **`25.93 vs 36.45 ms (0.71×)`**（Import **`12.18 vs 18.99 ms`**，快于 `commonmark.js` `36.57 ms` 与 `markdown-it` `54.02 ms`）。
  - **直接对比上一轮 `9a81164`（7 轮交替 1 MB + 同批 `small-doc-bench`）**：
    - **大文档 1 MB（9/10 胜，几何平均 `1.061×`）**：`realistic GFM` **`1.12×`**、`realistic CM` **`0.94×`（`20.32 vs 21.53 MB/s`，`+2.4 ms` 唯一略慢项）**、`prose GFM/CM` **`1.22×`/`1.15×`**、`list GFM/CM` **`1.06×`/`1.03×`**、`table GFM/CM` **`1.03×`/`1.06×`**、`inline GFM/CM` **`1.01×`/`1.01×`**。
    - **小文档 & 冷启动（7/7 全胜 `9a81164`）**：`chat-1kb` `+35%`/`+19%`、`comment-5kb` `+20%`/`+48%`、`readme-20kb` `+14%`/`+43%`、5 进程冷启动 1 KB **`25.93 vs 34.65 ms`（`-25%`）**。
  - **全门禁（HEAD `c9e3b49`）**：`build` PASS · `lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · `0/127` 编译后 `Lexer.rules` diff · Specs **2119/2119**（含全部旧 pedantic specs）· Unit **275/276**（0 fail）· Lab **155/155**（Oracle `6/6` **0/2,028 diff**、Extensions **22/22**、Edge-cases **94/94**、ReDoS **28/28**、Fuzz **5/5**）· `redos-inline-check` **24/24 LINEAR + 12/12 PASS** · `redos-scan` **62/62 ALL LINEAR（0 SEVERE / 0 QUADRATIC / 0 BORDERLINE）** · `test:recheck -- other` 0 漏洞。
- **用户可感知边缘场景 Round 32 + 回顾审计 Audit #3 F1–F4 已本地落地（`9a81164`, #93；用户直批全量门禁通过即提；注：Audit #3 F5/F6 已于 `#96 833097e` 闭环）**：
  - **修复内容（仅 1 个源码文件 `src/Tokenizer.ts`）**：
    1. **Route 1 按需增量 `blockTokens` 刷新取代单层 `stepListLeaf` 状态机**：删除 `stepListLeaf` / `stripNestedBlockMarkers` / `ListState`，仅在非 `pedantic` 列表项遇到候选懒续行（`lead < indent && !lastBlank`）时通过 `#lexItem`（`try/finally` 保存并恢复 `lexer.state.top`，顺带修复嵌套列表泄漏 `st.top = true` 破坏外层紧凑列表与 5 篇 Pedantic fuzz 文档的潜伏缺陷）词法化当前项，以 `canLazyTokens` 递归校验嵌套 `blockquote`/`list` 末叶并经统一 `#continueChild`（含自定义 `tokenizer.blockquote`/`list` 返回 `false` 回退与 `blockquoteStart` 护栏）分发懒续行，一次解决 **51/51 个 Round 32 嵌套容器懒续行用例**（含嵌套引用块/子列表/多层混嵌/外层引用→列表→嵌套容器/嵌套 GFM 表格/闭合围栏后续段 `valid-sub-fence-then-para`）以及 **Audit #3 F4（4A 非 `1.` 表头 / 4B 多行链接定义 / 4C 欠缩进懒分隔行）**。
    2. **单调 `inlineQueue` 与链接定义顺序 + 关键边界守护**：`flushItems()`（`nextLex` 游标）在提前词法化任一列表项前先按文档顺序刷新前序未词法化项，根治差分 Oracle 拦住的 Fuzz Doc #132（`-1,968 B` 静默丢行）并保真 CommonMark 首定义优先；统一 `lastItem` 末尾 `rtrim` 沿 `list`/`list_item`/`blockquote` 下钻修剪 `text`/`paragraph`/`html` 与 `iq.at(-1).src`（以 `li && li.tokens === lc.tokens` 防空队列 `undefined === undefined` 崩溃）；`#appendDedentedLinesToItem` 在 `mergeNextList` 后补插 `space('\n\n')` 保真外层松散列表同时不拆散同标子列表。
    3. **Audit #3 F1 & F2（ReDoS O(n²) 根治）**：`#appendDedentedLinesToItem` `needsRelex` 用 `hasTableL2` + `!/^(?: {4}| {0,3}\t)/` + `ro.tableHeader.exec` + `parseTableHeader` 精准守卫；引入 `tailCache = new WeakMap<object, [string, number]>()` 缓存末行与缩进/换行标记并维持 `lastInline.src === child.text` 引用相等，彻底消除 `#continueList` V8 `ConsString` 扁平化二次方退化。
    4. **Audit #3 F3（CommonMark §4.6 紧凑列表 HTML Type 7）**：`Tokenizer.html()` 改用 `isTextToken(this.lexer.state.lastToken)`，阻止 HTML Block Type 7 打断紧凑列表内开放段落。
  - **三组硬指标（vs `20e15f0` 永久基线 `71,093 B` raw / `21,451 B` gz；17/17 基准全胜）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`61,438 B` raw（较 Round 31 再减 `-43 B`，`-9,655 B` / `-13.58%` vs 基线） / `23,570 B` gz（`gz9 23,555 B`，较 Round 31 再降 `-19 B`，`+9.88%`，低于 `23,596 B` 硬上限 `+26 B` 余量）**；UMD `62,327 B` raw / `23,976 B` gz。
    - **大文档 1 MB（交替对比基线，10/10 全胜，8/8 黄金 SHA-256 PASS）**：`realistic` GFM **`10.10 vs 7.45 MB/s (1.36×)`** / CM **`15.78 vs 11.81 (1.34×)`** · `prose` **`4.47×`/`2.38×`** · `list` **`1.16×`/`1.46×`** · `table` **`1.30×`/`1.25×`** · `inline` **`1.18×`/`1.29×`**。
    - **小文档热态 & 5 进程冷启动（7/7 全胜，Hash 6/6 PASS）**：`chat-1kb` **`18.36 vs 12.50 MB/s (1.47×)`** / **`26.51 vs 17.19 (1.54×)`** · `comment-5kb` **`17.17 vs 12.53 (1.37×)`** / **`22.66 vs 15.26 (1.48×)`** · `readme-20kb` **`14.66 vs 8.22 (1.78×)`** / **`2.30 vs 1.86 (1.23×)`** · 5 进程冷启动 1 KB **`22.74 vs 29.81 ms (0.76×)`**（Import **`10.34 vs 14.96 ms`**，显著快于 `commonmark.js` `36.00 ms` 与 `markdown-it` `54.74 ms`）。
  - **全门禁**：`build`（`esbuild`+`types`+`man`）PASS · `lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · Specs **2119/2119**（含新增 `list_nested_container_no_lazy` 31 组 `renderExact: true` 与修正 `list_html_block_no_lazy.html` L106）· Unit **275/276**（0 fail）· Lab **152/152**（Oracle 6/6 **0/28 仓库文档 diff**、CM 仅 `#188/#343` `+1 B` F3 改善、GFM/Breaks 仅 F4C 6 篇 + F3 2 篇、Pedantic 仅 `#59/#141/#169/#235/#268` `#lexItem` `st.top` 修复、Fuzz Doc #132 `0 B` diff；Extensions 21/21；Edge-cases 92/92；ReDoS **28/28**；Fuzz 5/5）· `redos-inline-check` ALL LINEAR · `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC / 3 BORDERLINE / 59 LINEAR）**。
- **用户可感知边缘场景 Round 31 已落地（`acd7dd9`, #91；`880cf4fd` 一次审查 `VERDICT: APPROVE`）**：
  - **修复内容**：对齐 GFM 0.29 §4.10 / CommonMark 0.31.2 §5.2 **列表项内 GFM 表格不再吞并后续未缩进段落（不再被错误塞成表格多出的一行）**：
    1. `src/Tokenizer.ts`：扩展单项可变元组 `ListState` 第 6 槽保存上一发射行（在更新 `st[0..5]` 前传给 `stepListLeaf`），新增 `'|'` 表格叶子状态复用 `rules.block.table`（严格 O(n)、零新增正则）：表头通过 `tb.exec(hdr + '\n' + line)`、`parseTableHeader`、`tb.exec('a|\n-|\n' + hdr + '\n')![3]`（排除空行/缩进代码/标题/HR/引用/围栏/列表/HTML1–6）、`!rules.block.def.test(hdr)` 及 `!ro.blockquoteListItemStart.test(hdr)` 校验；表体行精确复用 `gfmTable` 中断集合（遇空行/`>`/`1.`/`- `/围栏/HTML1–6/4 空格代码中断并无缝交接给后续叶子状态；`2.` 行与 Type 7 `<span>` 行留在表内）；`#continueList` 同步初始化 `lastChild?.type === 'table'` 的 `'|'` 状态与 `isTextToken(lastChild)` 的表头候选；`gfm: false` / `pedantic: true` / 自定义 `rules.block.table` 完全隔离。
    2. 零公共 API 删减、零行为变更安全压舱（127/127 编译后 `Lexer.rules` 正则字节级 0 diff）：`src/rules.ts` 将 8 处单用 `edit()` 内联为正则字面量/精简构造、`src/helpers.ts` 去除内部 `withSaved` 死守卫与精简 `findClosingBackticks`、`src/Renderer.ts` 消除 `table()` 内层闭包、`src/Lexer.ts`/`src/Instance.ts`/`src/Tokenizer.ts` 精简局部复用。
  - **三组硬指标（vs `20e15f0` 永久基线 `71,093 B` raw / `21,451 B` gz；17/17 基准全胜）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`61,481 B` raw（`-9,612 B` / `-13.52%` vs 基线） / `23,589 B` gz（`gz9 23,575 B`，与 Round 30 完全持平、`+9.97%`，低于 `23,596 B` 硬上限 `+7 B` 余量）**；UMD `62,361 B` raw / `24,000 B` gz。
    - **大文档 1 MB（交替对比基线，10/10 全胜，8/8 黄金 SHA-256 PASS）**：`realistic` GFM **`13.36 vs 10.60 MB/s (1.26×)`** / CM **`16.02 vs 13.97 (1.15×)`** · `prose` **`3.91×`/`3.80×`** · `list` **`1.31×`/`1.41×`** · `table` **`1.37×`/`1.31×`**（受益于 `Renderer.table` 去闭包）· `inline` **`1.28×`/`1.29×`**。
    - **小文档热态 & 5 进程冷启动（7/7 全胜，Hash 6/6 PASS）**：`chat-1kb` **`16.96 vs 15.03 MB/s (1.13×)`** / **`27.76 vs 20.12 (1.38×)`** · `comment-5kb` **`17.87 vs 13.81 (1.29×)`** / **`24.37 vs 20.89 (1.17×)`** · `readme-20kb` **`15.24 vs 13.22 (1.15×)`** / **`15.74 vs 8.39 (1.88×)`** · 5 进程冷启动 1 KB **`27.51 vs 32.05 ms (0.86×)`**（Import `12.51 vs 15.99 ms`，快于 `commonmark.js` `30.03 ms` 与 `markdown-it` `57.20 ms`）。
  - **全门禁**：`build` PASS · `lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · Specs **2117/2117**（含新增 `list_table_no_lazy` 20 组 `renderExact: true`）· Unit **275/276**（0 fail）· Lab **147/147**（Oracle 6/6 仅同步已核验改善的 Fuzz Doc #296 `docs-250-299` `-46 B` / 0/28 仓库文档 diff / 0/500 CM / 0/500 Pedantic、Extensions 20/20、Edge-cases 88/88 含 4 组 O(n) 压测、ReDoS **27/27**、Fuzz 5/5）· `redos-inline-check` ALL LINEAR · `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC / 61 LINEAR）**。
- **用户可感知边缘场景 Round 30 已落地（`f6924e9`, #89；`880cf4fd` 复审 `VERDICT: APPROVE`）**：
  - **修复内容**：对齐 CommonMark 0.31.2 §4.6 / §5.2 **列表项内多行 HTML Block（Types 1–7）不再吞并后续未缩进段落**：
    1. `src/Tokenizer.ts` & `src/helpers.ts`：将列表逐行步进改为单项可变元组 `ListState`（消除每行 5 元组分配），新增统一叶子状态机 `stepListLeaf`（同时管理围栏代码块与 HTML Block Types 1–7，复用 `rules.block.html`，零新增正则、严格 O(n)）：Types 1–5 跨空行保持开放并以 `line.trimStart().slice(0, 9) + '\n'` 记录前缀、仅在含 `>` 行检测闭合、闭合后转 `'!'` 阻断下一行懒延续；Types 6–7 以 `' '` 跨行保持至空行闭合（Type 6 可打断段落、Type 7 在开放段落中拒绝打断）；HTML 块与围栏块互不误触发；`#continueList` 初始化增加 `pedantic || lineIsLazy || isTextToken(lastChild)` 守卫防止懒延续段落行产生假状态；`pedantic` 与自定义 `rules.block.html` 完全隔离。
    2. 零公共 API 删减、零行为变更安全压舱（127/127 编译后 `Lexer.rules` 正则字节级 0 diff）：移除 Node>=20 / ES2018 死分支 `supportsLookbehind`、去重 `rDelimCore` 前缀、收窄内部 `findClosingBracket` 为 `()`、精简 `interruptsBlockquoteParagraph` / `backpedalUrl` / `imageTextTokens` / `isStockInline` / `#continueNestedInBlockquote`。
  - **三组硬指标（vs `20e15f0` 永久基线 `71,093 B` raw / `21,451 B` gz；17/17 基准全胜）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`61,418 B` raw（较 Round 29 再减 `-66 B`，`-9,675 B` / `-13.61%` vs 基线） / `23,589 B` gz（`gz9 23,576 B`，较 Round 29 再降 `-1 B`，`+9.97%`，低于 `23,596 B` 硬上限 `+7 B` 余量）**；UMD `62,298 B` raw / `23,995 B` gz。
    - **大文档 1 MB（交替对比基线，10/10 全胜，8/8 黄金 SHA-256 PASS）**：`realistic` GFM **`5.70 vs 4.52 MB/s (1.26×)`** / CM **`5.50 vs 4.74 (1.16×)`** · `prose` **`2.82×`/`2.68×`** · `list` **`1.54×`/`1.35×`**（受益于零分配 `ListState`）· `table` **`1.06×`/`1.79×`** · `inline` **`1.08×`/`1.17×`**。
    - **小文档热态 & 5 进程冷启动（7/7 全胜，Hash 6/6 PASS）**：`chat-1kb` **`13.52 vs 10.04 MB/s (1.35×)`** / **`22.28 vs 15.58 (1.43×)`** · `comment-5kb` **`14.39 vs 10.68 (1.35×)`** / **`14.21 vs 11.79 (1.21×)`** · `readme-20kb` **`5.65 vs 4.83 (1.17×)`** / **`5.47 vs 4.52 (1.21×)`** · 5 进程冷启动 1 KB **`28.64 vs 36.34 ms (0.79×)`**（Import `13.26 vs 17.40 ms`，显著快于 `commonmark.js` `54.68 ms` 与 `markdown-it` `62.69 ms`）。
  - **全门禁**：`build` PASS · `lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · Specs **2115/2115**（含新增 `list_html_block_no_lazy` 25 组 `renderExact: true`）· Unit **275/276**（0 fail）· Lab **145/145**（Oracle 6/6 **0/2,028 diff 零 hash 改动**、Extensions 20/20、Edge-cases 87/87 含 6 条 Audit #1 回归与 5 组 O(n) 压测、ReDoS **27/27**、Fuzz 5/5）· `redos-inline-check` ALL LINEAR · `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC / 58 LINEAR）**。
- **性能与体积专题 Round 29 已落地（`0fac6c7`, #87；`880cf4fd` `VERDICT: APPROVE`）**：
  - **改动内容（5 个 `src/` 文件，净 `-1` 行，零语义/输出变更）**：
    1. `src/rules.ts`（`T12`，用户批准）：清理 8 个零引用 `other.*` 死键（`outputLinkReplace`/`escapeReplace`/`escapeTestNoEncode`/`escapeReplaceNoEncode`/`findPipe`/`splitPipe`/`notSpaceStart`/`endingNewline`，保留 `other.escapeTest`），释放 `-77 B` gz 预算。
    2. `src/helpers.ts`：`escapeHtmlEntities` 保留 `other.escapeTest` 快检并用 `recheck` 认证 `safe` 的 `ESC_ENCODE_RE`/`ESC_NOENCODE_RE` 配合 `html.replace` 取代逐字符 JS 循环（击中 README 20 KB 15.8% CPU 热点）；`getBuiltInEmStrongRegs` 改为先查 `emStrongScanRegs` WeakMap 并校验 `pair[2] === slot`（覆盖含 `pedantic` 的全部 4 预设，缓存命中零闭包）。
    3. `src/Lexer.ts` & `src/Parser.ts`：`sameProps`/`isStockInline` 改为零闭包 `for` 循环（重排 `IR_KEYS` 以 `text,br` 优先快拒）；`Lexer.lex`/`lexInline` 与 `Parser.parse`/`parseInline` 在无自定义 `tokenizer`/`renderer` 时跳过 `withSaved` 数组+闭包分配（保留共享实例重入保护）；`inlineTokens` 与 `#maskSrc` 去重 `scanLinkSpans` 扫描，并在 `tokens.links` 无自有键时跳过 `maskRefs` 闭包与 `reflinkSearch`。
    4. `src/Tokenizer.ts`：`endsListItem` 将列表项/引用块匹配前移；`Tokenizer.list` 以 `if (!endEarly && src)` 在末尾项跳过无用 `makeListMatchers`/`stepFence`。
  - **三组硬指标（vs `20e15f0` 永久基线 `71,093 B` raw / `21,451 B` gz；17/17 基准全胜；同步对照改造前 `de2d16e`）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`61,484 B` raw（较 `de2d16e` 再减 `-47 B`，`-9,609 B` / `-13.52%` vs 基线） / `23,590 B` gz（`gz9 23,572 B`，`+9.97%`，低于 `23,596 B` 硬上限 `+6 B` 余量）**；UMD `62,364 B` raw / `23,986 B` gz。
    - **大文档 1 MB（交替对比基线，10/10 全胜，8/8 黄金 SHA-256 PASS）**：`realistic` GFM **`12.02 vs 8.77 MB/s (1.37×)`**（较 Round 28 `1.24×` 再提升） / CM **`18.96 vs 15.01 (1.26×)`** · `prose` **`140.04 vs 44.63 (3.14×)`** / **`217.84 vs 79.92 (2.73×)`** · `list` **`1.45×`/`1.31×`** · `table` **`1.17×`/`1.33×`** · `inline` **`1.20×`/`1.07×`**。
    - **小文档热态 & 5 进程冷启动（7/7 全胜 `20e15f0`，Hash 6/6 PASS）**：`chat-1kb` **`22.35`/`33.03 MB/s`**（vs `20e15f0` **`1.41×`/`1.33×`**；vs `de2d16e` `+5.9%`/`+9.8%`）· `comment-5kb` **`20.47`/`26.87 MB/s`**（vs `20e15f0` **`1.38×`/`1.62×`**；vs `de2d16e` `+3.0%`/`+17.2%`）· `readme-20kb` **`17.90`/`25.02 MB/s`**（vs `20e15f0` **`1.17×`/`2.88×`**；vs `de2d16e` CM `+15.4%`、GFM p95 `-14%`）· 5 进程冷启动 1 KB **`21.61 ms`**（Import `8.63 ms`；vs `20e15f0` `26.78 ms` **`0.81×`**；vs `de2d16e` `26.23 ms` **`-17.6%`**；显著快于 `commonmark.js` `30.07 ms` 与 `markdown-it` `42.28 ms`）；官方 `node test/bench.js` `marked 4,755 ms` vs `commonmark 2,936 ms`（`62%`）/`markdown-it 6,386 ms`（`99.54%`）。
  - **全门禁**：`recheck.checkSync` 2/2 safe · `build` PASS · `lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · Specs **2113/2113** · Unit **275/276**（0 fail）· Lab **143/143**（Oracle 6/6 **0/2,028 diff 零 hash 改动**、Extensions 20/20、Edge-cases 85/85、ReDoS **27/27**、Fuzz 5/5）· `redos-inline-check` ALL LINEAR · `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC / 59 LINEAR）**。
- **用户可感知边缘场景 Round 28 已落地（`de2d16e`, #85；`880cf4fd` `VERDICT: APPROVE`）**：
  - **修复内容**：对齐 CommonMark 0.31.2 §4.6 **HTML Block Type 3 单行 `<?>` 闭合**：仅改 `src/rules.ts:190` 1 行（`|<\\?(?:>|[\\s\\S]*?(?:\\?>|$))[^\\n]*\\n*`，与上方 Type 2 `_comment` 对称，仅用非捕获分组，不改变 `cap[1]` 索引），修复 `<?>\nfoo`、`<?> trailing\nfoo`、`<?>\nbar\n?>\nbaz`、`foo\n<?>\nbar`、`> <?>\n> foo` 等单行 `<?>` 吞并后文至 EOF 的缺陷，同时严格保留 §6.6 行内 PI 需两个 `?`（`a <?> b` -> `&lt;?&gt;`）、未闭合 `<? >\nfoo` 与 `pedantic` 语义。
  - **三组硬指标（vs `20e15f0` 永久基线 `71,093 B` raw / `21,451 B` gz；17/17 基准全胜）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`61,531 B` raw（`-9,562 B` / `-13.45%` vs 基线） / `23,581 B` gz（`gz9 23,568 B`，`+9.93%`，低于 `23,596 B` 硬上限 `+15 B` 余量）**；UMD `62,411 B` raw / `23,988 B` gz。
    - **大文档 1 MB（交替对比基线，10/10 全胜，8/8 黄金 SHA-256 PASS）**：`realistic` GFM **`5.84 vs 4.72 MB/s (1.24×)`** / CM **`11.54 vs 9.56 (1.21×)`** · `prose` **`98.34 vs 29.56 (3.33×)`** / **`133.37 vs 52.86 (2.52×)`** · `list` **`1.32×`/`1.31×`** · `table` **`1.40×`/`1.11×`** · `inline` **`1.13×`/`1.06×`**。
    - **小文档热态 & 5 进程冷启动（7/7 全胜，Hash 6/6 PASS）**：`chat-1kb` **`23.02 vs 12.28 MB/s (1.87×)`** / **`29.71 vs 17.29 (1.72×)`** · `comment-5kb` **`18.94 vs 13.89 (1.36×)`** / **`22.40 vs 18.69 (1.20×)`** · `readme-20kb` **`19.54 vs 16.63 (1.17×)`** / **`23.21 vs 16.98 (1.37×)`** · 5 进程冷启动 1 KB **`23.46 vs 27.70 ms (0.85×)`**（Import `9.19 vs 14.61 ms`，显著快于 `commonmark.js` `34.37 ms` 与 `markdown-it` `70.59 ms`）。
  - **全门禁**：`recheck --safe` 2/2 safe + `vuln.js` `0 ms` · `build` PASS · `lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · Specs **2113/2113**（含新增 `html_block_type3_single_line_close` 14 场景 `renderExact: true`）· Unit **275/276**（0 fail）· Lab **143/143**（Oracle 6/6 仅同步单桶 `docs-450-499`：Fuzz Doc #452 现与 CommonMark 字节级一致，0/28 仓库文档 / 0/500 Pedantic diff；Extensions 20/20、Edge-cases 85/85、ReDoS **27/27**、Fuzz 5/5）· `redos-inline-check` **24/24 LINEAR + 12/12 语义 PASS** · `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC / 59 LINEAR）**。
- **用户可感知边缘场景 Round 27 已落地（`25b7678`, #83；`880cf4fd` 复审 `VERDICT: APPROVE`）**：
  - **修复内容**：对齐 CommonMark 0.31.2 §4.3 / §4.4 / §5.2 **列表项 4 空格项目符号懒延续、列表项内 4+ 空格缩进段落续行与短/截断懒延续行保真**：(1) `src/Tokenizer.ts` 在非 `pedantic` 的 `Tokenizer.list` 与 `#continueList` 首行去除 4 空格项目符号缩进（`itemContents = line = line.slice(indent)` / `.slice(itemIndent - b)`），修复 `-    foo\nbar`、`1.    foo\nbar`、`> -    foo\n> bar` 等懒延续脱离列表的缺陷，同时保留 5 空格缩进代码块（`-     code\nbar`）；(2) `stepListLine` 在 `lead >= indent + 4` 且 `canLazyContinueList` 为真时标记 `lineIsLazy = true`（复用 `lineIsLazy` 保持 `prevLine` 并跳过 `stepFence`），并在 `lead < indent + 4` 的 Setext 下划线（`===`/`---`）及 `canLazyContinueList` 的空嵌套容器标记（`!isBlankLine(lastBlockLine, rules)`，如 `- > foo\n  >`）处正常结束开放段落，修复 `- foo\n      bar\nbaz`、`- foo\n\t\tbar\nbaz`、`> - a\nb\n>       c\n> d` 的缩进续段同时不误吞 `- foo\n  ===\n      code\nbaz`、`- foo\n  ---\n      code\nbaz`、`- > foo\n  >\n      code\nbaz` 后的未缩进段落；(3) `canLazyContinueList` 对非 `pedantic` `lineIsLazy` 快速返回 `true`，`stepListLine` 与 `#continueList` 保留非 `pedantic` 懒延续原始 `prevLine`（修复 `- foo\nx\n===`、`- foo\nxx# bar\nbaz`、`> - foo\nx\n   ===`），并在 `src/Lexer.ts` `blockTokens` 将非 `pedantic` `t.code` 追加至 `paragraph`/`text` 时用 `rtrim(token.text, '\n')` 消除多余双换行（同时修复 3 篇既有 fuzz 双换行文档 `#142/#171/#303`）；(4) 配合 `src/Lexer.ts`（统一未配对分隔符快路径为负值 `st._e = -n` 且严格维护 `st._e === 0` 复位不变量、`hasHardBr` 单次 `includes`）与 `src/Tokenizer.ts`（`normListLine`/`blockquote`/`link` 等价精简）在零行为变更下将体积压低至比 Round 26 还小 `-20 B` gz；`pedantic` 模式 100% 零变更（0/500 diff）。
  - **三组硬指标（vs `20e15f0` 永久基线 `71,093 B` raw / `21,451 B` gz；16/16 热态全胜 + 冷启动持平）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`61,525 B` raw（较 Round 26 再减 `-186 B`，`-9,568 B` / `-13.46%` vs 基线） / `23,575 B` gz（`gz9 23,561 B`，`+9.90%`，较 Round 26 再降 `-20 B`，低于 `23,596 B` 硬上限 `+21 B` 余量）**；UMD `62,405 B` raw / `23,982 B` gz。
    - **大文档 1 MB（交替对比基线，10/10 全胜，8/8 黄金 SHA-256 PASS）**：`realistic` GFM **`6.87 vs 5.49 MB/s (1.25×)`** / CM **`9.75 vs 8.25 (1.18×)`** · `prose` **`100.80 vs 25.34 (3.98×)`** / **`120.68 vs 39.15 (3.08×)`** · `list` **`1.41×`/`1.23×`** · `table` **`1.36×`/`1.23×`** · `inline` **`1.19×`/`1.01×`**。
    - **小文档热态 & 5 进程冷启动（6/6 热态全胜，Hash 6/6 PASS）**：`chat-1kb` **`13.52 vs 11.02 MB/s (1.23×)`** / **`19.70 vs 13.71 (1.44×)`** · `comment-5kb` **`11.14 vs 10.17 (1.09×)`** / **`14.07 vs 11.63 (1.21×)`** · `readme-20kb` **`12.18 vs 9.28 (1.31×)`** / **`12.69 vs 10.22 (1.24×)`** · 5 进程冷启动 1 KB **`41.51 vs 40.94 ms (1.01×)`**（Import `18.17 vs 19.32 ms`，显著快于 `commonmark.js` `59.51 ms` 与 `markdown-it` `95.77 ms`）。
  - **全门禁**：`build`（`esbuild`+`types`+`man`）PASS · `lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · Specs **2111/2111**（含新增 `list_4space_and_lazy_continuation` 20 场景 `renderExact: true`）· Unit **275/276**（0 fail）· Lab **141/141**（Oracle 6/6 仅同步 5 个验证改善 fuzz 桶：`#142/#171/#303` 消除多余空行、`#206/#324` `false->true` 精确对齐 CM、`#379` 修复多行图片断裂，0/28 仓库文档 / 0/500 Pedantic diff；Extensions 20/20、Edge-cases 83/83 含 3 组 O(n) 压测、ReDoS **27/27**、Fuzz 5/5）· `redos-inline-check` **24/24 LINEAR + 12/12 语义 PASS** · `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC / 59 LINEAR）**。
- **用户可感知边缘场景 Round 26 已落地（`24e2af5`, #81；`880cf4fd` `VERDICT: APPROVE`）**：
  - **修复内容**：对齐 CommonMark 0.31.2 §4.5 / §5.2 **列表项内未闭合围栏代码块不得吞并后续未缩进段落**：(1) `src/helpers.ts` 抽取共享状态步进器 `stepFence(fence, line, ro, skip)` 并复用于 `expandBlockquoteTabs`（顺带拆去 `[string, number]` 元组分配）；(2) `src/Tokenizer.ts` 在非 `pedantic` 模式的 `Tokenizer.list` 与 `#continueList` 中逐行跟踪开放围栏，并直接通过 `stepListLine(..., blankLine || !!fence)` 禁用开放围栏期间的未缩进懒延续（零新增形参），完整修复未闭合反引号/波浪线围栏（``- ```js\n  const x = 1;\nNormal text``、`- ~~~\n  code\nNormal text`）、4 空格项目符号缩进（``-    ```js``）、制表符缩进、围栏打断段落、围栏内空行、错配/过短/4 空格非闭合行、波浪线 info string 含反引号（``- ~~~a`b``）、有序列表、引用块内列表及 `#continueList` 懒延续后开启的围栏，同时保留 5 空格缩进代码块、含反引号代码片段、闭合围栏后段落懒延续、自定义 `rules.other.blockquoteFenceOpen/Close` 及 `pedantic` 模式；(3) 配合 `scanLinkSpans` 与 `Lexer` 零行为变更微压缩严守 gzip 上限。
  - **三组硬指标（vs `20e15f0` 永久基线 `71,093 B` raw / `21,451 B` gz；17/17 基准全胜）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`61,711 B` raw（`-9,382 B` / `-13.20%` vs 基线） / `23,595 B` gz（`gz9 23,578 B`，`+9.995%`，守住 `<= 23,596 B` 硬上限，`+1 B` 余量）**；UMD `62,591 B` raw / `23,985 B` gz。
    - **大文档 1 MB（交替对比基线，10/10 全胜，8/8 黄金 SHA-256 PASS）**：`realistic` GFM **`7.40 vs 5.81 MB/s (1.27×)`** / CM **`10.32 vs 8.48 (1.22×)`** · `prose` **`4.45×`/`3.18×`** · `list` **`1.76×`/`1.36×`** · `table` **`1.22×`/`1.27×`** · `inline` **`1.14×`/`1.07×`**。
    - **小文档热态 & 5 进程冷启动（7/7 全胜，Hash 6/6 PASS）**：`chat-1kb` **`16.52 vs 13.13 MB/s (1.26×)`** / **`28.15 vs 18.04 (1.56×)`** · `comment-5kb` **`16.03 vs 11.95 (1.34×)`** / **`18.55 vs 17.40 (1.07×)`** · `readme-20kb` **`14.37 vs 11.31 (1.27×)`** / **`15.12 vs 11.56 (1.31×)`** · 5 进程冷启动 1 KB **`31.33 vs 36.62 ms (0.86×)`**（Import `13.61 vs 17.45 ms`，快于 `commonmark.js` `42.03 ms` 与 `markdown-it` `59.91 ms`）。
  - **全门禁**：`build`（`esbuild`+`types`+`man`）PASS · `lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · Specs **2109/2109**（含新增 `list_fenced_code_no_lazy` 15 场景 `renderExact: true`）· Unit **275/276**（0 fail）· Lab **139/139**（Oracle 6/6 仅同步单桶 `docs-150-199`：Doc #165 从 `false->true` 精确对齐 CommonMark，0/28 仓库文档 / 0/500 Pedantic diff；Extensions 20/20、Edge-cases 81/81 含 3 组 O(n) 压力测试、ReDoS **27/27**、Fuzz 5/5）· `redos-inline-check` **24/24 LINEAR + 12/12 语义 PASS** · `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC / 59 LINEAR）**。
- **用户可感知边缘场景 Round 25 已落地（`244832c`, #79；`880cf4fd` `VERDICT: APPROVE`）**：
  - **修复内容**：对齐 CommonMark 0.31.2 §5.1 / §5.3 **引用块内列表懒延续后的列表合并、续行归属与未引用缩进行护栏**：(1) `src/Tokenizer.ts` 抽取均摊 O(n) 的 `mergeNextList`（`if (!prev.loose)` / `if (!next.loose)` 避免对已松散列表重复 O(n²) 扫描）供 `#appendDedentedLinesToItem` 与 `#appendBlockquoteChunk` 共享；(2) `#appendBlockquoteChunk` 对末尾 stock 列表先调用 `#continueList` 再词法分析剩余引用行并合并同标记兄弟列表，修复 `> - a\nb\n> - c`、`> - a\nb\n>\n> - c`、`> 1. a\nb\n> 2. c`、`> - a\nb\n>   c\n> - d`、`> - a\nb\n>   ===`、`> - a\n>   - b\nc\n>\n>   - d`、`> > - a\nb\n> > - c` 及 GFM 任务项在懒延续后被拆成两个列表或丢失缩进续行的缺陷，并经 `#canContinue(true)` 保持自定义 `tokenizer.list` / `rules.block.list` 回退；(3) `#continueNestedInBlockquote` 向 `#continueList` 传入 `lazyOnly = true`，阻止终端块（代码/围栏/标题/嵌套引用标题/表格/空行）后的未引用缩进行（如 `> - a\n>\n>       code\n  b`、`> - a\n  ===`、fuzz Doc #61/#111）渗入 `<li>`，同时保留开放段落 4+ 空格延续后的懒延续（`> - a\n      b\n> c`、fuzz Doc #228）；(4) `src/rules.ts` 缩短内部 `edit()` 占位符为无冲突单字符键（**232/232 编译后正则字节级 100% 一致，0 diff**），回收约 `-200 B` gz 空间且零 API/类型/运行时开销；同步修复 `test/lab/spec-edge-cases.test.js` 两处既有全局 `Lexer.rules` 单例污染并更新 `test/lab/redos-regression.test.js` 中旧上游非 CommonMark 断言。
  - **三组硬指标（vs `20e15f0` 永久基线 `71,093 B` raw / `21,451 B` gz）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`61,656 B` raw（较 Round 24 再减 `-514 B`，`-9,437 B` / `-13.27%` vs 基线） / `23,556 B` gz（`gz9 23,540 B`，较 Round 24 再减 `-35 B`，低于 `23,596 B` 硬上限 `+40 B` 余量）**；UMD `62,536 B` raw / `23,965 B` gz。
    - **大文档 1 MB（交替对比基线，9/10 胜 + 1 持平，8/8 黄金 SHA-256 PASS）**：`realistic` GFM **`6.31 vs 5.81 MB/s (1.09×)`** / CM **`11.88 vs 9.82 (1.21×)`** · `prose` **`3.49×`/`2.61×`** · `list` **`1.47×`/`1.22×`** · `table` **`1.32×`/`1.28×`** · `inline` **`1.04×`/`0.99×`**。
    - **小文档热态 & 5 进程冷启动（Hash 6/6 PASS，全胜 `markdown-it` 6/6，冷启动快 10%）**：`chat-1kb` `9.56`/`14.59 MB/s`（`1.39×`/`1.30×` vs `markdown-it`，`0.78×`/`0.82×` vs 基线）· `comment-5kb` `9.02`/`12.26 MB/s`（`1.14×`/`1.30×` vs `markdown-it`，`0.78×`/`0.86×` vs 基线）· `readme-20kb` **`10.78`/`12.52 MB/s`（`1.22×`/`1.62×` vs 基线，`1.66×`/`1.01×` vs `markdown-it`）** · 5 进程冷启动 1 KB **`44.87 vs 49.88 ms (0.90×)`**（Import `20.49 vs 23.36 ms`，显著快于 `commonmark.js` `57.39 ms` 与 `markdown-it` `74.91 ms`）。
  - **全门禁**：`build`（`esbuild`+`types`+`man`）PASS · `lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · Specs **2107/2107**（含新增 `blockquote_list_lazy_merge` `renderExact: true`）· Unit **275/276**（0 fail）· Lab **137/137**（Oracle 6/6 仅同步验证通过的 fuzz 桶、0/28 仓库文档 diff、10 条变化 CM fuzz 文档 6 条 `false->true` / 1 条 `true->true` / 3 条严格改善且 0 回归；Extensions 20/20、Edge-cases 79/79 含 2,000 项松散合并线性验证、ReDoS **27/27**、Fuzz 5/5）· `redos-inline-check` EXIT 0（ALL LINEAR）· `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC / 57 LINEAR）**。
- **用户可感知边缘场景 Round 24 已落地（`5ff4a0f`, #77；`880cf4fd` `VERDICT: APPROVE`）**：
  - **修复内容**：修复三处高频 GFM 行内边缘缺陷：(1) `src/rules.ts` 将 `other.startATag` / `other.endATag` 升级为 `/^<a(\s|>)/i` 与 `/^<\/a(\s|>)/i`（对齐 `startPreScriptTag`/`endPreScriptTag`，`recheck --safe` 均为 `safe`），阻止裸 `<a>`、多行 `<a\nhref="/x">`、制表 `<a\thref="/x">` 内生成非法嵌套 `<a>`，并让带空格/制表的 `</a >`/`</a\t>` 正常恢复后续自动链接且不误伤 `<abbr>`/`</abbr>`；(2) `src/Lexer.ts` 在 `inlineQueue` 逐块循环前同步重置 `st.inLink = st.inRawBlock = false`，防止未闭合行内 `<a>` 跨块永久失效后文所有 GFM 自动链接；(3) `src/Tokenizer.ts` 抽取 `isPunct(c, ri)` 共享给 `emStrong` 与 `del`，修复未配对 `*`/`_` 后紧接标点的删除线（`*~~(foo)~~`、`_~~(foo)~~`、`a*~~"old"~~`、`*~(foo)~`）失效问题；配合 `rtrim`/`_bareHrefParens`/`code`/`emStrong` 等价精简使包体再降 `-2 B` gz。
  - **三组硬指标（vs `20e15f0` 永久基线 `71,093 B` raw / `21,451 B` gz；16/16 热态全胜）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`62,170 B` raw（较 Round 23 再减 `-27 B`，`-8,923 B` / `-12.55%` vs 基线） / `23,591 B` gz（`gz9 23,576 B`，较 Round 23 再减 `-2 B`，低于 `23,596 B` 硬上限 `+5 B` 余量）**；UMD `63,050 B` raw / `23,997 B` gz。
    - **大文档 1 MB（交替对比基线，10/10 全胜，8/8 黄金 SHA-256 PASS）**：`realistic` GFM **`8.59 vs 6.39 MB/s (1.34×)`** / CM **`12.02 vs 10.33 (1.16×)`** · `prose` **`3.53×`/`2.67×`** · `list` **`1.21×`/`1.44×`** · `table` **`1.40×`/`1.17×`** · `inline` **`1.26×`/`1.03×`**。
    - **小文档热态 & 5 进程冷启动（6/6 热态全胜，Hash 全 PASS）**：`chat-1kb` **`21.45 vs 10.53 MB/s (2.04×)`** / **`30.27 vs 14.63 (2.07×)`** · `comment-5kb` **`2.40×`/`2.11×`** · `readme-20kb` **`2.08×`/`1.52×`** · 5 进程冷启动 1 KB **`29.79 vs 26.23 ms (1.14×)`**（Import `13.80 ms`，显著快于 `commonmark.js` `39.86 ms` 与 `markdown-it` `63.12 ms`）。
  - **全门禁**：`recheck --safe` 2/2 safe + `vuln.js` `0 ms` · `lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · Specs **2105/2105**（含新增 `gfm_atag_and_del_punct` `renderExact: true`）· Unit **275/276**（0 fail）· Lab **135/135**（Oracle 6/6 仅同步 6 个 GFM/Breaks fuzz 桶 7 条验证 `<del>` 文档 `+48 B`、0/28 仓库文档 / 0/500 CM / 0/500 Pedantic diff、Extensions 20/20、Edge-cases 77/77、ReDoS **27/27**、Fuzz 5/5）· `redos-inline-check` **24/24 LINEAR + 12/12 语义 PASS** · `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC / 59 LINEAR）**。
- **用户可感知边缘场景 Round 23 已落地（`f1fa7a0`, #75；`880cf4fd` `VERDICT: APPROVE`）**：
  - **修复内容**：对齐 CommonMark 0.31.2 §2.1 / §5.2 **列表空白行判定与末尾修剪仅限 ASCII 空白**（彻底修复中文全角空格 `- 你好　` / `- 　`、复制粘贴 NBSP `- foo\u00a0` / `- \u00a0`、缩进代码 `-     code\u00a0` / `-     \u00a0`、嵌套/松散/有序/任务/引用延续列表中因 JS `.trim()`/`.trimEnd()` 截短 `list.raw` 而在 `<ul>`/`<ol>` 外注入幽灵 `<p>　</p>`/`<pre>` 块的 DOM 破坏缺陷）。仅改 `src/helpers.ts`（`rtrim(str, c = ' \t\n')` 默认 ASCII 空白）与 `src/Tokenizer.ts`（`isBlankLine` 统一替换 8 处列表 `.trim()` 空白检查、`rtrim(...)` 替换 5 处列表 `.trimEnd()`、精简 `#continueBlockquote` 6 类叶子终止判断并保留 `def`/扩展行为、`Tokenizer.del` 改用 `ri.punctuation.test`），同时将列表围栏 `\t` 保留原型补丁（约 `+351 B` gz，需先做 gzip 压舱再合）归档至 `scratch/round23-list-tabs.patch`。
  - **三组硬指标（vs `20e15f0` 永久基线 `71,093 B` raw / `21,451 B` gz；17/17 基准全胜）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`62,197 B` raw（较 Round 22 再减 `-143 B`，`-8,896 B` / `-12.51%` vs 基线） / `23,593 B` gz（`gz9 23,579 B`，较 Round 22 再减 `-2 B`，低于 `23,596 B` 硬上限 `+3 B` 余量）**；UMD `63,077 B` raw / `24,005 B` gz。
    - **大文档 1 MB（交替对比基线，10/10 全胜，8/8 黄金 SHA-256 PASS）**：`realistic` GFM **`9.16 vs 7.82 MB/s (1.17×)`** / CM **`11.14 vs 9.31 (1.20×)`** · `prose` **`3.83×`/`2.74×`** · `list` **`1.47×`/`1.33×`** · `table` **`1.33×`/`1.28×`** · `inline` **`1.13×`/`1.05×`**。
    - **小文档热态 & 5 进程冷启动（7/7 全胜，Hash 全 PASS）**：`chat-1kb` **`12.13 vs 9.85 MB/s (1.23×)`** / **`17.89 vs 14.53 (1.23×)`** · `comment-5kb` **`1.40×`/`1.62×`** · `readme-20kb` **`1.15×`/`1.36×`** · 5 进程冷启动 1 KB **`38.95 vs 39.98 ms (0.97×)`**（Import `17.24 vs 19.26 ms`，显著快于 `commonmark.js` `51.85 ms` 与 `markdown-it` `85.62 ms`）。
  - **全门禁**：`lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · Specs **2103/2103**（含新增 `list_unicode_whitespace` `renderExact: true`）· Unit **275/276**（0 fail）· Lab **133/133**（Oracle 6/6 且 **0/2,028 diff** 零 hash 变更、Extensions 20/20、Edge-cases 75/75、ReDoS **27/27**、Fuzz 5/5）· `redos-inline-check` **24/24 LINEAR + 12/12 语义 PASS** · `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC / 60 LINEAR）**。
- **用户可感知边缘场景 Round 22 已落地（`0e8b50d`, #73；`880cf4fd` `VERDICT: APPROVE`）**：
  - **修复内容**：对齐 CommonMark 0.31.2 §6.1 / §6.3 **链接 / 图片 / 引用链接标签内代码片段与未配对反引号优先级**（修复 `[foo \` bar](/u)`、``[``a ` ] b``](/u)``、``![``a ` ] b``](/img)``、``[r]: /u\n\n[x ``a ` ] b`` y][r]``、``[foo ``bar `](/u) baz`` ``、``*a [b ` c*](/u) d*`` 等高频缺陷，并统一 `pedantic` 模式下 `link`/`reflink`/`blockSkip`/`reflinkSearch` 的代码片段遮罩）。在 `src/helpers.ts` `scanLinkSpans` 中使用 `'b'` 遮罩闭合代码片段内的 `[\[\]`]`（与 mode-1 HTML `'a'` 区分防 `maskRefs` 误跳），并通过懒编译 sticky `linkTailRe` 跳过已完成链接目标/标题 `(...)`（防止 `[a](/u "`") [b](/v "`")` 跨链接反引号误配对，严格 O(n)）；在 `src/rules.ts` 移除 `_inlineLabel`/`_boundedInlineLabel`/`blockSkip` 冗余反引号分支并使用命名捕获 `(?<p>...)`；同步合入 `1e84e384` 蓝图多项 API-safe Tier-1 安全减负（`hasSetext` 内联、`blockquote()` 并入 `#continueBlockquote(..., outer)` 保持 O(n) ConsString 防护、精简 `execMaskedLink`/`#mkSpan`/`hasLooseSpace`/`attribute` 正则、缩短 5 个分支内部 `Lexer.state` 字段）。
  - **三组硬指标（vs `20e15f0` 永久基线 `71,093 B` raw / `21,451 B` gz）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`62,340 B` raw（较 `6c791c1` 再减 `-16 B`，`-8,753 B` / `-12.31%` vs 基线） / `23,595 B` gz（`gz9 23,579 B`，`+10.00%`，守住 `<= 23,596 B` 硬上限）**；UMD `63,220 B` raw / `24,009 B` gz。
    - **大文档 1 MB（交替对比基线，8/8 黄金 SHA-256 PASS）**：`realistic` GFM **`7.47 vs 5.45 MB/s (1.37×)`** / CM **`12.66 vs 10.41 (1.22×)`** · `prose` **`3.48×`/`2.46×`** · `list` **`1.40×`/`1.42×`** · `table` **`1.40×`/`1.07×`** · `inline` **`1.20×`/`0.93×`**。
    - **小文档热态 & 5 进程冷启动（Hash 全 PASS）**：`chat-1kb` **`12.68 vs 7.84 MB/s (1.62×)`** / **`17.51 vs 12.37 (1.42×)`** · `comment-5kb` **`1.16×`/`1.30×`** · `readme-20kb` **`1.02×`/`0.96×`** · 5 进程冷启动 1 KB **`42.68 vs 35.98 ms (1.19×)`**（仍快于 `commonmark.js` `60.94 ms` 与 `markdown-it` `79.19 ms`）。
  - **全门禁**：`recheck --safe`（9 条改动正则）+ `vuln.js` `0 ms` · `lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · Specs **2101/2101**（含新增 28 组 `link_codespan_precedence`）· Unit **275/276**（0 fail）· Lab **131/131**（Oracle 6/6 且 0/28 仓库文档 diff、Extensions 20/20、Edge-cases 73/73、ReDoS **27/27**、Fuzz 5/5）· `redos-inline-check` ALL LINEAR · `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC）**。
- **质量回溯严审 #2 最终闭环已落地（`6c791c1`, #71；`3efd4cc2` `VERDICT: APPROVE`）**：
  - **收口 2 项跟进回归（仅改 `src/Lexer.ts` 与 `test/lab/spec-edge-cases.test.js`）**：将 `linkInText` 的 `blockSkip` 扫描统一并入重载 `#maskBlocks(src, findLink?: boolean)`，修复 `pedantic` 模式下 `blockSkip` 的 `/<(?! )/` 未跳过 HTML 标签/注释/自动链接的问题（10k->20k 重复未闭合 `<a ` 全线性）；在 `blockTokens` 引入 `push(tok)` 同步 `ext.block` 的 `lastEndsNl`；配合等价微精简使原始体积再减 `-60 B`。
  - **三组硬指标（vs `20e15f0` 永久基线 `71,093 B` raw / `21,451 B` gz）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`62,356 B` raw（`-8,737 B` / `-12.29%` vs 基线） / `23,591 B` gz（`gz9 23,566 B`，`+9.98%`，低于 `23,596 B` 硬上限 `5 B`）**；UMD `63,236 B` raw / `23,979 B` gz。
    - **大文档 1 MB（交替对比基线，10/10 全胜；8/8 黄金 SHA-256 PASS）**：`realistic` GFM **`10.76 vs 7.35 MB/s (1.46×)`** / CM **`14.34 vs 10.12 (1.42×)`** · `prose` **`3.76×`/`3.33×`** · `list` **`1.40×`/`1.23×`** · `table` **`1.20×`/`1.36×`** · `inline` **`1.20×`/`1.02×`**。
    - **小文档热态 & 5 进程冷启动（Hash 全 PASS）**：`chat-1kb` `0.87×`/`1.02×`（p95 `92.7 vs 131.1 µs`）· `comment-5kb` **`1.11×`/`1.86×`** · `readme-20kb` **`1.05×`/`1.66×`** · 5 进程冷启动 1 KB **`41.44 vs 61.66 ms (0.67×)`**（Import `19.21 vs 30.63 ms`）。
  - **全门禁**：`lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · Specs **2099/2099** · Unit PASS · Lab **129/129**（Oracle 6/6、Extensions 20/20、Edge-cases 71/71、ReDoS 27/27、Fuzz 5/5）· `redos-inline-check` ALL LINEAR · `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC / 59 LINEAR）**。
- **用户可感知边缘场景 Round 21 已落地（`2e3caa7`, #69；`880cf4fd` `VERDICT: APPROVE`）**：
  - **修复内容**：对齐 CommonMark 0.31.2 §4.3 / §5.1 **引用块懒延续后接带 `>` 前缀的 Setext 标题下划线**（`> foo\nbar\n> ===`、`> foo\nbar\n> ---`、`> **foo\nbar**\n> ===`、`> > foo\nbar\n> > ===` 等）。在 `src/Lexer.ts` `blockTokens` 中仅于非 `pedantic` 且 `lastParagraphClipped`、stock `lheading` 与前一个被截断 `paragraph` 配对 `inlineQueue` 时原地合并为 `heading`（并在 `ext.block` 推入 token 后重置 `lastParagraphClipped = false`）；同时精简 `isHrLine`、`#continueNestedInBlockquote` 自定义回退行计数（修复 `list.raw` 尾随空白截断导致的内容重复）、`trimTrailingBlankLines` 与 `getBuiltInEmStrongRegs`。
  - **三组硬指标（vs `20e15f0` 永久基线 `71,093 B` raw / `21,451 B` gz）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`62,416 B` raw（`-8,677 B` / `-12.21%` vs 基线） / `23,590 B` gz（`gz9 23,570 B`，`+9.97%`，低于 `23,596 B` 硬上限 `6 B`）**；UMD `63,296 B` raw / `23,990 B` gz。
    - **大文档 1 MB（交替对比基线，10/10 全胜；8/8 黄金 SHA-256 PASS）**：`realistic` GFM **`9.96 vs 6.35 MB/s (1.57×)`** / CM **`16.22 vs 11.82 MB/s (1.37×)`** · `prose` **`133.26 vs 34.02 (3.92×)`** / **`170.73 vs 59.60 (2.86×)`** · `list` **`1.50×`/`1.45×`** · `table` **`1.29×`/`1.37×`** · `inline` **`1.16×`/`1.04×`**。
    - **小文档热态 & 5 进程冷启动（7/7 全胜，Hash 全 PASS）**：`chat-1kb` **`14.61 vs 9.71 MB/s (1.50×)`** / **`18.09 vs 13.17 (1.37×)`** · `comment-5kb` **`12.96 vs 7.69 (1.69×)`** / **`17.54 vs 10.11 (1.74×)`** · `readme-20kb` **`10.93 vs 9.50 (1.15×)`** / **`14.90 vs 9.94 (1.50×)`** · 5 进程冷启动 1 KB **`34.77 vs 41.87 ms (0.83×)`**（Import `14.69 vs 20.11 ms`，快于 `commonmark.js` `62.53 ms` 与 `markdown-it` `74.70 ms`）。
  - **全门禁**：`lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · Specs **2099/2099** · Unit PASS · Lab **129/129**（Oracle 6/6 仅同步非 pedantic 3 条验证 fuzz 文档 #73/#103/#303 & 0/28 仓库文档 diff、Extensions 20/20、Edge-cases 71/71、ReDoS 27/27、Fuzz 5/5）· `redos-inline-check` ALL LINEAR · `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC / 60 LINEAR）**。
- **质量回溯严审 #2 核心修复已落地（`2eacc44`, #67；11 文件全套测试通过）**：
  - **修复问题（6 项 `3efd4cc2` 确认缺陷闭环）**：
    1. **F1 (`CRITICAL`, O(n²) ConsString 压平)**：`src/Tokenizer.ts` `list()` 用 `singleLine` 替代逐行 `!itemContents.includes('\n')`；`src/Lexer.ts` `blockTokens()` 用 `lastEndsNl` + 局部 `append()` 替代对累计 `ConsString` 调用 `lastToken.raw.endsWith('\n')`（32k 紧密列表 `5,736.8 ms -> 18.22 ms`，`bq-lazy-chunks` / `tight-list-codespan` 全线性）。
    2. **F2 (`CRITICAL`, 共享 `tokenizer`/`renderer` 重入破坏)**：`src/helpers.ts` 新增 `withSaved` 并在 `Lexer.lex/lexInline`、`Parser.parse/parseInline` 的 `try/finally` 中保存并恢复绑定（stock 调用零分配）。
    3. **F3 (`HIGH`, `<![cdata[` 大小写回归)**：`src/rules.ts` 用 `ci()` 展开 ASCII 标签并移除 `html`/`htmlBeginRegex`/`applyBlockInterrupts`/`blockquote`/`pedanticParagraph`/`getLhSep`/`lhLead` 的全局 `'i'`，严格保持 Type 5 `<![CDATA[` 大写并支持 Type 1 跨标签闭合。
    4. **F4 (`HIGH`, `#maskBlocks` 漏屏蔽含 `<` 的内联 HTML)**：`src/rules.ts` `blockSkip` `html` 简化为 `/<(?! )/`（`recheck --safe` 为 `safe`，50k `'<a'` 线性）。
    5. **F5 (`MEDIUM`, `lheadingGfm` 裸 `|` 误打断)**：`src/rules.ts` 移除 `lheadingCore` 首行 `|table` 并在 `lheadingGfm` 复用要求含 `-` 的 `_tableAlign`。
    6. **F6a (`LOW`, 大写 Type 1 `html.pre`)**：`src/Tokenizer.ts` 改为 `/^(?:pre|script|style)$/i.test(cap[1] || '')`；可选 F6b 暂缓以保留 gzip 余量，并配合安全压缩（`Map` 缓存、平铺 stride-4 `DelimIndex`、`BQ_STRIP_Y`、`isHrLine` 复用 `rtrim`、合并 Type 6–7 尾部）。
  - **三组硬指标（vs `20e15f0` 永久基线）**：
    - **打包体积 (`lib/marked.esm.js`)**：**`62,388 B` raw（较 Round 20 再降 `-83 B`，`-8,705 B` / `-12.24%` vs 基线） / `23,576 B` gz（`gz9 23,554 B`，`+9.91%`，低于 `23,596 B` 硬上限 `20 B`）**；UMD `63,268 B` raw / `23,972 B` gz。
    - **大文档 1 MB（交替对比基线，8/8 黄金 SHA-256 PASS）**：`realistic` GFM **`1.13×`** / CM **`1.45×`** · `prose` GFM **`2.93×`** / CM **`2.32×`** · `list` **`1.30×`/`1.36×`** · `table` **`1.33×`/`1.45×`** · `inline` **`1.10×`/`1.27×`**。
    - **小文档热态 & 5 进程冷启动**：`chat-1kb` **`0.95×`/`1.35×`** · `comment-5kb` **`1.40×`/`1.45×`** · `readme-20kb` **`1.05×`/`1.22×`** · 5 进程冷启动 1 KB **`42.17 vs 59.89 ms` (`0.70×`，提速 30%，Import `18.47 vs 30.00 ms`)**。
  - **全门禁 & 复审状态**：`recheck --safe` 8/8 safe · `lint` 0 · `types`+`attw` PASS · `umd`/`cjs` PASS · Specs **2097/2097** · Unit PASS · Lab **127/127**（Oracle 6/6、Extensions 20/20、Edge-cases 69/69、ReDoS 27/27、Fuzz 5/5）· `redos-inline-check` ALL LINEAR · `redos-scan` **62/62（0 SEVERE / 0 QUADRATIC）**。只读审计 `3efd4cc2` 验证全部 6 项原缺陷通过，同时检出 2 项极小后续回归（`src/Lexer.ts:495-502` `pedantic` `linkInText` 与 `src/Lexer.ts:331` `ext.block` `lastEndsNl`，共 ~6 行，未在本轮动新代码，已完整写入 `MEMORY.md` P0 清单待下一轮收口拿 `APPROVE`）。
- **用户可感知边缘场景 Round 20 (`3563140`, #65)**：CommonMark 0.31.2 §4.5 反引号代码片段不误触发围栏代码块打断（`880cf4fd` `VERDICT: APPROVE`）。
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
  - **下一轮推进方向（用户已拍板）**：立即推进 Round 29 性能回血 + `T12` 8 个零引用 `src/rules.ts` `other.*` 死键清理（`-86 B` gz），把腾出的 gzip 预算投入 `P1–P6` 热路径提速（小文档、`CM-652`、GFM 行内扫描）；随后择机推进列表内多行 HTML 块与列表 `\t` 保留。
- **Updated**: `2026-11-30 13:48 +08:00` | **Branch**: `ai-lab/marked-perf-security` (HEAD `de2d16e` + docs sync; **0 dirty/untracked files**; 71 local commits awaiting user push)
- **Active Hard Rules (D1–D19 + `SUBAGENT_POLICY.md`)**: 0 runtime deps · 2113/2113 specs · 6/6 oracle · 20/20 `extensions-compat` · **D10/D15** (`lib/marked.esm.js` gzip hard cap **`<= 23,596 B` / `<= +10.0%`** over `21,451 B` baseline) · **D11/D13** (large-doc, small-doc, cold-start + bundle size in every `src/` commit) · **D18 + `SUBAGENT_POLICY.md`** (15-min quiet heartbeat `task-8740`, long-lived read-only Auditors `880cf4fd` & `3efd4cc2`, explicit `VERDICT: APPROVE` before commit).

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
