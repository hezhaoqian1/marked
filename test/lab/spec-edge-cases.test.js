import assert from 'node:assert';
import { describe, it } from 'node:test';
import { Lexer, Marked, Parser, Renderer, TextRenderer, Tokenizer } from '../../lib/marked.esm.js';

const DEFAULT_GFM = { gfm: true, breaks: false, pedantic: false };
const COMMONMARK = { gfm: false, breaks: false, pedantic: false };
const GFM_BREAKS = { gfm: true, breaks: true, pedantic: false };
const PEDANTIC = { gfm: false, breaks: false, pedantic: true };

describe('spec & parser edge-case regression guards (Explorer B/C audit)', () => {
  it('1. preserves GFM §6.9 email autolinks with leading underscores (matches mExt & cmark-gfm)', () => {
    const gfm = new Marked(DEFAULT_GFM);
    assert.strictEqual(gfm.parse('_a@b.com'), '<p><a href="mailto:_a@b.com">_a@b.com</a></p>\n');
    assert.strictEqual(gfm.parse('__a@b.com'), '<p><a href="mailto:__a@b.com">__a@b.com</a></p>\n');
    assert.strictEqual(gfm.parse(' _a@b.com'), '<p> <a href="mailto:_a@b.com">_a@b.com</a></p>\n');
    assert.strictEqual(gfm.parse('foo _a@b.com'), '<p>foo <a href="mailto:_a@b.com">_a@b.com</a></p>\n');
  });

  it('2. preserves GFM §6.9 email autolink with trailing unmatched underscore (#4099 parity)', () => {
    const gfm = new Marked(DEFAULT_GFM);
    assert.strictEqual(
      gfm.parse('_foo@bar.com _'),
      '<p><a href="mailto:_foo@bar.com">_foo@bar.com</a> _</p>\n',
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

  it('5. allows GFM setext heading when continuation line has 4+ spaces and bare pipe (CommonMark/GFM parity)', () => {
    const gfm = new Marked(DEFAULT_GFM);
    assert.strictEqual(
      gfm.parse('foo\n    |\n==='),
      '<h1>foo\n    |</h1>\n',
    );
  });

  it('6. terminates GFM table cleanly on tab-only blank lines without emitting phantom empty rows', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const expectedTable = '<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n';
    assert.strictEqual(gfm.parse('| a | b |\n| - | - |\n| 1 | 2 |\n\t\n'), expectedTable);
    assert.strictEqual(gfm.parse('| a | b |\n| - | - |\n| 1 | 2 |\n\t'), expectedTable);
    assert.strictEqual(gfm.parse('| a | b |\n| - | - |\n| 1 | 2 |\n\t\nafter'), expectedTable + '<p>after</p>\n');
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
    // Round 13 (§6.6): `<!a>` is a valid inline declaration while `<?>`, `<!>`, and `<!1>` remain escaped
    assert.strictEqual(gfm.parse('a <?> b <!a> c <!> d <!1> e <![CDATA[]]> f'), '<p>a &lt;?&gt; b <!a> c &lt;!&gt; d &lt;!1&gt; e <![CDATA[]]> f</p>\n');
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
        '<blockquote>\n<h1>a\nb</h1>\n</blockquote>\n',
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

    // Lone trailing backtick is allowed in link labels per CommonMark §6.1 / §6.3 (Round 22)
    const loneSrc = '[\\`a \\[b\\] `](x)';
    assert.strictEqual(gfm.parse(loneSrc), '<p><a href="x">`a [b] `</a></p>\n');
    const loneTok = gfm.lexer(loneSrc)[0]?.tokens?.[0];
    assert.strictEqual(loneTok?.type, 'link');
    assert.strictEqual(loneTok?.text, '\\`a [b] `');

    // Escaped backtick followed by a later backtick exercises unescapeLinkLabel directly
    const codeTailSrc = '[\\`a \\[b\\] `c`](x)';
    assert.strictEqual(gfm.parse(codeTailSrc), '<p><a href="x">`a [b] <code>c</code></a></p>\n');
    const codeTailTok = gfm.lexer(codeTailSrc)[0]?.tokens?.[0];
    assert.strictEqual(codeTailTok?.type, 'link');
    assert.strictEqual(codeTailTok?.text, '\\`a [b] `c`');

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
      assert.strictEqual(mExt.parseInline('a  \n   '), 'a<WS>');
      assert.strictEqual(mExt.parse('a  \n   b'), '<p>a<WS>b</p>\n');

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
      assert.strictEqual(mExtNoStart.parseInline('a   \n  '), 'a<WS2>');
      assert.strictEqual(mExtNoStart.parse('a   \n  b'), '<p>a<WS2>b</p>\n');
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
  it('Audit #3 Blocking #2 (updated in Round 11 for §4.6): interrupts blockquote on both uppercase and lowercase Type 1-6 HTML tags while keeping Type 7 inside across all 4 presets', () => {
    const presets = [
      ['gfm', DEFAULT_GFM],
      ['commonmark', COMMONMARK],
      ['gfm+breaks', GFM_BREAKS],
      ['pedantic', PEDANTIC],
    ];
    for (const [label, opts] of presets) {
      const m = new Marked(opts);
      for (const tag of ['<DIV>', '<P>', '<SCRIPT>', '<HR>', '<div>']) {
        assert.strictEqual(
          m.parse('> a\n' + tag),
          '<blockquote>\n<p>a</p>\n</blockquote>\n' + tag,
          label + ': Type 1-6 ' + tag + ' must interrupt blockquote',
        );
      }
      assert.ok(
        !m.parse('> a\n<SPAN>x</SPAN>').includes('</blockquote>\n<SPAN>'),
        label + ': Type 7 <SPAN> must not interrupt blockquote',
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

describe('D19 Commit #18 block lheading guard & #maskBlocks fast-skip regression guards', () => {
  it('honors live in-place rules.block.lheading and custom tokenizer.lheading overrides without setext underlines', () => {
    const customLheadingRe = /^::H1::([^\n]+)(\n|$)/;
    const md = '::H1::Custom Title\n';

    // 1. Live in-place mutation of rules.block.lheading (GFM and CommonMark)
    for (const [label, opts] of [['gfm', DEFAULT_GFM], ['commonmark', COMMONMARK]]) {
      const lx = new Lexer({ ...opts });
      const blockRules = lx.options.tokenizer.rules.block;
      const origLheading = blockRules.lheading;
      try {
        blockRules.lheading = customLheadingRe;
        const toks = lx.lex(md);
        assert.strictEqual(toks[0]?.type, 'heading', label + ': live mutated rules.block.lheading must not be skipped');
        assert.strictEqual(toks[0]?.text, 'Custom Title');
        assert.strictEqual(new Parser({ ...opts }).parse(toks), '<h2>Custom Title</h2>\n');
      } finally {
        blockRules.lheading = origLheading;
      }
    }

    // 2. Custom tokenizer.lheading override via marked.use
    const mCustom = new Marked(DEFAULT_GFM);
    mCustom.use({
      tokenizer: {
        lheading(src) {
          const cap = /^::H1::([^\n]+)(?:\n|$)/.exec(src);
          if (cap) {
            return {
              type: 'heading',
              raw: cap[0],
              depth: 1,
              text: cap[1],
              tokens: this.lexer.inline(cap[1]),
            };
          }
          return false;
        },
      },
    });
    assert.strictEqual(mCustom.parse(md), '<h1>Custom Title</h1>\n');

    // Fresh baseline instance remains unpolluted
    assert.strictEqual(new Marked(DEFAULT_GFM).parse(md), '<p>::H1::Custom Title</p>\n');
  });

  it('honors live in-place rules.inline.blockSkip mutation when input lacks `, <, or [', () => {
    const lx = new Lexer({ ...DEFAULT_GFM });
    const inlineRules = lx.options.tokenizer.rules.inline;
    const origBlockSkip = inlineRules.blockSkip;
    try {
      inlineRules.blockSkip = /\{[^{}]*\}/g;
      const toks = lx.lex('*a {b*} c*');
      assert.strictEqual(
        new Parser({ ...DEFAULT_GFM }).parse(toks),
        '<p><em>a {b*} c</em></p>\n',
      );
    } finally {
      inlineRules.blockSkip = origBlockSkip;
    }

    // Fresh baseline instance remains unpolluted (without brace masking, inner * closes early)
    assert.strictEqual(
      new Marked(DEFAULT_GFM).parse('*a {b*} c*'),
      '<p><em>a {b</em>} c*</p>\n',
    );
  });

  it('preserves setext heading edge cases across GFM, CommonMark, and Pedantic', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const cm = new Marked(COMMONMARK);
    const ped = new Marked(PEDANTIC);

    // Trailing spaces before underline
    assert.strictEqual(gfm.parse('a   \n---'), '<h2>a</h2>\n');
    assert.strictEqual(cm.parse('a   \n---'), '<h2>a</h2>\n');

    // HR after space-only line (must not become setext heading)
    assert.strictEqual(gfm.parse('a\n   \n---'), '<p>a</p>\n<hr>\n');
    assert.strictEqual(cm.parse('a\n   \n---'), '<p>a</p>\n<hr>\n');

    // NBSP-only line is not an ASCII blank line per CommonMark §4.3 (Round 19) so it continues the setext heading
    assert.strictEqual(gfm.parse('a\n\u00a0\n---'), '<h2>a</h2>\n');

    // Non-interrupting `2. a` continues a setext heading inside a list item per CommonMark §4.3 (Round 19);
    // after a blank line, line-1 `2. a` still starts an ordered list instead of a setext heading
    assert.strictEqual(
      gfm.parse('- x\n  2. a\n  b\n  ---'),
      '<ul>\n<li><h2>x\n2. a\nb</h2>\n</li>\n</ul>\n',
    );
    assert.strictEqual(
      cm.parse('- x\n  2. a\n  b\n  ---'),
      '<ul>\n<li><h2>x\n2. a\nb</h2>\n</li>\n</ul>\n',
    );
    assert.strictEqual(
      cm.parse('- x\n\n  2. a\n     b\n     ==='),
      '<ul>\n<li><p>x</p>\n<ol start="2">\n<li><h1>a\nb</h1>\n</li>\n</ol>\n</li>\n</ul>\n',
    );

    // Setext underline `- ` overlaps `bull ` pattern and must still form a heading
    assert.strictEqual(gfm.parse('a\n- \n'), '<h2>a</h2>\n');
    assert.strictEqual(cm.parse('a\n- \n'), '<h2>a</h2>\n');

    // Setext headings after interrupting ATX heading / fence and non-interrupting `#tag`, 7 hashes, 4-space `#`
    assert.strictEqual(gfm.parse('a\n# h\nb1\nb2\n---'), '<p>a</p>\n<h1>h</h1>\n<h2>b1\nb2</h2>\n');
    assert.strictEqual(gfm.parse('a\n#tag\nb\n---'), '<h2>a\n#tag\nb</h2>\n');
    assert.strictEqual(gfm.parse('a\n####### 7\nb\n---'), '<h2>a\n####### 7\nb</h2>\n');
    assert.strictEqual(gfm.parse('a\n    # h\nb\n---'), '<h2>a\n    # h\nb</h2>\n');
    assert.strictEqual(
      gfm.parse('a\n```\ncode\n```\nb\n---'),
      '<p>a</p>\n<pre><code>code\n</code></pre>\n<h2>b</h2>\n',
    );

    // Pedantic setext paragraph interruption, blank-line isolation, and U+2028 non-dot boundary
    assert.strictEqual(ped.parse('a\nb\n---'), '<p>a</p>\n<h2>b</h2>\n');
    assert.strictEqual(ped.parse('a\nb\n==='), '<p>a</p>\n<h1>b</h1>\n');
    assert.strictEqual(ped.parse('a\nb\n#tag\n==='), '<p>a</p>\n<p>b</p>\n<h1>tag</h1>\n<p>===</p>\n');
    assert.strictEqual(ped.parse('a\na\n\nb\n---'), '<p>a\na</p>\n<h2>b</h2>\n');
    assert.strictEqual(ped.parse('a\n\u2028\n---'), '<p>a\n\u2028</p>\n<hr>\n');
  });
});

describe('Commit #19 inline plain-span, FAST_TEXT_RE, tab-skip, and Parser guards', () => {
  it('preserves plain-span entity decoding, raw-block escaping, hard breaks, and CM tilde parity', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const cm = new Marked(COMMONMARK);
    const brk = new Marked(GFM_BREAKS);

    // Whole-span plain-text exit still decodes numeric character references
    assert.strictEqual(gfm.parse('hello &#8212; world'), '<p>hello — world</p>\n');
    assert.strictEqual(cm.parse('hello &#65; world'), '<p>hello A world</p>\n');
    // Raw-block escaping preserves numeric references verbatim on whole-span & FAST_TEXT_RE
    const lx = new Lexer(DEFAULT_GFM);
    lx.state.inRawBlock = true;
    const rawToks = lx.inlineTokens('hello &#65; world');
    assert.strictEqual(rawToks.length, 1);
    assert.strictEqual(rawToks[0].text, 'hello &#65; world');
    assert.strictEqual(rawToks[0].escaped, true);
    assert.strictEqual(gfm.parse('<pre>a &#65; b</pre>'), '<pre>a &#65; b</pre>');
    assert.strictEqual(gfm.parse('<span><pre>a &#65; b</pre></span>'), '<p><span><pre>a &#65; b</pre></span></p>\n');

    // Hard breaks (normal 2-space, backslash, and breaks: true single newline)
    assert.strictEqual(gfm.parse('line1  \nline2'), '<p>line1<br>line2</p>\n');
    assert.strictEqual(gfm.parse('line1\\\nline2'), '<p>line1<br>line2</p>\n');
    assert.strictEqual(brk.parse('line1\nline2'), '<p>line1<br>line2</p>\n');

    // CommonMark tilde text + adjacent emphasis parity with FAST_TEXT_RE
    assert.strictEqual(cm.parse('foo ~bar~ baz'), '<p>foo ~bar~ baz</p>\n');
    assert.strictEqual(cm.parse('a~_b_'), '<p>a~<em>b</em></p>\n');
    assert.strictEqual(cm.parse('x ```~foo'), '<p>x ```~foo</p>\n');

    // List tab expansion parity with and without tabs
    assert.strictEqual(gfm.parse('- \tfoo\n\tbar'), '<ul>\n<li>foo\nbar</li>\n</ul>\n');
    assert.strictEqual(gfm.parse('-   foo\n    bar'), '<ul>\n<li>foo\nbar</li>\n</ul>\n');
    assert.strictEqual(gfm.parse('-   foo\n  bar'), '<ul>\n<li>foo\n  bar</li>\n</ul>\n');

    // Audit #19: st.emSkip must not leak across nested outputLink bailout or t.url match
    // ('ü' is Unicode alphanumeric so emStrong sets emSkip=2 on '__', while ASCII email url starts at '__')
    assert.strictEqual(
      gfm.parse('[[y](u) </a> ü__a@b_c.com](v)'),
      '<p>[<a href="u">y</a> </a> ü<a href="mailto:__a@b_c.com">__a@b_c.com</a>](v)</p>\n',
    );
    assert.strictEqual(
      gfm.parse('ü__a@b_c.com _d_'),
      '<p>ü<a href="mailto:__a@b_c.com">__a@b_c.com</a> <em>d</em></p>\n',
    );
  });

  it('honors custom tokenizer overrides, live rules mutations, and Parser unknown/prototype tokens', () => {
    // Custom tokenizer.escape / link / reflink / inlineText on 100% plain input
    for (const method of ['escape', 'link', 'reflink']) {
      const m = new Marked(DEFAULT_GFM);
      m.use({
        tokenizer: {
          [method](src) {
            if (src.startsWith('MAGIC')) {
              return { type: 'text', raw: 'MAGIC', text: 'HIT' };
            }
          },
        },
      });
      assert.strictEqual(m.parse('MAGIC'), '<p>HIT</p>\n', 'custom tokenizer.' + method + ' must not be bypassed');
    }

    // Live in-place rules.inline.{text,br,url} mutations on plain input
    const lxUrl = new Lexer(DEFAULT_GFM);
    const inRules = lxUrl.options.tokenizer.rules.inline;
    const origUrl = inRules.url;
    try {
      inRules.url = /^CUSTOMURL/;
      const toks = lxUrl.lex('CUSTOMURL');
      assert.strictEqual(toks[0].tokens[0].type, 'link');
      assert.strictEqual(toks[0].tokens[0].href, 'CUSTOMURL');
    } finally {
      inRules.url = origUrl;
    }

    // Mixed rules: CM inlineText paired with GFM url must still autolink URLs
    const lxMix = new Lexer(DEFAULT_GFM);
    const mixRules = lxMix.options.tokenizer.rules.inline;
    const origText = mixRules.text;
    try {
      mixRules.text = Lexer.rules.inline.normal.text;
      const toks = lxMix.lex('https://example.com');
      assert.strictEqual(toks[0].tokens[0].type, 'link');
    } finally {
      mixRules.text = origText;
    }

    // Parser.parse and Parser.parseInline must reject prototype keys as unknown tokens
    const parser = new Parser(DEFAULT_GFM);
    for (const badType of ['constructor', 'toString', 'valueOf', '__proto__', 'unknown_xyz']) {
      assert.throws(() => parser.parse([{ type: badType, raw: '' }]), /Token with .* type was not found/);
      assert.throws(() => parser.parseInline([{ type: badType, raw: '' }]), /Token with .* type was not found/);
    }
    assert.throws(() => parser.parse([{ type: 'escape', raw: '\\*', text: '*' }]), /Token with "escape" type was not found/);
    assert.strictEqual(parser.parseInline([{ type: 'escape', raw: '\\*', text: '*' }]), '*');
    const silentParser = new Parser({ ...DEFAULT_GFM, silent: true });
    const origErr = console.error;
    const errs = [];
    console.error = (msg) => errs.push(msg);
    try {
      assert.strictEqual(silentParser.parse([{ type: 'constructor', raw: '' }]), '');
      assert.strictEqual(silentParser.parseInline([{ type: 'constructor', raw: '' }]), '');
      assert.strictEqual(errs.length, 2);
    } finally {
      console.error = origErr;
    }

    // Commit #20: Pedantic P1-4 closer-bypass parity & live rules.block.paragraph mutation
    const ped = new Marked(PEDANTIC);
    assert.strictEqual(ped.parse('a\n<div>\nb\n---'), '<p>a\n<div></p>\n<h2>b</h2>\n');
    assert.strictEqual(ped.parse('a\n2. x\nb\n---'), '<p>a\n2. x</p>\n<h2>b</h2>\n');
    assert.strictEqual(ped.parse('a\n    code\nb\n---'), '<p>a\n    code</p>\n<h2>b</h2>\n');
    assert.strictEqual(ped.parse('a\n```\nb\n---'), '<p>a\n```</p>\n<h2>b</h2>\n');
    assert.strictEqual(ped.parse('a\n\u00a0\nb\n---'), '<p>a</p>\n<p>\u00a0</p>\n<h2>b</h2>\n');
    assert.strictEqual(ped.parse('0\n0\nb\n---'), '<p>0</p>\n<p>0</p>\n<h2>b</h2>\n');

    const lxPed = new Lexer(PEDANTIC);
    const pedRules = lxPed.options.tokenizer.rules.block;
    const origPedPara = pedRules.paragraph;
    try {
      pedRules.paragraph = /^(CUSTOM)/;
      const toks = lxPed.lex('CUSTOM');
      assert.strictEqual(toks[0]?.type, 'paragraph');
      assert.strictEqual(toks[0]?.text, 'CUSTOM');
    } finally {
      pedRules.paragraph = origPedPara;
    }
  });
});

describe('HTML/autolink bracket & escape precedence in links/images/reflinks', () => {
  it('handles standalone tokenizer.link/reflink calls and custom tag/autolink rules', () => {
    const lx = new Lexer(COMMONMARK);
    const tok = lx.options.tokenizer;
    const linkTok = tok.link('[<span title="a]b">hi</span>](/url)');
    assert.strictEqual(linkTok?.type, 'link');
    assert.strictEqual(linkTok?.href, '/url');
    assert.strictEqual(linkTok?.text, '<span title="a]b">hi</span>');

    const refTok = tok.reflink('[<span title="a]b">hi</span>][r]', { r: { href: '/ref', title: null } });
    assert.strictEqual(refTok?.type, 'link');
    assert.strictEqual(refTok?.href, '/ref');
    assert.strictEqual(refTok?.text, '<span title="a]b">hi</span>');

    // Escaped '<' prevents HTML tag precedence so '\]' is unescaped in token.text while '\<' stays intact
    const escLtTok = tok.link('[\\<span title="a\\]b">](/url)');
    assert.strictEqual(escLtTok?.type, 'link');
    assert.strictEqual(escLtTok?.text, '\\<span title="a]b">');

    // Extension calling tokenizer.link() on synthetic source during active inlineTokens must not collide with st.htmlMasked
    const mSynth = new Marked(COMMONMARK);
    mSynth.use({
      extensions: [{
        name: 'synthLink',
        level: 'inline',
        start(src) { return src.indexOf('@@'); },
        tokenizer(src) {
          if (src.startsWith('@@')) {
            const inner = this.lexer.options.tokenizer.link('[<span title="x]y">ok</span>](/synth)');
            return { type: 'synthLink', raw: '@@', tokens: inner ? [inner] : [] };
          }
        },
        renderer(token) {
          return this.parser.parseInline(token.tokens);
        },
      }],
    });
    assert.strictEqual(
      mSynth.parse('[<span title="a]b">hi</span>](/u) @@'),
      '<p><a href="/u"><span title="a]b">hi</span></a> <a href="/synth"><span title="x]y">ok</span></a></p>\n',
    );

    // Pedantic mode stays unaffected
    const ped = new Marked(PEDANTIC);
    assert.strictEqual(ped.parse('[<span title="a]b">hi</span>](/url)'), '<p>[<span title="a]b">hi</span>](/url)</p>\n');

    // Custom rules.inline.tag override is honored by scanLinkSpans
    const lxCustom = new Lexer(COMMONMARK);
    const inRules = lxCustom.options.tokenizer.rules.inline;
    const origTag = inRules.tag;
    try {
      inRules.tag = /^<CUSTOM[^\n>]*>/;
      const toks = lxCustom.lex('[<CUSTOM ]>hi](/url)');
      assert.strictEqual(toks[0].tokens[0].type, 'link');
      assert.strictEqual(toks[0].tokens[0].href, '/url');
    } finally {
      inRules.tag = origTag;
    }
  });

  it('stays strictly linear O(n) on adversarial HTML-in-link and unclosed-bracket inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['nested [ <span title="]"> + ](x)', n => '[a <span title="]">'.repeat(n) + '](x)'],
      ['unclosed [ <span title="x">', n => '[a <span title="x">'.repeat(n)],
      ['unclosed [ without <', n => '[a '.repeat(n)],
      ['em + [ <span title="]">a*', n => '*[<span title="]">a*'.repeat(n)],
      ['em + [a][x + trailing html', n => '*[a][x'.repeat(n) + '<span title="]">\n\n[a]: /a'],
    ];
    for (const [name, gen] of payloads) {
      gfm.parse(gen(500));
      const t0 = performance.now();
      gfm.parse(gen(15000));
      const dt = performance.now() - t0;
      assert.ok(dt < 400, `${name} took ${dt.toFixed(1)}ms at N=15000 (expected linear < 400ms)`);
    }
  });
});

describe('Numeric character references in link href/title, defs, and fenced code info strings', () => {
  it('decodes NCRs and preserves single-pass escape precedence in token AST and HTML across modes', () => {
    const cm = new Marked(COMMONMARK);
    const ped = new Marked(PEDANTIC);

    // Token AST inspection for inline links, defs, and fenced code blocks
    const linkTok = cm.lexer('[a](/foo&#32;bar "t&#34;t &#0;")')[0].tokens[0];
    assert.strictEqual(linkTok.type, 'link');
    assert.strictEqual(linkTok.href, '/foo bar');
    assert.strictEqual(linkTok.title, 't"t \ufffd');

    // Escaped `&` without entity body stays literal `&` in token.href (backward compatible)
    const escAmpTok = cm.lexer('[a](/foo\\&bar)')[0].tokens[0];
    assert.strictEqual(escAmpTok.href, '/foo&bar');
    assert.strictEqual(cm.parse('[a](/foo\\&bar)'), '<p><a href="/foo&amp;bar">a</a></p>\n');

    // Escaped `&` before entity body is protected from entity interpretation
    assert.strictEqual(cm.parse('[a](/foo\\&amp;bar)'), '<p><a href="/foo&amp;amp;bar">a</a></p>\n');
    assert.strictEqual(cm.parse('[a](/foo\\&#35;bar)'), '<p><a href="/foo&amp;#35;bar">a</a></p>\n');
    assert.strictEqual(cm.parse('[a](/foo\\\\&#35;bar)'), '<p><a href="/foo%5C#bar">a</a></p>\n');

    // Def token AST
    const defTok = cm.lexer('[r]: /foo&#32;bar "t&#34;t"')[0];
    assert.strictEqual(defTok.type, 'def');
    assert.strictEqual(defTok.href, '/foo bar');
    assert.strictEqual(defTok.title, 't"t');

    // Fenced code token AST
    const fenceTok = cm.lexer('```&#106;s&#32;meta\nx\n```')[0];
    assert.strictEqual(fenceTok.type, 'code');
    assert.strictEqual(fenceTok.lang, 'js meta');
    assert.strictEqual(cm.parse('```&#106;s&#32;meta\nx\n```'), '<pre><code class="language-js">x\n</code></pre>\n');

    // Pedantic mode decodes NCRs in link href & title
    assert.strictEqual(ped.parse('[a](/foo&#32;bar "t&#34;t")'), '<p><a href="/foo%20bar" title="t&quot;t">a</a></p>\n');

    // Custom rules.inline.anyPunctuation override is honored both with and without NCRs
    const lxCustom = new Lexer(COMMONMARK);
    const inRules = lxCustom.options.tokenizer.rules.inline;
    const origAnyPunct = inRules.anyPunctuation;
    try {
      inRules.anyPunctuation = /!(.)/g;
      const toks = lxCustom.lex('[a](/foo!#bar)\n\n[a](/foo!&#35;bar&#32;baz)');
      assert.strictEqual(toks[0].tokens[0].href, '/foo#bar');
      assert.strictEqual(toks[2].tokens[0].href, '/foo&amp;#35;bar baz');
    } finally {
      inRules.anyPunctuation = origAnyPunct;
    }
  });

  it('stays strictly linear O(n) on adversarial NCR and escaped-NCR link/fence inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['repeated NCR in href', n => '[a](/foo' + '&#35;'.repeat(n) + ')'],
      ['repeated escaped NCR in href', n => '[a](/foo' + '\\&#35;'.repeat(n) + ')'],
      ['repeated bare & + NCR in title', n => '[a](/u "' + '&&#35;'.repeat(n) + '")'],
      ['repeated NCR in fence info', n => '```' + '&#106;'.repeat(n) + '\nx\n```'],
    ];
    for (const [name, gen] of payloads) {
      gfm.parse(gen(500));
      const t0 = performance.now();
      gfm.parse(gen(15000));
      const dt = performance.now() - t0;
      assert.ok(dt < 400, `${name} took ${dt.toFixed(1)}ms at N=15000 (expected linear < 400ms)`);
    }
  });
});

describe('GFM §6.9 extended www. autolink preceding-boundary enforcement', () => {
  it('preserves standalone tokenizer.url, return-false spies, custom rules.inline.url, breaks, and CommonMark', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const cm = new Marked(COMMONMARK);

    // Merged plain text AST on [www.example.com] and email fallback on [www.foo@bar.com]
    const toks = gfm.lexer('[www.example.com]')[0].tokens;
    assert.strictEqual(toks.length, 1);
    assert.strictEqual(toks[0].type, 'text');
    assert.strictEqual(toks[0].text, '[www.example.com]');
    assert.strictEqual(gfm.parse('[www.foo@bar.com]'), '<p>[<a href="mailto:www.foo@bar.com">www.foo@bar.com</a>]</p>\n');

    // GFM breaks & NBSP whitespace
    assert.strictEqual(brk.parse('a\nwww.example.com'), '<p>a<br><a href="http://www.example.com">www.example.com</a></p>\n');
    assert.strictEqual(brk.parse('[www.example.com]'), '<p>[www.example.com]</p>\n');
    assert.strictEqual(gfm.parse('a\u00a0www.example.com'), '<p>a\u00a0<a href="http://www.example.com">www.example.com</a></p>\n');
    assert.strictEqual(cm.parse('www.example.com'), '<p>www.example.com</p>\n');

    // Standalone tokenizer.url('www.example.com') still works after a blocked parse
    const lx = new Lexer(DEFAULT_GFM);
    const urlTok = lx.options.tokenizer.url('www.example.com');
    assert.strictEqual(urlTok?.type, 'link');
    assert.strictEqual(urlTok?.href, 'http://www.example.com');

    // Return-false spy on tokenizer.url sees unmodified src and matches stock Marked byte-for-byte
    const seen = [];
    const mSpy = new Marked(DEFAULT_GFM);
    mSpy.use({
      tokenizer: {
        url(src) {
          seen.push(src);
          return false;
        },
      },
    });
    assert.strictEqual(mSpy.parse('[www.example.com]'), '<p>[www.example.com]</p>\n');
    assert.ok(seen.includes('www.example.com]'), 'return-false spy must receive unmodified src');
    assert.strictEqual(mSpy.parse('[www.foo@bar.com]'), '<p>[<a href="mailto:www.foo@bar.com">www.foo@bar.com</a>]</p>\n');

    // Custom rules.inline.url override is honored without GFM www. boundary interference
    const lxCustom = new Lexer(DEFAULT_GFM);
    const inRules = lxCustom.options.tokenizer.rules.inline;
    const origUrl = inRules.url;
    try {
      inRules.url = /^(www\.)custom/;
      const customToks = lxCustom.lex('[www.custom]');
      assert.strictEqual(customToks[0].tokens[1].type, 'link');
      assert.strictEqual(customToks[0].tokens[1].href, 'http://www.custom');
    } finally {
      inRules.url = origUrl;
    }
  });

  it('stays strictly linear O(n) on adversarial bracketed and escaped www. inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['repeated [www.example.com]', n => '[www.example.com]'.repeat(n)],
      ['repeated \\[www.example.com]', n => '\\[www.example.com]'.repeat(n)],
      ['repeated ![www.example.com]', n => '![www.example.com]'.repeat(n)],
      ['repeated [www.foo@bar.com]', n => '[www.foo@bar.com]'.repeat(n)],
    ];
    for (const [name, gen] of payloads) {
      gfm.parse(gen(500));
      const t0 = performance.now();
      gfm.parse(gen(15000));
      const dt = performance.now() - t0;
      assert.ok(dt < 400, `${name} took ${dt.toFixed(1)}ms at N=15000 (expected linear < 400ms)`);
    }
  });
});

describe('CommonMark §4.7 / §6.3 link reference definition title & label blank-line rejection', () => {
  it('rejects blank lines (empty, spaces, tabs, and backslash-preceded) in def titles, labels, and parseInline titles', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const cm = new Marked(COMMONMARK);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [gfm, cm, brk]) {
      // Double-quote, single-quote, and paren titles with empty / space / tab blank lines
      assert.strictEqual(m.lexer('[a]: /u "first\n\nsecond"').links.a, undefined);
      assert.strictEqual(m.lexer('[a]: /u "first\n  \nsecond"').links.a, undefined);
      assert.strictEqual(m.lexer('[a]: /u "first\n\t\nsecond"').links.a, undefined);
      assert.strictEqual(m.lexer("[a]: /u 'first\n  \nsecond'").links.a, undefined);
      assert.strictEqual(m.lexer("[a]: /u 'first\n\t\nsecond'").links.a, undefined);
      assert.strictEqual(m.lexer('[a]: /u (first\n\nsecond)').links.a, undefined);
      assert.strictEqual(m.lexer('[a]: /u (first\n  \nsecond)').links.a, undefined);
      assert.strictEqual(m.lexer('[a]: /u (first\n\t\nsecond)').links.a, undefined);

      // Trailing backslash before blank line cannot jump across blank line in title or label
      assert.strictEqual(m.lexer('[a]: /u "a\\\n\nb"').links.a, undefined);
      assert.strictEqual(m.lexer('[a]: /u "a\\\n  \nb"').links.a, undefined);
      assert.strictEqual(m.lexer("[a]: /u 'a\\\n\nb'").links.a, undefined);
      assert.strictEqual(m.lexer('[a]: /u (a\\\n\nb)').links.a, undefined);
      assert.strictEqual(m.lexer('[a\\\n\nb]: /u').links['a\\\n\nb'], undefined);

      // Next-line invalid title falls back to title-less def and preserves both following paragraphs
      const fbToks = m.lexer('[a]: /u\n"line1\n\nline2"');
      assert.deepStrictEqual(fbToks.links.a, { href: '/u', title: undefined });
      assert.deepStrictEqual(
        fbToks.filter(t => t.type === 'paragraph').map(t => t.text),
        ['"line1', 'line2"'],
      );

      // Blockquote-nested invalid title preserves blockquote paragraphs instead of collapsing
      const bqHtml = m.parse('> [a]: /u "first\n>\n> second"\n\n[a]');
      assert.strictEqual(
        bqHtml,
        '<blockquote>\n<p>[a]: /u &quot;first</p>\n<p>second&quot;</p>\n</blockquote>\n<p>[a]</p>\n',
      );

      // Valid single-newline multiline titles and backslash-before-newline still work
      assert.deepStrictEqual(m.lexer('[a]: /u "line1\nline2"').links.a, { href: '/u', title: 'line1\nline2' });
      assert.deepStrictEqual(m.lexer('[a]: /u "a\\\nb"').links.a, { href: '/u', title: 'a\\\nb' });
      assert.deepStrictEqual(m.lexer('[a]: /u "a\\\\\nb"').links.a, { href: '/u', title: 'a\\\nb' });
      assert.deepStrictEqual(m.lexer('[a]: /u (a \\(b\\)\nc)').links.a, { href: '/u', title: 'a (b)\nc' });

      // parseInline rejects blank lines inside inline link titles too (CommonMark §6.3)
      const isBrk = m === brk;
      assert.strictEqual(
        m.parseInline('[a](/u "first\n\nsecond")'),
        isBrk ? '[a](/u &quot;first<br><br>second&quot;)' : '[a](/u &quot;first\n\nsecond&quot;)',
      );
      assert.strictEqual(
        m.parseInline("[a](/u 'first\n  \nsecond')"),
        isBrk ? '[a](/u &#39;first<br><br>second&#39;)' : '[a](/u &#39;first\n<br>second&#39;)',
      );
      assert.strictEqual(
        m.parseInline('[a](/u (first\n\t\nsecond))'),
        isBrk ? '[a](/u (first<br><br>second))' : '[a](/u (first\n\t\nsecond))',
      );
      assert.strictEqual(m.parseInline('[a](/u "first\nsecond")'), '<a href="/u" title="first\nsecond">a</a>');
    }

    // Pedantic mode keeps its own Gruber single-line def rule unaffected
    assert.strictEqual(ped.parse('[a]: /u "first\n\nsecond"\n\n[a]'), '<p>[a]: /u &quot;first</p>\n<p>second&quot;</p>\n<p>[a]</p>\n');
    assert.strictEqual(ped.parse('[a]: /u "ok"\n\n[a]'), '<p><a href="/u" title="ok">a</a></p>\n');
  });

  it('stays strictly linear O(n) on adversarial unclosed, escaped, and whitespace-heavy def titles & labels', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['unclosed dq with repeated backslashes', n => '[a]: /u "' + '\\\\'.repeat(n)],
      ['unclosed dq with escaped newlines', n => '[a]: /u "' + 'a\\\n'.repeat(n)],
      ['unclosed dq with alternating blank lines', n => '[a]: /u "' + '\n '.repeat(n)],
      ['unclosed dq with wide indented lines', n => '[a]: /u "' + ('\n' + ' '.repeat(100) + 'a').repeat(n / 100)],
      ['unclosed paren with escaped parens', n => '[a]: /u (' + '\\('.repeat(n)],
      ['unclosed label with repeated backslashes', n => '[' + '\\\\'.repeat(n) + ': /u'],
    ];
    for (const [name, gen] of payloads) {
      gfm.parse(gen(500));
      const t0 = performance.now();
      gfm.parse(gen(15000));
      const dt = performance.now() - t0;
      assert.ok(dt < 400, `${name} took ${dt.toFixed(1)}ms at N=15000 (expected linear < 400ms)`);
    }
  });
});

describe('Retrospective quality audit #1 regression guards (O(n^2), re-entrancy, HTML/NCR/CRLF)', () => {
  it('Finding #4: isolates urlNoWww per-lexer across re-entrant parseInline and standalone Tokenizer instances', () => {
    const m1 = new Marked(DEFAULT_GFM);
    const m2 = new Marked(DEFAULT_GFM);
    m1.use({
      tokenizer: {
        url() {
          m2.parseInline('*hello*');
          return false;
        },
      },
    });
    assert.strictEqual(m1.parse('[www.example.com]'), '<p>[www.example.com]</p>\n');

    const m3 = new Marked(DEFAULT_GFM);
    const tok = new m3.Tokenizer(DEFAULT_GFM);
    tok.rules = {
      other: {},
      block: Lexer.rules.block.gfm,
      inline: Lexer.rules.inline.gfm,
    };
    let standaloneRes;
    m3.use({
      tokenizer: {
        url() {
          standaloneRes = tok.url('www.other.com');
          return false;
        },
      },
    });
    assert.strictEqual(m3.parse('[www.example.com]'), '<p>[www.example.com]</p>\n');
    assert.strictEqual(standaloneRes?.type, 'link');
    assert.strictEqual(standaloneRes?.href, 'http://www.other.com');
  });

  it('Findings #7 & #8: guards forged entities (&\\#65;, &#65\\;, &amp\\;) and custom anyPunctuation flags/groups', () => {
    const gfm = new Marked(DEFAULT_GFM);
    assert.strictEqual(gfm.parse('[a](/foo&\\#65;)'), '<p><a href="/foo&amp;#65;">a</a></p>\n');
    assert.strictEqual(gfm.parse('[a](/foo&#65\\;)'), '<p><a href="/foo&amp;#65;">a</a></p>\n');
    assert.strictEqual(gfm.parse('[a](/foo\\&amp\\;)'), '<p><a href="/foo&amp;amp;">a</a></p>\n');
    assert.strictEqual(gfm.parse('[a](/foo&amp\\;)'), '<p><a href="/foo&amp;amp;">a</a></p>\n');
    assert.strictEqual(gfm.parse('[a](/foo&amp;\\\\)'), '<p><a href="/foo&amp;%5C">a</a></p>\n');

    // Custom rules.inline.anyPunctuation without g flag, with sticky y flag, with 2/0/named capture groups
    const lexWithAp = (ap, md) => {
      const lx = new Lexer(DEFAULT_GFM);
      const origAp = lx.options.tokenizer.rules.inline.anyPunctuation;
      try {
        lx.options.tokenizer.rules.inline.anyPunctuation = ap;
        return lx.lex(md)[0].tokens[0].href;
      } finally {
        lx.options.tokenizer.rules.inline.anyPunctuation = origAp;
      }
    };
    assert.strictEqual(lexWithAp(/\\([!#])/, '[a](/x&#65;&#66;)'), '/xAB');
    assert.strictEqual(lexWithAp(/\\([!#])/y, '[a](/x&#65;&#66;\\!)'), '/xAB!');
    assert.strictEqual(lexWithAp(/\\([!])|@([0-9])/g, '[a](/x&#65;&#x42;\\!@7)'), '/xAB!7');
    assert.strictEqual(lexWithAp(/\\!/g, '[a](/x&#65;&#x42;)'), '/xAB');
    assert.strictEqual(lexWithAp(/\\(?<c>[!])/g, '[a](/x&#65;\\!&#x42;)'), '/xA!B');
  });

  it('Finding #9: parseInline / lexInline rejects CRLF blank lines inside link titles', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    for (const m of [cm, gfm]) {
      assert.strictEqual(m.parseInline('[a](/u "line1\r\n\r\nline2")'), '[a](/u &quot;line1\n\nline2&quot;)');
      assert.strictEqual(m.parseInline('[a](/u "line1\r\n  \r\nline2")'), '[a](/u &quot;line1\n<br>line2&quot;)');
      assert.strictEqual(m.parseInline('[a](/u (line1\r\n\r\nline2))'), '[a](/u (line1\n\nline2))');
      assert.strictEqual(m.parseInline('[a](/u "line1\r\nline2")'), '<a href="/u" title="line1\nline2">a</a>');
    }
  });

  it('Findings #1 & #2: stays strictly linear O(n) on masked-HTML suffix and repeated @www. inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['links before HTML attr bracket', n => '[a](b)'.repeat(n) + '<a title="]">', 32000, 120],
      ['unclosed brackets before HTML attr bracket', n => '[a'.repeat(n) + ')<a title="]">', 32000, 100],
      ['reflinks before HTML attr bracket', n => '[b]: /u\n\n*' + '[a][b]'.repeat(n) + '<a title="]">*', 32000, 180],
      ['bracket words before HTML attr bracket', n => '* ' + '[a] '.repeat(n) + '<a title="]"> *', 32000, 150],
      ['chained [a][ before HTML attr bracket', n => '[a]['.repeat(n) + '<a title="]">', 16000, 120],
      ['severed HTML comments in reflinks', n => '[<!--]: /u\n\n*' + '[x][<!--]-->'.repeat(n) + '*', 8000, 120],
      ['repeated @www.+ before @', n => '@www.+'.repeat(n) + '@', 16000, 100],
      ['repeated @www. before @', n => '@www.'.repeat(n) + '@', 16000, 100],
      ['repeated @www.a valid emails', n => '@www.a'.repeat(n), 8000, 60],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(500));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('GFM §4.10 table tab-aligned delimiter rows, alignments, and tab blank-line termination', () => {
  it('parses tab-aligned GFM tables, preserves AST align/rows, and isolates CommonMark/Pedantic', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const cm = new Marked(COMMONMARK);
    const ped = new Marked(PEDANTIC);

    const md = '| a | b | c |\n|\t:---\t|\t:---:\t|\t---:\t|\t\n| 1 | 2 | 3 |\n\t\nafter';
    const toks = gfm.lexer(md);
    assert.strictEqual(toks[0].type, 'table');
    assert.deepStrictEqual(toks[0].align, ['left', 'center', 'right']);
    assert.strictEqual(toks[0].rows.length, 1);
    assert.strictEqual(toks.at(-1).type, 'paragraph');
    assert.strictEqual(toks.at(-1).text, 'after');

    assert.strictEqual(brk.parse(md), gfm.parse(md));
    assert.ok(!cm.parse(md).includes('<table>'));
    assert.ok(!ped.parse(md).includes('<table>'));
  });

  it('stays strictly linear O(n) on adversarial tab-heavy table-like non-table inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['repeated tab-padded pipes failing at end', n => 'a | b\n' + '|\t---\t'.repeat(n) + 'x', 8000, 120],
      ['repeated tab-only blank lines after table', n => '| a | b |\n| - | - |\n| 1 | 2 |\n' + '\t\n'.repeat(n) + 'end', 16000, 120],
      ['repeated tab-delimited rejected table headers', n => ('a\n|\t---\t|\t---\t|\n').repeat(n), 4000, 150],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(200));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §4.7 link reference definition (def) tab support', () => {
  it('accepts tabs in def separators and trailing whitespace across CM, GFM, Breaks, and preserves Pedantic/AST', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    const md = '[a]:\t/u\t"title"\t\n[b]:\t\n\t</v\tw>\t\'s\'\t\n[c]: /x\t\n"bad" extra\n\n[a] [b] [c]';
    const expected = '<p>&quot;bad&quot; extra</p>\n<p><a href="/u" title="title">a</a> <a href="/v%09w" title="s">b</a> <a href="/x">c</a></p>\n';
    for (const m of [cm, gfm, brk]) {
      assert.strictEqual(m.parse(md), expected);
    }

    // Verify AST tokens and normalized links map directly
    const toks = cm.lexer('[tab\tkey]:\t/dest\t(paren title)\t');
    assert.strictEqual(toks.length, 1);
    assert.strictEqual(toks[0].type, 'def');
    assert.strictEqual(toks[0].tag, 'tab key');
    assert.strictEqual(toks[0].href, '/dest');
    assert.strictEqual(toks[0].title, 'paren title');
    assert.deepStrictEqual(toks.links['tab key'], { href: '/dest', title: 'paren title' });

    // Leading tab remains an indented code block, not a def
    const leadTab = cm.lexer('\t[a]: /u\n\n[a]');
    assert.strictEqual(leadTab[0].type, 'code');
    assert.strictEqual(leadTab.links.a, undefined);

    // Pedantic expands tabs to 4 spaces before block lexing and keeps its own block.pedantic.def behavior
    assert.strictEqual(ped.parse('[a]:\t/u\t"title"\t\n\n[a]'), '<p><a href="/u" title="title">a</a></p>\n');
  });

  it('stays strictly linear O(n) on adversarial tab-heavy near-miss def inputs', () => {
    const cm = new Marked(COMMONMARK);
    const payloads = [
      ['tab-only blank line after colon', n => '[a]:' + '\t'.repeat(n) + '\n' + '\t'.repeat(n) + '\n/u', 16000, 100],
      ['many tabs before unclosed title', n => '[a]: /u' + '\t'.repeat(n) + '"unclosed', 16000, 100],
      ['many tabs before non-title trailing text', n => '[a]: /u' + '\t'.repeat(n) + 'extra', 16000, 100],
      ['many tabs across newline before invalid title', n => '[a]: /u' + '\t'.repeat(n) + '\n' + '\t'.repeat(n) + '"t" extra', 16000, 100],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      cm.parse(gen(200));
      const t0 = performance.now();
      cm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('GFM §6.9 extended protocol autolink preceding-boundary enforcement', () => {
  it('blocks mid-word protocol autolinks (sftp://, tftp://, foohttp://) across GFM/Breaks while preserving AST and presets', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const cm = new Marked(COMMONMARK);
    const ped = new Marked(PEDANTIC);

    for (const m of [gfm, brk]) {
      assert.strictEqual(m.parse('sftp://example.com'), '<p>sftp://example.com</p>\n');
      assert.strictEqual(m.parse('tftp://example.com'), '<p>tftp://example.com</p>\n');
      assert.strictEqual(m.parse('myhttp://example.com'), '<p>myhttp://example.com</p>\n');
      assert.strictEqual(m.parse('1https://example.com'), '<p>1https://example.com</p>\n');
      assert.strictEqual(m.parse('``https://example.com'), '<p>``<a href="https://example.com">https://example.com</a></p>\n');
      assert.strictEqual(m.parse('``mailto:a@b.com'), '<p>``<a href="mailto:a@b.com">mailto:a@b.com</a></p>\n');
    }

    // Breaks newline right before protocol still autolinks
    assert.strictEqual(brk.parse('sftp://a.com\nhttps://b.com'), '<p>sftp://a.com<br><a href="https://b.com">https://b.com</a></p>\n');

    // AST emits a single text token for sftp://example.com (no spurious ftp:// link token)
    const para = gfm.lexer('sftp://example.com')[0];
    assert.strictEqual(para.tokens.length, 1);
    assert.strictEqual(para.tokens[0].type, 'text');
    assert.strictEqual(para.tokens[0].text, 'sftp://example.com');

    // CommonMark & Pedantic remain isolated (neither autolinks bare URLs)
    assert.strictEqual(cm.parse('sftp://example.com https://example.com'), '<p>sftp://example.com https://example.com</p>\n');
    assert.strictEqual(ped.parse('sftp://example.com https://example.com'), '<p>sftp://example.com https://example.com</p>\n');
  });

  it('stays strictly linear O(n) on adversarial repeated protocol-boundary inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['repeated sftp:// words', n => 'sftp://a.b '.repeat(n), 8000, 120],
      ['repeated myhttp:// words', n => 'myhttp://a.b '.repeat(n), 8000, 120],
      ['repeated foomailto: non-emails', n => 'foomailto:x '.repeat(n), 8000, 120],
      ['repeated space-mailto non-emails', n => 'a mailto:'.repeat(n), 8000, 120],
      ['long backtick run before https://', n => '`'.repeat(n) + 'https://example.com', 16000, 100],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(200));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §6.2 / GFM §6.5 astral Unicode surrogate-pair prevChar in emStrong and del', () => {
  it('passes full astral code points to emStrong/del across presets and custom tokenizers, and handles lone surrogates safely', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm, brk]) {
      assert.strictEqual(m.parse('🚀**「新功能」**'), '<p>🚀<strong>「新功能」</strong></p>\n');
      assert.strictEqual(m.parse('🔥**#1**'), '<p>🔥<strong>#1</strong></p>\n');
      assert.strictEqual(m.parse('😀*!wow!*'), '<p>😀<em>!wow!</em></p>\n');
      assert.strictEqual(m.parse('𠀀_foo_'), '<p>𠀀_foo_</p>\n');
      assert.strictEqual(m.parse('𝐀_bar_'), '<p>𝐀_bar_</p>\n');
      assert.strictEqual(m.parse('𠀀____foo____'), '<p>𠀀____foo____</p>\n');
    }

    // GFM & Breaks strikethrough after astral emoji
    for (const m of [gfm, brk]) {
      assert.strictEqual(m.parse('🚀~~(old)~~'), '<p>🚀<del>(old)</del></p>\n');
      assert.strictEqual(m.parse('🚀~~「旧版」~~'), '<p>🚀<del>「旧版」</del></p>\n');
    }
    // CommonMark does not enable GFM strikethrough
    assert.strictEqual(cm.parse('🚀~~(old)~~'), '<p>🚀~~(old)~~</p>\n');

    // Pedantic receives full astral prevChar too (e.g. emoji symbol before _-em-_)
    assert.strictEqual(ped.parse('🚀_-a-_'), '<p>🚀<em>-a-</em></p>\n');

    // Lone surrogates never throw and do not falsely match Unicode punctuation or whitespace (CommonMark §6.2)
    assert.strictEqual(cm.parse('\uDE80**!a!**'), '<p>\uDE80**!a!**</p>\n');
    assert.strictEqual(cm.parse('\uD83D**!a!**'), '<p>\uD83D**!a!**</p>\n');
    assert.strictEqual(cm.parse('\uDC00_foo_'), '<p>\uDC00_foo_</p>\n');

    // Custom tokenizer.emStrong and tokenizer.del receive full surrogate-pair prevChar
    const seen = [];
    const mSpy = new Marked({
      ...DEFAULT_GFM,
      tokenizer: {
        emStrong(src, maskedSrc, prevChar) {
          if (src[0] === '*' || src[0] === '_') seen.push(['emStrong', src[0], prevChar]);
          return false;
        },
        del(src, maskedSrc, prevChar) {
          if (src[0] === '~') seen.push(['del', src[0], prevChar]);
          return false;
        },
      },
    });
    assert.strictEqual(mSpy.parse('🚀**#1** 𠀀_x_ 🚀~~(y)~~'), '<p>🚀<strong>#1</strong> 𠀀_x_ 🚀<del>(y)</del></p>\n');
    assert.deepStrictEqual(seen, [['emStrong', '*', '🚀'], ['emStrong', '_', '𠀀'], ['emStrong', '_', 'x'], ['del', '~', '🚀']]);
  });

  it('stays strictly linear O(n) on adversarial astral-character delimiter inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['repeated astral letter + long underscore run', n => '𠀀' + '_'.repeat(n) + 'a', 16000, 100],
      ['repeated astral emoji + unclosed **!', n => '🚀**!'.repeat(n), 4000, 120],
      ['repeated astral emoji + unclosed ~~(', n => '🚀~~('.repeat(n), 4000, 120],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(200));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §6.3 / RFC 3986 bare percent encoding in cleanUrl', () => {
  it('encodes bare/invalid % while preserving valid %XX escapes across all presets and keeps decodeURI safe', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm, brk, ped]) {
      assert.strictEqual(m.parse('[a](/50%_off)'), '<p><a href="/50%25_off">a</a></p>\n');
      assert.strictEqual(m.parse('[a](/100%)'), '<p><a href="/100%25">a</a></p>\n');
      assert.strictEqual(m.parse('[a](/foo%ZZbar)'), '<p><a href="/foo%25ZZbar">a</a></p>\n');
      assert.strictEqual(m.parse('[a](/foo%2)'), '<p><a href="/foo%252">a</a></p>\n');
      assert.strictEqual(m.parse('[a](/foo%%20bar)'), '<p><a href="/foo%25%20bar">a</a></p>\n');
      assert.strictEqual(m.parse('[a](/foo%20bar%25%2f%C3%A9)'), '<p><a href="/foo%20bar%25%2f%C3%A9">a</a></p>\n');
      assert.strictEqual(m.parse('![x](/img/100%.png)'), '<p><img src="/img/100%25.png" alt="x"></p>\n');
    }

    // Rendered hrefs containing bare % remain valid RFC 3986 URIs that decodeURI can safely decode
    for (const href of ['/100%', '/50%_off', '/foo%ZZ', '/foo%%20bar', '/foo%25%20bar']) {
      const html = cm.parse(`[a](${href})`);
      const m = /href="([^"]+)"/.exec(html);
      assert.ok(m, `expected href for ${href}`);
      assert.doesNotThrow(() => decodeURI(m[1]));
    }

    // Unpaired surrogate still fails encodeURI gracefully (cleanUrl -> null -> fallback link text)
    assert.strictEqual(cm.parse('[fallback](/bad\uD800url)'), '<p>fallback</p>\n');
  });

  it('stays strictly linear O(n) on adversarial percent-heavy URLs', () => {
    const cm = new Marked(COMMONMARK);
    const payloads = [
      ['repeated bare % in href', n => '[a](/' + '%'.repeat(n) + ')', 16000, 100],
      ['repeated %25 in href', n => '[a](/' + '%25'.repeat(n) + ')', 16000, 100],
      ['repeated invalid %Z in href', n => '[a](/' + '%Z'.repeat(n) + ')', 16000, 100],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      cm.parse(gen(200));
      const t0 = performance.now();
      cm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §4.6 HTML Block Type 7 single-line closing tag boundary', () => {
  it('rejects newlines inside Type 7 closing tags while preserving single-line Type 7, Type 6, and AST structure', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);

    for (const m of [cm, gfm, brk]) {
      assert.strictEqual(
        m.parse('</a\n\n>\n# Heading'),
        '<p>&lt;/a</p>\n<blockquote>\n</blockquote>\n<h1>Heading</h1>\n',
      );
      assert.strictEqual(
        m.parse('</span\n>\n*important*'),
        '<p>&lt;/span</p>\n<blockquote>\n</blockquote>\n<p><em>important</em></p>\n',
      );
      // Valid single-line Type 7 closing tags with spaces/tabs still form raw HTML blocks
      assert.strictEqual(m.parse('</custom \t>\t\n*not em*'), '</custom \t>\t\n*not em*');
      // Type 6 closing tag followed by newline still starts a Type 6 HTML block per §4.6
      assert.strictEqual(m.parse('</div\n> quote'), '</div\n> quote');
    }

    // AST emits separate paragraph, blockquote, and heading tokens (not a single swallowed html block)
    const toks = cm.lexer('</a\n\n>\n# Heading').filter(t => t.type !== 'space');
    assert.deepStrictEqual(toks.map(t => t.type), ['paragraph', 'blockquote', 'heading']);
  });

  it('stays strictly linear O(n) on adversarial unclosed closing-tag inputs', () => {
    const cm = new Marked(COMMONMARK);
    const payloads = [
      ['unclosed </span before many newlines and >', n => '</span' + '\n'.repeat(n) + '>\n# h', 16000, 100],
      ['unclosed </span with many spaces/tabs before newline and >', n => '</span' + ' \t'.repeat(n) + '\n>\n*a*', 16000, 100],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      cm.parse(gen(200));
      const t0 = performance.now();
      cm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §4.6 case-insensitive, multi-line, and EOF HTML block interruption', () => {
  it('interrupts paragraphs, tables, blockquotes, and setext headings on uppercase/multi-line/EOF Type 1-6 HTML blocks', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);

    for (const m of [cm, gfm, brk]) {
      // Uppercase/mixed-case Type 1 & Type 6 interrupt paragraphs (preserving raw content inside SCRIPT/PRE/STYLE)
      assert.strictEqual(m.parse('Hello\n<DIV>\nfoo\n</DIV>'), '<p>Hello</p>\n<DIV>\nfoo\n</DIV>');
      assert.strictEqual(m.parse('Hello\n<Details>\n<summary>Hi</summary>\n</Details>'), '<p>Hello</p>\n<Details>\n<summary>Hi</summary>\n</Details>');
      assert.strictEqual(m.parse('Hello\n<SCRIPT>a * b * c</SCRIPT>'), '<p>Hello</p>\n<SCRIPT>a * b * c</SCRIPT>');
      assert.strictEqual(m.parse('Hello\n<PRE>\n*no em*\n</PRE>'), '<p>Hello</p>\n<PRE>\n*no em*\n</PRE>');
      assert.strictEqual(m.parse('Hello\n<Style>/* a */ /* b */</Style>'), '<p>Hello</p>\n<Style>/* a */ /* b */</Style>');
      assert.strictEqual(m.parse('Hello\n<TEXTAREA>*no em*</TEXTAREA>'), '<p>Hello</p>\n<TEXTAREA>*no em*</TEXTAREA>');

      // Multi-line Type 6 opening/closing tags interrupt paragraphs and blockquotes
      assert.strictEqual(m.parse('Hello\n<div\n>foo</div>'), '<p>Hello</p>\n<div\n>foo</div>');
      assert.strictEqual(m.parse('Hello\n</div\n>foo'), '<p>Hello</p>\n</div\n>foo');
      assert.strictEqual(m.parse('Hello\n<DIV\n>foo</DIV>'), '<p>Hello</p>\n<DIV\n>foo</DIV>');
      assert.strictEqual(m.parse('> Hello\n<DIV>\nfoo\n</DIV>'), '<blockquote>\n<p>Hello</p>\n</blockquote>\n<DIV>\nfoo\n</DIV>');
      assert.strictEqual(m.parse('> Hello\n<div\n>foo</div>'), '<blockquote>\n<p>Hello</p>\n</blockquote>\n<div\n>foo</div>');

      // EOF without trailing newline for Type 1 and Type 6
      assert.strictEqual(m.parse('<pre'), '<pre');
      assert.strictEqual(m.parse('<PRE'), '<PRE');
      assert.strictEqual(m.parse('<script'), '<script');
      assert.strictEqual(m.parse('<STYLE'), '<STYLE');
      assert.strictEqual(m.parse('<textarea'), '<textarea');
      assert.strictEqual(m.parse('Hello\n<div'), '<p>Hello</p>\n<div');
      assert.strictEqual(m.parse('Hello\n</div'), '<p>Hello</p>\n</div');
      assert.strictEqual(m.parse('Hello\n<DIV'), '<p>Hello</p>\n<DIV');
      assert.strictEqual(m.parse('Hello\n<pre'), '<p>Hello</p>\n<pre');
      assert.strictEqual(m.parse('> Hello\n<div'), '<blockquote>\n<p>Hello</p>\n</blockquote>\n<div');
      assert.strictEqual(m.parse('> Hello\n<pre'), '<blockquote>\n<p>Hello</p>\n</blockquote>\n<pre');

      // Setext heading interrupted by uppercase HTML block
      assert.strictEqual(m.parse('Hello\n<DIV>\n---'), '<p>Hello</p>\n<DIV>\n---');
      assert.strictEqual(m.parse('a\n<PRE>\nb\n---'), '<p>a</p>\n<PRE>\nb\n---');

      // Type 7, 4-space indent, and prefix non-matches do NOT interrupt
      assert.ok(!m.parse('Hello\n<SPAN>*em*</SPAN>').includes('</p>\n<SPAN>'));
      assert.ok(!m.parse('Hello\n<DIVX>*em*</DIVX>').includes('</p>\n<DIVX>'));
      assert.ok(!m.parse('Hello\n<PREFIX>*em*</PREFIX>').includes('</p>\n<PREFIX>'));
    }

    // GFM table terminated cleanly by uppercase HTML block (not swallowed as table row)
    assert.strictEqual(
      gfm.parse('| a | b |\n| - | - |\n| 1 | 2 |\n<DIV>after</DIV>'),
      '<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n<DIV>after</DIV>',
    );
    assert.deepStrictEqual(
      gfm.lexer('| a | b |\n| - | - |\n| 1 | 2 |\n<DIV>after</DIV>').map(t => t.type),
      ['table', 'html'],
    );
    assert.deepStrictEqual(
      cm.lexer('Hello\n<div\n>x</div>').map(t => t.type),
      ['paragraph', 'html'],
    );

    // Blockquote fast-path (`stockBq`) matches fallback `block.blockquote` regex identically
    for (const md of ['> Hello\n<DIV>\nfoo\n</DIV>', '> Hello\n<div\n>foo</div>', '> Hello\n<div', '> Hello\n<SPAN>stay</SPAN>']) {
      const lxSlow = new Lexer(COMMONMARK);
      const origBq = lxSlow.options.tokenizer.rules.block.blockquote;
      lxSlow.options.tokenizer.rules.block.blockquote = new RegExp(origBq.source, origBq.flags);
      try {
        assert.strictEqual(cm.parser(lxSlow.lex(md)), cm.parse(md), `stockBq vs regex mismatch for ${JSON.stringify(md)}`);
      } finally {
        lxSlow.options.tokenizer.rules.block.blockquote = origBq;
      }
    }

    // Pedantic fast-path matches `origPedanticParagraph` regex identically on uppercase HTML before setext
    const ped = new Marked(PEDANTIC);
    const pedSlow = new Marked({
      ...PEDANTIC,
      tokenizer: {
        paragraph(src) {
          const cap = this.rules.block.paragraph.exec(src);
          if (cap) return { type: 'paragraph', raw: cap[0], text: cap[1], tokens: this.lexer.inline(cap[1]) };
        },
      },
    });
    for (const md of ['a\n<DIV>\nb\n---', 'a\nx\n<DIV>\nb\n---', 'a\n<PRE>\nb\n---', 'a\n<div>\nb\n---']) {
      assert.strictEqual(ped.parse(md), pedSlow.parse(md), `pedantic fast/slow mismatch for ${JSON.stringify(md)}`);
    }
  });

  it('stays strictly linear O(n) on adversarial uppercase/EOF HTML interruption inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const ped = new Marked(PEDANTIC);
    const payloads = [
      ['repeated uppercase <DIVX> non-interrupting lines', n => 'p\n' + '<DIVX>a</DIVX>\n'.repeat(n), gfm, 16000, 150],
      ['repeated uppercase <DIV> blocks after paragraphs', n => 'p\n<DIV>x</DIV>\n\n'.repeat(n), gfm, 4000, 150],
      ['blockquote lazy uppercase non-interrupting lines', n => '> a\n' + '<SPAN>x</SPAN>\n'.repeat(n), gfm, 8000, 150],
      ['pedantic paragraph-lheading recheck witness', n => '<' + '*\nX'.repeat(n) + '\r', ped, 8000, 100],
    ];
    for (const [name, gen, engine, n, maxMs] of payloads) {
      engine.parse(gen(200));
      const t0 = performance.now();
      engine.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §4.2 ATX heading ASCII-only space/tab boundary', () => {
  it('rejects Unicode/vertical whitespace as ATX delimiters and trims only ASCII spaces/tabs across CM, GFM, and Breaks while preserving Pedantic', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm, brk]) {
      const nl = m === brk ? '<br>' : '\n';
      // Non-ASCII / vertical whitespace after `#` does NOT open an ATX heading
      for (const ws of ['\u00a0', '\u3000', '\u000b', '\u000c']) {
        assert.strictEqual(m.parse(`#${ws}Heading`), `<p>#${ws}Heading</p>\n`);
        assert.strictEqual(m.parse(`###${ws}`), `<p>###${ws}</p>\n`);
        // Does not interrupt paragraphs, lists, blockquotes, or setext headings
        assert.strictEqual(m.parse(`- a\n#${ws}b`), `<ul>\n<li>a${nl}#${ws}b</li>\n</ul>\n`);
        assert.strictEqual(m.parse(`> a\n#${ws}b`), `<blockquote>\n<p>a${nl}#${ws}b</p>\n</blockquote>\n`);
        assert.strictEqual(m.parse(`a\n#${ws}b\n---`), `<h2>a${nl}#${ws}b</h2>\n`);
        // Inner/trailing Unicode or vertical whitespace is preserved, and blocks closing-hash stripping
        assert.strictEqual(m.parse(`# ${ws}foo${ws}`), `<h1>${ws}foo${ws}</h1>\n`);
        assert.strictEqual(m.parse(`# foo ###${ws}`), `<h1>foo ###${ws}</h1>\n`);
        assert.strictEqual(m.parse(`# ###${ws}`), `<h1>###${ws}</h1>\n`);
        assert.strictEqual(m.parse(`# foo${ws}###`), `<h1>foo${ws}###</h1>\n`);
      }

      // ASCII space, tab, EOL, and EOF still open headings and strip closing `#`s
      assert.strictEqual(m.parse('#\tfoo\t###\t '), '<h1>foo</h1>\n');
      assert.strictEqual(m.parse('# \u00a0 ###'), '<h1>\u00a0</h1>\n');
      assert.strictEqual(m.parse('#'), '<h1></h1>\n');
      assert.strictEqual(m.parse('#\nfoo'), '<h1></h1>\n<p>foo</p>\n');
      assert.strictEqual(m.parse('para\n#\nfoo'), '<p>para</p>\n<h1></h1>\n<p>foo</p>\n');
    }

    // GFM table is NOT interrupted by `#\u00a0b` or `#\u3000b`
    assert.deepStrictEqual(
      gfm.lexer('| a | b |\n| - | - |\n| 1 | 2 |\n#\u00a0b').map(t => t.type),
      ['table'],
    );
    // AST heading.text preserves leading/trailing NBSP/ideographic space
    const hTok = cm.lexer('# \u00a0foo\u00a0')[0];
    assert.strictEqual(hTok.type, 'heading');
    assert.strictEqual(hTok.text, '\u00a0foo\u00a0');

    // Pedantic mode stays unaffected (accepts `#\u00a0Heading` and uses `.trim()`)
    assert.strictEqual(ped.parse('#\u00a0Heading'), '<h1>Heading</h1>\n');
    assert.strictEqual(ped.parse('# foo ###\u00a0'), '<h1>foo</h1>\n');
  });

  it('stays strictly linear O(n) on adversarial space/tab/hash-heavy ATX headings', () => {
    const cm = new Marked(COMMONMARK);
    const payloads = [
      ['alternating space/tab trailing heading', n => '# a' + ' \t'.repeat(n) + '\n', 16000, 100],
      ['alternating space/tab before closing hashes', n => '# a' + ' \t'.repeat(n) + '###' + ' \t'.repeat(n), 16000, 100],
      ['repeated NBSP hash lines in paragraph', n => 'p\n' + '#\u00a0x\n'.repeat(n), 16000, 150],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      cm.parse(gen(200));
      const t0 = performance.now();
      cm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §6.6 inline HTML declaration without mandatory whitespace', () => {
  it('matches <!letter[^>]*> declarations across all presets, inside links, and emits raw html AST tokens', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm, brk, ped]) {
      assert.strictEqual(m.parse('a <!DOCTYPE> b'), '<p>a <!DOCTYPE> b</p>\n');
      assert.strictEqual(m.parse('a <!A> b'), '<p>a <!A> b</p>\n');
      assert.strictEqual(m.parse('a <!A1 bar> b'), '<p>a <!A1 bar> b</p>\n');
      assert.strictEqual(m.parse('a <!X-FOO> b'), '<p>a <!X-FOO> b</p>\n');
      assert.strictEqual(m.parse('a <!doctype> b'), '<p>a <!doctype> b</p>\n');
      assert.strictEqual(m.parse('a <!A>foo> b'), '<p>a <!A>foo&gt; b</p>\n');
      // Invalid declarations remain escaped text
      assert.strictEqual(m.parse('a <!123> b'), '<p>a &lt;!123&gt; b</p>\n');
      assert.strictEqual(m.parse('a <!> b'), '<p>a &lt;!&gt; b</p>\n');
      assert.strictEqual(m.parse('a <! > b'), '<p>a &lt;! &gt; b</p>\n');
    }

    // Link bracket precedence over declaration containing `]` in CM/GFM/Breaks
    for (const m of [cm, gfm, brk]) {
      assert.strictEqual(m.parse('[<!X-FOO a]b>](/u)'), '<p><a href="/u"><!X-FOO a]b></a></p>\n');
    }

    // AST emits html inline token
    const inlineToks = cm.lexer('a <!DOCTYPE> b')[0].tokens;
    assert.deepStrictEqual(inlineToks.map(t => [t.type, t.raw]), [
      ['text', 'a '],
      ['html', '<!DOCTYPE>'],
      ['text', ' b'],
    ]);
  });

  it('stays strictly linear O(n) on adversarial unclosed declaration inputs', () => {
    const cm = new Marked(COMMONMARK);
    const payloads = [
      ['repeated unclosed <!A', n => '<!A'.repeat(n), 16000, 100],
      ['repeated unclosed <!A1 ', n => '<!A1 '.repeat(n), 16000, 100],
      ['unclosed <!A inside brackets', n => '[' + '<!A'.repeat(n) + '](/u)', 16000, 100],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      cm.parse(gen(200));
      const t0 = performance.now();
      cm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §5.2 leading-zero ordered list (0{0,8}1) paragraph/table/list interruption', () => {
  it('interrupts paragraphs, tight list text, and GFM tables on 1-9 digit start=1 markers while rejecting 10-digit/non-1/empty markers', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm, brk]) {
      const nl = m === brk ? '<br>' : '\n';
      for (const marker of ['01.', '001.', '000000001.', '01)', '000000001)', '   01.']) {
        assert.strictEqual(m.parse(`para\n${marker} item`), '<p>para</p>\n<ol>\n<li>item</li>\n</ol>\n');
      }
      assert.strictEqual(m.parse('para\n01.\titem'), '<p>para</p>\n<ol>\n<li>item</li>\n</ol>\n');
      assert.strictEqual(m.parse('- outer\n  01. nested\n  02. two'), '<ul>\n<li>outer<ol>\n<li>nested</li>\n<li>two</li>\n</ol>\n</li>\n</ul>\n');
      assert.strictEqual(m.parse('1. outer\n   01. nested'), '<ol>\n<li>outer<ol>\n<li>nested</li>\n</ol>\n</li>\n</ol>\n');

      // 10 digits, start != 1, empty item, and 4-space indent do NOT interrupt paragraphs
      assert.strictEqual(m.parse('para\n0000000001. item'), `<p>para${nl}0000000001. item</p>\n`);
      assert.strictEqual(m.parse('para\n02. item'), `<p>para${nl}02. item</p>\n`);
      assert.strictEqual(m.parse('para\n00. item'), `<p>para${nl}00. item</p>\n`);
      assert.strictEqual(m.parse('para\n01. '), `<p>para${nl}01. </p>\n`);
      assert.strictEqual(m.parse('para\n    01. item'), m === brk ? '<p>para<br>01. item</p>\n' : '<p>para\n    01. item</p>\n');
    }

    // GFM table interruption and AST verification
    assert.deepStrictEqual(
      gfm.lexer('| a |\n| - |\n| x |\n01. item').map(t => t.type),
      ['table', 'list'],
    );
    assert.deepStrictEqual(
      gfm.lexer('| a |\n| - |\n| x |\n0000000001. item').map(t => t.type),
      ['table'],
    );
    const listTok = cm.lexer('para\n001. item')[1];
    assert.strictEqual(listTok.type, 'list');
    assert.strictEqual(listTok.ordered, true);
    assert.strictEqual(listTok.start, 1);

    // Pedantic mode stays unaffected (lists do not interrupt pedantic paragraphs)
    assert.strictEqual(ped.parse('para\n01. item'), '<p>para\n01. item</p>\n');
  });

  it('stays strictly linear O(n) on adversarial zero-heavy ordered-list near-miss inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['repeated 10-digit 0000000001. lines in paragraph', n => 'p\n' + '0000000001. a\n'.repeat(n), 16000, 150],
      ['repeated 000000001. empty items in paragraph', n => 'p\n' + '000000001. \n'.repeat(n), 16000, 150],
      ['repeated 0000000001. rows in GFM table', n => '| a |\n| - |\n' + '0000000001. x\n'.repeat(n), 8000, 150],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(200));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §4.7 / §6.3 bare link destination non-ASCII whitespace & ASCII control-char boundaries', () => {
  it('accepts NBSP/ideographic spaces in def and inline bare destinations while rejecting ASCII control chars (0x00-0x1F, 0x7F)', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm, brk]) {
      // Non-ASCII Unicode whitespace is valid inside bare link destinations (mirrors CommonMark Ex. 507)
      assert.strictEqual(m.parse('[a]: /foo\u00a0bar\n\n[a]'), '<p><a href="/foo%C2%A0bar">a</a></p>\n');
      assert.strictEqual(m.parse('[a]: /路径\u3000测试 "t"\n\n[a]'), '<p><a href="/%E8%B7%AF%E5%BE%84%E3%80%80%E6%B5%8B%E8%AF%95" title="t">a</a></p>\n');
      assert.strictEqual(m.parse('[a]: /url\u00a0"title"\n\n[a]'), '<p><a href="/url%C2%A0%22title%22">a</a></p>\n');
      assert.strictEqual(m.parse('[a]:\u00a0/u\n\n[a]'), '<p><a href="%C2%A0/u">a</a></p>\n');
      assert.strictEqual(m.parse('[a](/foo\u00a0bar)'), '<p><a href="/foo%C2%A0bar">a</a></p>\n');
      assert.strictEqual(m.parse('[a](/路径\u3000测试)'), '<p><a href="/%E8%B7%AF%E5%BE%84%E3%80%80%E6%B5%8B%E8%AF%95">a</a></p>\n');

      // ASCII control characters (0x00-0x1F and 0x7F DEL) are forbidden in bare destinations
      for (const ctrl of ['\x01', '\x0b', '\x0c', '\x1f', '\x7f']) {
        assert.strictEqual(m.parse(`[a]: /foo${ctrl}bar\n\n[a]`), `<p>[a]: /foo${ctrl}bar</p>\n<p>[a]</p>\n`);
        assert.strictEqual(m.parse(`[a](/foo${ctrl}bar)`), `<p>[a](/foo${ctrl}bar)</p>\n`);
      }
      // Trailing backslash before space/title still works in both def and inline link
      assert.strictEqual(m.parse('[a]: /url\\ "t"\n\n[a]'), '<p><a href="/url%5C" title="t">a</a></p>\n');
      assert.strictEqual(m.parse('[a](/url\\ "t")'), '<p><a href="/url%5C" title="t">a</a></p>\n');
    }

    // AST def.href holds raw unencoded Unicode whitespace
    const defTok = cm.lexer('[a]: /foo\u00a0bar\n')[0];
    assert.strictEqual(defTok.type, 'def');
    assert.strictEqual(defTok.href, '/foo\u00a0bar');

    // Pedantic mode stays unaffected
    assert.strictEqual(ped.parse('[a]: /foo\u00a0bar\n\n[a]'), '<p>[a]: /foo\u00a0bar</p>\n<p>[a]</p>\n');
  });

  it('stays strictly linear O(n) on adversarial control-char and non-ASCII-space link/def inputs', () => {
    const cm = new Marked(COMMONMARK);
    const payloads = [
      ['def with repeated NBSP segments and trailing control char', n => '[a]: /' + 'x\u00a0'.repeat(n) + '\x7f\n', 16000, 100],
      ['inline link with repeated NBSP segments and DEL', n => '[a](/' + 'x\u00a0'.repeat(n) + '\x7f)', 16000, 100],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      cm.parse(gen(200));
      const t0 = performance.now();
      cm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §6.5 angle-bracket URI autolink non-ASCII whitespace & ASCII control-char boundaries', () => {
  it('accepts NBSP/ideographic spaces in URI autolinks across modes and rejects ASCII control chars (0x00-0x20, 0x7F)', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm, brk, ped]) {
      // Non-ASCII Unicode whitespace is valid inside URI autolinks (percent-encoded in href, preserved in text)
      assert.strictEqual(
        m.parse('<https://example.com/a\u00a0b>'),
        '<p><a href="https://example.com/a%C2%A0b">https://example.com/a\u00a0b</a></p>\n',
      );
      assert.strictEqual(
        m.parse('<https://example.com/路径\u3000测试>'),
        '<p><a href="https://example.com/%E8%B7%AF%E5%BE%84%E3%80%80%E6%B5%8B%E8%AF%95">https://example.com/路径\u3000测试</a></p>\n',
      );
      assert.strictEqual(
        m.parse('<mailto:user@example.com?subject=a\u00a0b>'),
        '<p><a href="mailto:user@example.com?subject=a%C2%A0b">mailto:user@example.com?subject=a\u00a0b</a></p>\n',
      );
      // Emphasis precedence over delimiters inside URI autolinks
      assert.strictEqual(
        m.parse('*<https://example.com/a\u00a0b*>'),
        '<p>*<a href="https://example.com/a%C2%A0b*">https://example.com/a\u00a0b*</a></p>\n',
      );
    }
    // Email autolinks still forbid non-ASCII whitespace (GFM falls back to extended email autolink on `name@example.com`)
    assert.strictEqual(cm.parse('<user\u00a0name@example.com>'), '<p>&lt;user\u00a0name@example.com&gt;</p>\n');
    assert.strictEqual(ped.parse('x <user\u00a0name@example.com>'), '<p>x &lt;user\u00a0name@example.com&gt;</p>\n');
    for (const m of [gfm, brk]) {
      assert.strictEqual(
        m.parse('<user\u00a0name@example.com>'),
        '<p>&lt;user\u00a0<a href="mailto:name@example.com">name@example.com</a>&gt;</p>\n',
      );
    }

    // Link / image / reflink bracket precedence & GFM strikethrough precedence in non-pedantic modes
    for (const m of [cm, gfm, brk]) {
      assert.strictEqual(
        m.parse('![<https://example.com/a\u00a0b]>](/u)'),
        '<p><img src="/u" alt="https://example.com/a\u00a0b]"></p>\n',
      );
      assert.strictEqual(
        m.parse('[<https://example.com/a\u00a0b]>](/u)'),
        '<p><a href="/u"><a href="https://example.com/a%C2%A0b%5D">https://example.com/a\u00a0b]</a></a></p>\n',
      );
      assert.strictEqual(
        m.parse('[<https://example.com/a\u00a0b]>][r]\n\n[r]: /u'),
        '<p><a href="/u"><a href="https://example.com/a%C2%A0b%5D">https://example.com/a\u00a0b]</a></a></p>\n',
      );
    }
    assert.strictEqual(
      gfm.parse('~~<https://example.com/a\u00a0b~~>'),
      '<p>~~<a href="https://example.com/a%C2%A0b~~">https://example.com/a\u00a0b~~</a></p>\n',
    );

    // ASCII whitespace and ASCII control characters (0x00-0x20, 0x7F DEL) are forbidden in URI autolinks
    for (const bad of [' ', '\t', '\n', '\x01', '\x0b', '\x0c', '\x1f', '\x7f']) {
      assert.strictEqual(
        cm.parse(`<https://example.com/a${bad}b>`),
        `<p>&lt;https://example.com/a${bad}b&gt;</p>\n`,
      );
    }
    // DEL in GFM must not produce an angle-bracket autolink
    assert.strictEqual(gfm.parse('<irc://example.com/a\x7fb>'), '<p>&lt;irc://example.com/a\x7fb&gt;</p>\n');
    assert.ok(gfm.parse('<https://example.com/a\x7fb>').startsWith('<p>&lt;'));

    // AST token shape: link token keeps raw unencoded Unicode whitespace in href and text
    const para = cm.lexer('<https://example.com/a\u00a0b>')[0];
    const linkTok = para.tokens[0];
    assert.strictEqual(linkTok.type, 'link');
    assert.strictEqual(linkTok.href, 'https://example.com/a\u00a0b');
    assert.strictEqual(linkTok.text, 'https://example.com/a\u00a0b');
  });

  it('stays strictly linear O(n) on adversarial unclosed and DEL-terminated URI autolink inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['repeated unclosed URI autolinks with NBSP', n => '<https://a\u00a0'.repeat(n), 16000, 100],
      ['long NBSP URI autolink aborted by DEL before >', n => '<https://example.com/' + 'a\u00a0'.repeat(n) + '\x7f>', 16000, 100],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(200));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §6.5 angle-bracket email autolink single-label domains', () => {
  it('accepts single-label host domains across modes while preserving DNS label bounds and bare GFM rules', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);
    const max63 = 'a'.repeat(63);
    const over64 = 'a'.repeat(64);

    for (const m of [cm, gfm, brk, ped]) {
      assert.strictEqual(m.parse('<foo@localhost>'), '<p><a href="mailto:foo@localhost">foo@localhost</a></p>\n');
      assert.strictEqual(m.parse('<root@intranet>'), '<p><a href="mailto:root@intranet">root@intranet</a></p>\n');
      assert.strictEqual(m.parse('<admin@dev-box>'), '<p><a href="mailto:admin@dev-box">admin@dev-box</a></p>\n');
      assert.strictEqual(m.parse('<a@b>'), '<p><a href="mailto:a@b">a@b</a></p>\n');
      assert.strictEqual(m.parse('<user+tag@host123>'), '<p><a href="mailto:user+tag@host123">user+tag@host123</a></p>\n');
      assert.strictEqual(m.parse(`<u@${max63}>`), `<p><a href="mailto:u@${max63}">u@${max63}</a></p>\n`);
      assert.strictEqual(m.parse(`<u@${over64}>`), `<p>&lt;u@${over64}&gt;</p>\n`);
      // Emphasis precedence over delimiters inside email local-part
      assert.strictEqual(m.parse('*<foo*bar@localhost>'), '<p>*<a href="mailto:foo*bar@localhost">foo*bar@localhost</a></p>\n');
      assert.strictEqual(m.parse('_<foo_bar@localhost>'), '<p>_<a href="mailto:foo_bar@localhost">foo_bar@localhost</a></p>\n');
      // Invalid host forms stay rejected
      for (const bad of ['<user@-localhost>', '<user@localhost->', '<user@localhost_>', '<user@localhost.>', '<user@.localhost>', '<user@a..b>', '<@localhost>', '<user@>']) {
        assert.strictEqual(m.parse(bad), `<p>&lt;${bad.slice(1, -1)}&gt;</p>\n`);
      }
      // Bare single-label email (no angle brackets) must NOT autolink even in GFM
      assert.strictEqual(m.parse('foo@localhost'), '<p>foo@localhost</p>\n');
    }

    // GFM strikethrough precedence & non-pedantic image alt extraction
    assert.strictEqual(gfm.parse('~~<foo~bar@localhost>'), '<p>~~<a href="mailto:foo~bar@localhost">foo~bar@localhost</a></p>\n');
    for (const m of [cm, gfm, brk]) {
      assert.strictEqual(m.parse('![<foo@localhost>](/u)'), '<p><img src="/u" alt="foo@localhost"></p>\n');
    }

    // AST token shape
    const para = cm.lexer('<foo@localhost>')[0];
    const linkTok = para.tokens[0];
    assert.strictEqual(linkTok.type, 'link');
    assert.strictEqual(linkTok.href, 'mailto:foo@localhost');
    assert.strictEqual(linkTok.text, 'foo@localhost');
  });

  it('stays strictly linear O(n) on adversarial email autolink inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['repeated unclosed single-label email autolinks', n => '<a@b'.repeat(n), 16000, 100],
      ['overlong hyphenated domain label inside angle brackets', n => '<u@' + 'a-'.repeat(n) + 'a>', 16000, 100],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(200));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §6.3 inline link and image destination non-ASCII whitespace preservation', () => {
  it('preserves leading, trailing, and sole NBSP/ideographic spaces in non-pedantic link/image destinations in parity with def', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm, brk]) {
      assert.strictEqual(m.parse('[a](/foo\u00a0)'), '<p><a href="/foo%C2%A0">a</a></p>\n');
      assert.strictEqual(m.parse('[a](/路径\u3000)'), '<p><a href="/%E8%B7%AF%E5%BE%84%E3%80%80">a</a></p>\n');
      assert.strictEqual(m.parse('[a](\u00a0/foo\u00a0 "t")'), '<p><a href="%C2%A0/foo%C2%A0" title="t">a</a></p>\n');
      assert.strictEqual(m.parse('[a](\u00a0)'), '<p><a href="%C2%A0">a</a></p>\n');
      assert.strictEqual(m.parse('[a](\u3000)'), '<p><a href="%E3%80%80">a</a></p>\n');
      // NBSP around angle brackets must remain a bare destination, not an angle-bracketed one
      assert.strictEqual(m.parse('[a](\u00a0</u>\u00a0)'), '<p><a href="%C2%A0%3C/u%3E%C2%A0">a</a></p>\n');
      assert.strictEqual(m.parse('![alt](/img\u00a0)'), '<p><img src="/img%C2%A0" alt="alt"></p>\n');
      assert.strictEqual(m.parse('![alt](\u00a0</img>\u00a0)'), '<p><img src="%C2%A0%3C/img%3E%C2%A0" alt="alt"></p>\n');
      // ASCII spaces/tabs around destinations are still stripped by rules.inline.link
      assert.strictEqual(m.parse('[a]( /foo )'), '<p><a href="/foo">a</a></p>\n');
      assert.strictEqual(m.parse('[a]( </foo\u00a0> )'), '<p><a href="/foo%C2%A0">a</a></p>\n');
      assert.strictEqual(m.parse('[a](   )'), '<p><a href="">a</a></p>\n');
      // Exact parity with link reference definitions (`def`)
      for (const dest of ['/foo\u00a0', '/路径\u3000', '\u00a0/foo\u00a0', '\u00a0</u>\u00a0', '\u00a0']) {
        assert.strictEqual(m.parse(`[a](${dest})`), m.parse(`[a]: ${dest}\n\n[a]`));
      }
    }

    // AST tokens preserve raw unencoded Unicode whitespace in href
    const linkTok = cm.lexer('[a](/foo\u00a0)')[0].tokens[0];
    assert.strictEqual(linkTok.type, 'link');
    assert.strictEqual(linkTok.href, '/foo\u00a0');
    const imgTok = cm.lexer('![alt](/图片\u3000)')[0].tokens[0];
    assert.strictEqual(imgTok.type, 'image');
    assert.strictEqual(imgTok.href, '/图片\u3000');

    // Pedantic mode retains legacy .trim() and angle-bracket handling
    assert.strictEqual(ped.parse('[a](  /foo  )'), '<p><a href="/foo">a</a></p>\n');
    assert.strictEqual(ped.parse('[a](  <foo>  )'), '<p><a href="foo">a</a></p>\n');
    assert.strictEqual(ped.parse('[a](  <foo  )'), '<p><a href="foo">a</a></p>\n');
    assert.strictEqual(ped.parse('[a](\u00a0/foo\u00a0)'), '<p><a href="/foo">a</a></p>\n');
  });

  it('stays strictly linear O(n) on long non-ASCII-space inline link destinations', () => {
    const cm = new Marked(COMMONMARK);
    const payloads = [
      ['long NBSP-padded bare link destination', n => '[a](/x' + '\u00a0'.repeat(n) + ')', 16000, 100],
      ['NBSP-wrapped angle brackets link destination', n => '[a](\u00a0<' + 'x'.repeat(n) + '>\u00a0)', 16000, 100],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      cm.parse(gen(200));
      const t0 = performance.now();
      cm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §4.3 setext heading list-interruption and ASCII blank-line boundaries', () => {
  it('interrupts setext headings only on paragraph-interrupting lists and ASCII blank lines while rejecting line-1 list items', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm]) {
      // Tab-delimited paragraph-interrupting lists MUST break setext headings
      assert.strictEqual(m.parse('foo\n-\tbar\n==='), '<p>foo</p>\n<ul>\n<li>bar\n===</li>\n</ul>\n');
      assert.strictEqual(m.parse('foo\n1.\tbar\n==='), '<p>foo</p>\n<ol>\n<li>bar\n===</li>\n</ol>\n');
      assert.strictEqual(m.parse('foo\n01.\tbar\n==='), '<p>foo</p>\n<ol>\n<li>bar\n===</li>\n</ol>\n');
      assert.strictEqual(m.parse('foo\n1)\tbar\n==='), '<p>foo</p>\n<ol>\n<li>bar\n===</li>\n</ol>\n');

      // Non-interrupting ordered/empty list markers MUST continue setext headings
      assert.strictEqual(m.parse('Release Notes\n2026. Summary\n---'), '<h2>Release Notes\n2026. Summary</h2>\n');
      assert.strictEqual(m.parse('foo\n2) bar\n==='), '<h1>foo\n2) bar</h1>\n');
      assert.strictEqual(m.parse('foo\n00. bar\n==='), '<h1>foo\n00. bar</h1>\n');
      assert.strictEqual(m.parse('foo\n0000000001. bar\n==='), '<h1>foo\n0000000001. bar</h1>\n');
      assert.strictEqual(m.parse('foo\n+ \n==='), '<h1>foo\n+</h1>\n');
      assert.strictEqual(m.parse('foo\n1. \n==='), '<h1>foo\n1.</h1>\n');

      // Non-ASCII whitespace lines are not blank lines and MUST continue setext headings
      assert.strictEqual(m.parse('foo\n\u00a0\nbar\n==='), '<h1>foo\n\u00a0\nbar</h1>\n');
      assert.strictEqual(m.parse('foo\n\u3000\nbar\n==='), '<h1>foo\n\u3000\nbar</h1>\n');

      // Real ASCII blank lines and thematic breaks still interrupt setext headings
      assert.strictEqual(m.parse('foo\n   \nbar\n==='), '<p>foo</p>\n<h1>bar</h1>\n');
      assert.strictEqual(m.parse('foo\n\t\nbar\n==='), '<p>foo</p>\n<h1>bar</h1>\n');
      assert.strictEqual(m.parse('foo\n***\nbar\n==='), '<p>foo</p>\n<hr>\n<h1>bar</h1>\n');

      // Line-1 non-list markers still produce setext headings
      assert.strictEqual(m.parse('-foo\n==='), '<h1>-foo</h1>\n');
      assert.strictEqual(m.parse('1.foo\n==='), '<h1>1.foo</h1>\n');
    }

    // Breaks mode preserves line breaks inside multi-line setext headings
    assert.strictEqual(brk.parse('Release Notes\n2026. Summary\n---'), '<h2>Release Notes<br>2026. Summary</h2>\n');
    assert.strictEqual(brk.parse('foo\n-\tbar\n==='), '<p>foo</p>\n<ul>\n<li>bar<br>===</li>\n</ul>\n');

    // Pedantic single-line setext remains unaffected (line-1 `2. bar` stays blocked by leadRe, plain `bar` still splits)
    assert.strictEqual(ped.parse('foo\nbar\n==='), '<p>foo</p>\n<h1>bar</h1>\n');
    assert.strictEqual(ped.parse('foo\n2. bar\n==='), '<p>foo\n2. bar\n===</p>\n');

    // Direct compiled lheading rules reject line-1 tab-delimited and empty list markers
    for (const re of [Lexer.rules.block.normal.lheading, Lexer.rules.block.gfm.lheading]) {
      for (const s of ['-\tfoo\n===', '1.\tfoo\n===', '-\n===', '2. foo\n===']) {
        assert.strictEqual(re.exec(s), null);
      }
    }

    // AST heading token verification
    const tok = cm.lexer('Release Notes\n2026. Summary\n---')[0];
    assert.strictEqual(tok.type, 'heading');
    assert.strictEqual(tok.depth, 2);
    assert.strictEqual(tok.text, 'Release Notes\n2026. Summary');
  });

  it('stays strictly linear O(n) on adversarial setext list/non-ASCII-blank closer-bypass inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const ped = new Marked(PEDANTIC);
    const payloads = [
      ['GFM tab-bullet closer bypass', gfm, n => 'a\n'.repeat(n) + '-\tb\n===', 8000, 100],
      ['GFM ordered-2 non-interrupting setext', gfm, n => 'a\n'.repeat(n) + '2. b\n===', 8000, 100],
      ['GFM CJK-space non-blank setext', gfm, n => 'a\n'.repeat(n) + '\u3000\nb\n===', 8000, 100],
      ['Pedantic ordered-2 closer bypass', ped, n => 'a\n'.repeat(n) + '2. b\n===', 4000, 100],
      ['Pedantic CJK-space closer bypass', ped, n => 'a\n'.repeat(n) + '\u3000\nb\n===', 4000, 100],
    ];
    for (const [name, m, gen, n, maxMs] of payloads) {
      m.parse(gen(200));
      const t0 = performance.now();
      m.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §4.5 backtick code spans with backticks in info string do not interrupt setext headings or lists', () => {
  it('treats triple/quad-backtick code spans as inline content across setext headings, lists, and blockquotes while preserving real fences', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm]) {
      // Single-line and multi-line setext headings containing backtick code spans
      assert.strictEqual(m.parse('```foo```\n==='), '<h1><code>foo</code></h1>\n');
      assert.strictEqual(m.parse('````foo````\n---'), '<h2><code>foo</code></h2>\n');
      assert.strictEqual(m.parse('Title\n```foo```\n==='), '<h1>Title\n<code>foo</code></h1>\n');
      assert.strictEqual(m.parse('Title\n``` a ` b\n==='), '<h1>Title\n``` a ` b</h1>\n');

      // Lazy list continuation onto backtick code spans and after list items starting with backtick code spans
      assert.strictEqual(m.parse('- item\n```foo```'), '<ul>\n<li>item\n<code>foo</code></li>\n</ul>\n');
      assert.strictEqual(m.parse('- item\n````foo````'), '<ul>\n<li>item\n<code>foo</code></li>\n</ul>\n');
      assert.strictEqual(m.parse('1. ```foo``` bar\n  baz'), '<ol>\n<li><code>foo</code> bar\n  baz</li>\n</ol>\n');
      assert.strictEqual(m.parse('1. ```foo```\n  [r]: /u\n\n[r]'), '<ol>\n<li><code>foo</code>\n  [r]: /u</li>\n</ol>\n<p>[r]</p>\n');
      assert.strictEqual(m.parse('> para\n```foo```'), '<blockquote>\n<p>para\n<code>foo</code></p>\n</blockquote>\n');

      // Real 3/4-backtick fences (no backtick in info string) and tilde fences with backticks still interrupt
      assert.strictEqual(m.parse('Title\n```js\ncode\n```\n==='), '<p>Title</p>\n<pre><code class="language-js">code\n</code></pre>\n<p>===</p>\n');
      assert.strictEqual(m.parse('- item\n````js\ncode\n````'), '<ul>\n<li>item</li>\n</ul>\n<pre><code class="language-js">code\n</code></pre>\n');
      assert.strictEqual(m.parse('Title\n~~~a`b\ncode\n~~~'), '<p>Title</p>\n<pre><code class="language-a`b">code\n</code></pre>\n');
    }

    // Breaks and Pedantic presets
    assert.strictEqual(brk.parse('Title\n```foo```\n==='), '<h1>Title<br><code>foo</code></h1>\n');
    assert.strictEqual(ped.parse('- item\n```foo```'), '<ul>\n<li>item\n<code>foo</code></li>\n</ul>\n');

    // Direct fencesBeginRegex(1..4) contract
    const fbr = new Lexer().options.tokenizer.rules.other.fencesBeginRegex;
    for (let i = 1; i <= 4; i++) {
      assert.strictEqual(fbr(i).test('```foo```'), false);
      assert.strictEqual(fbr(i).test('````foo````'), false);
      assert.strictEqual(fbr(i).test('```js'), true);
      assert.strictEqual(fbr(i).test('````js'), true);
      assert.strictEqual(fbr(i).test('~~~a`b'), true);
    }
  });

  it('stays strictly linear O(n) on adversarial long backtick runs before setext and lists', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['long backtick run with trailing backtick before setext', n => '`'.repeat(n) + 'a`\n===', 16000, 100],
      ['list lazy line with long backtick run and trailing backtick', n => '- item\n' + '`'.repeat(n) + 'a`', 16000, 100],
      ['long setext prefix with triple-backtick code span tail', n => 'a\n'.repeat(n) + '```foo```\n===', 8000, 100],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(200));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('Audit #2 regressions: CDATA case-sensitivity, HTML < mask, GFM lheading table lookahead, and uppercase HTML pre flag', () => {
  it('enforces uppercase <![CDATA[, cross-tag Type 1 closing, inline HTML < masking, GFM lheading bare pipes, and case-insensitive html.pre', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);

    // Finding #3: <![CDATA[ is strictly uppercase per CommonMark 0.31.2 §4.6
    for (const m of [cm, gfm]) {
      assert.strictEqual(m.parse('foo\n<![cdata[bar]]>'), '<p>foo\n&lt;![cdata[bar]]&gt;</p>\n');
      assert.strictEqual(m.parse('foo\n<![CDATA[bar]]>'), '<p>foo</p>\n<![CDATA[bar]]>');
      assert.strictEqual(m.parse('foo\n<![cdata[bar]]>\n==='), '<h1>foo\n&lt;![cdata[bar]]&gt;</h1>\n');
      assert.strictEqual(m.parse('- a\n<![cdata[bar]]>'), '<ul>\n<li>a\n&lt;![cdata[bar]]&gt;</li>\n</ul>\n');
      assert.strictEqual(m.parse('> a\n<![cdata[bar]]>'), '<blockquote>\n<p>a\n&lt;![cdata[bar]]&gt;</p>\n</blockquote>\n');
      assert.strictEqual(m.parse('<PRE>\n*a*\n</pre>'), '<PRE>\n*a*\n</pre>');
      assert.strictEqual(m.parse('<pre>\n*a*\n</script>'), '<pre>\n*a*\n</script>');

      // Finding #4: inline HTML containing `<` is masked in #maskBlocks
      assert.strictEqual(m.parse('*foo <!a <b*> bar*'), '<p><em>foo <!a <b*> bar</em></p>\n');
      assert.strictEqual(m.parse('*foo <?x <b*?> bar*'), '<p><em>foo <?x <b*?> bar</em></p>\n');
      assert.strictEqual(m.parse('*foo <!--<b*--> bar*'), '<p><em>foo <!--<b*--> bar</em></p>\n');
      assert.strictEqual(m.parse('*foo <a title="<*"> bar*'), '<p><em>foo <a title="<*"> bar</em></p>\n');
    }

    // Finding #5: GFM lheading table lookahead requires `-` and does not reject line-1 `|---|`
    assert.strictEqual(gfm.parse('|\n==='), '<h1>|</h1>\n');
    assert.strictEqual(gfm.parse('a\n|\n==='), '<h1>a\n|</h1>\n');
    assert.strictEqual(gfm.parse('a\n|\t\n==='), '<h1>a\n|</h1>\n');
    assert.strictEqual(gfm.parse('a\n:|\n==='), '<h1>a\n:|</h1>\n');
    assert.strictEqual(gfm.parse('a\n  |  \n---'), '<h2>a\n  |</h2>\n');
    assert.strictEqual(gfm.parse('|---|\n==='), '<h1>|---|</h1>\n');
    assert.strictEqual(gfm.parse('a | b\n--- | ---\n==='), '<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>===</td>\n<td></td>\n</tr>\n</tbody></table>\n');

    // Finding #6a: case-insensitive `pre` flag on Type 1 HTML block tokens
    for (const tag of ['PRE', 'SCRIPT', 'STYLE', 'Pre', 'Script', 'Style']) {
      const toks = gfm.lexer(`<${tag}>\nx\n</${tag}>`);
      assert.strictEqual(toks[0].type, 'html');
      assert.strictEqual(toks[0].pre, true, `expected pre: true for <${tag}>`);
    }
    const taToks = gfm.lexer('<TEXTAREA>\nx\n</TEXTAREA>');
    assert.strictEqual(taToks[0].type, 'html');
    assert.strictEqual(taToks[0].pre, false);

    // Follow-up A: pedantic linkInText skips HTML tags, comments, and autolinks over blockSkip `<(?! )`
    const ped = new Marked(PEDANTIC);
    assert.strictEqual(ped.parse('[r]: /u\n\n*[<a title="[b](c)">*][r]'), '<p>*<a href="/u"><a title="[b](c)">*</a></p>\n');
    assert.strictEqual(ped.parse('[r]: /u\n\n*[<!-- [b](c) -->*][r]'), '<p>*<a href="/u"><!-- [b](c) -->*</a></p>\n');
    assert.strictEqual(ped.parse('[r]: /u\n\n*[<http://example.com/[b](c)>*][r]'), '<p>*<a href="/u"><a href="http://example.com/%5Bb%5D(c)">http://example.com/[b](c)</a>*</a></p>\n');
    assert.strictEqual(ped.parse('[r]: /u\n\n*[<a [b](c)*][r]'), '<p><em>[&lt;a <a href="c">b</a></em>]<a href="/u">r</a></p>\n');
    const pedAdv = '[r]: /u\n\n*[' + '<a '.repeat(20000) + '[b](c)*][r]';
    const tPed0 = performance.now();
    ped.parse(pedAdv);
    assert.ok(performance.now() - tPed0 < 150, 'pedantic linkInText must remain linear on repeated unclosed <a ');

    // Follow-up B: ext.block pushing non-newline-terminated paragraph updates lastEndsNl before code/def merge
    const mExtNl = new Marked(DEFAULT_GFM);
    mExtNl.use({
      extensions: [{
        name: 'barePara',
        level: 'block',
        start(src) { return src.indexOf('@@'); },
        tokenizer(src) {
          if (src.startsWith('@@')) {
            const tokens = [];
            this.lexer.inline('@@', tokens);
            return { type: 'paragraph', raw: '@@', text: '@@', tokens };
          }
        },
      }],
    });
    const extCodeToks = mExtNl.lexer('@@\n@@    code');
    assert.strictEqual(extCodeToks[1].raw, '@@\n    code');
    const extDefToks = mExtNl.lexer('@@\n@@[a]: /u');
    assert.strictEqual(extDefToks[1].raw, '@@\n[a]: /u');
  });
});

describe('CommonMark §4.3 / §5.1 blockquote lazy continuation with quoted setext underline', () => {
  it('merges lazy blockquote paragraph lines into quoted setext headings across presets, AST, and extensions', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm]) {
      assert.strictEqual(m.parse('> foo\nbar\n> ==='), '<blockquote>\n<h1>foo\nbar</h1>\n</blockquote>\n');
      assert.strictEqual(m.parse('> foo\nbar\n> ---'), '<blockquote>\n<h2>foo\nbar</h2>\n</blockquote>\n');
      assert.strictEqual(m.parse('> **foo\nbar**\n> ==='), '<blockquote>\n<h1><strong>foo\nbar</strong></h1>\n</blockquote>\n');
      assert.strictEqual(m.parse('> [foo\nbar](/u)\n> ==='), '<blockquote>\n<h1><a href="/u">foo\nbar</a></h1>\n</blockquote>\n');
      assert.strictEqual(m.parse('> foo\n===\n> ==='), '<blockquote>\n<h1>foo\n===</h1>\n</blockquote>\n');
      assert.strictEqual(m.parse('> foo\nbar\n> baz\n> ==='), '<blockquote>\n<h1>foo\nbar\nbaz</h1>\n</blockquote>\n');
      assert.strictEqual(m.parse('> foo\nbar\n> ===\n> next'), '<blockquote>\n<h1>foo\nbar</h1>\n<p>next</p>\n</blockquote>\n');
      assert.strictEqual(m.parse('> foo\nbar\n> ===\nnext'), '<blockquote>\n<h1>foo\nbar</h1>\n</blockquote>\n<p>next</p>\n');
      assert.strictEqual(m.parse('> > foo\nbar\n> > ==='), '<blockquote>\n<blockquote>\n<h1>foo\nbar</h1>\n</blockquote>\n</blockquote>\n');
      assert.strictEqual(m.parse('- > foo\n  bar\n  > ==='), '<ul>\n<li><blockquote>\n<h1>foo\nbar</h1>\n</blockquote>\n</li>\n</ul>\n');
      // Non-setext cases must stay unchanged
      assert.strictEqual(m.parse('> foo\n>\n> ==='), '<blockquote>\n<p>foo</p>\n<p>===</p>\n</blockquote>\n');
      assert.strictEqual(m.parse('> foo\nbar\n> - - -'), '<blockquote>\n<p>foo\nbar</p>\n<hr>\n</blockquote>\n');
      assert.strictEqual(m.parse('> # h\n> ==='), '<blockquote>\n<h1>h</h1>\n<p>===</p>\n</blockquote>\n');
      assert.strictEqual(m.parse('>     code\n> ==='), '<blockquote>\n<pre><code>code\n</code></pre>\n<p>===</p>\n</blockquote>\n');
    }

    // Breaks and Pedantic presets (pedantic lheading is strictly single-line)
    assert.strictEqual(brk.parse('> foo\nbar\n> ---'), '<blockquote>\n<h2>foo<br>bar</h2>\n</blockquote>\n');
    assert.strictEqual(ped.parse('> foo\nbar\n> ==='), '<blockquote>\n<p>foo</p>\n<h1>bar</h1>\n</blockquote>\n');
    assert.strictEqual(ped.parse('> foo\nbar\n> baz\n> ==='), '<blockquote>\n<p>foo\nbar</p>\n<h1>baz</h1>\n</blockquote>\n');

    // Custom rules.block.list fallback with trailing horizontal whitespace on lazy continuation line
    const mCustomList = new Marked(DEFAULT_GFM);
    const parseCustomList = (src) => {
      const lex = new mCustomList.Lexer(mCustomList.defaults);
      lex.tokenizer.rules.block = {
        ...lex.tokenizer.rules.block,
        list: new RegExp(lex.tokenizer.rules.block.list.source),
      };
      return mCustomList.Parser.parse(lex.lex(src));
    };
    assert.strictEqual(
      parseCustomList('> - item\ncont   '),
      '<blockquote>\n<ul>\n<li>item\ncont</li>\n</ul>\n</blockquote>\n',
    );
    assert.strictEqual(
      parseCustomList('> - item\ncont   \n> next'),
      '<blockquote>\n<ul>\n<li>item\ncont</li>\n</ul>\n<p>next</p>\n</blockquote>\n',
    );

    // AST check: merged heading replaces paragraph token in-place
    const bqToks = gfm.lexer('> foo\nbar\n> ===');
    assert.strictEqual(bqToks[0].type, 'blockquote');
    assert.strictEqual(bqToks[0].tokens.length, 1);
    assert.strictEqual(bqToks[0].tokens[0].type, 'heading');
    assert.strictEqual(bqToks[0].tokens[0].depth, 1);
    assert.strictEqual(bqToks[0].tokens[0].text, 'foo\nbar');

    // Custom paragraph tokenizer that skips inlineQueue must not throw on quoted setext merge
    const mCustomPara = new Marked(DEFAULT_GFM);
    mCustomPara.use({
      tokenizer: {
        paragraph(src) {
          if (src === 'foo') {
            return { type: 'paragraph', raw: 'foo', text: 'CUSTOM', tokens: [{ type: 'text', raw: 'CUSTOM', text: 'CUSTOM' }] };
          }
          return false;
        },
      },
    });
    assert.strictEqual(mCustomPara.parse('> foo\nbar\n> ==='), '<blockquote>\n<p>CUSTOM</p>\n<h1>bar</h1>\n</blockquote>\n');

    // Extension block returning paragraph after startBlock clip must not merge into subsequent lheading
    const mExt = new Marked(DEFAULT_GFM);
    mExt.use({
      extensions: [{
        name: 'customPara',
        level: 'block',
        start(src) { return src.indexOf('@@'); },
        tokenizer(src) {
          if (src.startsWith('@@')) {
            const tokens = [];
            this.lexer.inline('EXT', tokens);
            return { type: 'paragraph', raw: '@@\n', text: 'EXT', tokens };
          }
        },
      }],
    });
    assert.strictEqual(mExt.parse('> pre\n@@\n> bar\n> ==='), '<blockquote>\n<p>pre</p>\n<p>EXT</p>\n<h1>bar</h1>\n</blockquote>\n');
  });

  it('stays strictly linear O(n) on adversarial lazy blockquote setext inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['repeated lazy blockquote setext headings', n => '> foo\nbar\n> ===\n\n'.repeat(n), 4000, 120],
      ['single lazy blockquote with many lines before quoted setext', n => '> foo\n' + 'bar\n'.repeat(n) + '> ===', 8000, 120],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(200));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §6.1 / §6.3 code-span and unmatched-backtick precedence in link labels', () => {
  it('handles unmatched backticks, multi-backtick code spans, reflinks, standalone tokenizer calls, and custom rules', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);

    for (const m of [cm, gfm, brk]) {
      assert.strictEqual(m.parse('[foo ` bar](/u)'), '<p><a href="/u">foo ` bar</a></p>\n');
      assert.strictEqual(m.parse('[``a ` ] b``](/u)'), '<p><a href="/u"><code>a ` ] b</code></a></p>\n');
      assert.strictEqual(m.parse('![``a ` ] b``](/img)'), '<p><img src="/img" alt="a ` ] b"></p>\n');
      assert.strictEqual(m.parse('[r]: /u\n\n[x ``a ` ] b`` y][r]'), '<p><a href="/u">x <code>a ` ] b</code> y</a></p>\n');
      assert.strictEqual(m.parse('[r]: /u\n\n[foo ` bar][r]'), '<p><a href="/u">foo ` bar</a></p>\n');
      assert.strictEqual(m.parse('[foo ``bar `](/u) baz``'), '<p>[foo <code>bar `](/u) baz</code></p>\n');
      assert.strictEqual(m.parse('[r]: /u\n\n[foo ``bar `][r] baz``'), '<p>[foo <code>bar `][r] baz</code></p>\n');
      assert.strictEqual(m.parse('*a [b ` c*](/u) d*'), '<p><em>a <a href="/u">b ` c*</a> d</em></p>\n');
      assert.strictEqual(m.parse('*a [``b ` ] c*``](/u) d*'), '<p><em>a <a href="/u"><code>b ` ] c*</code></a> d</em></p>\n');
      assert.strictEqual(m.parse('*a [foo ``bar `](/u) *baz`` d*'), '<p><em>a [foo <code>bar `](/u) *baz</code> d</em></p>\n');
      assert.strictEqual(m.parse('[r]: /u\n\n*[``a ` [b](c) ``*][r]'), '<p>*<a href="/u"><code>a ` [b](c) </code>*</a></p>\n');
      assert.strictEqual(m.parse('[`a\\`](/u)'), '<p><a href="/u"><code>a\\</code></a></p>\n');
      assert.strictEqual(m.parse('[a `\\`](/u)'), '<p><a href="/u">a <code>\\</code></a></p>\n');
      assert.strictEqual(m.parse('[a](/u "foo `\\"` bar")'), '<p><a href="/u" title="foo `&quot;` bar">a</a></p>\n');
      assert.strictEqual(m.parse('[a](/u "`")`")'), '<p><a href="/u" title="`">a</a>`&quot;)</p>\n');
      assert.strictEqual(m.parse('[a](http://x/`a)b`)'), '<p><a href="http://x/%60a">a</a>b`)</p>\n');
      assert.strictEqual(m.parse('[``a ` b``]: /u\n\n*[``a ` b``]*'), '<p><em><a href="/u"><code>a ` b</code></a></em></p>\n');
      // Blocking #1/#3 guards: backticks/HTML inside completed link destinations/titles must not pair across subsequent links or trigger maskRefs severed-HTML jump
      assert.strictEqual(m.parse('[a](/u "`") [b](/v "`")'), '<p><a href="/u" title="`">a</a> <a href="/v" title="`">b</a></p>\n');
      assert.strictEqual(m.parse('[a](http://x/`foo) [b](http://y/bar`)'), '<p><a href="http://x/%60foo">a</a> <a href="http://y/bar%60">b</a></p>\n');
      assert.strictEqual(m.parse('[first](/u "tick `") [middle](/m) [last](/v "tick `")'), '<p><a href="/u" title="tick `">first</a> <a href="/m">middle</a> <a href="/v" title="tick `">last</a></p>\n');
      assert.strictEqual(m.parse('[a](/u "foo `") [b](/v) and `code`'), '<p><a href="/u" title="foo `">a</a> <a href="/v">b</a> and <code>code</code></p>\n');
      assert.strictEqual(m.parse('*x [a](/u "`") [b*](/v "`") y*'), '<p><em>x <a href="/u" title="`">a</a> <a href="/v" title="`">b*</a> y</em></p>\n');
      assert.strictEqual(m.parse('[a](/u "<a") [b](/v ">")'), '<p><a href="/u" title="&lt;a">a</a> <a href="/v" title="&gt;">b</a></p>\n');
      assert.strictEqual(m.parse('[[a](/u)](/v "`") [b](/w "`")'), '<p>[<a href="/u">a</a>](/v &quot;<code>&quot;) [b](/w &quot;</code>&quot;)</p>\n');
      assert.strictEqual(m.parse('[x ``y]: /u\n[r*]: /v\n\n*[a][x ``y ]`` [r*] > *b*'), '<p>*<a href="/u">a</a>`` <a href="/v">r*</a> &gt; <em>b</em></p>\n');
    }

    // Pedantic mode keeps code-span brackets inside links & reflinks intact, including inside emphasis (Blocking #2)
    const ped = new Marked(PEDANTIC);
    assert.strictEqual(ped.parse('[foo `a ] b`](/u)'), '<p><a href="/u">foo <code>a ] b</code></a></p>\n');
    assert.strictEqual(ped.parse('[r]: /u\n\n[foo `a ] b`][r]'), '<p><a href="/u">foo <code>a ] b</code></a></p>\n');
    assert.strictEqual(ped.parse('*a [b `]` c*](/u) d*'), '<p><em>a <a href="/u">b <code>]</code> c*</a> d</em></p>\n');
    assert.strictEqual(ped.parse('[r]: /u\n\n*a [b `]` c*][r] d*'), '<p><em>a <a href="/u">b <code>]</code> c*</a> d</em></p>\n');
    assert.strictEqual(ped.parse('*a [b ` c*](/u) d*'), '<p><em>a <a href="/u">b ` c*</a> d</em></p>\n');
    assert.strictEqual(ped.parse('[a](/u "`") [b](/v "`")'), '<p><a href="/u" title="`">a</a> <a href="/v" title="`">b</a></p>\n');

    // Standalone tokenizer.link / tokenizer.reflink calls (without inlineTokens pre-populated htmlMasked)
    const lex = new gfm.Lexer(gfm.defaults);
    const linkTok = lex.tokenizer.link('[``a ` ] b``](/u)');
    assert.strictEqual(linkTok?.type, 'link');
    assert.strictEqual(linkTok?.text, '``a ` ] b``');
    assert.strictEqual(linkTok?.href, '/u');
    const refTok = lex.tokenizer.reflink('[x ``a ` ] b`` y][r]', { r: { href: '/u', title: null } });
    assert.strictEqual(refTok?.type, 'link');
    assert.strictEqual(refTok?.text, 'x ``a ` ] b`` y');

    // Custom rules.inline.blockSkip with a positional capturing group must not crash #maskBlocks
    const lexCustomSkip = new gfm.Lexer(gfm.defaults);
    lexCustomSkip.tokenizer.rules.inline = {
      ...lexCustomSkip.tokenizer.rules.inline,
      blockSkip: /(CUSTOM\*SKIP)/g,
    };
    assert.strictEqual(
      gfm.Parser.parse(lexCustomSkip.lex('*a CUSTOM*SKIP b*')),
      '<p><em>a CUSTOM*SKIP b</em></p>\n',
    );
  });

  it('stays strictly linear O(n) on adversarial unmatched-backtick and nested-code-span link inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['repeated unmatched backticks inside unclosed bracket', n => '[' + '`a '.repeat(n) + '](/u)', 4000, 120],
      ['repeated multi-backtick code spans with brackets in link label', n => '[' + '``a ` ] ``'.repeat(n) + '](/u)', 4000, 120],
      ['unclosed bracket with alternating backtick runs', n => '[' + '`a``b```c'.repeat(n), 4000, 120],
      ['repeated links with backticks in titles', n => '[a](/u "`") '.repeat(n), 4000, 120],
      ['unclosed double-quote link titles with trailing backtick', n => '[a](u "x '.repeat(n) + '`)', 4000, 120],
      ['unclosed paren link titles with trailing backtick', n => '[a](u (x '.repeat(n) + '`)', 4000, 120],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(200));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §2.1 / §5.2 list ASCII-only blank-line and trailing-trim boundaries', () => {
  it('preserves trailing and sole NBSP/CJK/Unicode whitespace in lists without phantom paragraphs across CM, GFM, Breaks, and Pedantic', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm, brk]) {
      const nl = m === brk ? '<br>' : '\n';
      for (const ws of ['\u00a0', '\u3000', '\u2003', '\u000b', '\u000c']) {
        // Sole non-ASCII / vertical whitespace stays inside the list item (never leaks phantom <p>)
        assert.strictEqual(m.parse(`- ${ws}`), `<ul>\n<li>${ws}</li>\n</ul>\n`);
        // Trailing non-ASCII whitespace on last item stays inside <li> (no phantom <p> after </ul>)
        assert.strictEqual(m.parse(`- foo${ws}`), `<ul>\n<li>foo${ws}</li>\n</ul>\n`);
        assert.strictEqual(m.parse(`- a${ws}\n- b${ws}`), `<ul>\n<li>a${ws}</li>\n<li>b${ws}</li>\n</ul>\n`);
        // Trailing non-ASCII whitespace followed by ASCII spaces trims only ASCII spaces
        assert.strictEqual(m.parse(`- a${ws}  `), `<ul>\n<li>a${ws}</li>\n</ul>\n`);
        // Indented code block inside list item preserves sole/trailing non-ASCII whitespace
        assert.strictEqual(m.parse(`-     ${ws}`), `<ul>\n<li><pre><code>${ws}\n</code></pre>\n</li>\n</ul>\n`);
        assert.strictEqual(m.parse(`-     code${ws}`), `<ul>\n<li><pre><code>code${ws}\n</code></pre>\n</li>\n</ul>\n`);
        // Loose list & nested list with non-ASCII whitespace do not split or leak outside <ul>
        assert.strictEqual(m.parse(`- ${ws}\n\n  bar`), `<ul>\n<li><p>${ws}</p>\n<p>bar</p>\n</li>\n</ul>\n`);
        assert.strictEqual(m.parse(`- - ${ws}\n  foo`), `<ul>\n<li><ul>\n<li>${ws}${nl}foo</li>\n</ul>\n</li>\n</ul>\n`);
        // Non-ASCII whitespace line after empty item is NOT a blank line (ends empty list item)
        assert.strictEqual(m.parse(`-\n${ws}\n- bar`), `<ul>\n<li></li>\n</ul>\n<p>${ws}</p>\n<ul>\n<li>bar</li>\n</ul>\n`);
        // Lazy continuation and ordered list items preserve non-ASCII whitespace
        assert.strictEqual(m.parse(`- foo\n${ws}`), `<ul>\n<li>foo\n${ws}</li>\n</ul>\n`);
        assert.strictEqual(m.parse(`1. ${ws}\n2. bar`), `<ol>\n<li>${ws}</li>\n<li>bar</li>\n</ol>\n`);
        // Blockquote-continued list preserves sole and trailing non-ASCII whitespace in #continueList
        assert.strictEqual(m.parse(`> - foo\n  ${ws}\n  bar`), `<blockquote>\n<ul>\n<li>foo${nl}${ws}${nl}bar</li>\n</ul>\n</blockquote>\n`);
        assert.strictEqual(m.parse(`> - a\n  b${ws}`), `<blockquote>\n<ul>\n<li>a${nl}b${ws}</li>\n</ul>\n</blockquote>\n`);
        assert.strictEqual(m.parse(`> - a\n  ${ws}`), `<blockquote>\n<ul>\n<li>a\n${ws}</li>\n</ul>\n</blockquote>\n`);
      }
      // ASCII blank lines and trailing ASCII spaces/tabs remain unchanged
      assert.strictEqual(m.parse('-\n \t\n- bar'), '<ul>\n<li></li>\n<li><p>bar</p>\n</li>\n</ul>\n');
      assert.strictEqual(m.parse('- foo  \t \n'), '<ul>\n<li>foo</li>\n</ul>\n');
    }

    // GFM task list with trailing NBSP / CJK space does not leak phantom <p>
    assert.strictEqual(
      gfm.parse('- [x] 任务\u3000'),
      '<ul>\n<li><input checked="" disabled="" type="checkbox"> 任务\u3000</li>\n</ul>\n',
    );

    // Pedantic mode also avoids phantom <p> injection on trailing NBSP/CJK whitespace
    assert.strictEqual(ped.parse('- foo\u00a0'), '<ul>\n<li>foo\u00a0</li>\n</ul>\n');
    assert.strictEqual(ped.parse('- 你好\u3000'), '<ul>\n<li>你好\u3000</li>\n</ul>\n');
    assert.strictEqual(ped.parse('- \u00a0'), '<ul>\n<li></li>\n</ul>\n');

    // AST check: exact single list token (zero trailing phantom paragraph tokens)
    const toks = gfm.lexer('- 你好\u3000');
    assert.strictEqual(toks.length, 1);
    assert.strictEqual(toks[0].type, 'list');
    assert.strictEqual(toks[0].raw, '- 你好\u3000');
    assert.strictEqual(toks[0].items[0].text, '你好\u3000');

    // Blockquote def lazy continuation stays intact (regression guard for leaf-terminal check)
    assert.strictEqual(
      cm.parse('> [ref]: /u\nfoo'),
      '<blockquote>\n<p>foo</p>\n</blockquote>\n',
    );
  });

  it('stays strictly linear O(n) on adversarial trailing-NBSP/CJK list inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['many items ending in CJK ideographic space', n => '- 你好\u3000\n'.repeat(n), 8000, 150],
      ['long single item with trailing ASCII + NBSP padding', n => '- a' + '\u00a0'.repeat(n) + ' '.repeat(n), 8000, 100],
      ['blockquote-continued list with NBSP lines', n => '> - a\n' + '  \u00a0\n'.repeat(n), 4000, 150],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(200));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('GFM HTML <a>/</a> autolink guard, cross-block inLink reset, and strikethrough after * or _', () => {
  it('guards bare/multiline/tabbed <a> and spaced </a>, resets unclosed inLink per block, and allows <del> after * or _ before punctuation', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const cm = new Marked(COMMONMARK);
    const ped = new Marked(PEDANTIC);

    for (const m of [gfm, brk]) {
      // Bare, newline, and tab <a> tags suppress nested GFM autolinks
      assert.strictEqual(m.parse('<a>https://example.com</a>'), '<p><a>https://example.com</a></p>\n');
      assert.strictEqual(m.parse('<a\nhref="/x">https://example.com</a>'), '<p><a\nhref="/x">https://example.com</a></p>\n');
      assert.strictEqual(m.parse('<a\thref="/x">www.example.com</a>'), '<p><a\thref="/x">www.example.com</a></p>\n');
      assert.strictEqual(m.parse('<a\nhref="/x">user@example.com</a>'), '<p><a\nhref="/x">user@example.com</a></p>\n');
      // Spaced/tabbed/uppercase </a > restores GFM autolinks for subsequent URLs
      assert.strictEqual(m.parse('<a href="/x">in</a > https://after.com'), '<p><a href="/x">in</a > <a href="https://after.com">https://after.com</a></p>\n');
      assert.strictEqual(m.parse('<a href="/x">in</a\t> https://after.com'), '<p><a href="/x">in</a\t> <a href="https://after.com">https://after.com</a></p>\n');
      assert.strictEqual(m.parse('<A\nHREF="/x">www.example.com</A > https://after.com'), '<p><A\nHREF="/x">www.example.com</A > <a href="https://after.com">https://after.com</a></p>\n');
      // Non-anchor tags starting with `a` do NOT toggle inLink
      assert.strictEqual(m.parse('<abbr title="x">https://example.com</abbr>'), '<p><abbr title="x"><a href="https://example.com">https://example.com</a></abbr></p>\n');
      assert.strictEqual(m.parse('<a href="/x">in</abbr> https://still-in.com</a> https://out.com'), '<p><a href="/x">in</abbr> https://still-in.com</a> <a href="https://out.com">https://out.com</a></p>\n');
      // Unclosed inline <a> in one block does NOT suppress autolinks in subsequent blocks
      assert.strictEqual(
        m.parse('<a href="/x">unclosed\n\nVisit https://example.com'),
        '<p><a href="/x">unclosed</p>\n<p>Visit <a href="https://example.com">https://example.com</a></p>\n',
      );
      assert.strictEqual(
        m.parse('# <a href="/x">title\n\nhttps://example.com'),
        '<h1><a href="/x">title</h1>\n<p><a href="https://example.com">https://example.com</a></p>\n',
      );
      assert.strictEqual(
        m.parse('- <a>item\n- https://example.com'),
        '<ul>\n<li><a>item</li>\n<li><a href="https://example.com">https://example.com</a></li>\n</ul>\n',
      );

      // GFM strikethrough after unmatched * or _ before punctuation
      assert.strictEqual(m.parse('*~~(foo)~~'), '<p>*<del>(foo)</del></p>\n');
      assert.strictEqual(m.parse('_~~(foo)~~'), '<p>_<del>(foo)</del></p>\n');
      assert.strictEqual(m.parse('a*~~"old"~~'), '<p>a*<del>&quot;old&quot;</del></p>\n');
      assert.strictEqual(m.parse('a_~~[old](/u)~~'), '<p>a_<del><a href="/u">old</a></del></p>\n');
      assert.strictEqual(m.parse('*~(foo)~'), '<p>*<del>(foo)</del></p>\n');
      assert.strictEqual(m.parse('_~(foo)~'), '<p>_<del>(foo)</del></p>\n');
      // Alphanumeric before punctuation still rejects <del>
      assert.strictEqual(m.parse('a~~(foo)~~'), '<p>a~~(foo)~~</p>\n');
      assert.strictEqual(m.parse('a~(foo)~'), '<p>a~(foo)~</p>\n');
    }

    // AST check: html tag tokens carry accurate inLink flags
    const toks = gfm.lexer('<a>x</a >')[0].tokens;
    assert.strictEqual(toks[0].type, 'html');
    assert.strictEqual(toks[0].inLink, true);
    assert.strictEqual(toks[2].type, 'html');
    assert.strictEqual(toks[2].inLink, false);

    // Non-GFM CommonMark and Pedantic stay unaffected (no extended autolinks or <del>)
    assert.strictEqual(cm.parse('*~~(foo)~~'), '<p>*~~(foo)~~</p>\n');
    assert.strictEqual(ped.parse('*~~(foo)~~'), '<p>*~~(foo)~~</p>\n');
    assert.strictEqual(cm.parse('<a>https://example.com</a>'), '<p><a>https://example.com</a></p>\n');
  });

  it('stays strictly linear O(n) on adversarial <a> tag and *-del inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['repeated unclosed <a> paragraphs with URLs', n => '<a\nhref="/x">a\n\nhttps://example.com\n\n'.repeat(n), 2000, 150],
      ['repeated unmatched *~~( sequences', n => '*~~('.repeat(n), 4000, 120],
      ['repeated unmatched _~( sequences', n => '_~('.repeat(n), 4000, 120],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(200));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §5.1 / §5.3 blockquote + list lazy continuation, list merge, and lazyOnly guard', () => {
  it('merges blockquote-list items and continuations after lazy lines across CM, GFM, Breaks, Pedantic, and custom list tokenizers', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm, brk]) {
      const nl = m === brk ? '<br>' : '\n';
      // Tight and loose sibling list merges after lazy continuation
      assert.strictEqual(m.parse('> - a\nb\n> - c'), `<blockquote>\n<ul>\n<li>a${nl}b</li>\n<li>c</li>\n</ul>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> - a\nb\n>\n> - c'), `<blockquote>\n<ul>\n<li><p>a${nl}b</p>\n</li>\n<li><p>c</p>\n</li>\n</ul>\n</blockquote>\n`);
      // Different markers do NOT merge in CM/GFM/Breaks
      assert.strictEqual(m.parse('> - a\nb\n> * c'), `<blockquote>\n<ul>\n<li>a${nl}b</li>\n</ul>\n<ul>\n<li>c</li>\n</ul>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> 1. a\nb\n> 2) c'), `<blockquote>\n<ol>\n<li>a${nl}b</li>\n</ol>\n<ol start="2">\n<li>c</li>\n</ol>\n</blockquote>\n`);
      // Ordered lists preserve start number and merge matching delimiter
      assert.strictEqual(m.parse('> 5. a\nb\n> 6. c'), `<blockquote>\n<ol start="5">\n<li>a${nl}b</li>\n<li>c</li>\n</ol>\n</blockquote>\n`);
      // Quoted indented, blank+indented, lazy, setext, and 3-space-indented `>` continuations
      assert.strictEqual(m.parse('> - a\nb\n>   c\n> - d'), `<blockquote>\n<ul>\n<li>a${nl}b${nl}c</li>\n<li>d</li>\n</ul>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> - a\nb\n>\n>   c\n> - d'), `<blockquote>\n<ul>\n<li><p>a${nl}b</p>\n<p>c</p>\n</li>\n<li><p>d</p>\n</li>\n</ul>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> - a\nb\n> c'), `<blockquote>\n<ul>\n<li>a${nl}b${nl}c</li>\n</ul>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> - a\nb\n>   ==='), `<blockquote>\n<ul>\n<li><h1>a${nl}b</h1>\n</li>\n</ul>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> - a\nb\n   > - c'), `<blockquote>\n<ul>\n<li>a${nl}b</li>\n<li>c</li>\n</ul>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> - a\n      b\n> c'), `<blockquote>\n<ul>\n<li>a${nl}b${nl}c</li>\n</ul>\n</blockquote>\n`);
      // Nested lists & nested blockquotes
      assert.strictEqual(m.parse('> - a\n>   - b\nc\n>   - d'), `<blockquote>\n<ul>\n<li>a<ul>\n<li>b${nl}c</li>\n<li>d</li>\n</ul>\n</li>\n</ul>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> - a\n>   - b\nc\n>\n>   - d'), `<blockquote>\n<ul>\n<li>a<ul>\n<li><p>b${nl}c</p>\n</li>\n<li><p>d</p>\n</li>\n</ul>\n</li>\n</ul>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> > - a\nb\n> > - c'), `<blockquote>\n<blockquote>\n<ul>\n<li>a${nl}b</li>\n<li>c</li>\n</ul>\n</blockquote>\n</blockquote>\n`);
      // Unquoted indented lines after terminal blocks or blank lines must close blockquote (lazyOnly guard)
      assert.strictEqual(m.parse('> - a\n>\n>       code\n  b'), '<blockquote>\n<ul>\n<li><p>a</p>\n<pre><code>code\n</code></pre>\n</li>\n</ul>\n</blockquote>\n<p>  b</p>\n');
      assert.strictEqual(m.parse('> - a\n>   ```\n>   code\n>   ```\n  b'), '<blockquote>\n<ul>\n<li>a<pre><code>code\n</code></pre>\n</li>\n</ul>\n</blockquote>\n<p>  b</p>\n');
      assert.strictEqual(m.parse('> - a\n>   # heading\n  b'), '<blockquote>\n<ul>\n<li>a<h1>heading</h1>\n</li>\n</ul>\n</blockquote>\n<p>  b</p>\n');
      assert.strictEqual(m.parse('> - a\n>   > # h\n  b'), '<blockquote>\n<ul>\n<li>a<blockquote>\n<h1>h</h1>\n</blockquote>\n</li>\n</ul>\n</blockquote>\n<p>  b</p>\n');
      assert.strictEqual(m.parse('> - a\n>   \n  b'), '<blockquote>\n<ul>\n<li>a</li>\n</ul>\n</blockquote>\n<p>  b</p>\n');
      assert.strictEqual(m.parse('> - a\n  ==='), `<blockquote>\n<ul>\n<li>a${nl}===</li>\n</ul>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> > - a\n> >\n> >       code\n>   b'), '<blockquote>\n<blockquote>\n<ul>\n<li><p>a</p>\n<pre><code>code\n</code></pre>\n</li>\n</ul>\n</blockquote>\n<p>  b</p>\n</blockquote>\n');
      // 4+ space indented line continuing an open paragraph stays a paragraph and still accepts lazy continuation
      assert.strictEqual(m.parse('> - a\n>       code1\n  \tcode2\n>   \n>       code3'), `<blockquote>\n<ul>\n<li><p>a${nl}code1${nl}code2</p>\n<pre><code>code3\n</code></pre>\n</li>\n</ul>\n</blockquote>\n`);
    }

    // GFM task list items merge cleanly in tight and loose modes
    assert.strictEqual(
      gfm.parse('> - [x] a\nb\n> - [ ] c'),
      '<blockquote>\n<ul>\n<li><input checked="" disabled="" type="checkbox"> a\nb</li>\n<li><input disabled="" type="checkbox"> c</li>\n</ul>\n</blockquote>\n',
    );
    assert.strictEqual(
      gfm.parse('> - [x] a\nb\n>\n> - [ ] c'),
      '<blockquote>\n<ul>\n<li><p><input checked="" disabled="" type="checkbox"> a\nb</p>\n</li>\n<li><p><input disabled="" type="checkbox"> c</p>\n</li>\n</ul>\n</blockquote>\n',
    );

    // Pedantic mode merges different bullet markers
    assert.strictEqual(
      ped.parse('> - a\nb\n> * c'),
      '<blockquote>\n<ul>\n<li>a\nb</li>\n<li>c</li>\n</ul>\n</blockquote>\n',
    );
    assert.strictEqual(
      ped.parse('> - a\nb\n>\n> - c'),
      '<blockquote>\n<ul>\n<li><p>a\nb</p>\n</li>\n<li><p>c</p>\n</li>\n</ul>\n</blockquote>\n',
    );

    // Custom tokenizer.list override skips stock #continueList / mergeNextList safely
    const customList = new Marked({ tokenizer: { list() { return false; } } });
    assert.strictEqual(
      customList.parse('> - a\nb\n> - c'),
      '<blockquote>\n<ul>\n<li>a\nb</li>\n</ul>\n<ul>\n<li>c</li>\n</ul>\n</blockquote>\n',
    );
  });

  it('stays strictly linear O(n) on many repeated loose blockquote-list lazy splits', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const makePayload = n => '> - a\n>\n' + '> - a\nb\n'.repeat(n);
    gfm.parse(makePayload(100));
    const t0 = performance.now();
    const html = gfm.parse(makePayload(2000));
    const dt = performance.now() - t0;
    assert.ok(html.startsWith('<blockquote>\n<ul>\n'), 'merges all 2001 loose items into one list');
    assert.strictEqual(html.match(/<ul>/g)?.length, 1);
    assert.ok(dt < 200, `2000 loose blockquote-list lazy merges took ${dt.toFixed(1)}ms (expected linear < 200ms)`);
  });
});

describe('CommonMark §4.5 / §5.2 fenced code blocks inside list items do not swallow unindented paragraphs', () => {
  it('closes unclosed, blank-line, nested-closer, and blockquote-continued fenced code blocks before unindented lines across CM, GFM, Breaks, and Pedantic', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm, brk]) {
      const nl = m === brk ? '<br>' : '\n';
      // Unclosed backtick and tilde fences in unordered & ordered lists
      assert.strictEqual(
        m.parse('- ```js\n  const x = 1;\nNormal text'),
        '<ul>\n<li><pre><code class="language-js">const x = 1;\n</code></pre>\n</li>\n</ul>\n<p>Normal text</p>\n',
      );
      assert.strictEqual(
        m.parse('- ~~~\n  code\nNormal text'),
        '<ul>\n<li><pre><code>code\n</code></pre>\n</li>\n</ul>\n<p>Normal text</p>\n',
      );
      assert.strictEqual(
        m.parse('1. ```js\n   const x = 1;\nNormal text'),
        '<ol>\n<li><pre><code class="language-js">const x = 1;\n</code></pre>\n</li>\n</ol>\n<p>Normal text</p>\n',
      );
      // 4-space bullet-to-fence indent opens fence; 5-space is indented code
      assert.strictEqual(
        m.parse('-    ```js\n     const x = 1;\nNormal text'),
        '<ul>\n<li><pre><code class="language-js">const x = 1;\n</code></pre>\n</li>\n</ul>\n<p>Normal text</p>\n',
      );
      // Fence interrupting paragraph, blank line inside fence, mismatched/shorter/4-space closers
      assert.strictEqual(
        m.parse('- foo\n  ```js\n  x\nbar'),
        '<ul>\n<li>foo<pre><code class="language-js">x\n</code></pre>\n</li>\n</ul>\n<p>bar</p>\n',
      );
      assert.strictEqual(
        m.parse('- ```js\n  a\n\n  b\nNormal text'),
        '<ul>\n<li><pre><code class="language-js">a\n\nb\n</code></pre>\n</li>\n</ul>\n<p>Normal text</p>\n',
      );
      assert.strictEqual(
        m.parse('- ````md\n  ```\n  code\nNormal text'),
        '<ul>\n<li><pre><code class="language-md">```\ncode\n</code></pre>\n</li>\n</ul>\n<p>Normal text</p>\n',
      );
      assert.strictEqual(
        m.parse('- ```js\n  a\n  ~~~\n  b\nNormal text'),
        '<ul>\n<li><pre><code class="language-js">a\n~~~\nb\n</code></pre>\n</li>\n</ul>\n<p>Normal text</p>\n',
      );
      // Backtick in backtick-fence info string is NOT a fence; backtick in tilde-fence info IS a fence
      assert.strictEqual(
        m.parse('- ```a`b\n  x\nNormal text'),
        `<ul>\n<li>\`\`\`a\`b${nl}x${nl}Normal text</li>\n</ul>\n`,
      );
      assert.strictEqual(
        m.parse('- ~~~a`b\n  x\nNormal text'),
        '<ul>\n<li><pre><code class="language-a`b">x\n</code></pre>\n</li>\n</ul>\n<p>Normal text</p>\n',
      );
      // Closed fence followed by paragraph still allows lazy continuation on that paragraph
      assert.strictEqual(
        m.parse('- ```js\n  const x = 1;\n  ```\n  para\nlazy'),
        `<ul>\n<li><pre><code class="language-js">const x = 1;\n</code></pre>\npara${nl}lazy</li>\n</ul>\n`,
      );
      // Blockquote-quoted list and #continueList fence opened after lazy line
      assert.strictEqual(
        m.parse('> - ```js\n>   const x = 1;\n> Normal text'),
        '<blockquote>\n<ul>\n<li><pre><code class="language-js">const x = 1;\n</code></pre>\n</li>\n</ul>\n<p>Normal text</p>\n</blockquote>\n',
      );
      assert.strictEqual(
        m.parse('> - a\nb\n>   ```js\n>   const x = 1;\n> Normal text'),
        `<blockquote>\n<ul>\n<li>a${nl}b<pre><code class="language-js">const x = 1;\n</code></pre>\n</li>\n</ul>\n<p>Normal text</p>\n</blockquote>\n`,
      );
    }

    // Pedantic mode has no fenced code blocks (keeps lazy continuation intact)
    assert.strictEqual(
      ped.parse('- ```js\n  const x = 1;\nNormal text'),
      '<ul>\n<li>```js\nconst x = 1;\nNormal text</li>\n</ul>\n',
    );
  });

  it('stays strictly linear O(n) on long unclosed and repeated fenced code blocks inside list items', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['long unclosed fence inside list item', n => '- ```js\n' + '  const x = 1;\n'.repeat(n) + 'Normal text', 8000, 150],
      ['many unclosed fenced items followed by paragraphs', n => '- ```js\n  x\nNormal\n\n'.repeat(n), 2000, 150],
      ['many blockquote-continued list fences', n => '> - a\nb\n' + '>   ```js\n>   x\n>   ```\n'.repeat(n) + '> Normal', 1000, 150],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(100));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §4.3 / §4.4 / §5.2 list 4-space bullet, 4+ space paragraph continuation, and lazy-line preservation', () => {
  it('preserves 4-space bullet, 4+ space indented paragraph continuation, and short/sliced lazy lines across CM, GFM, Breaks, and Pedantic', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm, brk]) {
      const nl = m === brk ? '<br>' : '\n';
      // 4-space bullet-to-paragraph lazy continuation (5-space remains indented code)
      assert.strictEqual(m.parse('-    foo\nbar'), `<ul>\n<li>foo${nl}bar</li>\n</ul>\n`);
      assert.strictEqual(m.parse('-    foo\n    bar\nbaz'), `<ul>\n<li>foo${nl}bar${nl}baz</li>\n</ul>\n`);
      assert.strictEqual(m.parse('-    foo\n==='), `<ul>\n<li>foo${nl}===</li>\n</ul>\n`);
      assert.strictEqual(m.parse('-    - sub\nbar'), `<ul>\n<li><ul>\n<li>sub${nl}bar</li>\n</ul>\n</li>\n</ul>\n`);
      assert.strictEqual(m.parse('-    > quote\nbar'), `<ul>\n<li><blockquote>\n<p>quote${nl}bar</p>\n</blockquote>\n</li>\n</ul>\n`);
      assert.strictEqual(m.parse('-    # h\nbar'), '<ul>\n<li><h1>h</h1>\n</li>\n</ul>\n<p>bar</p>\n');
      assert.strictEqual(m.parse('-     code\nbar'), '<ul>\n<li><pre><code>code\n</code></pre>\n</li>\n</ul>\n<p>bar</p>\n');
      assert.strictEqual(m.parse('1.    foo\nbar'), `<ol>\n<li>foo${nl}bar</li>\n</ol>\n`);
      assert.strictEqual(m.parse('> -    foo\n> bar'), `<blockquote>\n<ul>\n<li>foo${nl}bar</li>\n</ul>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> -    ```js\n>      x\n> Normal'), '<blockquote>\n<ul>\n<li><pre><code class="language-js">x\n</code></pre>\n</li>\n</ul>\n<p>Normal</p>\n</blockquote>\n');

      // 4+ space indented paragraph continuation inside list items (indented code after blank/heading/fence preserved)
      assert.strictEqual(m.parse('- foo\n      bar\nbaz'), `<ul>\n<li>foo${nl}bar${nl}baz</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- foo\n      bar\n      baz\nqux'), `<ul>\n<li>foo${nl}bar${nl}baz${nl}qux</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- foo\n      bar\n==='), `<ul>\n<li>foo${nl}bar${nl}===</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- foo\n      ===\nbar'), `<ul>\n<li>foo${nl}===${nl}bar</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- foo\n\t\tbar\nbaz'), `<ul>\n<li>foo${nl}${m === brk ? '' : '  '}bar${nl}baz</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- foo\n\n      code\nbaz'), '<ul>\n<li><p>foo</p>\n<pre><code>code\n</code></pre>\n</li>\n</ul>\n<p>baz</p>\n');
      assert.strictEqual(m.parse('- # h\n      code\nbaz'), '<ul>\n<li><h1>h</h1>\n<pre><code>code\n</code></pre>\n</li>\n</ul>\n<p>baz</p>\n');
      assert.strictEqual(m.parse('- ```js\n      x\nNormal'), '<ul>\n<li><pre><code class="language-js">    x\n</code></pre>\n</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- foo\n      bar\n  # h\nbaz'), `<ul>\n<li>foo${nl}bar<h1>h</h1>\n</li>\n</ul>\n<p>baz</p>\n`);
      assert.strictEqual(m.parse('- foo\n      bar\n  ```js\n  x\nNormal'), `<ul>\n<li>foo${nl}bar<pre><code class="language-js">x\n</code></pre>\n</li>\n</ul>\n<p>Normal</p>\n`);

      // Audit regressions: no double newline when appending code into paragraph/text, and Setext/empty-blockquote + 4-space code must not swallow trailing paragraphs
      assert.strictEqual(m.parse('> - a\nb\n>       c\n> d'), `<blockquote>\n<ul>\n<li>a${nl}b${nl}c${nl}d</li>\n</ul>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> - foo\nx\n>       bar\n>       baz\n> qux'), `<blockquote>\n<ul>\n<li>foo${nl}x${nl}bar${nl}baz${nl}qux</li>\n</ul>\n</blockquote>\n`);
      assert.strictEqual(m.parse('- > foo\n      code\nbaz'), `<ul>\n<li><blockquote>\n<p>foo${nl}code${nl}baz</p>\n</blockquote>\n</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- foo\n  ===\nbaz'), '<ul>\n<li><h1>foo</h1>\n</li>\n</ul>\n<p>baz</p>\n');
      assert.strictEqual(m.parse('- foo\n  ===\n      code\nbaz'), '<ul>\n<li><h1>foo</h1>\n<pre><code>code\n</code></pre>\n</li>\n</ul>\n<p>baz</p>\n');
      assert.strictEqual(m.parse('- foo\n  ---\n      code\nbaz'), '<ul>\n<li><h2>foo</h2>\n<pre><code>code\n</code></pre>\n</li>\n</ul>\n<p>baz</p>\n');
      assert.strictEqual(m.parse('- foo\n  ===\n  ===\nbar'), `<ul>\n<li><h1>foo</h1>\n===${nl}bar</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- > foo\n  >\nbaz'), '<ul>\n<li><blockquote>\n<p>foo</p>\n</blockquote>\n</li>\n</ul>\n<p>baz</p>\n');
      assert.strictEqual(m.parse('- > foo\n  >\n      code\nbaz'), '<ul>\n<li><blockquote>\n<p>foo</p>\n</blockquote>\n<pre><code>code\n</code></pre>\n</li>\n</ul>\n<p>baz</p>\n');
      assert.strictEqual(m.parse('> - a\n>   ===\n>       c\n> d'), '<blockquote>\n<ul>\n<li><h1>a</h1>\n<pre><code>c\n</code></pre>\n</li>\n</ul>\n<p>d</p>\n</blockquote>\n');
      assert.strictEqual(m.parse('foo___*!bar!*'), '<p>foo___<em>!bar!</em></p>\n');

      // Short / sliced lazy lines must not fabricate Setext headings or falsely end list items
      assert.strictEqual(m.parse('- foo\nx\n==='), `<ul>\n<li>foo${nl}x${nl}===</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- foo\n=\n==='), `<ul>\n<li>foo${nl}=${nl}===</li>\n</ul>\n`);
      assert.strictEqual(m.parse('1. foo\nab\n==='), `<ol>\n<li>foo${nl}ab${nl}===</li>\n</ol>\n`);
      assert.strictEqual(m.parse('- - foo\nbar\n==='), `<ul>\n<li><ul>\n<li>foo${nl}bar${nl}===</li>\n</ul>\n</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- > foo\nbar\n==='), `<ul>\n<li><blockquote>\n<p>foo${nl}bar${nl}===</p>\n</blockquote>\n</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- foo\nxx# bar\nbaz'), `<ul>\n<li>foo${nl}xx# bar${nl}baz</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- foo\nxx---\nbaz'), `<ul>\n<li>foo${nl}xx---${nl}baz</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- foo\nxx<div>\nbaz'), `<ul>\n<li>foo${nl}xx<div>${nl}baz</li>\n</ul>\n`);
      assert.strictEqual(m.parse('> - foo\nx\n   ==='), `<blockquote>\n<ul>\n<li>foo${nl}x${nl}===</li>\n</ul>\n</blockquote>\n`);
    }

    // GFM §6.9 leading-underscore email autolink parity (matches mExt & cmark-gfm)
    assert.strictEqual(gfm.parse('_a@b.com'), '<p><a href="mailto:_a@b.com">_a@b.com</a></p>\n');

    // Pedantic mode remains unaffected
    assert.strictEqual(ped.parse('-    foo\nbar'), '<ul>\n<li>foo</li>\n</ul>\n<p>bar</p>\n');
    assert.strictEqual(ped.parse('- foo\n      bar\nbaz'), '<ul>\n<li>foo\nbar</li>\n</ul>\n<p>baz</p>\n');
  });

  it('stays strictly linear O(n) on long 4-space paragraph continuations and short lazy lines inside lists', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['long 4+ space indented continuation inside list item', n => '- foo\n' + '      bar\n'.repeat(n) + 'baz', 8000, 150],
      ['long short lazy continuation lines before ===', n => '- foo\n' + 'x\n'.repeat(n) + '===', 4000, 150],
      ['many 4-space bullet items with lazy continuation', n => '-    foo\nbar\n\n'.repeat(n), 2000, 150],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(100));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §4.6 HTML block Type 3 single-line <?> closing', () => {
  it('closes <?> on the same line across CM, GFM, Breaks, and preserves unclosed <? and inline <?> semantics', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm, brk]) {
      const nl = m === brk ? '<br>' : '\n';
      assert.strictEqual(m.parse('<?>\nfoo'), '<?>\n<p>foo</p>\n');
      assert.strictEqual(m.parse('<?>\n\nfoo'), '<?><p>foo</p>\n');
      assert.strictEqual(m.parse('<?> trailing\nfoo'), '<?> trailing\n<p>foo</p>\n');
      assert.strictEqual(m.parse('<?>\nbar\n?>\nbaz'), `<?>\n<p>bar${nl}?&gt;${nl}baz</p>\n`);
      assert.strictEqual(m.parse('<??>\nfoo'), '<??>\n<p>foo</p>\n');
      assert.strictEqual(m.parse('<? >\nfoo'), '<? >\nfoo');
      assert.strictEqual(m.parse('<?\n>\nfoo'), '<?\n>\nfoo');
      assert.strictEqual(m.parse('<?\n?>\nfoo'), '<?\n?>\n<p>foo</p>\n');
      assert.strictEqual(m.parse('   <?>\nfoo'), '   <?>\n<p>foo</p>\n');
      assert.strictEqual(m.parse('    <?>\nfoo'), '<pre><code>&lt;?&gt;\n</code></pre>\n<p>foo</p>\n');
      assert.strictEqual(m.parse('foo\n<?>\nbar'), '<p>foo</p>\n<?>\n<p>bar</p>\n');
      assert.strictEqual(m.parse('> <?>\n> foo'), '<blockquote>\n<?>\n<p>foo</p>\n</blockquote>\n');
      assert.strictEqual(m.parse('- <?>\n  foo'), '<ul>\n<li><?>\nfoo</li>\n</ul>\n');
      // CommonMark §6.6 inline PI still requires two '?' characters
      assert.strictEqual(m.parse('a <?> b'), '<p>a &lt;?&gt; b</p>\n');
      assert.strictEqual(m.parse('a <??> b'), '<p>a <??> b</p>\n');
    }

    // Pedantic mode does not treat <?> as HTML block Type 3
    assert.strictEqual(ped.parse('<?>\nfoo'), '<p>&lt;?&gt;\nfoo</p>\n');
  });

  it('stays strictly linear O(n) on repeated <?> blocks and unclosed <? blocks', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['repeated <?> blocks followed by paragraphs', n => '<?>\nfoo\n'.repeat(n), 4000, 150],
      ['long unclosed <? block without ?>', n => '<?\n' + 'x?'.repeat(n), 30000, 100],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(100));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §4.6 / §5.2 multi-line HTML blocks (Types 1-7) inside list items', () => {
  it('prevents unindented paragraphs from being swallowed across Types 1-7 while preserving closed-HTML continuation, Type 7 non-interruption, fence/HTML isolation, pedantic, and custom rules.block.html', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm, brk]) {
      const nl = m === brk ? '<br>' : '\n';
      // Types 1-5 unclosed and blank-line spanning must not swallow unindented paragraphs
      assert.strictEqual(m.parse('- <pre>\n  line\nNormal'), '<ul>\n<li><pre>\nline</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- <pre>\n  x\n\n  y\nNormal'), '<ul>\n<li><pre>\nx\n\ny</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- <!--\n  hi\nNormal'), '<ul>\n<li><!--\nhi</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- <!--\n  hi -->\nNormal'), '<ul>\n<li><!--\nhi --></li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- <!--\n  a\n\n  b\nNormal'), '<ul>\n<li><!--\na\n\nb</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- <?\n  x\nNormal'), '<ul>\n<li><?\nx</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- <!DOCTYPE\n  html\nNormal'), '<ul>\n<li><!DOCTYPE\nhtml</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- <![CDATA[\n  x\nNormal'), '<ul>\n<li><![CDATA[\nx</li>\n</ul>\n<p>Normal</p>\n');
      // Unindented closing raw tag ends the list item instead of being swallowed
      assert.strictEqual(m.parse('- <script>\n  x\n</script>\nNormal'), '<ul>\n<li><script>\nx</li>\n</ul>\n</script>\nNormal');
      // Closed Types 1-5 allow a following indented paragraph to lazily continue
      assert.strictEqual(m.parse('- <!--\n  hi -->\n  p1\np2'), `<ul>\n<li><!--\nhi -->\np1${nl}p2</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- <PRE>\n  x\n  </PRE>\n  p1\np2'), `<ul>\n<li><PRE>\nx\n</PRE>\np1${nl}p2</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- <!-- a -->\n      code\nNormal'), '<ul>\n<li><!-- a -->\n<pre><code>code\n</code></pre>\n</li>\n</ul>\n<p>Normal</p>\n');
      // Types 6-7 unclosed, blank-line close, paragraph interruption vs non-interruption
      assert.strictEqual(m.parse('- <div>\n  hi\nNormal'), '<ul>\n<li><div>\nhi</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- <div>\n  hi\n\n  p1\np2'), `<ul>\n<li><div>\nhi<p>p1${nl}p2</p>\n</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- foo\n  <div>\n  hi\nNormal'), '<ul>\n<li>foo<div>\nhi</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- <span>\nNormal'), '<ul>\n<li><span></li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- <span>\n  hi\nNormal'), '<ul>\n<li><span>\nhi</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- </span>\n  hi\nNormal'), '<ul>\n<li></span>\nhi</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- foo\n  <span>\nbar'), `<ul>\n<li>foo${nl}<span>${nl}bar</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- foo\n\n  <span>\n  hi\nNormal'), '<ul>\n<li><p>foo</p>\n<span>\nhi</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- <!--\n  a -->\n  <span>\n  b\nNormal'), '<ul>\n<li><!--\na -->\n<span>\nb</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- foo\n  ===\n  <span>\n  hi\nNormal'), '<ul>\n<li><h1>foo</h1>\n<span>\nhi</li>\n</ul>\n<p>Normal</p>\n');
      // Mutual isolation between HTML blocks and fenced code blocks
      assert.strictEqual(m.parse('- <!--\n  ```\n  -->\n  p1\np2'), `<ul>\n<li><!--\n\`\`\`\n-->\np1${nl}p2</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- ```\n  <!--\n  ```\n  p1\np2'), `<ul>\n<li><pre><code>&lt;!--\n</code></pre>\np1${nl}p2</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- <!--\n  -->\n  ```\n  code\nNormal'), '<ul>\n<li><!--\n-->\n<pre><code>code\n</code></pre>\n</li>\n</ul>\n<p>Normal</p>\n');
      // Empty first line, 4-space bullet, 5-space code, ordered list, blockquote + #continueList
      assert.strictEqual(m.parse('-\n  <div>\n  hi\nNormal'), '<ul>\n<li><div>\nhi</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('-    <div>\n     hi\nNormal'), '<ul>\n<li><div>\nhi</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('-     <div>\n      hi\nNormal'), '<ul>\n<li><pre><code>&lt;div&gt;\nhi\n</code></pre>\n</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('1. <div>\n   hi\nNormal'), '<ol>\n<li><div>\nhi</li>\n</ol>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('> - <!--\n>   hi\n> Normal'), '<blockquote>\n<ul>\n<li><!--\nhi</li>\n</ul>\n<p>Normal</p>\n</blockquote>\n');
      assert.strictEqual(m.parse('> - a\nb\n>   <!--\n>   hi\n> Normal'), `<blockquote>\n<ul>\n<li>a${nl}b<!--\nhi</li>\n</ul>\n<p>Normal</p>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> - a\nb\n>   <span>\n> c'), `<blockquote>\n<ul>\n<li>a${nl}b${nl}<span>${nl}c</li>\n</ul>\n</blockquote>\n`);
      // Audit #1: lazy HTML-shaped paragraph line in #continueList must not create fake leaf state hiding subsequent fences/HTML blocks
      assert.strictEqual(m.parse('> - a\n<span>\n>   ```\n>   x\n>\n>   y\n> Normal'), `<blockquote>\n<ul>\n<li>a${nl}<span><pre><code>x\n\ny\n</code></pre>\n</li>\n</ul>\n<p>Normal</p>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> - a\n  <span>\n>   ```\n>   x\n>\n>   y\n> Normal'), `<blockquote>\n<ul>\n<li>a${nl}<span><pre><code>x\n\ny\n</code></pre>\n</li>\n</ul>\n<p>Normal</p>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> - a\n    <div>\n>   ```\n>   x\n>\n>   y\n> Normal'), `<blockquote>\n<ul>\n<li>a${nl}<div><pre><code>x\n\ny\n</code></pre>\n</li>\n</ul>\n<p>Normal</p>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> - a\n<span>\n>   <!--\n>   x\n>\n>   y\n> Normal'), `<blockquote>\n<ul>\n<li>a${nl}<span><!--\nx\n\ny</li>\n</ul>\n<p>Normal</p>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> - a\n<span>\n>   <pre>\n>   x\n>\n>   y\n> Normal'), `<blockquote>\n<ul>\n<li>a${nl}<span><pre>\nx\n\ny</li>\n</ul>\n<p>Normal</p>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> - a\n    <!--\n>   ```\n>   x\n>\n>   y\n> Normal'), `<blockquote>\n<ul>\n<li>a${nl}&lt;!--<pre><code>x\n\ny\n</code></pre>\n</li>\n</ul>\n<p>Normal</p>\n</blockquote>\n`);
    }

    // Pedantic mode stays untouched
    assert.strictEqual(ped.parse('- <!--\n  hi\nNormal'), '<ul>\n<li><!--\nhi\nNormal</li>\n</ul>\n');

    // Custom rules.block.html bypasses stock list HTML tracker cleanly
    const lx = new Lexer(COMMONMARK);
    lx.tokenizer.rules = { ...lx.tokenizer.rules, block: { ...lx.tokenizer.rules.block, html: /^CUSTOM_HTML/ } };
    const toks = lx.lex('- <span>\nNormal');
    assert.strictEqual(toks.length, 1);
    assert.strictEqual(toks[0].type, 'list');
  });

  it('stays strictly linear O(n) on adversarial list HTML block inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['unclosed <!-- with many > lines in list', n => '- <!--\n' + '  a > b\n'.repeat(n) + 'Normal', 4000, 150],
      ['unclosed <pre> with many > lines in list', n => '- <pre>\n' + '  x > y\n'.repeat(n) + 'Normal', 4000, 150],
      ['unclosed <div> with many lines in list', n => '- <div>\n' + '  hello\n'.repeat(n) + 'Normal', 4000, 150],
      ['repeated closed <!-- --> blocks in list', n => '-' + '\n  <!--\n  -->'.repeat(n) + '\nNormal', 2000, 200],
      ['long unclosed Type 7 attrs line in list', n => '- <span' + ' a="1"'.repeat(n) + '\n  x\nNormal', 4000, 150],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(50));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('GFM §4.10 / CommonMark §5.2 tables inside list items', () => {
  it('prevents unindented paragraphs from being swallowed into list tables while preserving interruptions, non-table rejections, #continueList, CM/pedantic, and custom rules.block.table', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [gfm, brk]) {
      const nl = m === brk ? '<br>' : '\n';
      // Basic GFM tables inside bullet, ordered, tabbed, empty-first, and task-shaped list items
      assert.strictEqual(m.parse('- | a | b |\n  | - | - |\n  | 1 | 2 |\nNormal'), '<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- a | b\n  - | -\n  1 | 2\nNormal'), '<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- | a | b |\n  | - | - |\nNormal'), '<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n</table>\n</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- | a | b |\n  | - | - |\n| 1 | 2 |\nNormal'), `<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n</table>\n</li>\n</ul>\n<p>| 1 | 2 |${nl}Normal</p>\n`);
      assert.strictEqual(m.parse('- a\n  :---\nNormal'), '<ul>\n<li><table>\n<thead>\n<tr>\n<th align="left">a</th>\n</tr>\n</thead>\n</table>\n</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('1. | a | b |\n   | - | - |\n   | 1 | 2 |\nNormal'), '<ol>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n</li>\n</ol>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('-\t| a | b |\n\t| - | - |\n\t| 1 | 2 |\nNormal'), '<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('-\n  | a | b |\n  | - | - |\n  | 1 | 2 |\nNormal'), '<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- [ ] a | b\n  | - | - |\n  | 1 | 2 |\nNormal'), '<ul>\n<li><table>\n<thead>\n<tr>\n<th>[ ] a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- foo\n  | a | b |\n  | - | - |\n  | 1 | 2 |\nNormal'), '<ul>\n<li>foo<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- foo\n| a | b |\n  | - | - |\n  | 1 | 2 |\nNormal'), '<ul>\n<li>foo<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n</li>\n</ul>\n<p>Normal</p>\n');

      // Table interruptions inside list items preserve subsequent block state
      assert.strictEqual(m.parse('- | a | b |\n  | - | - |\n  | 1 | 2 |\n  > quote\nlazy'), `<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n<blockquote>\n<p>quote${nl}lazy</p>\n</blockquote>\n</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- | a | b |\n  | - | - |\n  | 1 | 2 |\n  1. sub\nlazy'), `<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n<ol>\n<li>sub${nl}lazy</li>\n</ol>\n</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- | a | b |\n  | - | - |\n  | 1 | 2 |\n  - | -\nlazy'), `<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n<ul>\n<li>| -${nl}lazy</li>\n</ul>\n</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- | a | b |\n  | - | - |\n  | 1 | 2 |\n  2. row\nNormal'), '<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n<tr>\n<td>2. row</td>\n<td></td>\n</tr>\n</tbody></table>\n</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- | a | b |\n  | - | - |\n  | 1 | 2 |\n  <span>hi</span>\nNormal'), '<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n<tr>\n<td><span>hi</span></td>\n<td></td>\n</tr>\n</tbody></table>\n</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- | a | b |\n  | - | - |\n  | 1 | 2 |\n  <div>hi</div>\nNormal'), '<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n<div>hi</div></li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- | a | b |\n  | - | - |\n  | 1 | 2 |\n  <!--\n\n  note\n  -->\nNormal'), '<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n<!--\n\nnote\n--></li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- | a | b |\n  | - | - |\n  | 1 | 2 |\n  ```\n\n  code\n  ```\nNormal'), '<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n<pre><code>\ncode\n</code></pre>\n</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- | a | b |\n  | - | - |\n  | 1 | 2 |\n      code\nNormal'), '<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n<pre><code>code\n</code></pre>\n</li>\n</ul>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('- | a | b |\n  | - | - |\n  | 1 | 2 |\n\n  p1\np2'), `<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n<p>p1${nl}p2</p>\n</li>\n</ul>\n`);

      // Non-table headers (4-space code, heading, def, Setext underline, 2. list, intervening lazy/4sp lines) must NOT trigger fake tables
      assert.strictEqual(m.parse('-     | a | b |\n  | - | - |\npara'), `<ul>\n<li><pre><code>| a | b |\n</code></pre>\n| - | - |${nl}para</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- # a | b\n  - | -\npara'), `<ul>\n<li><h1>a | b</h1>\n<ul>\n<li>| -${nl}para</li>\n</ul>\n</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- [x]: /u|b\n  | - | - |\npara'), `<ul>\n<li>| - | - |${nl}para</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- foo\n  ===\n  :---\npara'), `<ul>\n<li><h1>foo</h1>\n:---${nl}para</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- 2. a | b\n  - | -\npara'), `<ul>\n<li><ol start="2">\n<li>a | b</li>\n</ol>\n<ul>\n<li>| -${nl}para</li>\n</ul>\n</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- foo | bar\nnot-header\n  | - | - |\npara'), `<ul>\n<li>foo | bar${nl}not-header${nl}| - | - |${nl}para</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- foo | bar\n      x\n  - | -\npara'), `<ul>\n<li>foo | bar${nl}x<ul>\n<li>| -${nl}para</li>\n</ul>\n</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- foo\n      | a | b |\n  | - | - |\npara'), `<ul>\n<li>foo${nl}| a | b |${nl}| - | - |${nl}para</li>\n</ul>\n`);

      // Blockquote + #continueList interactions (including Fuzz Doc #296 under-indented row regression)
      assert.strictEqual(m.parse('> - | a | b |\n>   | - | - |\n>   | 1 | 2 |\n> Normal'), '<blockquote>\n<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n</li>\n</ul>\n<p>Normal</p>\n</blockquote>\n');
      assert.strictEqual(m.parse('> - | a | b |\n>   | - | - |\n>   | 1 | 2 |\nNormal'), '<blockquote>\n<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n</li>\n</ul>\n</blockquote>\n<p>Normal</p>\n');
      assert.strictEqual(m.parse('> - foo\n| a | b |\n>   | - | - |\n>   | 1 | 2 |\n> Normal'), '<blockquote>\n<ul>\n<li>foo<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n</li>\n</ul>\n<p>Normal</p>\n</blockquote>\n');
      assert.strictEqual(m.parse('> - foo\nbar\n>   | a | b |\n>   | - | - |\n>   | 1 | 2 |\n> Normal'), `<blockquote>\n<ul>\n<li>foo${nl}bar<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n</li>\n</ul>\n<p>Normal</p>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> - [x] title\n>   | a | b |\n>   | - | - |\n>   | 1 | 2 |\n >  | under | indented |'), '<blockquote>\n<ul>\n<li><input checked="" disabled="" type="checkbox"> title<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n</li>\n</ul>\n<p> | under | indented |</p>\n</blockquote>\n');
      assert.strictEqual(m.parse('> - foo\n>   ===\n>   :---\n> para'), `<blockquote>\n<ul>\n<li><h1>foo</h1>\n:---${nl}para</li>\n</ul>\n</blockquote>\n`);
    }

    // CommonMark (gfm: false) and Pedantic modes do NOT parse GFM tables, so lazy continuation stays intact
    assert.strictEqual(cm.parse('- | a | b |\n  | - | - |\n  | 1 | 2 |\nNormal'), '<ul>\n<li>| a | b |\n| - | - |\n| 1 | 2 |\nNormal</li>\n</ul>\n');
    assert.strictEqual(ped.parse('- | a | b |\n  | - | - |\n  | 1 | 2 |\nNormal'), '<ul>\n<li>| a | b |\n| - | - |\n| 1 | 2 |\nNormal</li>\n</ul>\n');

    // Custom rules.block.table bypasses stock list table tracker cleanly
    const lx = new Lexer(DEFAULT_GFM);
    lx.tokenizer.rules = { ...lx.tokenizer.rules, block: { ...lx.tokenizer.rules.block, table: /^CUSTOM_TABLE/ } };
    const toks = lx.lex('- | a | b |\n  | - | - |\nNormal');
    assert.strictEqual(toks.length, 1);
    assert.strictEqual(toks[0].type, 'list');
  });

  it('stays strictly linear O(n) on adversarial list table inputs', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['many GFM table rows in list item', n => '- | a | b |\n  | - | - |\n' + '  | 1 | 2 |\n'.repeat(n) + 'Normal', 4000, 200],
      ['repeated non-table pipe/colon lines in list item', n => '- ' + 'a | b\n  x : y\n'.repeat(n) + 'Normal', 3000, 200],
      ['wide single-line table row in list item', n => '- | a | b |\n  | - | - |\n  | ' + 'x'.repeat(n) + ' | y |\nNormal', 50000, 150],
      ['repeated table-interrupted-by-heading in list item', n => '-' + '\n  | a | b |\n  | - | - |\n  | 1 | 2 |\n  # h'.repeat(n) + '\nNormal', 1000, 250],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(50));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('Audit #3 spec regressions (tight-list HTML Type 7, list GFM tables 4A-4C)', () => {
  it('does not let HTML Block Type 7 interrupt paragraphs inside tight list items (CommonMark §4.6)', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);

    for (const m of [cm, gfm, brk]) {
      const nl = m === brk ? '<br>' : '\n';
      assert.strictEqual(m.parse('- p\n  <foo>\n  a < b & c'), `<ul>\n<li>p${nl}<foo>${nl}a &lt; b &amp; c</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- p\n  <foo>\n  *em*'), `<ul>\n<li>p${nl}<foo>${nl}<em>em</em></li>\n</ul>\n`);
      assert.strictEqual(m.parse('- p\n  </foo>\n  *em*'), `<ul>\n<li>p${nl}</foo>${nl}<em>em</em></li>\n</ul>\n`);
      assert.strictEqual(m.parse('> - a\nlazy\n>   <foo>\nlazy2'), `<blockquote>\n<ul>\n<li>a${nl}lazy${nl}<foo>${nl}lazy2</li>\n</ul>\n</blockquote>\n`);
      assert.strictEqual(m.parse('> - a\nlazy\n>   <foo>\n>   *em*'), `<blockquote>\n<ul>\n<li>a${nl}lazy${nl}<foo>${nl}<em>em</em></li>\n</ul>\n</blockquote>\n`);
      // Control: after a blank line (loose list item), HTML Block Type 7 still starts normally
      assert.strictEqual(m.parse('- p\n\n  <foo>\n  *em*'), '<ul>\n<li><p>p</p>\n<foo>\n*em*</li>\n</ul>\n');
    }
  });

  it('aligns list GFM table leaf tracking with blockTokens for 2. headers, multi-line defs, and lazy delimiters', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);

    for (const m of [gfm, brk]) {
      const nl = m === brk ? '<br>' : '\n';
      // 4A: non-1 ordered list markers following an open paragraph form a GFM table, not a nested list
      assert.strictEqual(m.parse('- foo\n  2. a | b\n  --- | ---\nlazy'), '<ul>\n<li>foo<table>\n<thead>\n<tr>\n<th>2. a</th>\n<th>b</th>\n</tr>\n</thead>\n</table>\n</li>\n</ul>\n<p>lazy</p>\n');
      assert.strictEqual(m.parse('- foo\n  2) a | b\n  --- | ---\nlazy'), '<ul>\n<li>foo<table>\n<thead>\n<tr>\n<th>2) a</th>\n<th>b</th>\n</tr>\n</thead>\n</table>\n</li>\n</ul>\n<p>lazy</p>\n');
      assert.strictEqual(m.parse('- foo\n  0. a | b\n  --- | ---\nlazy'), '<ul>\n<li>foo<table>\n<thead>\n<tr>\n<th>0. a</th>\n<th>b</th>\n</tr>\n</thead>\n</table>\n</li>\n</ul>\n<p>lazy</p>\n');

      // 4B: multi-line link reference defs do not trigger a fake table header on line 2/3
      assert.strictEqual(m.parse('- [a]: /u\n  "b | c"\n  --- | ---\nlazy'), `<ul>\n<li>--- | ---${nl}lazy</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- [a]:\n  /u|v\n  --- | ---\nlazy'), `<ul>\n<li>--- | ---${nl}lazy</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- [a]:\n  /u\n  "b | c"\n  --- | ---\nlazy'), `<ul>\n<li>--- | ---${nl}lazy</li>\n</ul>\n`);
      // Control: single-line def followed by a genuine table still stops lazy continuation
      assert.strictEqual(m.parse('- [a]: /u\n  a | b\n  --- | ---\nlazy'), '<ul>\n<li><table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n</table>\n</li>\n</ul>\n<p>lazy</p>\n');

      // 4C: under-indented (lazy) table delimiter rows stay lazy paragraph continuation instead of swallowing text into tbody
      assert.strictEqual(m.parse('-    a | b\n  --- | ---\nlazy'), `<ul>\n<li>a | b${nl}${m === brk ? '' : '  '}--- | ---${nl}lazy</li>\n</ul>\n`);
      assert.strictEqual(m.parse('* a | b\n| - | - |\nlazy'), `<ul>\n<li>a | b${nl}| - | - |${nl}lazy</li>\n</ul>\n`);
      assert.strictEqual(m.parse('* a | b\n--- | ---\nlazy'), `<ul>\n<li>a | b${nl}--- | ---${nl}lazy</li>\n</ul>\n`);
    }
  });
});

describe('Round 32: nested containers inside list items lazy-continuation boundaries (CommonMark §5.1/§5.2 + GFM §4.10)', () => {
  it('closes list items when nested blockquotes or sublists end in non-paragraph blocks while preserving valid lazy continuations', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);

    for (const m of [cm, gfm, brk]) {
      const nl = m === brk ? '<br>' : '\n';
      // List -> Blockquote ending in non-paragraph blocks
      assert.strictEqual(m.parse('- > ```\n  > code\npara'), '<ul>\n<li><blockquote>\n<pre><code>code\n</code></pre>\n</blockquote>\n</li>\n</ul>\n<p>para</p>\n');
      assert.strictEqual(m.parse('- > ~~~\n  > code\npara'), '<ul>\n<li><blockquote>\n<pre><code>code\n</code></pre>\n</blockquote>\n</li>\n</ul>\n<p>para</p>\n');
      assert.strictEqual(m.parse('- > <div>\n  > hi\n  > </div>\npara'), '<ul>\n<li><blockquote>\n<div>\nhi\n</div></blockquote>\n</li>\n</ul>\n<p>para</p>\n');
      assert.strictEqual(m.parse('- > foo\n  > ===\npara'), '<ul>\n<li><blockquote>\n<h1>foo</h1>\n</blockquote>\n</li>\n</ul>\n<p>para</p>\n');
      assert.strictEqual(m.parse('- > a\n  b\n  > ===\npara'), `<ul>\n<li><blockquote>\n<h1>a${nl}b</h1>\n</blockquote>\n</li>\n</ul>\n<p>para</p>\n`);
      assert.strictEqual(m.parse('- >     a\n  >     b\npara'), '<ul>\n<li><blockquote>\n<pre><code>a\nb\n</code></pre>\n</blockquote>\n</li>\n</ul>\n<p>para</p>\n');

      // List -> Sublist ending in non-paragraph blocks
      assert.strictEqual(m.parse('- a\n  -     code\npara'), '<ul>\n<li>a<ul>\n<li><pre><code>code\n</code></pre>\n</li>\n</ul>\n</li>\n</ul>\n<p>para</p>\n');
      assert.strictEqual(m.parse('- a\n  -     c1\n        c2\npara'), '<ul>\n<li>a<ul>\n<li><pre><code>c1\nc2\n</code></pre>\n</li>\n</ul>\n</li>\n</ul>\n<p>para</p>\n');
      assert.strictEqual(m.parse('- a\n  - foo\n    ===\npara'), '<ul>\n<li>a<ul>\n<li><h1>foo</h1>\n</li>\n</ul>\n</li>\n</ul>\n<p>para</p>\n');
      assert.strictEqual(m.parse('- a\n  - ```\n    code\npara'), '<ul>\n<li>a<ul>\n<li><pre><code>code\n</code></pre>\n</li>\n</ul>\n</li>\n</ul>\n<p>para</p>\n');
      assert.strictEqual(m.parse('- a\n  - <!--\n    hi\n    -->\npara'), '<ul>\n<li>a<ul>\n<li><!--\nhi\n--></li>\n</ul>\n</li>\n</ul>\n<p>para</p>\n');
      assert.strictEqual(m.parse('1. a\n   1. ```\n      code\npara'), '<ol>\n<li>a<ol>\n<li><pre><code>code\n</code></pre>\n</li>\n</ol>\n</li>\n</ol>\n<p>para</p>\n');

      // Multi-level mixed nesting & outer blockquote -> list -> nested container
      assert.strictEqual(m.parse('- > > ```\n  > > code\npara'), '<ul>\n<li><blockquote>\n<blockquote>\n<pre><code>code\n</code></pre>\n</blockquote>\n</blockquote>\n</li>\n</ul>\n<p>para</p>\n');
      assert.strictEqual(m.parse('- > - ```\n  >   code\npara'), '<ul>\n<li><blockquote>\n<ul>\n<li><pre><code>code\n</code></pre>\n</li>\n</ul>\n</blockquote>\n</li>\n</ul>\n<p>para</p>\n');
      assert.strictEqual(m.parse('- a\n  - > ```\n    > code\npara'), '<ul>\n<li>a<ul>\n<li><blockquote>\n<pre><code>code\n</code></pre>\n</blockquote>\n</li>\n</ul>\n</li>\n</ul>\n<p>para</p>\n');
      assert.strictEqual(m.parse('> - a\nb\n>   - ```\n>     code\n> para'), `<blockquote>\n<ul>\n<li>a${nl}b<ul>\n<li><pre><code>code\n</code></pre>\n</li>\n</ul>\n</li>\n</ul>\n<p>para</p>\n</blockquote>\n`);

      // Valid lazy continuations (including closed inner fence followed by paragraph & defs)
      assert.strictEqual(m.parse('- a\n  - ```\n    code\n    ```\n    p1\npara'), `<ul>\n<li>a<ul>\n<li><pre><code>code\n</code></pre>\np1${nl}para</li>\n</ul>\n</li>\n</ul>\n`);
      assert.strictEqual(m.parse('- > [a]: /u\npara'), '<ul>\n<li><blockquote>\n<p>para</p>\n</blockquote>\n</li>\n</ul>\n');
      assert.strictEqual(m.parse('- a\n  - [x]: /u\npara'), '<ul>\n<li>a<ul>\n<li>para</li>\n</ul>\n</li>\n</ul>\n');
    }

    // GFM tables inside nested containers inside lists
    for (const m of [gfm, brk]) {
      assert.strictEqual(m.parse('- > | a | b |\n  > | - | - |\n  > | 1 | 2 |\npara'), '<ul>\n<li><blockquote>\n<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n</blockquote>\n</li>\n</ul>\n<p>para</p>\n');
      assert.strictEqual(m.parse('- a\n  - | x | y |\n    | - | - |\n    | 1 | 2 |\npara'), '<ul>\n<li>a<ul>\n<li><table>\n<thead>\n<tr>\n<th>x</th>\n<th>y</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>1</td>\n<td>2</td>\n</tr>\n</tbody></table>\n</li>\n</ul>\n</li>\n</ul>\n<p>para</p>\n');
    }

    // Early-flushed multi-item lists keep inlineQueue & link-def precedence monotonic (Fuzz Doc #132)
    assert.strictEqual(
      cm.parse('> > - a\n> >\n> > - b\n> >\n>  >- \\\\   \n> >  [link](https://example.com)\n> pre\noscar\n> after'),
      '<blockquote>\n<blockquote>\n<ul>\n<li><p>a</p>\n</li>\n<li><p>b</p>\n</li>\n<li><p>\\<br><a href="https://example.com">link</a>\npre\noscar\nafter</p>\n</li>\n</ul>\n</blockquote>\n</blockquote>\n',
    );
    assert.strictEqual(
      cm.parse('- [ref]: /first\n- [ref]: /second\nlazy\n\n[ref]'),
      '<ul>\n<li></li>\n<li>lazy</li>\n</ul>\n<p><a href="/first">ref</a></p>\n',
    );

    // Blank lines consumed by a nested list preserve outer loose status vs same-marker list merging
    assert.strictEqual(
      cm.parse('- a\n  - b\nlazy1\n\n  more\nlazy3'),
      '<ul>\n<li><p>a</p>\n<ul>\n<li>b\nlazy1</li>\n</ul>\n<p>more\nlazy3</p>\n</li>\n</ul>\n',
    );
    assert.strictEqual(
      cm.parse('- a\n  - b\nlazy1\n\n  - c'),
      '<ul>\n<li>a<ul>\n<li><p>b\nlazy1</p>\n</li>\n<li><p>c</p>\n</li>\n</ul>\n</li>\n</ul>\n',
    );

    // Trailing spaces at EOF inside an early-flushed nested blockquote are trimmed
    assert.strictEqual(cm.parse('- > a\nb   '), '<ul>\n<li><blockquote>\n<p>a\nb</p>\n</blockquote>\n</li>\n</ul>\n');

    // Custom blockquote/list tokenizer returning false falls back cleanly on nested lazy continuations
    const extBq = new Marked(COMMONMARK);
    extBq.use({ tokenizer: { blockquote() { return false; } } });
    assert.strictEqual(extBq.parse('- > quote\nlazy'), '<ul>\n<li><blockquote>\n<p>quote\nlazy</p>\n</blockquote>\n</li>\n</ul>\n');
    assert.strictEqual(extBq.parse('- > quote\n> more'), '<ul>\n<li><blockquote>\n<p>quote</p>\n</blockquote>\n</li>\n</ul>\n<blockquote>\n<p>more</p>\n</blockquote>\n');
    const extList = new Marked(COMMONMARK);
    extList.use({ tokenizer: { list() { return false; } } });
    assert.strictEqual(extList.parse('- a\n  - b\nlazy'), '<ul>\n<li>a<ul>\n<li>b\nlazy</li>\n</ul>\n</li>\n</ul>\n');
  });

  it('stays strictly linear O(n) on nested-container lazy-continuation workloads', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const payloads = [
      ['many lazy lines into list > blockquote', n => '- > a\n' + 'b\n'.repeat(n), 8000, 150],
      ['alternating indented & lazy lines in list item', n => '- a\n' + 'lazy\n  ind\n'.repeat(n), 4000, 200],
      ['long fenced block inside list > blockquote + para', n => '- > ```\n' + '  > x\n'.repeat(n) + 'para', 4000, 150],
      ['long fenced block inside list > sublist + para', n => '- a\n  - ```\n' + '    x\n'.repeat(n) + 'para', 4000, 150],
    ];
    for (const [name, gen, n, maxMs] of payloads) {
      gfm.parse(gen(50));
      const t0 = performance.now();
      gfm.parse(gen(n));
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${name} took ${dt.toFixed(1)}ms at N=${n} (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §4.7 multi-line lazy link definitions & Audit #3 F5 pedantic link tail skip', () => {
  it('resolves multi-line link reference definitions split by lazy lines inside list items and preserves first-def-wins', () => {
    for (const opts of [COMMONMARK, DEFAULT_GFM, GFM_BREAKS]) {
      const m = new Marked(opts);
      assert.strictEqual(m.parse('- [a]: /u\n"title"\n\n[a]'), '<ul>\n<li></li>\n</ul>\n<p><a href="/u" title="title">a</a></p>\n');
      assert.strictEqual(m.parse("- [a]: /u\n'title'\n\n[a]"), '<ul>\n<li></li>\n</ul>\n<p><a href="/u" title="title">a</a></p>\n');
      assert.strictEqual(m.parse('- [a]: /u\n(title)\n\n[a]'), '<ul>\n<li></li>\n</ul>\n<p><a href="/u" title="title">a</a></p>\n');
      assert.strictEqual(m.parse('- [a]:\n  /u\n"title"\n\n[a]'), '<ul>\n<li></li>\n</ul>\n<p><a href="/u" title="title">a</a></p>\n');
      assert.strictEqual(m.parse('- [a]: /u\n"hi\nthere"\n\n[a]'), '<ul>\n<li></li>\n</ul>\n<p><a href="/u" title="hi\nthere">a</a></p>\n');
      assert.strictEqual(m.parse('- [a]:\n/u\n\n[a]'), '<ul>\n<li></li>\n</ul>\n<p><a href="/u">a</a></p>\n');
      assert.strictEqual(m.parse('- [a\nb]: /u\n\n[a b]'), '<ul>\n<li></li>\n</ul>\n<p><a href="/u">a b</a></p>\n');
      assert.strictEqual(m.parse('- x\n\n  [a]:\n/u\n\n[a]'), '<ul>\n<li><p>x</p>\n</li>\n</ul>\n<p><a href="/u">a</a></p>\n');
      assert.strictEqual(m.parse('- a\n  - [x]: /u\n"title"\n\n[x]'), '<ul>\n<li>a<ul>\n<li></li>\n</ul>\n</li>\n</ul>\n<p><a href="/u" title="title">x</a></p>\n');
      assert.strictEqual(m.parse('> - [a]:\n/u\n> - b\n\n[a]'), '<blockquote>\n<ul>\n<li></li>\n<li>b</li>\n</ul>\n</blockquote>\n<p><a href="/u">a</a></p>\n');
      assert.strictEqual(m.parse('- [a]: /u\n"title"\n\n  bar\n\n[a]'), '<ul>\n<li><p>bar</p>\n</li>\n</ul>\n<p><a href="/u" title="title">a</a></p>\n');
      assert.strictEqual(m.parse('- [a]:\n/u\n\n  bar\n\n[a]'), '<ul>\n<li><p>bar</p>\n</li>\n</ul>\n<p><a href="/u">a</a></p>\n');
      assert.strictEqual(m.parse('- [a]:\n/u\n  - b\n\n[a]'), '<ul>\n<li><ul>\n<li>b</li>\n</ul>\n</li>\n</ul>\n<p><a href="/u">a</a></p>\n');
      assert.strictEqual(m.parse('- [a]: /u\n"title"\n  - b\n\n[a]'), '<ul>\n<li><ul>\n<li>b</li>\n</ul>\n</li>\n</ul>\n<p><a href="/u" title="title">a</a></p>\n');
      assert.strictEqual(m.parse('- [a]: /u\n"title"\n  # h\n\n[a]'), '<ul>\n<li><h1>h</h1>\n</li>\n</ul>\n<p><a href="/u" title="title">a</a></p>\n');
      assert.strictEqual(m.parse('- [a]: /u\n  ---\n\n[a]'), '<ul>\n<li><hr>\n</li>\n</ul>\n<p><a href="/u">a</a></p>\n');
      assert.strictEqual(m.parse('- [a]:\n/u\n  ---\n\n[a]'), '<ul>\n<li><hr>\n</li>\n</ul>\n<p><a href="/u">a</a></p>\n');
      // Blockquote #finishDef preserves paragraph wrapper on trailing text after lazy def
      assert.strictEqual(m.parse('> [a]: /u\n"title"\nbar\n\n[a]'), '<blockquote>\n<p>bar</p>\n</blockquote>\n<p><a href="/u" title="title">a</a></p>\n');
      assert.strictEqual(m.parse('> [a]:\n/u\nbar\n\n[a]'), '<blockquote>\n<p>bar</p>\n</blockquote>\n<p><a href="/u">a</a></p>\n');
      assert.strictEqual(m.parse('- > [a]: /u\n"title"\nbar\n\n[a]'), '<ul>\n<li><blockquote>\n<p>bar</p>\n</blockquote>\n</li>\n</ul>\n<p><a href="/u" title="title">a</a></p>\n');
      // Trailing text after lazy def still re-lexes with indented setext underline
      assert.strictEqual(m.parse('- [a]:\n/u\nfoo\n  ===\n\n[a]'), '<ul>\n<li><h1>foo</h1>\n</li>\n</ul>\n<p><a href="/u">a</a></p>\n');
      assert.strictEqual(m.parse('- [a]: /u\n"title"\nfoo\n  ===\n\n[a]'), '<ul>\n<li><h1>foo</h1>\n</li>\n</ul>\n<p><a href="/u" title="title">a</a></p>\n');
      // First-def-wins must hold even when a later list def shares the exact same href
      assert.strictEqual(m.parse('[a]: /first\n\n- [a]: /u\n"second"\n\n[a]'), '<ul>\n<li></li>\n</ul>\n<p><a href="/first">a</a></p>\n');
      assert.strictEqual(m.parse('[a]: /u\n\n- [a]: /u\n"second"\n\n[a]'), '<ul>\n<li></li>\n</ul>\n<p><a href="/u">a</a></p>\n');
      assert.strictEqual(m.parse('[a]: /u\n\n- [a]: /u\n"hi\nthere"\n\n[a]'), '<ul>\n<li></li>\n</ul>\n<p><a href="/u">a</a></p>\n');
      assert.strictEqual(m.parse('- [a]:\n/u\n  [a]: /v\n\n[a]'), '<ul>\n<li></li>\n</ul>\n<p><a href="/u">a</a></p>\n');
    }
    // GFM table after lazy def inside list item
    const gfm = new Marked(DEFAULT_GFM);
    assert.strictEqual(
      gfm.parse('- [a]:\n/u\nfoo | bar\n  - | -\n\n[a]'),
      '<ul>\n<li><table>\n<thead>\n<tr>\n<th>foo</th>\n<th>bar</th>\n</tr>\n</thead>\n</table>\n</li>\n</ul>\n<p><a href="/u">a</a></p>\n',
    );
    assert.strictEqual(
      gfm.parse('- [a]: /u\n"title"\nfoo | bar\n  - | -\n\n[a]'),
      '<ul>\n<li><table>\n<thead>\n<tr>\n<th>foo</th>\n<th>bar</th>\n</tr>\n</thead>\n</table>\n</li>\n</ul>\n<p><a href="/u" title="title">a</a></p>\n',
    );
    // Astral NCR code points with low 16 bits in 0xd800..0xdfff must decode, not become U+FFFD
    assert.strictEqual(gfm.parse('&#x1d800; &#x2d800; &#x10d800; &#xd800; &#xdfff;'), '<p>\u{1d800} \u{2d800} \u{10d800} \uFFFD \uFFFD</p>\n');
  });

  it('Audit #3 F5: skips pedantic link tails with spaces/quotes/backticks in scanLinkSpans and preserves pedantic link parity', () => {
    const ped = new Marked(PEDANTIC);
    assert.strictEqual(
      ped.parse('[a](url with spaces "`") [`x`](u)'),
      '<p><a href="url%20with%20spaces" title="`">a</a> <a href="u"><code>x</code></a></p>\n',
    );
    assert.strictEqual(
      ped.parse('[a](url with spaces "`") [`]`](/u)'),
      '<p><a href="url%20with%20spaces" title="`">a</a> <a href="/u"><code>]</code></a></p>\n',
    );
    // Unclosed pedantic `[a](` must not skip past a following real link containing code-span brackets
    assert.strictEqual(ped.parse('[a]([`]`](/u)'), '<p>[a](<a href="/u"><code>]</code></a></p>\n');
    assert.strictEqual(ped.parse('[a](foo [b `]`](/u)'), '<p>[a](foo <a href="/u">b <code>]</code></a></p>\n');
    assert.strictEqual(ped.parse('[a](foo ([b `]`](/u))'), '<p>[a](foo (<a href="/u">b <code>]</code></a>)</p>\n');
    assert.strictEqual(ped.parse('[a](foo\u2028[`]`](/u)'), '<p>[a](foo\u2028<a href="/u"><code>]</code></a></p>\n');
    // Pedantic link fast-path edge cases (escaped/balanced parens, trailing backslashes, multiline labels)
    assert.strictEqual(ped.parse('[a](foo\\))'), '<p>[a](foo))</p>\n');
    assert.strictEqual(ped.parse('[a](foo\\)bar)'), '<p>[a](foo)bar)</p>\n');
    assert.strictEqual(ped.parse('[a](foo\\\\)'), '<p><a href="foo%5C">a</a></p>\n');
    assert.strictEqual(ped.parse('[a](foo\\\\\\))'), '<p>[a](foo\\))</p>\n');
    assert.strictEqual(ped.parse('[a](foo\\(bar)'), '<p><a href="foo(bar">a</a></p>\n');
    assert.strictEqual(ped.parse('[a](foo\\\\(bar)'), '<p>[a](foo\\(bar)</p>\n');
    assert.strictEqual(ped.parse('[a](foo(bar))'), '<p>[a](foo(bar))</p>\n');
    assert.strictEqual(ped.parse('[a](foo)bar)'), '<p><a href="foo">a</a>bar)</p>\n');
    assert.strictEqual(ped.parse('[a `]` ](b)'), '<p><a href="b">a <code>]</code> </a></p>\n');
    assert.strictEqual(ped.parse('[a\nb](c)'), '<p><a href="c">a\nb</a></p>\n');
  });

  it('CommonMark §6.8: trims image alt soft-break spaces across non-pedantic presets without mutating tokens or pedantic mode', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm, brk]) {
      assert.strictEqual(m.parse('![foo \n  bar](/img)'), '<p><img src="/img" alt="foo\nbar"></p>\n');
      assert.strictEqual(m.parse('![foo\t \n\t bar](/img)'), '<p><img src="/img" alt="foo\t\nbar"></p>\n');
      assert.strictEqual(m.parse('![foo &#10; bar \n  baz](/img)'), '<p><img src="/img" alt="foo \n bar\nbaz"></p>\n');
    }
    // Pedantic preserves legacy spaces around soft line breaks in alt text
    assert.strictEqual(ped.parse('![foo \n  bar](/img)'), '<p><img src="/img" alt="foo \n  bar"></p>\n');
    assert.strictEqual(ped.parse('![foo\n\tbar](/img)'), '<p><img src="/img" alt="foo\n    bar"></p>\n');

    // Rendering must not mutate the token tree
    const tokens = gfm.lexer('![foo \n  bar](/img)');
    const snap = JSON.stringify(tokens);
    assert.strictEqual(gfm.parser(tokens), '<p><img src="/img" alt="foo\nbar"></p>\n');
    assert.strictEqual(JSON.stringify(tokens), snap);

    // Audit #1 Blocking #1: walkTokens edits to token.text must survive when token.raw has `\n` and `&#`
    const mWalk = new Marked(DEFAULT_GFM);
    mWalk.use({
      walkTokens(t) {
        if (t.type === 'text') t.text = t.text.replace('foo', 'BAR');
      },
    });
    assert.strictEqual(mWalk.parse('![foo &#65;\n  baz](/img)'), '<p><img src="/img" alt="BAR A\nbaz"></p>\n');
    assert.strictEqual(mWalk.parse('![foo &#10; \n  baz](/img)'), '<p><img src="/img" alt="BAR\n\nbaz"></p>\n');

    // Audit #1 Blocking #2: inRawBlock + failed reflink merge must keep literal `&#10;` undecoded
    assert.strictEqual(cm.parse('![<pre>[x] &#10; \n  b</pre>](/img)'), '<p><img src="/img" alt="&lt;pre&gt;[x] &#10;\nb&lt;/pre&gt;"></p>\n');
    // Split bare `&` + NCR merged token must still preserve `&#10;` surrounding spaces
    assert.strictEqual(cm.parse('![foo & b * &#10; \n  c](/img)'), '<p><img src="/img" alt="foo &amp; b * \n\nc"></p>\n');

    // Synthetic image token without `raw` on child text token must not throw
    assert.strictEqual(
      gfm.Parser.parseInline([{
        type: 'image',
        raw: '![a](/img)',
        href: '/img',
        title: null,
        text: 'a \n b',
        tokens: [{ type: 'text', raw: undefined, text: 'a \n b' }],
      }], gfm.defaults),
      '<img src="/img" alt="a \n b">',
    );
  });

  it('CommonMark §4.7: parses indented link definitions immediately after def while preserving pedantic, AST raw, and custom def overrides', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm, brk]) {
      assert.strictEqual(m.parse('[k]: /u\n    [k2]: /v\n\n[k] [k2]'), '<p><a href="/u">k</a> <a href="/v">k2</a></p>\n');
      assert.strictEqual(m.parse('[k]: /u\n\t[k2]: /v\n\n[k] [k2]'), '<p><a href="/u">k</a> <a href="/v">k2</a></p>\n');
      assert.strictEqual(m.parse('[k]: /u\n  \t[k2]: /v\n\n[k] [k2]'), '<p><a href="/u">k</a> <a href="/v">k2</a></p>\n');
    }
    // GFM table immediately after indented def
    assert.strictEqual(
      gfm.parse('[k]: /u\n    [k2]: /v\na | b\n- | -\n\n[k] [k2]'),
      '<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n</table>\n<p><a href="/u">k</a> <a href="/v">k2</a></p>\n',
    );
    // Pedantic preserves legacy indented code block behavior after def
    assert.strictEqual(ped.parse('[k]: /u\n    [k2]: /v\n\n[k] [k2]'), '<pre><code>[k2]: /v\n\n</code></pre>\n<p>[k] [k2]</p>\n');
    assert.strictEqual(ped.parse('[k]: /u\n\t[k2]: /v\n\n[k] [k2]'), '<pre><code>[k2]: /v\n\n</code></pre>\n<p>[k] [k2]</p>\n');

    // AST token.raw preserves exact leading whitespace and total input length
    const md = '[k]: /u\n    [k2]: /v\n\t[k3]: /w';
    const toks = cm.lexer(md);
    assert.strictEqual(toks.length, 3);
    assert.deepStrictEqual(toks.map(t => [t.type, t.tag, t.raw]), [
      ['def', 'k', '[k]: /u\n'],
      ['def', 'k2', '    [k2]: /v\n'],
      ['def', 'k3', '\t[k3]: /w'],
    ]);
    assert.strictEqual(toks.map(t => t.raw).join(''), md);

    // Custom tokenizer.def spy returning false preserves unmodified 1-3 space src and stock parity for 4+ spaces/tabs
    const seen = [];
    const spy = new Marked(COMMONMARK);
    spy.use({
      tokenizer: {
        def(src) {
          seen.push(src);
          return false;
        },
      },
    });
    assert.strictEqual(spy.parse('[k]: /u\n  [k2]: /v\n    [k3]: /w\n\t[k4]: /x\n\n[k] [k2] [k3] [k4]'), '<p><a href="/u">k</a> <a href="/v">k2</a> <a href="/w">k3</a> <a href="/x">k4</a></p>\n');
    assert.ok(seen.some(s => s.startsWith('  [k2]: /v')), '1-3 space def must reach custom tokenizer.def unmodified');

    // Custom tokenizer.def returning undefined suppresses indented def
    const suppress = new Marked(COMMONMARK);
    suppress.use({
      tokenizer: {
        def(src) {
          if (src.startsWith('[k2]')) return undefined;
          return false;
        },
      },
    });
    assert.strictEqual(suppress.parse('[k]: /u\n    [k2]: /v\n\n[k] [k2]'), '<p>    [k2]: /v</p>\n<p><a href="/u">k</a> [k2]</p>\n');

    // Custom rules.block.def override is not altered by stock indented-def stripping
    const lx = new Lexer(COMMONMARK);
    const origDef = lx.options.tokenizer.rules.block.def;
    lx.options.tokenizer.rules = {
      ...lx.options.tokenizer.rules,
      block: { ...lx.options.tokenizer.rules.block, def: new RegExp(origDef.source) },
    };
    const customToks = lx.lex('[k]: /u\n    [k2]: /v\n\n[k] [k2]');
    assert.strictEqual(customToks[0].type, 'def');
    assert.strictEqual(customToks[1].type, 'paragraph');
    assert.strictEqual(customToks[1].text, '    [k2]: /v');
    assert.strictEqual(customToks.links.k2, undefined);

    // Frozen custom tokenizer.def return value must not throw when ws === ''
    const frozenDef = new Marked(COMMONMARK);
    frozenDef.use({
      tokenizer: {
        def(src) {
          if (src.startsWith('[frozen]: /f')) {
            return Object.freeze({ type: 'def', raw: '[frozen]: /f', tag: 'frozen', href: '/f', title: '' });
          }
          return false;
        },
      },
    });
    assert.strictEqual(frozenDef.parse('[frozen]: /f'), '');
  });

  it('CommonMark §6.2 / GFM §6.5 / #4286: iterative delimiter stack handles deep nesting, AST raw/text, GFM URL boundaries, and tokBase > 0', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    // Upstream #4286: deeply nested unmatched triple-star openers must not overflow stack or go quadratic
    const deepHtml = gfm.parse('***a '.repeat(2500) + 'a***');
    assert.ok(deepHtml.startsWith('<p>' + '***a '.repeat(2499) + '<em><strong>a a</strong></em></p>'));

    // Exact AST shape (raw, text, tokens) and unmatched delimiter text merging
    const emToks = gfm.Lexer.lexInline('***foo*** **a*b*c** ~~*x*~~ foo *bar', DEFAULT_GFM);
    assert.strictEqual(emToks[0].type, 'em');
    assert.strictEqual(emToks[0].raw, '***foo***');
    assert.strictEqual(emToks[0].text, '**foo**');
    assert.strictEqual(emToks[0].tokens[0].type, 'strong');
    assert.strictEqual(emToks[0].tokens[0].raw, '**foo**');
    assert.strictEqual(emToks[0].tokens[0].text, 'foo');
    assert.strictEqual(emToks[2].type, 'strong');
    assert.strictEqual(emToks[2].raw, '**a*b*c**');
    assert.strictEqual(emToks[2].text, 'a*b*c');
    assert.strictEqual(emToks[4].type, 'del');
    assert.strictEqual(emToks[4].raw, '~~*x*~~');
    assert.strictEqual(emToks[4].text, '*x*');
    assert.strictEqual(emToks[5].type, 'text');
    assert.strictEqual(emToks[5].raw, ' foo *bar');
    assert.strictEqual(emToks[5].text, ' foo *bar');

    // GFM email + underscore delimiter boundaries (including closed _x_ before mailto:a.b-c_d@a.b_)
    for (const m of [gfm, brk]) {
      assert.strictEqual(m.parse('__test@test.com__'), '<p><strong><a href="mailto:test@test.com">test@test.com</a></strong></p>\n');
      assert.strictEqual(m.parse('__dev+ops@sub.example.com__'), '<p><strong><a href="mailto:dev+ops@sub.example.com">dev+ops@sub.example.com</a></strong></p>\n');
      assert.strictEqual(m.parse('_x_ mailto:a.b-c_d@a.b_'), '<p><em>x</em> mailto:a.b-c_d@a.b_</p>\n');
      assert.strictEqual(m.parse('__a@b.c-__'), '<p><strong>a@b.c-</strong></p>\n');
      assert.strictEqual(m.parse('_a@b.c_d_'), '<p><em><a href="mailto:a@b.c_d">a@b.c_d</a></em></p>\n');
      assert.strictEqual(m.parse('__a@b.c__中'), '<p>__a@b.c__中</p>\n');
      assert.strictEqual(m.parse('__a@b.c__.'), '<p><strong><a href="mailto:a@b.c">a@b.c</a></strong>.</p>\n');
      assert.strictEqual(m.parse('__a@b.c__😀'), '<p><strong><a href="mailto:a@b.c">a@b.c</a></strong>😀</p>\n');
      assert.strictEqual(m.parse('(see **https://example.com**)'), '<p>(see <strong><a href="https://example.com">https://example.com</a></strong>)</p>\n');
      // Audit #4 Finding #3: emphasized GFM URLs/emails before CJK, punctuation, brackets, and Rule 9/10
      assert.strictEqual(m.parse('**https://example.com**を参照'), '<p><strong><a href="https://example.com">https://example.com</a></strong>を参照</p>\n');
      assert.strictEqual(m.parse('**https://example.com**—see'), '<p><strong><a href="https://example.com">https://example.com</a></strong>—see</p>\n');
      assert.strictEqual(m.parse('[*https://example.com*]'), '<p>[<em><a href="https://example.com">https://example.com</a></em>]</p>\n');
      assert.strictEqual(m.parse('[_www.example.com_]'), '<p>[<em><a href="http://www.example.com">www.example.com</a></em>]</p>\n');
      assert.strictEqual(m.parse('~~https://example.com~~を参照'), '<p><del><a href="https://example.com">https://example.com</a></del>を参照</p>\n');
      assert.strictEqual(m.parse('_a !__! b@c.d_'), '<p><em>a !__! <a href="mailto:b@c.d">b@c.d</a></em></p>\n');
      assert.strictEqual(m.parse('https://example.com/a*b*c'), '<p><a href="https://example.com/a*b*c">https://example.com/a*b*c</a></p>\n');
      assert.strictEqual(m.parse('**https://example.com/a*b**'), '<p><strong><a href="https://example.com/a*b">https://example.com/a*b</a></strong></p>\n');
      assert.strictEqual(m.parse('*a*b* https://example.com/x*y*'), '<p><em>a</em>b* <a href="https://example.com/x*y">https://example.com/x*y</a>*</p>\n');
      assert.strictEqual(m.parse('__mailto:a.b-c_d@a.b__'), '<p><strong><a href="mailto:a.b-c_d@a.b">mailto:a.b-c_d@a.b</a></strong></p>\n');
    }

    // Audit #4 Finding #3b: hooks.emStrongMask masking `_` must prevent URL clipping
    const katex = new Marked({
      ...DEFAULT_GFM,
      hooks: { emStrongMask(s) { return s.replace(/\$[^$]+\$/g, (m) => 'a'.repeat(m.length)); } },
    });
    assert.strictEqual(katex.parse('_em $a@b.c_$ end_'), '<p><em>em $a@b.c_$ end</em></p>\n');

    // inRawBlock preserves escaped: true across unmatched delimiters
    assert.strictEqual(cm.parse('x <pre>foo *&#10;</pre>'), '<p>x <pre>foo *&#10;</pre></p>\n');
    assert.strictEqual(cm.parse('x <pre>foo *bar* &#10;</pre>'), '<p>x <pre>foo <em>bar</em> &#10;</pre></p>\n');

    // inlineTokens with pre-populated tokens array (tokBase > 0)
    const lx = new Lexer(COMMONMARK);
    const seed = [{ type: 'codespan', raw: '`k`', text: 'k' }];
    lx.inlineTokens(' *a* **b**', seed);
    assert.strictEqual(seed.length, 5);
    assert.strictEqual(seed[0].type, 'codespan');
    assert.strictEqual(seed[2].type, 'em');
    assert.strictEqual(seed[4].type, 'strong');

    // Pedantic isolation preserves legacy fallback emphasis semantics
    assert.strictEqual(
      ped.parse('日本語***``*lit* papa ```val```***'),
      '<p>日本語**<em>``</em>lit* papa <code>val</code>***</p>\n',
    );
  });

  it('CommonMark §6.7: allows trailing hard line breaks at end of link and image labels across presets and extensions', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    const brk = new Marked(GFM_BREAKS);
    const ped = new Marked(PEDANTIC);

    for (const m of [cm, gfm]) {
      assert.strictEqual(m.parse('[\\\n]()'), '<p><a href=""><br></a></p>\n');
      assert.strictEqual(m.parse('[  \n]()'), '<p><a href=""><br></a></p>\n');
      assert.strictEqual(m.parse('[foo\\\n]()'), '<p><a href="">foo<br></a></p>\n');
      assert.strictEqual(m.parse('[foo  \n]()'), '<p><a href="">foo<br></a></p>\n');
      assert.strictEqual(m.parse('[foo\\\n   ]()'), '<p><a href="">foo<br></a></p>\n');
      assert.strictEqual(m.parse('[  \n\t ]()'), '<p><a href=""><br></a></p>\n');
      assert.strictEqual(m.parse('![foo\\\n]()'), '<p><img src="" alt="foo\n"></p>\n');
      assert.strictEqual(m.parse('![foo  \n   ]()'), '<p><img src="" alt="foo\n"></p>\n');
      assert.strictEqual(m.parse('![\\\n]()'), '<p><img src="" alt="\n"></p>\n');
      assert.strictEqual(m.parse('[foo\\\n][a]\n\n[a]: /u'), '<p><a href="/u">foo<br></a></p>\n');
      assert.strictEqual(m.parse('[![a\\\n](/i)\\\n](/u)'), '<p><a href="/u"><img src="/i" alt="a\n"><br></a></p>\n');
      assert.strictEqual(m.parse('**[foo\\\n]()**'), '<p><strong><a href="">foo<br></a></strong></p>\n');
      // Controls that must NOT produce <br>
      assert.strictEqual(m.parse('[foo\\\\\n]()'), '<p><a href="">foo\\\n</a></p>\n');
      assert.strictEqual(m.parse('[foo&#92;\n]()'), '<p><a href="">foo\\\n</a></p>\n');
      assert.strictEqual(m.parse('[foo\n]()'), '<p><a href="">foo\n</a></p>\n');
      assert.strictEqual(m.parse('[foo \n]()'), '<p><a href="">foo \n</a></p>\n');
      assert.strictEqual(m.parse('foo\\\n'), '<p>foo\\</p>\n');
      assert.strictEqual(m.parse('foo  \n'), '<p>foo  </p>\n');
      assert.strictEqual(m.parse('<a href="/u">foo\\\n'), '<p><a href="/u">foo\\</p>\n');
      // Link-inside-link abort must restore label-break state cleanly
      assert.strictEqual(m.parse('[[a](b)](c) foo\\\n'), '<p>[<a href="b">a</a>](c) foo\\</p>\n');
    }

    // breaks: true allows bare/single-space trailing newline inside labels, not at paragraph end
    assert.strictEqual(brk.parse('[foo\n]()'), '<p><a href="">foo<br></a></p>\n');
    assert.strictEqual(brk.parse('[foo \n]()'), '<p><a href="">foo<br></a></p>\n');
    assert.strictEqual(brk.parse('[foo\\\\\n]()'), '<p><a href="">foo\\<br></a></p>\n');
    assert.strictEqual(brk.parse('![foo\n]()'), '<p><img src="" alt="foo\n"></p>\n');
    assert.strictEqual(brk.parse('foo\n'), '<p>foo</p>\n');

    // Pedantic isolation
    assert.strictEqual(ped.parse('[foo  \n]()'), '<p><a href="">foo  \n</a></p>\n');
    assert.strictEqual(ped.parse('[foo\\\n]()'), '<p><a href="">foo\\\n</a></p>\n');

    // Custom tokenizer.br override is never bypassed
    let customBrCalls = 0;
    const customBrTok = new Marked(DEFAULT_GFM);
    customBrTok.use({
      tokenizer: {
        br(s) {
          customBrCalls++;
          const m = /^!\n/.exec(s);
          if (m) return { type: 'br', raw: m[0] };
        },
      },
    });
    assert.strictEqual(customBrTok.parse('[foo!\n]()'), '<p><a href="">foo<br></a></p>\n');
    assert.strictEqual(customBrTok.parse('[foo\\\n]()'), '<p><a href="">foo\\\n</a></p>\n');
    assert.ok(customBrCalls > 0);

    // Custom rules.inline.br override is never bypassed (clone rules so shared presets stay clean)
    const lx = new Lexer(DEFAULT_GFM);
    lx.tokenizer.rules = { ...lx.tokenizer.rules, inline: { ...lx.tokenizer.rules.inline, br: /^###\n/ } };
    assert.strictEqual(lx.inlineTokens('[foo\\\n]()')[0].tokens.some(t => t.type === 'br'), false);

    // Inline extension compatibility + exception restores st._b
    const withExt = new Marked(DEFAULT_GFM);
    withExt.use({
      extensions: [{
        name: 'boom',
        level: 'inline',
        start(s) { return s.indexOf('@@'); },
        tokenizer(s) {
          if (s.startsWith('@@BOOM')) throw new Error('boom');
        },
      }],
    });
    assert.strictEqual(withExt.parse('[*foo*\\\n]()'), '<p><a href=""><em>foo</em><br></a></p>\n');
    assert.strictEqual(withExt.parse('[*foo\\\n*]()'), '<p><a href="">*foo<br>*</a></p>\n');
    assert.strictEqual(withExt.parse('[foo\\\n]()'), '<p><a href="">foo<br></a></p>\n');
    assert.throws(() => withExt.parse('[@@BOOM]()'), /boom/);
    assert.strictEqual(withExt.parse('foo\\\n'), '<p>foo\\</p>\n');
  });

  it('Issue #1471: parses and renders deeply nested lists and inline spans iteratively without breaking extensions', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const ped = new Marked(PEDANTIC);

    // Deeply nested lists (2500 levels; previously RangeError: Maximum call stack size exceeded)
    const D = 2500;
    assert.strictEqual(
      gfm.parse('- '.repeat(D) + 'a'),
      '<ul>\n<li>'.repeat(D) + 'a' + '</li>\n</ul>\n'.repeat(D),
    );
    assert.strictEqual(
      gfm.parse('- '.repeat(D) + 'a\nb'),
      '<ul>\n<li>'.repeat(D) + 'a\nb' + '</li>\n</ul>\n'.repeat(D),
    );
    assert.strictEqual(
      gfm.parse('1. '.repeat(D) + 'a'),
      '<ol>\n<li>'.repeat(D) + 'a' + '</li>\n</ol>\n'.repeat(D),
    );
    assert.strictEqual(
      gfm.parse('- '.repeat(D - 1) + '- [x] a'),
      '<ul>\n<li>'.repeat(D) + '<input checked="" disabled="" type="checkbox"> a' + '</li>\n</ul>\n'.repeat(D),
    );
    assert.strictEqual(
      ped.parse('- '.repeat(D) + 'a\nb'),
      '<ul>\n<li>'.repeat(D) + 'a\nb' + '</li>\n</ul>\n'.repeat(D),
    );

    // Deeply nested emphasis/strong/del rendered iteratively by Parser without stack overflow
    const E = 3000;
    assert.strictEqual(
      gfm.parse('*a '.repeat(E) + 'b' + ' c*'.repeat(E)),
      '<p>' + '<em>a '.repeat(E) + 'b' + ' c</em>'.repeat(E) + '</p>\n',
    );
    assert.strictEqual(
      gfm.parse('**a '.repeat(E) + 'b' + ' c**'.repeat(E)),
      '<p>' + '<strong>a '.repeat(E) + 'b' + ' c</strong>'.repeat(E) + '</p>\n',
    );
    assert.strictEqual(
      gfm.parse('~~a '.repeat(E) + 'b' + ' c~~'.repeat(E)),
      '<p>' + '<del>a '.repeat(E) + 'b' + ' c</del>'.repeat(E) + '</p>\n',
    );

    // Audit #6 Finding #1: lazy text appended after nested list's link reference definition trims trailing spaces
    assert.strictEqual(gfm.parse('- - [k]: /u\nb   '), '<ul>\n<li><ul>\n<li>b</li>\n</ul>\n</li>\n</ul>\n');
    assert.strictEqual(
      gfm.parse('- - [k]: /u\nb   \n\n[k]'),
      '<ul>\n<li><ul>\n<li>b</li>\n</ul>\n</li>\n</ul>\n<p><a href="/u">k</a></p>\n',
    );
    assert.strictEqual(
      gfm.parse('- - > [k]: /u\nb   '),
      '<ul>\n<li><ul>\n<li><blockquote>\n<p>b</p>\n</blockquote>\n</li>\n</ul>\n</li>\n</ul>\n',
    );

    // Link definitions inside deferred list items resolve in document order for resumed sibling blocks
    assert.strictEqual(
      gfm.parse('- [a]: /1\n- [a]: /2\n\n[a]'),
      '<ul>\n<li></li>\n<li></li>\n</ul>\n<p><a href="/1">a</a></p>\n',
    );
    assert.strictEqual(
      gfm.parse('- - [b]: /nested\n\n[b]'),
      '<ul>\n<li><ul>\n<li></li>\n</ul>\n</li>\n</ul>\n<p><a href="/nested">b</a></p>\n',
    );

    // Standalone tokenizer.list() returns fully populated item.tokens synchronously
    const lx = new Lexer(DEFAULT_GFM);
    const listTok = lx.tokenizer.list('- a\n  - [x] b');
    assert.strictEqual(listTok?.type, 'list');
    assert.strictEqual(listTok.items[0].tokens.length, 2);
    assert.strictEqual(listTok.items[0].tokens[1].type, 'list');
    assert.strictEqual(listTok.items[0].tokens[1].items[0].checked, true);

    // Block extension calling stock tokenizer.list() during active blockTokens gets populated item.tokens synchronously
    const extList = new Marked(DEFAULT_GFM);
    let innerCount = -1;
    extList.use({
      extensions: [{
        name: 'wrapList',
        level: 'block',
        start(s) { return s.indexOf('@@'); },
        tokenizer(s) {
          if (s.startsWith('@@\n')) {
            const sub = this.lexer.tokenizer.list('- x\n  - y');
            innerCount = sub?.items?.[0]?.tokens?.length ?? 0;
            return { type: 'wrapList', raw: '@@\n', tokens: sub ? [sub] : [] };
          }
        },
        renderer(t) { return this.parser.parse(t.tokens); },
      }],
    });
    assert.strictEqual(extList.parse('@@\n'), '<ul>\n<li>x<ul>\n<li>y</li>\n</ul>\n</li>\n</ul>\n');
    assert.strictEqual(innerCount, 2);

    // Exception inside deferred list item restores lexer._bf and state cleanly
    const boomList = new Marked(DEFAULT_GFM);
    boomList.use({
      extensions: [{
        name: 'boomBlock',
        level: 'block',
        start(s) { return s.indexOf('BOOM'); },
        tokenizer(s) { if (s.startsWith('BOOM')) throw new Error('list-boom'); },
      }],
    });
    assert.throws(() => boomList.parse('- a\n  - BOOM'), /list-boom/);
    assert.strictEqual(boomList.parse('- ok\n\npara'), '<ul>\n<li>ok</li>\n</ul>\n<p>para</p>\n');

    // Custom Renderer overrides & Parser.parse / parseInline overrides are never bypassed by iterative Parser
    const customRend = new Marked(DEFAULT_GFM);
    customRend.use({
      renderer: {
        listitem(item) { return `<li class="c">${this.parser.parse(item.tokens)}</li>\n`; },
        em(tok) { return `<i class="c">${this.parser.parseInline(tok.tokens)}</i>`; },
        strong(tok) { return `<b class="c">${this.parser.parseInline(tok.tokens)}</b>`; },
        del(tok) { return `<s class="c">${this.parser.parseInline(tok.tokens)}</s>`; },
        blockquote(tok) { return `<bq>${this.parser.parse(tok.tokens)}</bq>`; },
      },
    });
    assert.strictEqual(
      customRend.parse('> - *a* **b** ~~c~~'),
      '<bq><ul>\n<li class="c"><i class="c">a</i> <b class="c">b</b> <s class="c">c</s></li>\n</ul>\n</bq>',
    );

    // Custom parser.parse / parser.parseInline spies are invoked for nested containers
    let parseCalls = 0, inlineCalls = 0;
    const spiedParser = new Parser(DEFAULT_GFM);
    const origParse = spiedParser.parse.bind(spiedParser);
    const origParseInline = spiedParser.parseInline.bind(spiedParser);
    spiedParser.parse = (toks) => { parseCalls++; return origParse(toks); };
    spiedParser.parseInline = (toks, r) => { inlineCalls++; return origParseInline(toks, r); };
    const spiedOut = spiedParser.parse(Lexer.lex('> - *a* **b**', DEFAULT_GFM));
    assert.strictEqual(spiedOut, '<blockquote>\n<ul>\n<li><em>a</em> <strong>b</strong></li>\n</ul>\n</blockquote>\n');
    assert.ok(parseCalls >= 3, `expected nested parser.parse calls, got ${parseCalls}`);
    assert.ok(inlineCalls >= 3, `expected nested parser.parseInline calls, got ${inlineCalls}`);
  });

  it('Issue #1462: parses deeply nested blockquotes and alternating blockquote-lists iteratively', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const ped = new Marked(PEDANTIC);

    // Deeply nested blockquotes (2500 levels; previously RangeError: Maximum call stack size exceeded)
    const D = 2500;
    assert.strictEqual(
      gfm.parse('>'.repeat(D) + 'a'),
      '<blockquote>\n'.repeat(D) + '<p>a</p>\n' + '</blockquote>\n'.repeat(D),
    );
    assert.strictEqual(
      gfm.parse('> '.repeat(D) + 'a'),
      '<blockquote>\n'.repeat(D) + '<p>a</p>\n' + '</blockquote>\n'.repeat(D),
    );
    assert.strictEqual(
      gfm.parse('> '.repeat(D) + 'a\nb'),
      '<blockquote>\n'.repeat(D) + '<p>a\nb</p>\n' + '</blockquote>\n'.repeat(D),
    );
    assert.strictEqual(
      ped.parse('> '.repeat(D) + 'a\nb'),
      '<blockquote>\n'.repeat(D) + '<p>a\nb</p>\n' + '</blockquote>\n'.repeat(D),
    );
    // Pedantic mode strips space-only lines exposed after stripping blockquote markers
    assert.strictEqual(ped.parse('>   '), '<blockquote>\n</blockquote>\n');
    assert.strictEqual(ped.parse('>   \n> a'), '<blockquote>\n<p>a</p>\n</blockquote>\n');

    // Deep alternating blockquote + list (1500 pairs = 3000 nested containers) + lazy continuations
    const P = 1500;
    assert.strictEqual(
      gfm.parse('> - '.repeat(P) + 'a'),
      '<blockquote>\n<ul>\n<li>'.repeat(P) + 'a' + '</li>\n</ul>\n</blockquote>\n'.repeat(P),
    );
    assert.strictEqual(
      gfm.parse('> - '.repeat(P) + 'a\nb'),
      '<blockquote>\n<ul>\n<li>'.repeat(P) + 'a\nb' + '</li>\n</ul>\n</blockquote>\n'.repeat(P),
    );
    assert.strictEqual(
      gfm.parse('- > '.repeat(P) + 'a\nb'),
      '<ul>\n<li><blockquote>\n'.repeat(P) + '<p>a\nb</p>\n' + '</blockquote>\n</li>\n</ul>\n'.repeat(P),
    );

    // Multi-level quoted continuation after lazy line preserves exact blockquote nesting & AST structure
    assert.strictEqual(
      gfm.parse('> > > a\nb\n> > # h'),
      '<blockquote>\n<blockquote>\n<blockquote>\n<p>a\nb</p>\n</blockquote>\n<h1>h</h1>\n</blockquote>\n</blockquote>\n',
    );
    assert.strictEqual(Lexer.lex('> > > a\nb\n> > # h', DEFAULT_GFM)[0].tokens.length, 1);
    assert.strictEqual(
      gfm.parse('> > > > a\nb\n> > > # h'),
      '<blockquote>\n<blockquote>\n<blockquote>\n<blockquote>\n<p>a\nb</p>\n</blockquote>\n<h1>h</h1>\n</blockquote>\n</blockquote>\n</blockquote>\n',
    );
    assert.strictEqual(
      gfm.parse('> > > > a\nb\n> > # h'),
      '<blockquote>\n<blockquote>\n<blockquote>\n<blockquote>\n<p>a\nb</p>\n</blockquote>\n</blockquote>\n<h1>h</h1>\n</blockquote>\n</blockquote>\n',
    );

    // Multi-line link definitions inside deferred nested blockquotes & blockquote-lists resolve cleanly
    assert.strictEqual(gfm.parse('> > [k]: /u\n> > "t"\n\n[k]'), '<blockquote>\n<blockquote>\n</blockquote>\n</blockquote>\n<p><a href="/u" title="t">k</a></p>\n');
    assert.strictEqual(gfm.parse('> - [k]: /u\n>   "t"\n\n[k]'), '<blockquote>\n<ul>\n<li></li>\n</ul>\n</blockquote>\n<p><a href="/u" title="t">k</a></p>\n');
    assert.strictEqual(gfm.parse('> - > [k]: /u\n>   > "t"\n\n[k]'), '<blockquote>\n<ul>\n<li><blockquote>\n</blockquote>\n</li>\n</ul>\n</blockquote>\n<p><a href="/u" title="t">k</a></p>\n');
    assert.strictEqual(gfm.parse('> - > [k]: /u\n> "t"\n\n[k]'), '<blockquote>\n<ul>\n<li><blockquote>\n</blockquote>\n</li>\n</ul>\n</blockquote>\n<p><a href="/u" title="t">k</a></p>\n');
    assert.strictEqual(gfm.parse('> > > [k]: /u\n"t"\n\n[k]'), '<blockquote>\n<blockquote>\n<blockquote>\n</blockquote>\n</blockquote>\n</blockquote>\n<p><a href="/u" title="t">k</a></p>\n');

    // Trailing space trimming in list-blockquote-list combinations
    assert.strictEqual(gfm.parse('- > a   '), '<ul>\n<li><blockquote>\n<p>a</p>\n</blockquote>\n</li>\n</ul>\n');
    assert.strictEqual(gfm.parse('- > - a   '), '<ul>\n<li><blockquote>\n<ul>\n<li>a</li>\n</ul>\n</blockquote>\n</li>\n</ul>\n');
    assert.strictEqual(gfm.parse('- > - [k]: /u\nb   '), '<ul>\n<li><blockquote>\n<ul>\n<li>b</li>\n</ul>\n</blockquote>\n</li>\n</ul>\n');

    // Standalone tokenizer.blockquote() returns populated nested tokens synchronously
    const lx = new Lexer(DEFAULT_GFM);
    const bqTok = lx.tokenizer.blockquote('> a\n> > b');
    assert.strictEqual(bqTok?.type, 'blockquote');
    assert.strictEqual(bqTok.tokens.length, 2);
    assert.strictEqual(bqTok.tokens[1].type, 'blockquote');
    assert.strictEqual(bqTok.tokens[1].tokens[0].type, 'paragraph');

    // Block extension calling stock tokenizer.blockquote() during active blockTokens gets populated tokens synchronously
    const extBq = new Marked(DEFAULT_GFM);
    let innerToks = -1;
    extBq.use({
      extensions: [{
        name: 'wrapBq',
        level: 'block',
        start(s) { return s.indexOf('@@'); },
        tokenizer(s) {
          if (s.startsWith('@@\n')) {
            const sub = this.lexer.tokenizer.blockquote('> x\n> > y');
            innerToks = sub?.tokens?.length ?? 0;
            return { type: 'wrapBq', raw: '@@\n', tokens: sub ? [sub] : [] };
          }
        },
        renderer(t) { return this.parser.parse(t.tokens); },
      }],
    });
    assert.strictEqual(extBq.parse('@@\n'), '<blockquote>\n<p>x</p>\n<blockquote>\n<p>y</p>\n</blockquote>\n</blockquote>\n');
    assert.strictEqual(innerToks, 2);

    // Exception inside deferred blockquote restores state cleanly
    const boomBq = new Marked(DEFAULT_GFM);
    boomBq.use({
      extensions: [{
        name: 'boomBqBlock',
        level: 'block',
        start(s) { return s.indexOf('BOOM'); },
        tokenizer(s) { if (s.startsWith('BOOM')) throw new Error('bq-boom'); },
      }],
    });
    assert.throws(() => boomBq.parse('> > BOOM'), /bq-boom/);
    assert.strictEqual(boomBq.parse('> ok\n\npara'), '<blockquote>\n<p>ok</p>\n</blockquote>\n<p>para</p>\n');

    // Audit #7 Finding #1: multi-chunk staircase blockquotes stay O(1) stack in both GFM and pedantic modes
    const S = 750;
    const stairLines = ['>'.repeat(S) + 'a'];
    for (let i = S - 1; i >= 0; i--) stairLines.push('>'.repeat(i) + 'b');
    const stairMd = stairLines.join('\n');
    const stairHtml = '<blockquote>\n'.repeat(S) + '<p>a' + '\nb'.repeat(S) + '</p>\n' + '</blockquote>\n'.repeat(S);
    assert.strictEqual(gfm.parse(stairMd), stairHtml);
    assert.strictEqual(ped.parse(stairMd), stairHtml);
    // Rejected lazy lines after multi-chunk blockquotes preserve exact slice & trailing blocks
    assert.strictEqual(gfm.parse('> # h\nb'), '<blockquote>\n<h1>h</h1>\n</blockquote>\n<p>b</p>\n');
    assert.strictEqual(
      gfm.parse('> > # h\n> b\nc'),
      '<blockquote>\n<blockquote>\n<h1>h</h1>\n</blockquote>\n<p>b\nc</p>\n</blockquote>\n',
    );

    // Custom lexer.blockTokens spy/override is never bypassed by deferral
    let btCalls = 0;
    const spiedLex = new Lexer(DEFAULT_GFM);
    const origBt = spiedLex.blockTokens.bind(spiedLex);
    spiedLex.blockTokens = (s, toks, c) => { btCalls++; return origBt(s, toks, c); };
    spiedLex.lex('> > - a');
    assert.ok(btCalls >= 4, `expected recursive blockTokens calls when overridden, got ${btCalls}`);
  });
});

describe('Audit remediation #1: prototype snapshots, silent container rewind, and clean lexer deferral', () => {
  it('honors prototype monkey-patching on Renderer, Parser, Lexer, and Tokenizer', () => {
    const patch = (proto, key, fn, run) => {
      const orig = proto[key];
      proto[key] = fn;
      try {
        run(orig);
      } finally {
        proto[key] = orig;
      }
    };

    patch(Renderer.prototype, 'em', function({ tokens }) {
      return `<i>${this.parser.parseInline(tokens)}</i>`;
    }, () => {
      assert.strictEqual(new Marked(DEFAULT_GFM).parse('*hi*'), '<p><i>hi</i></p>\n');
    });

    patch(Renderer.prototype, 'blockquote', function({ tokens }) {
      return `<q>${this.parser.parse(tokens)}</q>`;
    }, () => {
      assert.strictEqual(new Marked(DEFAULT_GFM).parse('> hi'), '<q><p>hi</p>\n</q>');
    });

    patch(Renderer.prototype, 'list', function(tok) {
      return `<ul class="patched">${tok.items.map(i => this.listitem(i)).join('')}</ul>`;
    }, () => {
      assert.strictEqual(new Marked(DEFAULT_GFM).parse('- a'), '<ul class="patched"><li>a</li>\n</ul>');
    });

    patch(Renderer.prototype, 'listitem', function(item) {
      return `<li class="p">${this.parser.parse(item.tokens)}</li>`;
    }, () => {
      assert.strictEqual(new Marked(DEFAULT_GFM).parse('- a'), '<ul>\n<li class="p">a</li></ul>\n');
    });

    let parseCalls = 0;
    let origParseRef;
    patch(Parser.prototype, 'parse', function(tokens) {
      parseCalls++;
      return origParseRef.call(this, tokens);
    }, (orig) => {
      origParseRef = orig;
      assert.strictEqual(new Marked(DEFAULT_GFM).parse('> > a'), '<blockquote>\n<blockquote>\n<p>a</p>\n</blockquote>\n</blockquote>\n');
      assert.ok(parseCalls >= 3, `expected patched Parser.prototype.parse calls, got ${parseCalls}`);
    });

    let parseInlineCalls = 0;
    let origParseInlineRef;
    patch(Parser.prototype, 'parseInline', function(tokens, renderer) {
      parseInlineCalls++;
      return origParseInlineRef.call(this, tokens, renderer);
    }, (orig) => {
      origParseInlineRef = orig;
      assert.strictEqual(new Marked(DEFAULT_GFM).parse('***a***'), '<p><em><strong>a</strong></em></p>\n');
      assert.ok(parseInlineCalls >= 3, `expected patched Parser.prototype.parseInline calls, got ${parseInlineCalls}`);
    });

    let btCalls = 0;
    let origBtRef;
    patch(Lexer.prototype, 'blockTokens', function(src, tokens, clipped) {
      btCalls++;
      return origBtRef.call(this, src, tokens, clipped);
    }, (orig) => {
      origBtRef = orig;
      new Lexer(DEFAULT_GFM).lex('> - a');
      assert.ok(btCalls >= 3, `expected patched Lexer.prototype.blockTokens calls, got ${btCalls}`);
    });

    let listCalls = 0;
    let origListRef;
    patch(Tokenizer.prototype, 'list', function(src) {
      listCalls++;
      return origListRef.call(this, src);
    }, (orig) => {
      origListRef = orig;
      assert.strictEqual(new Marked(DEFAULT_GFM).parse('- a\n  - b'), '<ul>\n<li>a<ul>\n<li>b</li>\n</ul>\n</li>\n</ul>\n');
      assert.ok(listCalls >= 2, `expected patched Tokenizer.prototype.list calls, got ${listCalls}`);
    });
  });

  it('preserves outer siblings under options.silent: true when unknown tokens occur inside containers', () => {
    const origErr = console.error;
    const errs = [];
    console.error = msg => errs.push(msg);
    try {
      const p = text => ({ type: 'paragraph', raw: text, text, tokens: [{ type: 'text', raw: text, text }] });
      const t = text => ({ type: 'text', raw: text, text });
      const bad = { type: 'mystery', raw: 'x' };

      // Top-level unknown token returns ''
      assert.strictEqual(Parser.parse([p('before'), bad, p('after')], { silent: true }), '');

      // Unknown token inside blockquote rewinds only that blockquote's body
      assert.strictEqual(
        Parser.parse([p('before'), { type: 'blockquote', raw: '', text: '', tokens: [p('ok'), bad, p('skip')] }, p('after')], { silent: true }),
        '<p>before</p>\n<blockquote>\n</blockquote>\n<p>after</p>\n',
      );

      // Nested blockquotes: inner error preserves outer content, outer later error rewinds outer
      assert.strictEqual(
        Parser.parse([
          { type: 'blockquote', raw: '', text: '', tokens: [p('a'), { type: 'blockquote', raw: '', text: '', tokens: [p('b'), bad] }, p('c')] },
        ], { silent: true }),
        '<blockquote>\n<p>a</p>\n<blockquote>\n</blockquote>\n<p>c</p>\n</blockquote>\n',
      );
      assert.strictEqual(
        Parser.parse([
          { type: 'blockquote', raw: '', text: '', tokens: [p('a'), { type: 'blockquote', raw: '', text: '', tokens: [p('b'), bad] }, bad] },
          p('tail'),
        ], { silent: true }),
        '<blockquote>\n</blockquote>\n<p>tail</p>\n',
      );

      // Unknown token inside one list item preserves sibling items and outer blocks
      assert.strictEqual(
        Parser.parse([
          p('before'),
          {
            type: 'list',
            raw: '',
            ordered: false,
            start: '',
            loose: false,
            items: [
              { type: 'list_item', raw: '', task: false, loose: false, text: '', tokens: [p('ok'), bad] },
              { type: 'list_item', raw: '', task: false, loose: false, text: '', tokens: [p('item2')] },
            ],
          },
          p('after'),
        ], { silent: true }),
        '<p>before</p>\n<ul>\n<li></li>\n<li><p>item2</p>\n</li>\n</ul>\n<p>after</p>\n',
      );

      // Unknown token inside inline em/strong/del preserves outer inline siblings
      assert.strictEqual(
        Parser.parseInline([t('a '), { type: 'em', raw: '', text: '', tokens: [t('in'), bad] }, t(' b')], { silent: true }),
        'a <em></em> b',
      );
      assert.strictEqual(
        Parser.parseInline([
          t('a '),
          { type: 'strong', raw: '', text: '', tokens: [t('x'), { type: 'del', raw: '', text: '', tokens: [bad] }, t('y')] },
          t(' b'),
        ], { silent: true }),
        'a <strong>x<del></del>y</strong> b',
      );
      assert.ok(errs.length >= 7);
    } finally {
      console.error = origErr;
    }
  });

  it('does not leak _bf on lexer.state or expose half-built outer containers to inner block extensions', () => {
    const lx = new Lexer(DEFAULT_GFM);
    assert.strictEqual('_bf' in lx.state, false);

    const seen = [];
    const m = new Marked(DEFAULT_GFM);
    m.use({
      extensions: [{
        name: 'probe',
        level: 'block',
        start(s) { return s.indexOf('PROBE'); },
        tokenizer(s) {
          if (s.startsWith('PROBE')) {
            seen.push({ len: this.lexer.tokens.length, hasBf: '_bf' in this.lexer.state });
            return { type: 'probe', raw: 'PROBE', text: 'PROBE' };
          }
        },
        renderer() { return '<p>PROBED</p>\n'; },
      }],
    });
    assert.strictEqual(m.parse('> PROBE\nlazy\n'), '<blockquote>\n<p>PROBED</p>\n<p>lazy</p>\n</blockquote>\n');
    assert.strictEqual(m.parse('- PROBE\n'), '<ul>\n<li><p>PROBED</p>\n</li>\n</ul>\n');
    assert.deepStrictEqual(seen, [
      { len: 0, hasBf: false },
      { len: 0, hasBf: false },
    ]);

    // Custom tokenizer.def called inside a lazy list item does not hijack list's deferral slot
    let ran = 0;
    let sideToksDuring = -1;
    let sideBq;
    const defReent = new Marked(DEFAULT_GFM);
    defReent.use({
      tokenizer: {
        def(src) {
          if (src.includes('/b') && !ran++) {
            sideBq = this.blockquote('> [x]: /hijack\n> side');
            sideToksDuring = sideBq?.tokens?.length ?? -1;
          }
          return false;
        },
      },
    });
    const reentHtml = defReent.parse('- [a]:\n/b\n\n[x]');
    assert.strictEqual(sideToksDuring, 2);
    assert.strictEqual(sideBq.tokens.length, 2);
    assert.strictEqual(reentHtml, '<ul>\n<li></li>\n</ul>\n<p><a href="/hijack">x</a></p>\n');
  });
});

describe('Audit remediation #2: iterative imageTextTokens and TextRenderer inline parsing', () => {
  it('renders deeply nested emphasis, strikethrough, codespans, escapes, and autolinks in image alt without stack overflow or token mutation', () => {
    const gfm = new Marked(DEFAULT_GFM);

    // 10,000 nested * and 5,000 nested ~~ inside image alt
    assert.strictEqual(
      gfm.parse('![' + '*'.repeat(10000) + 'a' + '*'.repeat(10000) + '](x)'),
      '<p><img src="x" alt="a"></p>\n',
    );
    assert.strictEqual(
      gfm.parse('![' + '~~a '.repeat(5000) + 'x' + ' a~~'.repeat(5000) + '](x)'),
      '<p><img src="x" alt="' + 'a '.repeat(5000) + 'x' + ' a'.repeat(5000) + '"></p>\n',
    );

    // Deeply nested image alt with codespan & autolink preserves escaping and does not mutate input tokens
    const md = '![' + '*'.repeat(4000) + '`a&b` \\* <https://x.test/?a=1&b=2>' + '*'.repeat(4000) + '](x)';
    const tokens = gfm.lexer(md);
    const snap = JSON.stringify(tokens);
    assert.strictEqual(
      gfm.parser(tokens),
      '<p><img src="x" alt="a&amp;b * https://x.test/?a=1&amp;b=2"></p>\n',
    );
    assert.strictEqual(JSON.stringify(tokens), snap);

    // Direct TextRenderer on deeply nested inline emphasis
    const trParser = new Parser(DEFAULT_GFM);
    const deepInline = gfm.lexer('*'.repeat(10000) + 'z' + '*'.repeat(10000))[0].tokens;
    assert.strictEqual(trParser.parseInline(deepInline, trParser.textRenderer), 'z');

    // TextRenderer used as main renderer
    const asMain = new Parser({ ...DEFAULT_GFM, renderer: new TextRenderer() });
    assert.strictEqual(asMain.parseInline(deepInline), 'z');
  });

  it('honors TextRenderer.prototype monkey-patching and silent: true container rewind', () => {
    const origEm = TextRenderer.prototype.em;
    TextRenderer.prototype.em = function({ tokens }) {
      return `[${this.parser.parseInline(tokens, this)}]`;
    };
    try {
      assert.strictEqual(new Marked(DEFAULT_GFM).parse('![*hi*](x)'), '<p><img src="x" alt="[hi]"></p>\n');
    } finally {
      TextRenderer.prototype.em = origEm;
    }

    const origErr = console.error;
    const errs = [];
    console.error = msg => errs.push(msg);
    try {
      const p = new Parser({ silent: true });
      const t = text => ({ type: 'text', raw: text, text });
      const bad = { type: 'mystery', raw: 'x' };
      assert.strictEqual(
        p.parseInline([t('before '), { type: 'em', raw: '', text: '', tokens: [t('in'), bad] }, t(' after')], p.textRenderer),
        'before  after',
      );
      assert.strictEqual(errs.length, 1);
    } finally {
      console.error = origErr;
    }
  });
});

describe('Audit remediation #3: iterative walkTokens on deeply nested ASTs', () => {
  it('walks 3000-deep lists, 3000-deep blockquotes, and 10000-deep emphasis in exact DFS pre-order without stack overflow', async() => {
    const gfm = new Marked(DEFAULT_GFM);

    const listTokens = gfm.lexer('- '.repeat(3000) + 'leaf');
    let listCount = 0;
    let lastLeaf = '';
    gfm.walkTokens(listTokens, (tok) => {
      if (tok.type === 'list') listCount++;
      if (tok.type === 'text' && !tok.tokens) lastLeaf = tok.text;
    });
    assert.strictEqual(listCount, 3000);
    assert.strictEqual(lastLeaf, 'leaf');

    const bqTokens = gfm.lexer('> '.repeat(3000) + 'deep');
    let bqCount = 0;
    gfm.walkTokens(bqTokens, (tok) => { if (tok.type === 'blockquote') bqCount++; });
    assert.strictEqual(bqCount, 3000);

    const emTokens = gfm.lexer('*'.repeat(10000) + 'core' + '*'.repeat(10000));
    let emStrongCount = 0;
    let seenCore = false;
    gfm.walkTokens(emTokens, (tok) => {
      if (tok.type === 'strong' || tok.type === 'em') emStrongCount++;
      if (tok.type === 'text' && tok.text === 'core') seenCore = true;
    });
    assert.strictEqual(emStrongCount, 5000);
    assert.strictEqual(seenCore, true);

    // Async walkTokens + parse on deeply nested blockquote
    let asyncLeaves = 0;
    const asyncHtml = await new Marked({
      ...DEFAULT_GFM,
      async: true,
      async walkTokens(tok) {
        if (tok.type === 'text' && tok.text === 'deep') {
          await Promise.resolve();
          tok.text = 'DEEP';
          asyncLeaves++;
        }
      },
    }).parse('> '.repeat(2500) + 'deep');
    assert.strictEqual(asyncLeaves, 1);
    assert.ok(asyncHtml.includes('<p>DEEP</p>'));

    // Prototype monkey-patching of Marked.prototype.walkTokens is never bypassed
    let walkCalls = 0;
    const origWalk = Marked.prototype.walkTokens;
    Marked.prototype.walkTokens = function(ts, cb) {
      walkCalls++;
      return origWalk.call(this, ts, cb);
    };
    try {
      const m = new Marked(DEFAULT_GFM);
      m.walkTokens(m.lexer('> - *hi*'), () => {});
      assert.ok(walkCalls >= 5, `expected patched Marked.prototype.walkTokens calls, got ${walkCalls}`);
    } finally {
      Marked.prototype.walkTokens = origWalk;
    }
  });
});

describe('Audit remediation #4: iterative nested multi-chunk blockquotes and O(1)-lookup #continueChild', () => {
  it('parses deeply nested multi-chunk blockquotes iteratively in GFM and pedantic modes without stack overflow', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const ped = new Marked(PEDANTIC);

    const N = 850;
    const lines = [];
    for (let i = 1; i <= N; i++) {
      lines.push('> '.repeat(i) + 'a');
      lines.push('> '.repeat(i - 1) + 'lazy');
    }
    const md = lines.join('\n');
    const expected = '<blockquote>\n<p>a\nlazy</p>\n'.repeat(N) + '</blockquote>\n'.repeat(N);
    assert.strictEqual(gfm.parse(md), expected);
    assert.strictEqual(ped.parse(md), expected);

    // Multi-chunk blockquote with list absorption, list merging, and split link defs
    assert.strictEqual(
      gfm.parse('> - a\nlazy\n>   more\n> - b'),
      '<blockquote>\n<ul>\n<li>a\nlazy\nmore</li>\n<li>b</li>\n</ul>\n</blockquote>\n',
    );
    assert.strictEqual(
      gfm.parse('> [k]: /u\n"t"\n> [k]'),
      '<blockquote>\n<p><a href="/u" title="t">k</a></p>\n</blockquote>\n',
    );

    // Unwind-reenter descending staircase stays fast via cached quote offsets (no O(N^3) rescan)
    const M = 400;
    const uLines = [];
    for (let i = 1; i <= M; i++) uLines.push('> '.repeat(i) + 'a');
    uLines.push('lazy');
    for (let i = M - 1; i >= 1; i--) {
      uLines.push('> '.repeat(i) + 'b');
      uLines.push('> '.repeat(i - 1) + 'lazy2');
    }
    const t0 = performance.now();
    const uHtml = gfm.parse(uLines.join('\n'));
    const dt = performance.now() - t0;
    assert.strictEqual(
      uHtml,
      '<blockquote>\n<p>a</p>\n'.repeat(M - 1)
        + '<blockquote>\n<p>a\nlazy' + '\nb\nlazy2'.repeat(M - 1) + '</p>\n'
        + '</blockquote>\n'.repeat(M),
    );
    assert.ok(dt < 1000, `expected unwind-reenter M=${M} < 1000ms, got ${dt.toFixed(1)}ms`);
  });
});

describe('Audit remediation #5: iterative nested lazy list lexing', () => {
  it('parses deeply nested lazy lists, mixed lazy/non-lazy task lists, and lazy list-in-blockquote without stack overflow', () => {
    const gfm = new Marked(DEFAULT_GFM);

    // 850-deep nested lazy lists (previously crashed with RangeError at N=800)
    const N = 850;
    const lines = [];
    for (let i = 0; i < N; i++) {
      lines.push('  '.repeat(i) + '- a');
      lines.push('  '.repeat(i) + 'lazy');
    }
    assert.strictEqual(
      gfm.parse(lines.join('\n')),
      '<ul>\n<li>a\nlazy'.repeat(N) + '</li>\n</ul>\n'.repeat(N),
    );

    // Mixed non-lazy + lazy task items + trailing non-lazy item preserve exact checkboxes and link-def order
    assert.strictEqual(
      gfm.parse('- [x] first\n- [ ] second\nlazy\n\n  more\n- [x] third\n- [k]: /first\n- [k]: /second\nlazy2\n\n[k]'),
      '<ul>\n<li><p><input checked="" disabled="" type="checkbox"> first</p>\n</li>\n<li><p><input disabled="" type="checkbox"> second\nlazy</p>\n<p>more</p>\n</li>\n<li><p><input checked="" disabled="" type="checkbox"> third</p>\n</li>\n<li></li>\n<li><p>lazy2</p>\n</li>\n</ul>\n<p><a href="/first">k</a></p>\n',
    );

    // Lazy list nested inside a blockquote (inBlockquote=true preserved across deferred continuations)
    assert.strictEqual(
      gfm.parse('> - a\n> lazy\n>   - b\n>   lazy2'),
      '<blockquote>\n<ul>\n<li>a\nlazy<ul>\n<li>b\nlazy2</li>\n</ul>\n</li>\n</ul>\n</blockquote>\n',
    );
  });
});

describe('Audit remediation #6: iterative pedantic and inline-extension emphasis/del via inlineTokens worklist', () => {
  it('parses deeply nested pedantic and inline-extension emphasis/strikethrough without stack overflow', () => {
    const ped = new Marked(PEDANTIC);
    const ext = new Marked({
      ...DEFAULT_GFM,
      extensions: [{
        name: 'noopInline',
        level: 'inline',
        start() { return -1; },
        tokenizer() { return undefined; },
      }],
    });

    // 5,000-deep * and _ in pedantic mode (previously crashed with RangeError at N=2000)
    assert.strictEqual(
      ped.parse('*'.repeat(5000) + 'a' + '*'.repeat(5000)),
      '<p>' + '<strong>'.repeat(2500) + 'a' + '</strong>'.repeat(2500) + '</p>\n',
    );
    assert.strictEqual(
      ped.parse('_'.repeat(5000) + 'a' + '_'.repeat(5000)),
      '<p>' + '<strong>'.repeat(2500) + 'a' + '</strong>'.repeat(2500) + '</p>\n',
    );

    // 5,000-deep * and 3,000-deep ~~ with active inline extension (previously crashed at N=2000)
    assert.strictEqual(
      ext.parse('*'.repeat(5000) + 'a' + '*'.repeat(5000)),
      '<p>' + '<strong>'.repeat(2500) + 'a' + '</strong>'.repeat(2500) + '</p>\n',
    );
    assert.strictEqual(
      ext.parse('~~a '.repeat(3000) + 'x' + ' a~~'.repeat(3000)),
      '<p>' + '<del>a '.repeat(3000) + 'x' + ' a</del>'.repeat(3000) + '</p>\n',
    );

    // GFM URL boundary clipping inside emphasis works even with active inline extensions
    assert.strictEqual(ext.parse('*https://example.com*'), '<p><em><a href="https://example.com">https://example.com</a></em></p>\n');

    // Pedantic parity (including Rule 9/10 dual openers, openerCanClose=false, and punctuation)
    assert.strictEqual(ped.parse('foo_bar_baz'), '<p>foo_bar_baz</p>\n');
    assert.strictEqual(ped.parse('__foo_bar_baz__'), '<p><strong>foo_bar_baz</strong></p>\n');
    assert.strictEqual(ped.parse('**a*b**'), '<p><strong>a*b</strong></p>\n');
    assert.strictEqual(ped.parse('*a**b*'), '<p><em>a**b</em></p>\n');
    assert.strictEqual(ped.parse('-**a*'), '<p>-*<em>a</em></p>\n');
    assert.strictEqual(ped.parse('(__a_)'), '<p>(_<em>a</em>)</p>\n');
    assert.strictEqual(ped.parse('a**b*'), '<p>a*<em>b</em></p>\n');
    assert.strictEqual(ped.parse('(**a*)'), '<p>(*<em>a</em>)</p>\n');
    assert.strictEqual(ped.parse('1**a*'), '<p>1*<em>a</em></p>\n');
    assert.strictEqual(ped.parse('!_(__'), '<p>!<em>(</em>_</p>\n');
    assert.strictEqual(ped.parse('-****!**'), '<p>-**<strong>!</strong></p>\n');
    assert.strictEqual(ped.parse('\\***a*'), '<p>**<em>a</em></p>\n');
    assert.strictEqual(ped.parse('aa**"A"**bb'), '<p>aa<strong>&quot;A&quot;</strong>bb</p>\n');
    assert.strictEqual(ped.parse('aa**”A”**bb'), '<p>aa**”A”**bb</p>\n');

    // Inline extensions see genuine 'text' tokens (never internal 'delim') and safely mutate tokens
    const seenTypes = [];
    const inspectExt = new Marked({
      ...DEFAULT_GFM,
      extensions: [{
        name: 'at',
        level: 'inline',
        start: s => s.indexOf('@'),
        tokenizer(src, tokens) {
          if (src[0] === '@') {
            seenTypes.push(...tokens.map(t => t.type));
            return { type: 'at', raw: '@', text: 'AT' };
          }
        },
        renderer: () => '<at/>',
      }],
    });
    assert.strictEqual(inspectExt.parse('*@*'), '<p><em><at/></em></p>\n');
    assert.deepStrictEqual(seenTypes, []);

    const popExt = new Marked({
      ...DEFAULT_GFM,
      extensions: [{
        name: 'popPrev',
        level: 'inline',
        start: s => s.indexOf('!'),
        tokenizer(src, tokens) {
          if (src[0] === '!') {
            tokens.pop();
            return { type: 'popPrev', raw: '!', text: 'POP' };
          }
        },
        renderer: () => '<pop/>',
      }],
    });
    assert.strictEqual(popExt.parse('*!*'), '<p><em><pop/></em></p>\n');
    assert.strictEqual(popExt.parse('*a!*'), '<p><em><pop/></em></p>\n');
    assert.strictEqual(popExt.parse('*a!!*'), '<p><em><pop/></em></p>\n');

    // Replacing tokens[0] in an inline extension never gets mutated in place
    const customTok = { type: 'custom', raw: 'HELLO' };
    const repExt = new Marked({
      ...DEFAULT_GFM,
      extensions: [
        { name: 'custom', level: 'inline', renderer: t => `<C raw="${t.raw}"/>` },
        {
          name: 'rep',
          level: 'inline',
          start: s => s.indexOf('!'),
          tokenizer(src, tokens) {
            if (src[0] === '!') {
              if (tokens.length) tokens[0] = customTok;
              return { type: 'rep', raw: '!', text: '' };
            }
          },
          renderer: () => '<R/>',
        },
      ],
    });
    assert.strictEqual(repExt.parse('**a *b ! c**'), '<p>*<em>a <em><C raw="HELLO"/><R/> c</em></em></p>\n');
    assert.strictEqual(customTok.raw, 'HELLO');

    // Inline extension startInline hits inside multi-char delimiter runs preserve baseline semantics without empty <em></em>
    const subExt = new Marked({
      ...DEFAULT_GFM,
      extensions: [{
        name: 'sub',
        level: 'inline',
        start: s => s.indexOf('~'),
        tokenizer(src) {
          const m = /^~([^~\s]+)~/.exec(src);
          if (m) return { type: 'sub', raw: m[0], text: m[1] };
        },
        renderer: t => `<sub>${t.text}</sub>`,
      }],
    });
    assert.strictEqual(subExt.parse('~~sub~'), '<p>~<sub>sub</sub></p>\n');
    assert.strictEqual(subExt.parse('~~foo~~'), '<p><del>foo</del></p>\n');
    assert.strictEqual(subExt.parse('a~~foo~~b'), '<p>a<del>foo</del>b</p>\n');
    assert.strictEqual(subExt.parse('a~~sub~'), '<p>a~<sub>sub</sub></p>\n');
    assert.strictEqual(subExt.parse('~~sub~ and ~~unclosed'), '<p>~<sub>sub</sub> and ~~unclosed</p>\n');
    assert.strictEqual(subExt.parse('~~sub~ and ~~real del~~'), '<p>~<sub>sub</sub> and <del>real del</del></p>\n');

    const starExt = new Marked({
      ...DEFAULT_GFM,
      extensions: [{
        name: 'spec',
        level: 'inline',
        start: s => s.indexOf('*'),
        tokenizer(src) {
          if (src.startsWith('*special*')) return { type: 'spec', raw: '*special*', text: 'SPEC' };
        },
        renderer: () => '<spec>SPEC</spec>',
      }],
    });
    assert.strictEqual(starExt.parse('**special*'), '<p>*<spec>SPEC</spec></p>\n');
    assert.strictEqual(starExt.parse('**special**'), '<p><strong>special</strong></p>\n');
    assert.strictEqual(starExt.parse('a**foo**b'), '<p>a<strong>foo</strong>b</p>\n');
    assert.strictEqual(starExt.parse('a**special*'), '<p>a*<spec>SPEC</spec></p>\n');
    assert.strictEqual(starExt.parse('a**b'), '<p>a**b</p>\n');
    assert.strictEqual(starExt.parse('a****b'), '<p>a****b</p>\n');
    assert.strictEqual(starExt.parse('a**b*'), '<p>a**b*</p>\n');
    assert.strictEqual(starExt.parse('a***b*'), '<p>a**<em>b</em></p>\n');
    assert.strictEqual(starExt.parse('a**b* *special*'), '<p>a**b* <spec>SPEC</spec></p>\n');

    // Adversarial start: () => 0 over long unmatched delimiter runs stays linear O(n)
    const zeroExt = new Marked({
      ...DEFAULT_GFM,
      extensions: [{ name: 'zero', level: 'inline', start: () => 0, tokenizer: () => undefined, renderer: () => '' }],
    });
    const t0 = performance.now();
    assert.strictEqual(zeroExt.parse('*'.repeat(10000) + 'a'), '<p>' + '*'.repeat(10000) + 'a</p>\n');
    assert.ok(performance.now() - t0 < 500, 'expected linear time on 10k unmatched delimiters with start() => 0');

    // Custom rules.inline.emStrongLDelim still falls back to #delimSpan cleanly
    const custom = new Marked(DEFAULT_GFM);
    custom.use({ tokenizer: { emStrong() { return false; } } });
    assert.strictEqual(custom.parse('**hi** *there*'), '<p><strong>hi</strong> <em>there</em></p>\n');

    // Append-only tokens.push() and single tokens.pop() inside ext.inline stay O(n) (no O(N^3)/O(N^2) resync)
    const pushExt = new Marked({
      ...DEFAULT_GFM,
      extensions: [{
        name: 'pushTok',
        level: 'inline',
        start: s => s.indexOf('!'),
        tokenizer(src, tokens) {
          if (src[0] === '!') {
            tokens.push({ type: 'text', raw: '', text: '' });
            return { type: 'pushTok', raw: '!', text: '!' };
          }
        },
        renderer: () => '!',
      }],
    });
    const tPush = performance.now();
    assert.strictEqual(pushExt.parse('*a !'.repeat(1200)), '<p>' + '*a !'.repeat(1200) + '</p>\n');
    assert.ok(performance.now() - tPush < 500, 'expected linear time on 1200 append-only tokens.push() ext calls');

    // Custom tokenizer.emStrong wrapper calling stock emStrong sees populated tok.tokens synchronously
    const seenChildLengths = [];
    const wrapEm = new Marked({ pedantic: true });
    wrapEm.use({
      tokenizer: {
        emStrong(src, maskedSrc, prevChar) {
          const tok = Tokenizer.prototype.emStrong.call(this, src, maskedSrc, prevChar);
          if (tok) seenChildLengths.push(tok.tokens.length);
          return tok;
        },
      },
    });
    assert.strictEqual(wrapEm.parse('**hi** *there*'), '<p><strong>hi</strong> <em>there</em></p>\n');
    assert.deepStrictEqual(seenChildLengths, [1, 1]);

    // Nested delimiters in pedantic mode do not evict outer delimCache (stays O(n))
    const tNest = performance.now();
    const nestOut = ped.parse('*_a_* '.repeat(2000) + '*b '.repeat(2000));
    assert.ok(nestOut.includes('<em><em>a</em></em>'), 'expected nested em');
    assert.ok(performance.now() - tNest < 500, 'expected linear time on nested *_a_* followed by 2000 unmatched *');

    // Resuming iFrames preserves htmlHints, btState, trailingWsStart, and hasUrlCue caches (stays O(n))
    for (const [label, fn] of [
      ['ped unclosed comment', () => ped.parse('*a* <!-- '.repeat(2000))],
      ['ped unclosed backtick', () => ped.parse('*a* ` '.repeat(2000))],
      ['ped trailing newline ws', () => ped.parse('*a* '.repeat(8000) + '   \n')],
      ['ext trailing x url cue', () => ext.parse('*a* '.repeat(4000) + 'x'.repeat(40000))],
    ]) {
      const tStart = performance.now();
      fn();
      assert.ok(performance.now() - tStart < 400, `expected linear time on iFrames resume (${label})`);
    }

    const popOnceExt = new Marked({
      ...DEFAULT_GFM,
      extensions: [{
        name: 'popOnce',
        level: 'inline',
        start: s => s.indexOf('!'),
        tokenizer(src, tokens) {
          if (src[0] === '!') {
            tokens.pop();
            return { type: 'popOnce', raw: '!', text: '!' };
          }
        },
        renderer: () => '!',
      }],
    });
    const tPop = performance.now();
    assert.strictEqual(popOnceExt.parse('*a '.repeat(4000) + '!'), '<p>!</p>\n');
    assert.ok(performance.now() - tPop < 500, 'expected linear time on single tokens.pop() after 4000 delims');
  });
});

describe('Audit remediation #7: iterative alternating blockquote-list lazy continuations and fast #continueBlockquote', () => {
  it('parses deeply nested alternating - > and > - lazy continuations and descending blockquote staircases without stack overflow', () => {
    const gfm = new Marked(DEFAULT_GFM);

    // Alternating `- >` lazy nesting (N=850; previously threw RangeError at N=800)
    const altListBq = Array.from({ length: 850 }, (_, i) => '  > '.repeat(i) + '- > a\n' + '  > '.repeat(i) + 'lazy').join('\n');
    const out1 = gfm.parse(altListBq);
    assert.strictEqual((out1.match(/<blockquote>/g) || []).length, 850);
    assert.strictEqual((out1.match(/<ul>/g) || []).length, 850);

    // Alternating `> -` lazy nesting (N=850; previously threw RangeError at N=800)
    const altBqList = Array.from({ length: 850 }, (_, i) => '>   '.repeat(i) + '> - a\n' + '>   '.repeat(i) + 'lazy').join('\n');
    const out2 = gfm.parse(altBqList);
    assert.strictEqual((out2.match(/<blockquote>/g) || []).length, 850);
    assert.strictEqual((out2.match(/<ul>/g) || []).length, 850);

    // Mixed alternating lazy nesting with inner blockquote + lazy line (previously triggered 4 GB OOM at N=800)
    const mixed = Array.from({ length: 300 }, (_, i) => {
      const p = '  > '.repeat(i);
      return p + '- a\n' + p + 'lazy\n' + p + '  > x\n' + p + '  y';
    }).join('\n');
    const out3 = gfm.parse(mixed);
    assert.strictEqual((out3.match(/<blockquote>/g) || []).length, 300);
    assert.strictEqual((out3.match(/<ul>/g) || []).length, 300);

    // Descending blockquote staircase (S=1000; beats 0efbcd3 1,344 ms and 21b3ce9 1,952 ms)
    const staircase = Array.from({ length: 1001 }, (_, i) => '>'.repeat(1000 - i) + 'a').join('\n');
    const t0 = performance.now();
    const outStair = gfm.parse(staircase);
    const dtStair = performance.now() - t0;
    assert.strictEqual((outStair.match(/<blockquote>/g) || []).length, 1000);
    assert.ok(dtStair < 2000, `descending staircase S=1000 took ${dtStair.toFixed(1)}ms`);

    // Pedantic deferred child frames strip spaceLine identically to synchronous blockTokens
    const pedDef = new Marked(PEDANTIC);
    class SyncLexer extends Lexer {
      blockTokens(src, tokens, clipped) {
        return super.blockTokens(src, tokens, clipped);
      }
    }
    const pedSync = new Marked(PEDANTIC);
    pedSync.use({ hooks: { provideLexer: () => (src, opt) => new SyncLexer(opt).lex(src) } });
    for (const md of [
      '> - > a\nlazy\n>   >      \n>   >     code',
      '> - a\nlazy\n>      \n>       code',
    ]) {
      assert.strictEqual(pedDef.parse(md), pedSync.parse(md));
      assert.deepStrictEqual(pedDef.lexer(md), new SyncLexer(PEDANTIC).lex(md));
    }
  });
});

describe('Large-doc Cut 1: URL_CUE_RE fast text & zero-alloc 2-delim processDelims', () => {
  it('preserves GFM autolinks, entities, underscore emails, and 2-delim/multi-delim isolation', () => {
    const gfm = new Marked(DEFAULT_GFM);
    // Paragraph with link https:// + numeric entity (must decode entity on URL_CUE_RE fast text path)
    assert.strictEqual(
      gfm.parse('Note &#8212; see [spec](https://example.com/a "t") &amp; *fast* **path**.'),
      '<p>Note — see <a href="https://example.com/a" title="t">spec</a> &amp; <em>fast</em> <strong>path</strong>.</p>\n',
    );
    // Email with underscore after text must still autolink (lastAt > pos skips FAST_TEXT_RE)
    assert.strictEqual(
      gfm.parse('hello foo_bar@baz.com world'),
      '<p>hello <a href="mailto:foo_bar@baz.com">foo_bar@baz.com</a> world</p>\n',
    );
    // Email followed by link + entity + underscore/protocol/www URL boundaries
    assert.strictEqual(
      gfm.parse('a@b.com &#8212; [x](https://y.z) foo_http://a.com a_bwww.a.com foo_www.a.com [x](y)www.a.com `a`www.a.com HTTP://a.b myhttp://a.b foomailto:a@b.com ````http://a.com'),
      '<p><a href="mailto:a@b.com">a@b.com</a> — <a href="https://y.z">x</a> foo_<a href="http://a.com">http://a.com</a> a_bwww.a.com foo_<a href="http://www.a.com">www.a.com</a> <a href="y">x</a><a href="http://www.a.com">www.a.com</a> <code>a</code><a href="http://www.a.com">www.a.com</a> <a href="HTTP://a.b">HTTP://a.b</a> myhttp://a.b foomailto:<a href="mailto:a@b.com">a@b.com</a> ````<a href="http://a.com">http://a.com</a></p>\n',
    );
    // Monotonic nextCue cursor must stay strictly O(n) on repeated URL cues
    for (const [label, md] of [
      ['a mailto:', 'a mailto:'.repeat(8000)],
      ['a http:// ', 'a http:// '.repeat(8000)],
      ['awww.', 'awww.'.repeat(8000)],
    ]) {
      const t0 = performance.now();
      gfm.parse(md);
      const dt = performance.now() - t0;
      assert.ok(dt < 100, `${label} took ${dt.toFixed(1)}ms (expected linear < 100ms)`);
    }
    // 2-delim fast path & DELIM_BOTTOM reuse across consecutive paragraphs
    assert.strictEqual(
      gfm.parse('*a*\n\n**b**\n\n~~c~~\n\n~d~\n\na **e** f\n\n***g***\n\n*unmatched'),
      '<p><em>a</em></p>\n<p><strong>b</strong></p>\n<p><del>c</del></p>\n<p><del>d</del></p>\n<p>a <strong>e</strong> f</p>\n<p><em><strong>g</strong></em></p>\n<p>*unmatched</p>\n',
    );
  });
});

describe('Large-doc Cut 2: email-adjacent FAST_TEXT_RE, zero-regex trimCell, cleanUrl fast path, and list matchers cache', () => {
  it('preserves email boundaries, cleanUrl encoding/errors, Unicode table cells, and varying-indent lists in O(n)', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const ped = new Marked(PEDANTIC);
    // Email-adjacent FAST_TEXT_RE: non-underscore stops take fast path while underscore local-parts still autolink
    assert.strictEqual(
      gfm.parse('The *boundary* and **token** with foo_bar*baz* and foo\\_bar@baz.com plus a_b_c@d.com and user@example.com.'),
      '<p>The <em>boundary</em> and <strong>token</strong> with foo_bar<em>baz</em> and foo_<a href="mailto:bar@baz.com">bar@baz.com</a> plus <a href="mailto:a_b_c@d.com">a_b_c@d.com</a> and <a href="mailto:user@example.com">user@example.com</a>.</p>\n',
    );
    // Adversarial repeated underscore words before trailing @ must stay strictly O(n)
    const t0 = performance.now();
    gfm.parse('foo_bar '.repeat(4000) + 'a@b.com');
    const dt = performance.now() - t0;
    assert.ok(dt < 120, `repeated underscore words before @ took ${dt.toFixed(1)}ms (expected linear < 120ms)`);
    // cleanUrl ASCII fast path vs percent/spaces/parens/Unicode/lone-surrogate fallback
    assert.strictEqual(
      gfm.parse('[a](https://example.com/a-b_c.html?x=1&y=2#top) [b](https://example.com/%20%25%2F) [c](<https://example.com/a b>) [d](https://example.com/a(b)) [e](https://example.com/中文) [bad](https://example.com/\ud800)'),
      '<p><a href="https://example.com/a-b_c.html?x=1&amp;y=2#top">a</a> <a href="https://example.com/%20%25%2F">b</a> <a href="https://example.com/a%20b">c</a> <a href="https://example.com/a(b)">d</a> <a href="https://example.com/%E4%B8%AD%E6%96%87">e</a> bad</p>\n',
    );
    // Zero-regex trimCell preserves Unicode whitespace and unescapes \|
    assert.strictEqual(
      gfm.parse('| \t\u00a0a\u00a0\t | b\\|c |\n|---|---|\n| \u3000x\u3000 |  \ty\t  |'),
      '<table>\n<thead>\n<tr>\n<th>\u00a0a\u00a0</th>\n<th>b|c</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>\u3000x\u3000</td>\n<td>y</td>\n</tr>\n</tbody></table>\n',
    );
    // Varying list item indents (mIndent cache invalidation) + pedNorm across GFM & Pedantic
    const mixedList = '- a\n  cont1\n-   b\n    cont2\n- c\n    indented';
    assert.strictEqual(
      gfm.parse(mixedList),
      '<ul>\n<li>a\ncont1</li>\n<li>b\ncont2</li>\n<li>c\n  indented</li>\n</ul>\n',
    );
    assert.strictEqual(
      ped.parse('- a\n  b\n- c\n    d'),
      '<ul>\n<li>a\nb</li>\n<li>c\nd</li>\n</ul>\n',
    );
  });
});

describe('Large-doc Cut 3: exact O(n) blockPedantic.html/def, O(1) stripTaskPrefix, and bundle reclamation', () => {
  it('preserves pedantic HTML/def edge cases and stays strictly linear O(n) across adversarial inputs', () => {
    const ped = new Marked(PEDANTIC);
    // Pedantic HTML Branch 2 & Branch 3 parity (incl. prototype-named tags, quoted '>' across blank lines, comments, unclosed attrs)
    assert.strictEqual(ped.parse('<div>\n\n</div>\n\n'), '<div>\n\n</div>');
    assert.strictEqual(ped.parse('<div>\n\n</div>x'), '<div><p></div>x</p>\n');
    assert.strictEqual(ped.parse('<div \n\n'), '<p>&lt;div </p>\n');
    assert.strictEqual(ped.parse('<div a="\n\n'), '<p>&lt;div a=&quot;</p>\n');
    assert.strictEqual(ped.parse('<__proto__>\n\n<constructor>\n\n'), '<__proto__><constructor>');
    assert.strictEqual(ped.parse('<div title="foo>\n\nbar">\n\n'), '<div title="foo>\n\nbar">');
    assert.strictEqual(ped.parse('<div</div>\n\n'), '<p>&lt;div</div></p>\n');
    assert.strictEqual(ped.parse('<!--\n\n'), '<!--');
    // Pedantic multiline link reference definitions & empty-label / bad-close recovery
    assert.strictEqual(ped.parse('[a\nb]: /u "t"\n\n[a b]'), '<p><a href="/u" title="t">a b</a></p>\n');
    assert.strictEqual(ped.parse('[]\n\n[a]: /u\n\n[a]'), '<p>[]</p>\n<p><a href="/u">a</a></p>\n');
    assert.strictEqual(ped.parse('[a\n\n]:\n\n[b]: /ok\n\n[b]'), '<p>[a</p>\n<p>]:</p>\n<p><a href="/ok">b</a></p>\n');
    // Adversarial O(n) scaling: pedantic HTML Branch 2/3, pedantic def, interleaved blockquotes, and custom-text stripTaskPrefix
    for (const [label, fn, md, maxMs] of [
      ['ped-html-div', s => ped.parse(s), '<div>\n\n'.repeat(5000), 100],
      ['ped-html-badclose', s => ped.parse(s), '<div>\n\n'.repeat(5000) + '</div>x', 100],
      ['ped-html-open-space', s => ped.parse(s), '<div \n\n'.repeat(5000), 100],
      ['ped-html-open-quote', s => ped.parse(s), '<div a="\n\n'.repeat(5000), 100],
      ['ped-html-bq', s => ped.parse(s), '<div>\n\n> a\n\n'.repeat(2000), 120],
      ['ped-def-unclosed', s => ped.parse(s), '[a\n\n'.repeat(8000), 100],
      ['ped-def-badclose', s => ped.parse(s), '[a\n\n'.repeat(8000) + ']:\n', 100],
      ['ped-def-bq', s => ped.parse(s), '[a\n\n> b\n\n'.repeat(2000), 120],
    ]) {
      fn(md.slice(0, 200));
      const t0 = performance.now();
      fn(md);
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${label} took ${dt.toFixed(1)}ms (expected linear < ${maxMs}ms)`);
    }
    const customTask = new Marked(DEFAULT_GFM);
    customTask.use({
      tokenizer: {
        text(src) {
          const m = /^[^\n]+/.exec(src);
          return m ? { type: 'text', raw: m[0], text: m[0], tokens: [] } : false;
        },
      },
    });
    const taskMd = '- [x] a\n  # h\n'.repeat(4000);
    customTask.parse(taskMd.slice(0, 200));
    const t0 = performance.now();
    const taskHtml = customTask.parse(taskMd);
    const dt = performance.now() - t0;
    assert.ok(taskHtml.includes('type="checkbox"'));
    assert.ok(dt < 120, `custom-text stripTaskPrefix took ${dt.toFixed(1)}ms (expected linear < 120ms)`);
  });
});

describe('CommonMark §2.3 insecure NUL character replacement (#4252)', () => {
  it('replaces U+0000 with U+FFFD across block, inline, presets, hooks, and scales linearly O(n)', () => {
    const presets = [DEFAULT_GFM, COMMONMARK, GFM_BREAKS, PEDANTIC];
    for (const opts of presets) {
      const m = new Marked(opts);
      const nl = opts === GFM_BREAKS ? '<br>' : '\n';
      assert.strictEqual(m.parse('a\0b'), '<p>a\uFFFDb</p>\n');
      assert.strictEqual(m.parse('\0'), '<p>\uFFFD</p>\n');
      assert.strictEqual(m.parse('a\r\n\0\rb'), `<p>a${nl}\uFFFD${nl}b</p>\n`);
      assert.strictEqual(m.parse('# h\0e'), '<h1>h\uFFFDe</h1>\n');
      assert.strictEqual(m.parse('a\0b\n==='), '<h1>a\uFFFDb</h1>\n');
      assert.strictEqual(m.parse('`\0`'), '<p><code>\uFFFD</code></p>\n');
      assert.strictEqual(m.parse('    a\0b\n'), '<pre><code>a\uFFFDb\n</code></pre>\n');
      assert.strictEqual(m.parse('*\0*'), '<p><em>\uFFFD</em></p>\n');
      assert.strictEqual(m.parse('<div>\0</div>\n'), '<div>\uFFFD</div>\n');
      assert.strictEqual(m.parse('<span>\0</span>'), '<p><span>\uFFFD</span></p>\n');
      assert.strictEqual(m.parseInline('a\0b `\0`'), 'a\uFFFDb <code>\uFFFD</code>');
    }

    // Non-pedantic fenced code, links, reflinks, defs, autolinks, tables, and afterDef setext sentinel
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    assert.strictEqual(cm.parse('```js\0x\na\0b\n```'), '<pre><code class="language-js\uFFFDx">a\uFFFDb\n</code></pre>\n');
    assert.strictEqual(cm.parse('[a\0b](/u\0v "t\0w")'), '<p><a href="/u%EF%BF%BDv" title="t\uFFFDw">a\uFFFDb</a></p>\n');
    assert.strictEqual(cm.parse('[a\0b]\n\n[a\uFFFDb]: /u'), '<p><a href="/u">a\uFFFDb</a></p>\n');
    assert.strictEqual(cm.parse('<http://a.com/\0b>'), '<p><a href="http://a.com/%EF%BF%BDb">http://a.com/\uFFFDb</a></p>\n');
    assert.strictEqual(cm.parse('[a]: /u\n\0b\n==='), '<h1>\uFFFDb</h1>\n');
    assert.strictEqual(cm.parse('[a]: /u\n2. b\n==='), '<h1>2. b</h1>\n');
    assert.strictEqual(cm.parse('[a]: /u\n    b\n==='), '<h1>b</h1>\n');
    assert.strictEqual(gfm.parse('| a\0b |\n| - |\n| c\0d |'), '<table>\n<thead>\n<tr>\n<th>a\uFFFDb</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>c\uFFFDd</td>\n</tr>\n</tbody></table>\n');

    // Hook-introduced NUL is still sanitized before lexing
    const hooked = new Marked({ hooks: { preprocess: s => s + '\0' } });
    assert.strictEqual(hooked.parse('ok'), '<p>ok\uFFFD</p>\n');
    assert.strictEqual(hooked.parseInline('ok'), 'ok\uFFFD');

    // Linear O(n) on 100k NUL bytes
    const nul100k = 'a\0'.repeat(50000);
    gfm.parse(nul100k.slice(0, 200));
    const t0 = performance.now();
    const out = gfm.parse(nul100k);
    const dt = performance.now() - t0;
    assert.ok(!out.includes('\0'));
    assert.strictEqual(out.length, 100008);
    assert.ok(dt < 100, `100k NUL parse took ${dt.toFixed(1)}ms (expected linear < 100ms)`);
  });
});

describe('Retrospective Audit #4 remediation: pedHtml Branch 3 O(n) & no-mutation, delim token, task queue & listTaskCheckbox', () => {
  it('fixes all 4 audit findings (P1-1..P2-4) with exact parity and linear O(n) scaling', () => {
    const ped = new Marked(PEDANTIC);

    // P1-1: pedHtml Branch 3 parity (inline tag skip, Branch 2 after failed Branch 3, quoted '<', tight-list Type 7, frozen rules)
    assert.strictEqual(ped.parse('<a b\n\n<div >\n\n'), '<p>&lt;a b</p>\n<div >');
    assert.strictEqual(ped.parse('<div a\n\n<section>x\n\n</section>\n\n'), '<p>&lt;div a</p>\n<section>x\n\n</section>');
    assert.strictEqual(ped.parse('<div a="foo\n\n<div >\n\n"'), '<p>&lt;div a=&quot;foo</p>\n<div ><p>&quot;</p>\n');
    assert.strictEqual(ped.parse('<div=1\n\n<div >\n\n'), '<p>&lt;div=1</p>\n<div >');
    assert.strictEqual(ped.parse('- text\n<custom>\n\n<custom>\n\n'), '<ul>\n<li>text\n<custom></li>\n</ul>\n<custom>');

    // Frozen block rules object must not throw TypeError on Branch 3
    const lxFrozen = new Lexer(PEDANTIC);
    lxFrozen.tokenizer.rules = { ...lxFrozen.tokenizer.rules, block: Object.freeze({ ...Lexer.rules.block.pedantic }) };
    assert.strictEqual(ped.parser(lxFrozen.lex('<div a="1">')), '<div a="1">');

    // P1-1: O(n) scaling on all Branch 3 residual bypasses (trailing '>', quotes, mixed quotes)
    for (const [label, md, maxMs] of [
      ['ped-html-b3-p', '<div a\n\n'.repeat(8000) + '<p>ok</p>', 150],
      ['ped-html-b3-hr-q', '<div a\n---\n'.repeat(4000) + '"\n>', 150],
      ['ped-html-b3-h-gt', '<div a\n# h\n'.repeat(4000) + 'a>b\n>', 150],
      ['ped-html-b3-dquote', '<div "\n\n'.repeat(5000) + '"\n>', 100],
      ['ped-html-b3-squote', "<div '\n\n".repeat(5000) + "'\n>", 100],
      ['ped-html-b3-mixed-q', '<div "\n\n<div \'\n\n'.repeat(2500) + '"\'\n>', 100],
    ]) {
      ped.parse(md.slice(0, 200));
      const t0 = performance.now();
      ped.parse(md);
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${label} took ${dt.toFixed(1)}ms (expected linear < ${maxMs}ms)`);
    }

    // P1-2: custom inline extension named 'delim' must not be rewritten to 'text'
    const mDelim = new Marked(DEFAULT_GFM);
    mDelim.use({
      extensions: [{ name: 'delim', level: 'inline', renderer(t) { return `<D>${t.text}</D>`; } }],
      tokenizer: { inlineText(src) { return { type: 'delim', raw: src, text: src }; } },
    });
    assert.strictEqual(mDelim.parse('hello'), '<p><D>hello</D></p>\n');

    // P2-3: custom tokenizer.text queuing extra inline() still strips task prefix while staying O(n) on alternating task/non-task lists
    const mExtra = new Marked({ ...DEFAULT_GFM, tokenizer: { text() { this.lexer.inline('extra'); return false; } } });
    assert.strictEqual(mExtra.parse('- [x] hello'), '<ul>\n<li><input checked="" disabled="" type="checkbox"> hello</li>\n</ul>\n');
    const altTask = new Marked({
      ...DEFAULT_GFM,
      tokenizer: {
        text(src) {
          const m = /^[^\n]+/.exec(src);
          return m ? { type: 'text', raw: m[0], text: m[0], tokens: [] } : false;
        },
      },
    });
    const altMd = '- [x] a\n  # h\n- b\n  # h\n'.repeat(2000);
    altTask.parse(altMd.slice(0, 200));
    const t0 = performance.now();
    const altHtml = altTask.parse(altMd);
    const dt = performance.now() - t0;
    assert.ok(altHtml.includes('type="checkbox"'));
    assert.ok(dt < 120, `alternating custom-text stripTaskPrefix took ${dt.toFixed(1)}ms (expected linear < 120ms)`);

    // P2-4: custom rules.other.listTaskCheckbox is honored
    const lxCb = new Lexer(DEFAULT_GFM);
    lxCb.tokenizer.rules = {
      ...lxCb.tokenizer.rules,
      other: { ...lxCb.tokenizer.rules.other, listIsTask: /^\[ok\] /, listReplaceTask: /^\[ok\] /, listTaskCheckbox: /\[ok\]/ },
    };
    const cbToks = lxCb.lex('- [ok] done');
    assert.deepStrictEqual(cbToks[0].items[0].tokens[0], { type: 'checkbox', raw: '[ok] ', checked: true });
  });
});

describe('CommonMark §4.8: paragraph stops before whitespace-only blank lines at EOF', () => {
  it('terminates paragraphs before trailing space/tab-only EOF lines across GFM, CommonMark, breaks, pedantic, and blockquotes', () => {
    for (const opts of [DEFAULT_GFM, COMMONMARK, GFM_BREAKS, PEDANTIC]) {
      const m = new Marked(opts);
      assert.strictEqual(m.parse('a\n   '), '<p>a</p>\n');
      assert.strictEqual(m.parse('a\n\t'), '<p>a</p>\n');
      assert.strictEqual(m.parse('a\nb\n   '), opts.breaks ? '<p>a<br>b</p>\n' : '<p>a\nb</p>\n');
      assert.strictEqual(m.parse('a\\\n   '), '<p>a\\</p>\n');
      assert.strictEqual(m.parse('> a\n>   '), '<blockquote>\n<p>a</p>\n</blockquote>\n');
      assert.strictEqual(m.parse('> a\n>\t'), '<blockquote>\n<p>a</p>\n</blockquote>\n');
    }

    // Token boundary: trailing whitespace-only line at EOF becomes a separate space token
    const toks = Lexer.lex('a\n   ', { ...DEFAULT_GFM });
    assert.deepStrictEqual(toks.map(t => [t.type, t.raw]), [['paragraph', 'a'], ['space', '\n   ']]);
    assert.strictEqual(toks[0].text, 'a');

    // Audit #5 P1: block extension with startBlock clipping after >= 4 spaces or tab must not be swallowed by t.code
    for (const opts of [DEFAULT_GFM, COMMONMARK, GFM_BREAKS, PEDANTIC]) {
      const mkExt = (shouldMatch = true) => {
        const m = new Marked(opts);
        m.use({
          extensions: [{
            name: 'atBlock',
            level: 'block',
            start(src) { return src.indexOf('@ext'); },
            tokenizer(src) {
              if (!shouldMatch) return;
              const match = /^@ext\n?/.exec(src);
              if (match) return { type: 'atBlock', raw: match[0] };
            },
            renderer() { return '<EXT>\n'; },
          }],
        });
        return m;
      };
      const mExt = mkExt(true);
      assert.strictEqual(mExt.parse('a\n   @ext\n'), '<p>a\n   </p>\n<EXT>\n');
      assert.strictEqual(mExt.parse('a\n    @ext\n'), '<p>a\n    </p>\n<EXT>\n');
      assert.strictEqual(mExt.parse('a\n     @ext\n'), '<p>a\n     </p>\n<EXT>\n');
      assert.strictEqual(mExt.parse('a\n\t@ext\n'), opts.pedantic ? '<p>a\n    </p>\n<EXT>\n' : '<p>a\n\t</p>\n<EXT>\n');
      assert.strictEqual(mExt.parse('a\n  \t@ext\n'), opts.pedantic ? '<p>a\n      </p>\n<EXT>\n' : '<p>a\n  \t</p>\n<EXT>\n');
      assert.strictEqual(mExt.parse('a\n@ext\n'), '<p>a</p>\n<EXT>\n');
      assert.strictEqual(mExt.parse('a\n    \n@ext\n'), '<p>a</p>\n<EXT>\n');
      assert.strictEqual(mExt.parse('a\n   \n    @ext\n'), '<p>a</p>\n<pre><code>@ext\n</code></pre>\n');
      assert.strictEqual(mExt.parse('a  \n    @ext\n'), '<p>a  \n    </p>\n<EXT>\n');
      assert.strictEqual(mExt.parse('> a\n>     @ext\n'), '<blockquote>\n<p>a\n    </p>\n<EXT>\n</blockquote>\n');
      // Unrelated lazy 4-space blockquote continuation must stay untouched even with startBlock registered
      assert.strictEqual(
        mExt.parse('> a\n    b\n> c\n'),
        opts.pedantic
          ? '<blockquote>\n<p>a\nb\n\nc</p>\n</blockquote>\n'
          : (opts.breaks ? '<blockquote>\n<p>a<br>b<br>c</p>\n</blockquote>\n' : '<blockquote>\n<p>a\nb\nc</p>\n</blockquote>\n'),
      );
      // False-positive startBlock hint still merges cleanly back into paragraph
      const mNo = mkExt(false);
      assert.strictEqual(
        mNo.parse('a\n    @ext\n'),
        opts.breaks ? '<p>a<br><br>@ext</p>\n' : '<p>a\n<br>@ext</p>\n',
      );
      // Audit #5 re-review P1: distant @ext must not disable t.code for earlier indented paragraph continuations
      if (opts.gfm && !opts.pedantic) {
        assert.strictEqual(
          mExt.parse('a\n    b | c\n- | -\n\n@ext\n'),
          opts.breaks
            ? '<p>a<br>b | c</p>\n<ul>\n<li>| -</li>\n</ul>\n<EXT>\n'
            : '<p>a\nb | c</p>\n<ul>\n<li>| -</li>\n</ul>\n<EXT>\n',
        );
        assert.strictEqual(
          mExt.parse('a\n\tb | c\n--- | ---\n\n@ext\n'),
          opts.breaks
            ? '<p>a<br>b | c<br>--- | ---</p>\n<EXT>\n'
            : '<p>a\nb | c\n--- | ---</p>\n<EXT>\n',
        );
        assert.strictEqual(
          mExt.parse('a\n    b | c\n- | - | -\n\n@ext\n'),
          opts.breaks
            ? '<p>a<br>b | c</p>\n<ul>\n<li>| - | -</li>\n</ul>\n<EXT>\n'
            : '<p>a\nb | c</p>\n<ul>\n<li>| - | -</li>\n</ul>\n<EXT>\n',
        );
      }
    }
  });
});

describe('CommonMark §4.7: 999-character link label limit', () => {
  it('enforces the 999-char boundary across defs, reflinks, images, escapes, and #maskSrc in linear time', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const cm = new Marked(COMMONMARK);

    const cases = [
      ['def-999-ascii', '[' + 'a'.repeat(999) + ']\n\n[' + 'a'.repeat(999) + ']: /u', true],
      ['def-1000-ascii', '[' + 'a'.repeat(1000) + ']\n\n[' + 'a'.repeat(1000) + ']: /u', false],
      ['def-499-esc+1', '[' + '\\a'.repeat(499) + 'a]\n\n[' + '\\a'.repeat(499) + 'a]: /u', true],
      ['def-500-esc', '[' + '\\a'.repeat(500) + ']\n\n[' + '\\a'.repeat(500) + ']: /u', false],
      ['def-499-escRB+1', '[' + '\\]'.repeat(499) + 'a]\n\n[' + '\\]'.repeat(499) + 'a]: /u', true],
      ['def-500-escRB', '[' + '\\]'.repeat(500) + ']\n\n[' + '\\]'.repeat(500) + ']: /u', false],
      ['def-997a+2bs', '[' + 'a'.repeat(997) + '\\\\]\n\n[' + 'a'.repeat(997) + '\\\\]: /u', true],
      ['def-998a+2bs', '[' + 'a'.repeat(998) + '\\\\]\n\n[' + 'a'.repeat(998) + '\\\\]: /u', false],
      ['def-998-sp+a', '[a]\n\n[' + ' '.repeat(998) + 'a]: /u', true],
      ['def-999-sp+a', '[a]\n\n[' + ' '.repeat(999) + 'a]: /u', false],
      ['def-multiline-999', '[' + 'a'.repeat(500) + '\n' + 'a'.repeat(498) + ']\n\n[' + 'a'.repeat(500) + '\n' + 'a'.repeat(498) + ']: /u', true],
      ['def-multiline-1000', '[' + 'a'.repeat(500) + '\n' + 'a'.repeat(499) + ']\n\n[' + 'a'.repeat(500) + '\n' + 'a'.repeat(499) + ']: /u', false],
      ['ref-full-1000sp', '[x][' + ' '.repeat(999) + 'a]\n\n[a]: /u', false],
      ['ref-full-998sp', '[x][' + ' '.repeat(998) + 'a]\n\n[a]: /u', true],
      ['ref-col-1000sp', '[' + ' '.repeat(999) + 'a][]\n\n[a]: /u', false],
      ['ref-col-998sp', '[' + ' '.repeat(998) + 'a][]\n\n[a]: /u', true],
      ['ref-short-1000sp', '[' + ' '.repeat(999) + 'a]\n\n[a]: /u', false],
      ['ref-short-998sp', '[' + ' '.repeat(998) + 'a]\n\n[a]: /u', true],
      ['ref-text-2000-ok', '[' + 'x'.repeat(2000) + '][a]\n\n[a]: /u', true],
      ['image-1000-def', '![' + 'a'.repeat(1000) + ']\n\n[' + 'a'.repeat(1000) + ']: /i', false],
      ['image-999-def', '![' + 'a'.repeat(999) + ']\n\n[' + 'a'.repeat(999) + ']: /i', true],
      ['def-in-list-1000', '- [' + 'a'.repeat(1000) + ']: /u\n\n[' + 'a'.repeat(1000) + ']', false],
    ];
    for (const [label, md, wantLink] of cases) {
      const hGfm = gfm.parse(md), hCm = cm.parse(md);
      assert.strictEqual(hGfm, hCm, `${label}: GFM/CM mismatch`);
      assert.strictEqual(/<(?:a|img) /.test(hGfm), wantLink, `${label}: expected link=${wantLink}`);
    }

    // Over-limit second bracket is not a valid link label, so shortcut fallback resolves [x]
    assert.strictEqual(
      cm.parse('[x][' + 'a'.repeat(1000) + ']\n\n[x]: /other\n[a]: /u'),
      '<p><a href="/other">x</a>[' + 'a'.repeat(1000) + ']</p>\n',
    );
    assert.strictEqual(
      cm.parse('[x][' + 'a'.repeat(999) + ']\n\n[x]: /other'),
      '<p>[x][' + 'a'.repeat(999) + ']</p>\n',
    );
    assert.strictEqual(
      cm.parse('[`x`][' + 'a'.repeat(1000) + ']\n\n[`x`]: /other'),
      '<p><a href="/other"><code>x</code></a>[' + 'a'.repeat(1000) + ']</p>\n',
    );

    // #maskSrc parity with inline extension on 999-atom / 1000-char escaped label
    const mExt = new Marked({
      ...DEFAULT_GFM,
      extensions: [{ name: 'noop', level: 'inline', tokenizer() { return undefined; }, renderer() { return ''; } }],
    });
    const s1000 = '*[\\a' + ' '.repeat(997) + 'a]*\n\n[\\a a]: /u';
    assert.strictEqual(mExt.parse(s1000), gfm.parse(s1000));
    assert.ok(mExt.parse(s1000).startsWith('<p><em>[\\a'));

    // Linear O(n) scaling on adversarial 1000-char def / escaped-bracket / unclosed-bracket inputs
    for (const [label, md, maxMs, inst] of [
      ['def-1000-rep', ('[' + 'a'.repeat(1000) + ']: /u\n\n').repeat(200), 100, gfm],
      ['ref-escRB-rep', ('[x][' + '\\]'.repeat(500) + '] ').repeat(200) + '\n\n[x]: /other', 150, gfm],
      ['ref-bs-rep', ('[' + '\\'.repeat(499) + '] ').repeat(200) + '\n\n[x]: /other', 150, gfm],
      ['unclosed-bracket-a', '[a'.repeat(25000) + '\n\n[a]: /u', 80, mExt],
      ['unclosed-bracket-escRB', '[\\]'.repeat(15000) + '\n\n[a]: /u', 80, mExt],
    ]) {
      inst.parse(md.slice(0, 200));
      const t0 = performance.now();
      inst.parse(md);
      const dt = performance.now() - t0;
      assert.ok(dt < maxMs, `${label} took ${dt.toFixed(1)}ms (expected linear < ${maxMs}ms)`);
    }
  });
});

describe('CommonMark §5.1/§4.3/§4.4: blockquote lazy 4-space continuation', () => {
  it('preserves setext headings, separates indented code across blank lines, and guards non-interrupting lists', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const cm = new Marked(COMMONMARK);
    const brk = new Marked(GFM_BREAKS);

    const cases = [
      // Setext headings after lazy 4-space / tab continuation
      ['lazy-4sp-eq', '> a\n    b\n> ===', '<blockquote>\n<h1>a\nb</h1>\n</blockquote>\n'],
      ['lazy-4sp-dash', '> a\n    b\n> ---', '<blockquote>\n<h2>a\nb</h2>\n</blockquote>\n'],
      ['lazy-4sp-1dash', '> a\n    b\n> -', '<blockquote>\n<h2>a\nb</h2>\n</blockquote>\n'],
      ['lazy-4sp-1dash-sp', '> a\n    b\n> -    ', '<blockquote>\n<h2>a\nb</h2>\n</blockquote>\n'],
      ['lazy-tab-eq', '> a\n\tb\n> ===', '<blockquote>\n<h1>a\nb</h1>\n</blockquote>\n'],
      ['lazy-4sp-hash-eq', '> a\n    # h\n> ===', '<blockquote>\n<h1>a\n# h</h1>\n</blockquote>\n'],
      ['lazy-4sp-def-eq', '> a\n    [x]: /u\n> ===', '<blockquote>\n<h1>a\n[x]: /u</h1>\n</blockquote>\n'],
      ['lazy-4sp-eq-then-code', '> a\n    b\n> ===\n>     c', '<blockquote>\n<h1>a\nb</h1>\n<pre><code>c\n</code></pre>\n</blockquote>\n'],
      ['nested-bq-lazy-eq', '> > a\n    b\n> > ===', '<blockquote>\n<blockquote>\n<h1>a\nb</h1>\n</blockquote>\n</blockquote>\n'],
      ['nested-bq-mid-eq', '> > a\n>     b\n> > ===', '<blockquote>\n<blockquote>\n<h1>a\nb</h1>\n</blockquote>\n</blockquote>\n'],
      ['list-bq-lazy-eq', '- > a\n      b\n  > ===', '<ul>\n<li><blockquote>\n<h1>a\nb</h1>\n</blockquote>\n</li>\n</ul>\n'],
      // Indented code after blank line must not be swallowed into paragraph / text
      ['lazy-4sp-blank-code', '> a\n    b\n>\n>     c', '<blockquote>\n<p>a\nb</p>\n<pre><code>c\n</code></pre>\n</blockquote>\n'],
      ['lazy-4sp-2lines-blank-code', '> a\n    b\n    c\n>\n>     d', '<blockquote>\n<p>a\nb\nc</p>\n<pre><code>d\n</code></pre>\n</blockquote>\n'],
      ['lazy-4sp-quoted-blank-code', '> a\n    b\n>     c\n>\n>     d', '<blockquote>\n<p>a\nb\nc</p>\n<pre><code>d\n</code></pre>\n</blockquote>\n'],
      ['lazy-4sp-wsblank-code', '> a\n    b\n>   \t\n>     c', '<blockquote>\n<p>a\nb</p>\n<pre><code>c\n</code></pre>\n</blockquote>\n'],
      ['nested-bq-blank-code', '> > a\n    b\n> >\n> >     c', '<blockquote>\n<blockquote>\n<p>a\nb</p>\n<pre><code>c\n</code></pre>\n</blockquote>\n</blockquote>\n'],
      ['list-bq-blank-code', '- > a\n      b\n  >\n  >     c', '<ul>\n<li><blockquote>\n<p>a\nb</p>\n<pre><code>c\n</code></pre>\n</blockquote>\n</li>\n</ul>\n'],
      ['bq-list-lazy-blank-code', '> - foo\nx\n>       bar\n>\n>       baz', '<blockquote>\n<ul>\n<li><p>foo\nx\nbar</p>\n<pre><code>baz\n</code></pre>\n</li>\n</ul>\n</blockquote>\n'],
      // Non-interrupting list markers after lazy 4-space continuation (listGuard)
      ['lazy-4sp-nonint-ol2', '> a\n    b\n> 2. x', '<blockquote>\n<p>a\nb\n2. x</p>\n</blockquote>\n'],
      ['lazy-4sp-nonint-empty-ul', '> a\n    b\n> *', '<blockquote>\n<p>a\nb\n*</p>\n</blockquote>\n'],
      ['lazy-4sp-nonint-empty-ol', '> a\n    b\n> 1.', '<blockquote>\n<p>a\nb\n1.</p>\n</blockquote>\n'],
      ['lazy-4sp-int-ol1', '> a\n    b\n> 1. x', '<blockquote>\n<p>a\nb</p>\n<ol>\n<li>x</li>\n</ol>\n</blockquote>\n'],
      // Ordinary lazy 4-space continuation preserves stripped indentation
      ['lazy-4sp-only', '> a\n    b', '<blockquote>\n<p>a\nb</p>\n</blockquote>\n'],
      ['lazy-tab-only', '> a\n\tb', '<blockquote>\n<p>a\nb</p>\n</blockquote>\n'],
    ];

    for (const [name, md, want] of cases) {
      assert.strictEqual(gfm.parse(md), want, `${name} (gfm)`);
      assert.strictEqual(cm.parse(md), want, `${name} (cm)`);
    }

    // breaks: true preserves headings and code blocks while adding <br> inside paragraphs/headings
    assert.strictEqual(brk.parse('> a\n    b\n> ==='), '<blockquote>\n<h1>a<br>b</h1>\n</blockquote>\n');
    assert.strictEqual(brk.parse('> a\n    b\n>\n>     c'), '<blockquote>\n<p>a<br>b</p>\n<pre><code>c\n</code></pre>\n</blockquote>\n');

    // GFM table interrupting before a later === must not be hijacked by lheading
    assert.strictEqual(
      gfm.parse('> a\n    b\n> | c | d |\n> | - | - |\n> ==='),
      '<blockquote>\n<p>a\nb</p>\n<table>\n<thead>\n<tr>\n<th>c</th>\n<th>d</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>===</td>\n<td></td>\n</tr>\n</tbody></table>\n</blockquote>\n',
    );

    // Linear O(n) scaling on repeated blank-separated indented code blocks after lazy paragraph
    const adv = '> a\n    x\n>\n' + '>     x\n>\n'.repeat(2000) + '>     x\n';
    gfm.parse(adv.slice(0, 200));
    const t0 = performance.now();
    const advHtml = gfm.parse(adv);
    const dt = performance.now() - t0;
    assert.ok(advHtml.startsWith('<blockquote>\n<p>a\nx</p>\n<pre><code>x\n'), 'adv separates first lazy line from code block');
    assert.ok(dt < 100, `lazy-blank-code adversarial took ${dt.toFixed(1)}ms (expected linear < 100ms)`);
  });

  it('propagates list minIndent into nested lazy blockquotes/lists and strips EOF blank lines after lazy 4-space code', () => {
    const gfm = new Marked({ gfm: true, breaks: false, pedantic: false });
    const cm = new Marked({ gfm: false, breaks: false, pedantic: false });

    const cases = [
      ['list-bq-lazy-4sp-hash', '- > a\na\n    # h', '<ul>\n<li><blockquote>\n<p>a\na</p>\n</blockquote>\n<h1>h</h1>\n</li>\n</ul>\n'],
      ['list-bq-lazy-5sp-hash', '- > a\na\n     # h', '<ul>\n<li><blockquote>\n<p>a\na</p>\n</blockquote>\n<h1>h</h1>\n</li>\n</ul>\n'],
      ['list-bq-lazy-6sp-hash', '- > a\na\n      # h', '<ul>\n<li><blockquote>\n<p>a\na\n# h</p>\n</blockquote>\n</li>\n</ul>\n'],
      ['list-bq-lazy-4sp-list', '- > a\na\n    - b', '<ul>\n<li><blockquote>\n<p>a\na</p>\n</blockquote>\n<ul>\n<li>b</li>\n</ul>\n</li>\n</ul>\n'],
      ['list-bq-lazy-4sp-hr', '- > a\na\n    ---', '<ul>\n<li><blockquote>\n<p>a\na</p>\n</blockquote>\n<hr>\n</li>\n</ul>\n'],
      ['list-bq-lazy-4sp-fence', '- > a\na\n    ```', '<ul>\n<li><blockquote>\n<p>a\na</p>\n</blockquote>\n<pre><code></code></pre>\n</li>\n</ul>\n'],
      ['list-bq-lazy-4sp-bq', '- > a\na\n    > b', '<ul>\n<li><blockquote>\n<p>a\na\nb</p>\n</blockquote>\n</li>\n</ul>\n'],
      ['list-bq-lazy-2sp-b', '- > a\na\n  b', '<ul>\n<li><blockquote>\n<p>a\na\nb</p>\n</blockquote>\n</li>\n</ul>\n'],
      ['list-bq-lazy-tab-hash', '- > a\na\n\t# h', '<ul>\n<li><blockquote>\n<p>a\na</p>\n</blockquote>\n<h1>h</h1>\n</li>\n</ul>\n'],
      ['list-bq-lazy-tab-bq', '- > a\na\n\t> b', '<ul>\n<li><blockquote>\n<p>a\na\nb</p>\n</blockquote>\n</li>\n</ul>\n'],
      ['list-list-bq-6sp-hash', '- - > a\na\n      # h', '<ul>\n<li><ul>\n<li><blockquote>\n<p>a\na</p>\n</blockquote>\n<h1>h</h1>\n</li>\n</ul>\n</li>\n</ul>\n'],
      ['list-list-bq-4sp-hash', '- - > a\na\n    # h', '<ul>\n<li><ul>\n<li><blockquote>\n<p>a\na</p>\n</blockquote>\n<h1>h</h1>\n</li>\n</ul>\n</li>\n</ul>\n'],
      ['list-list-list-bq-8sp', '- - - > a\na\n        # h', '<ul>\n<li><ul>\n<li><ul>\n<li><blockquote>\n<p>a\na</p>\n</blockquote>\n<h1>h</h1>\n</li>\n</ul>\n</li>\n</ul>\n</li>\n</ul>\n'],
      ['list-bq-list-4sp-hash', '- > - a\na\n    # h', '<ul>\n<li><blockquote>\n<ul>\n<li>a\na</li>\n</ul>\n</blockquote>\n<h1>h</h1>\n</li>\n</ul>\n'],
      ['list-bq-list-4sp-list', '- > - a\na\n    - c', '<ul>\n<li><blockquote>\n<ul>\n<li>a\na</li>\n</ul>\n</blockquote>\n<ul>\n<li>c</li>\n</ul>\n</li>\n</ul>\n'],
      ['list-bq-bq-4sp-hash', '- > > a\na\n    # h', '<ul>\n<li><blockquote>\n<blockquote>\n<p>a\na</p>\n</blockquote>\n</blockquote>\n<h1>h</h1>\n</li>\n</ul>\n'],
      ['bq-list-bq-4sp-hash', '> - > a\n> a\n>     # h', '<blockquote>\n<ul>\n<li><blockquote>\n<p>a\na</p>\n</blockquote>\n<h1>h</h1>\n</li>\n</ul>\n</blockquote>\n'],
      ['bq-list-bq-lazy-q4sp-hash', '> - > a\na\n>     # h', '<blockquote>\n<ul>\n<li><blockquote>\n<p>a\na</p>\n</blockquote>\n<h1>h</h1>\n</li>\n</ul>\n</blockquote>\n'],
      ['ol-10-bq-4sp-hash', '10. > a\na\n    # h', '<ol start="10">\n<li><blockquote>\n<p>a\na</p>\n</blockquote>\n<h1>h</h1>\n</li>\n</ol>\n'],
      ['ol-1000-bq-6sp-hash', '1000. > a\na\n      # h', '<ol start="1000">\n<li><blockquote>\n<p>a\na</p>\n</blockquote>\n<h1>h</h1>\n</li>\n</ol>\n'],
      ['ol-1000-bq-5sp-hash-lazy', '1000. > a\na\n     # h', '<ol start="1000">\n<li><blockquote>\n<p>a\na\n     # h</p>\n</blockquote>\n</li>\n</ol>\n'],
      ['bq-lazy-eof-5sp', '> a\n    b\n>      ', '<blockquote>\n<p>a\nb</p>\n</blockquote>\n'],
      ['bq-lazy-eof-tab', '> a\n    b\n>   \t', '<blockquote>\n<p>a\nb</p>\n</blockquote>\n'],
    ];

    for (const [name, md, want] of cases) {
      assert.strictEqual(gfm.parse(md), want, `${name} (gfm)`);
      assert.strictEqual(cm.parse(md), want, `${name} (cm)`);
    }

    // Linear O(n) scaling on alternating lazy + 4-space quoted continuations inside a list item
    const adv = '- > a\n' + 'x\n    > y\n'.repeat(2000);
    gfm.parse(adv.slice(0, 200));
    const t0 = performance.now();
    const out = gfm.parse(adv);
    const dt = performance.now() - t0;
    assert.ok(out.startsWith('<ul>\n<li><blockquote>\n<p>a\nx\ny\n'), 'alternating list-bq lazy/4sp keeps single blockquote');
    assert.ok(dt < 200, `list-bq lazy minIndent adversarial took ${dt.toFixed(1)}ms (expected linear < 200ms)`);
  });
});

describe('GFM §6.9 extended autolink domain-underscore rule', () => {
  it('rejects underscores in the last two domain segments across presets, preserves custom rules, and scales O(n)', () => {
    const gfm = new Marked({ gfm: true, breaks: false, pedantic: false });
    const brk = new Marked({ gfm: true, breaks: true, pedantic: false });
    const cm = new Marked({ gfm: false, breaks: false, pedantic: false });

    const cases = [
      ['www-penult', 'www.a_b.com', '<p>www.a_b.com</p>\n'],
      ['www-last', 'www.a.b_c', '<p>www.a.b_c</p>\n'],
      ['www-single-und', 'www.a_b', '<p>www.a_b</p>\n'],
      ['www-trailing-dot-bad', 'www.a_b.c.', '<p>www.a_b.c.</p>\n'],
      ['www-3rd-ok', 'www.a_b.c.com', '<p><a href="http://www.a_b.c.com">www.a_b.c.com</a></p>\n'],
      ['www-3rd-dot-ok', 'www.a_b.c.com.', '<p><a href="http://www.a_b.c.com">www.a_b.c.com</a>.</p>\n'],
      ['www-double-bad', 'www.a_b.c_d.com', '<p>www.a_b.c_d.com</p>\n'],
      ['http-penult', 'http://a_b.com', '<p>http://a_b.com</p>\n'],
      ['https-port-bad', 'https://a_b.com:8080/x', '<p>https://a_b.com:8080/x</p>\n'],
      ['http-path-und-ok', 'http://a.com/a_b', '<p><a href="http://a.com/a_b">http://a.com/a_b</a></p>\n'],
      ['http-trail-und-path-bad', 'http://a.com_/foo', '<p>http://a.com_/foo</p>\n'],
      ['www-trail-und-dot-path-bad', 'www.a_./foo', '<p>www.a_./foo</p>\n'],
      ['em-www-ok', '_www.example.com_', '<p><em><a href="http://www.example.com">www.example.com</a></em></p>\n'],
      ['em-www-bad', '_www.a_b.com_', '<p><em>www.a_b.com</em></p>\n'],
      ['em-www-3rd-ok', '_www.a_b.c.com_', '<p><em><a href="http://www.a_b.c.com">www.a_b.c.com</a></em></p>\n'],
      ['www-tail-after-bad', 'www.a_b_www.com', '<p>www.a_b_<a href="http://www.com">www.com</a></p>\n'],
      ['http-tail-after-bad', 'http://a.com_:http://a.com_:', '<p>http://a.com_:<a href="http://a.com">http://a.com</a>_:</p>\n'],
      ['single-label-preserved', 'http://x www.custom', '<p><a href="http://x">http://x</a> <a href="http://www.custom">www.custom</a></p>\n'],
      ['www-email-fallback', 'www.a_b@c.com', '<p><a href="mailto:www.a_b@c.com">www.a_b@c.com</a></p>\n'],
      ['email-domain-und-ok', 'a_b@c_d.com', '<p><a href="mailto:a_b@c_d.com">a_b@c_d.com</a></p>\n'],
    ];

    for (const [name, md, want] of cases) {
      assert.strictEqual(gfm.parse(md), want, `${name} (gfm)`);
      assert.strictEqual(brk.parse(md), want, `${name} (breaks)`);
    }
    assert.strictEqual(cm.parse('www.a_b.c.com'), '<p>www.a_b.c.com</p>\n');

    // Standalone Tokenizer.url with stock GFM rules
    const tok = new Tokenizer();
    tok.rules = { inline: Lexer.rules.inline.gfm, block: Lexer.rules.block.gfm, other: Lexer.rules.other };
    assert.strictEqual(tok.url('www.a_b.com'), undefined);
    assert.strictEqual(tok.url('www.a_b.c.com')?.href, 'http://www.a_b.c.com');

    // Custom rules.inline.url override is unaffected
    const customTok = new Tokenizer();
    customTok.rules = {
      ...Lexer.rules,
      inline: { ...Lexer.rules.inline.gfm, url: /^(custom:\/\/)[^\s<]+/ },
    };
    assert.strictEqual(customTok.url('custom://a_b.com')?.href, 'custom://a_b.com');

    // Adversarial O(n) scaling vectors (no quadratic rescanning)
    const advs = [
      ['http-ab-colon', 'http://a_b.com:'.repeat(3000), null],
      ['www-ab-und', 'www.a_b_'.repeat(3000), null],
      ['www-ab-und-tail', 'www.a_b_'.repeat(1500) + 'www.com', '<a href="http://www.com">www.com</a>'],
      ['www-abcom-und', 'www.a_b.com_'.repeat(3000), null],
      ['http-acom-und-colon', 'http://a.com_:'.repeat(3000), '<a href="http://a.com">http://a.com</a>_:'],
      ['em-www-ab-und', '_' + 'www.a_b_'.repeat(1500) + '_', '<em>'],
    ];
    for (const [name, input, expectedSub] of advs) {
      gfm.parse(input.slice(0, 120));
      const t0 = performance.now();
      const html = gfm.parse(input);
      const dt = performance.now() - t0;
      if (expectedSub) assert.ok(html.includes(expectedSub), `${name} preserves expected output`);
      else assert.ok(!html.includes('<a '), `${name} emits no links`);
      assert.ok(dt < 120, `${name} took ${dt.toFixed(1)}ms (expected linear < 120ms)`);
    }

    // Inline extension: iFrames suspend/resume must preserve urlBadEnd (O(n)) and stateless HTML_LABEL_SPECIAL_RE
    const mExt = new Marked({
      gfm: true,
      extensions: [{ name: 'noop', level: 'inline', tokenizer() { return undefined; } }],
    });
    const htmlInLink = '[<x a="]">](u) *foo [<x a="]">*](u)*';
    assert.strictEqual(mExt.parse(htmlInLink), gfm.parse(htmlInLink), 'stateless HTML_LABEL_SPECIAL_RE (call 1)');
    assert.strictEqual(mExt.parse(htmlInLink), gfm.parse(htmlInLink), 'stateless HTML_LABEL_SPECIAL_RE (call 2)');
    const extAdv = 'www.a_b._a_._'.repeat(1500);
    mExt.parse(extAdv.slice(0, 120));
    const tExt0 = performance.now();
    const extHtml = mExt.parse(extAdv);
    const dtExt = performance.now() - tExt0;
    assert.ok(!extHtml.includes('<a '), 'inline-ext www-underscore adversarial emits no links');
    assert.ok(dtExt < 120, `inline-ext urlBadEnd adversarial took ${dtExt.toFixed(1)}ms (expected linear < 120ms)`);

    // Audit #7 P1: www._ / www.. prefix misses and trailing backpedaled [._] must not poison urlBadEnd
    const p1Cases = [
      ['www-und-3rd', 'www._www.a_b.example.com', '<p>www._<a href="http://www.a_b.example.com">www.a_b.example.com</a></p>\n'],
      ['www-und-em', 'www._www.ok.com_', '<p>www.<em><a href="http://www.ok.com">www.ok.com</a></em></p>\n'],
      ['www-und-em-colon', 'www._www.example.com_:', '<p>www.<em><a href="http://www.example.com">www.example.com</a></em>:</p>\n'],
      ['star-www-und-em', '*www._www.example.com_*', '<p><em>www.<em><a href="http://www.example.com">www.example.com</a></em></em></p>\n'],
      ['www-dot-em', 'www.._www.ok.com_', '<p>www..<em><a href="http://www.ok.com">www.ok.com</a></em></p>\n'],
      ['www-a-www-ok-und', 'www.a_www.ok_', '<p>www.a_<a href="http://www.ok">www.ok</a>_</p>\n'],
      ['www-a-www-ok-dot-und', 'www.a_www.ok._', '<p>www.a_<a href="http://www.ok">www.ok</a>._</p>\n'],
      ['www-a-www-ok-und-bang', 'www.a_www.ok_!', '<p>www.a_<a href="http://www.ok">www.ok</a>_!</p>\n'],
      ['www-ab-www-ok-und', 'www.a_b_www.ok_', '<p>www.a_b_<a href="http://www.ok">www.ok</a>_</p>\n'],
      ['www-a-www-a-und', 'www.a_www.a_', '<p>www.a_<a href="http://www.a">www.a</a>_</p>\n'],
      // Mixed-case wWW./wWw./wwW. must not poison urlBadEnd
      ['mixed-wWW', 'wWW.a_www.a_b.example.com', '<p>wWW.a_<a href="http://www.a_b.example.com">www.a_b.example.com</a></p>\n'],
      ['mixed-wWw', 'wWw.a_www.a_b.example.com', '<p>wWw.a_<a href="http://www.a_b.example.com">www.a_b.example.com</a></p>\n'],
      ['mixed-wwW', 'wwW.a_www.a_b.example.com', '<p>wwW.a_<a href="http://www.a_b.example.com">www.a_b.example.com</a></p>\n'],
      ['mixed-wWW-em', 'wWW.a._www.a_b.example.com_/', '<p>wWW.a.<em><a href="http://www.a_b.example.com">www.a_b.example.com</a></em>/</p>\n'],
      // Mid-domain _ emphasis opener (openMask & 2) must use separate urlBadEndU watermark
      ['mid-em-dot-ok-com', 'www.a._www.ok.com_.b_c', '<p>www.a.<em><a href="http://www.ok.com">www.ok.com</a></em>.b_c</p>\n'],
      ['mid-em-dot-ok', 'www.a._www.ok_.b_c', '<p>www.a.<em><a href="http://www.ok">www.ok</a></em>.b_c</p>\n'],
      ['mid-em-dash-ok-com', 'www.a-_www.ok.com_-b_c', '<p>www.a-<em><a href="http://www.ok.com">www.ok.com</a></em>-b_c</p>\n'],
      ['mid-strong-ok-com', 'www.a.__www.ok.com__.b_c', '<p>www.a.<strong><a href="http://www.ok.com">www.ok.com</a></strong>.b_c</p>\n'],
      ['mid-em-3rd-slash', 'www.a._www.b_c.d.e_/', '<p>www.a.<em><a href="http://www.b_c.d.e">www.b_c.d.e</a></em>/</p>\n'],
      ['mid-em-3rd-paren', 'www.a._www.b_c.d.e_(1)', '<p>www.a.<em><a href="http://www.b_c.d.e">www.b_c.d.e</a></em>(1)</p>\n'],
      ['mid-em-3rd-entity', 'www.a._www.b_c.d.e_&amp;', '<p>www.a.<em><a href="http://www.b_c.d.e">www.b_c.d.e</a></em>&amp;</p>\n'],
      ['mid-strong-3rd-slash', 'www.a.__www.b_c.d.e__/', '<p>www.a.<strong><a href="http://www.b_c.d.e">www.b_c.d.e</a></strong>/</p>\n'],
      // Non-www-domain prefixes (www._, wWW._, www..) still fall through to email autolinks and avoid noUrlEnd poisoning
      ['www-und-email', 'www._a@b.com', '<p><a href="mailto:www._a@b.com">www._a@b.com</a></p>\n'],
      ['mixed-wWW-und-email', 'wWW._a@b.com', '<p><a href="mailto:wWW._a@b.com">wWW._a@b.com</a></p>\n'],
      ['foo-www-und-email', 'foo_www._a@b.com', '<p><a href="mailto:foo_www._a@b.com">foo_www._a@b.com</a></p>\n'],
      ['bang-www-email', 'a!www.a@b.com', '<p>a!<a href="mailto:www.a@b.com">www.a@b.com</a></p>\n'],
      ['bang-www-und-email', 'a!www._a@b.com', '<p>a!<a href="mailto:www._a@b.com">www._a@b.com</a></p>\n'],
      ['star-www-und-email', '*www._a@b.com*', '<p><em><a href="mailto:www._a@b.com">www._a@b.com</a></em></p>\n'],
      ['noUrlEnd-wWW-unpoisoned', 'wWW.__@http://wWW.__', '<p>wWW.<strong>@<a href="http://wWW">http://wWW</a>.</strong></p>\n'],
      // `+` immediately after rejected www. domain must keep valid URLs/emails intact while avoiding O(n^2) email rescans
      ['www-plus-valid', 'www.a.b+foo', '<p><a href="http://www.a.b+foo">www.a.b+foo</a></p>\n'],
      ['www-plus-3rd-und-valid', 'www.a_b.c.d+foo', '<p><a href="http://www.a_b.c.d+foo">www.a_b.c.d+foo</a></p>\n'],
      ['www-plus-bad-tail-ok', 'www.a_b+_www.ok.com', '<p>www.a_b+_<a href="http://www.ok.com">www.ok.com</a></p>\n'],
      ['www-plus-bad-email', 'www.a_b+c@d.com', '<p><a href="mailto:www.a_b+c@d.com">www.a_b+c@d.com</a></p>\n'],
      ['www-plus-bad-em-email', '_www.a_b+c@d.com_', '<p><em><a href="mailto:www.a_b+c@d.com">www.a_b+c@d.com</a></em></p>\n'],
      // Clipped urlSrc must not poison noEmailBefore past '@'
      ['clipped-noEmail-plain', '_www.a_b_+_www.x_y+z@ok.com', '<p><em>www.a_b</em><a href="mailto:+_www.x_y+z@ok.com">+_www.x_y+z@ok.com</a></p>\n'],
      ['clipped-noEmail-dot', '_www.a_b_._www.x_y+z@ok.com', '<p><em>www.a_b</em><a href="mailto:._www.x_y+z@ok.com">._www.x_y+z@ok.com</a></p>\n'],
      ['clipped-noEmail-strong', '__www.a_b__+_www.x_y+z@ok.com', '<p><strong>www.a_b</strong><a href="mailto:+_www.x_y+z@ok.com">+_www.x_y+z@ok.com</a></p>\n'],
      ['clipped-noEmail-em-tail', '_www.a_b_+_www.x_y+z@ok.com_', '<p><em>www.a_b</em>+<em><a href="mailto:www.x_y+z@ok.com">www.x_y+z@ok.com</a></em></p>\n'],
      ['clipped-noEmail-em-bang', '_www.a_b_+_www.x_y+z@ok.com_!', '<p><em>www.a_b</em>+<em><a href="mailto:www.x_y+z@ok.com">www.x_y+z@ok.com</a></em>!</p>\n'],
      ['clipped-noEmail-em-dot', '_www.a_b_._www.x_y+z@ok.com_', '<p><em>www.a_b</em>.<em><a href="mailto:www.x_y+z@ok.com">www.x_y+z@ok.com</a></em></p>\n'],
      ['plus-em-email', '+_foo@ok.com_', '<p>+<em><a href="mailto:foo@ok.com">foo@ok.com</a></em></p>\n'],
      // Fixed by 7d3eb9d (V7m two-pass pairMap): matches commonmark, markdown-it, 20e15f0, and mExt
      ['em-www-und-email', '_www._a@b.com_', '<p>_www.<em><a href="mailto:a@b.com">a@b.com</a></em></p>\n'],
    ];
    for (const [name, md, want] of p1Cases) {
      assert.strictEqual(gfm.parse(md), want, `${name} (stock gfm)`);
      assert.strictEqual(mExt.parse(md), want, `${name} (inline-ext parity)`);
    }
    for (const [name, input, expectedSub] of [
      ['www-und-repeat', 'www._'.repeat(8000) + 'a_b', null],
      ['www-dot-und-repeat', 'www.._'.repeat(8000), null],
      ['mixed-wWW-cue-repeat', 'wWW.a_'.repeat(8000) + ' www.ok.com', '<a href="http://www.ok.com">www.ok.com</a>'],
      ['mixed-Www-cue-repeat', 'Www.a_'.repeat(8000) + ' http://x', '<a href="http://x">http://x</a>'],
      ['www-und-invalid-at-repeat', 'www._'.repeat(8000) + 'a@!', null],
      ['www-ab-plus-und-repeat', 'www.a_b+_'.repeat(8000), null],
      ['www-ab-plus-und-at-bang', 'www.a_b+_'.repeat(8000) + 'a@!', null],
      ['www-ab-plus-und-tail-email', 'www.a_b+_'.repeat(8000) + ' foo@bar.com', '<a href="mailto:foo@bar.com">foo@bar.com</a>'],
      ['clipped-em-www-ab-plus-at-bang', '_www.a_b_+'.repeat(8000) + '@!', null],
      ['clipped-em-www-ab-plus-und-at-bang', '_www.a_b_+_'.repeat(8000) + '@!', null],
      ['clipped-strong-em-www-ab-plus-at-bang', '__' + '_www.a_b_+'.repeat(8000) + '@!', null],
      ['www-a-und-repeat', 'www.a_'.repeat(3000), '<a href="http://www.a">www.a</a>_'],
      ['www-a-dot-und-repeat', 'www.a._'.repeat(3000), '<a href="http://www.a">www.a</a>'],
      ['www-a-em-bc-repeat', 'www.a._www.b_c_.'.repeat(3000), null],
      ['star-www-a-em-bc-repeat', '*' + 'www.a._www.b_c_.'.repeat(3000) + '*', null],
      ['www-a-em-long-bc', 'www.a._' + 'www.b_c_'.repeat(3000) + '_.', null],
    ]) {
      gfm.parse(input.slice(0, 120));
      const t0 = performance.now();
      const html = gfm.parse(input);
      const dt = performance.now() - t0;
      if (expectedSub) assert.ok(html.includes(expectedSub), `${name} preserves trailing valid autolink`);
      else assert.ok(!html.includes('<a '), `${name} emits no links`);
      assert.ok(dt < 120, `${name} took ${dt.toFixed(1)}ms (expected linear < 120ms)`);
    }
    for (const [name, input, expectedSub] of [
      ['mExt-www-und-repeat', 'www._'.repeat(8000) + 'a_b', null],
      ['mExt-www-dot-und-repeat', 'www.._'.repeat(8000), null],
      ['mExt-mixed-wWW-cue-repeat', 'wWW.a_'.repeat(8000) + ' www.ok.com', '<a href="http://www.ok.com">www.ok.com</a>'],
      ['mExt-www-und-invalid-at', 'www._'.repeat(8000) + 'a@!', null],
      ['mExt-www-ab-plus-und', 'www.a_b+_'.repeat(8000), null],
      ['mExt-www-ab-plus-und-at-bang', 'www.a_b+_'.repeat(8000) + 'a@!', null],
    ]) {
      mExt.parse(input.slice(0, 120));
      const t0 = performance.now();
      const html = mExt.parse(input);
      const dt = performance.now() - t0;
      if (expectedSub) assert.ok(html.includes(expectedSub), `${name} preserves trailing valid autolink`);
      else assert.ok(!html.includes('<a '), `${name} emits no links`);
      assert.ok(dt < 120, `${name} took ${dt.toFixed(1)}ms (expected linear < 120ms)`);
    }
  });
});

describe('CommonMark §2.2: expanded tabs before list markers in blockquotes', () => {
  it('preserves expanded leading tab indentation before list markers, setext underlines, and thematic breaks across presets', () => {
    const gfm = new Marked({ gfm: true, breaks: false, pedantic: false });
    const cm = new Marked({ gfm: false, breaks: false, pedantic: false });
    const brk = new Marked({ gfm: true, breaks: true, pedantic: false });

    const cases = [
      ['bq-sp-tab-star', '> \t*', '<blockquote>\n<ul>\n<li></li>\n</ul>\n</blockquote>\n'],
      ['bq-sp-tab-dash', '> \t-', '<blockquote>\n<ul>\n<li></li>\n</ul>\n</blockquote>\n'],
      ['bq-2sp-tab-star', '>  \t*', '<blockquote>\n<ul>\n<li></li>\n</ul>\n</blockquote>\n'],
      ['bq-3sp-tab-code', '>   \t*', '<blockquote>\n<pre><code>  *\n</code></pre>\n</blockquote>\n'],
      ['bq-para-sp-tab-ul', '>a\n> \t- d', '<blockquote>\n<p>a</p>\n<ul>\n<li>d</li>\n</ul>\n</blockquote>\n'],
      ['bq-para-2sp-tab-ol', '> a\n>  \t1. d', '<blockquote>\n<p>a</p>\n<ol>\n<li>d</li>\n</ol>\n</blockquote>\n'],
      ['bq-setext-sp-tab-dash', '>\tfoo\n> \t-', '<blockquote>\n<h2>foo</h2>\n</blockquote>\n'],
      ['bq-sp-tab-hr', '> \t- - -', '<blockquote>\n<hr>\n</blockquote>\n'],
      ['bq-sp-tab-plus', '> \t+ x', '<blockquote>\n<ul>\n<li>x</li>\n</ul>\n</blockquote>\n'],
      ['bq-nested-tight-sp-tab', '>> \t*', '<blockquote>\n<blockquote>\n<ul>\n<li></li>\n</ul>\n</blockquote>\n</blockquote>\n'],
      ['bq-nested-sp-tab-code', '> > \t*', '<blockquote>\n<blockquote>\n<pre><code>*\n</code></pre>\n</blockquote>\n</blockquote>\n'],
      ['bq-lead1sp-sp-tab', ' > \t*', '<blockquote>\n<ul>\n<li></li>\n</ul>\n</blockquote>\n'],
      ['bq-lead2sp-sp-tab-code', '  > \t*', '<blockquote>\n<pre><code>*\n</code></pre>\n</blockquote>\n'],
      ['bq-sp-tab-list-cont-spaces', '> \t- a\n>     b', '<blockquote>\n<ul>\n<li>a\nb</li>\n</ul>\n</blockquote>\n'],
      ['bq-sp-tab-list-cont-tab', '> \t- a\n>\t  b', '<blockquote>\n<ul>\n<li>a\nb</li>\n</ul>\n</blockquote>\n'],
    ];

    for (const [name, md, want] of cases) {
      assert.strictEqual(gfm.parse(md), want, `${name} (gfm)`);
      assert.strictEqual(cm.parse(md), want, `${name} (cm)`);
      assert.strictEqual(brk.parse(md), want.replace('<li>a\nb</li>', '<li>a<br>b</li>'), `${name} (breaks)`);
    }
    assert.strictEqual(
      gfm.parse('> \t- [x] done'),
      '<blockquote>\n<ul>\n<li><input checked="" disabled="" type="checkbox"> done</li>\n</ul>\n</blockquote>\n',
    );
  });
});

describe('GFM §4.10/§4.3: failed table followed by setext heading merges into single heading', () => {
  it('merges rejected table headers with subsequent setext headings across presets while preserving pedantic, blank lines, and custom overrides', () => {
    const gfm = new Marked({ gfm: true, breaks: false, pedantic: false });
    const brk = new Marked({ gfm: true, breaks: true, pedantic: false });
    const cm = new Marked({ gfm: false, breaks: false, pedantic: false });
    const ped = new Marked({ gfm: false, breaks: false, pedantic: true });

    const cases = [
      ['pipe-mismatch-c', 'a | b\n--- | --- | ---\nc\n---', '<h2>a | b\n--- | --- | ---\nc</h2>\n'],
      ['pipe-mismatch-direct', 'a | b\n--- | --- | ---\n---', '<h2>a | b\n--- | --- | ---</h2>\n'],
      ['leading-pipe-c', '| a|b |\n| :---\nc\n---', '<h2>| a|b |\n| :---\nc</h2>\n'],
      ['leading-pipe-direct', '| a|b |\n| :---\n---', '<h2>| a|b |\n| :---</h2>\n'],
      ['para-before-mismatch', 'a\n--- | --- | ---\n---', '<h2>a\n--- | --- | ---</h2>\n'],
      ['bq-mismatch-c', '> a | b\n> --- | --- | ---\n> c\n> ---', '<blockquote>\n<h2>a | b\n--- | --- | ---\nc</h2>\n</blockquote>\n'],
      ['blank-separates', 'a | b\n--- | --- | ---\n\nc\n---', '<p>a | b\n--- | --- | ---</p>\n<h2>c</h2>\n'],
    ];
    for (const [name, md, want] of cases) {
      assert.strictEqual(gfm.parse(md), want, `${name} (gfm)`);
      assert.strictEqual(cm.parse(md), want, `${name} (cm)`);
      assert.strictEqual(brk.parse(md), want.replace(/\n(?!<|$)/g, '<br>'), `${name} (breaks)`);
    }

    // Valid GFM table + HR remains table + HR
    assert.strictEqual(
      gfm.parse('a | b\n--- | ---\nc\n---'),
      '<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>c</td>\n<td></td>\n</tr>\n</tbody></table>\n<hr>\n',
    );

    // Pedantic mode does not merge multi-line paragraphs into setext headings
    assert.strictEqual(
      ped.parse('a | b\n--- | --- | ---\nc\n---'),
      '<p>a | b</p>\n<p>--- | --- | ---</p>\n<h2>c</h2>\n',
    );

    // Custom tokenizer.lheading override keeps its own separate heading token
    let customLhCalls = 0;
    const mCustomLh = new Marked({
      gfm: true,
      tokenizer: {
        lheading(src) {
          customLhCalls++;
          return this.lexer.tokenizer.rules.block.lheading.test(src)
            ? { type: 'heading', raw: src, depth: 2, text: 'CUSTOM', tokens: [{ type: 'text', raw: 'CUSTOM', text: 'CUSTOM' }] }
            : false;
        },
      },
    });
    assert.strictEqual(
      mCustomLh.parse('a | b\n--- | --- | ---\nc\n---'),
      '<p>a | b\n--- | --- | ---</p>\n<h2>CUSTOM</h2>\n',
    );
    assert.ok(customLhCalls > 0);

    // Custom tokenizer.paragraph override is not merged into setext headings
    const mCustomPara = new Marked({
      gfm: true,
      tokenizer: {
        paragraph(src) {
          const cap = this.rules.block.paragraph.exec(src);
          if (cap) return { type: 'paragraph', raw: cap[0], text: cap[1], tokens: this.lexer.inline(cap[1]) };
          return false;
        },
      },
    });
    assert.strictEqual(
      mCustomPara.parse('a | b\n--- | --- | ---\nc\n---'),
      '<p>a | b\n--- | --- | ---</p>\n<h2>c</h2>\n',
    );

    // O(n) scaling guard on repeated rejected table lines before setext heading
    const adv = 'a | b\n--- | --- | ---\n'.repeat(1000) + 'c\n---';
    gfm.parse(adv.slice(0, 120));
    const t0 = performance.now();
    const out = gfm.parse(adv);
    const dt = performance.now() - t0;
    assert.ok(out.startsWith('<h2>a | b\n') && out.endsWith('\nc</h2>\n'), 'merges entire rejected-table run into one h2');
    assert.ok(dt < 120, `rejected-table setext adversarial took ${dt.toFixed(1)}ms (expected linear < 120ms)`);
  });
});

describe('Strict Audit remediation: noUrlEnd O(n), Rule 9/10 opStack, blockquote tabbed lists/HR, and mergePara extension compat', () => {
  it('closes all 5 audit findings across spec parity, extension pass-through, and linear O(n) scaling', () => {
    const gfm = new Marked({ gfm: true });
    const cm = new Marked({ gfm: false });
    const mExt = new Marked({
      gfm: true,
      extensions: [{ name: 'noop', level: 'inline', tokenizer() { return undefined; } }],
    });

    // Finding #2: Rule 9/10 urlCloseMask + opStack interior-delim popping + pre-@ closing '_'
    const f2Cases = [
      ['rule9-f2-both2-dot', '-__.a@b.c_', '<p>-__.a@b.c_</p>\n'],
      ['rule9-f2-both1-plus', '._+foo@ok.com__', '<p>._+foo@ok.com__</p>\n'],
      ['rule9-f2-both1-a-plus', 'a+_+foo@ok.com__', '<p>a+_+foo@ok.com__</p>\n'],
      ['rule9-f2-both1-dash', 'a-_.a@b.c__', '<p>a-_.a@b.c__</p>\n'],
      ['rule9-f2-both2-plus', 'a+__+foo@ok.com_', '<p>a+__+foo@ok.com_</p>\n'],
      ['rule9-nested-em-email', 'a.__._a@b.c_', '<p>a.__.<em><a href="mailto:a@b.c">a@b.c</a></em></p>\n'],
      ['rule9-nested-em-foo', 'a+__._foo@ok.com_', '<p>a+__.<em><a href="mailto:foo@ok.com">foo@ok.com</a></em></p>\n'],
      ['rule9-nested-em-strong', '-_+_foo@ok.com__', '<p>-_+<em><a href="mailto:foo@ok.com">foo@ok.com</a></em>_</p>\n'],
      ['consumed-closer-stack', '____~a~_.foo@ok.com__.foo@ok.com', '<p>_<strong><em><del>a</del></em><a href="mailto:.foo@ok.com">.foo@ok.com</a></strong><a href="mailto:.foo@ok.com">.foo@ok.com</a></p>\n'],
      ['pre-at-plus-em', '+_a_@b.c_', '<p>+<em>a</em>@b.c_</p>\n'],
      ['pre-at-dot-em', '._a_@b.c_', '<p>.<em>a</em>@b.c_</p>\n'],
      ['pre-at-word-dot-em', 'a._b_@c.d_', '<p>a.<em>b</em>@c.d_</p>\n'],
      ['pre-at-plus-strong', '+__a__@b.c_', '<p>+<strong>a</strong>@b.c_</p>\n'],
      ['pre-at-dot-strong4', '.__a____@b.c_', '<p>.<strong>a</strong>__@b.c_</p>\n'],
      ['pre-at-bare-em', '_a_@b.c', '<p><em>a</em>@b.c</p>\n'],
      ['pre-at-bare-strong4', '__a____@b.c_', '<p><strong>a</strong>__@b.c_</p>\n'],
      ['post-at-em-domain', '_a@b_.c.d', '<p><em>a@b</em>.c.d</p>\n'],
      ['post-at-em-domain-tail', '_a@b_.c.d_', '<p><em>a@b</em>.c.d_</p>\n'],
      ['post-at-strong-domain', '__a@b_.c.d__', '<p><em><em>a@b</em>.c.d</em>_</p>\n'],
      ['post-at-double-at', '_a@b_@c.d', '<p><em>a@b</em>@c.d</p>\n'],
      ['orphaned-inner-delim', '**~~-www.ok.com+*~**www.www.ok.com**www.ok.com*foo', '<p><strong>~~-www.ok.com+*~</strong><a href="http://www.www.ok.com**www.ok.com*foo">www.www.ok.com**www.ok.com*foo</a></p>\n'],
      ['new-u-bit-resets-urlBadEndU-pure', 'www.a.__www.b_._www.ok.com_.c_d', '<p>www.a._<em><a href="http://www.b">www.b</a></em>.<em><a href="http://www.ok.com">www.ok.com</a></em>.c_d</p>\n'],
      ['new-u-bit-resets-urlBadEndU-both2', 'www.a.__.www.b_c._www.ok.com_.c_d', '<p>www.a.__.www.b_c.<em><a href="http://www.ok.com">www.ok.com</a></em>.c_d</p>\n'],
      ['interleaved-star-tilde-urls', '*~http://a*http://b~', '<p><em>~<a href="http://a">http://a</a></em><a href="http://b">http://b</a>~</p>\n'],
      ['interleaved-star-tilde-urls-tail', '*~http://a*http://b~x', '<p><em>~<a href="http://a">http://a</a></em><a href="http://b~x">http://b~x</a></p>\n'],
      ['interleaved-tilde-star-urls', '~*http://a*http://b~', '<p><del><em><a href="http://a">http://a</a></em><a href="http://b">http://b</a></del></p>\n'],
      ['mailto-after-dot', 'foo.mailto:a@b.c', '<p>foo.<a href="mailto:a@b.c">mailto:a@b.c</a></p>\n'],
      ['mailto-inside-em', '_mailto:a@b.c_', '<p><em><a href="mailto:a@b.c">mailto:a@b.c</a></em></p>\n'],
      ['mailto-upper-ignored', 'MAILTO:a@b.c', '<p>MAILTO:<a href="mailto:a@b.c">a@b.c</a></p>\n'],
    ];
    for (const [name, md, want] of f2Cases) {
      assert.strictEqual(gfm.parse(md), want, `${name} (stock gfm)`);
      assert.strictEqual(mExt.parse(md), want, `${name} (mExt parity)`);
    }

    // All 11 inline no-op return-false tokenizer overrides must match stock gfm on Finding #2 repros
    for (const key of ['escape', 'tag', 'link', 'reflink', 'emStrong', 'codespan', 'br', 'del', 'autolink', 'url', 'inlineText']) {
      const mNoop = new Marked({ gfm: true, tokenizer: { [key]() { return false; } } });
      for (const md of ['-__.a@b.c_', 'a.__._a@b.c_', '+_a_@b.c_', '+__a__@b.c_']) {
        assert.strictEqual(mNoop.parse(md), gfm.parse(md), `inline no-op ${key} parity on ${md}`);
      }
    }

    // Finding #4: Multi-item tabbed blockquote lists, ordered lists, tabbed HR, and post-list outer fence
    const f4Cases = [
      ['bq-tab-ul-siblings', '> \t* a\n> \t* b', '<blockquote>\n<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n</blockquote>\n'],
      ['bq-2sp-tab-ul-siblings', '>  \t* a\n>  \t* b', '<blockquote>\n<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n</blockquote>\n'],
      ['bq-tab-dash-siblings', '> \t- a\n> \t- b', '<blockquote>\n<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n</blockquote>\n'],
      ['bq-tab-loose-siblings', '> \t* a\n>\n> \t* b', '<blockquote>\n<ul>\n<li><p>a</p>\n</li>\n<li><p>b</p>\n</li>\n</ul>\n</blockquote>\n'],
      ['bq-tab-ol-siblings', '> \t1. a\n> \t2. b', '<blockquote>\n<ol>\n<li>a</li>\n<li>b</li>\n</ol>\n</blockquote>\n'],
      ['bq-tab-hr-then-heading', '> \t- - -\n> \t# heading', '<blockquote>\n<hr>\n<h1>heading</h1>\n</blockquote>\n'],
      ['bq-tab-hr-then-para', '> \t- - -\n> \tfoo', '<blockquote>\n<hr>\n<p>  foo</p>\n</blockquote>\n'],
      ['bq-tab-list-then-fence', '> \t- a\n> ```\n> \t1. a\n> \t\tcode', '<blockquote>\n<ul>\n<li>a</li>\n</ul>\n<pre><code>\t1. a\n\t\tcode\n</code></pre>\n</blockquote>\n'],
      ['bq-list-fence-literal-gt', '> - ```\n>\t>\tfoo\n>   ```', '<blockquote>\n<ul>\n<li><pre><code>&gt;\tfoo\n</code></pre>\n</li>\n</ul>\n</blockquote>\n'],
      ['bq-list-dbltab-hr', '>- \n>\t\t- - -', '<blockquote>\n<ul>\n<li><pre><code>- - -\n</code></pre>\n</li>\n</ul>\n</blockquote>\n'],
      ['bq-list-dbltab-atx', '> * a\n>\t\t# h', '<blockquote>\n<ul>\n<li>a\n# h</li>\n</ul>\n</blockquote>\n'],
      ['bq-list-dbltab-code', '> * a\n>\t\tcode', '<blockquote>\n<ul>\n<li>a\ncode</li>\n</ul>\n</blockquote>\n'],
      ['bq-list-dbltab-ol', '> * # h\n>\t\t1. ', '<blockquote>\n<ul>\n<li><h1>h</h1>\n<pre><code>1. \n</code></pre>\n</li>\n</ul>\n</blockquote>\n'],
      ['bq-list-tab-space-tab', '>* a\n>\t   \tcode', '<blockquote>\n<ul>\n<li>a\ncode</li>\n</ul>\n</blockquote>\n'],
      ['bq-list-5col-dbltab', '>\t - \n>\t\t  \tcode', '<blockquote>\n<ul>\n<li><pre><code> code\n</code></pre>\n</li>\n</ul>\n</blockquote>\n'],
    ];
    for (const [name, md, want] of f4Cases) {
      assert.strictEqual(gfm.parse(md), want, `${name} (gfm)`);
      assert.strictEqual(cm.parse(md), want, `${name} (cm)`);
    }

    // Finding #5: Extension compatibility for custom rules.block.paragraph/lheading and pass-through return false
    const customRulesLex = new Lexer({ gfm: true });
    customRulesLex.tokenizer.rules = {
      ...customRulesLex.tokenizer.rules,
      block: {
        ...customRulesLex.tokenizer.rules.block,
        paragraph: /^([^\n]+)(?:\n|$)/,
        lheading: /^([^\n]+)\n(===+)(?:\n|$)/,
      },
    };
    assert.deepStrictEqual(
      customRulesLex.lex('a\nb\n===').map(t => [t.type, t.text]),
      [['paragraph', 'a'], ['heading', 'b']],
      'Finding #5a: custom rules.block.paragraph + lheading are not merged',
    );
    const mLhFalse = new Marked({ gfm: true, tokenizer: { lheading() { return false; } } });
    const mPaFalse = new Marked({ gfm: true, tokenizer: { paragraph() { return false; } } });
    const mBothFalse = new Marked({ gfm: true, tokenizer: { lheading() { return false; }, paragraph() { return false; } } });
    for (const md of ['a | b\n--- | --- | ---\nc\n---', 'p\na | b\n--- | --- | ---\n---', 'a | b\n--- | --- | ---\nc']) {
      const want = gfm.parse(md);
      assert.strictEqual(mLhFalse.parse(md), want, `Finding #5b lheading return false: ${md}`);
      assert.strictEqual(mPaFalse.parse(md), want, `Finding #5b paragraph return false: ${md}`);
      assert.strictEqual(mBothFalse.parse(md), want, `Finding #5b both return false: ${md}`);
    }

    // Finding #1 [P0]: O(n) scaling across noUrlEnd cache clobbering & opStack adversarial vectors (ratio-checked)
    for (const [name, gen] of [
      ['star-mailto-tilde', n => '*' + 'mailto:a~mailto:a~'.repeat(n)],
      ['star-mailto-tilde-at', n => '*' + 'mailto:a~mailto:a~'.repeat(n) + '@!'],
      ['und-mailto-star', n => '_' + 'mailto:a*mailto:a*'.repeat(n)],
      ['star-xmpp-tilde', n => '*' + 'xmpp:a~xmpp:a~'.repeat(n)],
      ['star-http-und-tilde', n => '*' + 'http://_~http://_~'.repeat(n)],
      ['star-http-a-und-tilde', n => '*' + 'http://a_~http://a_~'.repeat(n)],
      ['und-http-a-und-star', n => '_' + 'http://a_*http://a_*'.repeat(n)],
      ['star-www-ab-plus-tilde', n => '*' + 'www.a_b+~www.a_b~+'.repeat(n)],
      ['nested-long-tilde', n => '*http://a_~' + 'http://a_'.repeat(n) + '~'],
      ['buried-opstack-rule9', n => '(_' + '(__'.repeat(n) + 'foo@ok.com_'],
      ['pre-at-und-repeat', n => '_a_'.repeat(n) + '@!'],
      ['mod3-u-dot2', n => '_' + '.__.a_b.__.a_b'.repeat(n) + '@!'],
      ['mod3-uu-dot1', n => '__' + '._.a_b._.a_b'.repeat(n) + '@!'],
      ['mod3-www-plus', n => '_' + '.__.www.a_b+.__.www.a_b+'.repeat(n) + '@!'],
      ['mod3-www-noat', n => '_' + '.__._www.a_b.__._www.a_b'.repeat(n)],
      ['mod3-fnwww', n => '._.' + '.__a.__._www.c_d'.repeat(n)],
      ['mod3-fnemail', n => '._.' + '.__a.__._a'.repeat(n) + '@!'],
    ]) {
      gfm.parse(gen(50));
      const t10 = performance.now();
      gfm.parse(gen(1000));
      const dt1 = performance.now() - t10;
      const t20 = performance.now();
      gfm.parse(gen(2000));
      const dt2 = performance.now() - t20;
      assert.ok(dt2 < 250 && (dt2 < 30 || dt2 / Math.max(dt1, 1) < 3.2), `${name} non-linear: N=1k ${dt1.toFixed(1)}ms -> N=2k ${dt2.toFixed(1)}ms`);
    }
  });
});

describe('Audit #12 [P1-1]: CommonMark §2.2 expandBlockquoteTabs nested lists, multi-space markers, and fenced code', () => {
  it('preserves nested-list code blocks, multi-space marker columns, literal tabs in list fences, and O(n) scaling', () => {
    const cm = new Marked(COMMONMARK);
    const gfm = new Marked(DEFAULT_GFM);
    for (const m of [cm, gfm]) {
      // Nested list in blockquote: indented code block must not collapse to <hr>
      assert.strictEqual(
        m.parse('> -  - a\n>\n>\t\t\t- - -'),
        '<blockquote>\n<ul>\n<li><ul>\n<li><p>a</p>\n<pre><code> - - -\n</code></pre>\n</li>\n</ul>\n</li>\n</ul>\n</blockquote>\n',
      );
      // Multi-space bullet marker must not leave 2 spurious leading spaces on tabbed continuation
      assert.strictEqual(
        m.parse('>-   a\n> \tcode'),
        '<blockquote>\n<ul>\n<li>a\ncode</li>\n</ul>\n</blockquote>\n',
      );
      // Ordered list + fence inside blockquote preserves code-line column alignment
      assert.strictEqual(
        m.parse('>  1. a\n>\t\t---\n>\t ```\n>\t\t---\n>\t> ```'),
        '<blockquote>\n<ol>\n<li><h2>a</h2>\n</li>\n</ol>\n<pre><code>   ---\n&gt; ```\n</code></pre>\n</blockquote>\n',
      );
      // Fenced code inside blockquote list matches 20e15f0 indent (does not double-expand tab to 4 spaces)
      assert.strictEqual(
        m.parse('> - a\n>   ```\n>   \tcode\n>   ```'),
        '<blockquote>\n<ul>\n<li>a<pre><code>  code\n</code></pre>\n</li>\n</ul>\n</blockquote>\n',
      );
      // Nested blockquote fence inside tabbed blockquote list
      assert.strictEqual(
        m.parse('>\t-  - a\n>\t\t> ```'),
        '<blockquote>\n<ul>\n<li><ul>\n<li>a</li>\n</ul>\n<blockquote>\n<pre><code></code></pre>\n</blockquote>\n</li>\n</ul>\n</blockquote>\n',
      );
      // Tabbed lazy Setext underlines inside blockquote lists must not promote to headings
      assert.strictEqual(
        m.parse('>1. a\n> \t==='),
        '<blockquote>\n<ol>\n<li>a\n===</li>\n</ol>\n</blockquote>\n',
      );
      assert.strictEqual(
        m.parse('>-   a\n> \t--'),
        '<blockquote>\n<ul>\n<li>a\n--</li>\n</ul>\n</blockquote>\n',
      );
    }

    // Strict O(n) scaling on deep/long tabbed blockquote-list-fence inputs
    for (const [name, gen] of [
      ['bq-tab-list-lines', n => '>\t- a\n' + '>\t\tb\n'.repeat(n)],
      ['bq-tab-fence-lines', n => '> - a\n>   ```\n' + '>   \tx\n'.repeat(n) + '>   ```'],
    ]) {
      cm.parse(gen(50));
      const t1 = performance.now();
      cm.parse(gen(1500));
      const d1 = performance.now() - t1;
      const t2 = performance.now();
      cm.parse(gen(3000));
      const d2 = performance.now() - t2;
      assert.ok(d2 < 200 && (d2 < 25 || d2 / Math.max(d1, 1) < 3.2), `${name} non-linear: N=1.5k ${d1.toFixed(1)}ms -> N=3k ${d2.toFixed(1)}ms`);
    }
  });
});

describe('Audit #12 [P1-2]: GFM §6.9 leading-underscore extended email autolinks on useDelimStack', () => {
  it('matches mExt across all 66 leading-underscore email cases, preserves paragraph locality, and scales O(n)', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const mExt = new Marked({
      ...DEFAULT_GFM,
      extensions: [{ name: 'noop', level: 'inline', tokenizer() { return undefined; } }],
    });
    // 55 core parity cases + 9 extra corner cases where stock gfm === mExt
    const parityCases = [
      '_a_b@example.com',
      '__a_b@example.com',
      '_admin@example.com',
      '_@a.co',
      '___@a.co',
      '_www.a@b.c',
      '_www.a@b.c/foo',
      '__example.com___@a.co',
      '_a_@b.c',
      '_a_b@c.d_',
      '__a_b@c.d_',
      '_a@b.c _d_',
      '_a@b.c _d_ e_',
      '_@a._b.c',
      '_@a.b@c.d',
      '(_a_b@c.d)',
      '*_a_b@c.d*',
      '*_@a.co*',
      '<a href="x">_a@b.c</a>',
      '_a@b.c <a href="x">y',
      '_www.a@b.c/*foo*',
      '_www.a@b.c/[x](y)',
      '_www.a@b.c/`code`',
      '_www.a@b.c/\\*a\\*',
      '_www.a@b.c/https://x.com',
      '_www.a@b.c/a@b.c',
      '_www.a@b.c/_www.a@b.c/',
      '*_www.a@b.c/*foo**',
      '_www.a@b.c/&#65;',
      '_@a.b+@c.d',
      '_@a.b+c@d.e',
      '_@a.co@b.co@c.co',
      '_www.a@b.c/*foo* _d_',
      '_www.a@b.c/&#65; _d_',
      '_@a.co@b.co@c.co _d_',
      '*_www.a@b.c/*foo** _d_',
      '*_www.a@b.c/*foo** _d_ e_',
      '_www.a@b.c/._x_!x',
      '_www.a@b.c_',
      '_www.a@b.c/foo_',
      '_www.a@b.c/*foo*_',
      '_www.a@b.c/*foo* _d_ e_',
      '_www.a@b.c/._x_!x_',
      '__www.a@b.c/foo__',
      '_www.a@b.c/foo*a b*_',
      '_www.a@b.c/foo*a **b***_',
      '_www.a@b.c/foo _www.d@e.f/bar__',
      '_www.a@b.c/x**a _b@c.d**_',
      '_www.a@b._',
      '_www.a@b.c_x',
      '_www.a@b.c+d@e.f',
      'é_b@c.d',
      '<a href="x">_www.a@b.c/foo_</a>',
      '[_www.a@b.c/foo_](x)',
      '_www.a@b.c/foo <a href="x">_d@e.f</a>_',
      '_foo_@a.co',
      '_._@a.co_',
      '_.__@a.co_',
      '_.@a.co_',
      '_.@a.co',
      '[_www.a@b.c/[x](y)_](z)',
      '_a@b.c <pre>y',
      '___a@b.c_',
      '__a@b.c._._',
      'a._b@c.d_!',
      'a._b@c.d_x!',
      'a._b@c.d__!',
      // Pre-Commit Audit #1a/#1b: split both-flanking closer preserving origN (Rule 9/10) and skipping li.e in openMask
      '_a _b!___@c.d',
      '_a _b!____@c.d',
      '__a _b!____@c.d',
      '__a __b!_____@c.d',
      '_www.a@b.c/x _b!___@z.w',
      '_**_www.___.@b.c',
      '!__! _a!____@c.d',
      '!_! _a!___@c.d',
    ];
    for (const md of parityCases) {
      assert.strictEqual(gfm.parse(md), mExt.parse(md), `stock gfm !== mExt on: ${md}`);
    }
    // Core expected HTML checks + 2 CM §6.2 spec-compliant improvements over legacy mExt
    assert.strictEqual(gfm.parse('_a_b@example.com'), '<p><a href="mailto:_a_b@example.com">_a_b@example.com</a></p>\n');
    assert.strictEqual(gfm.parse('__www.a@b.c/foo_'), '<p>_<em><a href="http://www.a@b.c/foo">www.a@b.c/foo</a></em></p>\n');
    assert.strictEqual(gfm.parse('_.___.www.a@b.c/bar_'), '<p><em>.</em>_<em><a href="mailto:.www.a@b.c">.www.a@b.c</a>/bar</em></p>\n');

    // Paragraph locality: ordinary email (foo_bar@example.com) must never degrade unrelated emphasis
    // (and `_www.a.com/_x_` matches upstream 20e15f0 & mExt: inner `_x_` consumes trailing `_`, leaving outer `_` unmatched)
    assert.strictEqual(
      gfm.parse('_www.a.com/_x_ foo_bar@example.com'),
      '<p>_<a href="http://www.a.com/_x">www.a.com/_x</a>_ <a href="mailto:foo_bar@example.com">foo_bar@example.com</a></p>\n',
    );
    assert.strictEqual(gfm.parse('_www.a.com/_x_ foo_bar@example.com'), mExt.parse('_www.a.com/_x_ foo_bar@example.com'));
    assert.strictEqual(
      gfm.parse('**___</a></a>b~*! foo_bar@example.com'),
      '<p>**___</a></a>b~*! <a href="mailto:foo_bar@example.com">foo_bar@example.com</a></p>\n',
    );

    // Strict O(n) scaling & zero stack overflow on all 13 adversarial payloads
    for (const [name, gen] of [
      ['lead-und-at-bang', n => '_'.repeat(n) + '@!'],
      ['lead-und-at-repeat', n => '_@'.repeat(n)],
      ['lead-und-at-domain-und', n => '_@a._'.repeat(n)],
      ['lead-und-www-email-repeat', n => '_www.a@b.c/'.repeat(n)],
      ['lead-dund-www-email-repeat-u', n => '__www.a@b.c/'.repeat(n) + '_!'],
      ['lead-und-www-email-tail-em', n => '_www.a@b.c/'.repeat(n) + ' _d_'],
      ['lead-und-www-x-bang', n => '_www.a@b.c/'.repeat(n) + '._x_!x'],
      ['lead-und-www-nested-close', n => '_www.a@b.c/'.repeat(n) + '_'.repeat(n)],
      ['lead-und-www-nested-star-close', n => '_www.a@b.c/*a '.repeat(n) + '*'.repeat(n) + '_'.repeat(n)],
      ['deep-star-www-close', n => '_www.a@b.c/' + '*'.repeat(n) + 'a' + '*'.repeat(n) + '_'],
      ['nested-em-with-email', n => '***'.repeat(n) + 'a' + '**'.repeat(n) + ' foo_bar@example.com'],
      ['nested-em-around-email', n => '***'.repeat(n) + '_@a.b' + '**'.repeat(n)],
      ['lead-multi-at-repeat', n => '_@a.b@a.b'.repeat(n)],
      ['lead-dot-und-bad-at', n => '_.'.repeat(n) + '@b'],
      ['lead-dot-und-bad-dom-close', n => '_.'.repeat(n) + '@b.c_x' + '_'.repeat(n)],
      ['lead-at-dash-und-tail-at', n => '_@' + '-_'.repeat(n) + ' @x.y'],
    ]) {
      gfm.parse(gen(50));
      const t1 = performance.now();
      gfm.parse(gen(2000));
      const d1 = performance.now() - t1;
      const t2 = performance.now();
      gfm.parse(gen(4000));
      const d2 = performance.now() - t2;
      assert.ok(d2 < 300 && (d2 < 35 || d2 / Math.max(d1, 1) < 3.4), `${name} non-linear: N=2k ${d1.toFixed(1)}ms -> N=4k ${d2.toFixed(1)}ms`);
    }
  });
});

describe('Audit #13 [P1-1]: openMask preserves inner left-flanking delimiter openers in GFM email autolinks', () => {
  it('matches mExt & CommonMark across all 14 email reproducers, controls, and scales O(n)', () => {
    const gfm = new Marked(DEFAULT_GFM);
    const mExt = new Marked({
      ...DEFAULT_GFM,
      extensions: [{ name: 'noop', level: 'inline', tokenizer() { return undefined; } }],
    });
    const cases = [
      // 14 email reproducers where mExt === 20e15f0 === commonmark@0.31.2
      '_x ._a@b.c_',
      '_x +_a@b.c_',
      '_x -_a@b.c_',
      '_x a._b@c.d_',
      '_`c`+_a@b.c_',
      '_x a._b@c.d__',
      '__a ._b@c.d__',
      '__._a@b.c____',
      '_x mailto:._a@b.c_',
      '__x ._a@b.c_',
      '__x ._a@b.c___',
      '_x a._b@c.d_ e_',
      '_x ._a@b.c_ _d_',
      '*_x ._a@b.c_*',
      // Outer mixed delimiter + negative cache-boundary & URL-preservation controls
      '_._a@b.c__',
      '_a._b@c.d__',
      '*_x ._a@b.c*',
      '~_x ._a@b.c~',
      '*_x http://a.b/_c*',
      '*_x+http://a.b/_c*d @y.z',
      '*_x+https://a.b/_c*d @y.z',
      '**_x+http://a.b/_c**d @y.z',
      '~~_x+http://a.b/_c~~d @y.z',
      '*_x+http://a.b/_c@d.e*f',
      '*_x+http://a.b/_c*d@e.f',
      '*_x+a._b._c*d @y.z',
      '___*___b~___xmpp:__@b.c@b_c__',
      '_+https://x.y//___a@b.c',
      '_x ._a@b.c',
      '_x http://a.b/_c',
      '_x http://a.b/c_d_',
      '*x http://a.b/a*b*c*',
      // V6 audit blockers fixed by two-pass pairMap (V7):
      // (1) Pre-Commit #1: escaped inner `_` + `www.`/`http://` must keep outer `<strong>`
      '__b*www.a@b.c-\\_x/__\\_!',
      // (2) Pre-Commit #2 / Retro [P1-1]: inner `_` + excess closer before `@` must not swallow both `<em>`
      '_x ._a__@b.c',
      '_x a._b__@c.d',
      '__x ._a__@b.c',
      '__x a._b__@c.d',
      '__x ._a___@b.c',
      '_mailto:_a__@b.c',
      '__xmpp:_b___@d.e',
      '_a-_b___.@b.c',
      '___@b._b___@b.c+_!!**.',
      '_@b._www.+___@b.c_xwww.a@b.c',
      '_x ._a_@b.c',
      // (3) Retro [P1-2]: `f === 3` punctuation-flanked inner openers blocked by Rule 9/10
      '__x ._@b.c___',
      '_x .__@b.c___',
      '__x -_@b.c___',
      '_x .__+a@b.c___',
      '__x ._+a@b.c___',
      '__x mailto:._+a@b.c___',
      '__x xmpp:._+a@b.c___',
      '*_x .__+a@b.c___*',
      '~~_x .__+a@b.c___~~',
      '_mailto:__@b.c________',
      // (4) Retro [P1-3]: `http://`/`ftp://`/`www.` cache poisoning & email fallback
      '_x http://a_b.c/._d@e.f_',
      '_x http://a.b._c@d.e_',
      '_x ftp://a._b@c.d_',
      '_x www.a._b/._c@d.e_',
      '_x www.a._b@c.d_',
      '__x www.a._b@c.d__',
      '_x http://a.b/_c_(d)',
      '_x http://a.b/_c_',
      '*x http://a.b/*c*',
      '~~x http://a.b/~~c~~',
      // (5) `end === leadChk + 1` guard, nested `www.` retry (incl. path/query sep), orphaned closer
      '_x a@_b.c',
      '_x a@_@b.c',
      '_x www._www.a.b_._c_',
      '_x www._www.a.b._.c_d_',
      'www.a._www.b_c.d.e_/',
      'www.a._www.b_c.d.e_?x',
      '_a b._c@d.e f_ g_',
      '_a b._c@d.e f__@g.h',
      '_a b._c@d.e _f g__ h_',
      '_a@b.c._d@e.f_',
    ];
    for (const md of cases) {
      assert.strictEqual(gfm.parse(md), mExt.parse(md), `stock gfm !== mExt on: ${md}`);
    }
    // CommonMark 0.31.2 Rule 9/10 improvements over legacy mExt (`__` matches `__` cleanly as <strong>)
    assert.strictEqual(
      gfm.parse('__b+http://a.b/_x/__!a @z.w'),
      '<p><strong>b+<a href="http://a.b/_x/">http://a.b/_x/</a></strong>!a @z.w</p>\n',
    );
    assert.strictEqual(
      gfm.parse('__b*www.a@b.c/_x/__!a'),
      '<p><strong>b*<a href="http://www.a@b.c/_x/">www.a@b.c/_x/</a></strong>!a</p>\n',
    );
    assert.strictEqual(
      gfm.parse('***_____@b.c_*xmpp:._@b.c___'),
      '<p>***___<strong>@b.c_*xmpp:.<em>@b.c</em></strong></p>\n',
    );
    assert.strictEqual(gfm.parse('_x .__+a@b.c__'), '<p>_x .<strong><a href="mailto:+a@b.c">+a@b.c</a></strong></p>\n');
    assert.strictEqual(gfm.parse('_x .__-a@b.c__'), '<p>_x .<strong><a href="mailto:-a@b.c">-a@b.c</a></strong></p>\n');
    assert.strictEqual(gfm.parse('_x .__.a@b.c__'), '<p>_x .<strong><a href="mailto:.a@b.c">.a@b.c</a></strong></p>\n');
    assert.strictEqual(gfm.parse('_x .__@b.c__'), '<p>_x .<strong>@b.c</strong></p>\n');
    // V7l [P0-1] regressions: Pass-2 codespan/tag/autolink jumping over paired closer must pop stale pStack (no TypeError or URL truncation)
    const gfmSilent = new Marked({ ...DEFAULT_GFM, silent: true });
    for (const [md, expectSub] of [
      ['*a https://x.y/` b `c*`          www.a.b', '<a href="http://www.a.b">www.a.b</a>'],
      ['__a http://x.y/` b `c__`          www.a.b', '<a href="http://www.a.b">www.a.b</a>'],
      ['~~a http://x.y/` b `c~~`          www.a.b', '<a href="http://www.a.b">www.a.b</a>'],
      ['*a www.x.y/` b `c*`          www.a.b', '<a href="http://www.a.b">www.a.b</a>'],
      ['*a ftp://x.y/` b `c*`          www.a.b', '<a href="http://www.a.b">www.a.b</a>'],
      ['*www.a.b/` `x*`yyyy www.c.d', '<a href="http://www.c.d">www.c.d</a>'],
      ['_www.a.b/` `x_`yyyy www.c.d', '<a href="http://www.c.d">www.c.d</a>'],
      ['~~www.a.b/` `x~~`yyyy www.c.d', '<a href="http://www.c.d">www.c.d</a>'],
      ['*www.a.b/\\<?x*?>yyyyy www.c.d', '<a href="http://www.c.d">www.c.d</a>'],
      ['*www.a.b/\\<!--x*-->yyyyy www.c.d', '<a href="http://www.c.d">www.c.d</a>'],
      ['*www.a.b/\\<http://x*>yyyyy www.c.d', '<a href="http://www.c.d">www.c.d</a>'],
      ['*www.a.b/\\<![CDATA[x*]]>yyyyy www.c.d', '<a href="http://www.c.d">www.c.d</a>'],
      ['*www.a.b/` `x*`yyyyyy https://example.com', '<a href="https://example.com">https://example.com</a>'],
      ['*www.a.b/` `x*`y www.google.com', '<a href="http://www.google.com">www.google.com</a>'],
      ['*www.a.b/\\<!--x*--> www.example.com', '<a href="http://www.example.com">www.example.com</a>'],
      ['*www.a.b/\\<!--x*--> a@b.c', '<a href="mailto:a@b.c">a@b.c</a>'],
      ['*a *www.b.c/\\<!--x*--> y*', '<em><a href="http://www.b.c/%5C">www.b.c/\\</a><!--x*--> y</em>'],
      ['*outer *inner https://x.y/` b `c*` d*', '<em>inner <a href="https://x.y/%60">https://x.y/`</a> b <code>c*</code> d</em>'],
    ]) {
      const html = gfm.parse(md);
      assert.strictEqual(html, gfmSilent.parse(md), `silent mismatch on: ${md}`);
      assert.ok(html.includes(expectSub), `missing ${expectSub} in ${html} for ${md}`);
    }
    assert.ok(gfm.parseInline('*www.a.b/` `x*`yyyy www.c.d').includes('<a href="http://www.c.d">www.c.d</a>'));
    assert.strictEqual(gfm.parse('_x ._a@b.c_'), '<p>_x .<em><a href="mailto:a@b.c">a@b.c</a></em></p>\n');
    assert.strictEqual(gfm.parse('_x ._a__@b.c'), '<p><em>x .<em>a</em></em>@b.c</p>\n');
    assert.strictEqual(gfm.parse('__x ._@b.c___'), '<p><strong>x .<em>@b.c</em></strong></p>\n');
    assert.strictEqual(gfm.parse('_x a._b@c.d__'), '<p><em>x a.<em><a href="mailto:b@c.d">b@c.d</a></em></em></p>\n');
    assert.strictEqual(gfm.parse('__a ._b@c.d__'), '<p>_<em>a .<em><a href="mailto:b@c.d">b@c.d</a></em></em></p>\n');
    assert.strictEqual(gfm.parse('__._a@b.c____'), '<p><strong>.<em><a href="mailto:a@b.c">a@b.c</a></em></strong>_</p>\n');

    for (const [name, gen] of [
      ['outer-und-dot-und-at-close', n => '_ ' + '._'.repeat(n) + '@b.c' + '_'.repeat(n)],
      ['outer-und-dot-und-bad-dom-xu', n => '_ ' + '._'.repeat(n) + 'a@b_' + 'x_'.repeat(n)],
      ['outer-und-repeated-inner-mail', n => '_ ' + 'a._b@c.d_ '.repeat(n)],
      ['nested-dot-und-a-bad-dom', n => '._a'.repeat(n) + '@b.c_x' + '_'.repeat(n)],
      ['nested-dot-und-a-dot-end', n => '._a'.repeat(n) + '@b.' + '_'.repeat(n)],
      ['nested-dot-und-a-valid-email', n => '._a'.repeat(n) + '@b.c' + '_'.repeat(n)],
      ['nested-dot-und-a-x-close', n => '._a'.repeat(n) + '@b.c_x' + 'x_'.repeat(n)],
      ['outer-und-dot-und-a-bad-dom', n => '_ ' + '._a'.repeat(n) + '@b.c_x' + '_'.repeat(n)],
      ['nested-email-dot-close-suffix', n => '_' + '._a'.repeat(n) + '@b' + '.c__'.repeat(n)],
      ['nested-email-hyphen-close', n => '__' + '.__a'.repeat(n) + '@b.' + 'c___-'.repeat(n)],
      ['nested-www-dot-und-close', n => '_' + '._www.a.'.repeat(n) + 'b_c' + '.d_e_.'.repeat(n)],
      ['nested-www-dash-und-close', n => '_' + '._www.a.'.repeat(n) + 'b_c' + '-d_e_-'.repeat(n)],
      ['nested-www-sibling-bad', n => '_' + '._www.z_._www.a.'.repeat(n) + 'b_' + 'y-_'.repeat(n)],
      ['nested-www-slash-path-close', n => '_' + '._www.'.repeat(n) + 'a_b/' + 'x.y.z_'.repeat(n)],
      ['same-end-www-dots-4n', n => '__www.x._' + 'a_www.b_'.repeat(n) + 'c' + '.'.repeat(4 * n) + '_.e_'],
      ['same-end-www-alpha-4n', n => '__www.x._' + 'a_www.b_'.repeat(n) + 'c' + 'd'.repeat(4 * n) + '_.e_'],
      ['same-end-www-interleaved-c', n => '__www.x._' + 'a_www.b_._c_'.repeat(n) + 'd'.repeat(4 * n) + '_.e_'],
    ]) {
      gfm.parse(gen(50));
      const t1 = performance.now();
      gfm.parse(gen(2000));
      const d1 = performance.now() - t1;
      const t2 = performance.now();
      gfm.parse(gen(4000));
      const d2 = performance.now() - t2;
      assert.ok(d2 < 350 && (d2 < 35 || d2 / Math.max(d1, 1) < 3.4), `${name} non-linear: N=2k ${d1.toFixed(1)}ms -> N=4k ${d2.toFixed(1)}ms`);
    }
  });
});
