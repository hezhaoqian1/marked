import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Marked } from '../../lib/marked.esm.js';

const MIB = 1024 * 1024;
const GFM_OPTIONS = { gfm: true, breaks: false, pedantic: false };
const GENERATOR_VERSION = '1.0.0';

/**
 * Deterministic 32-bit PRNG (Mulberry32).
 * @param {number} seed
 * @returns {() => number}
 */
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
  'markdown', 'compiler', 'lexer', 'parser', 'token', 'stream', 'benchmark',
  'throughput', 'latency', 'memory', 'buffer', 'string', 'pattern', 'syntax',
  'document', 'section', 'paragraph', 'heading', 'blockquote', 'table',
  'alignment', 'emphasis', 'strong', 'codespan', 'autolink', 'reference',
  'protocol', 'runtime', 'engine', 'pipeline', 'cache', 'index', 'cursor',
  'boundary', 'unicode', 'escape', 'entity', 'delimiter', 'flanking', 'nested',
  'container', 'renderer', 'output', 'standard', 'extension', 'hook', 'schema',
  'vector', 'linear', 'scaling', 'deterministic', 'snapshot', 'checksum', 'digest',
];

function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

function makeSentence(rng, wordCount) {
  const out = [];
  for (let i = 0; i < wordCount; i++) {
    let w = pick(rng, WORDS);
    if (i === 0) {
      w = w[0].toUpperCase() + w.slice(1);
    }
    out.push(w);
  }
  return out.join(' ') + '.';
}

function makeProseParagraph(rng, idx) {
  const sentences = 3 + Math.floor(rng() * 4);
  const parts = [];
  for (let i = 0; i < sentences; i++) {
    let s = makeSentence(rng, 10 + Math.floor(rng() * 12));
    if (i === 1 && idx % 3 === 0) {
      s += ' See `token_' + (idx % 97) + '` &amp; note &#8212; *fast* **path**.';
    } else if (i === 2 && idx % 4 === 0) {
      s += ' Reference: [spec ' + idx + '](https://example.com/docs/' + (idx % 200) + ' "Section ' + idx + '").';
    }
    parts.push(s);
  }
  return parts.join(' ');
}

function makeTableBlock(rng, idx) {
  const cols = 4 + (idx % 4);
  const rows = 5 + (idx % 6);
  const aligns = ['---', ':---', ':---:', '---:'];
  const header = [];
  const delim = [];
  for (let c = 0; c < cols; c++) {
    header.push('Col ' + (c + 1) + ' (' + pick(rng, WORDS) + ')');
    delim.push(aligns[(idx + c) % aligns.length]);
  }
  const lines = [
    '| ' + header.join(' | ') + ' |',
    '| ' + delim.join(' | ') + ' |',
  ];
  for (let r = 0; r < rows; r++) {
    const cells = [];
    for (let c = 0; c < cols; c++) {
      const kind = (idx + r + c) % 5;
      if (kind === 0) {
        cells.push('`' + pick(rng, WORDS) + '_' + r + '`');
      } else if (kind === 1) {
        cells.push('**' + pick(rng, WORDS) + '** ' + (r * 10 + c));
      } else if (kind === 2) {
        cells.push('[item ' + r + '](https://example.com/t/' + r + '/' + c + ')');
      } else if (kind === 3) {
        cells.push(pick(rng, WORDS) + ' \\| ' + pick(rng, WORDS));
      } else {
        cells.push('*' + pick(rng, WORDS) + '* ' + pick(rng, WORDS));
      }
    }
    lines.push('| ' + cells.join(' | ') + ' |');
  }
  return lines.join('\n');
}

function makeListBlock(rng, idx) {
  const items = 4 + (idx % 5);
  const ordered = idx % 3 === 0;
  const task = !ordered && idx % 3 === 1;
  const loose = idx % 4 === 0;
  const lines = [];
  for (let i = 0; i < items; i++) {
    const prefix = ordered
      ? (i + 1) + '. '
      : task
        ? (i % 2 === 0 ? '- [x] ' : '- [ ] ')
        : '- ';
    lines.push(prefix + makeSentence(rng, 8 + Math.floor(rng() * 8)));
    if (i % 2 === 1) {
      lines.push('  - Nested `' + pick(rng, WORDS) + '` with *' + pick(rng, WORDS) + '* and **' + pick(rng, WORDS) + '**.');
      if (i % 4 === 1) {
        lines.push('    - Deep child ' + makeSentence(rng, 6));
      }
    }
    if (loose) {
      lines.push('');
    }
  }
  return lines.join('\n').trimEnd();
}

