import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../..');
const REPO_LIB_ESM = resolve(REPO_ROOT, 'lib/marked.esm.js');
const GOLDEN_HASHES_PATH = resolve(__dirname, 'golden-hashes.json');
const MIB = 1024 * 1024;
const WORKER_PREFIX = 'BAKEOFF_WORKER_JSON:';

const GFM_OPTIONS = { gfm: true, breaks: false, pedantic: false };
const CM_OPTIONS = { gfm: false, breaks: false, pedantic: false };
const DEFAULT_CORPORA = ['realistic-1mb', 'realistic-5mb', 'realistic-10mb'];

// Preload hook mode: when loaded via `NODE_OPTIONS=--import=<bakeoff.js>` with
// BAKEOFF_TARGET_ESM set, transparently redirect every import of `marked` or
// `lib/marked.esm.js` (including nested child processes spawned by tests) to
// the candidate worktree's compiled ESM bundle.
if (process.env.BAKEOFF_TARGET_ESM && !globalThis.__bakeoffHooksRegistered) {
  globalThis.__bakeoffHooksRegistered = true;
  const targetUrl = pathToFileURL(resolve(process.env.BAKEOFF_TARGET_ESM)).href;
  const targetLower = targetUrl.toLowerCase();
  const repoLibLower = pathToFileURL(REPO_LIB_ESM).href.toLowerCase();

  registerHooks({
    resolve(specifier, context, nextResolve) {
      const normalizedSpec = typeof specifier === 'string' ? specifier.replace(/\\/g, '/') : '';
      const specMatchesTarget = normalizedSpec === 'marked' || normalizedSpec.endsWith('/lib/marked.esm.js');

      let resolved;
      try {
        resolved = nextResolve(specifier, context);
      } catch(err) {
        if (specMatchesTarget) {
          return {
            url: targetUrl,
            format: 'module',
            shortCircuit: true,
          };
        }
        throw err;
      }

      if (!resolved?.url) {
        return resolved;
      }
      const cleanUrlLower = resolved.url.split(/[?#]/, 1)[0].toLowerCase();
      if (cleanUrlLower !== targetLower
        && (specMatchesTarget || cleanUrlLower === repoLibLower || cleanUrlLower.endsWith('/lib/marked.esm.js'))) {
        return {
          ...resolved,
          url: targetUrl,
          format: 'module',
          shortCircuit: true,
        };
      }
      return resolved;
    },
  });
}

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

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function sha256Hex(str) {
  return createHash('sha256').update(str, 'utf8').digest('hex');
}

function maybeGc() {
  if (typeof globalThis.gc === 'function') {
    globalThis.gc();
  }
}

function parseIntArg(flag, raw, min) {
  const val = Number(raw);
  if (!Number.isInteger(val) || val < min) {
    throw new Error('Invalid value for ' + flag + ': "' + raw + '" (expected integer >= ' + min + ')');
  }
  return val;
}

function printHelp() {
  const lines = [
    'Usage: node benchmarks/lab/bakeoff.js [options]',
    '',
    'Options:',
    '  --candidates label1=path1,label2=path2,...  Comma-separated candidate worktree/repo paths',
    '                                              (default: baseline=.)',
    '  --qualify                                   Run D6 qualification gate only (sequential)',
    '  --bench                                     Run isolated throughput & memory bake-off only',
    '  --corpora c1,c2,...                         Corpora list (default: realistic-1mb,realistic-5mb,realistic-10mb)',
    '  --iters <N>                                 Measured iterations per corpus (default: 3, integer >= 1)',
    '  --warmup <N>                                Warmup iterations per corpus (default: 1, integer >= 0)',
    '  --compare-commonmark                        Include commonmark.js reference run (default: true)',
    '  --no-compare-commonmark                     Skip commonmark.js reference run',
    '  --compare-markdown-it                       Include markdown-it reference run (default: true)',
    '  --no-compare-markdown-it                    Skip markdown-it reference run',
    '  --json <outPath>                            Write full JSON report to file',
    '  --dry-run                                   Validate candidates & print execution plan only',
    '  --help, -h                                  Show this help message',
    '',
    'Example:',
    '  node benchmarks/lab/bakeoff.js \\',
    '    --candidates baseline=D:\\oss-labs\\marked,track1=C:\\path\\to\\worktree \\',
    '    --corpora realistic-1mb,realistic-5mb,realistic-10mb --iters 3 --json bakeoff-report.json',
  ];
  console.log(lines.join('\n'));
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

function parseCliArgs(argv) {
  const args = {
    candidates: null,
    qualify: false,
    bench: false,
    corpora: DEFAULT_CORPORA,
    iters: 3,
    warmup: 1,
    compareCommonmark: true,
    compareMarkdownIt: true,
    jsonOut: null,
    dryRun: false,
    help: false,
    workerBench: false,
    commonmarkRef: false,
    markdownItRef: false,
    candidateEsm: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      args.help = true;
    } else if (a === '--dry-run') {
      args.dryRun = true;
    } else if (a === '--qualify') {
      args.qualify = true;
    } else if (a === '--bench') {
      args.bench = true;
    } else if (a === '--compare-commonmark') {
      args.compareCommonmark = true;
    } else if (a === '--no-compare-commonmark') {
      args.compareCommonmark = false;
    } else if (a === '--compare-markdown-it') {
      args.compareMarkdownIt = true;
    } else if (a === '--no-compare-markdown-it') {
      args.compareMarkdownIt = false;
    } else if (a === '--worker-bench') {
      args.workerBench = true;
    } else if (a === '--commonmark-ref') {
      args.commonmarkRef = true;
    } else if (a === '--worker-markdown-it' || a === '--markdown-it-ref') {
      args.workerBench = true;
      args.markdownItRef = true;
    } else if (a === '--candidates' && i + 1 < argv.length) {
      args.candidates = parseCandidates(argv[++i]);
    } else if (a === '--corpora' && i + 1 < argv.length) {
      args.corpora = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    } else if (a === '--iters' && i + 1 < argv.length) {
      args.iters = parseIntArg('--iters', argv[++i], 1);
    } else if (a === '--warmup' && i + 1 < argv.length) {
      args.warmup = parseIntArg('--warmup', argv[++i], 0);
    } else if (a === '--json' && i + 1 < argv.length) {
      args.jsonOut = argv[++i];
    } else if (a === '--candidate-esm' && i + 1 < argv.length) {
      args.candidateEsm = resolve(argv[++i]);
    } else {
      throw new Error('Unknown argument: ' + a);
    }
  }

  if (!args.qualify && !args.bench) {
    args.qualify = true;
    args.bench = true;
  }

  if (!args.candidates) {
    args.candidates = [{
      label: 'baseline',
      rootPath: REPO_ROOT,
      esmPath: REPO_LIB_ESM,
    }];
  }

  return args;
}

function parseTapCounts(output) {
  const matchLastInt = (key) => {
    const re = new RegExp('^#\\s+' + key + '\\s+(\\d+)\\s*$', 'gm');
    let last = null;
    for (const m of output.matchAll(re)) {
      last = Number(m[1]);
    }
    return last;
  };
  return {
    tests: matchLastInt('tests'),
    pass: matchLastInt('pass'),
    fail: matchLastInt('fail'),
    skipped: matchLastInt('skipped'),
    cancelled: matchLastInt('cancelled'),
    todo: matchLastInt('todo'),
  };
}

function allTapAccounted(r) {
  return r.exitCode === 0
    && r.tests !== null
    && r.pass !== null
    && r.fail === 0
    && (r.pass + (r.skipped ?? 0)) === r.tests;
}

function extractFailureSnippet(stdout, stderr) {
  const combined = (stderr + '\n' + stdout).trim();
  const lines = combined.split(/\r?\n/);
  const interesting = lines.filter((line) => line.startsWith('not ok ')
    || line.includes('ERR_ASSERTION')
    || line.includes('Error:')
    || line.includes('MISMATCH'));
  if (interesting.length > 0) {
    return interesting.slice(0, 6).join(' | ');
  }
  return lines.slice(-6).join(' | ');
}

function buildNodeOptionsWithImport(loaderUrl) {
  const flag = '--import=' + loaderUrl;
  const existing = (process.env.NODE_OPTIONS || '').trim();
  if (!existing) {
    return flag;
  }
  if (existing.includes(flag)) {
    return existing;
  }
  return existing + ' ' + flag;
}

function runQualificationGate(candidate) {
  const loaderUrl = pathToFileURL(__filename).href;
  const nodeOptions = buildNodeOptionsWithImport(loaderUrl);
  const unitDir = resolve(REPO_ROOT, 'test/unit');
  const unitFiles = readdirSync(unitDir)
    .filter((name) => name.endsWith('.test.js'))
    .sort()
    .map((name) => resolve(unitDir, name));

  const maxUnitSkipped = process.platform === 'win32' ? 1 : 0;

  const gates = [
    {
      name: 'specs',
      label: 'Spec tests (2053/2053)',
      files: [resolve(REPO_ROOT, 'test/run-spec-tests.js')],
      validate: (r) => allTapAccounted(r) && (r.skipped ?? 0) === 0 && r.pass >= 2053,
    },
    {
      name: 'oracle',
      label: 'Differential oracle (2,028 parses)',
      files: [resolve(REPO_ROOT, 'test/lab/differential-oracle.test.js')],
      validate: (r) => allTapAccounted(r) && (r.skipped ?? 0) === 0 && r.pass >= 6,
    },
    {
      name: 'extensions',
      label: 'Ecosystem extensions (20/20)',
      files: [resolve(REPO_ROOT, 'test/lab/extensions-compat.test.js')],
      validate: (r) => allTapAccounted(r) && (r.skipped ?? 0) === 0 && r.pass >= 20,
    },
    {
      name: 'unit',
      label: 'Unit tests (0 fail)',
      files: unitFiles,
      validate: (r) => allTapAccounted(r) && (r.skipped ?? 0) <= maxUnitSkipped && r.pass >= 270,
    },
    {
      name: 'redos',
      label: 'ReDoS regressions (100%)',
      files: [resolve(REPO_ROOT, 'test/lab/redos-regression.test.js')],
      validate: (r) => allTapAccounted(r) && (r.skipped ?? 0) === 0 && r.pass >= 10,
    },
  ];

  const gateResults = {};
  const failures = [];

  for (const gate of gates) {
    const t0 = performance.now();
    const child = spawnSync(
      process.execPath,
      [
        '--test',
        '--test-concurrency=2',
        '--test-reporter=tap',
        ...gate.files,
      ],
      {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        env: {
          ...process.env,
          NODE_OPTIONS: nodeOptions,
          BAKEOFF_TARGET_ESM: candidate.esmPath,
        },
      },
    );
    const durationMs = performance.now() - t0;
    const stdout = child.stdout || '';
    const stderr = child.stderr || '';
    const counts = parseTapCounts(stdout);
    const record = {
      exitCode: child.status ?? 1,
      durationMs,
      ...counts,
      passed: false,
      errorSnippet: null,
    };
    record.passed = gate.validate(record);
    if (!record.passed) {
      record.errorSnippet = extractFailureSnippet(stdout, stderr);
      failures.push(gate.name + ': ' + (record.errorSnippet || 'exit ' + record.exitCode));
    }
    gateResults[gate.name] = record;
  }

  return {
    passed: failures.length === 0,
    gates: gateResults,
    failures,
  };
}

function timeRenderSeries(renderFn, md, inputMiB, warmup, iters) {
  let out = '';
  for (let w = 0; w < warmup; w++) {
    out = renderFn(md);
  }
  const warmupSha256 = out ? sha256Hex(out) : null;
  out = '';
  maybeGc();

  const times = [];
  const heapDeltas = [];
  let peakHeapUsedMiB = 0;
  let peakRssMiB = 0;
  let finalSha256 = null;
  let finalOutputBytes = 0;

  for (let i = 0; i < iters; i++) {
    maybeGc();
    const memBefore = process.memoryUsage();
    const t0 = performance.now();
    let html = renderFn(md);
    const dt = performance.now() - t0;
    const memAfter = process.memoryUsage();

    times.push(dt);
    heapDeltas.push((memAfter.heapUsed - memBefore.heapUsed) / MIB);
    const heapMiB = memAfter.heapUsed / MIB;
    const rssMiB = memAfter.rss / MIB;
    if (heapMiB > peakHeapUsedMiB) {
      peakHeapUsedMiB = heapMiB;
    }
    if (rssMiB > peakRssMiB) {
      peakRssMiB = rssMiB;
    }
    if (i === iters - 1) {
      finalOutputBytes = Buffer.byteLength(html, 'utf8');
      finalSha256 = sha256Hex(html);
    }
    html = '';
  }

  const medianMs = median(times);
  return {
    warmupSha256,
    sha256: finalSha256,
    outputBytes: finalOutputBytes,
    minMs: Math.min(...times),
    medianMs,
    maxMs: Math.max(...times),
    mibs: inputMiB / (Math.max(medianMs, 0.001) / 1000),
    heapDeltaMiB: median(heapDeltas),
    peakHeapUsedMiB,
    peakRssMiB,
  };
}

async function runWorkerBench(cli) {
  const { CORPUS_SPECS, buildCorpus } = await import('./throughput-bench.js');
  const specMap = new Map(CORPUS_SPECS.map((s) => [s.name, s]));
  const selectedSpecs = [];
  for (const name of cli.corpora) {
    const spec = specMap.get(name);
    if (!spec) {
      throw new Error('Unknown corpus "' + name + '". Valid: ' + CORPUS_SPECS.map((s) => s.name).join(', '));
    }
    selectedSpecs.push(spec);
  }

  const corporaResults = {};
  let overallPeakHeapMiB = 0;
  let overallPeakRssMiB = 0;

  if (cli.commonmarkRef) {
    const { Parser, HtmlRenderer } = await import('commonmark');
    const parser = new Parser();
    const writer = new HtmlRenderer();
    const renderCm = (text) => writer.render(parser.parse(text));

    for (const spec of selectedSpecs) {
      let md = buildCorpus(spec.targetBytes, spec.seed, spec.generator);
      const inputBytes = Buffer.byteLength(md, 'utf8');
      const inputMiB = inputBytes / MIB;

      const stats = timeRenderSeries(renderCm, md, inputMiB, cli.warmup, cli.iters);
      overallPeakHeapMiB = Math.max(overallPeakHeapMiB, stats.peakHeapUsedMiB);
      overallPeakRssMiB = Math.max(overallPeakRssMiB, stats.peakRssMiB);

      corporaResults[spec.name] = {
        inputBytes,
        outputBytes: stats.outputBytes,
        sha256: stats.sha256,
        medianMs: stats.medianMs,
        minMs: stats.minMs,
        maxMs: stats.maxMs,
        mibs: stats.mibs,
        heapDeltaMiB: stats.heapDeltaMiB,
        peakHeapUsedMiB: stats.peakHeapUsedMiB,
        peakRssMiB: stats.peakRssMiB,
      };

      md = '';
      maybeGc();
    }

    const payload = {
      kind: 'commonmark-ref',
      gcEnabled: typeof globalThis.gc === 'function',
      peakHeapUsedMiB: overallPeakHeapMiB,
      peakRssMiB: overallPeakRssMiB,
      corpora: corporaResults,
    };
    console.log(WORKER_PREFIX + JSON.stringify(payload));
    return;
  }

  if (cli.markdownItRef) {
    const MarkdownIt = (await import('markdown-it')).default;
    // GFM-equivalent preset (tables + strikethrough + inline/block HTML + linkify)
    // plus strict CommonMark preset for apples-to-apples comparison
    const mdItGfm = new MarkdownIt({ html: true, linkify: true });
    const mdItCm = new MarkdownIt('commonmark');

    for (const spec of selectedSpecs) {
      let md = buildCorpus(spec.targetBytes, spec.seed, spec.generator);
      const inputBytes = Buffer.byteLength(md, 'utf8');
      const inputMiB = inputBytes / MIB;

      const gfmStats = timeRenderSeries(
        (text) => mdItGfm.render(text),
        md,
        inputMiB,
        cli.warmup,
        cli.iters,
      );
      maybeGc();

      const cmStats = timeRenderSeries(
        (text) => mdItCm.render(text),
        md,
        inputMiB,
        cli.warmup,
        cli.iters,
      );

      overallPeakHeapMiB = Math.max(overallPeakHeapMiB, gfmStats.peakHeapUsedMiB, cmStats.peakHeapUsedMiB);
      overallPeakRssMiB = Math.max(overallPeakRssMiB, gfmStats.peakRssMiB, cmStats.peakRssMiB);

      corporaResults[spec.name] = {
        inputBytes,
        gfm: {
          outputBytes: gfmStats.outputBytes,
          sha256: gfmStats.sha256,
          medianMs: gfmStats.medianMs,
          minMs: gfmStats.minMs,
          maxMs: gfmStats.maxMs,
          mibs: gfmStats.mibs,
          heapDeltaMiB: gfmStats.heapDeltaMiB,
          peakHeapUsedMiB: gfmStats.peakHeapUsedMiB,
          peakRssMiB: gfmStats.peakRssMiB,
        },
        cm: {
          outputBytes: cmStats.outputBytes,
          sha256: cmStats.sha256,
          medianMs: cmStats.medianMs,
          minMs: cmStats.minMs,
          maxMs: cmStats.maxMs,
          mibs: cmStats.mibs,
          heapDeltaMiB: cmStats.heapDeltaMiB,
          peakHeapUsedMiB: cmStats.peakHeapUsedMiB,
          peakRssMiB: cmStats.peakRssMiB,
        },
      };

      md = '';
      maybeGc();
    }

    const payload = {
      kind: 'markdown-it-ref',
      options: { gfm: { html: true, linkify: true }, cm: 'commonmark' },
      gcEnabled: typeof globalThis.gc === 'function',
      peakHeapUsedMiB: overallPeakHeapMiB,
      peakRssMiB: overallPeakRssMiB,
      corpora: corporaResults,
    };
    console.log(WORKER_PREFIX + JSON.stringify(payload));
    return;
  }

  if (!cli.candidateEsm) {
    throw new Error('--worker-bench requires --candidate-esm <path>, --commonmark-ref, or --markdown-it-ref');
  }

  const golden = existsSync(GOLDEN_HASHES_PATH)
    ? JSON.parse(readFileSync(GOLDEN_HASHES_PATH, 'utf8'))
    : null;
  const hashMismatches = [];

  const mod = await import(pathToFileURL(cli.candidateEsm).href);
  const CandidateMarked = mod.Marked;
  if (typeof CandidateMarked !== 'function') {
    throw new Error('Candidate ESM does not export Marked class: ' + cli.candidateEsm);
  }

  const markedGfm = new CandidateMarked(GFM_OPTIONS);
  const markedCm = new CandidateMarked(CM_OPTIONS);

  for (const spec of selectedSpecs) {
    let md = buildCorpus(spec.targetBytes, spec.seed, spec.generator);
    const inputBytes = Buffer.byteLength(md, 'utf8');
    const inputMiB = inputBytes / MIB;

    const gfmStats = timeRenderSeries(
      (text) => markedGfm.parse(text),
      md,
      inputMiB,
      cli.warmup,
      cli.iters,
    );

    const sha256 = gfmStats.sha256;
    const outputBytes = gfmStats.outputBytes;

    if (gfmStats.warmupSha256 !== null && gfmStats.warmupSha256 !== sha256) {
      hashMismatches.push(spec.name + ' (gfm): non-deterministic output across iterations');
    }

    // Fail-closed: missing golden-hashes.json or missing corpus entry disqualifies
    let goldenMatch = true;
    const expected = golden?.corpora?.[spec.name];
    if (!expected) {
      goldenMatch = false;
      hashMismatches.push(spec.name + ': missing golden hash in golden-hashes.json');
    } else if (expected.sha256 !== sha256 || expected.outputBytes !== outputBytes) {
      goldenMatch = false;
      hashMismatches.push(
        spec.name + ': expected ' + expected.sha256.slice(0, 12) + ' (' + expected.outputBytes + 'B), got '
        + sha256.slice(0, 12) + ' (' + outputBytes + 'B)',
      );
    }

    maybeGc();

    const cmStats = timeRenderSeries(
      (text) => markedCm.parse(text),
      md,
      inputMiB,
      cli.warmup,
      cli.iters,
    );

    if (cmStats.warmupSha256 !== null && cmStats.warmupSha256 !== cmStats.sha256) {
      hashMismatches.push(spec.name + ' (cm): non-deterministic output across iterations');
    }

    overallPeakHeapMiB = Math.max(overallPeakHeapMiB, gfmStats.peakHeapUsedMiB, cmStats.peakHeapUsedMiB);
    overallPeakRssMiB = Math.max(overallPeakRssMiB, gfmStats.peakRssMiB, cmStats.peakRssMiB);

    corporaResults[spec.name] = {
      inputBytes,
      outputBytes,
      sha256,
      goldenMatch,
      gfm: {
        outputBytes,
        sha256,
        medianMs: gfmStats.medianMs,
        minMs: gfmStats.minMs,
        maxMs: gfmStats.maxMs,
        mibs: gfmStats.mibs,
        heapDeltaMiB: gfmStats.heapDeltaMiB,
        peakHeapUsedMiB: gfmStats.peakHeapUsedMiB,
        peakRssMiB: gfmStats.peakRssMiB,
      },
      cm: {
        outputBytes: cmStats.outputBytes,
        sha256: cmStats.sha256,
        medianMs: cmStats.medianMs,
        minMs: cmStats.minMs,
        maxMs: cmStats.maxMs,
        mibs: cmStats.mibs,
        heapDeltaMiB: cmStats.heapDeltaMiB,
        peakHeapUsedMiB: cmStats.peakHeapUsedMiB,
        peakRssMiB: cmStats.peakRssMiB,
      },
    };

    md = '';
    maybeGc();
  }

  const payload = {
    kind: 'candidate',
    esmPath: cli.candidateEsm,
    gcEnabled: typeof globalThis.gc === 'function',
    goldenHashOk: hashMismatches.length === 0,
    cmHashOk: true,
    hashMismatches,
    peakHeapUsedMiB: overallPeakHeapMiB,
    peakRssMiB: overallPeakRssMiB,
    corpora: corporaResults,
  };
  console.log(WORKER_PREFIX + JSON.stringify(payload));
}

function spawnBenchWorker(workerArgs) {
  const child = spawnSync(
    process.execPath,
    ['--expose-gc', __filename, '--worker-bench', ...workerArgs],
    {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  if (child.status !== 0) {
    throw new Error('Bench worker failed (exit ' + child.status + '): ' + (child.stderr || child.stdout).trim());
  }
  const lines = (child.stdout || '').split(/\r?\n/);
  const jsonLine = lines.find((line) => line.startsWith(WORKER_PREFIX));
  if (!jsonLine) {
    throw new Error('Bench worker produced no JSON output: ' + (child.stdout || '').trim());
  }
  return JSON.parse(jsonLine.slice(WORKER_PREFIX.length));
}

function fmtGateCell(gate) {
  if (!gate) {
    return 'SKIP';
  }
  const count = (gate.pass ?? 0) + '/' + (gate.tests ?? 0);
  return gate.passed ? 'PASS (' + count + ')' : 'FAIL (' + count + ')';
}

function fmtSigned(val) {
  return (val >= 0 ? '+' : '') + val.toFixed(1);
}

function printMarkdownReport(report) {
  console.log('\n## D6/D7 Qualification & Throughput Bake-Off Summary\n');
  console.log('- Corpora: `' + report.config.corpora.join(', ') + '` (`iters=' + report.config.iters + '`, `warmup=' + report.config.warmup + '`)');
  console.log('- Isolated `node --expose-gc` subprocess per candidate & reference engine (strictly sequential, D1-safe)');
  if (report.markdownItRef) {
    console.log('- `markdown-it` options: GFM=`{ html: true, linkify: true }`, CM=`\'commonmark\'`');
  }
  console.log('');

  console.log('### 1. Qualification Gate (D6 Hard Bar)\n');
  console.log('| Candidate | Status | Specs | Oracle | Extensions | Unit | ReDoS | Golden / CM SHA-256 | Notes |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  for (const c of report.candidates) {
    const q = c.qualification;
    const b = c.bench;
    const hashCell = b ? ((b.goldenHashOk && b.cmHashOk) ? 'PASS' : 'FAIL') : 'N/A';
    const notes = c.disqualifyReasons.length > 0 ? c.disqualifyReasons.join('; ') : 'All gates passed';
    console.log([
      '',
      c.label,
      '**' + c.status + '**',
      fmtGateCell(q?.gates?.specs),
      fmtGateCell(q?.gates?.oracle),
      fmtGateCell(q?.gates?.extensions),
      fmtGateCell(q?.gates?.unit),
      fmtGateCell(q?.gates?.redos),
      hashCell,
      notes,
      '',
    ].join(' | ').trim());
  }

  if (!report.config.bench) {
    return;
  }

  const baselineEntry = report.candidates.find((c) => c.label === 'baseline') || report.candidates[0];
  const cmRef = report.commonmarkRef;
  const mdItRef = report.markdownItRef;

  console.log('\n### 2. Throughput & Memory Bake-Off (1 MB = 1,048,576 B)\n');
  for (const corpus of report.config.corpora) {
    console.log('#### Corpus: `' + corpus + '`\n');
    console.log('| Candidate | Status | GFM med / MB/s | CM med / MB/s | vs commonmark.js (GFM/CM) | vs markdown-it (GFM/CM) | vs Baseline (GFM/CM) | Heap Δ GFM/CM (MiB) | Peak Heap / RSS (MiB) |');
    console.log('|---|---|---:|---:|---:|---:|---:|---:|---:|');

    const cmRefStats = cmRef?.corpora?.[corpus];
    const mdItStats = mdItRef?.corpora?.[corpus];
    const baseGfm = baselineEntry?.bench?.corpora?.[corpus]?.gfm?.mibs;
    const baseCm = baselineEntry?.bench?.corpora?.[corpus]?.cm?.mibs;

    for (const c of report.candidates) {
      const stats = c.bench?.corpora?.[corpus];
      if (!stats) {
        continue;
      }
      const gfmCell = stats.gfm.medianMs.toFixed(1) + 'ms / **' + stats.gfm.mibs.toFixed(2) + '**';
      const cmCell = stats.cm.medianMs.toFixed(1) + 'ms / **' + stats.cm.mibs.toFixed(2) + '**';
      const vsCm = cmRefStats
        ? (stats.gfm.mibs / cmRefStats.mibs).toFixed(2) + 'x / ' + (stats.cm.mibs / cmRefStats.mibs).toFixed(2) + 'x'
        : 'N/A';
      const vsMdIt = mdItStats
        ? (stats.gfm.mibs / mdItStats.gfm.mibs).toFixed(2) + 'x / ' + (stats.cm.mibs / mdItStats.cm.mibs).toFixed(2) + 'x'
        : 'N/A';
      const vsBase = (baseGfm && baseCm)
        ? (stats.gfm.mibs / baseGfm).toFixed(2) + 'x / ' + (stats.cm.mibs / baseCm).toFixed(2) + 'x'
        : '1.00x / 1.00x';
      const heapCell = fmtSigned(stats.gfm.heapDeltaMiB) + ' / ' + fmtSigned(stats.cm.heapDeltaMiB);
      const peakHeap = Math.max(stats.gfm.peakHeapUsedMiB, stats.cm.peakHeapUsedMiB).toFixed(1);
      const peakRss = Math.max(stats.gfm.peakRssMiB, stats.cm.peakRssMiB).toFixed(1);
      console.log([
        '',
        c.label,
        c.status,
        gfmCell,
        cmCell,
        vsCm,
        vsMdIt,
        vsBase,
        heapCell,
        peakHeap + ' / ' + peakRss,
        '',
      ].join(' | ').trim());
    }

    if (cmRefStats) {
      const cmRefCell = cmRefStats.medianMs.toFixed(1) + 'ms / **' + cmRefStats.mibs.toFixed(2) + '**';
      const vsMdItRef = mdItStats ? '— / ' + (cmRefStats.mibs / mdItStats.cm.mibs).toFixed(2) + 'x' : 'N/A';
      console.log([
        '',
        'commonmark.js (ref)',
        'REFERENCE',
        '—',
        cmRefCell,
        '— / 1.00x',
        vsMdItRef,
        '—',
        '— / ' + fmtSigned(cmRefStats.heapDeltaMiB),
        cmRefStats.peakHeapUsedMiB.toFixed(1) + ' / ' + cmRefStats.peakRssMiB.toFixed(1),
        '',
      ].join(' | ').trim());
    }

    if (mdItStats) {
      const gfmRefCell = mdItStats.gfm.medianMs.toFixed(1) + 'ms / **' + mdItStats.gfm.mibs.toFixed(2) + '**';
      const cmRefCell = mdItStats.cm.medianMs.toFixed(1) + 'ms / **' + mdItStats.cm.mibs.toFixed(2) + '**';
      const vsCmRef = cmRefStats
        ? (mdItStats.gfm.mibs / cmRefStats.mibs).toFixed(2) + 'x / ' + (mdItStats.cm.mibs / cmRefStats.mibs).toFixed(2) + 'x'
        : 'N/A';
      const heapCell = fmtSigned(mdItStats.gfm.heapDeltaMiB) + ' / ' + fmtSigned(mdItStats.cm.heapDeltaMiB);
      const peakHeap = Math.max(mdItStats.gfm.peakHeapUsedMiB, mdItStats.cm.peakHeapUsedMiB).toFixed(1);
      const peakRss = Math.max(mdItStats.gfm.peakRssMiB, mdItStats.cm.peakRssMiB).toFixed(1);
      console.log([
        '',
        'markdown-it (ref)',
        'REFERENCE',
        gfmRefCell,
        cmRefCell,
        vsCmRef,
        '1.00x / 1.00x',
        '—',
        heapCell,
        peakHeap + ' / ' + peakRss,
        '',
      ].join(' | ').trim());
    }
    console.log('');
  }
}

async function runDryRun(cli) {
  const { CORPUS_SPECS } = await import('./throughput-bench.js');
  const validCorpora = new Set(CORPUS_SPECS.map((s) => s.name));
  const unknownCorpora = cli.corpora.filter((c) => !validCorpora.has(c));
  if (unknownCorpora.length > 0) {
    throw new Error('Unknown corpora: ' + unknownCorpora.join(', '));
  }

  console.log('Bake-Off Dry Run (zero tests/benchmarks executed):');
  console.log(
    '  Mode: qualify=' + cli.qualify
    + ', bench=' + cli.bench
    + ', compareCommonmark=' + cli.compareCommonmark
    + ', compareMarkdownIt=' + cli.compareMarkdownIt,
  );
  console.log('  Corpora: ' + cli.corpora.join(', ') + ' (iters=' + cli.iters + ', warmup=' + cli.warmup + ')');
  console.log('  Golden hashes: ' + GOLDEN_HASHES_PATH + ' (exists=' + existsSync(GOLDEN_HASHES_PATH) + ')');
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

  if (cli.workerBench) {
    await runWorkerBench(cli);
    return;
  }

  if (cli.dryRun) {
    await runDryRun(cli);
    return;
  }

  const candidateReports = [];

  for (const candidate of cli.candidates) {
    if (!existsSync(candidate.esmPath)) {
      candidateReports.push({
        label: candidate.label,
        rootPath: candidate.rootPath,
        esmPath: candidate.esmPath,
        status: 'DISQUALIFIED',
        disqualifyReasons: ['Missing compiled bundle: ' + candidate.esmPath],
        qualification: null,
        bench: null,
      });
      continue;
    }

    const disqualifyReasons = [];
    let qualification = null;
    if (cli.qualify) {
      qualification = runQualificationGate(candidate);
      if (!qualification.passed) {
        disqualifyReasons.push(...qualification.failures);
      }
    }

    let bench = null;
    if (cli.bench) {
      try {
        bench = spawnBenchWorker([
          '--candidate-esm',
          candidate.esmPath,
          '--corpora',
          cli.corpora.join(','),
          '--iters',
          String(cli.iters),
          '--warmup',
          String(cli.warmup),
        ]);
        if (!bench.goldenHashOk) {
          disqualifyReasons.push('golden-sha256: ' + bench.hashMismatches.join('; '));
        }
      } catch(err) {
        disqualifyReasons.push('bench-error: ' + (err instanceof Error ? err.message : String(err)));
      }
    }

    const status = disqualifyReasons.length === 0 ? 'QUALIFIED' : 'DISQUALIFIED';
    candidateReports.push({
      label: candidate.label,
      rootPath: candidate.rootPath,
      esmPath: candidate.esmPath,
      status,
      disqualifyReasons,
      qualification,
      bench,
    });
  }

  // Cross-check CommonMark (gfm: false) SHA-256 across candidates against baseline
  const baselineReport = candidateReports.find((c) => c.label === 'baseline' && c.bench?.corpora);
  if (cli.bench && baselineReport) {
    for (const c of candidateReports) {
      if (c === baselineReport || !c.bench?.corpora) {
        continue;
      }
      const cmDrifts = [];
      for (const corpus of cli.corpora) {
        const baseCm = baselineReport.bench.corpora[corpus]?.cm;
        const candCm = c.bench.corpora[corpus]?.cm;
        if (baseCm && candCm && (baseCm.sha256 !== candCm.sha256 || baseCm.outputBytes !== candCm.outputBytes)) {
          cmDrifts.push(
            corpus + ': expected ' + baseCm.sha256.slice(0, 12) + ' (' + baseCm.outputBytes + 'B), got '
            + candCm.sha256.slice(0, 12) + ' (' + candCm.outputBytes + 'B)',
          );
        }
      }
      if (cmDrifts.length > 0) {
        c.bench.cmHashOk = false;
        c.disqualifyReasons.push('cm-sha256: ' + cmDrifts.join('; '));
        c.status = 'DISQUALIFIED';
      }
    }
  }

  let commonmarkRef = null;
  if (cli.bench && cli.compareCommonmark) {
    commonmarkRef = spawnBenchWorker([
      '--commonmark-ref',
      '--corpora',
      cli.corpora.join(','),
      '--iters',
      String(cli.iters),
      '--warmup',
      String(cli.warmup),
    ]);
  }

  let markdownItRef = null;
  if (cli.bench && cli.compareMarkdownIt) {
    markdownItRef = spawnBenchWorker([
      '--markdown-it-ref',
      '--corpora',
      cli.corpora.join(','),
      '--iters',
      String(cli.iters),
      '--warmup',
      String(cli.warmup),
    ]);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    nodeVersion: process.version,
    platform: process.platform,
    config: {
      qualify: cli.qualify,
      bench: cli.bench,
      corpora: cli.corpora,
      iters: cli.iters,
      warmup: cli.warmup,
      compareCommonmark: cli.compareCommonmark,
      compareMarkdownIt: cli.compareMarkdownIt,
    },
    candidates: candidateReports,
    commonmarkRef,
    markdownItRef,
  };

  if (cli.jsonOut) {
    const outPath = resolve(cli.jsonOut);
    writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }

  printMarkdownReport(report);
}

if (isMainEntry()) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
