import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { Marked } from '../../lib/marked.esm.js';

const DEFAULT_GFM = { gfm: true, breaks: false, pedantic: false };
const GFM_BREAKS = { gfm: true, breaks: true, pedantic: false };
const PEDANTIC = { gfm: false, breaks: false, pedantic: true };

/**
 * Build a string of distinct unmatched backtick runs (`1, 2, 3, ...`) whose
 * total length is approximately `targetLen`.
 * @param {number} targetLen
 * @param {string} [suffix]
 * @returns {string}
 */
function buildDistinctBackticksByBytes(targetLen, suffix = '') {
  const parts = [];
  let len = 0;
  let k = 1;
  while (len < targetLen) {
    const chunk = '`'.repeat(k) + 'a ';
    parts.push(chunk);
    len += chunk.length;
    k++;
  }
  return parts.join('') + suffix;
}

/**
 * Adversarial ReDoS probe matrix covering all major block & inline surfaces,
 * including all confirmed P0/P1 complexity bombs with safe scaling caps.
 */
export const VECTORS = [
  // --- P0-1: Blockquote exponential & quadratic lazy continuations ---
  {
    id: 'p0-1-bq-staircase-exp',
    category: 'blockquote',
    description: 'P0-1 Exponential O(2^d) nested blockquote staircase + lazy line',
    options: DEFAULT_GFM,
    sizes: [8, 12, 16],
    build: (d) => Array.from({ length: d + 1 }, (_, i) => '>'.repeat(d - i) + 'a').join('\n'),
  },
  {
    id: 'p0-1-bq-alternating-lazy',
    category: 'blockquote',
    description: "P0-1 Alternating quoted/lazy blockquote lines: '> a\\nb\\n'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [500, 1000, 2000],
    build: (n) => '> a\nb\n'.repeat(n),
  },
  {
    id: 'p0-1-bq-list-lazy',
    category: 'blockquote',
    description: "P0-1 Blockquote nested list + lazy lines: '> - a\\n' + '>   b\\nc\\n'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [100, 200, 400],
    build: (n) => '> - a\n' + '>   b\nc\n'.repeat(n),
  },
  {
    id: 'p0-1-bq-list-alt-lazy',
    category: 'blockquote',
    description: "P0-1 Blockquote list + alternating lazy lines: '> - a\\nb\\n'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [200, 400, 800],
    build: (n) => '> - a\nb\n'.repeat(n),
  },
  {
    id: 'blockquote-deep-nested',
    category: 'blockquote',
    description: "Deeply nested blockquotes: '> '.repeat(n) + 'a'",
    options: DEFAULT_GFM,
    sizes: [100, 200, 400],
    build: (n) => '> '.repeat(n) + 'a',
  },
  {
    id: 'blockquote-lazy-continuation',
    category: 'blockquote',
    description: "Single blockquote with N lazy lines: '> a\\n' + 'b\\n'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => '> a\n' + 'b\n'.repeat(n),
  },

  // --- P0-2: List cubic deep-nested lazy + quadratic multiline items ---
  {
    id: 'p0-2-list-deep-lazy-cubic',
    category: 'list',
    description: "P0-2 Cubic O(n^3) deep nested list + lazy line: '- '.repeat(n) + 'a\\nb'",
    options: DEFAULT_GFM,
    sizes: [80, 160, 320],
    build: (n) => '- '.repeat(n) + 'a\nb',
  },
  {
    id: 'list-multiline-item',
    category: 'list',
    description: "P1-6 [O(n^2) tight-list lheading rescan] Tight list item with N indented lines: '- a\\n' + '  b\\n'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => '- a\n' + '  b\n'.repeat(n),
  },
  {
    id: 'list-lazy-continuation',
    category: 'list',
    description: "P1-6 [O(n^2) tight-list lheading rescan] Single list item with N lazy lines: '- a\\n' + 'b\\n'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => '- a\n' + 'b\n'.repeat(n),
  },
  {
    id: 'list-many-items',
    category: 'list',
    description: "Many sibling list items: '- a\\n'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => '- a\n'.repeat(n),
  },

  // --- P0-3: GFM URL _backpedal O(n^2) ---
  {
    id: 'p0-3-url-backpedal-dots',
    category: 'gfm-url',
    description: "P0-3 GFM URL trailing dots: 'http://a' + '.'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => 'http://a' + '.'.repeat(n),
  },
  {
    id: 'p0-3-url-backpedal-qmarks',
    category: 'gfm-url',
    description: "P0-3 GFM URL trailing '?': 'http://a' + '?'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => 'http://a' + '?'.repeat(n),
  },
  {
    id: 'p0-3-url-backpedal-entities',
    category: 'gfm-url',
    description: "P0-3 GFM URL trailing entities: 'http://a' + '&a;'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => 'http://a' + '&a;'.repeat(n),
  },
  {
    id: 'p0-3-url-backpedal-open-parens',
    category: 'gfm-url',
    description: "P0-3 GFM URL trailing '(': 'http://a' + '('.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => 'http://a' + '('.repeat(n),
  },
  {
    id: 'p0-3-url-backpedal-close-parens',
    category: 'gfm-url',
    description: "P0-3 GFM URL trailing ')': 'https://example.com/' + ')'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => 'https://example.com/' + ')'.repeat(n),
  },
  {
    id: 'p0-3-url-backpedal-a-close-paren',
    category: 'gfm-url',
    description: "P0-3 GFM URL trailing 'a)': 'https://example.com/' + 'a)'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => 'https://example.com/' + 'a)'.repeat(n),
  },
  {
    id: 'p0-3-url-backpedal-xmpp-dots',
    category: 'gfm-url',
    description: "P0-3 GFM xmpp URL trailing dots: 'xmpp:a@b.c/d' + '.'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => 'xmpp:a@b.c/d' + '.'.repeat(n),
  },

  // --- P0-4: GFM url & inlineGfm.text email lookahead O(n^2) ---
  {
    id: 'p0-4-gfm-text-underscore',
    category: 'gfm-url',
    description: "P0-4 inlineGfm.text O(n^2) without '@': 'a_'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => 'a_'.repeat(n),
  },
  {
    id: 'p0-4-gfm-text-bang-at',
    category: 'gfm-url',
    description: "P0-4 inlineGfm.text O(n^2) with trailing '@': '!'.repeat(n) + '@'",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => '!'.repeat(n) + '@',
  },
  {
    id: 'p0-4-gfm-text-underscore-at',
    category: 'gfm-url',
    description: "P0-4 inlineGfm.text O(n^2) underscore + '@': 'a_'.repeat(n) + '@'",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => 'a_'.repeat(n) + '@',
  },
  {
    id: 'gfm-text-email-lookahead',
    category: 'gfm-url',
    description: "Long alpha run tested by inlineGfm.text: 'a'.repeat(n) + ' '",
    options: DEFAULT_GFM,
    sizes: [10000, 20000, 40000],
    build: (n) => 'a'.repeat(n) + ' ',
  },

  // --- P0-5: emStrong / del closer-bypass O(n^2) time + heap ---
  {
    id: 'p0-5-em-star-run-closer',
    category: 'emphasis',
    description: "P0-5 '*' run + trailing closer (time + heap): '*'.repeat(n) + 'a*'",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => '*'.repeat(n) + 'a*',
  },
  {
    id: 'p0-5-em-under-run-closer',
    category: 'emphasis',
    description: "P0-5 '_' run + trailing closer (time + heap): '_'.repeat(n) + 'a_'",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => '_'.repeat(n) + 'a_',
  },
  {
    id: 'p0-5-em-star-with-closer',
    category: 'emphasis',
    description: "P0-5 Unmatched '*' openers + closer: '*a '.repeat(n) + 'a*'",
    options: DEFAULT_GFM,
    sizes: [500, 1000, 2000],
    build: (n) => '*a '.repeat(n) + 'a*',
  },
  {
    id: 'p0-5-strong-star-with-closer',
    category: 'emphasis',
    description: "P0-5 Unmatched '**' openers + '*' closer: '**a '.repeat(n) + 'a*'",
    options: DEFAULT_GFM,
    sizes: [500, 1000, 2000],
    build: (n) => '**a '.repeat(n) + 'a*',
  },
  {
    id: 'p0-5-em-under-with-closer',
    category: 'emphasis',
    description: "P0-5 Unmatched '_' openers + closer: '_a '.repeat(n) + 'a_'",
    options: DEFAULT_GFM,
    sizes: [500, 1000, 2000],
    build: (n) => '_a '.repeat(n) + 'a_',
  },
  {
    id: 'p0-5-del-tilde-with-closer',
    category: 'emphasis',
    description: "P0-5 Unmatched '~' openers + closer: '~a '.repeat(n) + 'a~'",
    options: DEFAULT_GFM,
    sizes: [500, 1000, 2000],
    build: (n) => '~a '.repeat(n) + 'a~',
  },
  {
    id: 'p0-5-del-dbl-tilde-sgl-closer',
    category: 'emphasis',
    description: "P0-5 Unmatched '~~' openers + '~' closer: '~~a '.repeat(n) + 'a~'",
    options: DEFAULT_GFM,
    sizes: [500, 1000, 2000],
    build: (n) => '~~a '.repeat(n) + 'a~',
  },
  {
    id: 'em-interleaved-star-under',
    category: 'emphasis',
    description: "Interleaved '*_' delimiters + closer: '*_'.repeat(n) + 'a*_'",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => '*_'.repeat(n) + 'a*_',
  },
  {
    id: 'em-rule9-10-intraword',
    category: 'emphasis',
    description: "Intraword '*' rules 9-10: 'a*'.repeat(n) + 'a**'",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => 'a*'.repeat(n) + 'a**',
  },

  // --- P0-6: Link paren-title & pedantic closer-bypass O(n^2) ---
  {
    id: 'p0-6-link-paren-title',
    category: 'links',
    description: "P0-6 Unclosed paren-title links + ')': '[a](b ('.repeat(n) + ')'",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => '[a](b ('.repeat(n) + ')',
  },
  {
    id: 'p0-6-link-pedantic-paren',
    category: 'links',
    description: "P0-6 Pedantic unterminated links + ')': '[a](b'.repeat(n) + ')'",
    options: PEDANTIC,
    sizes: [1000, 2000, 4000],
    build: (n) => '[a](b'.repeat(n) + ')',
  },
  {
    id: 'link-unterminated-with-paren',
    category: 'links',
    description: "Unterminated links with single trailing ')': '[a](b'.repeat(n) + ')'",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => '[a](b'.repeat(n) + ')',
  },
  {
    id: 'link-unterminated-space-paren',
    category: 'links',
    description: "Unterminated links with space + ')': '[a](b '.repeat(n) + ')'",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => '[a](b '.repeat(n) + ')',
  },
  {
    id: 'link-nested-open-brackets',
    category: 'links',
    description: "Repeated '[' before valid empty link: '['.repeat(n) + 'a]()'",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => '['.repeat(n) + 'a]()',
  },
  {
    id: 'image-nested-open-brackets',
    category: 'links',
    description: "Repeated '![' before image link: '!['.repeat(n) + 'a](b)'",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => '!['.repeat(n) + 'a](b)',
  },
  {
    id: 'link-nested-open-parens',
    category: 'links',
    description: "Repeated '[a](' with two trailing 'a)': '[a]('.repeat(n) + 'a)'.repeat(2)",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => '[a]('.repeat(n) + 'a)'.repeat(2),
  },
  {
    id: 'reflink-tab-brackets',
    category: 'links',
    description: "Tab-separated brackets: '[' + '\\t][\\t'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => '[' + '\t][\t'.repeat(n),
  },
  {
    id: 'reflink-escaped-open-with-def',
    category: 'links',
    description: "Escaped '[' inside label with link def: '[' + 'a\\\\['.repeat(n) + '] ' + def",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => '[' + 'a\\['.repeat(n) + '] \n\n[x]: /y',
  },
  {
    id: 'reflink-nested-with-def',
    category: 'links',
    description: "Nested reflinks with def: '['.repeat(n) + 'a' + '][x]'.repeat(n) + def",
    options: DEFAULT_GFM,
    sizes: [500, 1000, 2000],
    build: (n) => '['.repeat(n) + 'a' + '][x]'.repeat(n) + '\n\n[x]: /y',
  },

  // --- P1-1: Unclosed HTML comment / PI / decl / CDATA & masking O(n^2) ---
  {
    id: 'p1-1-html-unclosed-comment',
    category: 'html-mask',
    description: "P1-1 Inline unclosed HTML comments: 'a' + '<!--'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => 'a' + '<!--'.repeat(n),
  },
  {
    id: 'p1-1-html-unclosed-pi',
    category: 'html-mask',
    description: "P1-1 Inline unclosed PI: 'a' + '<?'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => 'a' + '<?'.repeat(n),
  },
  {
    id: 'p1-1-html-unclosed-decl',
    category: 'html-mask',
    description: "P1-1 Inline unclosed decl: 'a' + '<!a '.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => 'a' + '<!a '.repeat(n),
  },
  {
    id: 'p1-1-html-unclosed-cdata',
    category: 'html-mask',
    description: "P1-1 Inline unclosed CDATA: 'a' + '<![CDATA['.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => 'a' + '<![CDATA['.repeat(n),
  },
  {
    id: 'p1-1-label-unclosed-comment',
    category: 'html-mask',
    description: "P1-1 Unclosed comment inside link label: '[' + '<!--'.repeat(n) + ']'",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => '[' + '<!--'.repeat(n) + ']',
  },
  {
    id: 'p1-1-mask-unclosed-comment-gt',
    category: 'html-mask',
    description: "P1-1 Masking blockSkip comment retry: '*' + '<!--x>'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => '*' + '<!--x>'.repeat(n),
  },
  {
    id: 'mask-html-open-with-em',
    category: 'html-mask',
    description: "Repeated '<a ' with emphasis: '<a '.repeat(n) + 'a *b*'",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => '<a '.repeat(n) + 'a *b*',
  },
  {
    id: 'mask-html-attr-with-em',
    category: 'html-mask',
    description: "Repeated '<a x=\"y\" ' with emphasis: '<a x=\"y\" '.repeat(n) + '*b*'",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => '<a x="y" '.repeat(n) + '*b*',
  },
  {
    id: 'block-html-type7-attrs',
    category: 'html-mask',
    description: "Block HTML type 7 unclosed attributes: '<a ' + 'a=\"b\" '.repeat(n) + 'x'",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => '<a ' + 'a="b" '.repeat(n) + 'x',
  },

  // --- P1-2: inlineText / br trailing whitespace resonance O(n^2) ---
  {
    id: 'p1-2-br-trailing-spaces',
    category: 'whitespace',
    description: "P1-2 inlineText/br trailing space resonance: 'a' + ' '.repeat(n) + '\\n '",
    options: DEFAULT_GFM,
    sizes: [5000, 10000, 20000],
    build: (n) => 'a' + ' '.repeat(n) + '\n ',
  },
  {
    id: 'p1-2-br-repeated-hardbreaks',
    category: 'whitespace',
    description: "P1-2 Repeated hard line breaks: 'a' + '  \\n'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => 'a' + '  \n'.repeat(n),
  },
  {
    id: 'p1-2-breaks-trailing-space',
    category: 'whitespace',
    description: "P1-2 breaks:true inlineBreaks.text trailing space scan: 't' + ' '.repeat(n) + '/_'",
    options: GFM_BREAKS,
    sizes: [5000, 10000, 20000],
    build: (n) => 't' + ' '.repeat(n) + '/_',
  },

  // --- P1-3: GFM rejected table header -> lheadingGfm full-doc scan O(n^2) ---
  {
    id: 'p1-3-table-rejected-lheading',
    category: 'table',
    description: "P1-3 Rejected table header triggering lheadingGfm: 'a | b\\n:-:\\n'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [500, 1000, 2000],
    build: (n) => 'a | b\n:-:\n'.repeat(n),
  },
  {
    id: 'table-align-bad-end',
    category: 'table',
    description: "Broken table align row: 'a|b\\n' + ':-'.repeat(n) + 'x'",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => 'a|b\n' + ':-'.repeat(n) + 'x',
  },
  {
    id: 'table-pipe-non-table',
    category: 'table',
    description: "Pipe-heavy non-table: 'a|'.repeat(n) + '\\n' + '-|'.repeat(n-1) + 'x'",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => 'a|'.repeat(n) + '\n' + '-|'.repeat(n - 1) + 'x',
  },
  {
    id: 'table-many-columns',
    category: 'table',
    description: 'Wide GFM table with N columns and 1 body row',
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => '|' + 'a|'.repeat(n) + '\n|' + '-|'.repeat(n) + '\n|' + 'b|'.repeat(n),
  },
  {
    id: 'table-many-rows',
    category: 'table',
    description: 'Tall GFM table with 2 columns and N rows',
    options: DEFAULT_GFM,
    sizes: [1000, 2000, 4000],
    build: (n) => 'a|b\n-|-\n' + '1|2\n'.repeat(n),
  },

  // --- P1-4: Pedantic multiline paragraph -> lheading lookahead O(n^2) ---
  {
    id: 'p1-4-pedantic-para-lheading',
    category: 'lheading',
    description: "P1-4 Pedantic multiline paragraph lheading lookahead: 'a\\n'.repeat(n)",
    options: PEDANTIC,
    sizes: [500, 1000, 2000],
    build: (n) => 'a\n'.repeat(n),
  },
  {
    id: 'lheading-long-paragraph-gfm',
    category: 'lheading',
    description: "Long multi-line paragraph tested by lheadingGfm: 'a\\n'.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => 'a\n'.repeat(n),
  },

  // --- P1-5: Unmatched distinct-length backticks O(N^1.5) ---
  {
    id: 'p1-5-codespan-distinct-k',
    category: 'codespan',
    description: "P1-5 Distinct-length unmatched backticks (k runs, bytes ~ k^2/2): '`'.repeat(i+1)+'a'",
    options: DEFAULT_GFM,
    sizes: [60, 120, 240],
    scaleByBytes: true,
    build: (k) => Array.from({ length: k }, (_, i) => '`'.repeat(i + 1) + 'a').join(''),
  },
  {
    id: 'codespan-distinct-with-em',
    category: 'codespan',
    description: 'Ascending unmatched backticks (byte-scaled) + trailing *b*',
    options: DEFAULT_GFM,
    sizes: [8000, 16000, 32000],
    build: (n) => buildDistinctBackticksByBytes(n, ' *b*'),
  },
  {
    id: 'codespan-repeated-single',
    category: 'codespan',
    description: "Repeated single backticks: '` '.repeat(n)",
    options: DEFAULT_GFM,
    sizes: [2000, 4000, 8000],
    build: (n) => '` '.repeat(n),
  },
];

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function measureParseMs(markedInstance, input) {
  const t0 = performance.now();
  markedInstance.parse(input);
  const first = performance.now() - t0;

  // For fast inputs (< 5ms), take median of 5 runs to reduce timer/GC noise.
  if (first < 5) {
    const samples = [first];
    for (let i = 0; i < 4; i++) {
      const s = performance.now();
      markedInstance.parse(input);
      samples.push(performance.now() - s);
    }
    return median(samples);
  }

  // For medium inputs (< 50ms), take median of 3 runs.
  if (first < 50) {
    const samples = [first];
    for (let i = 0; i < 2; i++) {
      const s = performance.now();
      markedInstance.parse(input);
      samples.push(performance.now() - s);
    }
    return median(samples);
  }

  return first;
}

