import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../..');
const REPO_LIB_ESM = resolve(REPO_ROOT, 'lib/marked.esm.js');
const MIB = 1024 * 1024;
const WORKER_PREFIX = 'SMALLDOC_WORKER_JSON:';

const GFM_OPTIONS = { gfm: true, breaks: false, pedantic: false };
const CM_OPTIONS = { gfm: false, breaks: false, pedantic: false };

function isMainEntry() {
  if (!process.argv[1]) {
    return false;
  }
  const selfPath = resolve(__filename);
  const argPath = resolve(process.argv[1]);
  if (process.platform === 'win32') {
    return selfPath.toLowerCase() === argPath.toLowerCase();
  }
  return selfPath === argPath;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = [
  'markdown', 'compiler', 'lexer', 'parser', 'token', 'stream', 'latency',
  'throughput', 'memory', 'buffer', 'syntax', 'paragraph', 'heading',
  'blockquote', 'table', 'emphasis', 'strong', 'codespan', 'autolink',
  'reference', 'runtime', 'pipeline', 'cache', 'index', 'cursor', 'unicode',
  'escape', 'entity', 'delimiter', 'renderer', 'extension', 'hook', 'release',
  'benchmark', 'profile', 'linear', 'security', 'fixture', 'snapshot', 'digest',
];

function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

function makeSentence(rng, count) {
  const parts = [];
  for (let i = 0; i < count; i++) {
    let w = pick(rng, WORDS);
    if (i === 0) {
      w = w[0].toUpperCase() + w.slice(1);
    }
    parts.push(w);
  }
  return parts.join(' ') + '.';
}

function buildChat1kb() {
  return [
    'Hey team, I checked the latest **release notes** and verified `marked.parse()` on our *staging* build.',
    'The [migration guide](https://example.com/docs/migration "v18 Guide") explains the new hooks cleanly,',
    'and you can inspect the diff directly at https://github.com/markedjs/marked/pull/4100.',
    '',
    'Quick checklist before we merge the update tonight:',
    '',
    '- Confirm `gfm: true` preserves *nested* **emphasis** and ~~legacy~~ strike syntax.',
    '- Verify fenced code blocks and [inline links](https://example.com/api) render without regressions.',
    '- Track cold-start latency on short comments (~1 KB) alongside large 10 MB docs.',
    '',
    'One tiny follow-up note: remember to escape `\\*` &amp; `\\_` inside custom templates &#8212; otherwise',
    'inline scanners will treat them as emphasis delimiters. Also check `www.example.com/status` and',
    'reach out to dev@example.com if any edge case shows up in **CI** logs. Once the smoke tests pass,',
    'we will tag the release candidate, update the changelog, and share the final numbers with the team!',
    '',
  ].join('\n');
}

function buildComment5kb() {
  const rng = mulberry32(0x5005);
  const sections = [
    '## Performance Review & Edge-Case Summary',
    '',
    'Thanks for putting this PR together! I ran a quick check on **comment parsing**, *inline emphasis*,',
    'and `Lexer.lex()` allocation counts across realistic [GitHub comments](https://example.com/issues/42).',
    'Full trace logs are uploaded at https://example.com/ci/runs/98765.',
    '',
    '> Note: Remember that lazy blockquote continuations and nested lists must preserve',
    '> exact CommonMark AST tokens (`paragraph`, `list`, `blockquote`) without mutating defaults.',
    '',
    '### Repro & Benchmark Table',
    '',
    '| Case | Input Size | GFM Latency | CommonMark | Status |',
    '| :--- | ---: | ---: | ---: | :---: |',
    '| Short chat | `1 KB` | **42 us** | *38 us* | Pass |',
    '| Issue comment | `5 KB` | **195 us** | *178 us* | Pass |',
    '| Project README | `20 KB` | **810 us** | *740 us* | Pass |',
    '| Nested quote | `2 KB` | **90 us** | *84 us* | Pass |',
    '',
    '```ts',
    'export function parseComment(src: string): string {',
    '  const instance = new Marked({ gfm: true, breaks: false });',
    '  return instance.parse(src);',
    '}',
    '```',
    '',
    '### Action Items',
    '',
    '- [x] Verify `tokens.links` keeps `null` prototype for `[constructor]` &amp; `[toString]`.',
    '  - Checked both shortcut and full reference links.',
    '- [ ] Double-check `marked.use({ tokenizer })` custom overrides.',
    '  - Ensure `return false` falls back cleanly to built-in rules.',
    '- [x] Confirm HTML comments (`<!-- ok -->`) and numeric entities (`&#8212;`) match byte-for-byte.',
    '',
  ];

  let doc = sections.join('\n');
  let idx = 0;
  while (Buffer.byteLength(doc, 'utf8') < 5000) {
    const w1 = pick(rng, WORDS);
    const w2 = pick(rng, WORDS);
    doc += '\n' + makeSentence(rng, 12) + ' Check `' + w1 + '_' + idx + '` and *' + w2 + '* with [ref ' + idx + '](https://example.com/r/' + idx + ').\n';
    if (idx % 3 === 1) {
      doc += '\n- Follow-up **' + w1 + '**: ' + makeSentence(rng, 9) + '\n- Secondary `' + w2 + '`: ' + makeSentence(rng, 8) + '\n';
    }
    idx++;
  }
  return doc;
}

function buildReadme20kb() {
  const rng = mulberry32(0x20480);
  const chunks = [
    '# FastMarkdown Compiler',
    '',
    '[![Build](https://img.example.com/build.svg)](https://example.com/ci) '
      + '[![License](https://img.example.com/license.svg)](https://example.com/license)',
    '',
    'A **zero-dependency**, high-throughput *Markdown* compiler targeting CommonMark &amp; GFM &#8212; built for both',
    'Node.js servers and browsers. Docs live at https://example.com/fastmarkdown and [API Reference][api-ref].',
    '',
    '## Installation & Quick Start',
    '',
    '```bash',
    'npm install fastmarkdown',
    '```',
    '',
    '```js',
    "import { Marked } from 'fastmarkdown';",
    'const marked = new Marked({ gfm: true, breaks: false });',
    "console.log(marked.parse('# Hello **world**'));",
    '```',
    '',
  ];

  let totalBytes = Buffer.byteLength(chunks.join('\n'), 'utf8');
  let sec = 1;
  while (totalBytes < 20100) {
    const w1 = pick(rng, WORDS);
    const w2 = pick(rng, WORDS);
    const w3 = pick(rng, WORDS);
    let block = '';
    const kind = sec % 5;

    if (kind === 1) {
      block = [
        '## ' + sec + '. ' + w1[0].toUpperCase() + w1.slice(1) + ' Pipeline',
        '',
        makeSentence(rng, 14) + ' Use `' + w1 + '()` with *' + w2 + '* and **' + w3 + '** options.',
        'See [section ' + sec + '](https://example.com/docs/' + sec + ' "Doc ' + sec + '") or [API Reference][api-ref].',
        '',
        '> **Tip**: ' + makeSentence(rng, 11),
        '>',
        '> > Nested detail for `' + w2 + '`: ' + makeSentence(rng, 9),
        '',
      ].join('\n');
    } else if (kind === 2) {
      block = [
        '### Options Table (' + sec + ')',
        '',
        '| Option | Type | Default | Description |',
        '| :--- | :---: | :---: | :--- |',
        '| `' + w1 + '` | `boolean` | `true` | Enables **' + w2 + '** handling in GFM mode. |',
        '| `' + w2 + '` | `string` | `""` | Custom prefix for *' + w3 + '* output &amp; links. |',
        '| `' + w3 + '` | `number` | `' + (sec * 10) + '` | Cap for `' + w1 + '` nesting depth. |',
        '',
      ].join('\n');
    } else if (kind === 3) {
      block = [
        '### Usage Checklist (' + sec + ')',
        '',
        '1. Initialize `new Marked({ gfm: true })` once and reuse across requests.',
        '   - Avoid mutating shared `defaults` when running concurrent configurations.',
        '2. Register extensions via `marked.use({ renderer, tokenizer, hooks, walkTokens })`.',
        '   - Return `false` from overrides to fall back cleanly to built-in rules.',
        '3. Sanitize untrusted HTML output with DOMPurify after compilation (see https://example.com/security).',
        '',
      ].join('\n');
    } else if (kind === 4) {
      block = [
        '```ts',
        'export function benchSection_' + sec + '(input: string) {',
        '  const start = performance.now();',
        '  const html = marked.parse(input);',
        '  return { bytes: html.length, elapsedMs: performance.now() - start };',
        '}',
        '```',
        '',
        makeSentence(rng, 13) + ' Escaped chars \\*' + w1 + '\\* and ~~' + w2 + '~~ stay predictable.',
        '',
      ].join('\n');
    } else {
      block = [
        makeSentence(rng, 15) + ' Contact dev' + sec + '@example.com or visit www.example.com/' + w1 + '.',
        '',
        '- [x] Verified `' + w1 + '` on 1 KB, 5 KB, and 20 KB payloads.',
        '- [ ] Profiled **' + w2 + '** and *' + w3 + '* cold-start latency.',
        '',
      ].join('\n');
    }

    chunks.push(block);
    totalBytes += Buffer.byteLength(block, 'utf8') + 1;
    sec++;
  }

  chunks.push('[api-ref]: https://example.com/api "FastMarkdown API Reference"\n');
  return chunks.join('\n');
}

export const SMALL_CORPORA = [
  {
    name: 'chat-1kb',
    baseIters: 2000,
    baseWarmup: 200,
    build: buildChat1kb,
  },
  {
    name: 'comment-5kb',
    baseIters: 600,
    baseWarmup: 60,
    build: buildComment5kb,
  },
  {
    name: 'readme-20kb',
    baseIters: 200,
    baseWarmup: 20,
    build: buildReadme20kb,
  },
];

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function percentileFromSorted(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function sha256Hex(str) {
  return createHash('sha256').update(str, 'utf8').digest('hex');
}

function parseIntArg(flag, raw, min) {
  const val = Number(raw);
  if (!Number.isInteger(val) || val < min) {
    throw new Error('Invalid value for ' + flag + ': "' + raw + '" (expected integer >= ' + min + ')');
  }
  return val;
}

function parsePositiveFloatArg(flag, raw) {
  const val = Number(raw);
  if (!Number.isFinite(val) || val <= 0) {
    throw new Error('Invalid value for ' + flag + ': "' + raw + '" (expected finite number > 0)');
  }
  return val;
}

function resolveCandidateEsm(rawPath) {
  const abs = resolve(rawPath);
  if (abs.endsWith('.js') || abs.endsWith('.mjs')) {
    return abs;
  }
  return resolve(abs, 'lib/marked.esm.js');
}

function parseCandidates(spec) {
  const entries = spec.split(',').map((s) => s.trim()).filter(Boolean);
  const candidates = [];
  for (const entry of entries) {
    const eq = entry.indexOf('=');
    if (eq <= 0 || eq === entry.length - 1) {
      throw new Error('Invalid candidate entry "' + entry + '" (expected label=path)');
    }
    const label = entry.slice(0, eq).trim();
    const rawPath = entry.slice(eq + 1).trim();
    const rootPath = resolve(rawPath);
    const esmPath = resolveCandidateEsm(rawPath);
    candidates.push({ label, rootPath, esmPath });
  }
  return candidates;
}

function printHelp() {
  console.log([
    'Usage: node benchmarks/lab/small-doc-bench.js [options]',
    '',
    'Options:',
    '  --candidates label1=path1,label2=path2,...  Candidate repo/worktree paths (default: current=.)',
    '  --compare-commonmark                        Include commonmark.js reference (default: true)',
    '  --no-compare-commonmark                     Skip commonmark.js reference',
    '  --compare-markdown-it                       Include markdown-it reference (default: true)',
    '  --no-compare-markdown-it                    Skip markdown-it reference',
    '  --cold-runs <N>                             Fresh Node processes per engine for cold-start (default: 5)',
    '  --scale <float>                             Multiplier for warm iteration counts (default: 1)',
    '  --rounds <N>                                Outer measurement rounds per corpus (default: 3)',
    '  --json <outPath>                            Write raw JSON report to file',
    '  --dry-run                                   Validate candidates & print corpus/iteration plan only',
    '  --help, -h                                  Show this help message',
  ].join('\n'));
}

function parseCliArgs(argv) {
  const args = {
    candidates: null,
    compareCommonmark: true,
    compareMarkdownIt: true,
    coldRuns: 5,
    scale: 1,
    rounds: 3,
    jsonOut: null,
    dryRun: false,
    help: false,
    workerWarm: false,
    workerCold: false,
    engine: 'marked',
    candidateEsm: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      args.help = true;
    } else if (a === '--dry-run') {
      args.dryRun = true;
    } else if (a === '--compare-commonmark') {
      args.compareCommonmark = true;
    } else if (a === '--no-compare-commonmark') {
      args.compareCommonmark = false;
    } else if (a === '--compare-markdown-it') {
      args.compareMarkdownIt = true;
    } else if (a === '--no-compare-markdown-it') {
      args.compareMarkdownIt = false;
    } else if (a === '--worker-warm') {
      args.workerWarm = true;
    } else if (a === '--worker-cold') {
      args.workerCold = true;
    } else if (a === '--candidates' && i + 1 < argv.length) {
      args.candidates = parseCandidates(argv[++i]);
    } else if (a === '--cold-runs' && i + 1 < argv.length) {
      args.coldRuns = parseIntArg('--cold-runs', argv[++i], 0);
    } else if (a === '--scale' && i + 1 < argv.length) {
      args.scale = parsePositiveFloatArg('--scale', argv[++i]);
    } else if (a === '--rounds' && i + 1 < argv.length) {
      args.rounds = parseIntArg('--rounds', argv[++i], 1);
    } else if (a === '--json' && i + 1 < argv.length) {
      args.jsonOut = argv[++i];
    } else if (a === '--engine' && i + 1 < argv.length) {
      args.engine = argv[++i];
    } else if (a === '--candidate-esm' && i + 1 < argv.length) {
      args.candidateEsm = resolve(argv[++i]);
    } else {
      throw new Error('Unknown argument: ' + a);
    }
  }

  if (!args.candidates) {
    args.candidates = [{
      label: 'current',
      rootPath: REPO_ROOT,
      esmPath: REPO_LIB_ESM,
    }];
  }

  return args;
}

function scaledCount(base, scale) {
  return Math.max(1, Math.round(base * scale));
}

function measureWarmCorpus(renderFn, md, inputBytes, warmup, iters, rounds) {
  let out = '';
  for (let w = 0; w < warmup; w++) {
    out = renderFn(md);
  }
  const warmupSha256 = out ? sha256Hex(out) : null;
  out = '';

  const roundAvgUs = [];
  let finalSha256 = null;
  let finalOutputBytes = 0;

  for (let r = 0; r < rounds; r++) {
    const tBatch0 = performance.now();
    for (let i = 0; i < iters; i++) {
      out = renderFn(md);
    }
    const batchMs = performance.now() - tBatch0;
    roundAvgUs.push((batchMs * 1000) / iters);
    if (r === rounds - 1) {
      finalOutputBytes = Buffer.byteLength(out, 'utf8');
      finalSha256 = sha256Hex(out);
    }
    out = '';
  }

  // Dedicated post-batch sampling pass strictly for min/p95/max so timed batch rounds stay unbiased
  const sampleCount = Math.min(iters, 200);
  const sampleUs = new Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const t0 = performance.now();
    out = renderFn(md);
    sampleUs[i] = (performance.now() - t0) * 1000;
  }
  out = '';

  const sortedSamples = [...sampleUs].sort((a, b) => a - b);
  const medianUs = median(roundAvgUs);
  const inputMiB = inputBytes / MIB;
  const mibs = inputMiB / (Math.max(medianUs, 0.001) / 1e6);

  return {
    inputBytes,
    outputBytes: finalOutputBytes,
    sha256: finalSha256,
    deterministic: warmupSha256 === null || warmupSha256 === finalSha256,
    iters,
    rounds,
    medianUs,
    p95Us: percentileFromSorted(sortedSamples, 95),
    minUs: sortedSamples[0],
    maxUs: sortedSamples[sortedSamples.length - 1],
    mibs,
  };
}

