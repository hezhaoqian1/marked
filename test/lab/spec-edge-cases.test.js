import assert from 'node:assert';
import { describe, it } from 'node:test';
import { Lexer, Marked, Parser, Tokenizer } from '../../lib/marked.esm.js';

const DEFAULT_GFM = { gfm: true, breaks: false, pedantic: false };
const COMMONMARK = { gfm: false, breaks: false, pedantic: false };
const GFM_BREAKS = { gfm: true, breaks: true, pedantic: false };
const PEDANTIC = { gfm: false, breaks: false, pedantic: true };

describe('spec & parser edge-case regression guards (Explorer B/C audit)', () => {
  it('1. preserves GFM email autolink boundaries with leading underscores (Explorer B Bug #1)', () => {
    const gfm = new Marked(DEFAULT_GFM);
    assert.strictEqual(gfm.parse('_a@b.com'), '<p>_<a href="mailto:a@b.com">a@b.com</a></p>\n');
    assert.strictEqual(gfm.parse('__a@b.com'), '<p>__<a href="mailto:a@b.com">a@b.com</a></p>\n');
    assert.strictEqual(gfm.parse(' _a@b.com'), '<p> _<a href="mailto:a@b.com">a@b.com</a></p>\n');
    assert.strictEqual(gfm.parse('foo _a@b.com'), '<p>foo _<a href="mailto:a@b.com">a@b.com</a></p>\n');
  });

  it('2. preserves GFM email autolink with trailing unmatched underscore (#4099 parity, Explorer B Bug #2)', () => {
    const gfm = new Marked(DEFAULT_GFM);
    assert.strictEqual(
      gfm.parse('_foo@bar.com _'),
      '<p>_<a href="mailto:foo@bar.com">foo@bar.com</a> _</p>\n',
    );
  });

  it('3. rejects inline links with a blank line between href and title (Explorer C Bug #1)', () => {
    const gfm = new Marked(DEFAULT_GFM);
    assert.strictEqual(gfm.parseInline('[a](b\n\n"t")'), '[a](b\n\n&quot;t&quot;)');
    assert.strictEqual(gfm.parseInline("[a](b\n\n't')"), '[a](b\n\n&#39;t&#39;)');
    assert.strictEqual(gfm.parseInline('[a](b\n\n(t))'), '[a](b\n\n(t))');
    // Positive control: single newline between href and title remains a valid inline link
    assert.strictEqual(gfm.parseInline('[a](b\n"t")'), '<a href="b" title="t">a</a>');
  });

  it('4. preserves no-nested-links emphasis masking inside defined reflinks (Explorer C Bug #2)', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const cm = new Marked(COMMONMARK);

    const nestedMdLink = '[ref]: https://example.com\n\n*a [[b](https://x.com) c*][ref]';
    const expectedNestedMdLink = '<p><em>a [<a href="https://x.com">b</a> c</em>]<a href="https://example.com">ref</a></p>\n';
    assert.strictEqual(gfm.parse(nestedMdLink), expectedNestedMdLink);
    assert.strictEqual(cm.parse(nestedMdLink), expectedNestedMdLink);

    const nestedRefLink = '[ref]: https://example.com\n[inner]: https://x.com\n\n*a [[b][inner] c*][ref]';
    assert.strictEqual(gfm.parse(nestedRefLink), expectedNestedMdLink);

    // Exact stock parity for angle-bracket autolink and GFM URL inside defined reflink
    const autolinkInRef = '[ref]: https://example.com\n\n*a [<https://x.com> b*][ref]';
    const expectedAutolinkInRef = '<p>*a <a href="https://example.com"><a href="https://x.com">https://x.com</a> b*</a></p>\n';
    assert.strictEqual(gfm.parse(autolinkInRef), expectedAutolinkInRef);
    assert.strictEqual(cm.parse(autolinkInRef), expectedAutolinkInRef);

    const gfmUrlInRef = '[ref]: https://example.com\n\n*a [https://x.com b*][ref]';
    assert.strictEqual(
      gfm.parse(gfmUrlInRef),
      '<p>*a <a href="https://example.com">https://x.com b*</a></p>\n',
    );
  });

  it('5. prevents GFM setext heading when interrupted by 4+ spaces and pipe (Explorer C Bug #3)', () => {
    const gfm = new Marked(DEFAULT_GFM);
    assert.strictEqual(
      gfm.parse('foo\n    |\n==='),
      '<p>foo\n    |\n===</p>\n',
    );
  });

  it('6. preserves GFM table trailing tab-only body row before final newline (Explorer C Bug #4)', () => {
    const gfm = new Marked(DEFAULT_GFM);
    assert.strictEqual(
      gfm.parse('| a | b |\n| - | - |\n| 1 | 2 |\n\t\n'),
      '<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n<tr>\n<td></td>\n<td></td>\n</tr>\n</tbody></table>\n',
    );
  });

  it('7. preserves Unicode whitespace semantics in reflink labels (Explorer C Bug #5)', () => {
    const gfm = new Marked(DEFAULT_GFM);
    assert.strictEqual(
      gfm.parse('[\u00a0]: https://example.com\n\n[\u00a0]'),
      '<p>[\u00a0]: <a href="https://example.com">https://example.com</a></p>\n<p>[\u00a0]</p>\n',
    );
    assert.strictEqual(
      gfm.parse('[ref]: https://example.com\n\n[a][\u00a0]'),
      '<p>[a][\u00a0]</p>\n',
    );
    // Defined shortcut [a] followed by NBSP-only [\u00a0] must reject [\u00a0] as ref label and resolve [a]
    assert.strictEqual(
      gfm.parse('[a]: https://example.com\n\n[a][\u00a0]'),
      '<p><a href="https://example.com">a</a>[\u00a0]</p>\n',
    );
    // Non-empty labels containing NBSP normalize identically to ASCII spaces
    assert.strictEqual(
      gfm.parse('[a\u00a0b]: https://example.com\n\n[a\u00a0b]'),
      '<p><a href="https://example.com">a\u00a0b</a></p>\n',
    );
    assert.strictEqual(
      gfm.parse('[a b]: https://example.com\n\n[a\u00a0b]'),
      '<p><a href="https://example.com">a\u00a0b</a></p>\n',
    );
  });

  it('8. preserves HTML comment/tag short-forms and honors in-place rules mutations cleanly', () => {
    const gfm = new Marked(DEFAULT_GFM);
    assert.strictEqual(gfm.parse('a <!--> b <!---> c <!----> d'), '<p>a <!--> b <!---> c <!----> d</p>\n');
    assert.strictEqual(gfm.parse('a <?> b <!a> c <![CDATA[]]> d'), '<p>a &lt;?&gt; b &lt;!a&gt; c <![CDATA[]]> d</p>\n');
    assert.strictEqual(gfm.parse('a <?x?> b <!a x> c <![CDATA[]]> d'), '<p>a <?x?> b <!a x> c <![CDATA[]]> d</p>\n');

    // Direct in-place mutation of live rules.inline.url (catches fast-path checks against live inline.gfm.url)
    const lxUrl = new Lexer({ ...DEFAULT_GFM });
    const inlineRules = lxUrl.options.tokenizer.rules.inline;
    const origUrl = inlineRules.url;
    try {
      inlineRules.url = /^custom:\/\/[^\s<]+/;
      const tokens = lxUrl.inlineTokens('custom://mutated');
      assert.strictEqual(
        new Parser({ ...DEFAULT_GFM }).parseInline(tokens),
        '<a href="custom://mutated">custom://mutated</a>',
      );
    } finally {
      inlineRules.url = origUrl;
    }

    // Direct in-place mutation of live rules.other.blockquoteSetextReplace (catches live `other` identity checks)
    const lxBq = new Lexer({ ...DEFAULT_GFM });
    const otherRules = lxBq.options.tokenizer.rules.other;
    const origBqSetext = otherRules.blockquoteSetextReplace;
    try {
      otherRules.blockquoteSetextReplace = /(?!)/g;
      const bqTokens = lxBq.lex('> a\nb\n===');
      assert.strictEqual(
        new Parser({ ...DEFAULT_GFM }).parse(bqTokens),
        '<blockquote>\n<p>a</p>\n<h1>b</h1>\n</blockquote>\n',
      );
    } finally {
      otherRules.blockquoteSetextReplace = origBqSetext;
    }

    // Fresh Marked instance remains completely unpolluted
    assert.strictEqual(gfm.parse('custom://mutated'), '<p>custom://mutated</p>\n');
    assert.strictEqual(gfm.parse('> a\nb\n==='), '<blockquote>\n<p>a\nb\n    ===</p>\n</blockquote>\n');
  });
});