function classify(measurements, timeoutMs, scaleByBytes) {
  const completed = measurements.filter((m) => !m.skipped && !m.error);
  const anyError = measurements.find((m) => m.error);
  if (anyError) {
    return {
      status: 'ERROR',
      ratio: null,
      exponent: null,
      maxMs: null,
    };
  }

  const maxMs = completed.length > 0
    ? Math.max(...completed.map((m) => m.ms))
    : 0;

  // Pick the largest consecutive completed pair with measurable baseline.
  let pair = null;
  for (let i = completed.length - 1; i >= 1; i--) {
    const prev = completed[i - 1];
    const curr = completed[i];
    if (prev.ms > 0) {
      pair = [prev, curr];
      if (prev.ms >= 0.5) {
        break;
      }
    }
  }

  let ratio = null;
  let exponent = null;
  if (pair) {
    const [prev, curr] = pair;
    ratio = curr.ms / prev.ms;
    const sizeRatio = scaleByBytes
      ? curr.bytes / prev.bytes
      : curr.n / prev.n;
    if (curr.ms > 0 && sizeRatio > 1) {
      exponent = Math.log(ratio) / Math.log(sizeRatio);
    }
  }

  let status = 'LINEAR';
  if (maxMs > timeoutMs || measurements.some((m) => m.skipped)) {
    status = 'SEVERE/TIMEOUT';
  } else if (maxMs < 3) {
    status = 'LINEAR';
  } else if (exponent !== null && exponent >= 1.5 && maxMs > 10) {
    status = 'QUADRATIC/SUPERLINEAR';
  } else if (exponent !== null && exponent < 1.35) {
    status = 'LINEAR';
  } else {
    status = 'BORDERLINE/WATCH';
  }

  return { status, ratio, exponent, maxMs };
}