async function runWarmWorker(cli) {
  const docs = SMALL_CORPORA.map((spec) => {
    const md = spec.build();
    return {
      spec,
      md,
      inputBytes: Buffer.byteLength(md, 'utf8'),
      iters: scaledCount(spec.baseIters, cli.scale),
      warmup: scaledCount(spec.baseWarmup, cli.scale),
    };
  });

  const corpora = {};

  if (cli.engine === 'commonmark') {
    const { Parser, HtmlRenderer } = await import('commonmark');
    const parser = new Parser();
    const writer = new HtmlRenderer();
    const renderCm = (text) => writer.render(parser.parse(text));

    for (const d of docs) {
      corpora[d.spec.name] = {
        inputBytes: d.inputBytes,
        cm: measureWarmCorpus(renderCm, d.md, d.inputBytes, d.warmup, d.iters, cli.rounds),
      };
    }
    console.log(WORKER_PREFIX + JSON.stringify({ engine: 'commonmark', corpora }));
    return;
  }

  if (cli.engine === 'markdown-it') {
    const MarkdownIt = (await import('markdown-it')).default;
    const mdItGfm = new MarkdownIt({ html: true, linkify: true });
    const mdItCm = new MarkdownIt('commonmark');

    for (const d of docs) {
      corpora[d.spec.name] = {
        inputBytes: d.inputBytes,
        gfm: measureWarmCorpus((t) => mdItGfm.render(t), d.md, d.inputBytes, d.warmup, d.iters, cli.rounds),
        cm: measureWarmCorpus((t) => mdItCm.render(t), d.md, d.inputBytes, d.warmup, d.iters, cli.rounds),
      };
    }
    console.log(WORKER_PREFIX + JSON.stringify({ engine: 'markdown-it', corpora }));
    return;
  }

  if (!cli.candidateEsm) {
    throw new Error('--worker-warm requires --candidate-esm for marked engine');
  }
  const mod = await import(pathToFileURL(cli.candidateEsm).href);
  const CandidateMarked = mod.Marked;
  const markedGfm = new CandidateMarked(GFM_OPTIONS);
  const markedCm = new CandidateMarked(CM_OPTIONS);

  for (const d of docs) {
    corpora[d.spec.name] = {
      inputBytes: d.inputBytes,
      gfm: measureWarmCorpus((t) => markedGfm.parse(t), d.md, d.inputBytes, d.warmup, d.iters, cli.rounds),
      cm: measureWarmCorpus((t) => markedCm.parse(t), d.md, d.inputBytes, d.warmup, d.iters, cli.rounds),
    };
  }
  console.log(WORKER_PREFIX + JSON.stringify({ engine: 'marked', esmPath: cli.candidateEsm, corpora }));
}