function makeCodeAndQuoteBlock(rng, idx) {
  const langs = ['js', 'ts', 'json', 'rust', 'bash'];
  const lang = langs[idx % langs.length];
  const fence = idx % 3 === 0 ? '~~~' : '```';
  const quoteLines = [
    '> ' + makeSentence(rng, 11),
    '>',
    '> > Nested note on **' + pick(rng, WORDS) + '** and `' + pick(rng, WORDS) + '`.',
    '> > ' + makeSentence(rng, 9),
  ];
  const codeLines = [
    fence + lang,
    'export function process_' + idx + '(input) {',
    '  const items = input.split("\\n");',
    '  let total = 0;',
    '  for (let i = 0; i < items.length; i++) {',
    '    total += items[i].length; // ' + pick(rng, WORDS) + ' ' + pick(rng, WORDS),
    '  }',
    '  return total;',
    '}',
    fence,
  ];
  if (idx % 4 === 0) {
    return quoteLines.join('\n') + '\n\n    const indented_' + idx + ' = "' + pick(rng, WORDS) + '";\n    return indented_' + idx + '.length;\n';
  }
  return quoteLines.join('\n') + '\n\n' + codeLines.join('\n');
}

function makeInlineStressBlock(rng, idx) {
  const refId = 'ref' + (idx % 40);
  const w1 = pick(rng, WORDS);
  const w2 = pick(rng, WORDS);
  const w3 = pick(rng, WORDS);
  const w4 = pick(rng, WORDS);
  const lines = [
    'The *' + w1 + '* and **' + w2 + '** with ***' + w3 + '*** plus _' + w4 + '_ and ~~' + w1 + '~~.',
    'Inline `' + w2 + '(x, y)` with escapes \\*' + w3 + '\\* \\[lit\\] and <span>' + w4 + '</span>.',
    'Links: [' + w1 + ' guide](https://example.com/' + w1 + '?id=' + idx + ' "' + w2 + '")'
      + ', ![icon ' + idx + '](https://cdn.example.com/i/' + (idx % 50) + '.png)'
      + ', [' + w3 + '][' + refId + '].',
    'Autolinks: <https://example.com/a/' + idx + '>, https://example.com/b/' + idx + '?q=' + w1
      + ', www.example.com/' + w2 + ', dev' + (idx % 100) + '@example.com.',
  ];
  if (idx % 10 === 0) {
    lines.push('');
    lines.push('[' + refId + ']: https://example.com/ref/' + refId + ' "Reference ' + refId + '"');
  }
  return lines.join('\n');
}

function buildCorpus(targetBytes, seed, blockGenerator) {
  const rng = mulberry32(seed);
  const chunks = [];
  let totalBytes = 0;
  let idx = 0;
  while (totalBytes < targetBytes) {
    const block = blockGenerator(rng, idx) + '\n\n';
    chunks.push(block);
    totalBytes += Buffer.byteLength(block, 'utf8');
    idx++;
  }
  return chunks.join('');
}

function realisticBlockGenerator(rng, idx) {
  const mod = idx % 7;
  if (mod === 0) {
    const depth = 1 + (idx % 4);
    return '#'.repeat(depth) + ' Section ' + idx + ': ' + pick(rng, WORDS) + ' ' + pick(rng, WORDS)
      + '\n\n' + makeProseParagraph(rng, idx);
  }
  if (mod === 1 || mod === 4) {
    return makeProseParagraph(rng, idx);
  }
  if (mod === 2) {
    return makeListBlock(rng, idx);
  }
  if (mod === 3) {
    return makeTableBlock(rng, idx);
  }
  if (mod === 5) {
    return makeCodeAndQuoteBlock(rng, idx);
  }
  return makeInlineStressBlock(rng, idx) + (idx % 21 === 6 ? '\n\n---' : '');
}

