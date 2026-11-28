import { _Renderer } from './Renderer.ts';
import { _TextRenderer } from './TextRenderer.ts';
import { _defaults } from './defaults.ts';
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
  let out = '';

  for (let i = 0; i < tokens.length; i++) {
    const anyToken = tokens[i];

    // Run any renderer extensions
    if (rendererExt && Object.hasOwn(rendererExt, anyToken.type) && rendererExt[anyToken.type]) {
      const ret = rendererExt[anyToken.type].call({ parser }, anyToken as Tokens.Generic);
      if (ret !== false || !builtins.has(anyToken.type)) {
        out += ret === false ? '' : ret ?? '';
        continue;
      }
    }

    const token = anyToken as MarkedToken;
    if (builtins.has(token.type)) {
      const method = token.type === 'escape' ? 'text' : token.type;
      out += (renderer[method as keyof _TextRenderer] as (t: MarkedToken) => R)(token);
    } else {
      const errMsg = 'Token with "' + token.type + '" type was not found.';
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
    this.options = options || _defaults;
    this.options.renderer = this.options.renderer || new _Renderer<ParserOutput, RendererOutput>();
    this.renderer = this.options.renderer;
    this.renderer.options = this.options;
    this.renderer.parser = this;
    this.textRenderer = new _TextRenderer<RendererOutput>();
    this.textRenderer.parser = this;
  }

  /**
   * Static Parse Method
   */
  static parse<ParserOutput = string, RendererOutput = string>(tokens: Token[], options?: MarkedOptions<ParserOutput, RendererOutput>) {
    const parser = new _Parser<ParserOutput, RendererOutput>(options);
    return parser.parse(tokens);
  }

  /**
   * Static Parse Inline Method
   */
  static parseInline<ParserOutput = string, RendererOutput = string>(tokens: Token[], options?: MarkedOptions<ParserOutput, RendererOutput>) {
    const parser = new _Parser<ParserOutput, RendererOutput>(options);
    return parser.parseInline(tokens);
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
