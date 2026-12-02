import { _defaults } from './defaults.ts';
import {
  cleanUrl,
  decodeNumericCharacterReferences,
  escapeHtmlEntities,
} from './helpers.ts';
import type { MarkedOptions } from './MarkedOptions.ts';
import type { Token, Tokens } from './Tokens.ts';
import type { _Parser } from './Parser.ts';

// CommonMark §6.8: soft line breaks strip trailing ASCII spaces before `\n`
// and leading ASCII spaces/tabs after `\n`. Lookbehind keeps scanning O(n).
const SOFT_BREAK_RE = /(?<! ) +\n[ \t]*|\n[ \t]+/g;

// Literal code, escaped punctuation and autolinks must survive the later
// alt-attribute escaping. Copy tokens so rendering the image cannot change
// the token tree.
function imageTextTokens(tokens: Token[], mode = 0): Token[] {
  let cur = tokens, i = 0, copy: Token[] | undefined;
  let stack: [Token[], number, number, Token[] | undefined, string | undefined][] | undefined;
  for (;;) {
    while (i < cur.length) {
      const token = cur[i], { type } = token;
      const isAuto = type === 'link' && token.autolink;
      const esc = type === 'codespan' || type === 'escape' || isAuto || (!!(mode & 1) && type === 'text');
      let text = esc ? escapeHtmlEntities(token.text, true) : (token as Tokens.Text).text;
      if (!esc && !mode && type === 'text' && token.raw?.includes('\n')) {
        const raw = token.raw, dec = raw.includes('&#') && !token.escaped && text !== raw
          && escapeHtmlEntities(text) === escapeHtmlEntities(decodeNumericCharacterReferences(raw));
        text = (dec ? raw : text).replace(SOFT_BREAK_RE, '\n');
        if (dec) text = decodeNumericCharacterReferences(text);
      }
      const ch = (token as Tokens.Generic).tokens;
      if (ch && (!esc || isAuto)) {
        (stack ??= []).push([cur, i, mode, copy, text]);
        cur = ch;
        i = 0;
        mode |= +!!isAuto;
        copy = undefined;
        continue;
      }
      if (text !== (token as Tokens.Text).text) {
        copy ??= cur.slice(0, i);
        copy.push({ ...token, text });
      } else copy?.push(token);
      i++;
    }
    const res = copy || cur;
    if (!stack?.length) return res;
    let pText: string | undefined;
    [cur, i, mode, copy, pText] = stack.pop()!;
    const pTok = cur[i], pCh = (pTok as Tokens.Generic).tokens, oText = (pTok as Tokens.Text).text;
    if (pText !== oText || res !== pCh) {
      copy ??= cur.slice(0, i);
      const next = { ...pTok } as Tokens.Generic;
      if (pText !== oText) next.text = pText;
      if (res !== pCh) next.tokens = res;
      copy.push(next);
    } else copy?.push(pTok);
    i++;
  }
}

/**
 * Renderer
 */
export class _Renderer<ParserOutput = string, RendererOutput = string> {
  options: MarkedOptions<ParserOutput, RendererOutput>;
  parser!: _Parser<ParserOutput, RendererOutput>; // set by the parser
  constructor(options?: MarkedOptions<ParserOutput, RendererOutput>) {
    this.options = options || _defaults;
  }

  space(token: Tokens.Space): RendererOutput {
    return '' as RendererOutput;
  }

  code({ text, lang, escaped }: Tokens.Code): RendererOutput {
    const langString = lang ? lang.split(/\s/, 1)[0] : '';

    // An empty code block has no content, so it must not gain a newline.
    const code = text ? (text.endsWith('\n') ? text : text + '\n') : '';
    return `<pre><code${langString ? ` class="language-${escapeHtmlEntities(langString)}"` : ''}>${escaped ? code : escapeHtmlEntities(code, true)}</code></pre>\n` as RendererOutput;
  }

  blockquote({ tokens }: Tokens.Blockquote): RendererOutput {
    return `<blockquote>\n${this.parser.parse(tokens)}</blockquote>\n` as RendererOutput;
  }

  html({ text }: Tokens.HTML | Tokens.Tag): RendererOutput {
    return text as RendererOutput;
  }

  def(token: Tokens.Def): RendererOutput {
    return '' as RendererOutput;
  }

  heading({ tokens, depth }: Tokens.Heading): RendererOutput {
    return `<h${depth}>${this.parser.parseInline(tokens)}</h${depth}>\n` as RendererOutput;
  }

