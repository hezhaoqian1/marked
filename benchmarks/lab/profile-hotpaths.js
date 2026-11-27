import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { Lexer, Marked, Parser, getDefaults } from '../../lib/marked.esm.js';
import { CORPUS_SPECS, buildCorpus } from './throughput-bench.js';

const MIB = 1024 * 1024;
const CARRIAGE_RETURN = /\r\n|\r/g;
const DEFAULT_PROFILE_CORPORA = [
  'realistic-1mb',
  'stress-prose-1mb',
  'stress-list-1mb',
  'stress-table-1mb',
  'stress-blockquote-code-1mb',
  'stress-inline-1mb',
];

function freshGfmOptions() {
  return {
    ...getDefaults(),
    gfm: true,
    breaks: false,
    pedantic: false,
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Recursively count token types across block, inline, list, and table AST nodes.
 * @param {unknown[]} tokens
 * @param {Map<string, number>} counts
 * @returns {number}
 */
function countTokens(tokens, counts) {
  let total = 0;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok || typeof tok !== 'object') {
      continue;
    }
    const type = tok.type;
    if (typeof type === 'string') {
      counts.set(type, (counts.get(type) || 0) + 1);
      total++;
    }
    if (Array.isArray(tok.tokens)) {
      total += countTokens(tok.tokens, counts);
    }
    if (Array.isArray(tok.items)) {
      total += countTokens(tok.items, counts);
    }
    if (type === 'table') {
      if (Array.isArray(tok.header)) {
        for (let h = 0; h < tok.header.length; h++) {
          if (Array.isArray(tok.header[h].tokens)) {
            total += countTokens(tok.header[h].tokens, counts);
          }
        }
      }
      if (Array.isArray(tok.rows)) {
        for (let r = 0; r < tok.rows.length; r++) {
          const row = tok.rows[r];
          for (let c = 0; c < row.length; c++) {
            if (Array.isArray(row[c].tokens)) {
              total += countTokens(row[c].tokens, counts);
            }
          }
        }
      }
    }
  }
  return total;
}

function mibs(bytes, ms) {
  return ms > 0 ? (bytes / MIB) / (ms / 1000) : 0;
}

function profileCorpus(spec, iters) {
  let md = buildCorpus(spec.targetBytes, spec.seed, spec.generator);
  const inputBytes = Buffer.byteLength(md, 'utf8');

  // Lightweight 16 KB JIT warmup to keep peak memory small under D1
  const warmSlice = md.slice(0, Math.min(16384, md.length));
  const warmMarked = new Marked(freshGfmOptions());
  warmMarked.parse(warmSlice);
  const warmLexer = new Lexer(freshGfmOptions());
  warmLexer.blockTokens(warmSlice, warmLexer.tokens);
  for (let i = 0; i < warmLexer.inlineQueue.length; i++) {
    const entry = warmLexer.inlineQueue[i];
    warmLexer.state.inRawBlock = false;
    warmLexer.inlineTokens(entry.src, entry.tokens);
  }
  new Parser(freshGfmOptions()).parse(warmLexer.tokens);

  const parseSamples = [];
  const preprocessSamples = [];
  const blockSamples = [];
  const inlineSamples = [];
  const renderSamples = [];

  let inlineQueueEntries = 0;
  let inlineQueueBytes = 0;
  let totalTokens = 0;
  let topHistogram = [];

  const markedInstance = new Marked(freshGfmOptions());

  for (let iter = 0; iter < iters; iter++) {
    // 1. End-to-end Marked.parse(md)
    const tParse0 = performance.now();
    const fullHtml = markedInstance.parse(md);
    const parseMs = performance.now() - tParse0;
    parseSamples.push(parseMs);

    // 2. Staged breakdown via public Lexer + Parser APIs
    const lexer = new Lexer(freshGfmOptions());
    const parser = new Parser(freshGfmOptions());

    const tPre0 = performance.now();
    const normalized = md.replace(CARRIAGE_RETURN, '\n');
    const preprocessMs = performance.now() - tPre0;

    const tBlock0 = performance.now();
    lexer.blockTokens(normalized, lexer.tokens);
    const blockMs = performance.now() - tBlock0;

    let queueBytes = 0;
    const queueLen = lexer.inlineQueue.length;
    if (iter === iters - 1) {
      for (let i = 0; i < queueLen; i++) {
        queueBytes += lexer.inlineQueue[i].src.length;
      }
      inlineQueueEntries = queueLen;
      inlineQueueBytes = queueBytes;
    }

    const tInline0 = performance.now();
    for (let i = 0; i < queueLen; i++) {
      const next = lexer.inlineQueue[i];
      lexer.state.inRawBlock = false;
      lexer.inlineTokens(next.src, next.tokens);
    }
    lexer.inlineQueue = [];
    const inlineMs = performance.now() - tInline0;

    const tRender0 = performance.now();
    const stagedHtml = parser.parse(lexer.tokens);
    const renderMs = performance.now() - tRender0;

    if (stagedHtml !== fullHtml) {
      throw new Error('Staged Lexer+Parser output diverged from Marked.parse for ' + spec.name);
    }

    preprocessSamples.push(preprocessMs);
    blockSamples.push(blockMs);
    inlineSamples.push(inlineMs);
    renderSamples.push(renderMs);

    if (iter === iters - 1) {
      const counts = new Map();
      totalTokens = countTokens(lexer.tokens, counts);
      topHistogram = [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([type, count]) => ({
          type,
          count,
          pct: totalTokens > 0 ? (count * 100) / totalTokens : 0,
        }));
    }
  }

  // Release large corpus string promptly to minimize retained memory
  md = '';

  const parseMs = median(parseSamples);
  const preprocessMs = median(preprocessSamples);
  const blockMs = median(blockSamples);
  const inlineMs = median(inlineSamples);
  const renderMs = median(renderSamples);
  const stagedTotalMs = preprocessMs + blockMs + inlineMs + renderMs;

  return {
    name: spec.name,
    inputBytes,
    iters,
    parseMs,
    parseMiBs: mibs(inputBytes, parseMs),
    stagedTotalMs,
    stages: {
      preprocess: {
        ms: preprocessMs,
        pct: stagedTotalMs > 0 ? (preprocessMs * 100) / stagedTotalMs : 0,
        mibs: mibs(inputBytes, preprocessMs),
      },
      blockTokens: {
        ms: blockMs,
        pct: stagedTotalMs > 0 ? (blockMs * 100) / stagedTotalMs : 0,
        mibs: mibs(inputBytes, blockMs),
      },
      inlineTokens: {
        ms: inlineMs,
        pct: stagedTotalMs > 0 ? (inlineMs * 100) / stagedTotalMs : 0,
        mibs: mibs(inputBytes, inlineMs),
      },
      render: {
        ms: renderMs,
        pct: stagedTotalMs > 0 ? (renderMs * 100) / stagedTotalMs : 0,
        mibs: mibs(inputBytes, renderMs),
      },
    },
    inlineQueueEntries,
    inlineQueueBytes,
    totalTokens,
    tokensPerKiB: totalTokens / (inputBytes / 1024),
    histogram: topHistogram,
  };
}

