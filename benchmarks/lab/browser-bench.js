import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { CORPUS_SPECS, buildCorpus } from './throughput-bench.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../..');
const REPO_LIB_ESM = resolve(REPO_ROOT, 'lib/marked.esm.js');
const GOLDEN_HASHES_PATH = resolve(__dirname, 'golden-hashes.json');

const DEFAULT_CORPORA = ['realistic-1mb', 'realistic-5mb', 'realistic-10mb'];
const SPEC_MAP = new Map(CORPUS_SPECS.map((s) => [s.name, s]));

const activeCleanup = {
  child: null,
  tempDir: null,
  server: null,
};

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

function parseIntArg(flag, raw, min) {
  const val = Number(raw);
  if (!Number.isInteger(val) || val < min) {
    throw new Error('Invalid value for ' + flag + ': "' + raw + '" (expected integer >= ' + min + ')');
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

function detectChromeExecutable(explicitPath) {
  if (explicitPath) {
    return resolve(explicitPath);
  }
  const localAppData = process.env.LOCALAPPDATA || '';
  const candidates = process.platform === 'win32'
    ? [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      localAppData ? join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    ]
    : process.platform === 'darwin'
      ? [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      ]
      : [
        '/usr/bin/google-chrome',
        '/usr/bin/google-chrome-stable',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
      ];

  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function printHelp() {
  console.log([
    'Usage: node benchmarks/lab/browser-bench.js [options]',
    '',
    'Options:',
    '  --candidates label1=path1,label2=path2,...  Candidate repo/worktree paths (default: baseline=.)',
    '  --corpora c1,c2,...                         Corpora list (default: realistic-1mb,realistic-5mb,realistic-10mb)',
    '  --iters <N>                                 Measured iterations per corpus (default: 3, integer >= 1)',
    '  --warmup <N>                                Warmup iterations per corpus (default: 1, integer >= 0)',
    '  --compare-commonmark                        Include commonmark.js reference run (default: true)',
    '  --no-compare-commonmark                     Skip commonmark.js reference run',
    '  --compare-markdown-it                       Include markdown-it reference run (default: true)',
    '  --no-compare-markdown-it                    Skip markdown-it reference run',
    '  --chrome <path>                             Explicit Chromium/Chrome/Edge executable path',
    '  --timeout <sec>                             Per-browser-run timeout in seconds (default: 300)',
    '  --json <outPath>                            Write full JSON report to file',
    '  --self-test                                 Run tiny 1 KB Chromium round-trip smoke check (<2s)',
    '  --dry-run                                   Validate Chrome, candidates & corpora without launching browser',
    '  --help, -h                                  Show this help message',
  ].join('\n'));
}

function parseCliArgs(argv) {
  const args = {
    candidates: null,
    corpora: DEFAULT_CORPORA,
    iters: 3,
    warmup: 1,
    compareCommonmark: true,
    compareMarkdownIt: true,
    chromePath: null,
    timeoutSec: 300,
    jsonOut: null,
    selfTest: false,
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      args.help = true;
    } else if (a === '--dry-run') {
      args.dryRun = true;
    } else if (a === '--self-test') {
      args.selfTest = true;
    } else if (a === '--compare-commonmark') {
      args.compareCommonmark = true;
    } else if (a === '--no-compare-commonmark') {
      args.compareCommonmark = false;
    } else if (a === '--compare-markdown-it') {
      args.compareMarkdownIt = true;
    } else if (a === '--no-compare-markdown-it') {
      args.compareMarkdownIt = false;
    } else if (a === '--candidates' && i + 1 < argv.length) {
      args.candidates = parseCandidates(argv[++i]);
    } else if (a === '--corpora' && i + 1 < argv.length) {
      args.corpora = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    } else if (a === '--iters' && i + 1 < argv.length) {
      args.iters = parseIntArg('--iters', argv[++i], 1);
    } else if (a === '--warmup' && i + 1 < argv.length) {
      args.warmup = parseIntArg('--warmup', argv[++i], 0);
    } else if (a === '--timeout' && i + 1 < argv.length) {
      args.timeoutSec = parseIntArg('--timeout', argv[++i], 5);
    } else if (a === '--chrome' && i + 1 < argv.length) {
      args.chromePath = argv[++i];
    } else if (a === '--json' && i + 1 < argv.length) {
      args.jsonOut = argv[++i];
    } else {
      throw new Error('Unknown argument: ' + a);
    }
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

async function bundleBrowserEsm(entrySource) {
  const result = await esbuild.build({
    stdin: {
      contents: entrySource,
      resolveDir: REPO_ROOT,
      loader: 'js',
    },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    write: false,
    logLevel: 'silent',
  });
  return result.outputFiles[0].text;
}

function killBrowserTree(child) {
  if (!child || child.exitCode !== null) {
    return;
  }
  if (process.platform === 'win32' && child.pid) {
    // Run taskkill /T FIRST while parent PID is still alive so Windows walks and
    // synchronously terminates Chrome's entire renderer/utility/GPU process tree.
    try {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        timeout: 5000,
      });
    } catch {
      // Fall through to child.kill fallback below
    }
  }
  if (child.exitCode === null) {
    try {
      child.kill('SIGKILL');
    } catch {
      // Ignore already-exited process
    }
  }
}

function cleanupTempDir(dir) {
  if (!dir) {
    return;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      // Brief retry on transient Windows file locks after Chrome exit
    }
  }
}

function registerSignalHandlers() {
  const handleSignal = (signal) => {
    killBrowserTree(activeCleanup.child);
    activeCleanup.child = null;
    if (activeCleanup.server) {
      try {
        activeCleanup.server.closeAllConnections?.();
        activeCleanup.server.close();
      } catch {
        // Ignore close error on exit
      }
      activeCleanup.server = null;
    }
    cleanupTempDir(activeCleanup.tempDir);
    activeCleanup.tempDir = null;
    process.exitCode = signal === 'SIGINT' ? 130 : 143;
    throw new Error('Aborted by ' + signal);
  };
  process.once('SIGINT', () => handleSignal('SIGINT'));
  process.once('SIGTERM', () => handleSignal('SIGTERM'));
}

function buildHarnessHtml() {
  return [
    '<!doctype html>',
    '<html><head><meta charset="utf-8"><title>Marked Browser Bench</title></head>',
    '<body><pre id="status">running</pre>',
    '<script type="module">',
    'const MIB = 1024 * 1024;',
    'const params = new URLSearchParams(location.search);',
    'const token = params.get("token") || "";',
    'const engine = params.get("engine") || "marked";',
    'const corpora = (params.get("corpora") || "").split(",").filter(Boolean);',
    'const iters = Number(params.get("iters") || "1");',
    'const warmup = Number(params.get("warmup") || "1");',
    'const selfTest = params.get("selftest") === "1";',
    'const encoder = new TextEncoder();',
    '',
    'function maybeGc() {',
    '  if (typeof window.gc === "function") {',
    '    window.gc();',
    '  }',
    '}',
    '',
    'function readHeapBytes() {',
    '  return performance.memory ? performance.memory.usedJSHeapSize : null;',
    '}',
    '',
    'function median(values) {',
    '  const sorted = [...values].sort((a, b) => a - b);',
    '  const mid = Math.floor(sorted.length / 2);',
    '  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;',
    '}',
    '',
    'async function hashAndSize(str) {',
    '  const bytes = encoder.encode(str);',
    '  const buf = await crypto.subtle.digest("SHA-256", bytes);',
    '  const view = new Uint8Array(buf);',
    '  let hex = "";',
    '  for (let i = 0; i < view.length; i++) {',
    '    hex += view[i].toString(16).padStart(2, "0");',
    '  }',
    '  return { sha256: hex, outputBytes: bytes.byteLength };',
    '}',
    '',
    'async function timeRenderSeries(renderFn, md, inputMiB) {',
    '  let out = "";',
    '  for (let w = 0; w < warmup; w++) {',
    '    out = renderFn(md);',
    '  }',
    '  const warmupInfo = out ? await hashAndSize(out) : null;',
    '  const warmupSha256 = warmupInfo ? warmupInfo.sha256 : null;',
    '  out = "";',
    '  maybeGc();',
    '',
    '  const times = [];',
    '  const heapDeltas = [];',
    '  let peakHeapUsedMiB = 0;',
    '  let finalSha256 = null;',
    '  let finalOutputBytes = 0;',
    '',
    '  for (let i = 0; i < iters; i++) {',
    '    maybeGc();',
    '    const heapBefore = readHeapBytes();',
    '    const t0 = performance.now();',
    '    let html = renderFn(md);',
    '    const dt = performance.now() - t0;',
    '    const heapAfter = readHeapBytes();',
    '    times.push(dt);',
    '    if (heapBefore !== null && heapAfter !== null) {',
    '      heapDeltas.push((heapAfter - heapBefore) / MIB);',
    '      const heapMiB = heapAfter / MIB;',
    '      if (heapMiB > peakHeapUsedMiB) {',
    '        peakHeapUsedMiB = heapMiB;',
    '      }',
    '    }',
    '    if (i === iters - 1) {',
    '      const info = await hashAndSize(html);',
    '      finalSha256 = info.sha256;',
    '      finalOutputBytes = info.outputBytes;',
    '    }',
    '    html = "";',
    '  }',
    '',
    '  const medianMs = median(times);',
    '  return {',
    '    warmupSha256,',
    '    sha256: finalSha256,',
    '    outputBytes: finalOutputBytes,',
    '    minMs: Math.min(...times),',
    '    medianMs,',
    '    maxMs: Math.max(...times),',
    '    mibs: inputMiB / (Math.max(medianMs, 0.001) / 1000),',
    '    heapDeltaMiB: heapDeltas.length > 0 ? median(heapDeltas) : null,',
    '    peakHeapUsedMiB: heapDeltas.length > 0 ? peakHeapUsedMiB : null,',
    '  };',
    '}',
    '',
    'async function postResult(payload) {',
    '  await fetch("/result?token=" + encodeURIComponent(token), {',
    '    method: "POST",',
    '    headers: { "content-type": "application/json" },',
    '    body: JSON.stringify(payload),',
    '  });',
    '}',
    '',
    'async function run() {',
    '  const meta = {',
    '    userAgent: navigator.userAgent,',
    '    gcEnabled: typeof window.gc === "function",',
    '    preciseMemory: Boolean(performance.memory),',
    '    subtleCrypto: Boolean(globalThis.crypto && globalThis.crypto.subtle),',
    '  };',
    '',
    '  if (selfTest) {',
    '    const { Marked } = await import("/bundles/marked.esm.js");',
    '    const m = new Marked({ gfm: true, breaks: false, pedantic: false });',
    '    const res = await fetch("/corpus/__selftest__");',
    '    const md = await res.text();',
    '    const html = m.parse(md);',
    '    const info = await hashAndSize(html);',
    '    maybeGc();',
    '    await postResult({ ok: true, selfTest: true, meta, html, ...info });',
    '    return;',
    '  }',
    '',
    '  const corporaResults = {};',
    '  let overallPeakHeapMiB = 0;',
    '',
    '  if (engine === "commonmark") {',
    '    const { Parser, HtmlRenderer } = await import("/bundles/commonmark.esm.js");',
    '    const parser = new Parser();',
    '    const writer = new HtmlRenderer();',
    '    const renderFn = (text) => writer.render(parser.parse(text));',
    '    for (const name of corpora) {',
    '      const resp = await fetch("/corpus/" + encodeURIComponent(name));',
    '      let md = await resp.text();',
    '      const inputBytes = encoder.encode(md).byteLength;',
    '      const stats = await timeRenderSeries(renderFn, md, inputBytes / MIB);',
    '      if (stats.peakHeapUsedMiB !== null && stats.peakHeapUsedMiB > overallPeakHeapMiB) {',
    '        overallPeakHeapMiB = stats.peakHeapUsedMiB;',
    '      }',
    '      corporaResults[name] = { inputBytes, ...stats };',
    '      md = "";',
    '      maybeGc();',
    '    }',
    '    await postResult({ ok: true, engine, meta, peakHeapUsedMiB: overallPeakHeapMiB, corpora: corporaResults });',
    '    return;',
    '  }',
    '',
    '  if (engine === "markdown-it") {',
    '    const { default: MarkdownIt } = await import("/bundles/markdown-it.esm.js");',
    '    const mdItGfm = new MarkdownIt({ html: true, linkify: true });',
    '    const mdItCm = new MarkdownIt("commonmark");',
    '    for (const name of corpora) {',
    '      const resp = await fetch("/corpus/" + encodeURIComponent(name));',
    '      let md = await resp.text();',
    '      const inputBytes = encoder.encode(md).byteLength;',
    '      const gfm = await timeRenderSeries((t) => mdItGfm.render(t), md, inputBytes / MIB);',
    '      maybeGc();',
    '      const cm = await timeRenderSeries((t) => mdItCm.render(t), md, inputBytes / MIB);',
    '      overallPeakHeapMiB = Math.max(overallPeakHeapMiB, gfm.peakHeapUsedMiB || 0, cm.peakHeapUsedMiB || 0);',
    '      corporaResults[name] = { inputBytes, gfm, cm };',
    '      md = "";',
    '      maybeGc();',
    '    }',
    '    await postResult({ ok: true, engine, meta, peakHeapUsedMiB: overallPeakHeapMiB, corpora: corporaResults });',
    '    return;',
    '  }',
    '',
    '  const { Marked } = await import("/bundles/marked.esm.js");',
    '  const markedGfm = new Marked({ gfm: true, breaks: false, pedantic: false });',
    '  const markedCm = new Marked({ gfm: false, breaks: false, pedantic: false });',
    '  for (const name of corpora) {',
    '    const resp = await fetch("/corpus/" + encodeURIComponent(name));',
    '    let md = await resp.text();',
    '    const inputBytes = encoder.encode(md).byteLength;',
    '    const gfm = await timeRenderSeries((t) => markedGfm.parse(t), md, inputBytes / MIB);',
    '    maybeGc();',
    '    const cm = await timeRenderSeries((t) => markedCm.parse(t), md, inputBytes / MIB);',
    '    overallPeakHeapMiB = Math.max(overallPeakHeapMiB, gfm.peakHeapUsedMiB || 0, cm.peakHeapUsedMiB || 0);',
    '    corporaResults[name] = { inputBytes, gfm, cm };',
    '    md = "";',
    '    maybeGc();',
    '  }',
    '  await postResult({ ok: true, engine, meta, peakHeapUsedMiB: overallPeakHeapMiB, corpora: corporaResults });',
    '}',
    '',
    'run().catch((err) => postResult({ ok: false, error: String(err && err.stack ? err.stack : err) }));',
    '</script></body></html>',
  ].join('\n');
}

function runBrowserSession(options) {
  const {
    chromePath,
    engine,
    bundleCode,
    corpora,
    iters,
    warmup,
    timeoutSec,
    selfTest = false,
  } = options;

  const runToken = randomBytes(16).toString('hex');
  const htmlPage = buildHarnessHtml();
  const tempDir = mkdtempSync(join(tmpdir(), 'marked-browser-bench-'));
  activeCleanup.tempDir = tempDir;

  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    let timer = null;
    let child = null;

    const finish = (err, value) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      killBrowserTree(child);
      activeCleanup.child = null;
      server.closeAllConnections?.();
      server.close(() => {
        activeCleanup.server = null;
        cleanupTempDir(tempDir);
        activeCleanup.tempDir = null;
        if (err) {
          rejectPromise(err);
        } else {
          resolvePromise(value);
        }
      });
    };

    const server = createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');

      if (req.method === 'GET' && url.pathname === '/run') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', connection: 'close' });
        res.end(htmlPage);
        return;
      }

      if (req.method === 'GET' && url.pathname.startsWith('/bundles/')) {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', connection: 'close' });
        res.end(bundleCode);
        return;
      }

      if (req.method === 'GET' && url.pathname.startsWith('/corpus/')) {
        const name = decodeURIComponent(url.pathname.slice('/corpus/'.length));
        if (name === '__selftest__') {
          res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' });
          res.end('# Hello\n\n**world** *test* `code` [a](https://example.com)\n');
          return;
        }
        const spec = SPEC_MAP.get(name);
        if (!spec) {
          res.writeHead(404, { connection: 'close' });
          res.end('Unknown corpus: ' + name);
          return;
        }
        // Generate on demand without retaining in Node memory across corpora
        const md = buildCorpus(spec.targetBytes, spec.seed, spec.generator);
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' });
        res.end(md);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/result') {
        if (url.searchParams.get('token') !== runToken) {
          res.writeHead(403, { connection: 'close' });
          res.end('Forbidden');
          return;
        }
        const chunks = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => {
          res.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
          res.end('{"received":true}');
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (!parsed.ok) {
              finish(new Error('Browser harness error: ' + (parsed.error || 'unknown')));
            } else {
              finish(null, parsed);
            }
          } catch(err) {
            finish(err instanceof Error ? err : new Error(String(err)));
          }
        });
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    activeCleanup.server = server;

    server.on('error', (err) => finish(err));

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const query = new URLSearchParams({
        token: runToken,
        engine,
        corpora: corpora.join(','),
        iters: String(iters),
        warmup: String(warmup),
        selftest: selfTest ? '1' : '0',
      });
      const runUrl = 'http://127.0.0.1:' + port + '/run?' + query.toString();

      const chromeArgs = [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-sync',
        '--metrics-recording-only',
        '--mute-audio',
        '--enable-precise-memory-info',
        '--js-flags=--expose-gc',
        '--user-data-dir=' + tempDir,
        runUrl,
      ];

      child = spawn(chromePath, chromeArgs, {
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      activeCleanup.child = child;

      let stderrTail = '';
      child.stderr.on('data', (chunk) => {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000);
      });

      child.on('error', (err) => finish(new Error('Failed to launch Chromium: ' + err.message)));
      child.on('exit', (code) => {
        if (!settled) {
          finish(new Error('Chromium exited before posting result (code=' + code + '): ' + stderrTail.trim()));
        }
      });

      timer = setTimeout(() => {
        finish(new Error('Chromium benchmark timed out after ' + timeoutSec + 's'));
      }, timeoutSec * 1000);
    });
  });
}

