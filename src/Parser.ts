import { _Renderer } from './Renderer.ts';
import { _TextRenderer } from './TextRenderer.ts';
import { _defaults } from './defaults.ts';
import { snapProto, withSaved } from './helpers.ts';
import type { MarkedToken, Token, Tokens } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

const ORIG_R = snapProto(_Renderer.prototype);
const ORIG_T = snapProto(_TextRenderer.prototype);
const isBuiltin = (type: string, isIn: boolean) => isIn
  ? type === 'escape' || (type !== 'constructor' && type in ORIG_T)
  : type in ORIG_R && (type === 'html' || type === 'checkbox' || type === 'text' || !(type in ORIG_T || type === 'listitem' || type === 'tablerow' || type === 'tablecell'));

function parseTokens<P, R>(
  parser: _Parser<P, R>,
  tokens: Token[],
  renderer: _Renderer<P, R> | _TextRenderer<R>,
  isIn: boolean,
): P {
  const pr = parser.renderer;
  pr.parser = parser;
  const rendererExt = parser.options.extensions?.renderers;
  if (!rendererExt && tokens.length === 1 && tokens[0].type === 'text') {
    return ('' + renderer.text(tokens[0] as Tokens.Text)) as P;
  }
  const stockP = isIn ? parser.parseInline === origParseInline : parser.parse === origParse;
  const stockR = stockP && renderer === pr;
  const stockT = isIn && stockP && (renderer as _TextRenderer<R>).parser === parser;
  let out = '', idx = 0, frameStart = -1;
  let stack: (Token[] | number | string)[] | undefined;

  for (;;) {
    while (idx < tokens.length) {
      const token = tokens[idx++] as MarkedToken, { type } = token;

      // Run any renderer extensions
      if (rendererExt && Object.hasOwn(rendererExt, type) && rendererExt[type]) {
        const ret = rendererExt[type].call({ parser }, token as Tokens.Generic);
        if (ret !== false || !isBuiltin(type, isIn)) {
          out += ret === false ? '' : ret ?? '';
          continue;
        }
      }

      if (type === 'text' || (isIn && type === 'escape')) {
        out += renderer.text(token as Tokens.Text);
      } else if (isBuiltin(type, isIn)) {
        if (stockR && type === 'list' && pr.list === ORIG_R.list && pr.listitem === ORIG_R.listitem) {
          const tag = (token as Tokens.List).ordered ? 'ol' : 'ul';
          out += `<${tag}${(token as Tokens.List).ordered && (token as Tokens.List).start !== 1 ? ` start="${(token as Tokens.List).start}"` : ''}>\n`;
          stack ??= [];
          if (idx < tokens.length) stack.push(tokens, idx, frameStart);
          stack.push(`</${tag}>\n`);
          for (let j = (token as Tokens.List).items.length; j--;) stack.push('</li>\n', (token as Tokens.List).items[j].tokens, 0, -2, '<li>');
          idx = tokens.length;
          continue;
        }
        const isFmt = type === 'em' || type === 'strong' || type === 'del';
        const isR = stockR && (pr as unknown as Record<string, unknown>)[type] === ORIG_R[type] && (isFmt || type === 'blockquote');
        if (isR || (stockT && (renderer as unknown as Record<string, unknown>)[type] === ORIG_T[type] && (isFmt || type === 'link' || type === 'image') && (token as Tokens.Generic).tokens)) {
          if (idx < tokens.length) (stack ??= []).push(tokens, idx, frameStart);
          if (isR) {
            out += `<${type}>${type === 'blockquote' ? '\n' : ''}`;
            (stack ??= []).push(`</${type}>${type === 'blockquote' ? '\n' : ''}`);
          }
          tokens = (token as Tokens.Generic).tokens!;
          idx = 0;
          frameStart = out.length;
          continue;
        }
        out += (renderer[type as keyof _TextRenderer] as (t: MarkedToken) => R)(token);
      } else {
        if (!parser.options.silent) throw new Error(`Token with "${type}" type was not found.`);
        console.error(`Token with "${type}" type was not found.`);
        if (frameStart < 0) return '' as P;
        out = out.slice(0, frameStart);
        idx = tokens.length;
      }
    }

    if (!stack?.length) break;
    const next = stack.pop()!;
    if (typeof next === 'string') {
      out += next;
    } else {
      frameStart = (next as number) < -1 ? out.length : next as number;
      idx = stack.pop() as number;
      tokens = stack.pop() as Token[];
    }
  }

  return out as P;
}

/**
 * Parsing & Compiling
 */
export class _Parser<ParserOutput = string, RendererOutput = string> {
  options: MarkedOptions<ParserOutput, RendererOutput>;
  renderer: _Renderer<ParserOutput, RendererOutput>;
  textRenderer: _TextRenderer<RendererOutput>;
  constructor(options?: MarkedOptions<ParserOutput, RendererOutput>) {
    const o = this.options = options || _defaults;
    const r = this.renderer = o.renderer ||= new _Renderer<ParserOutput, RendererOutput>();
    r.options = o;
    r.parser = this;
    (this.textRenderer = new _TextRenderer<RendererOutput>()).parser = this;
  }

  /**
   * Static Parse Method
   */
  static parse<ParserOutput = string, RendererOutput = string>(tokens: Token[], options?: MarkedOptions<ParserOutput, RendererOutput>) {
    return withSaved(options?.renderer, ['options', 'parser'], () => new _Parser<ParserOutput, RendererOutput>(options).parse(tokens));
  }

  /**
   * Static Parse Inline Method
   */
  static parseInline<ParserOutput = string, RendererOutput = string>(tokens: Token[], options?: MarkedOptions<ParserOutput, RendererOutput>) {
    return withSaved(options?.renderer, ['options', 'parser'], () => new _Parser<ParserOutput, RendererOutput>(options).parseInline(tokens));
  }

  /**
   * Parse Loop
   */
  parse(tokens: Token[]): ParserOutput {
    return parseTokens(this, tokens, this.renderer, false);
  }

  /**
   * Parse Inline Tokens
   */
  parseInline(tokens: Token[], renderer: _Renderer<ParserOutput, RendererOutput> | _TextRenderer<RendererOutput> = this.renderer): ParserOutput {
    return parseTokens(this, tokens, renderer, true);
  }
}

const origParse = _Parser.prototype.parse;
const origParseInline = _Parser.prototype.parseInline;
