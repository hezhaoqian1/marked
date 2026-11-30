import { _Renderer } from './Renderer.ts';
import { _TextRenderer } from './TextRenderer.ts';
import { _defaults } from './defaults.ts';
import { withSaved } from './helpers.ts';
import type { MarkedToken, Token, Tokens } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

const BUILTIN_BLOCK_TYPES = new Set('space,hr,heading,code,table,blockquote,list,checkbox,html,def,paragraph,text'.split(','));

const BUILTIN_INLINE_TYPES = new Set('escape,html,link,image,checkbox,strong,em,codespan,br,del,text'.split(','));

function parseTokens<P, R>(
  parser: _Parser<P, R>,
  tokens: Token[],
  renderer: _Renderer<P, R> | _TextRenderer<R>,
  builtins: Set<string>,
): P {
  parser.renderer.parser = parser;
  const rendererExt = parser.options.extensions?.renderers;
  if (!rendererExt && tokens.length === 1 && tokens[0].type === 'text') {
    return ('' + renderer.text(tokens[0] as Tokens.Text)) as P;
  }
  let out = '';

  for (let i = 0; i < tokens.length; i++) {
    const anyToken = tokens[i];
    const type = anyToken.type;

    // Run any renderer extensions
    if (rendererExt && Object.hasOwn(rendererExt, type) && rendererExt[type]) {
      const ret = rendererExt[type].call({ parser }, anyToken as Tokens.Generic);
      if (ret !== false || !builtins.has(type)) {
        out += ret === false ? '' : ret ?? '';
        continue;
      }
    }

    const token = anyToken as MarkedToken;
    if (type === 'text') {
      out += renderer.text(token as Tokens.Text);
    } else if (builtins.has(type)) {
      const method = type === 'escape' ? 'text' : type;
      out += (renderer[method as keyof _TextRenderer] as (t: MarkedToken) => R)(token);
    } else {
      const errMsg = 'Token with "' + type + '" type was not found.';
      if (parser.options.silent) {
        console.error(errMsg);
        return '' as P;
      }
      throw new Error(errMsg);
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
    return options?.renderer
      ? withSaved(options.renderer, ['options', 'parser'], () => new _Parser<ParserOutput, RendererOutput>(options).parse(tokens))
      : new _Parser<ParserOutput, RendererOutput>(options).parse(tokens);
  }

  /**
   * Static Parse Inline Method
   */
  static parseInline<ParserOutput = string, RendererOutput = string>(tokens: Token[], options?: MarkedOptions<ParserOutput, RendererOutput>) {
    return options?.renderer
      ? withSaved(options.renderer, ['options', 'parser'], () => new _Parser<ParserOutput, RendererOutput>(options).parseInline(tokens))
      : new _Parser<ParserOutput, RendererOutput>(options).parseInline(tokens);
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