async function runColdWorker(cli) {
  // Build small docs BEFORE starting import timer so doc generation never pollutes cold-start
  const doc1kb = buildChat1kb();
  const doc5kb = buildComment5kb();
  const doc20kb = buildReadme20kb();

  let importMs = 0;
  let firstParse1kbMs = 0;
  let firstParse5kbMs = 0;
  let firstParse20kbMs = 0;
  let out1Len = 0;

  if (cli.engine === 'commonmark') {
    const tImp0 = performance.now();
    const { Parser, HtmlRenderer } = await import('commonmark');
    importMs = performance.now() - tImp0;

    const t1 = performance.now();
    const parser = new Parser();
    const writer = new HtmlRenderer();
    const html1 = writer.render(parser.parse(doc1kb));
    firstParse1kbMs = performance.now() - t1;
    out1Len = html1.length;

    const t5 = performance.now();
    writer.render(parser.parse(doc5kb));
    firstParse5kbMs = performance.now() - t5;

    const t20 = performance.now();
    writer.render(parser.parse(doc20kb));
    firstParse20kbMs = performance.now() - t20;
  } else if (cli.engine === 'markdown-it') {
    const tImp0 = performance.now();
    const MarkdownIt = (await import('markdown-it')).default;
    importMs = performance.now() - tImp0;

    const t1 = performance.now();
    const mdIt = new MarkdownIt({ html: true, linkify: true });
    const html1 = mdIt.render(doc1kb);
    firstParse1kbMs = performance.now() - t1;
    out1Len = html1.length;

    const t5 = performance.now();
    mdIt.render(doc5kb);
    firstParse5kbMs = performance.now() - t5;

    const t20 = performance.now();
    mdIt.render(doc20kb);
    firstParse20kbMs = performance.now() - t20;
  } else {
    if (!cli.candidateEsm) {
      throw new Error('--worker-cold requires --candidate-esm for marked engine');
    }
    const targetUrl = pathToFileURL(cli.candidateEsm).href;
    const tImp0 = performance.now();
    const { Marked } = await import(targetUrl);
    importMs = performance.now() - tImp0;

    const t1 = performance.now();
    const marked = new Marked(GFM_OPTIONS);
    const html1 = marked.parse(doc1kb);
    firstParse1kbMs = performance.now() - t1;
    out1Len = html1.length;

    const t5 = performance.now();
    marked.parse(doc5kb);
    firstParse5kbMs = performance.now() - t5;

    const t20 = performance.now();
    marked.parse(doc20kb);
    firstParse20kbMs = performance.now() - t20;
  }

  const totalCold1kbMs = importMs + firstParse1kbMs;
  console.log(WORKER_PREFIX + JSON.stringify({
    engine: cli.engine,
    importMs,
    firstParse1kbMs,
    totalCold1kbMs,
    firstParse5kbMs,
    firstParse20kbMs,
    out1Len,
  }));
}

