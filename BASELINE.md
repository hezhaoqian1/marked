# Marked Performance & Security Lab — Baseline

- **Repository**: `https://github.com/markedjs/marked`
- **Base Commit**: `393e1dc` (`fix: strip indentation from tilde fence contents (#4281)`, Marked `v18.3.0`)
- **Working Branch**: `ai-lab/marked-perf-security`
- **Runtime**: Windows, Node.js `v24.19.0`, npm `11.17.0`
- **Runtime Dependencies**: `0` (zero external runtime dependencies — strictly preserved)
- **Captured At**: `2026-11-27 12:30 +08:00`

---

## 1. Native Verification Suite (`npm.cmd test` — Exit Code 0)

| Check | Result | Details |
| :--- | :--- | :--- |
| `build:esbuild` + `build:types` + `build:man` + `build:docs` | PASS | ESM + UMD + `lib/marked.d.ts` + man + docs built cleanly |
| `test:specs` | **2053 / 2053 PASS** (0 fail, 0 skip) | Duration: `9494.7 ms` |
| `test:unit` | **275 / 276 PASS** (0 fail, 1 win32 symlink skip) | Duration: `5067.8 ms` (`test/unit/bin.test.js:160` native `win32` skip) |
| `test:umd` | PASS | Exit 0 |
| `test:cjs` | PASS | Exit 0 |
| `test:types` (`tsc` + `attw`) | PASS | Strict TS + package export types verified |
| `test:lint` (`eslint`) | PASS | 0 errors, 0 warnings |

### Official Spec Compliance Snapshot

- **CommonMark 0.31**: **649 / 652 (99.54%)**
  - 24 / 26 sections at 100%; `Entity and numeric character references` 15/17 (88%), `Links` 89/90 (99%).
- **GFM 0.29**: **668 / 676 (98.82%)**
  - `[extension] Tables`: 8/8 (100%), `[extension] Task list items`: 2/2 (100%), `[extension] Strikethrough`: 3/3 (100%), `[extension] Autolinks`: 14/14 (100%), `[extension] Disallowed Raw HTML`: 0/1 (intentional no-sanitization-in-core policy).

---

## 2. Native Benchmark (`node test/bench.js`, 652 CommonMark Specs × 1000 Runs)

| Parser | Elapsed (ms) | CommonMark Pass Rate | Relative vs `commonmark` |
| :--- | ---: | ---: | ---: |
| `marked` (baseline v18.3.0) | **6758 ms** | 99.54% | **+62% slower** |
| `commonmark` (0.31.2) | 4173 ms | 100.00% | baseline |
| `markdown-it` (15.0.3) | 9360 ms | 88.96% | +124% slower |

---

## 3. Static ReDoS Baseline (`node test/recheck.ts`)

Static analysis flags the following rules as **vulnerable** or **timeout (unverified/complex)**:
- **Confirmed Vulnerable**:
  - `inline.gfm._backpedal` / `inline.breaks._backpedal`: `'(' + '('.repeat(54773)`
  - `inline.{normal,gfm,breaks,pedantic}.reflinkSearch`: `'[' + '\t][\t'.repeat(29) + '\x00'` and `'[' + '\x00\\['.repeat(31623)`
  - `inline.pedantic.anyPunctuationOutsideCode`: `` '`\x00' + '!\\'.repeat(30) + '!`' ``
  - `inline.pedantic.emStrongRDelimAst`: `'*' + '*\t'.repeat(29) + '*' + '*\t'.repeat(29) + '\t\x00'`
  - `block.pedantic.paragraph`: `'\r' + '\nC'.repeat(38730) + '\r'`
- **Recheck Timeouts (Complex Backtracking Candidates)**:
  - `inline.gfm.url`, `inline.gfm.text`, `inline.gfm.tag` / `inline.breaks.tag` / `inline.pedantic.tag`, `inline.pedantic.blockSkip`, `inline.gfm.delRDelim` / `inline.breaks.delRDelim`
  - `block.normal.html` / `block.gfm.html` / `block.pedantic.html`, `block.normal.blockquote`, `block.normal.fences`, `block.normal.paragraph` / `block.gfm.paragraph`, `block.gfm.table`

---

