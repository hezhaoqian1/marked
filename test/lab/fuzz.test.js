import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { describe, it } from 'node:test';
import { Marked } from '../../lib/marked.esm.js';

const STRUCTURED_COUNT = 240;
const ADVERSARIAL_COUNT = 80;
const PER_DOC_BUDGET_MS = 200;

const PRESETS = [
  { name: 'gfm-default', options: { gfm: true, breaks: false, pedantic: false } },
  { name: 'commonmark', options: { gfm: false, breaks: false, pedantic: false } },
  { name: 'gfm-breaks', options: { gfm: true, breaks: true, pedantic: false } },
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

const TOKENS_TEXT = [
  'alpha', 'beta', 'gamma', 'delta', 'code', 'link', 'text', 'item',
  'caf\u00E9', '\u4E2D\u6587', '\uD83D\uDE00', 'a\u0301', 'foo_bar', 'x*y',
  '123', 'www.example.com/a(b)?c=1', 'https://example.org/p?x=1&y=2)',
  'user+tag@sub.example.com', 'mailto:dev@example.com',
  '&amp;', '&#123;', '&#x1F600;', '&#0;', '&nbsp;',
  '\\*', '\\_', '\\[', '\\]', '\\\\', '\u00A0space', 'zw\u200Bsp',
];

const INLINE_HTML_SNIPPETS = [
  '<span>hi</span>',
  '<a href="https://example.com" title="a>b">x</a>',
  '<br/>',
  '<!-- comment -->',
  '<!-- unclosed',
  '<?xml version="1.0"?>',
  '<![CDATA[raw *text*]]>',
  '<!DOCTYPE html>',
  '<pre>raw *keep*</pre>',
  '<code>x & y</code>',
  '<not a tag>',
];

const ADVERSARIAL_ALPHABET = [
  '*', '**', '***', '_', '__', '~', '~~', '[', ']', '(', ')', '![',
  '`', '``', '```', '<', '>', '<!--', '-->', '<?', '?>', '\\', '|',
  '#', '-', '=', '+', '1.', ' ', '  ', '    ', '\t', '\n', '\r\n', '\r',
  ':', ';', '&', '&#65;', '!', '?', '.', '/', '@', '"', "'",
  'a', 'b', 'www.', 'https://x.y/', '\uD83D\uDE00', '\u4E2D', '\u00A0',
];

function generateInline(rng, depth = 0) {
  const partsCount = randInt(rng, 2, depth === 0 ? 7 : 3);
  const parts = [];

  for (let i = 0; i < partsCount; i++) {
    const roll = rng();
    if (depth < 2 && roll < 0.22) {
      const delim = pick(rng, ['*', '**', '***', '_', '__', '~', '~~']);
      parts.push(delim + generateInline(rng, depth + 1) + (rng() < 0.85 ? delim : ''));
    } else if (depth < 2 && roll < 0.36) {
      const prefix = rng() < 0.25 ? '!' : '';
      const label = generateInline(rng, depth + 1);
      const kind = rng();
      if (kind < 0.45) {
        const title = rng() < 0.4 ? ' "t \\"q\\""' : '';
        const href = rng() < 0.2 ? '<https://example.com/a b>' : 'https://example.com/(a)/b';
        parts.push(prefix + '[' + label + '](' + href + title + ')');
      } else if (kind < 0.75) {
        const ref = pick(rng, ['r1', 'r2', 'missing']);
        parts.push(prefix + '[' + label + '][' + ref + ']');
      } else {
        parts.push(prefix + '[r1]' + (rng() < 0.5 ? '[]' : ''));
      }
    } else if (roll < 0.5) {
      const ticks = '`'.repeat(randInt(rng, 1, 4));
      const body = pick(rng, ['x', ' `inner` ', 'a\\]b', '*not em*', '']);
      parts.push(ticks + body + (rng() < 0.85 ? ticks : ''));
    } else if (roll < 0.62) {
      parts.push(pick(rng, INLINE_HTML_SNIPPETS));
    } else if (roll < 0.72) {
      parts.push(rng() < 0.5 ? '  \n' : '\\\n');
    } else {
      parts.push(pick(rng, TOKENS_TEXT));
    }
  }

  return parts.join(pick(rng, [' ', ' ', '', '\t', ' ']));
}

function generateBlock(rng, depth = 0) {
  const roll = rng();

  // Heading (ATX or Setext)
  if (roll < 0.14) {
    if (rng() < 0.65) {
      const hashes = '#'.repeat(randInt(rng, 1, 6));
      const trail = rng() < 0.3 ? ' ###' : '';
      return hashes + ' ' + generateInline(rng, 1) + trail;
    }
    const underline = (rng() < 0.5 ? '=' : '-').repeat(randInt(rng, 1, 5));
    return generateInline(rng, 1) + '\n' + underline;
  }

  // Blockquote (potentially nested)
  if (depth < 3 && roll < 0.28) {
    const innerCount = randInt(rng, 1, 3);
    const lines = [];
    for (let i = 0; i < innerCount; i++) {
      const inner = generateBlock(rng, depth + 1);
      for (const line of inner.split('\n')) {
        // Occasionally emit a lazy continuation line
        if (lines.length > 0 && rng() < 0.18 && line.trim().length > 0) {
          lines.push(line);
        } else {
          lines.push((rng() < 0.2 ? ' >' : '> ') + line);
        }
      }
      if (i + 1 < innerCount && rng() < 0.5) {
        lines.push('>');
      }
    }
    return lines.join('\n');
  }

  // List (ordered, unordered, task, nested)
  if (depth < 3 && roll < 0.44) {
    const itemCount = randInt(rng, 1, 4);
    const ordered = rng() < 0.4;
    const bullet = pick(rng, ['-', '*', '+']);
    const lines = [];
    for (let i = 0; i < itemCount; i++) {
      const marker = ordered
        ? (i + 1) + (rng() < 0.7 ? '. ' : ') ')
        : bullet + ' ';
      const task = !ordered && rng() < 0.3 ? (rng() < 0.5 ? '[x] ' : '[ ] ') : '';
      lines.push(marker + task + generateInline(rng, 1));
      if (depth < 2 && rng() < 0.4) {
        const sub = generateBlock(rng, depth + 1);
        for (const subLine of sub.split('\n')) {
          lines.push('  ' + subLine);
        }
      }
      if (rng() < 0.35) {
        lines.push('');
      }
    }
    return lines.join('\n').trimEnd();
  }

  // GFM Table (valid and ragged)
  if (roll < 0.56) {
    const cols = randInt(rng, 2, 5);
    const delimCols = rng() < 0.8 ? cols : Math.max(1, cols - 1);
    const aligns = ['---', ':---', ':---:', '---:'];
    const header = [];
    const delim = [];
    for (let c = 0; c < cols; c++) {
      header.push(generateInline(rng, 1).replace(/\n/g, ' '));
    }
    for (let c = 0; c < delimCols; c++) {
      delim.push(pick(rng, aligns));
    }
    const rows = [
      '| ' + header.join(' | ') + ' |',
      '| ' + delim.join(' | ') + ' |',
    ];
    const rowCount = randInt(rng, 1, 3);
    for (let r = 0; r < rowCount; r++) {
      const cells = [];
      const rowCols = rng() < 0.85 ? cols : randInt(rng, 1, cols + 1);
      for (let c = 0; c < rowCols; c++) {
        cells.push(generateInline(rng, 1).replace(/\n/g, ' '));
      }
      rows.push('| ' + cells.join(' | ') + ' |');
    }
    return rows.join('\n');
  }

  // Fenced or indented code block
  if (roll < 0.68) {
    if (rng() < 0.7) {
      const ch = rng() < 0.6 ? '`' : '~';
      const fence = ch.repeat(randInt(rng, 3, 5));
      const lang = pick(rng, ['', 'js', 'ts', 'html', 'md\\+1']);
      const close = rng() < 0.9 ? '\n' + fence : '';
      return fence + lang + '\nconst x = 1;\n*not em* [not link](x)' + close;
    }
    return '    indented code 1\n\tindented tab 2\n\n    indented code 3';
  }

  // Block HTML or HR or Link Def
  if (roll < 0.82) {
    const sub = rng();
    if (sub < 0.35) {
      return pick(rng, [
        '<div>\n*inside*\n</div>',
        '<!-- block\ncomment -->',
        '<script>\nconst a = 1 < 2;\n</script>',
        '<custom attr="val">\nline\n',
      ]);
    }
    if (sub < 0.65) {
      return pick(rng, ['---', '***', '___', '- - -']);
    }
    const label = pick(rng, ['r1', 'r2', 'r3']);
    return '[' + label + ']: https://example.com/' + label + ' "Title ' + label + '"';
  }

  // Multi-line paragraph
  const lineCount = randInt(rng, 1, 3);
  const lines = [];
  for (let i = 0; i < lineCount; i++) {
    lines.push(generateInline(rng, 0));
  }
  return lines.join(rng() < 0.2 ? '\r\n' : '\n');
}

function generateStructuredCorpus(count, seed) {
  const rng = mulberry32(seed);
  const docs = [];
  for (let i = 0; i < count; i++) {
    const blockCount = randInt(rng, 2, 7);
    const blocks = [];
    for (let b = 0; b < blockCount; b++) {
      blocks.push(generateBlock(rng, 0));
    }
    // Always include occasional reference definitions so reflinks resolve
    if (i % 2 === 0) {
      blocks.push('[r1]: https://example.com/r1 "Ref One"\n[r2]: <https://example.com/r 2>');
    }
    const sep = pick(rng, ['\n\n', '\n', '\r\n\r\n']);
    docs.push(blocks.join(sep));
  }
  return docs;
}

function generateAdversarialCorpus(count, seed) {
  const rng = mulberry32(seed);
  const docs = [];
  for (let i = 0; i < count; i++) {
    const len = randInt(rng, 35, 160);
    const pieces = [];
    for (let j = 0; j < len; j++) {
      pieces.push(pick(rng, ADVERSARIAL_ALPHABET));
    }
    if (i % 3 === 0) {
      pieces.push('\n\n[a]: /x "y"');
    }
    docs.push(pieces.join(''));
  }
  return docs;
}

/**
 * Recursively verify structural invariants on the token tree produced by Lexer.
 * @param {unknown[]} tokens
 * @param {string} context
 */
function validateTokenTree(tokens, context) {
  assert.ok(Array.isArray(tokens), context + ': tokens must be an array');
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    assert.ok(tok && typeof tok === 'object', context + '[' + i + ']: token must be object');
    assert.strictEqual(typeof tok.type, 'string', context + '[' + i + ']: token.type must be string');
    assert.ok(tok.type.length > 0, context + '[' + i + ']: token.type must be non-empty');
    assert.strictEqual(typeof tok.raw, 'string', context + '[' + i + '] (' + tok.type + '): token.raw must be string');

    if (Array.isArray(tok.tokens)) {
      validateTokenTree(tok.tokens, context + '[' + i + '].tokens');
    }
    if (Array.isArray(tok.items)) {
      validateTokenTree(tok.items, context + '[' + i + '].items');
    }
    if (tok.type === 'table') {
      assert.ok(Array.isArray(tok.header), context + '[' + i + ']: table.header must be array');
      for (let h = 0; h < tok.header.length; h++) {
        validateTokenTree(tok.header[h].tokens, context + '[' + i + '].header[' + h + '].tokens');
      }
      assert.ok(Array.isArray(tok.rows), context + '[' + i + ']: table.rows must be array');
      for (let r = 0; r < tok.rows.length; r++) {
        for (let c = 0; c < tok.rows[r].length; c++) {
          validateTokenTree(tok.rows[r][c].tokens, context + '[' + i + '].rows[' + r + '][' + c + '].tokens');
        }
      }
    }
  }
}

