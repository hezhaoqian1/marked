import { _defaults } from './defaults.ts';
import {
  cleanUrl,
  escapeHtmlEntities,
} from './helpers.ts';
import type { MarkedOptions } from './MarkedOptions.ts';
import type { Token, Tokens } from './Tokens.ts';
import type { _Parser } from './Parser.ts';

const unicodeSpace = /\s/;

// Literal code, escaped punctuation and autolinks must survive the later
// alt-attribute escaping. Copy tokens so rendering the image cannot change
// the token tree.
function imageTextTokens(tokens: Token[], literal = false): Token[] {
  let copy: Token[] | undefined;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    let next: Token = token;
    if (token.type === 'codespan' || token.type === 'escape' || (literal && token.type === 'text')) {
      const text = escapeHtmlEntities(token.text, true);
      if (text !== token.text) next = { ...token, text };
    } else if (token.type === 'link' && token.autolink) {
      const text = escapeHtmlEntities(token.text, true);
      const ch = token.tokens;
      const nCh = ch
        ? (ch.length === 1 && ch[0].type === 'text' && ch[0].text === token.text
          ? (text !== token.text ? [{ ...ch[0], text }] : ch)
          : imageTextTokens(ch, true))
        : ch;
      if (text !== token.text || nCh !== ch) next = nCh !== ch ? { ...token, text, tokens: nCh } : { ...token, text };
    } else {
      const ch = (token as Tokens.Generic).tokens;
      if (ch) {
        const nCh = imageTextTokens(ch, literal);
        if (nCh !== ch) next = { ...token, tokens: nCh };
      }
    }
    if (next !== token) copy ??= tokens.slice(0, i);
    copy?.push(next);
  }
  return copy || tokens;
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
    const langString = lang ? lang.split(unicodeSpace, 1)[0] : '';

    // An empty code block has no content, so it must not gain a newline.
    const code = text ? (text.charCodeAt(text.length - 1) === 10 /* \n */ ? text : text + '\n') : '';
    const body = escaped ? code : escapeHtmlEntities(code, true);
    return `<pre><code${langString ? ` class="language-${escapeHtmlEntities(langString)}"` : ''}>${body}</code></pre>\n` as RendererOutput;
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
    const row = (cells: Tokens.TableCell[]) => {
      let s = '';
      for (const c of cells) s += this.tablecell(c);
      return this.tablerow({ text: s as ParserOutput });
    };
    const header = row(token.header);
    let body = '';
    for (const r of token.rows) body += row(r);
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
    if (tokens) text = this.parser.parseInline(imageTextTokens(tokens), this.parser.textRenderer) as string;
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