  hr(token: Tokens.Hr): RendererOutput {
    return '<hr>\n' as RendererOutput;
  }

  list(token: Tokens.List): RendererOutput {
    let body = '';
    for (const item of token.items) body += this.listitem(item);
    const type = token.ordered ? 'ol' : 'ul';
    return `<${type}${token.ordered && token.start !== 1 ? ` start="${token.start}"` : ''}>\n${body}</${type}>\n` as RendererOutput;
  }

  listitem(item: Tokens.ListItem): RendererOutput {
    return `<li>${this.parser.parse(item.tokens)}</li>\n` as RendererOutput;
  }

  checkbox({ checked }: Tokens.Checkbox): RendererOutput {
    return `<input ${checked ? 'checked="" ' : ''}disabled="" type="checkbox"> ` as RendererOutput;
  }

  paragraph({ tokens }: Tokens.Paragraph): RendererOutput {
    return `<p>${this.parser.parseInline(tokens)}</p>\n` as RendererOutput;
  }

  table(token: Tokens.Table): RendererOutput {
    let header = '', body = '';
    for (const c of token.header) header += this.tablecell(c);
    header = this.tablerow({ text: header as ParserOutput }) as string;
    for (const r of token.rows) {
      let s = '';
      for (const c of r) s += this.tablecell(c);
      body += this.tablerow({ text: s as ParserOutput });
    }
    return `<table>\n<thead>\n${header}</thead>\n${body ? `<tbody>${body}</tbody>` : ''}</table>\n` as RendererOutput;
  }

  tablerow({ text }: Tokens.TableRow<ParserOutput>): RendererOutput {
    return `<tr>\n${text}</tr>\n` as RendererOutput;
  }

  tablecell(token: Tokens.TableCell): RendererOutput {
    const type = token.header ? 'th' : 'td';
    return `<${type}${token.align ? ` align="${token.align}"` : ''}>${this.parser.parseInline(token.tokens)}</${type}>\n` as RendererOutput;
  }

  /**
   * span level renderer
   */
  strong({ tokens }: Tokens.Strong): RendererOutput {
    return `<strong>${this.parser.parseInline(tokens)}</strong>` as RendererOutput;
  }

  em({ tokens }: Tokens.Em): RendererOutput {
    return `<em>${this.parser.parseInline(tokens)}</em>` as RendererOutput;
  }

  codespan({ text }: Tokens.Codespan): RendererOutput {
    return `<code>${escapeHtmlEntities(text, true)}</code>` as RendererOutput;
  }

  br(token: Tokens.Br): RendererOutput {
    return '<br>' as RendererOutput;
  }

  del({ tokens }: Tokens.Del): RendererOutput {
    return `<del>${this.parser.parseInline(tokens)}</del>` as RendererOutput;
  }

  link({ href, title, text, tokens, autolink }: Tokens.Link): RendererOutput {
    // References are not resolved inside an autolink, so every `&` there is
    // literal. Elsewhere only an `&` that cannot start one needs escaping.
    const parsedText = autolink ? escapeHtmlEntities(text, true) : this.parser.parseInline(tokens) as string;
    const cleanHref = cleanUrl(href);
    if (cleanHref === null) return parsedText as RendererOutput;
    return `<a href="${escapeHtmlEntities(cleanHref, autolink)}"${title ? ` title="${escapeHtmlEntities(title)}"` : ''}>${parsedText}</a>` as RendererOutput;
  }

  image({ href, title, text, tokens }: Tokens.Image): RendererOutput {
    if (tokens) text = this.parser.parseInline(imageTextTokens(tokens, this.options.pedantic ? 2 : 0), this.parser.textRenderer) as string;
    const cleanHref = cleanUrl(href);
    if (cleanHref === null) return escapeHtmlEntities(text) as RendererOutput;
    return `<img src="${escapeHtmlEntities(cleanHref)}" alt="${escapeHtmlEntities(text)}"${title ? ` title="${escapeHtmlEntities(title)}"` : ''}>` as RendererOutput;
  }

  text(token: Tokens.Text | Tokens.Escape): RendererOutput {
    const textToken = token as Tokens.Text;
    return textToken.tokens
      ? this.parser.parseInline(textToken.tokens) as unknown as RendererOutput
      : (textToken.escaped ? textToken.text as RendererOutput : escapeHtmlEntities(textToken.text) as RendererOutput);
  }
}