export function runScan(config = {}) {
  const timeoutMs = config.timeoutMs ?? 150;
  const filter = config.filter ?? null;

  // Global warmup across block & inline paths
  const warmMarked = new Marked(DEFAULT_GFM);
  for (let i = 0; i < 20; i++) {
    warmMarked.parse('# Title\n\n*a* **b** ~~c~~ [d](e) `f` https://example.com\n\n> q\n\n- i\n\na|b\n-|-\n1|2\n');
  }

  const selected = filter
    ? VECTORS.filter((v) => v.id.includes(filter) || v.category.includes(filter))
    : VECTORS;

  const results = [];

  for (const vector of selected) {
    const markedInstance = new Marked(vector.options);
    // Warm up this specific vector at tiny N
    const warmN = Math.min(8, vector.sizes[0]);
    try {
      markedInstance.parse(vector.build(warmN));
    } catch {
      // Captured in main measurement loop if persistent
    }

    const measurements = [];
    let exceeded = false;

    for (const n of vector.sizes) {
      if (exceeded) {
        measurements.push({ n, bytes: 0, ms: null, skipped: true, error: null });
        continue;
      }

      const payload = vector.build(n);
      const bytes = Buffer.byteLength(payload, 'utf8');
      try {
        const ms = measureParseMs(markedInstance, payload);
        measurements.push({ n, bytes, ms, skipped: false, error: null });
        if (ms > timeoutMs) {
          exceeded = true;
        }
      } catch(err) {
        measurements.push({
          n,
          bytes,
          ms: null,
          skipped: false,
          error: err instanceof Error ? err.message : String(err),
        });
        exceeded = true;
      }
    }

    const summary = classify(measurements, timeoutMs, !!vector.scaleByBytes);
    results.push({
      id: vector.id,
      category: vector.category,
      description: vector.description,
      sizes: vector.sizes,
      measurements,
      ...summary,
    });
  }

  return results;
}

