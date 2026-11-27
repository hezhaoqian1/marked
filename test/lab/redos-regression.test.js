import assert from 'node:assert';
import { performance } from 'node:perf_hooks';
import { describe, it } from 'node:test';
import { Marked, Tokenizer } from '../../lib/marked.esm.js';

const DEFAULT_GFM = { gfm: true, breaks: false, pedantic: false };

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function measureMs(markedInstance, payload) {
  const t0 = performance.now();
  markedInstance.parse(payload);
  const first = performance.now() - t0;
  if (first >= 15) {
    return first;
  }
  const samples = [first];
  for (let i = 0; i < 4; i++) {
    const s = performance.now();
    markedInstance.parse(payload);
    samples.push(performance.now() - s);
  }
  return median(samples);
}

/**
 * Assert that parsing `build(n)` stays within `maxMs` at `2N` and exhibits
 * near-linear scaling (`t(2N) / t(N) <= maxRatio`) whenever `t(2N)` is large
 * enough to rise above sub-millisecond timer noise.
 *
 * @param {string} name
 * @param {(n: number) => string} build
 * @param {{
 *   sizes?: [number, number],
 *   options?: Record<string, unknown>,
 *   maxMs?: number,
 *   maxRatio?: number,
 *   minNoiseFloorMs?: number,
 * }} [config]
 */
export function assertLinearScaling(name, build, config = {}) {
  const [n1, n2] = config.sizes ?? [2000, 4000];
  const options = config.options ?? DEFAULT_GFM;
  const maxMs = config.maxMs ?? 120;
  const maxRatio = config.maxRatio ?? 2.9;
  const minNoiseFloorMs = config.minNoiseFloorMs ?? 6;

  const markedInstance = new Marked(options);

  // Warm up V8 JIT on a tiny input before measuring
  markedInstance.parse(build(Math.min(16, n1)));

  const t1 = measureMs(markedInstance, build(n1));
  const t2 = measureMs(markedInstance, build(n2));

  assert.ok(
    t2 <= maxMs,
    name + ': exceeded time budget at n=' + n2 + ' (' + t2.toFixed(2) + 'ms > ' + maxMs + 'ms)',
  );

  if (t2 >= minNoiseFloorMs && t1 >= 0.5) {
    const ratio = t2 / t1;
    assert.ok(
      ratio <= maxRatio,
      name + ': super-linear scaling detected between n=' + n1 + ' (' + t1.toFixed(2) + 'ms) and n='
        + n2 + ' (' + t2.toFixed(2) + 'ms), ratio=' + ratio.toFixed(2) + 'x > ' + maxRatio + 'x',
    );
  }
}

