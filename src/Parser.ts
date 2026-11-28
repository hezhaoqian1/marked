import { _Renderer } from './Renderer.ts';
import { _TextRenderer } from './TextRenderer.ts';
import { _defaults } from './defaults.ts';
import type { MarkedToken, Token, Tokens } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

const BUILTIN_BLOCK_TYPES = new Set('space,hr,heading,code,table,blockquote,list,checkbox,html,def,paragraph,text'.split(','));

const BUILTIN_INLINE_TYPES = new Set('escape,html,link,image,checkbox,strong,em,codespan,br,del,text'.split(','));

function renderExtension<P, R>(
  parser: _Parser<P, R>,
  rendererExt: NonNullable<NonNullable<MarkedOptions<P, R>['extensions']>['renderers']>,
  token: Token,
  builtins: Set<string>,
): R | '' | undefined {
  if (Object.hasOwn(rendererExt, token.type) && rendererExt[token.type]) {
    const ret = rendererExt[token.type].call({ parser }, token as Tokens.Generic);
    if (ret !== false || !builtins.has(token.type)) {
      return ret === false ? '' : ret ?? '';
    }
  }
}

function unknownToken<P>(silent: boolean | undefined, type: string): P {
  const errMsg = 'Token with "' + type + '" type was not found.';
  if (silent) {
    console.error(errMsg);
    return '' as P;
  }
  throw new Error(errMsg);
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
    const r = this.renderer;
    r.parser = this;
    const rendererExt = this.options.extensions?.renderers;
    let out = '';

    for (let i = 0; i < tokens.length; i++) {
      const anyToken = tokens[i];

      // Run any renderer extensions
      if (rendererExt) {
        const ret = renderExtension(this, rendererExt, anyToken, BUILTIN_BLOCK_TYPES);
        if (ret !== undefined) {
          out += ret;
          continue;
        }
      }

      const token = anyToken as MarkedToken;
      if (BUILTIN_BLOCK_TYPES.has(token.type)) {
        out += (r[token.type as keyof _Renderer] as (t: MarkedToken) => RendererOutput)(token);
      } else {
        return unknownToken(this.options.silent, token.type);
      }
    }

    return out as ParserOutput;
  }

  /**
   * Parse Inline Tokens
   */
  parseInline(tokens: Token[], renderer: _Renderer<ParserOutput, RendererOutput> | _TextRenderer<RendererOutput> = this.renderer): ParserOutput {
    this.renderer.parser = this;
    const rendererExt = this.options.extensions?.renderers;
    let out = '';

    for (let i = 0; i < tokens.length; i++) {
      const anyToken = tokens[i];

      // Run any renderer extensions
      if (rendererExt) {
        const ret = renderExtension(this, rendererExt, anyToken, BUILTIN_INLINE_TYPES);
        if (ret !== undefined) {
          out += ret;
          continue;
        }
      }

      const token = anyToken as MarkedToken;

      switch (token.type) {
        case 'escape': {
          out += renderer.text(token);
          break;
        }
        case 'html': {
          out += renderer.html(token);
          break;
        }
        case 'link': {
          out += renderer.link(token);
          break;
        }
        case 'image': {
          out += renderer.image(token);
          break;
        }
        case 'checkbox': {
          out += renderer.checkbox(token);
          break;
        }
        case 'strong': {
          out += renderer.strong(token);
          break;
        }
        case 'em': {
          out += renderer.em(token);
          break;
        }
        case 'codespan': {
          out += renderer.codespan(token);
          break;
        }
        case 'br': {
          out += renderer.br(token);
          break;
        }
        case 'del': {
          out += renderer.del(token);
          break;
        }
        case 'text': {
          out += renderer.text(token);
          break;
        }
        default: {
          return unknownToken(this.options.silent, token.type);
        }
      }
    }
    return out as ParserOutput;
  }
}