function fmtStage(stage) {
  return stage.ms.toFixed(1).padStart(6) + 'ms (' + stage.pct.toFixed(0).padStart(2) + '%)';
}

function printReport(results, topN) {
  console.log('Marked Hot-Path Stage Profiler (1 MB = 1,048,576 B)');
  const header = [
    'CORPUS'.padEnd(27),
    'PARSE ms (MB/s)'.padStart(18),
    'BLOCK ms (%)'.padStart(14),
    'INLINE ms (%)'.padStart(14),
    'RENDER ms (%)'.padStart(14),
    'QUEUE'.padStart(7),
    'TOKENS'.padStart(8),
  ].join(' | ');
  console.log('-'.repeat(header.length + 2));
  console.log(header);
  console.log('-'.repeat(header.length + 2));

  for (const r of results) {
    const parseStr = r.parseMs.toFixed(1) + 'ms (' + r.parseMiBs.toFixed(1) + ')';
    const row = [
      r.name.padEnd(27),
      parseStr.padStart(18),
      fmtStage(r.stages.blockTokens).padStart(14),
      fmtStage(r.stages.inlineTokens).padStart(14),
      fmtStage(r.stages.render).padStart(14),
      String(r.inlineQueueEntries).padStart(7),
      String(r.totalTokens).padStart(8),
    ].join(' | ');
    console.log(row);
  }
  console.log('-'.repeat(header.length + 2));

  console.log('\nPer-Stage Effective Throughput (MB/s) & Top Token Types:');
  for (const r of results) {
    console.log(
      '\n  ' + r.name
      + ' | block=' + r.stages.blockTokens.mibs.toFixed(1) + ' MB/s'
      + ' | inline=' + r.stages.inlineTokens.mibs.toFixed(1) + ' MB/s'
      + ' | render=' + r.stages.render.mibs.toFixed(1) + ' MB/s'
      + ' | density=' + r.tokensPerKiB.toFixed(1) + ' tok/KiB',
    );
    const slice = r.histogram.slice(0, topN);
    const summary = slice
      .map((h) => h.type + '=' + h.count + ' (' + h.pct.toFixed(1) + '%)')
      .join(', ');
    console.log('    tokens: ' + summary);
  }
}

function parseCliArgs(argv) {
  const args = {
    json: false,
    only: null,
    all: false,
    iters: 1,
    top: 8,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') {
      args.json = true;
    } else if (a === '--all') {
      args.all = true;
    } else if (a === '--only' && i + 1 < argv.length) {
      args.only = argv[++i];
    } else if (a === '--iters' && i + 1 < argv.length) {
      args.iters = Math.max(1, Number(argv[++i]));
    } else if (a === '--top' && i + 1 < argv.length) {
      args.top = Math.max(1, Number(argv[++i]));
    }
  }
  return args;
}

export function runProfiler(cli = {}) {
  let specs = cli.all
    ? CORPUS_SPECS
    : CORPUS_SPECS.filter((s) => DEFAULT_PROFILE_CORPORA.includes(s.name));

  if (cli.only) {
    specs = CORPUS_SPECS.filter((s) => s.name.includes(cli.only));
  }

  const iters = cli.iters ?? 1;
  const results = [];
  for (const spec of specs) {
    results.push(profileCorpus(spec, iters));
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cli = parseCliArgs(process.argv.slice(2));
  const results = runProfiler(cli);
  if (cli.json) {
    console.log(JSON.stringify({ results }, null, 2));
  } else {
    printReport(results, cli.top);
  }
}
