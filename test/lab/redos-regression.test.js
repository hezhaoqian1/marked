import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { describe, it } from 'node:test';
import { Lexer, Marked, Tokenizer } from '../../lib/marked.esm.js';

const DEFAULT_GFM = { gfm: true, breaks: false, pedantic: false };
const COMMONMARK = { gfm: false, breaks: false, pedantic: false };
const GFM_BREAKS = { gfm: true, breaks: true, pedantic: false };
const PEDANTIC = { gfm: false, breaks: false, pedantic: true };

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
 *   markedInstance?: Marked,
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

  const markedInstance = config.markedInstance ?? new Marked(options);

  // Warm up V8 JIT on a tiny input before measuring
  markedInstance.parse(build(Math.min(16, n1)));

  const t1 = measureMs(markedInstance, build(n1));
  const t2 = measureMs(markedInstance, build(n2));

  assert.ok(
    t2 <= maxMs,
    name + ': exceeded time budget at n=' + n2 + ' (' + t2.toFixed(2) + 'ms > ' + maxMs + 'ms)',
  );

  if (t2 >= minNoiseFloorMs) {
    const ratio = t2 / Math.max(t1, 0.5);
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

  describe('D3 Anti-Faking Audit & PR #2 (P0-1 / P0-2 / PR #1-H6)', () => {
    it('keeps P0-1 blockquote, P0-2 list, and Hazard 4 deep-nested list-in-blockquote scaling bounded', () => {
      // P0-1: nested blockquote staircase (input bytes scale O(d^2); previously hung forever at d=30)
      assertLinearScaling(
        'p0-1-bq-staircase',
        (d) => Array.from({ length: d + 1 }, (_, i) => '>'.repeat(d - i) + 'a').join('\n'),
        { sizes: [25, 50], maxMs: 80, maxRatio: 5.0 },
      );

      // P0-1: alternating quoted/lazy blockquote lines
      assertLinearScaling(
        'p0-1-bq-alternating-lazy',
        (n) => '> a\nb\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );

      // P0-1: blockquote with list + lazy continuation lines
      assertLinearScaling(
        'p0-1-bq-list-lazy',
        (n) => '> - a\n' + 'b\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );

      // P0-2: deep nested list + lazy line (down from cubic O(n^3) 160ms at n=320;
      // maxRatio 5.2 reflects the Theta(n^2) AST/HTML string-materialization lower bound 4x
      // while safely rejecting the Theta(n^3) 8x blowup)
      assertLinearScaling(
        'p0-2-list-deep-lazy',
        (n) => '- '.repeat(n) + 'a\nb',
        { sizes: [160, 320], maxMs: 80, maxRatio: 5.2 },
      );

      // P0-2: long dash run inside list item + lazy line
      assertLinearScaling(
        'p0-2-list-long-dashes',
        (n) => '- ' + '-'.repeat(n) + 'a\nb',
        { sizes: [5000, 10000], maxMs: 80, maxRatio: 2.9 },
      );

      // Hazard 4: deep nested list inside blockquote + many lazy lines
      assertLinearScaling(
        'h4-bq-deep-list-lazy',
        (n) => '> ' + '- '.repeat(200) + 'a\n' + 'b\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );
    });

    it('Hazard 1: separates paragraphs on blank quoted lines after lazy continuation', () => {
      const m = new Marked(DEFAULT_GFM);

      const md1 = '> > a\nb\n> >\n> > c';
      assert.strictEqual(
        m.parse(md1),
        '<blockquote>\n<blockquote>\n<p>a\nb</p>\n<p>c</p>\n</blockquote>\n</blockquote>\n',
      );
      const tokens1 = Lexer.lex(md1, { ...DEFAULT_GFM });
      assert.strictEqual(tokens1.length, 1);
      assert.strictEqual(tokens1[0].type, 'blockquote');
      const inner1 = tokens1[0].tokens[0];
      assert.strictEqual(inner1.type, 'blockquote');
      assert.deepStrictEqual(
        inner1.tokens.map((t) => t.type),
        ['paragraph', 'space', 'paragraph'],
      );
      assert.strictEqual(inner1.tokens[0].text, 'a\nb');
      assert.strictEqual(inner1.tokens[1].raw, '\n\n');
      assert.strictEqual(inner1.tokens[2].text, 'c');

      const md2 = '> > > a\nb\n> >\n> > c';
      assert.strictEqual(
        m.parse(md2),
        '<blockquote>\n<blockquote>\n<blockquote>\n<p>a\nb</p>\n</blockquote>\n<p>c</p>\n</blockquote>\n</blockquote>\n',
      );
    });

    it('Hazard 2: preserves outer blockquote.text AST integrity across lazy continuations', () => {
      const t1 = Lexer.lex('> > a\nb\n> > c', { ...DEFAULT_GFM });
      assert.strictEqual(t1[0].type, 'blockquote');
      assert.strictEqual(t1[0].text, '> a\nb\n> c');
      assert.strictEqual(t1[0].text, t1[0].tokens[0].raw);

      const t2 = Lexer.lex('> > a\nb\n> > > c', { ...DEFAULT_GFM });
      assert.strictEqual(t2[0].type, 'blockquote');
      assert.strictEqual(t2[0].text, '> a\nb\n> > c');
      assert.strictEqual(t2[0].text, t2[0].tokens[0].raw);
    });

    it('Hazard 3: preserves all differential-oracle list+blockquote continuations, Ex 292, tasks, and custom block.hr', () => {
      const mGfm = new Marked(DEFAULT_GFM);
      const mPedantic = new Marked(PEDANTIC);

      // doc#61 repro (CommonMark §5.1): unquoted `   b` after closed HTML block in nested blockquote
      // closes outer blockquote; `  > #### h` starts a separate blockquote
      const md61 = '> * a\n>   > <![CDATA[x]]>\n   b\n  > #### h';
      assert.strictEqual(
        mGfm.parse(md61),
        '<blockquote>\n<ul>\n<li>a<blockquote>\n<![CDATA[x]]></blockquote>\n</li>\n</ul>\n</blockquote>\n<p>   b</p>\n<blockquote>\n<h4>h</h4>\n</blockquote>\n',
      );
      const tok61 = Lexer.lex(md61, { ...DEFAULT_GFM });
      assert.strictEqual(tok61.length, 3);
      assert.strictEqual(tok61[0].type, 'blockquote');
      assert.strictEqual(tok61[1].type, 'paragraph');
      assert.strictEqual(tok61[2].type, 'blockquote');

      // doc#88 repro 1 (CommonMark §5.1): unquoted `  c` after heading in nested list closes blockquote
      const md88a = '> - a\n>   - # h\n  c';
      assert.strictEqual(
        mGfm.parse(md88a),
        '<blockquote>\n<ul>\n<li>a<ul>\n<li><h1>h</h1>\n</li>\n</ul>\n</li>\n</ul>\n</blockquote>\n<p>  c</p>\n',
      );
      const tok88a = Lexer.lex(md88a, { ...DEFAULT_GFM });
      assert.strictEqual(tok88a.length, 2);
      assert.strictEqual(tok88a[0].type, 'blockquote');
      assert.strictEqual(tok88a[1].type, 'paragraph');

      // doc#88 repro 2 (CommonMark §5.1 Ex. 238): unquoted 4-space `    - c` is lazy paragraph continuation of `b`
      const md88b = '> - a\n>   - b\n    - c';
      assert.strictEqual(
        mGfm.parse(md88b),
        '<blockquote>\n<ul>\n<li>a<ul>\n<li>b\n- c</li>\n</ul>\n</li>\n</ul>\n</blockquote>\n',
      );

      // doc#379 repro 1 (CommonMark §5.1): unquoted `  ======` stays lazy text; quoted `>   ======` becomes <h1>
      assert.strictEqual(
        mGfm.parse('> - a\n  ======'),
        '<blockquote>\n<ul>\n<li>a\n======</li>\n</ul>\n</blockquote>\n',
      );
      assert.strictEqual(
        mGfm.parse('> - a\n>   ======'),
        '<blockquote>\n<ul>\n<li><h1>a</h1>\n</li>\n</ul>\n</blockquote>\n',
      );

      // doc#379 repro 2: lazy setext under indent=3 keeps '======' without leading spaces or <h1>
      assert.strictEqual(
        mGfm.parse('> 1) a\n>    b\n  ======'),
        '<blockquote>\n<ol>\n<li>a\nb\n======</li>\n</ol>\n</blockquote>\n',
      );
      assert.strictEqual(
        mGfm.parse('> 1) a\n  ======'),
        '<blockquote>\n<ol>\n<li>a\n======</li>\n</ol>\n</blockquote>\n',
      );

      // pedantic doc#100 repro: lazy continuation into nested blockquote
      assert.strictEqual(
        mPedantic.parse('> - > a\n  | :---: |'),
        '<blockquote>\n<ul>\n<li><blockquote>\n<p>a\n  | :---: |</p>\n</blockquote>\n</li>\n</ul>\n</blockquote>\n',
      );

      // pedantic doc#108 repros: unquoted `  *not em*` after open HTML block closes outer blockquote
      assert.strictEqual(
        mPedantic.parse('> 4. foo\n>   <section>\n  *not em*\n >  </section>'),
        '<blockquote>\n<ol start="4">\n<li>foo<section></li>\n</ol>\n</blockquote>\n<p>  <em>not em</em></p>\n<blockquote>\n<p> </section></p>\n</blockquote>\n',
      );
      assert.strictEqual(
        mPedantic.parse('> 4. foo\n>   <section>\n  *not em*\n>   </section>'),
        '<blockquote>\n<ol start="4">\n<li>foo<section></li>\n</ol>\n</blockquote>\n<p>  <em>not em</em></p>\n<blockquote>\n<p>  </section></p>\n</blockquote>\n',
      );

      // CommonMark Example 292: nested blockquote inside ordered list inside blockquote with lazy continuation
      const ex292 = '> 1. > Blockquote\ncontinued here.';
      assert.strictEqual(
        mGfm.parse(ex292),
        '<blockquote>\n<ol>\n<li><blockquote>\n<p>Blockquote\ncontinued here.</p>\n</blockquote>\n</li>\n</ol>\n</blockquote>\n',
      );
      const tok292 = Lexer.lex(ex292, { ...DEFAULT_GFM });
      assert.strictEqual(tok292[0].tokens[0].type, 'list');
      assert.strictEqual(tok292[0].tokens[0].items[0].tokens[0].type, 'blockquote');
      assert.strictEqual(tok292[0].tokens[0].items[0].tokens[0].tokens[0].text, 'Blockquote\ncontinued here.');

      // Task list inside blockquote (tight + loose)
      assert.strictEqual(
        mGfm.parse('> - [x] task\nlazy'),
        '<blockquote>\n<ul>\n<li><input checked="" disabled="" type="checkbox"> task\nlazy</li>\n</ul>\n</blockquote>\n',
      );
      assert.strictEqual(
        mGfm.parse('> - [x] task\n>\n> - [ ] second\nlazy'),
        '<blockquote>\n<ul>\n<li><p><input checked="" disabled="" type="checkbox"> task</p>\n</li>\n<li><p><input disabled="" type="checkbox"> second\nlazy</p>\n</li>\n</ul>\n</blockquote>\n',
      );

      // Custom rules.block.hr override fallback compatibility
      const customHr = new Marked(DEFAULT_GFM);
      customHr.use({
        tokenizer: {
          list(src) {
            const origRules = this.rules;
            this.rules = {
              ...origRules,
              block: {
                ...origRules.block,
                hr: /^ {0,3}(?:%[ \t]*){3,}(?:\n+|$)/,
              },
            };
            try {
              return Tokenizer.prototype.list.call(this, src);
            } finally {
              this.rules = origRules;
            }
          },
        },
      });
      assert.strictEqual(
        customHr.parse('- %%%\nb'),
        '<ul>\n<li><hr>\n</li>\n</ul>\n<p>b</p>\n',
      );
      assert.strictEqual(
        mGfm.parse('- %%%\nb'),
        '<ul>\n<li>%%%\nb</li>\n</ul>\n',
      );
    });

    it('Hazard 5: preserves custom tokenizer.list and tokenizer.blockquote extension override precedence', () => {
      const listSeen = [];
      const customList = new Marked(DEFAULT_GFM);
      customList.use({
        tokenizer: {
          list(src) {
            listSeen.push(src);
            return false;
          },
        },
      });
      const listHtml = customList.parse('> - a\n> - c\nd');
      assert.ok(listSeen.length >= 1, 'custom tokenizer.list override must be invoked for list-in-blockquote continuations');
      assert.ok(
        listSeen.some((s) => s.includes('d')),
        'custom tokenizer.list override must receive lazy continuation lines',
      );
      assert.strictEqual(
        listHtml,
        '<blockquote>\n<ul>\n<li>a</li>\n<li>c\nd</li>\n</ul>\n</blockquote>\n',
      );

      const bqSeen = [];
      const customBq = new Marked(DEFAULT_GFM);
      customBq.use({
        tokenizer: {
          blockquote(src) {
            bqSeen.push(src);
            return false;
          },
        },
      });
      const bqHtml = customBq.parse('> > a\nb\n> > c');
      assert.ok(bqSeen.length >= 2, 'custom tokenizer.blockquote override must be invoked for outer and nested blockquotes');
      assert.ok(
        bqSeen.some((s) => !s.startsWith('> >') && s.includes('b') && s.includes('c')),
        'custom tokenizer.blockquote override must receive nested lazy continuation lines',
      );
      assert.strictEqual(
        bqHtml,
        '<blockquote>\n<blockquote>\n<p>a\nb\nc</p>\n</blockquote>\n</blockquote>\n',
      );
    });

    it('Hazard 6: keeps cloned _backpedal O(n) and degrades empty backpedal matches gracefully', () => {
      const clonedBackpedalMarked = new Marked(DEFAULT_GFM);
      clonedBackpedalMarked.use({
        tokenizer: {
          url(src) {
            const origRules = this.rules;
            const origBp = origRules.inline._backpedal;
            this.rules = {
              ...origRules,
              inline: {
                ...origRules.inline,
                _backpedal: new RegExp(origBp.source, origBp.flags),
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

      assertLinearScaling(
        'h6-cloned-backpedal-dots',
        (n) => 'https://a.b/' + '.'.repeat(n),
        { sizes: [4000, 8000], maxMs: 40, markedInstance: clonedBackpedalMarked },
      );

      assert.strictEqual(
        clonedBackpedalMarked.parseInline('https://example.com/foo(a(b))'),
        '<a href="https://example.com/foo(a(b))">https://example.com/foo(a(b))</a>',
      );
      assert.strictEqual(
        clonedBackpedalMarked.parseInline('https://example.com/foo(bar'),
        '<a href="https://example.com/foo(bar">https://example.com/foo(bar</a>',
      );

      // Custom rules.inline.url matching punctuation-only '???' with default _backpedal must not infinite-loop
      const emptyMatchMarked = new Marked(DEFAULT_GFM);
      emptyMatchMarked.use({
        tokenizer: {
          url(src) {
            const origRules = this.rules;
            this.rules = {
              ...origRules,
              inline: {
                ...origRules.inline,
                url: /^\?+/,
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

      assert.strictEqual(emptyMatchMarked.parse('???'), '<p>???</p>\n');
      assert.strictEqual(new Marked(DEFAULT_GFM).parse('???'), '<p>???</p>\n');
    });

    it('D3 re-review Bugs 1–3: stripDepth>0 blockquote interruption, indented leaf re-lex, and loose list merge', () => {
      const mGfm = new Marked(DEFAULT_GFM);

      // Bug 1: inner blockquote interruption at stripDepth > 0
      assert.strictEqual(
        mGfm.parse('> > - a\n  x\n>\n>   y'),
        '<blockquote>\n<blockquote>\n<ul>\n<li>a\nx</li>\n</ul>\n</blockquote>\n<p>  y</p>\n</blockquote>\n',
      );
      assert.strictEqual(
        mGfm.parse('> > - a\n  x\n>   - b'),
        '<blockquote>\n<blockquote>\n<ul>\n<li>a\nx</li>\n</ul>\n</blockquote>\n<ul>\n<li>b</li>\n</ul>\n</blockquote>\n',
      );
      assert.strictEqual(
        mGfm.parse('> > - a\n  x\n>   # h'),
        '<blockquote>\n<blockquote>\n<ul>\n<li>a\nx</li>\n</ul>\n</blockquote>\n<h1>h</h1>\n</blockquote>\n',
      );
      assert.strictEqual(
        mGfm.parse('> > - a\n  x\n>   ---'),
        '<blockquote>\n<blockquote>\n<ul>\n<li>a\nx</li>\n</ul>\n</blockquote>\n<hr>\n</blockquote>\n',
      );

      // Bug 2: quoted indented trailing leaf re-lex in #appendDedentedLinesToItem (setext, table, indented/fenced code)
      // and CommonMark §5.1 lazyOnly guard on unquoted indented lines
      assert.strictEqual(
        mGfm.parse('> - a\nb\n>   ======'),
        '<blockquote>\n<ul>\n<li><h1>a\nb</h1>\n</li>\n</ul>\n</blockquote>\n',
      );
      assert.strictEqual(
        mGfm.parse('> - a\n  b\n  ======'),
        '<blockquote>\n<ul>\n<li>a\nb\n======</li>\n</ul>\n</blockquote>\n',
      );
      assert.strictEqual(
        mGfm.parse('> - a | b\n  ---|---'),
        '<blockquote>\n<ul>\n<li>a | b\n---|---</li>\n</ul>\n</blockquote>\n',
      );
      assert.strictEqual(
        mGfm.parse('> - a | b\n>   ---|---\n>   1 | 2'),
        '<blockquote>\n<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n</li>\n</ul>\n</blockquote>\n',
      );
      assert.strictEqual(
        mGfm.parse('> - a | b\n>   ---|---\n  1 | 2'),
        '<blockquote>\n<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n</table>\n</li>\n</ul>\n</blockquote>\n<p>  1 | 2</p>\n',
      );
      assert.strictEqual(
        mGfm.parse('> -     code1\n      code2'),
        '<blockquote>\n<ul>\n<li><pre><code>code1\n</code></pre>\n</li>\n</ul>\n</blockquote>\n<pre><code>  code2\n</code></pre>\n',
      );
      assert.strictEqual(
        mGfm.parse('> - ```js\n  x'),
        '<blockquote>\n<ul>\n<li><pre><code class="language-js"></code></pre>\n</li>\n</ul>\n</blockquote>\n<p>  x</p>\n',
      );

      // Bug 3: same-marker loose list merge inside nested list item (quoted) and lazy continuation (unquoted)
      assert.strictEqual(
        mGfm.parse('> 100. a\n>      - b\nx\n>\n>      - c\n>      - d'),
        '<blockquote>\n<ol start="100">\n<li>a<ul>\n<li><p>b\nx</p>\n</li>\n<li><p>c</p>\n</li>\n<li><p>d</p>\n</li>\n</ul>\n</li>\n</ol>\n</blockquote>\n',
      );
      assert.strictEqual(
        mGfm.parse('> 100. a\n>      - b\n>\n>      - c\n     - d'),
        '<blockquote>\n<ol start="100">\n<li>a<ul>\n<li><p>b</p>\n</li>\n<li><p>c\n- d</p>\n</li>\n</ul>\n</li>\n</ol>\n</blockquote>\n',
      );
    });
  });

  describe('D12 Surprise Audit & Commit #13 Priority #1A O(n) regressions', () => {
    it('D12 Hazard #4: keeps unescapeLinkLabel and isLabelEndInsideToken strictly O(n)', () => {
      assertLinearScaling(
        'd12-h4-unescape-link-label-backticks',
        (n) => '[' + '`'.repeat(n) + '](x)',
        { sizes: [5000, 10000], maxMs: 25, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'd12-h4-is-label-end-inside-token',
        (n) => '[<' + '`'.repeat(n) + '](x)',
        { sizes: [5000, 10000], maxMs: 25, maxRatio: 2.9 },
      );
    });

    it('D12 Hazard #6: keeps Tokenizer.blockquote non-continuable heading/hr strictly O(n)', () => {
      assertLinearScaling(
        'd12-h6-blockquote-heading-noncont',
        (n) => '> # h\nb\n'.repeat(n),
        { sizes: [1500, 3000], maxMs: 40, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'd12-h6-blockquote-hr-noncont',
        (n) => '> ---\nb\n'.repeat(n),
        { sizes: [1500, 3000], maxMs: 40, maxRatio: 2.9 },
      );
    });

    it('D17 Audit #3: keeps multi-chunk & nested non-continuable blockquotes strictly O(n)', () => {
      assertLinearScaling(
        'd17-blockquote-para-then-heading-noncont',
        (n) => '> a\nb\n> # h\nc\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 45, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'd17-blockquote-list-heading-noncont',
        (n) => '> - # h\nb\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 45, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'd17-blockquote-list-empty-noncont',
        (n) => '> - \nb\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 45, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'd17-blockquote-nested-blank-noncont',
        (n) => '> > a\n> >\nb\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 45, maxRatio: 2.9 },
      );
    });

    it('Commit #13 P0-4: keeps GFM email & inline.gfm.text adversarial scans strictly O(n)', () => {
      assertLinearScaling(
        'p0-4-email-underscore-at',
        (n) => 'a_'.repeat(n) + '@',
        { sizes: [4000, 8000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p0-4-email-underscore-no-at',
        (n) => 'a_'.repeat(n),
        { sizes: [4000, 8000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p0-4-email-bang-at',
        (n) => '!'.repeat(n) + '@',
        { sizes: [4000, 8000], maxMs: 80, maxRatio: 2.9 },
      );
    });

    it('Commit #13 P1-2: keeps trailing whitespace & breaks inline text scans strictly O(n)', () => {
      assertLinearScaling(
        'p1-2-trailing-spaces-gfm',
        (n) => 'a' + ' '.repeat(n) + '\n ',
        { sizes: [5000, 10000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-2-trailing-spaces-cm',
        (n) => 'a' + ' '.repeat(n) + '\n ',
        { sizes: [5000, 10000], options: COMMONMARK, maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-2-repeated-hardbreaks',
        (n) => 'a' + '  \n'.repeat(n),
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-2-breaks-trailing-space',
        (n) => 't' + ' '.repeat(n) + '/_',
        { sizes: [5000, 10000], options: GFM_BREAKS, maxMs: 80, maxRatio: 2.9 },
      );
    });

    it('Commit #13 P1-1: keeps unclosed inline HTML comment/PI/declaration/CDATA strictly O(n)', () => {
      assertLinearScaling(
        'p1-1-unclosed-comment',
        (n) => 'a' + '<!--'.repeat(n),
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-1-unclosed-pi',
        (n) => 'a' + '<?'.repeat(n),
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-1-unclosed-decl',
        (n) => 'a' + '<!a '.repeat(n),
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-1-unclosed-cdata',
        (n) => 'a' + '<![CDATA['.repeat(n),
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
    });

    it('Commit #13 P0-6: keeps GFM paren-title and pedantic link scans strictly O(n)', () => {
      assertLinearScaling(
        'p0-6-link-paren-title',
        (n) => '[a](b ('.repeat(n) + ')',
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p0-6-link-pedantic-singleline',
        (n) => '[a](b'.repeat(n) + ')',
        { sizes: [2000, 4000], options: PEDANTIC, maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p0-6-link-pedantic-multiline',
        (n) => '[a](b\n'.repeat(n) + ')',
        { sizes: [2000, 4000], options: PEDANTIC, maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p0-6-link-pedantic-nested-brackets',
        (n) => '[[a]](b'.repeat(n) + ')',
        { sizes: [1500, 3000], options: PEDANTIC, maxMs: 40, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p0-6-link-pedantic-escaped-label',
        (n) => '[\\a](b'.repeat(n) + ')',
        { sizes: [1500, 3000], options: PEDANTIC, maxMs: 40, maxRatio: 2.9 },
      );
    });

    it('Commit #13 P1-5: keeps distinct unmatched backtick runs O(bytes)', () => {
      // Input length for k distinct runs is k*(k+1)/2 + k (~4x bytes when doubling k),
      // so O(bytes) scales <= ~4.0x while O(k^3) scales ~8.0x and blows past 80ms.
      assertLinearScaling(
        'p1-5-codespan-distinct-runs',
        (k) => Array.from({ length: k }, (_, i) => '`'.repeat(i + 1) + 'a').join(''),
        { sizes: [120, 240], maxMs: 80, maxRatio: 5.5 },
      );
    });

    it('Commit #15 P0-5: keeps emStrong and del delimiter scans strictly O(n)', () => {
      assertLinearScaling(
        'p0-5-star-run',
        (n) => '*'.repeat(n) + 'a*',
        { sizes: [2000, 4000], maxMs: 40, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p0-5-star-spaced',
        (n) => '*a '.repeat(n) + 'a*',
        { sizes: [1000, 2000], maxMs: 40, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p0-5-strong-spaced-sgl',
        (n) => '**a '.repeat(n) + 'a*',
        { sizes: [1000, 2000], maxMs: 40, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p0-5-strong-spaced-dbl',
        (n) => '**a '.repeat(n) + 'a**',
        { sizes: [1000, 2000], maxMs: 40, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p0-5-under-spaced',
        (n) => '_a '.repeat(n) + 'a_',
        { sizes: [1000, 2000], maxMs: 40, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p0-5-tilde-spaced',
        (n) => '~a '.repeat(n) + 'a~',
        { sizes: [1000, 2000], maxMs: 40, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p0-5-dbl-tilde-sgl',
        (n) => '~~a '.repeat(n) + 'a~',
        { sizes: [1000, 2000], maxMs: 40, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p0-5-sgl-tilde-dbl',
        (n) => '~a '.repeat(n) + 'a~~',
        { sizes: [1000, 2000], maxMs: 40, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p0-5-alnum-under-run',
        (n) => 'a' + '_'.repeat(n) + 'b_',
        { sizes: [4000, 8000], maxMs: 40, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p0-5-alnum-under-punct',
        (n) => 'a' + '_'.repeat(n) + '!_',
        { sizes: [4000, 8000], maxMs: 40, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p0-5-alnum-star-punct',
        (n) => 'a' + '*'.repeat(n) + '!*',
        { sizes: [4000, 8000], maxMs: 40, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p0-5-alnum-under-pedantic',
        (n) => 'a' + '_'.repeat(n) + 'b_',
        { sizes: [4000, 8000], options: PEDANTIC, maxMs: 40, maxRatio: 2.9 },
      );
    });
    it('Commit #18 P1-3 / P1-6: keeps block lheading setext scans and all non-pedantic closer-bypasses strictly O(n)', () => {
      // P1-3: GFM rejected table header -> lheadingGfm full-doc scan + closer-bypass variants
      assertLinearScaling(
        'p1-3-table-rejected-lheading',
        (n) => 'a | b\n:-:\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-3-closer-bypass',
        (n) => 'a | b\n:-:\n'.repeat(n) + '\nc\n---\n',
        { sizes: [1000, 2000], maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-3-noblank-hash-closer-bypass',
        (n) => 'a | b\n:-:\n'.repeat(n) + '# h\nc\n---\n',
        { sizes: [1000, 2000], maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-3-noblank-hr-closer-bypass',
        (n) => 'a | b\n:-:\n'.repeat(n) + '***\nc\n---\n',
        { sizes: [1000, 2000], maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-3-noblank-html-closer-bypass',
        (n) => 'a | b\n:-:\n'.repeat(n) + '<div>\nc\n---\n',
        { sizes: [1000, 2000], maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-3-noblank-table-closer-bypass',
        (n) => 'a | b\n:-:\n'.repeat(n) + '|---|\nc\n---\n',
        { sizes: [1000, 2000], maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-3-u2028-underline-closer-bypass',
        (n) => 'a | b\n:-:\n'.repeat(n) + '\u2028\n---\n',
        { sizes: [1000, 2000], maxMs: 60, maxRatio: 2.9 },
      );

      // P1-6: tight-list lazy & multiline continuation + closer-bypass variants
      assertLinearScaling(
        'p1-6-list-lazy',
        (n) => '- a\n' + 'b\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-6-list-multiline',
        (n) => '- a\n' + '  b\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-6-list-blank-closer-bypass',
        (n) => '- a\n' + '  b\n'.repeat(n) + '\n  c\n  ---\n',
        { sizes: [1000, 2000], maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-6-list-hash-closer-bypass',
        (n) => '- a\n' + '  b\n'.repeat(n) + '  # h\n  c\n  ---\n',
        { sizes: [1000, 2000], maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-6-list-hr-closer-bypass',
        (n) => '- a\n' + '  b\n'.repeat(n) + '  ***\n  c\n  ---\n',
        { sizes: [1000, 2000], maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-6-list-html-closer-bypass',
        (n) => '- a\n' + '  b\n'.repeat(n) + '  <div>\n  c\n  ---\n',
        { sizes: [1000, 2000], maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-6-list-table-closer-bypass',
        (n) => '- a\n' + '  b\n'.repeat(n) + '  |---|\n  c\n  ---\n',
        { sizes: [1000, 2000], maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-6-list-u2028-closer-bypass',
        (n) => '- a\n' + '  b\n'.repeat(n) + '  x\u2028\n  c\n  ---\n',
        { sizes: [1000, 2000], maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-6-list-u2028-underline-closer-bypass',
        (n) => '- a\n' + '  b\n'.repeat(n) + '  \u2028\n  ---\n',
        { sizes: [1000, 2000], maxMs: 60, maxRatio: 2.9 },
      );

      // P1-4 base + all pedantic closer-bypass variants (Commit #20)
      assertLinearScaling(
        'p1-4-pedantic-para-lheading',
        (n) => 'a\n'.repeat(n),
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-4-pedantic-blank-closer-bypass',
        (n) => 'a\n'.repeat(n) + '\n\nb\n---\n',
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-4-pedantic-multipara-closer-bypass',
        (n) => 'a\n\n'.repeat(n) + 'b\n---\n',
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-4-pedantic-hash-closer-bypass',
        (n) => 'a\n'.repeat(n) + '# h\nb\n---\n',
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-4-pedantic-hr-closer-bypass',
        (n) => 'a\n'.repeat(n) + '***\nb\n---\n',
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-4-pedantic-bq-closer-bypass',
        (n) => 'a\n'.repeat(n) + '> q\nb\n---\n',
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-4-pedantic-html-closer-bypass',
        (n) => 'a\n'.repeat(n) + '<div>\nb\n---\n',
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-4-pedantic-ol-closer-bypass',
        (n) => 'a\n'.repeat(n) + '2. x\nb\n---\n',
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-4-pedantic-fence-closer-bypass',
        (n) => 'a\n'.repeat(n) + '```\nb\n---\n',
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-4-pedantic-ul-closer-bypass',
        (n) => 'a\n'.repeat(n) + '- x\nb\n---\n',
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-4-pedantic-nbsp-closer-bypass',
        (n) => 'a\n'.repeat(n) + '\u00a0\nb\n---\n',
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-4-pedantic-u2028-closer-bypass',
        (n) => 'a\n'.repeat(n) + 'x\u2028\nb\n---\n',
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-4-pedantic-digit-lead-bypass',
        (n) => '0\n'.repeat(n) + 'b\n---\n',
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-4-pedantic-space-lead-bypass',
        (n) => ' a\n'.repeat(n) + 'b\n---\n',
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-4-pedantic-star-lead-bypass',
        (n) => '*a\n'.repeat(n) + 'b\n---\n',
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-4-pedantic-plain-setext-tail',
        (n) => 'a\n'.repeat(n) + 'b\n---\n',
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-4-pedantic-repeated-heading',
        (n) => 'a\n# h\n'.repeat(n),
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'p1-4-pedantic-repeated-hr',
        (n) => 'a\n***\n'.repeat(n),
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 60, maxRatio: 2.9 },
      );
    });

    it('Audit #2 F1 & F4: keeps tight lists, lazy blockquotes, and unclosed < HTML mask strictly O(n)', () => {
      assertLinearScaling(
        'audit2-f1-tight-list-lines',
        (n) => '- a\n' + '  abcdefg\n'.repeat(n),
        { sizes: [8000, 16000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'audit2-f1-tight-list-codespan-lines',
        (n) => '- a\n' + '  ```a```\n'.repeat(n),
        { sizes: [4000, 8000], maxMs: 60, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'audit2-f1-bq-lazy-chunks',
        (n) => '> a\nb\n'.repeat(n),
        { sizes: [4000, 8000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'audit2-f4-unclosed-lt-mask',
        (n) => '*' + '<a'.repeat(n) + '*',
        { sizes: [10000, 20000], maxMs: 80, maxRatio: 2.9 },
      );
    });

    it('Audit #3 F1 & F2: keeps blockquote-list colon/table-delim/plain alternating lazy lines strictly O(n)', () => {
      assertLinearScaling(
        'audit3-f1-bq-list-colon',
        (n) => '> - a\n' + 'x\n>   key: val\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'audit3-f1-bq-list-unmatched-table-delim',
        (n) => '> - a\n' + 'x\n>   --- | ---\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'audit3-f1-bq-list-pipe',
        (n) => '> - a\n' + 'x\n>   |\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'audit3-f2-bq-list-alternating-plain',
        (n) => '> - a\n' + 'x\n>   y\n'.repeat(n),
        { sizes: [8000, 16000], maxMs: 120, maxRatio: 2.6 },
      );
      assertLinearScaling(
        'audit3-f2-nested-bq-list-alternating',
        (n) => '> > - a\n' + '> x\n> >   y\n'.repeat(n),
        { sizes: [4000, 8000], maxMs: 80, maxRatio: 2.6 },
      );
      assertLinearScaling(
        'blocking1-list-1line-def-table',
        (n) => '- a\n' + '[k]: /u\n  :---\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'blocking1-bq-list-pipe-def-table',
        (n) => '> - a\n' + '[k]: /u|b\n>   --- | ---\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'blocking1-list-2line-def-table',
        (n) => '- a\n' + '[k]:\n/u\n  :---\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'blocking1-bq-list-2line-def-table',
        (n) => '> - a\n' + '[k]:\n/u\n>   :---\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'blocking2-unclosed-def-label-lazy',
        (n) => '- [a\n' + 'x\n'.repeat(n),
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'blocking2-unclosed-def-label-colon',
        (n) => '- [a\n' + 'x]:\n'.repeat(n),
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'blocking2-bq-unclosed-def-label',
        (n) => '> - [a\n' + 'x\n>   y\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'blocking2-list-unclosed-def-alternating',
        (n) => '- [k\n' + 'x\n  a\n'.repeat(n),
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'audit3-f5-pedantic-unclosed-link-newline',
        (n) => '[a]('.repeat(n) + '\n)',
        { sizes: [2000, 4000], options: PEDANTIC, maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'audit3-f5-pedantic-unclosed-link-paren',
        (n) => '[a]('.repeat(n) + ')',
        { sizes: [2000, 4000], options: PEDANTIC, maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'audit3-f5-pedantic-masked-unclosed-link',
        (n) => '[`]`](' + '[a]('.repeat(n) + ')',
        { sizes: [2000, 4000], options: PEDANTIC, maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'issue4295-midrun-long-run-balanced',
        (n) => '*'.repeat(3 * n + 1) + 'x**y' + ' *a a* '.repeat(n) + ' a** '.repeat(n),
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'issue4295-midrun-alt-2-5',
        (n) => '****' + 'x**y*****'.repeat(n) + 'z**',
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'issue4267-def-label-many-lines-atx',
        (n) => '[a\n' + 'x\n'.repeat(n) + '# b]: /u',
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'issue4267-def-title-many-lines-setext',
        (n) => '[foo]: /u\n"' + 'a\n'.repeat(n) + '===\nc"',
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'issue4267-def-gfm-mismatch-table-repeat',
        (n) => '[foo]: /u\n"' + 'bar\n--- | ---\n'.repeat(n) + 'baz"',
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'list-nested-trailing-spaces-lazy',
        (n) => '* - a  \n' + '  b  \n'.repeat(n) + 'lazy',
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'bq-list-trailing-spaces-lazy-repeat',
        (n) => ('> - b  \nhello\n\n').repeat(n),
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'def-after-indented-repeat',
        (n) => ('[k]: /u\n    foo\n').repeat(n),
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'def-after-indented-lheading-tail',
        (n) => '[k]: /u\n' + '    foo\n'.repeat(n) + '===',
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'def-after-list-html-repeat',
        (n) => ('[k]: /u\n*\n[k]: /u\n<span>\n').repeat(n),
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'bq-unclosed-def-lazy-lines',
        (n) => '> [a\n' + 'x\n> y\n'.repeat(n) + '> # h',
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'bq-multiline-def-before-heading-repeat',
        (n) => ('> [k]:\n/u\n> # h\n\n').repeat(n),
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'image-alt-soft-break-leading-spaces',
        (n) => '![' + ' '.repeat(n) + 'a\n b](/img)',
        { sizes: [10000, 20000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'image-alt-soft-break-repeat-spaces',
        (n) => '![' + 'a \n   '.repeat(n) + 'b](/img)',
        { sizes: [4000, 8000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'image-alt-soft-break-tabs-spaces',
        (n) => '![' + ('a' + ' '.repeat(8) + '\n' + '\t '.repeat(8)).repeat(n) + 'b](/img)',
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'image-alt-soft-break-ncr-spaces',
        (n) => '![&#10;' + ' '.repeat(n) + 'a\n b](/img)',
        { sizes: [10000, 20000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'def-after-many-indented-spaces-fail',
        (n) => '[k]: /u\n' + ' '.repeat(n) + 'a',
        { sizes: [10000, 20000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'def-after-indented-spaces-bracket-fail',
        (n) => '[k]: /u\n' + ' '.repeat(n) + '[unclosed',
        { sizes: [10000, 20000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'def-after-many-indented-defs-chain',
        (n) => '[k0]: /u\n' + '    [k]: /v\n'.repeat(n),
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'def-after-mixed-tabs-spaces-fail',
        (n) => '[k]: /u\n' + '  \t '.repeat(n) + '[x',
        { sizes: [4000, 8000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'issue4286-nested-triple-star',
        (n) => '***a '.repeat(n) + 'a***',
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'issue4286-deep-star-nest',
        (n) => '*'.repeat(n) + 'a' + '*'.repeat(n),
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'issue4286-interleaved-openers-bottom',
        (n) => '**a *b _c ~d '.repeat(n) + 'x',
        { sizes: [1000, 2000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'issue4286-open-und-email-fail',
        (n) => '_' + 'a@b '.repeat(n) + '_',
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      // Audit #4 Finding #1: fallback #delimSpan O(n) for pedantic and inline extensions
      assertLinearScaling(
        'issue4286-pedantic-spaced-stars',
        (n) => '***a '.repeat(n) + 'a***',
        { sizes: [1000, 2000], options: PEDANTIC, maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'issue4286-pedantic-run-star',
        (n) => '*'.repeat(n) + 'a*',
        { sizes: [2000, 4000], options: PEDANTIC, maxMs: 80, maxRatio: 2.9 },
      );
      const noopExt = new Marked({
        ...DEFAULT_GFM,
        extensions: [{ name: 'noop', level: 'inline', start() { return -1; }, tokenizer() {} }],
      });
      assertLinearScaling(
        'issue4286-ext-inline-spaced-stars',
        (n) => '***a '.repeat(n) + 'a***',
        { sizes: [1000, 2000], markedInstance: noopExt, maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'issue4286-ext-inline-spaced-tildes',
        (n) => '~~a '.repeat(n) + 'b~',
        { sizes: [1000, 2000], markedInstance: noopExt, maxMs: 80, maxRatio: 2.9 },
      );
      // Audit #4 Finding #2: open delimiter + non-email local chars before @
      assertLinearScaling(
        'issue4286-open-und-bracket-at',
        (n) => '_a ' + '['.repeat(n) + '@a.b_',
        { sizes: [10000, 20000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'issue4286-open-und-bs-at',
        (n) => '_a ' + '\\a'.repeat(n / 2) + '@a.b_',
        { sizes: [10000, 20000], maxMs: 80, maxRatio: 2.9 },
      );
      // Audit #4 Re-Review Findings #1-#3: clipped prefix URL cache, repeated @, cached lastIndexOf
      assertLinearScaling(
        'issue4286-clipped-http-bang-star',
        (n) => '*a ' + 'http://!'.repeat(n) + '*',
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'issue4286-clipped-xmpp-star',
        (n) => '*a ' + 'xmpp:'.repeat(n) + 'x*',
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'issue4286-open-und-repeated-at',
        (n) => '_a ' + 'a@'.repeat(n) + 'x_',
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'issue4286-pedantic-trailing-x',
        (n) => '*a '.repeat(n) + '* ' + 'x'.repeat(n * 10),
        { sizes: [1500, 3000], options: PEDANTIC, maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'issue4286-ext-inline-trailing-x',
        (n) => '~a '.repeat(n) + 'x'.repeat(n * 10),
        { sizes: [1500, 3000], markedInstance: noopExt, maxMs: 80, maxRatio: 2.9 },
      );
      // Rank #5: trailing hard line breaks in link/image labels stay strictly O(n)
      assertLinearScaling(
        'rank5-link-bs-a',
        (n) => '[' + '\\a'.repeat(n) + ']()',
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'rank5-link-sp-nl-sp',
        (n) => '[' + ' '.repeat(n) + '\n' + ' '.repeat(n) + ']()',
        { sizes: [5000, 10000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'rank5-link-2sp-bs',
        (n) => '[' + '  \\'.repeat(n) + '  \n]()',
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'rank5-breaks-sp-a-nl',
        (n) => '[' + ' '.repeat(n) + 'a\n]()',
        { sizes: [5000, 10000], options: GFM_BREAKS, maxMs: 80, maxRatio: 2.9 },
      );
      const inlineMarked = new Marked(DEFAULT_GFM);
      const inlineRunner = { parse: (s) => inlineMarked.parseInline(s) };
      assertLinearScaling(
        'rank5-parseInline-sp-nlnl',
        (n) => '[' + ' '.repeat(n) + '\n\n]()',
        { sizes: [5000, 10000], markedInstance: inlineRunner, maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'rank5-parseInline-2sp-nl-rep',
        (n) => '[' + '  \n'.repeat(n) + ']()',
        { sizes: [2000, 4000], markedInstance: inlineRunner, maxMs: 80, maxRatio: 2.9 },
      );
      // Issue #1471: deeply nested lists stay O(1) stack and bounded by the Theta(n^2)
      // per-level AST raw/firstLine lower bound (~4x; previously RangeError stack overflow at n=1600)
      assertLinearScaling(
        'issue1471-deep-list-same-line',
        (n) => '- '.repeat(n) + 'a',
        { sizes: [1600, 3200], maxMs: 80, maxRatio: 4.8 },
      );
      assertLinearScaling(
        'issue1471-deep-list-lazy-end',
        (n) => '- '.repeat(n) + 'a\nb',
        { sizes: [1600, 3200], maxMs: 80, maxRatio: 4.8 },
      );
      assertLinearScaling(
        'issue1471-deep-list-ordered',
        (n) => '1. '.repeat(n) + 'a',
        { sizes: [1600, 3200], maxMs: 80, maxRatio: 4.8 },
      );
      assertLinearScaling(
        'issue1471-deep-list-task',
        (n) => '- '.repeat(n - 1) + '- [x] a',
        { sizes: [1600, 3200], maxMs: 80, maxRatio: 4.8 },
      );
      assertLinearScaling(
        'issue1471-deep-list-pedantic',
        (n) => '- '.repeat(n) + 'a',
        { sizes: [1600, 3200], options: PEDANTIC, maxMs: 80, maxRatio: 4.8 },
      );
      assertLinearScaling(
        'issue1471-deep-list-pedantic-lazy',
        (n) => '- '.repeat(n) + 'a\nb',
        { sizes: [1600, 3200], options: PEDANTIC, maxMs: 80, maxRatio: 4.8 },
      );
      assertLinearScaling(
        'issue1471-sibling-lists-resumed',
        (n) => '- a\n\nb\n\n'.repeat(n),
        { sizes: [1500, 3000], maxMs: 120, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'issue1471-deep-em-parser',
        (n) => '*a '.repeat(n) + 'b' + ' c*'.repeat(n),
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
    });

    it('Issue #1462: keeps deeply nested blockquotes and alternating blockquote-lists O(1) stack and bounded', () => {
      // Bounded by the Theta(n^2) per-level raw lower bound (~4x; previously stack overflow at n~800-1000)
      assertLinearScaling(
        'issue1462-deep-bq',
        (n) => '>'.repeat(n) + 'a',
        { sizes: [1600, 3200], maxMs: 80, maxRatio: 4.8 },
      );
      assertLinearScaling(
        'issue1462-deep-bq-sp',
        (n) => '> '.repeat(n) + 'a',
        { sizes: [1600, 3200], maxMs: 80, maxRatio: 4.8 },
      );
      assertLinearScaling(
        'issue1462-deep-bq-lazy',
        (n) => '> '.repeat(n) + 'a\nb',
        { sizes: [1600, 3200], maxMs: 80, maxRatio: 4.8 },
      );
      assertLinearScaling(
        'issue1462-deep-bq-list',
        (n) => '> - '.repeat(n) + 'a',
        { sizes: [800, 1600], maxMs: 80, maxRatio: 4.8 },
      );
      assertLinearScaling(
        'issue1462-deep-bq-list-lazy',
        (n) => '> - '.repeat(n) + 'a\nb',
        { sizes: [800, 1600], maxMs: 80, maxRatio: 4.8 },
      );
      assertLinearScaling(
        'issue1462-deep-list-bq-lazy',
        (n) => '- > '.repeat(n) + 'a\nb',
        { sizes: [800, 1600], maxMs: 80, maxRatio: 4.8 },
      );
      assertLinearScaling(
        'issue1462-deep-bq-pedantic',
        (n) => '> '.repeat(n) + 'a\nb',
        { sizes: [1600, 3200], options: PEDANTIC, maxMs: 80, maxRatio: 4.8 },
      );
    });

    it('Audit #11 [P0-2]: keeps tight-list HTML type-7 lines strictly linear across GFM, CommonMark, and Pedantic', () => {
      assertLinearScaling(
        'audit11-list-html7-gfm',
        (n) => '- a\n' + '  <x>\n'.repeat(n),
        { sizes: [4000, 8000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'audit11-list-html7-cm',
        (n) => '- a\n' + '  <x>\n'.repeat(n),
        { sizes: [4000, 8000], options: COMMONMARK, maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'audit11-list-html7-gfm-wide',
        (n) => '- a\n' + '  <x class="foo">\n'.repeat(n),
        { sizes: [2000, 4000], maxMs: 80, maxRatio: 2.9 },
      );
      assertLinearScaling(
        'audit11-list-ped-html',
        (n) => '- a\n' + '  <x>\n'.repeat(n) + '  </x>',
        { sizes: [6000, 12000], options: PEDANTIC, maxMs: 90, maxRatio: 2.9 },
      );
      // Verify semantics: type-7 continues tight list item, while type-6 interrupts, and standalone Tokenizer.html works without .lexer
      const gfm = new Marked(DEFAULT_GFM);
      assert.strictEqual(gfm.parse('- a\n  <x>\n  y'), '<ul>\n<li>a\n<x>\ny</li>\n</ul>\n');
      assert.strictEqual(gfm.parse('- a\n  <div>\n  y'), '<ul>\n<li>a<div>\ny</li>\n</ul>\n');
      const standaloneTok = new Tokenizer();
      standaloneTok.rules = new Lexer(DEFAULT_GFM).tokenizer.rules;
      assert.strictEqual(standaloneTok.html('plain'), undefined);
    });

    it('Audit #11 [P0-1]: non-shrinking custom container/inline rules throw catchable RangeError (and respect silent: true) instead of heap OOM', () => {
      const cases = [
        ['custom rules.block.blockquote', '| hello', (m) => {
          const orig = m.Lexer.rules.block.gfm.blockquote;
          m.Lexer.rules.block.gfm.blockquote = /^\| ([^\n]+)/;
          return () => { m.Lexer.rules.block.gfm.blockquote = orig; };
        }],
        ['custom rules.other.blockquoteSetextReplace2', '> hello', (m) => {
          const ro = new m.Lexer(DEFAULT_GFM).tokenizer.rules.other;
          const orig = ro.blockquoteSetextReplace2;
          ro.blockquoteSetextReplace2 = /^$/;
          return () => { ro.blockquoteSetextReplace2 = orig; };
        }],
        ['custom rules.block.list + listItemRegex', ':: hello', (m) => {
          const ro = new m.Lexer(DEFAULT_GFM).tokenizer.rules.other;
          const origL = m.Lexer.rules.block.gfm.list;
          const origR = ro.listItemRegex;
          m.Lexer.rules.block.gfm.list = /^(::)/;
          ro.listItemRegex = () => /^()(::[^\n]*)/;
          return () => { m.Lexer.rules.block.gfm.list = origL; ro.listItemRegex = origR; };
        }],
      ];
      for (const [name, md, setup] of cases) {
        const mThrow = new Marked(DEFAULT_GFM);
        const restore1 = setup(mThrow);
        try {
          assert.throws(() => mThrow.parse(md), RangeError, `${name} (silent: false) must throw catchable RangeError`);
        } finally {
          restore1();
        }
        const mSilent = new Marked({ ...DEFAULT_GFM, silent: true });
        const restore2 = setup(mSilent);
        try {
          const out = mSilent.parse(md);
          assert.ok(out.includes('An error occurred:'), `${name} (silent: true) must return error HTML, got: ${out}`);
        } finally {
          restore2();
        }
      }
    });

    it('Audit #12 [P0-1]: non-shrinking custom inline delimiter rules never trigger iFrames heap OOM under silent: false or silent: true', () => {
      for (const [name, script] of [
        ['zero-length lLength emStrongLDelim + emStrongRDelimAst', `
          import { Marked } from './lib/marked.esm.js';
          for (const silent of [false, true]) {
            const m = new Marked({ silent });
            m.Lexer.rules.inline.gfm.emStrongLDelim = /^(\\*)/;
            m.Lexer.rules.inline.gfm.emStrongRDelimAst = /(\\*)()/g;
            try { m.parse('*a*'); } catch (e) { if (silent) throw e; }
          }
          console.log('OK');
        `],
        ['zero-length match in custom emStrongRDelimAst', `
          import { Marked } from './lib/marked.esm.js';
          for (const silent of [false, true]) {
            const m = new Marked({ silent });
            m.Lexer.rules.inline.gfm.emStrongRDelimAst = /()()/g;
            try { m.parse('*a*'); } catch (e) { if (silent) throw e; }
          }
          console.log('OK');
        `],
      ]) {
        const res = spawnSync(process.execPath, ['--max-old-space-size=64', '--input-type=module', '-e', script], {
          encoding: 'utf8',
          timeout: 5000,
        });
        assert.strictEqual(res.status, 0, `${name} crashed/timed out (status=${res.status}, signal=${res.signal}, stderr=${res.stderr})`);
        assert.strictEqual(res.stdout.trim(), 'OK', `${name} unexpected stdout: ${res.stdout}`);
      }
    });
  });
});
