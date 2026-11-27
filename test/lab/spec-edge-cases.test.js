import assert from 'node:assert';
import { describe, it } from 'node:test';
import { Lexer, Marked, Parser } from '../../lib/marked.esm.js';

const DEFAULT_GFM = { gfm: true, breaks: false, pedantic: false };
const COMMONMARK = { gfm: false, breaks: false, pedantic: false };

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