export const CORPUS_SPECS = [
  {
    name: 'realistic-1mb',
    targetBytes: 1 * MIB,
    seed: 0x1001,
    iters: 5,
    warmups: 2,
    generator: realisticBlockGenerator,
  },
  {
    name: 'realistic-5mb',
    targetBytes: 5 * MIB,
    seed: 0x1005,
    iters: 3,
    warmups: 1,
    generator: realisticBlockGenerator,
  },
  {
    name: 'realistic-10mb',
    targetBytes: 10 * MIB,
    seed: 0x1010,
    iters: 3,
    warmups: 1,
    generator: realisticBlockGenerator,
  },
  {
    name: 'stress-prose-1mb',
    targetBytes: 1 * MIB,
    seed: 0x2001,
    iters: 5,
    warmups: 2,
    generator: (rng, idx) => makeProseParagraph(rng, idx),
  },
  {
    name: 'stress-list-1mb',
    targetBytes: 1 * MIB,
    seed: 0x2002,
    iters: 5,
    warmups: 2,
    generator: (rng, idx) => makeListBlock(rng, idx),
  },
  {
    name: 'stress-table-1mb',
    targetBytes: 1 * MIB,
    seed: 0x2003,
    iters: 5,
    warmups: 2,
    generator: (rng, idx) => makeTableBlock(rng, idx),
  },
  {
    name: 'stress-blockquote-code-1mb',
    targetBytes: 1 * MIB,
    seed: 0x2004,
    iters: 5,
    warmups: 2,
    generator: (rng, idx) => makeCodeAndQuoteBlock(rng, idx),
  },
  {
    name: 'stress-inline-1mb',
    targetBytes: 1 * MIB,
    seed: 0x2005,
    iters: 5,
    warmups: 2,
    generator: (rng, idx) => makeInlineStressBlock(rng, idx),
  },
];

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

function measureCorpus(spec, itersOverride) {
  const md = buildCorpus(spec.targetBytes, spec.seed, spec.generator);
  const inputBytes = Buffer.byteLength(md, 'utf8');
  const inputMiB = inputBytes / MIB;
  const markedInstance = new Marked(GFM_OPTIONS);
  const iters = itersOverride ?? spec.iters;

  // Warmup V8
  let html = '';
  for (let w = 0; w < spec.warmups; w++) {
    html = markedInstance.parse(md);
    markedInstance.lexer(md);
  }

  const outputBytes = Buffer.byteLength(html, 'utf8');
  const sha256 = sha256Hex(html);

  // Measure marked.parse
  const parseTimes = [];
  const heapDeltas = [];
  let retainedHtml = '';
  for (let i = 0; i < iters; i++) {
    maybeGc();
    const heapBefore = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    retainedHtml = markedInstance.parse(md);
    const dt = performance.now() - t0;
    const heapAfter = process.memoryUsage().heapUsed;
    parseTimes.push(dt);
    heapDeltas.push((heapAfter - heapBefore) / MIB);
  }

  // Sanity check determinism across iterations
  if (sha256Hex(retainedHtml) !== sha256) {
    throw new Error('Non-deterministic parse output detected for corpus: ' + spec.name);
  }

  // Measure marked.lexer separately
  const lexTimes = [];
  let retainedTokens = null;
  for (let i = 0; i < iters; i++) {
    maybeGc();
    const t0 = performance.now();
    retainedTokens = markedInstance.lexer(md);
    const dt = performance.now() - t0;
    lexTimes.push(dt);
  }

  // Keep references alive through measurement check
  const tokenCount = retainedTokens ? retainedTokens.length : 0;

  const parseMedianMs = median(parseTimes);
  const parseMinMs = Math.min(...parseTimes);
  const parseMaxMs = Math.max(...parseTimes);
  const parseMiBs = inputMiB / (parseMedianMs / 1000);

  const lexMedianMs = median(lexTimes);
  const lexMinMs = Math.min(...lexTimes);
  const lexMaxMs = Math.max(...lexTimes);
  const lexMiBs = inputMiB / (lexMedianMs / 1000);

  const heapDeltaMedianMiB = median(heapDeltas);

  return {
    name: spec.name,
    inputBytes,
    outputBytes,
    tokenCount,
    sha256,
    iters,
    parse: {
      minMs: parseMinMs,
      medianMs: parseMedianMs,
      maxMs: parseMaxMs,
      mibs: parseMiBs,
    },
    lexer: {
      minMs: lexMinMs,
      medianMs: lexMedianMs,
      maxMs: lexMaxMs,
      mibs: lexMiBs,
    },
    heapDeltaMedianMiB,
  };
}

