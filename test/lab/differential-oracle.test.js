import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Marked } from '../../lib/marked.esm.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../..');
const ORACLE_PATH = resolve(__dirname, 'oracle-hashes.json');
const ORACLE_VERSION = '1.0.0';

const STRUCTURED_DOCS_COUNT = 380;
const ADVERSARIAL_DOCS_COUNT = 120;
const TOTAL_FUZZ_DOCS = STRUCTURED_DOCS_COUNT + ADVERSARIAL_DOCS_COUNT;
const BUCKET_SIZE = 50;

const REPO_DOC_PRESETS = [
  { name: 'gfm', options: { gfm: true, breaks: false, pedantic: false } },
  { name: 'commonmark', options: { gfm: false, breaks: false, pedantic: false } },
];

const FUZZ_PRESETS = [
  { name: 'gfm', options: { gfm: true, breaks: false, pedantic: false } },
  { name: 'commonmark', options: { gfm: false, breaks: false, pedantic: false } },
  { name: 'breaks', options: { gfm: true, breaks: true, pedantic: false } },
  { name: 'pedantic', options: { gfm: false, breaks: false, pedantic: true } },
];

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

function randInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

function sha256Hex(str) {
  return createHash('sha256').update(str, 'utf8').digest('hex');
}

/**
 * Collect immutable upstream repository Markdown documentation files in
 * deterministic forward-slash relative path order.
 * @returns {{ relPath: string, content: string }[]}
 */
function collectRepoDocs() {
  const candidates = [
    'README.md',
    'CHANGELOG.md',
    'CONTRIBUTING.md',
    'SECURITY.md',
    'AGENTS.md',
  ];

  const relPaths = [];
  for (const rel of candidates) {
    if (existsSync(resolve(REPO_ROOT, rel))) {
      relPaths.push(rel);
    }
  }

  const docsDir = resolve(REPO_ROOT, 'docs');
  if (existsSync(docsDir)) {
    const entries = readdirSync(docsDir)
      .filter((name) => name.endsWith('.md'))
      .sort();
    for (const name of entries) {
      relPaths.push('docs/' + name);
    }
  }

  const manRel = 'man/marked.1.md';
  if (existsSync(resolve(REPO_ROOT, manRel))) {
    relPaths.push(manRel);
  }

  return relPaths.map((relPath) => ({
    relPath,
    content: readFileSync(resolve(REPO_ROOT, relPath), 'utf8'),
  }));
}

const ORACLE_WORDS = [
  'alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel',
  'india', 'juliet', 'kilo', 'lima', 'mike', 'november', 'oscar', 'papa',
  'foo_bar_baz', 'pre*mid*post', 'caf\u00E9', '\u65E5\u672C\u8A9E', '\uD83D\uDE80',
  'e\u0301', '&amp;', '&copy;', '&#8212;', '&#x1F600;', '&#0;',
  '\\*', '\\_', '\\~', '\\[', '\\]', '\\\\', '\u00A0nb', 'zw\u200Bsp',
  'https://example.com/path(a)?k=1&v=2', 'https://example.com/foo(bar)).',
  'www.example.org/docs/index.html.', 'dev+ops@sub.example.com',
  'mailto:info@example.com', 'xmpp:bot@chat.example.org/room.',
];

const ORACLE_INLINE_HTML = [
  '<em>raw</em>',
  '<a href="https://example.com" data-x="a>b">link</a>',
  '<img src="/x.png" alt="ok" />',
  '<!-- inline note -->',
  '<?proc instr?>',
  '<![CDATA[raw *star*]]>',
  '<!DOCTYPE html>',
  '<pre>keep *literal* & raw</pre>',
  '<code>x < y & z</code>',
  '<not-valid a=',
];

const ORACLE_ADV_TOKENS = [
  '*', '**', '***', '_', '__', '~', '~~', '[', ']', '(', ')', '![',
  '`', '``', '```', '<', '>', '<!--', '-->', '<?', '?>', '\\', '|',
  '#', '-', '=', '+', '1.', '2)', ' ', '  ', '    ', '\t', '\n', '\r\n', '\r',
  ':', ';', '&', '&#65;', '&a;', '!', '?', '.', '/', '@', '"', "'",
  'a', 'b', 'c', 'www.', 'https://a.b/x', '\uD83D\uDE80', '\u4E2D', '\u00A0',
];