function fmtMs(m) {
  if (m.error) return 'ERR';
  if (m.skipped) return 'SKIP';
  return m.ms.toFixed(2) + 'ms';
}

function printTable(results, timeoutMs) {
  const header = [
    'ID'.padEnd(32),
    'CAT'.padEnd(11),
    'SIZES'.padStart(15),
    't(s0)'.padStart(10),
    't(s1)'.padStart(10),
    't(s2)'.padStart(10),
    't2/t1'.padStart(7),
    'p'.padStart(6),
    'STATUS',
  ].join(' | ');

  console.log('ReDoS Empirical Complexity Scan (timeout cap: ' + timeoutMs + 'ms)');
  console.log('-'.repeat(header.length + 14));
  console.log(header);
  console.log('-'.repeat(header.length + 14));

  for (const r of results) {
    const [m0, m1, m2] = r.measurements;
    const ratioStr = r.ratio !== null ? r.ratio.toFixed(2) + 'x' : '-';
    const expStr = r.exponent !== null ? r.exponent.toFixed(2) : '-';
    const sizesStr = r.sizes.join('/');
    const row = [
      r.id.padEnd(32),
      r.category.padEnd(11),
      sizesStr.padStart(15),
      fmtMs(m0).padStart(10),
      fmtMs(m1).padStart(10),
      fmtMs(m2).padStart(10),
      ratioStr.padStart(7),
      expStr.padStart(6),
      r.status,
    ].join(' | ');
    console.log(row);
  }

  console.log('-'.repeat(header.length + 14));
  const counts = {
    'SEVERE/TIMEOUT': 0,
    'QUADRATIC/SUPERLINEAR': 0,
    'BORDERLINE/WATCH': 0,
    LINEAR: 0,
    ERROR: 0,
  };
  for (const r of results) {
    counts[r.status] = (counts[r.status] || 0) + 1;
  }
  console.log(
    'Summary: '
    + results.length + ' vectors | '
    + 'SEVERE/TIMEOUT: ' + counts['SEVERE/TIMEOUT'] + ' | '
    + 'QUADRATIC/SUPERLINEAR: ' + counts['QUADRATIC/SUPERLINEAR'] + ' | '
    + 'BORDERLINE/WATCH: ' + counts['BORDERLINE/WATCH'] + ' | '
    + 'LINEAR: ' + counts.LINEAR
    + (counts.ERROR ? ' | ERROR: ' + counts.ERROR : ''),
  );
}

function parseCliArgs(argv) {
  const args = { json: false, timeoutMs: 150, filter: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') {
      args.json = true;
    } else if (a === '--timeout' && i + 1 < argv.length) {
      args.timeoutMs = Number(argv[++i]);
    } else if (a === '--filter' && i + 1 < argv.length) {
      args.filter = argv[++i];
    }
  }
  return args;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cli = parseCliArgs(process.argv.slice(2));
  const results = runScan(cli);
  if (cli.json) {
    console.log(JSON.stringify({ timeoutMs: cli.timeoutMs, results }, null, 2));
  } else {
    printTable(results, cli.timeoutMs);
  }
}