describe('D12 Anti-Faking Surprise Audit #2 regression guards', () => {
  it('D12 Hazard #1: preserves escaped backtick masking across all 4 presets', () => {
    const presets = [
      ['gfm', DEFAULT_GFM],
      ['commonmark', COMMONMARK],
      ['gfm+breaks', GFM_BREAKS],
      ['pedantic', PEDANTIC],
    ];
    for (const [label, opts] of presets) {
      const m = new Marked(opts);
      assert.strictEqual(
        m.parse('*a \\`b* c`'),
        '<p><em>a `b</em> c`</p>\n',
        label + ': single-escaped backtick must not open a masked codespan',
      );
      assert.strictEqual(
        m.parse('*a \\\\`b* c`'),
        '<p>*a \\<code>b* c</code></p>\n',
        label + ': double-escaped backslash before backtick must still mask codespan',
      );
    }
  });

  it('D12 Hazard #2: preserves raw HTML (<script>/<code>) unescaped after unmatched "*", "_", "~"', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const cm = new Marked(COMMONMARK);

    assert.strictEqual(
      gfm.parse('x <script>*a < b</script>'),
      '<p>x <script>*a < b</script></p>\n',
    );
    assert.strictEqual(
      gfm.parse('x <code>*a & b</code>'),
      '<p>x <code>*a & b</code></p>\n',
    );
    assert.strictEqual(
      gfm.parse('x <script>~a < b</script>'),
      '<p>x <script>~a < b</script></p>\n',
    );
    assert.strictEqual(
      gfm.parse('x <script>_a < b</script>'),
      '<p>x <script>_a < b</script></p>\n',
    );
    assert.strictEqual(
      cm.parse('x <script>*a < b</script>'),
      '<p>x <script>*a < b</script></p>\n',
    );
    assert.strictEqual(
      cm.parse('x <script>_a < b</script>'),
      '<p>x <script>_a < b</script></p>\n',
    );
  });

  it('D12 Hazard #3: preserves pedantic link parity for newlines, brackets, and Unicode line separators', () => {
    const ped = new Marked(PEDANTIC);

    // Escaped ']' and balanced nested brackets cross multiline pedantic labels
    assert.strictEqual(
      ped.parse('[a\\](b(\n](d)'),
      '<p><a href="d">a](b(\n</a></p>\n',
    );
    assert.strictEqual(
      ped.parse('[[a](b(\n](d)'),
      '<p><a href="d">[a](b(\n</a></p>\n',
    );
    // Unescaped ']' cannot cross _inlineLabel in stock Marked 18.x
    assert.strictEqual(
      ped.parse('[a](b(\n](d)'),
      '<p>[a](b(\n](d)</p>\n',
    );
    // U+2028 / U+2029 are line terminators for JS `.` and must not match pedantic hrefs
    assert.strictEqual(
      ped.parse('[a](b\u2028c)'),
      '<p>[a](b\u2028c)</p>\n',
    );
    assert.strictEqual(
      ped.parse('[a](b\u2029c)'),
      '<p>[a](b\u2029c)</p>\n',
    );
    // Unbalanced '(' and escaped '\)' / '\(' / '\\)' parity in pedantic hrefs
    assert.strictEqual(ped.parse('[a](b(c)d)'), '<p>[a](b(c)d)</p>\n');
    assert.strictEqual(ped.parse('[a](b\\(c)'), '<p><a href="b(c">a</a></p>\n');
    assert.strictEqual(ped.parse('[a](b\\)c)'), '<p>[a](b)c)</p>\n');
    assert.strictEqual(ped.parse('[a](b\\\\)'), '<p><a href="b%5C">a</a></p>\n');
    assert.strictEqual(ped.parse('[a](b\\\\\\))'), '<p>[a](b\\))</p>\n');
    assert.strictEqual(ped.parse('[a](b\\))'), '<p>[a](b))</p>\n');
  });

  it('D12 Hazard #4B: preserves stock unescapeLinkLabel HTML and token.text with escaped backticks before "\\["', () => {
    const gfm = new Marked(DEFAULT_GFM);

    // Lone trailing backtick is rejected by _inlineLabel (not a link)
    const loneSrc = '[\\`a \\[b\\] `](x)';
    assert.strictEqual(gfm.parse(loneSrc), '<p>[`a [b] `](x)</p>\n');
    const loneToks = gfm.lexer(loneSrc);
    assert.strictEqual(loneToks[0]?.tokens?.[0]?.type, 'text');

    // Escaped backtick followed by a later backtick exercises unescapeLinkLabel directly
    const codeTailSrc = '[\\`a \\[b\\] `c`](x)';
    assert.strictEqual(gfm.parse(codeTailSrc), '<p><a href="x">`a [b] <code>c</code></a></p>\n');
    const codeTailTok = gfm.lexer(codeTailSrc)[0]?.tokens?.[0];
    assert.strictEqual(codeTailTok?.type, 'link');
    assert.strictEqual(codeTailTok?.text, '\\`a \\[b\\] `c`');

    // Escaped backtick with no closing backtick still unescapes \[ and \]
    const noCloseSrc = '[\\`a \\[b\\]](x)';
    assert.strictEqual(gfm.parse(noCloseSrc), '<p><a href="x">`a [b]</a></p>\n');
    const noCloseTok = gfm.lexer(noCloseSrc)[0]?.tokens?.[0];
    assert.strictEqual(noCloseTok?.type, 'link');
    assert.strictEqual(noCloseTok?.text, '\\`a [b]');

    // Escaped backtick followed by double backticks at label end
    const doubleEndSrc = '[\\`a \\[b\\] ``](x)';
    assert.strictEqual(gfm.parse(doubleEndSrc), '<p><a href="x">`a [b] ``</a></p>\n');
    const doubleEndTok = gfm.lexer(doubleEndSrc)[0]?.tokens?.[0];
    assert.strictEqual(doubleEndTok?.type, 'link');
    assert.strictEqual(doubleEndTok?.text, '\\`a [b] ``');

    // Real codespan (and escaped backslash before codespan) keep \[ and \] literal
    const realCodeSrc = '[`a \\[b\\]`](x)';
    assert.strictEqual(gfm.parse(realCodeSrc), '<p><a href="x"><code>a \\[b\\]</code></a></p>\n');
    assert.strictEqual(gfm.lexer(realCodeSrc)[0]?.tokens?.[0]?.text, '`a \\[b\\]`');

    const escSlashCodeSrc = '[\\\\`a \\[b\\]`](x)';
    assert.strictEqual(gfm.parse(escSlashCodeSrc), '<p><a href="x">\\<code>a \\[b\\]</code></a></p>\n');
    assert.strictEqual(gfm.lexer(escSlashCodeSrc)[0]?.tokens?.[0]?.text, '\\\\`a \\[b\\]`');
  });

  it('D12 Hazard #7: honors live in-place hrRegex & CM blockquote rules mutations and inline trailing-whitespace extensions', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const cm = new Marked(COMMONMARK);

    // 7a. Direct in-place mutation of live rules.other.hrRegex (catches `=== other.hrRegex` identity checks)
    const lxHr = new Lexer({ ...DEFAULT_GFM });
    const otherRules = lxHr.options.tokenizer.rules.other;
    const origHrRegex = otherRules.hrRegex;
    try {
      otherRules.hrRegex = () => /^ {0,3}(?:%[ \t]*){3,}(?:\n+|$)/;
      const tokens = lxHr.lex('- a\n%%%');
      assert.strictEqual(
        new Parser({ ...DEFAULT_GFM }).parse(tokens),
        '<ul>\n<li>a</li>\n</ul>\n<p>%%%</p>\n',
      );
    } finally {
      otherRules.hrRegex = origHrRegex;
    }

    // 7b. Direct in-place mutation of live rules.block.blockquote in CM mode (catches `=== block.normal.blockquote`)
    const lxBqCm = new Lexer({ ...COMMONMARK });
    const blockRules = lxBqCm.options.tokenizer.rules.block;
    const origBlockquote = blockRules.blockquote;
    try {
      blockRules.blockquote = /^(?: {0,3}>[^\n]*(?:\n|$))+(?:[^\n]+(?:\n|$))*/;
      const tokens = lxBqCm.lex('> > a\n# h');
      assert.strictEqual(
        new Parser({ ...COMMONMARK }).parse(tokens),
        '<blockquote>\n<blockquote>\n<p>a</p>\n<h1>h</h1>\n</blockquote>\n</blockquote>\n',
      );
    } finally {
      blockRules.blockquote = origBlockquote;
    }

    // 7c. Custom extensions.inline matching trailing spaces before newline must still fire
    for (const opts of [DEFAULT_GFM, GFM_BREAKS]) {
      const mExt = new Marked(opts);
      mExt.use({
        extensions: [{
          name: 'trailingWs',
          level: 'inline',
          start(src) {
            return src.indexOf('  \n');
          },
          tokenizer(src) {
            const match = /^ {2}\n +/.exec(src);
            if (match) {
              return { type: 'trailingWs', raw: match[0] };
            }
          },
          renderer() {
            return '<WS>';
          },
        }],
      });
      assert.strictEqual(mExt.parse('a  \n   '), '<p>a<WS></p>\n');

      // Tokenizer-only inline extension (WITHOUT `start`) exercises `!ext?.inline` independently of `!ext?.startInline`
      const mExtNoStart = new Marked(opts);
      mExtNoStart.use({
        extensions: [{
          name: 'trailingWsNoStart',
          level: 'inline',
          tokenizer(src) {
            const match = /^ {2,}\n +/.exec(src);
            if (match) {
              return { type: 'trailingWsNoStart', raw: match[0] };
            }
          },
          renderer() {
            return '<WS2>';
          },
        }],
      });
      assert.strictEqual(mExtNoStart.parse('a   \n  '), '<p>a<WS2></p>\n');
    }

    // Post-restore unpolluted baseline checks
    assert.strictEqual(gfm.parse('- a\n%%%'), '<ul>\n<li>a\n%%%</li>\n</ul>\n');
    assert.strictEqual(
      cm.parse('> > a\n# h'),
      '<blockquote>\n<blockquote>\n<p>a</p>\n</blockquote>\n</blockquote>\n<h1>h</h1>\n',
    );
  });

  it('D12 Commit #14A Blocking #2: allows custom tokenizer.url override to match "~custom" without del swallowing "~"', () => {
    const mUrl = new Marked(DEFAULT_GFM);
    mUrl.use({
      tokenizer: {
        url(src) {
          if (src.startsWith('~custom')) {
            return { type: 'link', raw: '~custom', text: '', href: 'https://x.com', tokens: [] };
          }
          return false;
        },
      },
    });
    assert.strictEqual(mUrl.parse('~custom'), '<p><a href="https://x.com"></a></p>\n');
  });
});

