import { _Renderer } from './Renderer.ts';
import { _TextRenderer } from './TextRenderer.ts';
import { _defaults } from './defaults.ts';
import { snapProto, withSaved } from './helpers.ts';
import type { MarkedToken, Token, Tokens } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

const ORIG_R = snapProto(_Renderer.prototype);
const ORIG_T = snapProto(_TextRenderer.prototype);
const BUILTIN_INLINE_TYPES = new Set('strong,em,codespan,del,html,text,link,image,br,checkbox,escape'.split(','));
const BUILTIN_BLOCK_TYPES = new Set('space,code,blockquote,html,def,heading,hr,list,checkbox,paragraph,table,text'.split(','));

function parseTokens<P, R>(
  parser: _Parser<P, R>,
  tokens: Token[],
  renderer: _Renderer<P, R> | _TextRenderer<R>,
  builtins: Set<string>,
): P {
  const pr = parser.renderer;
  pr.parser = parser;
  const rendererExt = parser.options.extensions?.renderers;
  if (!rendererExt && tokens.length === 1 && tokens[0].type === 'text') {
    return ('' + renderer.text(tokens[0] as Tokens.Text)) as P;
  }
  const isIn = builtins === BUILTIN_INLINE_TYPES;
  const stockP = isIn ? parser.parseInline === origParseInline : parser.parse === origParse;
  const stockR = stockP && renderer === pr;
  const stockT = stockP && isIn && (renderer as _TextRenderer<R>).parser === parser;
  let out = '';
  let cur = tokens, idx = 0, frameStart = -1;
  let stack: ([Token[], number, number] | string)[] | undefined;

  for (;;) {
    while (idx < cur.length) {
      const token = cur[idx++] as MarkedToken, { type } = token;

      // Run any renderer extensions
      if (rendererExt && Object.hasOwn(rendererExt, type) && rendererExt[type]) {
        const ret = rendererExt[type].call({ parser }, token as Tokens.Generic);
        if (ret !== false || !builtins.has(type)) {
          out += ret === false ? '' : ret ?? '';
          continue;
        }
      }

      if (type === 'text' || (isIn && type === 'escape')) {
        out += renderer.text(token as Tokens.Text);
      } else if (builtins.has(type)) {
        const isWrap = type === 'em' || type === 'strong' || type === 'del';
        if (stockR && (pr as unknown as Record<string, unknown>)[type] === ORIG_R[type]) {
          if (type === 'list' && pr.listitem === ORIG_R.listitem) {
            const list = token as Tokens.List, tag = list.ordered ? 'ol' : 'ul';
            out += `<${tag}${list.ordered && list.start !== 1 ? ` start="${list.start}"` : ''}>\n`;
            const st = stack ??= [];
            if (idx < cur.length) st.push([cur, idx, frameStart]);
            st.push(`</${tag}>\n`);
            for (let j = list.items.length - 1; j >= 0; j--) st.push('</li>\n', [list.items[j].tokens, 0, -2], '<li>');
            idx = cur.length;
            continue;
          }
          if (type === 'blockquote' || isWrap) {
            const nl = type === 'blockquote' ? '\n' : '';
            out += `<${type}>${nl}`;
            const st = stack ??= [];
            if (idx < cur.length) st.push([cur, idx, frameStart]);
            st.push(`</${type}>${nl}`);
            cur = (token as Tokens.Blockquote).tokens;
            idx = 0;
            frameStart = out.length;
            continue;
          }
        } else if (stockT && (renderer as unknown as Record<string, unknown>)[type] === ORIG_T[type]
          && (isWrap || type === 'link' || type === 'image') && (token as Tokens.Generic).tokens) {
          const st = stack ??= [];
          if (idx < cur.length) st.push([cur, idx, frameStart]);
          cur = (token as Tokens.Generic).tokens!;
          idx = 0;
          frameStart = out.length;
          continue;
        }
        out += (renderer[type as keyof _TextRenderer] as (t: MarkedToken) => R)(token);
      } else {
        const errMsg = 'Token with "' + type + '" type was not found.';
        if (parser.options.silent) {
          console.error(errMsg);
          if (frameStart < 0) return '' as P;
          out = out.slice(0, frameStart);
          idx = cur.length;
          break;
        }
        throw new Error(errMsg);
      }
    }

    if (!stack?.length) break;
    const next = stack.pop()!;
    if (typeof next === 'string') {
      out += next;
    } else {
      cur = next[0];
      idx = next[1];
      frameStart = next[2] < -1 ? out.length : next[2];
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
    return parseTokens(this, tokens, this.renderer, BUILTIN_BLOCK_TYPES);
  }

  /**
   * Parse Inline Tokens
   */
  parseInline(tokens: Token[], renderer: _Renderer<ParserOutput, RendererOutput> | _TextRenderer<RendererOutput> = this.renderer): ParserOutput {
    return parseTokens(this, tokens, renderer, BUILTIN_INLINE_TYPES);
  }
}

const origParse = _Parser.prototype.parse;
const origParseInline = _Parser.prototype.parseInline;