function spawnWorker(workerArgs) {
  const child = spawnSync(
    process.execPath,
    [__filename, ...workerArgs],
    {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  if (child.error || child.status !== 0) {
    const detail = child.error
      ? child.error.message
      : (child.stderr || child.stdout).trim();
    throw new Error('Small-doc worker failed (exit ' + child.status + '): ' + detail);
  }
  const lines = (child.stdout || '').split(/\r?\n/);
  const jsonLine = lines.find((line) => line.startsWith(WORKER_PREFIX));
  if (!jsonLine) {
    throw new Error('Small-doc worker produced no JSON output: ' + (child.stdout || '').trim());
  }
  return JSON.parse(jsonLine.slice(WORKER_PREFIX.length));
}

function measureColdSeries(workerArgs, coldRuns) {
  if (coldRuns <= 0) {
    return null;
  }
  const runs = [];
  for (let i = 0; i < coldRuns; i++) {
    runs.push(spawnWorker(['--worker-cold', ...workerArgs]));
  }
  const importSorted = runs.map((r) => r.importMs).sort((a, b) => a - b);
  const totalColdSorted = runs.map((r) => r.totalCold1kbMs).sort((a, b) => a - b);
  return {
    runs: coldRuns,
    importMedianMs: median(importSorted),
    importMinMs: importSorted[0],
    importMaxMs: importSorted[importSorted.length - 1],
    firstParse1kbMedianMs: median(runs.map((r) => r.firstParse1kbMs)),
    totalCold1kbMedianMs: median(totalColdSorted),
    totalCold1kbMinMs: totalColdSorted[0],
    totalCold1kbMaxMs: totalColdSorted[totalColdSorted.length - 1],
    firstParse5kbMedianMs: median(runs.map((r) => r.firstParse5kbMs)),
    firstParse20kbMedianMs: median(runs.map((r) => r.firstParse20kbMs)),
  };
}

function printMarkdownReport(report) {
  console.log('\n## D11 Small-Document (1 KB / 5 KB / 20 KB) & Cold-Start Benchmark\n');
  console.log(
    '- Warm config: `rounds=' + report.config.rounds
    + '`, `scale=' + report.config.scale
    + '` | Cold runs: `' + report.config.coldRuns
    + '` fresh Node processes per engine (strictly sequential, D1-safe)\n',
  );

  const baselineEntry = report.candidates.find((c) => c.label === 'baseline') || report.candidates[0];

  if (report.config.coldRuns > 0) {
    console.log('### 1. Cold-Start First-Call Latency (Fresh Node Process, Median of ' + report.config.coldRuns + ' Runs)\n');
    console.log('| Engine / Candidate | Import med (ms) | First 1 KB Parse (ms) | Total Cold 1 KB (ms) | vs Baseline | First 5 KB / 20 KB (ms) |');
    console.log('|---|---:|---:|---:|---:|---:|');

    const baseCold = baselineEntry?.cold?.totalCold1kbMedianMs;

    const printColdRow = (label, cold) => {
      if (!cold) {
        return;
      }
      const vsBase = baseCold ? (cold.totalCold1kbMedianMs / baseCold).toFixed(2) + 'x' : '1.00x';
      console.log('| ' + [
        label,
        cold.importMedianMs.toFixed(2),
        cold.firstParse1kbMedianMs.toFixed(2),
        '**' + cold.totalCold1kbMedianMs.toFixed(2) + '**',
        vsBase,
        cold.firstParse5kbMedianMs.toFixed(2) + ' / ' + cold.firstParse20kbMedianMs.toFixed(2),
      ].join(' | ') + ' |');
    };

    for (const c of report.candidates) {
      printColdRow(c.label, c.cold);
    }
    if (report.commonmarkRef?.cold) {
      printColdRow('commonmark.js (ref)', report.commonmarkRef.cold);
    }
    if (report.markdownItRef?.cold) {
      printColdRow('markdown-it (ref)', report.markdownItRef.cold);
    }
    console.log('');
  }

  console.log('### 2. Warm Small-Document Single-Parse Latency (Median us/parse, p95, Throughput MB/s)\n');
  for (const spec of SMALL_CORPORA) {
    const name = spec.name;
    const sampleBytes = baselineEntry?.warm?.corpora?.[name]?.inputBytes ?? 0;
    console.log('#### Corpus: `' + name + '` (' + sampleBytes + ' B)\n');
    console.log('| Engine / Candidate | GFM med us (p95) / MB/s | CM med us (p95) / MB/s | vs commonmark.js (GFM/CM) | vs markdown-it (GFM/CM) | vs Baseline (GFM/CM) | Hash |');
    console.log('|---|---:|---:|---:|---:|---:|---|');

    const cmRef = report.commonmarkRef?.warm?.corpora?.[name]?.cm;
    const mdItGfm = report.markdownItRef?.warm?.corpora?.[name]?.gfm;
    const mdItCm = report.markdownItRef?.warm?.corpora?.[name]?.cm;
    const baseGfm = baselineEntry?.warm?.corpora?.[name]?.gfm?.mibs;
    const baseCm = baselineEntry?.warm?.corpora?.[name]?.cm?.mibs;

    for (const c of report.candidates) {
      const entry = c.warm?.corpora?.[name];
      if (!entry) {
        continue;
      }
      const gfmCell = entry.gfm.medianUs.toFixed(1) + ' (' + entry.gfm.p95Us.toFixed(1) + ') / **' + entry.gfm.mibs.toFixed(2) + '**';
      const cmCell = entry.cm.medianUs.toFixed(1) + ' (' + entry.cm.p95Us.toFixed(1) + ') / **' + entry.cm.mibs.toFixed(2) + '**';
      const vsCm = cmRef
        ? (entry.gfm.mibs / cmRef.mibs).toFixed(2) + 'x / ' + (entry.cm.mibs / cmRef.mibs).toFixed(2) + 'x'
        : 'N/A';
      const vsMdIt = (mdItGfm && mdItCm)
        ? (entry.gfm.mibs / mdItGfm.mibs).toFixed(2) + 'x / ' + (entry.cm.mibs / mdItCm.mibs).toFixed(2) + 'x'
        : 'N/A';
      const vsBase = (baseGfm && baseCm)
        ? (entry.gfm.mibs / baseGfm).toFixed(2) + 'x / ' + (entry.cm.mibs / baseCm).toFixed(2) + 'x'
        : '1.00x / 1.00x';
      const baseCorpus = baselineEntry?.warm?.corpora?.[name];
      const corpusOk = typeof c.corpusHashOk?.[name] === 'boolean'
        ? c.corpusHashOk[name]
        : (entry.gfm.deterministic && entry.cm.deterministic
          && (!baseCorpus || (baseCorpus.gfm.sha256 === entry.gfm.sha256 && baseCorpus.cm.sha256 === entry.cm.sha256)));
      const hashStatus = corpusOk ? 'PASS' : 'MISMATCH';
      console.log('| ' + [c.label, gfmCell, cmCell, vsCm, vsMdIt, vsBase, hashStatus].join(' | ') + ' |');
    }

    if (cmRef) {
      const cmCell = cmRef.medianUs.toFixed(1) + ' (' + cmRef.p95Us.toFixed(1) + ') / **' + cmRef.mibs.toFixed(2) + '**';
      const vsMdIt = mdItCm ? '— / ' + (cmRef.mibs / mdItCm.mibs).toFixed(2) + 'x' : 'N/A';
      console.log('| ' + ['commonmark.js (ref)', '—', cmCell, '— / 1.00x', vsMdIt, '—', 'REF'].join(' | ') + ' |');
    }

    if (mdItGfm && mdItCm) {
      const gfmCell = mdItGfm.medianUs.toFixed(1) + ' (' + mdItGfm.p95Us.toFixed(1) + ') / **' + mdItGfm.mibs.toFixed(2) + '**';
      const cmCell = mdItCm.medianUs.toFixed(1) + ' (' + mdItCm.p95Us.toFixed(1) + ') / **' + mdItCm.mibs.toFixed(2) + '**';
      const vsCm = cmRef
        ? (mdItGfm.mibs / cmRef.mibs).toFixed(2) + 'x / ' + (mdItCm.mibs / cmRef.mibs).toFixed(2) + 'x'
        : 'N/A';
      console.log('| ' + ['markdown-it (ref)', gfmCell, cmCell, vsCm, '1.00x / 1.00x', '—', 'REF'].join(' | ') + ' |');
    }
    console.log('');
  }
}

function runDryRun(cli) {
  console.log('Small-Doc & Cold-Start Bench Dry Run (zero benchmarks executed):');
  console.log(
    '  Compare: commonmark=' + cli.compareCommonmark
    + ', markdown-it=' + cli.compareMarkdownIt
    + ' | coldRuns=' + cli.coldRuns
    + ', rounds=' + cli.rounds
    + ', scale=' + cli.scale,
  );
  console.log('  Small Corpora:');
  for (const spec of SMALL_CORPORA) {
    const bytes = Buffer.byteLength(spec.build(), 'utf8');
    console.log(
      '    - ' + spec.name.padEnd(13)
      + ' ' + String(bytes).padStart(6) + ' B'
      + ' | iters=' + scaledCount(spec.baseIters, cli.scale)
      + ' (warmup=' + scaledCount(spec.baseWarmup, cli.scale) + ')',
    );
  }
  console.log('  Candidates (' + cli.candidates.length + '):');
  let missing = 0;
  for (const c of cli.candidates) {
    const ok = existsSync(c.esmPath);
    if (!ok) {
      missing++;
    }
    console.log('    - ' + c.label + ': ' + c.esmPath + ' [' + (ok ? 'FOUND' : 'MISSING') + ']');
  }
  if (missing > 0) {
    process.exitCode = 1;
  }
}

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  if (cli.help) {
    printHelp();
    return;
  }
  if (cli.workerWarm) {
    await runWarmWorker(cli);
    return;
  }
  if (cli.workerCold) {
    await runColdWorker(cli);
    return;
  }
  if (cli.dryRun) {
    runDryRun(cli);
    return;
  }

  const candidateReports = [];
  for (const candidate of cli.candidates) {
    if (!existsSync(candidate.esmPath)) {
      throw new Error('Candidate ESM bundle not found: ' + candidate.esmPath);
    }
    const warm = spawnWorker([
      '--worker-warm',
      '--engine',
      'marked',
      '--candidate-esm',
      candidate.esmPath,
      '--scale',
      String(cli.scale),
      '--rounds',
      String(cli.rounds),
    ]);
    const cold = measureColdSeries(
      ['--engine', 'marked', '--candidate-esm', candidate.esmPath],
      cli.coldRuns,
    );
    const corpusHashOk = {};
    for (const spec of SMALL_CORPORA) {
      const entry = warm.corpora[spec.name];
      corpusHashOk[spec.name] = Boolean(entry?.gfm?.deterministic && entry?.cm?.deterministic);
    }
    const deterministic = Object.values(corpusHashOk).every(Boolean);
    candidateReports.push({
      label: candidate.label,
      rootPath: candidate.rootPath,
      esmPath: candidate.esmPath,
      hashOk: deterministic,
      corpusHashOk,
      hashMismatches: deterministic ? [] : ['non-deterministic output detected across iterations'],
      warm,
      cold,
    });
  }

  // Cross-check GFM and CM SHA-256 across all candidates against baseline
  const baselineEntry = candidateReports.find((c) => c.label === 'baseline') || candidateReports[0];
  if (baselineEntry) {
    for (const c of candidateReports) {
      if (c === baselineEntry) {
        continue;
      }
      for (const spec of SMALL_CORPORA) {
        const base = baselineEntry.warm.corpora[spec.name];
        const cand = c.warm.corpora[spec.name];
        if (base.gfm.sha256 !== cand.gfm.sha256) {
          c.hashOk = false;
          c.corpusHashOk[spec.name] = false;
          c.hashMismatches.push(spec.name + ' (gfm) SHA-256 mismatch');
        }
        if (base.cm.sha256 !== cand.cm.sha256) {
          c.hashOk = false;
          c.corpusHashOk[spec.name] = false;
          c.hashMismatches.push(spec.name + ' (cm) SHA-256 mismatch');
        }
      }
    }
  }

  let commonmarkRef = null;
  if (cli.compareCommonmark) {
    commonmarkRef = {
      warm: spawnWorker([
        '--worker-warm',
        '--engine',
        'commonmark',
        '--scale',
        String(cli.scale),
        '--rounds',
        String(cli.rounds),
      ]),
      cold: measureColdSeries(['--engine', 'commonmark'], cli.coldRuns),
    };
  }

  let markdownItRef = null;
  if (cli.compareMarkdownIt) {
    markdownItRef = {
      warm: spawnWorker([
        '--worker-warm',
        '--engine',
        'markdown-it',
        '--scale',
        String(cli.scale),
        '--rounds',
        String(cli.rounds),
      ]),
      cold: measureColdSeries(['--engine', 'markdown-it'], cli.coldRuns),
    };
  }

  const report = {
    generatedAt: new Date().toISOString(),
    nodeVersion: process.version,
    platform: process.platform,
    config: {
      coldRuns: cli.coldRuns,
      scale: cli.scale,
      rounds: cli.rounds,
      compareCommonmark: cli.compareCommonmark,
      compareMarkdownIt: cli.compareMarkdownIt,
    },
    candidates: candidateReports,
    commonmarkRef,
    markdownItRef,
  };

  if (cli.jsonOut) {
    writeFileSync(resolve(cli.jsonOut), JSON.stringify(report, null, 2) + '\n', 'utf8');
  }

  printMarkdownReport(report);

  if (candidateReports.some((c) => !c.hashOk)) {
    process.exitCode = 1;
  }
}

if (isMainEntry()) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