function genInline(rng, depth = 0) {
  const count = randInt(rng, 2, depth === 0 ? 6 : 3);
  const out = [];
  for (let i = 0; i < count; i++) {
    const r = rng();
    if (depth < 2 && r < 0.22) {
      const d = pick(rng, ['*', '**', '***', '_', '__', '~', '~~']);
      out.push(d + genInline(rng, depth + 1) + (rng() < 0.88 ? d : ''));
    } else if (depth < 2 && r < 0.38) {
      const bang = rng() < 0.25 ? '!' : '';
      const label = genInline(rng, depth + 1);
      const kind = rng();
      if (kind < 0.45) {
        const href = rng() < 0.25 ? '<https://example.com/a b>' : 'https://example.com/p(1)/q';
        const title = rng() < 0.4 ? ' "t \\"q\\""' : (rng() < 0.2 ? " 's'" : '');
        out.push(bang + '[' + label + '](' + href + title + ')');
      } else if (kind < 0.75) {
        const ref = pick(rng, ['ref1', 'ref2', 'undef']);
        out.push(bang + '[' + label + '][' + ref + ']');
      } else {
        out.push(bang + '[ref1]' + (rng() < 0.5 ? '[]' : ''));
      }
    } else if (r < 0.52) {
      const ticks = '`'.repeat(randInt(rng, 1, 4));
      const body = pick(rng, ['val', ' `nested` ', 'a\\[b\\]', '*lit*', 'x | y']);
      out.push(ticks + body + (rng() < 0.88 ? ticks : ''));
    } else if (r < 0.64) {
      out.push(pick(rng, ORACLE_INLINE_HTML));
    } else if (r < 0.72) {
      out.push(rng() < 0.5 ? '  \n' : '\\\n');
    } else {
      out.push(pick(rng, ORACLE_WORDS));
    }
  }
  return out.join(pick(rng, [' ', ' ', '', '\t', ' ']));
}