describe('ReDoS time-complexity regression suite', () => {
  describe('baseline linear fast-path guards', () => {
    it('keeps unmatched "*" / "_" / "~" runs without closers O(n)', () => {
      assertLinearScaling('unmatched-star-no-closer', (n) => '*'.repeat(n) + ' a', { sizes: [4000, 8000] });
      assertLinearScaling('unmatched-under-no-closer', (n) => '_'.repeat(n) + ' a', { sizes: [4000, 8000] });
      assertLinearScaling('unmatched-tilde-no-closer', (n) => '~'.repeat(n) + ' a', { sizes: [4000, 8000] });
      assertLinearScaling('unmatched-star-spaced-no-closer', (n) => '*a '.repeat(n), { sizes: [2000, 4000] });
    });

    it('keeps unterminated links without ")" fast-path O(n)', () => {
      assertLinearScaling('unterminated-link-no-paren', (n) => '[a](b'.repeat(n), { sizes: [2000, 4000] });
      assertLinearScaling('unterminated-link-nested-brackets', (n) => '['.repeat(n) + 'a]()', { sizes: [2000, 4000] });
      assertLinearScaling('unterminated-image-nested-brackets', (n) => '!['.repeat(n) + 'a](b)', { sizes: [2000, 4000] });
    });

    it('keeps bounded reflink scans O(n)', () => {
      assertLinearScaling('reflink-tab-brackets', (n) => '[' + '\t][\t'.repeat(n), { sizes: [2000, 4000] });
      assertLinearScaling('reflink-escaped-open', (n) => '[' + 'a\\['.repeat(n) + '] \n\n[x]: /y', { sizes: [2000, 4000] });
      assertLinearScaling('reflink-nested-defs', (n) => '['.repeat(n) + 'a' + '][x]'.repeat(n) + '\n\n[x]: /y', { sizes: [1000, 2000] });
    });

    it('keeps block HTML type-7 unclosed attributes O(n)', () => {
      assertLinearScaling('block-html-type7-attrs', (n) => '<a ' + 'a="b" '.repeat(n) + 'x', { sizes: [4000, 8000] });
    });

    it('keeps non-table pipe lines and normal tables O(n)', () => {
      assertLinearScaling('table-align-bad-end', (n) => 'a|b\n' + ':-'.repeat(n) + 'x', { sizes: [4000, 8000] });
      assertLinearScaling('table-pipe-non-table', (n) => 'a|'.repeat(n) + '\n' + '-|'.repeat(n - 1) + 'x', { sizes: [4000, 8000] });
      assertLinearScaling('table-many-columns', (n) => '|' + 'a|'.repeat(n) + '\n|' + '-|'.repeat(n) + '\n|' + 'b|'.repeat(n), { sizes: [2000, 4000] });
      assertLinearScaling('table-many-rows', (n) => 'a|b\n-|-\n' + '1|2\n'.repeat(n), { sizes: [2000, 4000] });
    });

    it('keeps long GFM paragraphs, lazy single blockquotes, sibling lists, and repeated single backticks O(n)', () => {
      assertLinearScaling('lheading-long-paragraph-gfm', (n) => 'a\n'.repeat(n), { sizes: [4000, 8000] });
      assertLinearScaling('blockquote-lazy-single', (n) => '> a\n' + 'b\n'.repeat(n), { sizes: [4000, 8000] });
      assertLinearScaling('list-many-items', (n) => '- a\n'.repeat(n), { sizes: [2000, 4000] });
      assertLinearScaling('codespan-repeated-single', (n) => '` '.repeat(n), { sizes: [4000, 8000] });
    });
  });

  describe('P0-3 (PR #1): GFM extended autolink URL backpedal O(n) & semantics', () => {
    it('keeps all 7 GFM URL backpedal adversarial vectors strictly O(n)', () => {
      assertLinearScaling('p0-3-dots', (n) => 'http://a' + '.'.repeat(n), { sizes: [4000, 8000], maxMs: 80 });
      assertLinearScaling('p0-3-qmarks', (n) => 'http://a' + '?'.repeat(n), { sizes: [4000, 8000], maxMs: 80 });
      assertLinearScaling('p0-3-entities', (n) => 'http://a' + '&a;'.repeat(n), { sizes: [4000, 8000], maxMs: 80 });
      assertLinearScaling('p0-3-open-parens', (n) => 'http://a' + '('.repeat(n), { sizes: [4000, 8000], maxMs: 80 });
      assertLinearScaling('p0-3-close-parens', (n) => 'https://example.com/' + ')'.repeat(n), { sizes: [4000, 8000], maxMs: 80 });
      assertLinearScaling('p0-3-a-close-paren', (n) => 'https://example.com/' + 'a)'.repeat(n), { sizes: [4000, 8000], maxMs: 80 });
      assertLinearScaling('p0-3-xmpp-dots', (n) => 'xmpp:a@b.c/d' + '.'.repeat(n), { sizes: [4000, 8000], maxMs: 80 });
    });

    it('preserves exact GFM extended autolink trailing punctuation, paren, and entity semantics', () => {
      const m = new Marked(DEFAULT_GFM);
      const cases = [
        // Balanced and unmatched parentheses
        [
          'https://example.com/foo(bar)',
          '<a href="https://example.com/foo(bar)">https://example.com/foo(bar)</a>',
        ],
        [
          'https://example.com/foo(bar))',
          '<a href="https://example.com/foo(bar)">https://example.com/foo(bar)</a>)',
        ],
        [
          'https://example.com/foo(a(b))',
          '<a href="https://example.com/foo(a(b))">https://example.com/foo(a(b))</a>',
        ],
        [
          '(https://example.com/foo(a(b)))',
          '(<a href="https://example.com/foo(a(b))">https://example.com/foo(a(b))</a>)',
        ],
        [
          'https://example.com/foo(bar',
          '<a href="https://example.com/foo(bar">https://example.com/foo(bar</a>',
        ],
        [
          'https://example.com/foo(',
          '<a href="https://example.com/foo(">https://example.com/foo(</a>',
        ],
        // Trailing entities, semicolons, and mixed punctuation
        [
          'https://example.com/foo?a=1&hl=en;',
          '<a href="https://example.com/foo?a=1&amp;hl=en">https://example.com/foo?a=1&amp;hl=en</a>;',
        ],
        [
          'https://example.com/foo&bar;.',
          '<a href="https://example.com/foo">https://example.com/foo</a>&bar;.',
        ],
        [
          'https://example.com/foo).',
          '<a href="https://example.com/foo">https://example.com/foo</a>).',
        ],
        [
          'https://example.com/foo.)',
          '<a href="https://example.com/foo">https://example.com/foo</a>.)',
        ],
        [
          'https://example.com/foo&#123;',
          '<a href="https://example.com/foo&amp;#123">https://example.com/foo&amp;#123</a>;',
        ],
        [
          'https://example.com/foo&;',
          '<a href="https://example.com/foo&amp;">https://example.com/foo&amp;</a>;',
        ],
        [
          'https://example.com/foo.;',
          '<a href="https://example.com/foo">https://example.com/foo</a>.;',
        ],
        [
          'https://example.com/foo;.',
          '<a href="https://example.com/foo">https://example.com/foo</a>;.',
        ],
        [
          'xmpp:a@b.c/d.....',
          '<a href="xmpp:a@b.c/d">xmpp:a@b.c/d</a>.....',
        ],
      ];

      for (const [input, expected] of cases) {
        assert.strictEqual(m.parseInline(input), expected, 'Mismatch for input: ' + input);
      }
    });

    it('retains fallback compatibility when a custom rules.inline._backpedal override is supplied', () => {
      const custom = new Marked(DEFAULT_GFM);
      custom.use({
        tokenizer: {
          url(src) {
            const origRules = this.rules;
            this.rules = {
              ...origRules,
              inline: {
                ...origRules.inline,
                // Custom rule that stops before '#' (unlike default GFM backpedal)
                _backpedal: /^[^#]+/,
              },
            };
            try {
              return Tokenizer.prototype.url.call(this, src);
            } finally {
              this.rules = origRules;
            }
          },
        },
      });

      assert.strictEqual(
        custom.parseInline('https://example.com/path#frag'),
        '<a href="https://example.com/path">https://example.com/path</a>#frag',
      );
      // Confirm global default rules were not polluted
      const clean = new Marked(DEFAULT_GFM);
      assert.strictEqual(
        clean.parseInline('https://example.com/path#frag'),
        '<a href="https://example.com/path#frag">https://example.com/path#frag</a>',
      );
    });
  });

  // Strict O(n) regression tests for P0-1, P0-2, P0-4, P0-5, P0-6 and P1-1..P1-5
  // will be appended here as each core fix lands in src/.
});
