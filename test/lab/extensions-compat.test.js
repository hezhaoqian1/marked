import assert from 'node:assert';
import { describe, it } from 'node:test';
import hljs from 'highlight.js';
import { markedHighlight } from 'marked-highlight';
import { Hooks, Lexer, Marked, Parser, TextRenderer, Tokenizer } from '../../lib/marked.esm.js';

const DEFAULT_GFM = { gfm: true, breaks: false, pedantic: false };

describe('ecosystem extension compatibility gate (marked.use)', () => {
  describe('1. code highlighting (marked-highlight + highlight.js)', () => {
    it('highlights fenced JS, JSON, and unknown languages synchronously across top-level, lists, and blockquotes', () => {
      const m = new Marked(
        markedHighlight({
          emptyLangClass: 'hljs',
          langPrefix: 'hljs language-',
          highlight(code, lang) {
            const language = hljs.getLanguage(lang) ? lang : 'plaintext';
            return hljs.highlight(code, { language }).value;
          },
        }),
      );

      const md = [
        '```js',
        'const answer = 42;',
        '```',
        '',
        '- Item with JSON:',
        '',
        '  ```json',
        '  {"ok": true}',
        '  ```',
        '',
        '> ```unknownlang',
        '> raw <tag> & text',
        '> ```',
      ].join('\n');

      const html = m.parse(md);
      assert.ok(html.includes('<pre><code class="hljs language-js">'));
      assert.ok(html.includes('<span class="hljs-keyword">const</span>'));
      assert.ok(html.includes('<span class="hljs-number">42</span>'));
      assert.ok(html.includes('<pre><code class="hljs language-json">'));
      assert.ok(html.includes('<span class="hljs-attr">&quot;ok&quot;</span>'));
      assert.ok(html.includes('<pre><code class="hljs language-unknownlang">'));
      assert.ok(html.includes('raw &lt;tag&gt; &amp; text'));
      assert.ok(!html.includes('&amp;lt;'), 'highlighted HTML must not be double-escaped');
    });

    it('supports async markedHighlight returning Promise<string>', async() => {
      const m = new Marked(
        markedHighlight({
          async: true,
          emptyLangClass: 'hljs',
          langPrefix: 'hljs language-',
          async highlight(code, lang) {
            await Promise.resolve();
            const language = hljs.getLanguage(lang) ? lang : 'plaintext';
            return hljs.highlight(code, { language }).value;
          },
        }),
      );

      const pending = m.parse('```js\nfunction add(a, b) { return a + b; }\n```');
      assert.ok(pending instanceof Promise, 'async markedHighlight parse() must return a Promise');
      const html = await pending;
      assert.ok(html.includes('<pre><code class="hljs language-js">'));
      assert.ok(html.includes('<span class="hljs-keyword">function</span>'));
      assert.ok(html.includes('<span class="hljs-keyword">return</span>'));
    });

    it('supports custom renderer.code override with return false fallback to default renderer', () => {
      const m = new Marked(DEFAULT_GFM);
      m.use({
        renderer: {
          code({ text, lang }) {
            if (lang === 'diagram') {
              return '<figure class="diagram"><pre>' + text + '</pre></figure>\n';
            }
            return false;
          },
        },
      });

      const md = '```diagram\nA -> B\n```\n\n```js\nconst x = 1;\n```\n';
      assert.strictEqual(
        m.parse(md),
        '<figure class="diagram"><pre>A -> B</pre></figure>\n'
        + '<pre><code class="language-js">const x = 1;\n</code></pre>\n',
      );
    });
  });

  describe('2. heading IDs & TOC (marked-gfm-heading-id pattern)', () => {
    it('generates deduplicated heading slugs, collects TOC via walkTokens, and resets via hooks.preprocess per parse()', () => {
      const slugCounts = new Map();
      const toc = [];
      const slugify = (raw) => raw
        .toLowerCase()
        .trim()
        .replace(/[^\w\s-]/g, '')
        .replace(/\s+/g, '-');

      const m = new Marked(DEFAULT_GFM);
      m.use({
        hooks: {
          preprocess(markdown) {
            slugCounts.clear();
            toc.length = 0;
            return markdown;
          },
        },
        walkTokens(token) {
          if (token.type === 'heading') {
            const base = slugify(token.text);
            const seen = slugCounts.get(base) || 0;
            slugCounts.set(base, seen + 1);
            token.slug = seen === 0 ? base : base + '-' + seen;
            toc.push({ depth: token.depth, id: token.slug, text: token.text });
          }
        },
        renderer: {
          heading(token) {
            const innerHtml = this.parser.parseInline(token.tokens);
            return '<h' + token.depth + ' id="' + token.slug + '">' + innerHtml + '</h' + token.depth + '>\n';
          },
        },
      });

      const md = [
        '# Foo',
        '',
        '## Foo',
        '',
        '### **Foo** `bar`',
        '',
        '#### Foo',
      ].join('\n');

      const expected = [
        '<h1 id="foo">Foo</h1>',
        '<h2 id="foo-1">Foo</h2>',
        '<h3 id="foo-bar"><strong>Foo</strong> <code>bar</code></h3>',
        '<h4 id="foo-2">Foo</h4>',
        '',
      ].join('\n');

      const expectedToc = [
        { depth: 1, id: 'foo', text: 'Foo' },
        { depth: 2, id: 'foo-1', text: 'Foo' },
        { depth: 3, id: 'foo-bar', text: '**Foo** `bar`' },
        { depth: 4, id: 'foo-2', text: 'Foo' },
      ];

      assert.strictEqual(m.parse(md), expected);
      assert.deepStrictEqual(toc, expectedToc);
      // Second parse must reset duplicate counters and TOC cleanly via hooks.preprocess
      assert.strictEqual(m.parse(md), expected);
      assert.deepStrictEqual(toc, expectedToc);
    });
  });

  describe('3. footnotes (marked-footnote pattern: startBlock + startInline + childTokens + hooks)', () => {
    it('clips paragraphs and inlineText cleanly, walks childTokens, and renders footnote appendix', () => {
      let defs = new Map();
      let refOrder = [];
      let refIndex = new Map();

      const m = new Marked(DEFAULT_GFM);
      m.use({
        hooks: {
          preprocess(markdown) {
            defs = new Map();
            refOrder = [];
            refIndex = new Map();
            return markdown;
          },
          processAllTokens(tokens) {
            return tokens;
          },
          postprocess(html) {
            if (refOrder.length === 0) {
              return html;
            }
            const items = refOrder.map((id) => {
              const defToken = defs.get(id);
              const body = defToken ? m.parser(defToken.tokens).trim() : '';
              return '<li id="fn-' + id + '">' + body + '</li>';
            });
            return html + '<section class="footnotes"><ol>\n' + items.join('\n') + '\n</ol></section>\n';
          },
        },
        walkTokens(token) {
          if (token.type === 'footnoteDef') {
            defs.set(token.id, token);
          } else if (token.type === 'footnoteRef' && !refIndex.has(token.id)) {
            refOrder.push(token.id);
            refIndex.set(token.id, refOrder.length);
          }
        },
        extensions: [
          {
            name: 'footnoteDef',
            level: 'block',
            start(src) {
              return src.match(/^\[\^[^\]]+\]:/m)?.index;
            },
            tokenizer(src) {
              const match = /^\[\^([^\]]+)\]:[ \t]+([^\n]+(?:\n {2,}[^\n]+)*)(?:\n|$)/.exec(src);
              if (!match) {
                return undefined;
              }
              const body = match[2].replace(/\n {2}/g, '\n');
              const tokens = [];
              this.lexer.blockTokens(body, tokens);
              return {
                type: 'footnoteDef',
                raw: match[0],
                id: match[1],
                tokens,
              };
            },
            childTokens: ['tokens'],
            renderer() {
              return '';
            },
          },
          {
            name: 'footnoteRef',
            level: 'inline',
            start(src) {
              return src.indexOf('[^');
            },
            tokenizer(src) {
              const match = /^\[\^([^\]]+)\](?!:)/.exec(src);
              if (!match) {
                return undefined;
              }
              return {
                type: 'footnoteRef',
                raw: match[0],
                id: match[1],
              };
            },
            renderer(token) {
              const num = refIndex.get(token.id) || 0;
              return '<sup><a href="#fn-' + token.id + '" id="fnref-' + token.id + '">' + num + '</a></sup>';
            },
          },
        ],
      });

      // Intentionally place footnoteDef immediately after paragraph (no blank line) to test startBlock clipping
      const md = [
        'Alpha[^a] and beta[^b].',
        '[^a]: First *note* with `code`',
        '[^b]: Second **note**',
      ].join('\n');

      const html = m.parse(md);
      assert.strictEqual(
        html,
        '<p>Alpha<sup><a href="#fn-a" id="fnref-a">1</a></sup> and beta<sup><a href="#fn-b" id="fnref-b">2</a></sup>.</p>\n'
        + '<section class="footnotes"><ol>\n'
        + '<li id="fn-a"><p>First <em>note</em> with <code>code</code></p></li>\n'
        + '<li id="fn-b"><p>Second <strong>note</strong></p></li>\n'
        + '</ol></section>\n',
      );
    });
  });

  describe('4. math / KaTeX (marked-katex-extension pattern with hooks.emStrongMask)', () => {
    it('masks inline math via emStrongMask and renders block & inline math across paragraphs, lists, blockquotes, and tables', () => {
      const m = new Marked(DEFAULT_GFM);
      m.use({
        hooks: {
          emStrongMask(src) {
            return src.replace(/\$([^\s$](?:[^$\n]*?[^\s$])?)\$/g, (match) => {
              return '[' + 'a'.repeat(match.length - 2) + ']';
            });
          },
        },
        extensions: [
          {
            name: 'blockMath',
            level: 'block',
            start(src) {
              return src.indexOf('$$');
            },
            tokenizer(src) {
              const match = /^\$\$\n([\s\S]+?)\n\$\$(?:\n|$)/.exec(src);
              if (!match) {
                return undefined;
              }
              return {
                type: 'blockMath',
                raw: match[0],
                text: match[1],
              };
            },
            renderer(token) {
              return '<div class="katex-display">' + token.text + '</div>\n';
            },
          },
          {
            name: 'inlineMath',
            level: 'inline',
            start(src) {
              return src.indexOf('$');
            },
            tokenizer(src) {
              const match = /^\$([^\s$](?:[^$\n]*?[^\s$])?)\$/.exec(src);
              if (!match) {
                return undefined;
              }
              return {
                type: 'inlineMath',
                raw: match[0],
                text: match[1],
              };
            },
            renderer(token) {
              return '<span class="katex">' + token.text + '</span>';
            },
          },
        ],
      });

      // Adjacent math spans with _ and * must NOT trigger <em> or <strong> across spans
      assert.strictEqual(
        m.parse('Let $a_1 * b_2$ and $c_1 * d_2$ hold.'),
        '<p>Let <span class="katex">a_1 * b_2</span> and <span class="katex">c_1 * d_2</span> hold.</p>\n',
      );

      // Emphasis outside math still works normally
      assert.strictEqual(
        m.parse('*italic* $x_1 + y_2$ **bold**'),
        '<p><em>italic</em> <span class="katex">x_1 + y_2</span> <strong>bold</strong></p>\n',
      );

      // Block math
      assert.strictEqual(
        m.parse('$$\n\\sum_{i=1}^n x_i * y_i\n$$\n'),
        '<div class="katex-display">\\sum_{i=1}^n x_i * y_i</div>\n',
      );

      // Math inside lists, blockquotes, and GFM tables
      const composite = [
        '- List math $a_1$ and $b_2$',
        '',
        '> Quote math $c_1 * d_2$',
        '',
        '| Expr | Val |',
        '| --- | --- |',
        '| $e_1$ | $f_2$ |',
      ].join('\n');

      const html = m.parse(composite);
      assert.ok(html.includes('<li>List math <span class="katex">a_1</span> and <span class="katex">b_2</span></li>'));
      assert.ok(html.includes('<blockquote>\n<p>Quote math <span class="katex">c_1 * d_2</span></p>\n</blockquote>'));
      assert.ok(html.includes('<td><span class="katex">e_1</span></td>\n<td><span class="katex">f_2</span></td>'));
      assert.ok(!html.includes('<em>'), 'underscores/asterisks inside math must never become <em>');
    });
  });

  describe('5. GitHub alerts / admonitions (marked-alert pattern)', () => {
    it('transforms [!NOTE] and [!WARNING] blockquotes via walkTokens + renderer.blockquote with return false fallback', () => {
      const m = new Marked(DEFAULT_GFM);
      m.use({
        walkTokens(token) {
          if (token.type !== 'blockquote' || !Array.isArray(token.tokens) || token.tokens.length === 0) {
            return;
          }
          const first = token.tokens[0];
          if (first.type !== 'paragraph' || !Array.isArray(first.tokens) || first.tokens.length === 0) {
            return;
          }
          const head = first.tokens[0];
          if (head.type !== 'text') {
            return;
          }
          const match = /^\[!(NOTE|WARNING|TIP)\](?:\n|$)/.exec(head.text);
          if (!match) {
            return;
          }
          token.alertType = match[1].toLowerCase();
          token.alertTitle = match[1][0] + match[1].slice(1).toLowerCase();
          head.text = head.text.slice(match[0].length);
          head.raw = head.raw.slice(match[0].length);
        },
        renderer: {
          blockquote(token) {
            if (!token.alertType) {
              return false;
            }
            const body = this.parser.parse(token.tokens);
            return '<div class="markdown-alert markdown-alert-' + token.alertType + '">\n'
              + '<p class="markdown-alert-title">' + token.alertTitle + '</p>\n'
              + body
              + '</div>\n';
          },
        },
      });

      const md = [
        '> [!NOTE]',
        '> Important **detail**',
        '',
        '> [!WARNING]',
        '> Watch *out*',
        '',
        '> Plain blockquote',
      ].join('\n');

      assert.strictEqual(
        m.parse(md),
        '<div class="markdown-alert markdown-alert-note">\n'
        + '<p class="markdown-alert-title">Note</p>\n'
        + '<p>Important <strong>detail</strong></p>\n'
        + '</div>\n'
        + '<div class="markdown-alert markdown-alert-warning">\n'
        + '<p class="markdown-alert-title">Warning</p>\n'
        + '<p>Watch <em>out</em></p>\n'
        + '</div>\n'
        + '<blockquote>\n<p>Plain blockquote</p>\n</blockquote>\n',
      );
    });
  });

  describe('6. direct tokenizer.* overrides, return false fallbacks & scoped rule mutations', () => {
    it('invokes custom tokenizer overrides for all 11 block & inline methods without fast-path bypass', () => {
      // 1. paragraph
      {
        const m = new Marked(DEFAULT_GFM);
        m.use({
          tokenizer: {
            paragraph(src) {
              if (src.startsWith('CUSTOM_PARA')) {
                const raw = 'CUSTOM_PARA';
                return { type: 'paragraph', raw, text: 'INTERCEPTED', tokens: [{ type: 'text', raw: 'INTERCEPTED', text: 'INTERCEPTED' }] };
              }
              return false;
            },
          },
        });
        assert.strictEqual(m.parse('CUSTOM_PARA\n\nnormal para'), '<p>INTERCEPTED</p>\n<p>normal para</p>\n');
      }

      // 2. heading
      {
        const m = new Marked(DEFAULT_GFM);
        m.use({
          tokenizer: {
            heading(src) {
              if (src.startsWith('# CUSTOM')) {
                const raw = '# CUSTOM';
                return { type: 'heading', raw, depth: 6, text: 'CUSTOM', tokens: [{ type: 'text', raw: 'CUSTOM', text: 'CUSTOM' }] };
              }
              return false;
            },
          },
        });
        assert.strictEqual(m.parse('# CUSTOM\n\n## Normal'), '<h6>CUSTOM</h6>\n<h2>Normal</h2>\n');
      }

      // 3. list
      {
        const m = new Marked(DEFAULT_GFM);
        m.use({
          tokenizer: {
            list(src) {
              if (src.startsWith('- custom')) {
                return {
                  type: 'list',
                  raw: '- custom',
                  ordered: false,
                  start: '',
                  loose: false,
                  items: [{
                    type: 'list_item',
                    raw: '- custom',
                    task: false,
                    loose: false,
                    text: 'REPLACED',
                    tokens: [{ type: 'text', raw: 'REPLACED', text: 'REPLACED' }],
                  }],
                };
              }
              return false;
            },
          },
        });
        assert.strictEqual(m.parse('- custom\n\n* normal'), '<ul>\n<li>REPLACED</li>\n</ul>\n<ul>\n<li>normal</li>\n</ul>\n');
      }

      // 4. blockquote
      {
        const m = new Marked(DEFAULT_GFM);
        m.use({
          tokenizer: {
            blockquote(src) {
              if (src.startsWith('> custom')) {
                return {
                  type: 'blockquote',
                  raw: '> custom',
                  text: 'CUSTOM_BQ',
                  tokens: [{ type: 'paragraph', raw: 'CUSTOM_BQ', text: 'CUSTOM_BQ', tokens: [{ type: 'text', raw: 'CUSTOM_BQ', text: 'CUSTOM_BQ' }] }],
                };
              }
              return false;
            },
          },
        });
        assert.strictEqual(
          m.parse('> custom\n\n> normal'),
          '<blockquote>\n<p>CUSTOM_BQ</p>\n</blockquote>\n<blockquote>\n<p>normal</p>\n</blockquote>\n',
        );
      }

      // 5. table
      {
        const m = new Marked(DEFAULT_GFM);
        m.use({
          tokenizer: {
            table(src) {
              if (src.startsWith('K | V\n')) {
                const tok = Tokenizer.prototype.table.call(this, src);
                if (tok) {
                  tok.header[0].tokens = [{ type: 'text', raw: 'KEY', text: 'KEY' }];
                  return tok;
                }
              }
              return false;
            },
          },
        });
        const html = m.parse('K | V\n--- | ---\n1 | 2\n\nA | B\n--- | ---\n3 | 4');
        assert.ok(html.includes('<th>KEY</th>\n<th>V</th>'));
        assert.ok(html.includes('<th>A</th>\n<th>B</th>'));
      }

      // 6. lheading
      {
        const m = new Marked(DEFAULT_GFM);
        m.use({
          tokenizer: {
            lheading(src) {
              if (src.startsWith('CustomSetext\n===')) {
                return {
                  type: 'heading',
                  raw: 'CustomSetext\n===',
                  depth: 1,
                  text: 'LHEAD_OK',
                  tokens: [{ type: 'text', raw: 'LHEAD_OK', text: 'LHEAD_OK' }],
                };
              }
              return false;
            },
          },
        });
        assert.strictEqual(m.parse('CustomSetext\n===\n\nNormalSetext\n---'), '<h1>LHEAD_OK</h1>\n<h2>NormalSetext</h2>\n');
      }

      // 7. inlineText
      {
        const m = new Marked(DEFAULT_GFM);
        m.use({
          tokenizer: {
            inlineText(src) {
              if (src.startsWith('@@')) {
                return { type: 'text', raw: '@@', text: 'AT_AT' };
              }
              return false;
            },
          },
        });
        assert.strictEqual(m.parseInline('@@ *ok* plain'), 'AT_AT <em>ok</em> plain');
      }

      // 8. emStrong
      {
        const m = new Marked(DEFAULT_GFM);
        m.use({
          tokenizer: {
            emStrong(src) {
              if (src.startsWith('*custom*')) {
                return {
                  type: 'strong',
                  raw: '*custom*',
                  text: 'custom',
                  tokens: [{ type: 'text', raw: 'custom', text: 'custom' }],
                };
              }
              return false;
            },
          },
        });
        assert.strictEqual(m.parseInline('*custom* and *normal*'), '<strong>custom</strong> and <em>normal</em>');
      }

      // 9. link
      {
        const m = new Marked(DEFAULT_GFM);
        m.use({
          tokenizer: {
            link(src) {
              if (src.startsWith('[custom](u)')) {
                return {
                  type: 'link',
                  raw: '[custom](u)',
                  href: '/rewritten',
                  title: null,
                  text: 'custom',
                  tokens: [{ type: 'text', raw: 'custom', text: 'custom' }],
                };
              }
              return false;
            },
          },
        });
        assert.strictEqual(
          m.parseInline('[custom](u) and [ok](https://example.com)'),
          '<a href="/rewritten">custom</a> and <a href="https://example.com">ok</a>',
        );
      }

      // 10. codespan
      {
        const m = new Marked(DEFAULT_GFM);
        m.use({
          tokenizer: {
            codespan(src) {
              if (src.startsWith('`custom`')) {
                return { type: 'codespan', raw: '`custom`', text: 'CUSTOM' };
              }
              return false;
            },
          },
        });
        assert.strictEqual(m.parseInline('`custom` and `normal`'), '<code>CUSTOM</code> and <code>normal</code>');
      }

      // 11. url
      {
        const m = new Marked(DEFAULT_GFM);
        m.use({
          tokenizer: {
            url(src) {
              if (src.startsWith('https://custom.test')) {
                return {
                  type: 'link',
                  raw: 'https://custom.test',
                  href: 'https://redirect.test',
                  text: 'https://custom.test',
                  autolink: true,
                  tokens: [{ type: 'text', raw: 'https://custom.test', text: 'https://custom.test' }],
                };
              }
              return false;
            },
          },
        });
        assert.strictEqual(
          m.parseInline('https://custom.test and https://example.com'),
          '<a href="https://redirect.test">https://custom.test</a> and <a href="https://example.com">https://example.com</a>',
        );
      }
    });

    it('invokes all 11 return-false spy overrides and matches stock Marked byte-for-byte', () => {
      const methods = [
        'paragraph', 'heading', 'list', 'blockquote', 'table', 'lheading',
        'inlineText', 'emStrong', 'link', 'codespan', 'url',
      ];
      const counts = Object.fromEntries(methods.map((k) => [k, 0]));
      const tokenizerPatch = {};
      for (const name of methods) {
        tokenizerPatch[name] = function() {
          counts[name]++;
          return false;
        };
      }

      const spied = new Marked(DEFAULT_GFM);
      spied.use({ tokenizer: tokenizerPatch });
      const stock = new Marked(DEFAULT_GFM);

      const md = [
        '# ATX Heading',
        '',
        'Setext Heading',
        '---',
        '',
        'Paragraph with *em*, **strong**, [link](https://example.com), `code`, and https://gfm.example.org.',
        '',
        '> Quoted line',
        '',
        '- List item 1',
        '- List item 2',
        '',
        '| H1 | H2 |',
        '| --- | --- |',
        '| c1 | c2 |',
      ].join('\n');

      assert.strictEqual(spied.parse(md), stock.parse(md));
      for (const name of methods) {
        assert.ok(counts[name] > 0, 'expected return-false spy to be invoked for tokenizer.' + name);
      }
    });

    it('supports scoped rules.block.* and rules.inline.* overrides without polluting fresh Marked instances', () => {
      const custom = new Marked(DEFAULT_GFM);
      custom.use({
        tokenizer: {
          heading(src) {
            const origRules = this.rules;
            this.rules = {
              ...origRules,
              block: {
                ...origRules.block,
                heading: /^ {0,3}(%{1,6})(?=\s|$)(.*)(?:\n+|$)/,
              },
            };
            try {
              return Tokenizer.prototype.heading.call(this, src);
            } finally {
              this.rules = origRules;
            }
          },
          codespan(src) {
            const origRules = this.rules;
            const origCode = origRules.inline.code;
            this.rules = {
              ...origRules,
              inline: {
                ...origRules.inline,
                code: new RegExp(origCode.source, origCode.flags),
              },
            };
            try {
              return Tokenizer.prototype.codespan.call(this, src);
            } finally {
              this.rules = origRules;
            }
          },
        },
      });

      assert.strictEqual(custom.parse('%% Percent Heading with `code`'), '<h2>Percent Heading with <code>code</code></h2>\n');
      assert.strictEqual(new Marked(DEFAULT_GFM).parse('%% Percent Heading with `code`'), '<p>%% Percent Heading with <code>code</code></p>\n');
    });
  });

  describe('7. full hooks pipeline, walkTokens, TextRenderer & non-string ParserOutput', () => {
    it('executes full sync hooks pipeline in order and passes block=false on parseInline', () => {
      const events = [];
      const m = new Marked(DEFAULT_GFM);
      m.use({
        hooks: {
          preprocess(markdown) {
            events.push('preprocess');
            return markdown.replace('TOKEN', 'world');
          },
          provideLexer(block) {
            events.push('provideLexer:block=' + String(block));
            return block ? Lexer.lex : Lexer.lexInline;
          },
          processAllTokens(tokens) {
            events.push('processAllTokens');
            return tokens;
          },
          postprocess(html) {
            events.push('postprocess');
            return '<article>' + html + '</article>';
          },
        },
        walkTokens(token) {
          if (token.type === 'strong') {
            events.push('walkTokens:strong');
          }
        },
      });
      m.use({
        hooks: {
          provideParser(block) {
            events.push('provideParser:block=' + String(block));
            return block ? Parser.parse : Parser.parseInline;
          },
        },
      });

      const blockHtml = m.parse('Hello **TOKEN**');
      assert.strictEqual(blockHtml, '<article><p>Hello <strong>world</strong></p>\n</article>');
      assert.deepStrictEqual(events, [
        'preprocess',
        'provideLexer:block=true',
        'processAllTokens',
        'walkTokens:strong',
        'provideParser:block=true',
        'postprocess',
      ]);

      events.length = 0;
      const inlineHtml = m.parseInline('Hi **TOKEN**');
      assert.strictEqual(inlineHtml, '<article>Hi <strong>world</strong></article>');
      assert.deepStrictEqual(events, [
        'preprocess',
        'provideLexer:block=false',
        'processAllTokens',
        'walkTokens:strong',
        'provideParser:block=false',
        'postprocess',
      ]);
    });

    it('executes full async hooks + async walkTokens pipeline in order for parse and parseInline', async() => {
      const events = [];
      const m = new Marked({ ...DEFAULT_GFM, async: true });
      m.use({
        async: true,
        hooks: {
          async preprocess(markdown) {
            await Promise.resolve();
            events.push('preprocess');
            return markdown;
          },
          async processAllTokens(tokens) {
            await Promise.resolve();
            events.push('processAllTokens');
            return tokens;
          },
          async postprocess(html) {
            await Promise.resolve();
            events.push('postprocess');
            return html.trim();
          },
        },
        async walkTokens(token) {
          if (token.type === 'em') {
            await Promise.resolve();
            events.push('walkTokens:em');
            token.tokens[0].text = token.tokens[0].text.toUpperCase();
          }
        },
      });

      const out = await m.parse('Async *hello*');
      assert.strictEqual(out, '<p>Async <em>HELLO</em></p>');
      assert.deepStrictEqual(events, ['preprocess', 'processAllTokens', 'walkTokens:em', 'postprocess']);

      events.length = 0;
      const inlineOut = await m.parseInline('Inline *world*');
      assert.strictEqual(inlineOut, 'Inline <em>WORLD</em>');
      assert.deepStrictEqual(events, ['preprocess', 'processAllTokens', 'walkTokens:em', 'postprocess']);
    });

    it('supports custom TextRenderer for plain-text inline extraction', () => {
      class BracketCodeTextRenderer extends TextRenderer {
        codespan({ text }) {
          return '[' + text + ']';
        }
      }
      const tokens = Lexer.lexInline('**bold** _em_ `code` [link](https://example.com)');
      const parser = new Parser({ ...DEFAULT_GFM });
      const textRenderer = new BracketCodeTextRenderer();
      textRenderer.parser = parser;
      assert.strictEqual(parser.parseInline(tokens, textRenderer), 'bold em [code] link');
      assert.strictEqual(parser.parseInline(tokens, parser.textRenderer), 'bold em code link');
    });

    it('supports non-string ParserOutput via provideParser and postprocess', () => {
      const m = new Marked(DEFAULT_GFM);
      m.use({
        hooks: {
          provideParser(block) {
            return (tokens) => tokens
              .filter((t) => t.type !== 'space')
              .map((t) => ({ kind: t.type, raw: t.raw, block }));
          },
          postprocess(nodes) {
            return { count: nodes.length, nodes };
          },
        },
      });

      const structured = m.parse('# Title\n\nBody text');
      assert.deepStrictEqual(structured, {
        count: 2,
        nodes: [
          { kind: 'heading', raw: '# Title', block: true },
          { kind: 'paragraph', raw: 'Body text', block: true },
        ],
      });
    });
  });

  describe('8. lethal fast-path edge cases (D6 hard gate for sticky/scanner/char-dispatch)', () => {
    it('1) calls hooks.emStrongMask even on plain text with no [, <, backtick, or backslash (and even with no delimiters)', () => {
      let maskCalls = 0;
      const m = new Marked(DEFAULT_GFM);
      m.use({
        hooks: {
          emStrongMask(src) {
            maskCalls++;
            return src.replace(/\$([^\s$](?:[^$\n]*?[^\s$])?)\$/g, (match) => {
              return '[' + 'a'.repeat(match.length - 2) + ']';
            });
          },
        },
        extensions: [
          {
            name: 'inlineMath',
            level: 'inline',
            start(src) {
              return src.indexOf('$');
            },
            tokenizer(src) {
              const match = /^\$([^\s$](?:[^$\n]*?[^\s$])?)\$/.exec(src);
              if (!match) {
                return undefined;
              }
              return { type: 'inlineMath', raw: match[0], text: match[1] };
            },
            renderer(token) {
              return '<span class="math">' + token.text + '</span>';
            },
          },
        ],
      });

      // Pure plain text with ZERO [, <, `, \ characters
      assert.strictEqual(
        m.parse('Plain $a_1 + b_2$ and $c_1 + d_2$ only'),
        '<p>Plain <span class="math">a_1 + b_2</span> and <span class="math">c_1 + d_2</span> only</p>\n',
      );
      assert.ok(maskCalls >= 1, 'emStrongMask must be called on plain text with _ inside math');

      // Even with ZERO *, _, ~ delimiters anywhere in src, emStrongMask hook must still run
      const prevCalls = maskCalls;
      assert.strictEqual(
        m.parse('Plain $x + y$ text'),
        '<p>Plain <span class="math">x + y</span> text</p>\n',
      );
      assert.ok(maskCalls > prevCalls, 'emStrongMask must run whenever hook is registered, even without *, _, ~');
    });

    it('2) honors non-standard first-char tokenizer overrides and mutated rules (@@ heading, [[wiki]] / @[wiki] link, ==code==, {{var}})', () => {
      // tokenizer.heading starting with '@' instead of '#'
      {
        const m = new Marked(DEFAULT_GFM);
        m.use({
          tokenizer: {
            heading(src) {
              const cap = /^@@[ \t]+([^\n]+)(?:\n+|$)/.exec(src);
              if (cap) {
                return {
                  type: 'heading',
                  raw: cap[0],
                  depth: 2,
                  text: cap[1],
                  tokens: this.lexer.inline(cap[1]),
                };
              }
              return false;
            },
          },
        });
        assert.strictEqual(m.parse('@@ Custom *Title*\n\n# Normal'), '<h2>Custom <em>Title</em></h2>\n<h1>Normal</h1>\n');
      }

      // tokenizer.link matching [[wiki]] AND non-'[' first-char '@[wiki]'
      {
        const m = new Marked(DEFAULT_GFM);
        m.use({
          tokenizer: {
            link(src) {
              const wiki = /^\[\[([^\]]+)\]\]/.exec(src);
              if (wiki) {
                return {
                  type: 'link',
                  raw: wiki[0],
                  href: '/wiki/' + wiki[1],
                  title: null,
                  text: wiki[1],
                  tokens: [{ type: 'text', raw: wiki[1], text: wiki[1] }],
                };
              }
              const atWiki = /^@\[([^\]]+)\]/.exec(src);
              if (atWiki) {
                return {
                  type: 'link',
                  raw: atWiki[0],
                  href: '/at/' + atWiki[1],
                  title: null,
                  text: atWiki[1],
                  tokens: [{ type: 'text', raw: atWiki[1], text: atWiki[1] }],
                };
              }
              return false;
            },
          },
        });
        assert.strictEqual(m.parseInline('[[wiki]] and [ok](u)'), '<a href="/wiki/wiki">wiki</a> and <a href="u">ok</a>');
        assert.strictEqual(m.parseInline('@[wiki]'), '<a href="/at/wiki">wiki</a>');
      }

      // tokenizer.codespan starting with '=' instead of '`'
      {
        const m = new Marked(DEFAULT_GFM);
        m.use({
          tokenizer: {
            codespan(src) {
              const cap = /^==([^=]+)==/.exec(src);
              if (cap) {
                return { type: 'codespan', raw: cap[0], text: cap[1] };
              }
              return false;
            },
          },
        });
        assert.strictEqual(m.parseInline('==code== and `tick`'), '<code>code</code> and <code>tick</code>');
        assert.strictEqual(m.parseInline('*a*==code=='), '<em>a</em><code>code</code>');
      }

      // tokenizer.tag starting with '{' instead of '<'
      {
        const m = new Marked(DEFAULT_GFM);
        m.use({
          tokenizer: {
            tag(src) {
              const cap = /^\{\{([a-zA-Z0-9_]+)\}\}/.exec(src);
              if (cap) {
                return {
                  type: 'html',
                  raw: cap[0],
                  inLink: this.lexer.state.inLink,
                  inRawBlock: this.lexer.state.inRawBlock,
                  block: false,
                  text: '<var>' + cap[1] + '</var>',
                };
              }
              return false;
            },
          },
        });
        assert.strictEqual(m.parseInline('{{user}} and <span>ok</span>'), '<var>user</var> and <span>ok</span>');
        assert.strictEqual(m.parseInline('*a*{{item}}'), '<em>a</em><var>item</var>');
      }

      // Direct lexer.options.tokenizer.rules mutation WITHOUT overriding tokenizer.heading or tokenizer.url
      // (catches charCodeAt fast-dispatch guards that check tokenizer identity but forget rules identity)
      {
        const lxBlock = new Lexer({ ...DEFAULT_GFM });
        const origBlockRules = lxBlock.options.tokenizer.rules;
        lxBlock.options.tokenizer.rules = {
          ...origBlockRules,
          block: {
            ...origBlockRules.block,
            heading: /^ {0,3}(@{1,6})(?=\s|$)(.*)(?:\n+|$)/,
          },
        };
        const blockTokens = lxBlock.lex('@@ Direct *Rule* Heading');
        assert.strictEqual(
          new Parser({ ...DEFAULT_GFM }).parse(blockTokens),
          '<h2>Direct <em>Rule</em> Heading</h2>\n',
        );

        const lxInline = new Lexer({ ...DEFAULT_GFM });
        const origInlineRules = lxInline.options.tokenizer.rules;
        lxInline.options.tokenizer.rules = {
          ...origInlineRules,
          inline: {
            ...origInlineRules.inline,
            url: /^custom:\/\/[^\s<]+/,
          },
        };
        const inlineTokens = lxInline.inlineTokens('custom://demo');
        assert.strictEqual(
          new Parser({ ...DEFAULT_GFM }).parseInline(inlineTokens),
          '<a href="custom://demo">custom://demo</a>',
        );

        // Fresh Lexer remains unpolluted
        assert.strictEqual(
          new Marked(DEFAULT_GFM).parse('@@ Direct *Rule* Heading'),
          '<p>@@ Direct <em>Rule</em> Heading</p>\n',
        );
      }
    });

    it('3) preserves tokenizer.emStrong(src, maskedSrc, prevChar) 3-arg contract and return false fallback', () => {
      const observed = [];
      const m = new Marked(DEFAULT_GFM);
      m.use({
        tokenizer: {
          emStrong(src, maskedSrc, prevChar) {
            observed.push({ src, maskedSrc, prevChar });
            return false;
          },
        },
      });

      const md = 'pre `code*` [lnk](u*) <span title="*">x</span> foo*hit* bar *two*';
      const expected = new Marked(DEFAULT_GFM).parseInline(md);
      assert.strictEqual(m.parseInline(md), expected);

      const hitCall = observed.find((c) => c.src.startsWith('*hit*'));
      assert.ok(hitCall, 'emStrong must be called with src starting at "*hit*"');
      assert.strictEqual(hitCall.prevChar, 'o', 'prevChar must reflect character immediately before "*hit*" across coalesced text');
      assert.strictEqual(hitCall.maskedSrc.length, md.length, 'maskedSrc must preserve exact full inline-run length');
      assert.ok(
        hitCall.maskedSrc.slice(hitCall.maskedSrc.length - hitCall.src.length).startsWith('*hit*'),
        'maskedSrc tail must align with src at "*hit*"',
      );
      assert.ok(!hitCall.maskedSrc.includes('`code*`'), 'maskedSrc must mask code spans');
      assert.ok(!hitCall.maskedSrc.includes('[lnk](u*)'), 'maskedSrc must mask inline links');
      assert.ok(!hitCall.maskedSrc.includes('<span title="*">'), 'maskedSrc must mask inline HTML tags');

      const twoCall = observed.find((c) => c.src.startsWith('*two*'));
      assert.ok(twoCall, 'emStrong must be called with src starting at "*two*"');
      assert.strictEqual(twoCall.prevChar, ' ', 'prevChar must be space before "*two*"');
      assert.strictEqual(twoCall.maskedSrc.length, md.length, 'maskedSrc length must remain aligned for later delimiters');
      assert.ok(
        twoCall.maskedSrc.slice(twoCall.maskedSrc.length - twoCall.src.length).startsWith('*two*'),
        'maskedSrc tail must align with src at "*two*"',
      );
    });

    it('4) handles re-entrant lexer.blockTokens / inlineTokens / inline inside extensions with start(src) relative indices', () => {
      const m = new Marked(DEFAULT_GFM);
      m.use({
        extensions: [
          {
            name: 'calloutBox',
            level: 'block',
            start(src) {
              return src.indexOf(':::box');
            },
            tokenizer(src) {
              const cap = /^:::box ([^\n]+)\n([\s\S]*?)\n:::(?:\n|$)/.exec(src);
              if (!cap) {
                return undefined;
              }
              const titleTokens = [];
              this.lexer.inline(cap[1], titleTokens);
              const bodyTokens = [];
              this.lexer.blockTokens(cap[2], bodyTokens);
              return {
                type: 'calloutBox',
                raw: cap[0],
                titleTokens,
                tokens: bodyTokens,
              };
            },
            childTokens: ['titleTokens', 'tokens'],
            renderer(token) {
              return '<aside><h4>' + this.parser.parseInline(token.titleTokens) + '</h4>\n'
                + this.parser.parse(token.tokens) + '</aside>\n';
            },
          },
          {
            name: 'angleWrap',
            level: 'inline',
            start(src) {
              return src.indexOf('<<');
            },
            tokenizer(src) {
              const cap = /^<<([^>]+)>>/.exec(src);
              if (!cap) {
                return undefined;
              }
              const tokens = this.lexer.inlineTokens(cap[1]);
              return {
                type: 'angleWrap',
                raw: cap[0],
                tokens,
              };
            },
            childTokens: ['tokens'],
            renderer(token) {
              return '<mark>' + this.parser.parseInline(token.tokens) + '</mark>';
            },
          },
        ],
      });

      const md = [
        'Before *a* and <<mid **1** `c`>> tail.',
        ':::box Header **T**',
        'Inside *b* and <<nested _2_>> plus [l](https://example.com).',
        '',
        '- sub *item*',
        ':::',
        'After *c* and <<end **3**>>.',
      ].join('\n');

      assert.strictEqual(
        m.parse(md),
        '<p>Before <em>a</em> and <mark>mid <strong>1</strong> <code>c</code></mark> tail.</p>\n'
        + '<aside><h4>Header <strong>T</strong></h4>\n'
        + '<p>Inside <em>b</em> and <mark>nested <em>2</em></mark> plus <a href="https://example.com">l</a>.</p>\n'
        + '<ul>\n<li>sub <em>item</em></li>\n</ul>\n'
        + '</aside>\n'
        + '<p>After <em>c</em> and <mark>end <strong>3</strong></mark>.</p>\n',
      );
    });

    it('5) resolves externally pre-populated lexer.tokens.links and defs nested inside blockquote/list', () => {
      // (a) Direct Lexer.inlineTokens with pre-populated tokens.links
      const directLexer = new Lexer({ ...DEFAULT_GFM });
      directLexer.tokens.links.predef = { href: 'https://pre.example', title: 'Pre' };
      const inlineTokens = directLexer.inlineTokens('See [predef] here');
      const directHtml = new Parser({ ...DEFAULT_GFM }).parseInline(inlineTokens);
      assert.strictEqual(directHtml, 'See <a href="https://pre.example" title="Pre">predef</a> here');

      // (b) Via hooks.provideLexer injecting links before lexer.lex(src)
      const mExt = new Marked(DEFAULT_GFM);
      mExt.use({
        hooks: {
          provideLexer(block) {
            return (src, opt) => {
              const lx = new Lexer(opt);
              lx.tokens.links.ext = { href: 'https://ext.example', title: null };
              return block ? lx.lex(src) : lx.inlineTokens(src);
            };
          },
        },
      });
      assert.strictEqual(
        mExt.parse('Use [ext] link'),
        '<p>Use <a href="https://ext.example">ext</a> link</p>\n',
      );

      // (c) Reference defs nested inside blockquote and list
      const mDef = new Marked(DEFAULT_GFM);
      const md = [
        '> [bqref]: https://bq.example "BQ"',
        '',
        '- [lref]: https://list.example "List"',
        '',
        'Use [bqref] and [lref].',
      ].join('\n');
      assert.strictEqual(
        mDef.parse(md),
        '<blockquote>\n</blockquote>\n'
        + '<ul>\n<li></li>\n</ul>\n'
        + '<p>Use <a href="https://bq.example" title="BQ">bqref</a> and <a href="https://list.example" title="List">lref</a>.</p>\n',
      );
    });

    it('6) invokes custom renderer.{text,paragraph,em,strong,codespan} overrides and honors walkTokens mutations', () => {
      // (a) Custom renderer overrides on all 5 hot inline/block renderers
      const called = { text: 0, paragraph: 0, em: 0, strong: 0, codespan: 0 };
      const mRender = new Marked(DEFAULT_GFM);
      mRender.use({
        renderer: {
          paragraph({ tokens }) {
            called.paragraph++;
            return '<p class="custom">' + this.parser.parseInline(tokens) + '</p>\n';
          },
          em({ tokens }) {
            called.em++;
            return '<i class="em">' + this.parser.parseInline(tokens) + '</i>';
          },
          strong({ tokens }) {
            called.strong++;
            return '<b class="st">' + this.parser.parseInline(tokens) + '</b>';
          },
          codespan({ text }) {
            called.codespan++;
            return '<kbd>' + text + '</kbd>';
          },
          text(token) {
            called.text++;
            const inner = token.tokens ? this.parser.parseInline(token.tokens) : token.text;
            return '[' + inner + ']';
          },
        },
      });

      assert.strictEqual(
        mRender.parse('Hi *a* **b** `c`'),
        '<p class="custom">[Hi ]<i class="em">[a]</i>[ ]<b class="st">[b]</b>[ ]<kbd>c</kbd></p>\n',
      );
      for (const [name, count] of Object.entries(called)) {
        assert.ok(count > 0, 'expected renderer.' + name + ' to be called');
      }

      // (b) walkTokens mutating token.text AND token.tokens before Parser renders
      const mWalk = new Marked(DEFAULT_GFM);
      mWalk.use({
        walkTokens(token) {
          if (token.type === 'codespan') {
            token.text = token.text.toUpperCase();
          } else if (token.type === 'em' && Array.isArray(token.tokens)) {
            token.tokens.push({ type: 'text', raw: '!', text: '!' });
          } else if (token.type === 'paragraph' && Array.isArray(token.tokens)) {
            token.tokens.push({ type: 'text', raw: ' [end]', text: ' [end]' });
          }
        },
      });

      assert.strictEqual(
        mWalk.parse('Check *ok* and `var`'),
        '<p>Check <em>ok!</em> and <code>VAR</code> [end]</p>\n',
      );
    });

    it('Audit #2 F2: preserves shared tokenizer and renderer bindings across re-entrant parse/parseInline calls', () => {
      // 1. Re-entrant m.parseInline inside a custom block tokenizer must not drop outer inline queue
      const mBlock = new Marked(DEFAULT_GFM);
      mBlock.use({
        tokenizer: {
          heading(src) {
            if (src.startsWith('# ')) {
              const inner = mBlock.parseInline('**inner**');
              return { type: 'html', raw: '# hi\n', text: `<h1>${inner}</h1>\n` };
            }
            return false;
          },
        },
      });
      assert.strictEqual(mBlock.parse('# hi\n\nafter'), '<h1><strong>inner</strong></h1>\n<p>after</p>\n');

      // 2. Re-entrant m.parseInline inside a custom link tokenizer must preserve outer inLink / inRawBlock / urlNoWww
      const mInl = new Marked(DEFAULT_GFM);
      mInl.use({
        tokenizer: {
          codespan(src) {
            if (src.startsWith('`CALL`')) {
              const h = mInl.parseInline('**ok**');
              return { type: 'html', raw: '`CALL`', text: h };
            }
            return false;
          },
        },
      });
      assert.strictEqual(
        mInl.parse('[`CALL` [nested](/b)](/a)'),
        '<p>[<strong>ok</strong> <a href="/b">nested</a>](/a)</p>\n',
      );
      assert.strictEqual(
        mInl.parse('`CALL`foo.www.example.com'),
        '<p><strong>ok</strong>foo.www.example.com</p>\n',
      );
      assert.strictEqual(
        mInl.parse('x <script>`CALL`a<b</script>'),
        '<p>x <script><strong>ok</strong>a<b</script></p>\n',
      );

      // 3. Re-entrant m.parseInline with different options inside a custom renderer must not leak options/parser
      const mRend = new Marked(DEFAULT_GFM);
      mRend.use({
        renderer: {
          heading({ tokens, depth }) {
            const inner = mRend.parseInline('**nested**', { silent: true });
            return `<h${depth} silent="${!!this.options.silent}">${this.parser.parseInline(tokens)} ${inner}</h${depth}>\n`;
          },
        },
      });
      assert.strictEqual(
        mRend.parse('# hi'),
        '<h1 silent="false">hi <strong>nested</strong></h1>\n',
      );

      // 4. Restores bindings even when inner re-entrant call throws
      const mThrow = new Marked(DEFAULT_GFM);
      mThrow.use({
        renderer: {
          heading({ tokens }) {
            try {
              mThrow.parse(/** @type {any} */ (null), { silent: false });
            } catch {
              // expected non-string error
            }
            return `<h1 silent="${!!this.options.silent}">${this.parser.parseInline(tokens)}</h1>\n`;
          },
        },
      });
      assert.strictEqual(mThrow.parse('# ok'), '<h1 silent="false">ok</h1>\n');
    });

    it('preserves upstream Rules["other"] regex keys on tokenizer.rules.other (Audit #3 F6)', () => {
      const lx = new Lexer(DEFAULT_GFM);
      const otherRules = lx.options.tokenizer.rules.other;
      for (const key of [
        'outputLinkReplace',
        'escapeReplace',
        'escapeTestNoEncode',
        'escapeReplaceNoEncode',
        'findPipe',
        'splitPipe',
        'notSpaceStart',
        'endingNewline',
      ]) {
        assert.ok(otherRules[key] instanceof RegExp, `expected tokenizer.rules.other.${key} to be a RegExp`);
      }
    });

    it('Audit #11 [P1-1]: hooks.emStrongMask preserves masked context and length-changing masks', () => {
      const mCtx = new Marked({
        ...DEFAULT_GFM,
        hooks: { emStrongMask: s => s.replace(/\$[^$]+\$/g, m => 'a'.repeat(m.length)) },
      });
      assert.strictEqual(mCtx.parse('$a$_b_$c$'), '<p>$a$_b_$c$</p>\n');
      assert.strictEqual(mCtx.parseInline('$a$_b_$c$'), '$a$_b_$c$');

      const mShort = new Marked({
        ...DEFAULT_GFM,
        hooks: { emStrongMask: s => s.replace(/XXX/g, 'X') },
      });
      assert.strictEqual(mShort.parse('XXX*a*'), '<p>XXX<em>a</em></p>\n');

      const mLong = new Marked({
        ...DEFAULT_GFM,
        hooks: { emStrongMask: s => s.replace(/X/g, 'XXX') },
      });
      assert.strictEqual(mLong.parse('X*a*'), '<p>X<em>a</em></p>\n');

      const mShrink = new Marked({
        ...DEFAULT_GFM,
        hooks: { emStrongMask: s => s.replace(/\*a\*/g, 'x') },
      });
      assert.strictEqual(mShrink.parse('*a* and *b*'), '<p>*a* and <em>b</em></p>\n');
    });

    it('Audit #11 [P1-2]: activeDefer[2] & mergePara stay sound across re-entrant parse/blockTokens and sliced origParagraph', () => {
      // 1. Re-entrant this.lexer.blockTokens() inside custom paragraph must not drop P2
      const m1 = new Marked(DEFAULT_GFM);
      let did = false;
      m1.use({
        tokenizer: {
          paragraph(src) {
            if (!did && src.startsWith('a | b')) {
              did = true;
              this.lexer.blockTokens('extra');
            }
            return false;
          },
        },
      });
      const out1 = m1.parse('foo\na | b\n--- | --- | ---\n');
      assert.ok(out1.includes('a | b'), `re-entrant blockTokens must not silently drop second paragraph: ${out1}`);

      // 2. Re-entrant helper.parse() inside wrapper lheading preserves rejected-table setext merge
      const m2 = new Marked(DEFAULT_GFM);
      const helper = new Marked(DEFAULT_GFM);
      const origL = Tokenizer.prototype.lheading;
      m2.use({
        tokenizer: {
          lheading(src) {
            const tok = origL.call(this, src);
            if (tok) helper.parse('x');
            return tok;
          },
        },
      });
      assert.strictEqual(
        m2.parse('a | b\n--- | --- | ---\nc\n---'),
        '<h2>a | b\n--- | --- | ---\nc</h2>\n',
      );

      // 3. Custom paragraph delegating a sliced prefix to origParagraph must not merge subsequent paragraph
      const m3 = new Marked(DEFAULT_GFM);
      const origP = Tokenizer.prototype.paragraph;
      m3.use({
        tokenizer: {
          paragraph(src) {
            return src.startsWith('first') ? origP.call(this, 'first') : false;
          },
        },
      });
      assert.strictEqual(m3.parse('first\nsecond'), '<p>first</p>\n<p>second</p>\n');
    });

    it('Audit #11 [P2-1]: Lexer subclass overriding inlineTokens is invoked for *em*, **strong**, and ~~del~~', () => {
      let calls = 0;
      class SubLexer extends Lexer {
        inlineTokens(src, tokens) {
          calls++;
          return super.inlineTokens(src, tokens);
        }
      }
      new SubLexer(DEFAULT_GFM).lex('*a* **b**');
      assert.strictEqual(calls, 3);
      calls = 0;
      new SubLexer(DEFAULT_GFM).lex('~~del~~');
      assert.strictEqual(calls, 2);
    });

    it('Audit #12 [P1-3]: unrelated hooks (e.g. preprocess/postprocess) do not trigger maskHook or disable useDelimStack', () => {
      // Unrelated preprocess hook must keep useDelimStack active (O(n) on #4286, not O(n^2) #delimSpan fallback)
      const mPre = new Marked(DEFAULT_GFM);
      mPre.use({ hooks: { preprocess: s => s } });
      assert.strictEqual(mPre.defaults.hooks.emStrongMask, Hooks.prototype.emStrongMask);
      const payload = '***'.repeat(4000) + 'a' + '**'.repeat(4000);
      mPre.parse('***a**');
      const t0 = performance.now();
      mPre.parse(payload);
      const dt = performance.now() - t0;
      assert.ok(dt < 80, `unrelated hooks.preprocess disabled useDelimStack (#4286 took ${dt.toFixed(1)}ms, expected < 80ms)`);

      // Mutating Hooks.prototype.emStrongMask globally MUST still be detected and honored
      const origMask = Hooks.prototype.emStrongMask;
      Hooks.prototype.emStrongMask = s => s.replace(/\$[^$]+\$/g, m => 'a'.repeat(m.length));
      try {
        assert.strictEqual(mPre.parse('$a$_b_$c$'), '<p>$a$_b_$c$</p>\n');
      } finally {
        Hooks.prototype.emStrongMask = origMask;
      }
    });

    it('Audit #12 [P2-2]: custom tokenizer.paragraph mutating origParagraph token in-place does not merge subsequent paragraphs', () => {
      const m = new Marked(DEFAULT_GFM);
      const origP = Tokenizer.prototype.paragraph;
      m.use({
        tokenizer: {
          paragraph(src) {
            const tok = origP.call(this, src);
            if (tok && src.includes('\n') && src.startsWith('first')) {
              const first = src.split('\n')[0];
              tok.raw = first;
              tok.text = first;
              tok.tokens = this.lexer.inline(first);
            }
            return tok;
          },
        },
      });
      assert.strictEqual(m.parse('first\nsecond'), '<p>first</p>\n<p>second</p>\n');
    });

    it('Audit #12 [P2-3]: Instance.#onError uses snapshotted async/silent options even if a hook mutates this.options before throwing', () => {
      const mAsync = new Marked({ ...DEFAULT_GFM, async: false, silent: false });
      mAsync.use({
        hooks: {
          preprocess() {
            this.options.async = true;
            throw new Error('boom-async');
          },
        },
      });
      assert.throws(() => mAsync.parse('hi'), /boom-async/);

      const mSilent = new Marked({ ...DEFAULT_GFM, async: false, silent: false });
      mSilent.use({
        hooks: {
          preprocess() {
            this.options.silent = true;
            throw new Error('boom-silent');
          },
        },
      });
      assert.throws(() => mSilent.parse('hi'), /boom-silent/);
    });

    it('Batch 7 guard: custom tokenizer.text omitting .tokens does not crash on lazy/indented list continuations', () => {
      const m = new Marked(DEFAULT_GFM);
      m.use({
        tokenizer: {
          text(src) {
            const cap = this.rules.block.text.exec(src);
            if (cap) return { type: 'text', raw: cap[0], text: cap[0] };
          },
        },
      });
      assert.strictEqual(m.parse('- first\nlazy'), '<ul>\n<li>first\nlazy</li>\n</ul>\n');
      assert.strictEqual(m.parse('- first\nlazy\n  indented'), '<ul>\n<li>first\nlazy\nindented</li>\n</ul>\n');
    });
  });
});