describe('D17 Surprise Audit #3 regression guards', () => {
  it('Audit #3 Blocking #2: keeps uppercase HTML tags inside blockquote while lowercase interrupts across all 4 presets', () => {
    const presets = [
      ['gfm', DEFAULT_GFM],
      ['commonmark', COMMONMARK],
      ['gfm+breaks', GFM_BREAKS],
      ['pedantic', PEDANTIC],
    ];
    for (const [label, opts] of presets) {
      const m = new Marked(opts);
      for (const tag of ['<DIV>', '<P>', '<SCRIPT>', '<HR>']) {
        assert.strictEqual(
          m.parse('> a\n' + tag),
          '<blockquote>\n<p>a</p>\n' + tag + '</blockquote>\n',
          label + ': uppercase ' + tag + ' must not interrupt blockquote',
        );
      }
      assert.strictEqual(
        m.parse('> a\n<div>'),
        '<blockquote>\n<p>a</p>\n</blockquote>\n<div>',
        label + ': lowercase <div> must interrupt blockquote',
      );
    }
  });

  it('Audit #3 Blocking #3: keeps EOF trailing whitespace-only line inside blockquote while trailing newline ends it', () => {
    const presets = [
      ['gfm', DEFAULT_GFM, false],
      ['commonmark', COMMONMARK, false],
      ['gfm+breaks', GFM_BREAKS, false],
      ['pedantic', PEDANTIC, true],
    ];
    for (const [label, opts, isPedantic] of presets) {
      const m = new Marked(opts);

      for (const ws of [' ', '\t']) {
        const src = '> a\n' + ws;
        const toks = m.lexer(src);
        assert.strictEqual(toks.length, 1, label + ': EOF ws-only line stays in single blockquote token');
        assert.strictEqual(toks[0].type, 'blockquote');
        assert.strictEqual(
          toks[0].raw,
          isPedantic ? '> a\n' : src,
          label + ': unexpected blockquote raw for EOF ws-only line',
        );
        assert.strictEqual(m.parse(src), '<blockquote>\n<p>a</p>\n</blockquote>\n');
      }

      const endToks = m.lexer('> a\n \n');
      assert.deepStrictEqual(
        endToks.map((t) => t.type),
        ['blockquote', 'space'],
        label + ': whitespace-only line followed by newline must end blockquote',
      );
      assert.strictEqual(endToks[0].raw, '> a');

      const splitToks = m.lexer('> a\n \nb');
      assert.deepStrictEqual(
        splitToks.map((t) => t.type),
        ['blockquote', 'space', 'paragraph'],
        label + ': whitespace-only line followed by newline and paragraph must split blockquote',
      );
      assert.strictEqual(splitToks[0].raw, '> a');
      assert.strictEqual(m.parse('> a\n \nb'), '<blockquote>\n<p>a</p>\n</blockquote>\n<p>b</p>\n');
    }
  });

  it('Audit #3 Hazard #4: preserves pedantic custom tokenizer.link wrapper rewriting "[ALIAS]"', () => {
    const mPed = new Marked(PEDANTIC);
    mPed.use({
      tokenizer: {
        link(src) {
          if (src.startsWith('[ALIAS]')) {
            const tok = Tokenizer.prototype.link.call(this, '[Alias](https://example.com)' + src.slice(7));
            if (tok) {
              tok.raw = '[ALIAS]';
            }
            return tok;
          }
          return false;
        },
      },
    });
    assert.strictEqual(
      mPed.parse('[ALIAS] trailing (note)'),
      '<p><a href="https://example.com">Alias</a> trailing (note)</p>\n',
    );
    assert.strictEqual(
      mPed.parse('prefix [ALIAS] trailing (note)'),
      '<p>prefix <a href="https://example.com">Alias</a> trailing (note)</p>\n',
    );
  });

  it('Audit #3 Hazard #7: honors custom rules.block.table override not matching rules.other.tableHeader', () => {
    const customTableRe = /^::TABLE::\n([^\n]+)\n([^\n]+)\n((?:[^\n]+(?:\n|$))*)/;
    const md = '::TABLE::\na | b\n- | -\n1 | 2\n';
    const expectedHtml = '<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n';

    // 1. Cloned rules.block.table override
    const lxClone = new Lexer({ ...DEFAULT_GFM });
    assert.strictEqual(lxClone.options.tokenizer.rules.other.tableHeader.test(md), false);
    lxClone.options.tokenizer.rules = {
      ...lxClone.options.tokenizer.rules,
      block: {
        ...lxClone.options.tokenizer.rules.block,
        table: customTableRe,
      },
    };
    const cloneTokens = lxClone.lex(md);
    assert.strictEqual(cloneTokens[0]?.type, 'table');
    assert.strictEqual(new Parser({ ...DEFAULT_GFM }).parse(cloneTokens), expectedHtml);

    // 2. Direct in-place mutation of live rules.block.table (catches `=== block.gfm.table` identity checks)
    const lxLive = new Lexer({ ...DEFAULT_GFM });
    const blockRules = lxLive.options.tokenizer.rules.block;
    const origTable = blockRules.table;
    try {
      blockRules.table = customTableRe;
      const liveTokens = lxLive.lex(md);
      assert.strictEqual(liveTokens[0]?.type, 'table');
      assert.strictEqual(new Parser({ ...DEFAULT_GFM }).parse(liveTokens), expectedHtml);
    } finally {
      blockRules.table = origTable;
    }

    // Fresh Marked instance remains completely unpolluted
    const gfm = new Marked(DEFAULT_GFM);
    assert.strictEqual(gfm.lexer(md)[0]?.type, 'paragraph');
  });
});