function fmtSigned(val) {
  if (val === null || val === undefined) {
    return 'N/A';
  }
  return (val >= 0 ? '+' : '') + val.toFixed(1);
}

function fmtPeak(val) {
  if (val === null || val === undefined) {
    return 'N/A';
  }
  return val.toFixed(1);
}

function printMarkdownReport(report) {
  console.log('\n## D7 Headless Chromium Browser Throughput & Memory Benchmark\n');
  console.log('- Chromium: `' + (report.browserMeta?.userAgent || 'unknown') + '`');
  console.log('- Telemetry: `window.gc=' + Boolean(report.browserMeta?.gcEnabled)
    + '`, `performance.memory=' + Boolean(report.browserMeta?.preciseMemory)
    + '`, `crypto.subtle=' + Boolean(report.browserMeta?.subtleCrypto) + '`');
  console.log('- Corpora: `' + report.config.corpora.join(', ') + '` (`iters=' + report.config.iters + '`, `warmup=' + report.config.warmup + '`)');
  console.log('- Fresh isolated headless Chromium process per candidate & reference engine (strictly sequential, D1-safe)\n');

  console.log('### 1. Browser Hash Verification & Qualification\n');
  console.log('| Candidate | Status | Golden GFM SHA-256 | Baseline CM SHA-256 | Notes |');
  console.log('|---|---|---|---|---|');
  for (const c of report.candidates) {
    const gfmOk = c.bench ? (c.bench.goldenHashOk ? 'PASS' : 'FAIL') : 'N/A';
    const cmOk = c.bench ? (c.bench.cmHashOk ? 'PASS' : 'FAIL') : 'N/A';
    const notes = c.disqualifyReasons.length > 0 ? c.disqualifyReasons.join('; ') : 'All SHA-256 hashes verified';
    console.log('| ' + [c.label, '**' + c.status + '**', gfmOk, cmOk, notes].join(' | ') + ' |');
  }

  const baselineEntry = report.candidates.find((c) => c.label === 'baseline' && c.bench?.corpora) || report.candidates[0];
  const cmRef = report.commonmarkRef;
  const mdItRef = report.markdownItRef;

  console.log('\n### 2. Browser Throughput & JS Heap Comparison (1 MB = 1,048,576 B)\n');
  for (const corpus of report.config.corpora) {
    console.log('#### Corpus: `' + corpus + '`\n');
    console.log('| Candidate | Status | GFM med / MB/s | CM med / MB/s | vs commonmark.js (GFM/CM) | vs markdown-it (GFM/CM) | vs Baseline (GFM/CM) | JS Heap Δ GFM/CM (MiB) | Peak JS Heap (MiB) |');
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
      const peakVal = (stats.gfm.peakHeapUsedMiB !== null || stats.cm.peakHeapUsedMiB !== null)
        ? Math.max(stats.gfm.peakHeapUsedMiB || 0, stats.cm.peakHeapUsedMiB || 0)
        : null;
      console.log('| ' + [
        c.label,
        c.status,
        gfmCell,
        cmCell,
        vsCm,
        vsMdIt,
        vsBase,
        heapCell,
        fmtPeak(peakVal),
      ].join(' | ') + ' |');
    }

    if (cmRefStats) {
      const cmRefCell = cmRefStats.medianMs.toFixed(1) + 'ms / **' + cmRefStats.mibs.toFixed(2) + '**';
      const vsMdItRef = mdItStats ? '— / ' + (cmRefStats.mibs / mdItStats.cm.mibs).toFixed(2) + 'x' : 'N/A';
      console.log('| ' + [
        'commonmark.js (ref)',
        'REFERENCE',
        '—',
        cmRefCell,
        '— / 1.00x',
        vsMdItRef,
        '—',
        '— / ' + fmtSigned(cmRefStats.heapDeltaMiB),
        fmtPeak(cmRefStats.peakHeapUsedMiB),
      ].join(' | ') + ' |');
    }

    if (mdItStats) {
      const gfmRefCell = mdItStats.gfm.medianMs.toFixed(1) + 'ms / **' + mdItStats.gfm.mibs.toFixed(2) + '**';
      const cmRefCell = mdItStats.cm.medianMs.toFixed(1) + 'ms / **' + mdItStats.cm.mibs.toFixed(2) + '**';
      const vsCmRef = cmRefStats
        ? (mdItStats.gfm.mibs / cmRefStats.mibs).toFixed(2) + 'x / ' + (mdItStats.cm.mibs / cmRefStats.mibs).toFixed(2) + 'x'
        : 'N/A';
      const heapCell = fmtSigned(mdItStats.gfm.heapDeltaMiB) + ' / ' + fmtSigned(mdItStats.cm.heapDeltaMiB);
      const peakVal = (mdItStats.gfm.peakHeapUsedMiB !== null || mdItStats.cm.peakHeapUsedMiB !== null)
        ? Math.max(mdItStats.gfm.peakHeapUsedMiB || 0, mdItStats.cm.peakHeapUsedMiB || 0)
        : null;
      console.log('| ' + [
        'markdown-it (ref)',
        'REFERENCE',
        gfmRefCell,
        cmRefCell,
        vsCmRef,
        '1.00x / 1.00x',
        '—',
        heapCell,
        fmtPeak(peakVal),
      ].join(' | ') + ' |');
    }
    console.log('');
  }
}

