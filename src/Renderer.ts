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
      if (text !== token.text) {
        next = { ...token, text };
      }
    } else if (token.type === 'link' && token.autolink) {
      const text = escapeHtmlEntities(token.text, true);
      const children = token.tokens;
      const nextChildren = children
        ? (children.length === 1 && children[0].type === 'text' && children[0].text === token.text
          ? (text !== token.text ? [{ ...children[0], text }] : children)
          : imageTextTokens(children, true))
        : children;
      if (text !== token.text || nextChildren !== children) {
        next = nextChildren !== children
          ? { ...token, text, tokens: nextChildren }
          : { ...token, text };
      }
    } else {
      const childTokens = (token as Tokens.Generic).tokens;
      if (childTokens) {
        const nextChildren = imageTextTokens(childTokens, literal);
        if (nextChildren !== childTokens) {
          next = { ...token, tokens: nextChildren };
        }
      }
    }
    if (next !== token) {
      if (!copy) {
        copy = tokens.slice(0, i);
      }
      copy.push(next);
    } else if (copy) {
      copy.push(token);
    }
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
    let langString = '';
    if (lang) {
      let i = 0;
      const len = lang.length;
      while (i < len) {
        const c = lang.charCodeAt(i);
        if (c === 32 || (c >= 9 && c <= 13) || (c >= 0xa0 && unicodeSpace.test(lang[i]))) {
          break;
        }
        i++;
      }
      langString = i === len ? lang : lang.slice(0, i);
    }

    // An empty code block has no content, so it must not gain a newline.
    const code = text ? (text.charCodeAt(text.length - 1) === 10 /* \n */ ? text : text + '\n') : '';
    const body = escaped ? code : escapeHtmlEntities(code, true);
    return `<pre><code${langString ? ` class="language-${escapeHtmlEntities(langString)}"` : ''}>${body}</code></pre>\n` as RendererOutput;
  }

  blockquote({ tokens }: Tokens.Blockquote): RendererOutput {
    const body = this.parser.parse(tokens);
    return `<blockquote>\n${body}</blockquote>\n` as RendererOutput;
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
    for (let j = 0; j < token.items.length; j++) {
      body += this.listitem(token.items[j]);
    }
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
    let cell = '';
    for (let j = 0; j < token.header.length; j++) {
      cell += this.tablecell(token.header[j]);
    }
    const header = this.tablerow({ text: cell as ParserOutput });

    let body = '';
    for (let j = 0; j < token.rows.length; j++) {
      const row = token.rows[j];
      cell = '';
      for (let k = 0; k < row.length; k++) {
        cell += this.tablecell(row[k]);
      }
      body += this.tablerow({ text: cell as ParserOutput });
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
    const parsedText = autolink
      ? escapeHtmlEntities(text, true)
      : this.parser.parseInline(tokens) as string;
    const cleanHref = cleanUrl(href);
    if (cleanHref === null) {
      return parsedText as RendererOutput;
    }
    href = escapeHtmlEntities(cleanHref, autolink);
    return `<a href="${href}"${title ? ` title="${escapeHtmlEntities(title)}"` : ''}>${parsedText}</a>` as RendererOutput;
  }

  image({ href, title, text, tokens }: Tokens.Image): RendererOutput {
    if (tokens) {
      text = this.parser.parseInline(imageTextTokens(tokens), this.parser.textRenderer) as string;
    }
    const cleanHref = cleanUrl(href);
    if (cleanHref === null) {
      return escapeHtmlEntities(text) as RendererOutput;
    }
    return `<img src="${escapeHtmlEntities(cleanHref)}" alt="${escapeHtmlEntities(text)}"${title ? ` title="${escapeHtmlEntities(title)}"` : ''}>` as RendererOutput;
  }

  text(token: Tokens.Text | Tokens.Escape): RendererOutput {
    const textToken = token as Tokens.Text;
    return textToken.tokens
      ? this.parser.parseInline(textToken.tokens) as unknown as RendererOutput
      : (textToken.escaped ? textToken.text as RendererOutput : escapeHtmlEntities(textToken.text) as RendererOutput);
  }
}