function genBlock(rng, depth = 0) {
  const r = rng();

  // ATX or Setext heading
  if (r < 0.14) {
    if (rng() < 0.65) {
      const hashes = '#'.repeat(randInt(rng, 1, 6));
      const trail = rng() < 0.3 ? ' ##' : '';
      return hashes + ' ' + genInline(rng, 1) + trail;
    }
    const u = (rng() < 0.5 ? '=' : '-').repeat(randInt(rng, 1, 6));
    return genInline(rng, 1) + '\n' + u;
  }

  // Nested blockquote with occasional lazy continuation
  if (depth < 3 && r < 0.28) {
    const parts = randInt(rng, 1, 3);
    const lines = [];
    for (let i = 0; i < parts; i++) {
      const inner = genBlock(rng, depth + 1);
      for (const line of inner.split('\n')) {
        if (lines.length > 0 && rng() < 0.15 && line.trim().length > 0) {
          lines.push(line);
        } else {
          lines.push((rng() < 0.2 ? ' >' : '> ') + line);
        }
      }
      if (i + 1 < parts && rng() < 0.5) {
        lines.push('>');
      }
    }
    return lines.join('\n');
  }

  // Lists (ordered, unordered, task, nested, loose/tight)
  if (depth < 3 && r < 0.44) {
    const items = randInt(rng, 1, 4);
    const ordered = rng() < 0.42;
    const bullet = pick(rng, ['-', '*', '+']);
    const lines = [];
    for (let i = 0; i < items; i++) {
      const marker = ordered
        ? (i + 1) + (rng() < 0.7 ? '. ' : ') ')
        : bullet + ' ';
      const task = !ordered && rng() < 0.3 ? (rng() < 0.5 ? '[x] ' : '[ ] ') : '';
      lines.push(marker + task + genInline(rng, 1));
      if (depth < 2 && rng() < 0.4) {
        const child = genBlock(rng, depth + 1);
        for (const cl of child.split('\n')) {
          lines.push('  ' + cl);
        }
      }
      if (rng() < 0.35) {
        lines.push('');
      }
    }
    return lines.join('\n').trimEnd();
  }

  // GFM table (aligned & occasionally ragged)
  if (r < 0.57) {
    const cols = randInt(rng, 2, 5);
    const delimCols = rng() < 0.82 ? cols : Math.max(1, cols - 1);
    const aligns = ['---', ':---', ':---:', '---:'];
    const header = [];
    const delim = [];
    for (let c = 0; c < cols; c++) {
      header.push(genInline(rng, 1).replace(/\n/g, ' '));
    }
    for (let c = 0; c < delimCols; c++) {
      delim.push(pick(rng, aligns));
    }
    const rows = [
      '| ' + header.join(' | ') + ' |',
      '| ' + delim.join(' | ') + ' |',
    ];
    const rowCount = randInt(rng, 1, 3);
    for (let ri = 0; ri < rowCount; ri++) {
      const cells = [];
      const rowCols = rng() < 0.85 ? cols : randInt(rng, 1, cols + 1);
      for (let c = 0; c < rowCols; c++) {
        cells.push(genInline(rng, 1).replace(/\n/g, ' '));
      }
      rows.push('| ' + cells.join(' | ') + ' |');
    }
    return rows.join('\n');
  }

  // Fenced or indented code block
  if (r < 0.7) {
    if (rng() < 0.7) {
      const ch = rng() < 0.6 ? '`' : '~';
      const fence = ch.repeat(randInt(rng, 3, 5));
      const lang = pick(rng, ['', 'js', 'ts', 'json', 'sh', 'c\\+\\+']);
      const close = rng() < 0.9 ? '\n' + fence : '';
      return fence + lang + '\nfunction f() { return 1 + 2; }\n*raw* [raw](url)' + close;
    }
    return '    code line 1\n\tcode tab 2\n\n    code line 3';
  }

  // Block HTML, HR, or Link Def
  if (r < 0.84) {
    const sub = rng();
    if (sub < 0.35) {
      return pick(rng, [
        '<section>\n*not em*\n</section>',
        '<!-- multi\nline comment -->',
        '<style>\n.a > .b { color: red; }\n</style>',
        '<custom-el data-k="v">\ntext\n',
      ]);
    }
    if (sub < 0.65) {
      return pick(rng, ['---', '***', '___', '* * *']);
    }
    const label = pick(rng, ['ref1', 'ref2', 'ref3']);
    return '[' + label + ']: https://example.com/' + label + ' "Title ' + label + '"';
  }

  // Paragraph
  const lines = [];
  const lineCount = randInt(rng, 1, 3);
  for (let i = 0; i < lineCount; i++) {
    lines.push(genInline(rng, 0));
  }
  return lines.join(rng() < 0.2 ? '\r\n' : '\n');
}

function generateOracleFuzzDocs() {
  const docs = [];

  const rngStructured = mulberry32(0xD1FF0001);
  for (let i = 0; i < STRUCTURED_DOCS_COUNT; i++) {
    const blocks = [];
    const count = randInt(rngStructured, 2, 6);
    for (let b = 0; b < count; b++) {
      blocks.push(genBlock(rngStructured, 0));
    }
    if (i % 2 === 0) {
      blocks.push('[ref1]: https://example.com/ref1 "Ref One"\n[ref2]: <https://example.com/ref 2>');
    }
    docs.push(blocks.join(pick(rngStructured, ['\n\n', '\n', '\r\n\r\n'])));
  }

  const rngAdv = mulberry32(0xD1FFBAD1);
  for (let i = 0; i < ADVERSARIAL_DOCS_COUNT; i++) {
    const len = randInt(rngAdv, 30, 140);
    const parts = [];
    for (let j = 0; j < len; j++) {
      parts.push(pick(rngAdv, ORACLE_ADV_TOKENS));
    }
    if (i % 3 === 0) {
      parts.push('\n\n[a]: /target "t"');
    }
    docs.push(parts.join(''));
  }

  return docs;
}