## 4. Lab ReDoS Empirical Scaling & 1–10 MB Throughput Baseline

### 4.1 Empirical ReDoS Complexity Scan (`benchmarks/lab/redos-scan.js`, 58 Vectors, 150ms Cutoff)

- **Baseline Summary (pre-PR #1)**: **20 SEVERE/TIMEOUT**, **9 QUADRATIC/SUPERLINEAR**, **2 BORDERLINE/WATCH**, **27 LINEAR**.
- *(Note: After PR #1 `backpedalUrl` rebuild, 3 P0-3 vectors moved from SEVERE/QUADRATIC -> LINEAR, leaving 17 SEVERE/TIMEOUT + 9 QUADRATIC + 2 BORDERLINE + 30 LINEAR.)*

| ID | Category | Scaling Sizes | `t(s0)` | `t(s1)` | `t(s2)` | Ratio `t2/t1` | Exp `p` | Baseline Status |
| :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| `p0-1-bq-staircase-exp` | blockquote | `8 / 12 / 16` | 1.59 ms | 23.24 ms | 278.90 ms | 12.00x | **8.64** | **SEVERE/EXP** |
| `p0-1-bq-alternating-lazy` | blockquote | `500 / 1000 / 2000` | 2.75 ms | 3.28 ms | 11.82 ms | 3.60x | **1.85** | **QUADRATIC** |
| `p0-2-list-deep-lazy-cubic` | list | `80 / 160 / 320` | 3.10 ms | 16.87 ms | 160.46 ms | 9.51x | **3.25** | **SEVERE/CUBIC** |
| `list-multiline-item` | list | `1000 / 2000 / 4000` | 20.64 ms | 59.00 ms | 237.27 ms | 4.02x | **2.01** | **SEVERE/QUAD** |
| `list-lazy-continuation` | list | `1000 / 2000 / 4000` | 18.18 ms | 51.16 ms | 254.06 ms | 4.97x | **2.31** | **SEVERE/QUAD** |
| `p0-3-url-backpedal-entities` *(pre-PR#1)* | gfm-url | `1000 / 2000 / 4000` | — | — | 175.98 ms | — | **2.11** | **SEVERE/QUAD** |
| `p0-3-url-backpedal-qmarks` *(pre-PR#1)* | gfm-url | `2000 / 4000 / 8000` | — | — | 38.13 ms | — | **1.93** | **QUADRATIC** |
| `p0-3-url-backpedal-close-parens` *(pre-PR#1)* | gfm-url | `2000 / 4000 / 8000` | — | — | 32.96 ms | — | **1.64** | **QUADRATIC** |
| `p0-4-gfm-text-underscore` | gfm-url | `2000 / 4000 / 8000` | 24.98 ms | 83.93 ms | 343.49 ms | 4.09x | **2.03** | **SEVERE/QUAD** |
| `p0-4-gfm-text-bang-at` | gfm-url | `2000 / 4000 / 8000` | 3.81 ms | 12.43 ms | 42.66 ms | 3.43x | **1.78** | **QUADRATIC** |
| `p0-4-gfm-text-underscore-at` | gfm-url | `2000 / 4000 / 8000` | 34.22 ms | 138.03 ms | 435.98 ms | 3.16x | **1.66** | **SEVERE/QUAD** |
| `p0-5-em-star-run-closer` | emphasis | `1000 / 2000 / 4000` | 9.83 ms | 36.05 ms | 150.40 ms | 4.17x | **2.06** | **SEVERE/QUAD** |
| `p0-5-em-under-run-closer` | emphasis | `1000 / 2000 / 4000` | 14.04 ms | 36.33 ms | 158.52 ms | 4.36x | **2.13** | **SEVERE/QUAD** |
| `p0-5-em-star-with-closer` | emphasis | `500 / 1000 / 2000` | 30.65 ms | 120.06 ms | 465.66 ms | 3.88x | **1.96** | **SEVERE/QUAD** |
| `p0-5-strong-star-with-closer` | emphasis | `500 / 1000 / 2000` | 55.85 ms | 220.56 ms | SKIP | 3.95x | **1.98** | **SEVERE/TIMEOUT** |
| `p0-5-em-under-with-closer` | emphasis | `500 / 1000 / 2000` | 27.89 ms | 107.93 ms | 478.47 ms | 4.43x | **2.15** | **SEVERE/QUAD** |
| `p0-5-del-tilde-with-closer` | emphasis | `500 / 1000 / 2000` | 16.81 ms | 71.85 ms | 279.92 ms | 3.90x | **1.96** | **SEVERE/QUAD** |
| `p0-5-del-dbl-tilde-sgl-closer` | emphasis | `500 / 1000 / 2000` | 18.71 ms | 64.93 ms | 336.59 ms | 5.18x | **2.37** | **SEVERE/QUAD** |
| `em-rule9-10-intraword` | emphasis | `1000 / 2000 / 4000` | 3.13 ms | 6.70 ms | 21.10 ms | 3.15x | **1.65** | **QUADRATIC** |
| `p0-6-link-paren-title` | links | `1000 / 2000 / 4000` | 19.41 ms | 67.61 ms | 279.91 ms | 4.14x | **2.05** | **SEVERE/QUAD** |
| `p0-6-link-pedantic-paren` | links | `1000 / 2000 / 4000` | 23.57 ms | 82.30 ms | 320.33 ms | 3.89x | **1.96** | **SEVERE/QUAD** |
| `p1-1-html-unclosed-comment` | html-mask | `1000 / 2000 / 4000` | 4.68 ms | 16.12 ms | 62.58 ms | 3.88x | **1.96** | **QUADRATIC** |
| `p1-1-html-unclosed-decl` | html-mask | `1000 / 2000 / 4000` | 2.45 ms | 7.86 ms | 24.46 ms | 3.11x | **1.64** | **QUADRATIC** |
| `p1-1-html-unclosed-cdata` | html-mask | `1000 / 2000 / 4000` | 3.35 ms | 8.76 ms | 25.77 ms | 2.94x | **1.56** | **QUADRATIC** |
| `p1-1-label-unclosed-comment` | html-mask | `1000 / 2000 / 4000` | 6.97 ms | 21.25 ms | 80.12 ms | 3.77x | **1.91** | **QUADRATIC** |
| `p1-1-mask-unclosed-comment-gt` | html-mask | `1000 / 2000 / 4000` | 9.31 ms | 33.55 ms | 121.13 ms | 3.61x | **1.85** | **QUADRATIC** |
| `p1-2-br-trailing-spaces` | whitespace | `5000 / 10000 / 20000` | 32.52 ms | 135.80 ms | 475.30 ms | 3.50x | **1.81** | **SEVERE/QUAD** |
| `p1-3-table-rejected-lheading` | table | `500 / 1000 / 2000` | 11.64 ms | 39.46 ms | 155.15 ms | 3.93x | **1.98** | **SEVERE/QUAD** |
| `p1-4-pedantic-para-lheading` | lheading | `500 / 1000 / 2000` | 1.30 ms | 3.95 ms | 15.24 ms | 3.86x | **1.95** | **QUADRATIC** |
| `p1-5-codespan-distinct-k` | codespan | `60 / 120 / 240` | 0.31 ms | 2.05 ms | 15.65 ms | 7.63x | **1.48** | **WATCH ($O(B^{1.5})$)** |

### 4.2 Large-Document Throughput, Heap & Golden HTML SHA-256 Baseline (`benchmarks/lab/throughput-bench.js`, `--expose-gc`)

Golden hashes locked in `benchmarks/lab/golden-hashes.json` against pristine `393e1dc` output (verified 8/8 identical):

| Corpus | Input Size | Baseline Parse (med / MB/s) | Baseline Lex (med / MB/s) | Heap Δ (MiB) | Output Bytes | Golden SHA-256 (prefix) |
| :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| `realistic-1mb` | 1.00 MB | 165.7 ms / **6.04 MB/s** (warm: 10.03) | 139.8 ms / 7.16 MB/s (11.24) | +47.6 | 1,507,277 | `ba8d554d6b937ff2...` |
| `realistic-5mb` | 5.00 MB | 733.7 ms / **6.82 MB/s** (warm: 10.32) | 734.4 ms / 6.81 MB/s (9.97) | +106.2 | 7,527,532 | `94142205245d173c...` |
| `realistic-10mb` | 10.00 MB | 1562.6 ms / **6.40 MB/s** (warm: 8.88) | 1377.5 ms / 7.26 MB/s (9.41) | +174.2 | 15,060,977 | `e5f151e453c2bfbf...` |
| `stress-prose-1mb` | 1.00 MB | 59.2 ms / **16.90 MB/s** (warm: 30.63) | 47.1 ms / 21.22 MB/s (32.23) | +7.4 | 1,082,697 | `3071aa05954a979a...` |
| `stress-list-1mb` | 1.00 MB | 198.2 ms / **5.05 MB/s** (warm: 5.13) | 195.7 ms / 5.11 MB/s (6.75) | +20.0 | 1,448,803 | `9afbbc2d95c7f181...` |
| `stress-table-1mb` | 1.00 MB | 185.6 ms / **5.39 MB/s** (warm: 6.35) | 152.2 ms / 6.58 MB/s (8.00) | +51.5 | 2,272,686 | `151396cb422913ba...` |
| `stress-blockquote-code-1mb` | 1.00 MB | 70.6 ms / **14.17 MB/s** (warm: 14.84) | 59.8 ms / 16.73 MB/s (15.12) | +30.0 | 1,364,183 | `4b627d1a796463c0...` |
| `stress-inline-1mb` | 1.00 MB | 130.9 ms / **7.64 MB/s** (warm: 7.53) | 137.7 ms / 7.26 MB/s (7.00) | +29.6 | 1,711,131 | `05f00e86731d68db...` |

- **Primary Profiling Insight**: Lexer consumes **88–94%** of total parse time; `stress-list-1mb` (5.1 MB/s), `stress-table-1mb` (6.4 MB/s, +51.5 MiB heap), and `stress-inline-1mb` (7.5 MB/s) are the top throughput bottlenecks.
- **Seeded Fuzzer (`test/lab/fuzz.test.js`)**: 320 generated nested/adversarial docs × 4 option presets = **1,280 parses PASS** (all 11 lab tests pass in 3.16s).

### 4.3 D10 Bundle Size & D11 Small-Document / Cold-Start Baseline (`20e15f0`, `benchmarks/lab/small-doc-bench.js`)

- **D10 Bundle Size Baseline (`20e15f0`)**: `lib/marked.esm.js` = **`71,093 B` raw / `21,451 B` gzip** (`lib/marked.umd.js` = `71,977 B` raw / `21,870 B` gzip).
- **D10 Hard Gzip Ceiling (+10.0%)**: **`<= 23,596 B` gzip** (`<= +2,145 B` net gzip delta).
- **Cold-Start First-Call (5 Fresh Node Processes, Median ms)**:
  - `marked (20e15f0)`: `import = 14.50 ms` | `first 1 KB = 14.70 ms` | **Total Cold 1 KB = `29.21 ms`** (`first 5 KB / 20 KB = 2.86 / 5.67 ms`) — **1.18× faster than `commonmark.js` (`34.35 ms`)**, **1.84× faster than `markdown-it` (`53.63 ms`)**.
- **Warm Small-Document Single-Parse Latency (`rounds=3, scale=1`, Median µs/parse & MB/s)**:
  - `chat-1kb` (`1,008 B`, 2,000 iters): **GFM `64.7 µs` (`14.86 MB/s`)** | **CM `48.4 µs` (`19.84 MB/s`)** *(vs `commonmark.js`: `29.2 µs / 32.87 MB/s`; `markdown-it`: `92.7 / 55.4 µs`)*
  - `comment-5kb` (`5,031 B`, 600 iters): **GFM `326.0 µs` (`14.72 MB/s`)** | **CM `341.3 µs` (`14.06 MB/s`)** *(vs `commonmark.js`: `135.0 µs / 35.53 MB/s`; `markdown-it`: `417.8 / 304.5 µs`)*
  - `readme-20kb` (`20,516 B`, 200 iters): **GFM `1634.2 µs` (`11.97 MB/s`)** | **CM `1205.8 µs` (`16.23 MB/s`)** *(vs `commonmark.js`: `519.9 µs / 37.63 MB/s`; `markdown-it`: `1809.2 / 1228.2 µs`)*