async function runDryRun(cli, chromePath) {
  const unknown = cli.corpora.filter((c) => !SPEC_MAP.has(c));
  if (unknown.length > 0) {
    throw new Error('Unknown corpora: ' + unknown.join(', '));
  }
  console.log('Browser Bench Dry Run (no Chromium launched):');
  console.log('  Chrome: ' + (chromePath || 'NOT FOUND') + ' [' + (chromePath && existsSync(chromePath) ? 'FOUND' : 'MISSING') + ']');
  console.log(
    '  Compare: commonmark=' + cli.compareCommonmark
    + ', markdown-it=' + cli.compareMarkdownIt,
  );
  console.log('  Corpora: ' + cli.corpora.join(', ') + ' (iters=' + cli.iters + ', warmup=' + cli.warmup + ', timeout=' + cli.timeoutSec + 's)');
  console.log('  Golden hashes: ' + GOLDEN_HASHES_PATH + ' (exists=' + existsSync(GOLDEN_HASHES_PATH) + ')');
  console.log('  Candidates (' + cli.candidates.length + '):');
  let missing = chromePath && existsSync(chromePath) ? 0 : 1;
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

  const chromePath = detectChromeExecutable(cli.chromePath);

  if (cli.dryRun) {
    await runDryRun(cli, chromePath);
    return;
  }

  if (!chromePath || !existsSync(chromePath)) {
    throw new Error('Chromium/Chrome executable not found. Pass --chrome <path>.');
  }

  registerSignalHandlers();

  if (cli.selfTest) {
    const esmPath = cli.candidates[0].esmPath;
    if (!existsSync(esmPath)) {
      throw new Error('Missing bundle for self-test: ' + esmPath);
    }
    const bundleCode = readFileSync(esmPath, 'utf8');
    const cmBundle = await bundleBrowserEsm("export { Parser, HtmlRenderer } from 'commonmark';");
    const mdItBundle = await bundleBrowserEsm("import MarkdownIt from 'markdown-it'; export default MarkdownIt;");
    const res = await runBrowserSession({
      chromePath,
      engine: 'marked',
      bundleCode,
      corpora: [],
      iters: 1,
      warmup: 0,
      timeoutSec: Math.min(cli.timeoutSec, 30),
      selfTest: true,
    });
    const expectedHtml = '<h1>Hello</h1>\n<p><strong>world</strong> <em>test</em> <code>code</code> <a href="https://example.com">a</a></p>\n';
    if (res.html !== expectedHtml) {
      throw new Error('Self-test HTML mismatch: got ' + JSON.stringify(res.html));
    }
    console.log('Browser Self-Test PASSED:');
    console.log('  User-Agent: ' + res.meta.userAgent);
    console.log('  window.gc: ' + res.meta.gcEnabled + ' | performance.memory: ' + res.meta.preciseMemory + ' | crypto.subtle: ' + res.meta.subtleCrypto);
    console.log('  SHA-256: ' + res.sha256 + ' (' + res.outputBytes + ' B)');
    console.log('  Ref bundles (in-memory esbuild): commonmark=' + cmBundle.length + ' B, markdown-it=' + mdItBundle.length + ' B');
    return;
  }

  const unknownCorpora = cli.corpora.filter((c) => !SPEC_MAP.has(c));
  if (unknownCorpora.length > 0) {
    throw new Error('Unknown corpora: ' + unknownCorpora.join(', '));
  }

  const golden = existsSync(GOLDEN_HASHES_PATH)
    ? JSON.parse(readFileSync(GOLDEN_HASHES_PATH, 'utf8'))
    : null;

  const candidateReports = [];
  let browserMeta = null;

  for (const candidate of cli.candidates) {
    if (!existsSync(candidate.esmPath)) {
      candidateReports.push({
        label: candidate.label,
        rootPath: candidate.rootPath,
        esmPath: candidate.esmPath,
        status: 'DISQUALIFIED',
        disqualifyReasons: ['Missing compiled bundle: ' + candidate.esmPath],
        bench: null,
      });
      continue;
    }

    const disqualifyReasons = [];
    let bench = null;

    try {
      const bundleCode = readFileSync(candidate.esmPath, 'utf8');
      const raw = await runBrowserSession({
        chromePath,
        engine: 'marked',
        bundleCode,
        corpora: cli.corpora,
        iters: cli.iters,
        warmup: cli.warmup,
        timeoutSec: cli.timeoutSec,
      });
      if (!browserMeta && raw.meta) {
        browserMeta = raw.meta;
      }

      const hashMismatches = [];
      for (const name of cli.corpora) {
        const entry = raw.corpora[name];
        const expected = golden?.corpora?.[name];
        if (!entry) {
          hashMismatches.push(name + ': missing browser result');
          continue;
        }
        if (entry.gfm.warmupSha256 !== null && entry.gfm.warmupSha256 !== entry.gfm.sha256) {
          hashMismatches.push(name + ' (gfm): non-deterministic browser output across iterations');
        }
        if (entry.cm.warmupSha256 !== null && entry.cm.warmupSha256 !== entry.cm.sha256) {
          hashMismatches.push(name + ' (cm): non-deterministic browser output across iterations');
        }
        if (!expected) {
          hashMismatches.push(name + ': missing golden hash in golden-hashes.json');
        } else if (expected.sha256 !== entry.gfm.sha256 || expected.outputBytes !== entry.gfm.outputBytes) {
          hashMismatches.push(
            name + ': expected ' + expected.sha256.slice(0, 12) + ' (' + expected.outputBytes + 'B), got '
            + entry.gfm.sha256.slice(0, 12) + ' (' + entry.gfm.outputBytes + 'B)',
          );
        }
      }

      bench = {
        meta: raw.meta,
        goldenHashOk: hashMismatches.length === 0,
        cmHashOk: true,
        hashMismatches,
        peakHeapUsedMiB: raw.peakHeapUsedMiB,
        corpora: raw.corpora,
      };
      if (!bench.goldenHashOk) {
        disqualifyReasons.push('golden-sha256: ' + hashMismatches.join('; '));
      }
    } catch(err) {
      disqualifyReasons.push('browser-bench-error: ' + (err instanceof Error ? err.message : String(err)));
    }

    candidateReports.push({
      label: candidate.label,
      rootPath: candidate.rootPath,
      esmPath: candidate.esmPath,
      status: disqualifyReasons.length === 0 ? 'QUALIFIED' : 'DISQUALIFIED',
      disqualifyReasons,
      bench,
    });
  }

  // Cross-check CommonMark (gfm: false) SHA-256 across candidates against baseline
  const baselineReport = candidateReports.find((c) => c.label === 'baseline' && c.bench?.corpora);
  if (baselineReport) {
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
  if (cli.compareCommonmark) {
    const cmBundle = await bundleBrowserEsm("export { Parser, HtmlRenderer } from 'commonmark';");
    commonmarkRef = await runBrowserSession({
      chromePath,
      engine: 'commonmark',
      bundleCode: cmBundle,
      corpora: cli.corpora,
      iters: cli.iters,
      warmup: cli.warmup,
      timeoutSec: cli.timeoutSec,
    });
    if (!browserMeta && commonmarkRef.meta) {
      browserMeta = commonmarkRef.meta;
    }
  }

  let markdownItRef = null;
  if (cli.compareMarkdownIt) {
    const mdItBundle = await bundleBrowserEsm("import MarkdownIt from 'markdown-it'; export default MarkdownIt;");
    markdownItRef = await runBrowserSession({
      chromePath,
      engine: 'markdown-it',
      bundleCode: mdItBundle,
      corpora: cli.corpora,
      iters: cli.iters,
      warmup: cli.warmup,
      timeoutSec: cli.timeoutSec,
    });
    if (!browserMeta && markdownItRef.meta) {
      browserMeta = markdownItRef.meta;
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    nodeVersion: process.version,
    platform: process.platform,
    browserMeta,
    config: {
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