function computeOracleData(repoDocs, fuzzDocs) {
  const repoHashes = {};
  for (const doc of repoDocs) {
    repoHashes[doc.relPath] = {};
    for (const preset of REPO_DOC_PRESETS) {
      const m = new Marked(preset.options);
      const html = m.parse(doc.content);
      repoHashes[doc.relPath][preset.name] = {
        outputBytes: Buffer.byteLength(html, 'utf8'),
        sha256: sha256Hex(html),
      };
    }
  }

  const fuzzHashes = {};
  for (const preset of FUZZ_PRESETS) {
    const m = new Marked(preset.options);
    const overall = createHash('sha256');
    const buckets = {};
    let totalOutputBytes = 0;

    for (let start = 0; start < fuzzDocs.length; start += BUCKET_SIZE) {
      const end = Math.min(start + BUCKET_SIZE, fuzzDocs.length);
      const bucketKey = 'docs-' + start + '-' + (end - 1);
      const bucketHasher = createHash('sha256');
      let bucketBytes = 0;

      for (let i = start; i < end; i++) {
        const html = m.parse(fuzzDocs[i]);
        const record = String(i) + '\0' + html + '\0';
        overall.update(record, 'utf8');
        bucketHasher.update(record, 'utf8');
        const outBytes = Buffer.byteLength(html, 'utf8');
        bucketBytes += outBytes;
        totalOutputBytes += outBytes;
      }

      buckets[bucketKey] = {
        outputBytes: bucketBytes,
        sha256: bucketHasher.digest('hex'),
      };
    }

    fuzzHashes[preset.name] = {
      docCount: fuzzDocs.length,
      totalOutputBytes,
      overallSha256: overall.digest('hex'),
      buckets,
    };
  }

  return {
    oracleVersion: ORACLE_VERSION,
    repoDocCount: repoDocs.length,
    fuzzDocCount: fuzzDocs.length,
    repoDocs: repoHashes,
    fuzz: fuzzHashes,
  };
}

const REPO_DOCS = collectRepoDocs();
const FUZZ_DOCS = generateOracleFuzzDocs();
const ACTUAL_ORACLE = computeOracleData(REPO_DOCS, FUZZ_DOCS);

if (process.env.ORACLE_WRITE === '1') {
  writeFileSync(ORACLE_PATH, JSON.stringify(ACTUAL_ORACLE, null, 2) + '\n', 'utf8');
}

describe('differential byte-for-byte HTML oracle', () => {
  it('loads oracle-hashes.json with expected coverage', () => {
    assert.ok(
      existsSync(ORACLE_PATH),
      'Missing oracle snapshot at ' + ORACLE_PATH + ' (run with ORACLE_WRITE=1 to generate)',
    );
    const expected = JSON.parse(readFileSync(ORACLE_PATH, 'utf8'));
    assert.strictEqual(expected.oracleVersion, ORACLE_VERSION);
    assert.strictEqual(expected.fuzzDocCount, TOTAL_FUZZ_DOCS);
    assert.strictEqual(REPO_DOCS.length, expected.repoDocCount);
  });

  it('matches 100% byte-for-byte SHA-256 on all ' + REPO_DOCS.length + ' repo Markdown docs across gfm & commonmark', () => {
    const expected = JSON.parse(readFileSync(ORACLE_PATH, 'utf8'));
    for (const doc of REPO_DOCS) {
      const expDoc = expected.repoDocs[doc.relPath];
      assert.ok(expDoc, 'Repo doc missing from oracle snapshot: ' + doc.relPath);
      for (const preset of REPO_DOC_PRESETS) {
        assert.deepStrictEqual(
          ACTUAL_ORACLE.repoDocs[doc.relPath][preset.name],
          expDoc[preset.name],
          'SHA-256 mismatch on repo doc ' + doc.relPath + ' (' + preset.name + ')',
        );
      }
    }
  });

  for (const preset of FUZZ_PRESETS) {
    it('matches 100% byte-for-byte SHA-256 on ' + TOTAL_FUZZ_DOCS + ' seeded fuzz docs under ' + preset.name, () => {
      const expected = JSON.parse(readFileSync(ORACLE_PATH, 'utf8'));
      const expPreset = expected.fuzz[preset.name];
      const actPreset = ACTUAL_ORACLE.fuzz[preset.name];
      assert.ok(expPreset, 'Fuzz preset missing from oracle snapshot: ' + preset.name);

      // Verify bucket-by-bucket first for pinpoint diagnostics on drift
      for (const [bucketKey, expBucket] of Object.entries(expPreset.buckets)) {
        assert.deepStrictEqual(
          actPreset.buckets[bucketKey],
          expBucket,
          'SHA-256 mismatch in ' + preset.name + ' ' + bucketKey,
        );
      }

      assert.strictEqual(actPreset.totalOutputBytes, expPreset.totalOutputBytes);
      assert.strictEqual(actPreset.overallSha256, expPreset.overallSha256);
    });
  }
});