function printTable(results, gcEnabled) {
  console.log(
    'Marked Large-Document Throughput & Memory Benchmark (1 MB = 1,048,576 B | --expose-gc: '
    + (gcEnabled ? 'ON' : 'OFF') + ')',
  );
  const header = [
    'CORPUS'.padEnd(28),
    'SIZE'.padStart(8),
    'PARSE(med)'.padStart(11),
    'PARSE MB/s'.padStart(11),
    'LEX(med)'.padStart(10),
    'LEX MB/s'.padStart(10),
    'HEAP dMB'.padStart(9),
    'SHA-256 (16)',
  ].join(' | ');
  console.log('-'.repeat(header.length + 6));
  console.log(header);
  console.log('-'.repeat(header.length + 6));

  for (const r of results) {
    const sizeStr = (r.inputBytes / MIB).toFixed(2) + 'MB';
    const parseMedStr = r.parse.medianMs.toFixed(1) + 'ms';
    const parseMbStr = r.parse.mibs.toFixed(2);
    const lexMedStr = r.lexer.medianMs.toFixed(1) + 'ms';
    const lexMbStr = r.lexer.mibs.toFixed(2);
    const heapStr = (r.heapDeltaMedianMiB >= 0 ? '+' : '') + r.heapDeltaMedianMiB.toFixed(1);
    const row = [
      r.name.padEnd(28),
      sizeStr.padStart(8),
      parseMedStr.padStart(11),
      parseMbStr.padStart(11),
      lexMedStr.padStart(10),
      lexMbStr.padStart(10),
      heapStr.padStart(9),
      r.sha256.slice(0, 16),
    ].join(' | ');
    console.log(row);
  }
  console.log('-'.repeat(header.length + 6));
  console.log('\nFull HTML SHA-256 Digests:');
  for (const r of results) {
    console.log('  ' + r.name.padEnd(28) + ' ' + r.sha256 + '  (out=' + r.outputBytes + ' B)');
  }
}

function parseCliArgs(argv) {
  const args = {
    json: false,
    writeHashes: null,
    verify: null,
    only: null,
    iters: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') {
      args.json = true;
    } else if (a === '--write-hashes' && i + 1 < argv.length) {
      args.writeHashes = argv[++i];
    } else if (a === '--verify' && i + 1 < argv.length) {
      args.verify = argv[++i];
    } else if (a === '--only' && i + 1 < argv.length) {
      args.only = argv[++i];
    } else if (a === '--iters' && i + 1 < argv.length) {
      args.iters = Number(argv[++i]);
    }
  }
  return args;
}

export function runBenchmarks(cli = {}) {
  const selected = cli.only
    ? CORPUS_SPECS.filter((s) => s.name.includes(cli.only))
    : CORPUS_SPECS;

  const results = [];
  for (const spec of selected) {
    results.push(measureCorpus(spec, cli.iters));
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cli = parseCliArgs(process.argv.slice(2));
  const gcEnabled = typeof globalThis.gc === 'function';
  const results = runBenchmarks(cli);

  if (cli.writeHashes) {
    const payload = {
      generatorVersion: GENERATOR_VERSION,
      options: GFM_OPTIONS,
      corpora: {},
    };
    for (const r of results) {
      payload.corpora[r.name] = {
        inputBytes: r.inputBytes,
        outputBytes: r.outputBytes,
        sha256: r.sha256,
      };
    }
    const outPath = resolve(cli.writeHashes);
    writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    if (!cli.json) {
      console.log('Wrote golden hashes to ' + outPath);
    }
  }

  let verifyFailed = false;
  if (cli.verify) {
    const baselinePath = resolve(cli.verify);
    const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
    const mismatches = [];
    for (const r of results) {
      const expected = baseline.corpora?.[r.name];
      if (!expected) {
        mismatches.push({ name: r.name, reason: 'missing from baseline' });
        continue;
      }
      if (expected.sha256 !== r.sha256 || expected.outputBytes !== r.outputBytes) {
        mismatches.push({
          name: r.name,
          expectedSha256: expected.sha256,
          actualSha256: r.sha256,
          expectedOutputBytes: expected.outputBytes,
          actualOutputBytes: r.outputBytes,
        });
      }
    }
    if (mismatches.length > 0) {
      verifyFailed = true;
      console.error('HASH VERIFICATION FAILED against ' + baselinePath + ':');
      for (const m of mismatches) {
        console.error('  MISMATCH ' + m.name + ': ' + JSON.stringify(m));
      }
    } else if (!cli.json) {
      console.log('Hash verification PASSED (' + results.length + '/' + results.length + ' byte-for-byte identical)');
    }
  }

  if (cli.json) {
    console.log(JSON.stringify({ gcEnabled, generatorVersion: GENERATOR_VERSION, results }, null, 2));
  } else {
    printTable(results, gcEnabled);
  }

  if (verifyFailed) {
    process.exitCode = 1;
  }
}