const STRUCTURED_DOCS = generateStructuredCorpus(STRUCTURED_COUNT, 0xF0220001);
const ADVERSARIAL_DOCS = generateAdversarialCorpus(ADVERSARIAL_COUNT, 0xBAD5EED1);
const ALL_DOCS = [...STRUCTURED_DOCS, ...ADVERSARIAL_DOCS];

describe('seeded differential & property-based Markdown fuzzer', () => {
  const aggregateHashes = {};

  for (const preset of PRESETS) {
    it('fuzzes ' + ALL_DOCS.length + ' nested & adversarial docs under ' + preset.name, () => {
      const markedInstance = new Marked(preset.options);
      const hasher = createHash('sha256');
      let maxMs = 0;

      for (let idx = 0; idx < ALL_DOCS.length; idx++) {
        const doc = ALL_DOCS[idx];
        const ctx = preset.name + ' doc#' + idx;

        const t0 = performance.now();
        const html1 = markedInstance.parse(doc);
        const elapsed = performance.now() - t0;
        if (elapsed > maxMs) {
          maxMs = elapsed;
        }

        assert.strictEqual(typeof html1, 'string', ctx + ': parse() must return string');
        assert.ok(
          elapsed < PER_DOC_BUDGET_MS,
          ctx + ': exceeded parse budget (' + elapsed.toFixed(2) + 'ms >= ' + PER_DOC_BUDGET_MS + 'ms)',
        );

        // Determinism on same instance
        const html2 = markedInstance.parse(doc);
        assert.strictEqual(html2, html1, ctx + ': repeated parse() must be deterministic');

        // Determinism on fresh instance (checks no cross-doc state leak)
        const freshHtml = new Marked(preset.options).parse(doc);
        assert.strictEqual(freshHtml, html1, ctx + ': fresh instance parse() must match');

        // Lexer + Parser invariants
        const tokens = markedInstance.lexer(doc);
        assert.ok(tokens.links && typeof tokens.links === 'object', ctx + ': tokens.links must exist');
        assert.strictEqual(
          Object.getPrototypeOf(tokens.links),
          null,
          ctx + ': tokens.links must have null prototype (prototype-pollution safety)',
        );
        validateTokenTree(tokens, ctx);

        const parsedFromTokens = markedInstance.parser(tokens);
        assert.strictEqual(parsedFromTokens, html1, ctx + ': parser(lexer(doc)) must match parse(doc)');

        hasher.update(String(idx) + '\0' + html1 + '\0', 'utf8');
      }

      aggregateHashes[preset.name] = hasher.digest('hex');
      assert.ok(maxMs < PER_DOC_BUDGET_MS);
    });
  }

  it('matches optional differential oracle snapshot when configured', () => {
    assert.strictEqual(Object.keys(aggregateHashes).length, PRESETS.length);

    if (process.env.FUZZ_WRITE_ORACLE) {
      const payload = {
        structuredCount: STRUCTURED_COUNT,
        adversarialCount: ADVERSARIAL_COUNT,
        presets: aggregateHashes,
      };
      writeFileSync(process.env.FUZZ_WRITE_ORACLE, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    }

    if (process.env.FUZZ_ORACLE_PATH) {
      const expected = JSON.parse(readFileSync(process.env.FUZZ_ORACLE_PATH, 'utf8'));
      assert.deepStrictEqual(aggregateHashes, expected.presets);
    }
  });
});
