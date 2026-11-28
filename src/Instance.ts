import { _getDefaults } from './defaults.ts';
import { _Lexer } from './Lexer.ts';
import { _Parser } from './Parser.ts';
import { _Hooks } from './Hooks.ts';
import { _Renderer } from './Renderer.ts';
import { _Tokenizer } from './Tokenizer.ts';
import { _TextRenderer } from './TextRenderer.ts';
import { escapeHtmlEntities } from './helpers.ts';
import type { MarkedExtension, MarkedOptions } from './MarkedOptions.ts';
import type { Token, Tokens, TokensList } from './Tokens.ts';

export type MaybePromise = void | Promise<void>;

type UnknownFunction = (...args: unknown[]) => unknown;

/**
 * Append value(s) to values in place, flattening one level like concat
 */
function pushValues(values: MaybePromise[], value: MaybePromise | MaybePromise[]) {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      values.push(value[i]);
    }
  } else {
    values.push(value);
  }
}

function applyOverrides(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  kind: string,
  ignore: string[],
  wrap: (prop: string, fn: UnknownFunction, prev: UnknownFunction) => UnknownFunction,
) {
  for (const prop in source) {
    if (!(prop in target)) {
      throw new Error(`${kind} '${prop}' does not exist`);
    }
    if (ignore.includes(prop)) {
      continue;
    }
    target[prop] = wrap(prop, source[prop] as UnknownFunction, target[prop] as UnknownFunction);
  }
}

function wrapFallback(target: unknown, fn: UnknownFunction, prev: UnknownFunction, coerce?: boolean): UnknownFunction {
  return (...args: unknown[]) => {
    let ret = fn.apply(target, args);
    if (ret === false) {
      ret = prev.apply(target, args);
    }
    return coerce ? (ret === false ? '' : ret ?? '') : ret;
  };
}

export class Marked<ParserOutput = string, RendererOutput = string> {
  defaults = _getDefaults<ParserOutput, RendererOutput>();
  options = this.setOptions;

  /**
   * Compiles markdown to HTML.
   *
   * To configure hooks, a renderer, or a tokenizer, create a separate `Marked`
   * instance and use `Marked#use` instead of passing them on each call.
   */
  parse = this.parseMarkdown(true);

  /**
   * Compiles inline markdown to HTML.
   *
   * To configure hooks, a renderer, or a tokenizer, create a separate `Marked`
   * instance and use `Marked#use` instead of passing them on each call.
   */
  parseInline = this.parseMarkdown(false);

  Parser = _Parser<ParserOutput, RendererOutput>;
  Renderer = _Renderer<ParserOutput, RendererOutput>;
  TextRenderer = _TextRenderer<RendererOutput>;
  Lexer = _Lexer;
  Tokenizer = _Tokenizer<ParserOutput, RendererOutput>;
  Hooks = _Hooks<ParserOutput, RendererOutput>;

  constructor(...args: MarkedExtension<ParserOutput, RendererOutput>[]) {
    this.use(...args);
  }

  /**
   * Run callback for every token
   */
  walkTokens(tokens: Token[] | TokensList, callback: (token: Token) => MaybePromise | MaybePromise[]) {
    const values: MaybePromise[] = [];
    for (const token of tokens) {
      pushValues(values, callback.call(this, token));
      switch (token.type) {
        case 'table': {
          const tableToken = token as Tokens.Table;
          for (const cell of tableToken.header) {
            pushValues(values, this.walkTokens(cell.tokens, callback));
          }
          for (const row of tableToken.rows) {
            for (const cell of row) {
              pushValues(values, this.walkTokens(cell.tokens, callback));
            }
          }
          break;
        }
        case 'list': {
          const listToken = token as Tokens.List;
          pushValues(values, this.walkTokens(listToken.items, callback));
          break;
        }
        default: {
          const genericToken = token as Tokens.Generic;
          if (this.defaults.extensions?.childTokens?.[genericToken.type]) {
            this.defaults.extensions.childTokens[genericToken.type].forEach((childTokens) => {
              if (genericToken[childTokens]) {
                const tokens = genericToken[childTokens].flat(Infinity) as Token[] | TokensList;
                pushValues(values, this.walkTokens(tokens, callback));
              }
            });
          } else if (genericToken.tokens) {
            pushValues(values, this.walkTokens(genericToken.tokens, callback));
          }
        }
      }
    }
    return values;
  }

  /**
   * Registers extensions with this Marked instance.
   *
   * The `renderer`, `tokenizer`, and `hooks` objects may each contain only the
   * methods that should be overridden. Their methods are merged with built-in
   * behavior and extensions registered by earlier calls.
   *
   * Use this method when supplying only some hook methods.
   */
  use(...args: MarkedExtension<ParserOutput, RendererOutput>[]) {
    const extensions: MarkedOptions<ParserOutput, RendererOutput>['extensions'] = this.defaults.extensions || { renderers: Object.create(null), childTokens: Object.create(null) };

    args.forEach((pack) => {
      // copy options to new object
      const opts = { ...pack } as MarkedOptions<ParserOutput, RendererOutput>;

      // set async to true if it was set to true before
      opts.async = this.defaults.async || opts.async || false;

      // ==-- Parse "addon" extensions --== //
      if (pack.extensions) {
        pack.extensions.forEach((ext) => {
          if (!ext.name) {
            throw new Error('extension name required');
          }
          if ('renderer' in ext) { // Renderer extensions
            const prevRenderer = extensions.renderers[ext.name];
            if (prevRenderer) {
              // Replace extension with func to run new extension but fall back if false
              extensions.renderers[ext.name] = function(...args) {
                let ret = ext.renderer.apply(this, args);
                if (ret === false) {
                  ret = prevRenderer.apply(this, args);
                }
                return ret;
              };
            } else {
              extensions.renderers[ext.name] = ext.renderer;
            }
          }
          if ('tokenizer' in ext) { // Tokenizer Extensions
            if (!ext.level || (ext.level !== 'block' && ext.level !== 'inline')) {
              throw new Error("extension level must be 'block' or 'inline'");
            }
            (extensions[ext.level] ??= []).unshift(ext.tokenizer);
            if (ext.start) { // Function to check for start of token
              (extensions[ext.level === 'block' ? 'startBlock' : 'startInline'] ??= []).push(ext.start);
            }
          }
          if ('childTokens' in ext && ext.childTokens) { // Child tokens to be visited by walkTokens
            extensions.childTokens[ext.name] = ext.childTokens;
          }
        });
        opts.extensions = extensions;
      }

      // ==-- Parse "overwrite" extensions --== //
      if (pack.renderer) {
        const renderer = this.defaults.renderer || new _Renderer<ParserOutput, RendererOutput>(this.defaults);
        applyOverrides(
          renderer as unknown as Record<string, unknown>,
          pack.renderer as Record<string, unknown>,
          'renderer',
          ['options', 'parser'],
          (_prop, fn, prev) => wrapFallback(renderer, fn, prev, true),
        );
        opts.renderer = renderer;
      }
      if (pack.tokenizer) {
        const tokenizer = this.defaults.tokenizer || new _Tokenizer<ParserOutput, RendererOutput>(this.defaults);
        applyOverrides(
          tokenizer as unknown as Record<string, unknown>,
          pack.tokenizer as Record<string, unknown>,
          'tokenizer',
          ['options', 'rules', 'lexer'],
          (_prop, fn, prev) => wrapFallback(tokenizer, fn, prev),
        );
        opts.tokenizer = tokenizer;
      }

      // ==-- Parse Hooks extensions --== //
      if (pack.hooks) {
        const hooks = this.defaults.hooks || new _Hooks<ParserOutput, RendererOutput>();
        applyOverrides(
          hooks as unknown as Record<string, unknown>,
          pack.hooks as Record<string, unknown>,
          'hook',
          ['options', 'block'],
          (prop, hooksFunc, prevHook) => {
            if (_Hooks.passThroughHooks.has(prop)) {
              return (arg: unknown) => {
                if (hooks.options.async && _Hooks.passThroughHooksRespectAsync.has(prop)) {
                  return (async() => prevHook.call(hooks, await hooksFunc.call(hooks, arg)))();
                }
                return prevHook.call(hooks, hooksFunc.call(hooks, arg));
              };
            }
            const syncHook = wrapFallback(hooks, hooksFunc, prevHook);
            return (...args: unknown[]) => {
              if (hooks.options.async) {
                return (async() => {
                  let ret = await hooksFunc.apply(hooks, args);
                  if (ret === false) {
                    ret = await prevHook.apply(hooks, args);
                  }
                  return ret;
                })();
              }
              return syncHook(...args);
            };
          },
        );
        opts.hooks = hooks;
      }

      // ==-- Parse WalkTokens extensions --== //
      if (pack.walkTokens) {
        const walkTokens = this.defaults.walkTokens;
        const packWalktokens = pack.walkTokens;
        opts.walkTokens = function(token) {
          const values: MaybePromise[] = [];
          pushValues(values, packWalktokens.call(this, token));
          if (walkTokens) {
            pushValues(values, walkTokens.call(this, token));
          }
          return values;
        };
      }

      this.defaults = { ...this.defaults, ...opts };
    });

    return this;
  }

  setOptions(opt: MarkedOptions<ParserOutput, RendererOutput>) {
    this.defaults = { ...this.defaults, ...opt };
    return this;
  }

  lexer(src: string, options?: MarkedOptions<ParserOutput, RendererOutput>) {
    return _Lexer.lex(src, options ?? this.defaults);
  }

  parser(tokens: Token[], options?: MarkedOptions<ParserOutput, RendererOutput>) {
    return _Parser.parse<ParserOutput, RendererOutput>(tokens, options ?? this.defaults);
  }

  private parseMarkdown(blockType: boolean) {
    type overloadedParse = {
      (src: string, options: MarkedOptions<ParserOutput, RendererOutput> & { async: true }): Promise<ParserOutput>;
      (src: string, options: MarkedOptions<ParserOutput, RendererOutput> & { async: false }): ParserOutput;
      (src: string, options?: MarkedOptions<ParserOutput, RendererOutput> | null): ParserOutput | Promise<ParserOutput>;
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const parse: overloadedParse = (src: string, options?: MarkedOptions<ParserOutput, RendererOutput> | null): any => {
      const opt = options ? { ...this.defaults, ...options } : { ...this.defaults };
      const silent = !!opt.silent;
      const isAsync = !!opt.async;

      // throw error if an extension set async to true but parse was called with async: false
      if (this.defaults.async === true && opt.async === false) {
        return this.onError(new Error('marked(): The async option was set to true by an extension. Remove async: false from the parse options object to return a Promise.'), silent, isAsync);
      }

      // throw error in case of non string input
      if (typeof src === 'undefined' || src === null) {
        return this.onError(new Error('marked(): input parameter is undefined or null'), silent, isAsync);
      }
      if (typeof src !== 'string') {
        return this.onError(new Error('marked(): input parameter is of type '
          + Object.prototype.toString.call(src) + ', string expected'), silent, isAsync);
      }

      if (opt.hooks) {
        opt.hooks.options = opt;
        opt.hooks.block = blockType;
      }

      if (isAsync) {
        return (async() => {
          const processedSrc = opt.hooks ? await opt.hooks.preprocess(src) : src;
          const lexer = opt.hooks ? await opt.hooks.provideLexer(blockType) : (blockType ? _Lexer.lex : _Lexer.lexInline);
          const tokens = await lexer(processedSrc, opt);
          const processedTokens = opt.hooks ? await opt.hooks.processAllTokens(tokens) : tokens;
          if (opt.walkTokens) {
            await Promise.all(this.walkTokens(processedTokens, opt.walkTokens));
          }
          const parser = opt.hooks ? await opt.hooks.provideParser(blockType) : (blockType ? _Parser.parse : _Parser.parseInline);
          const html = await parser(processedTokens, opt);
          return opt.hooks ? await opt.hooks.postprocess(html) : html;
        })().catch((e: Error) => this.onError(e, silent, true));
      }

      try {
        if (opt.hooks) {
          src = opt.hooks.preprocess(src) as string;
        }
        const lexer = opt.hooks ? opt.hooks.provideLexer(blockType) : (blockType ? _Lexer.lex : _Lexer.lexInline);
        let tokens = lexer(src, opt);
        if (opt.hooks) {
          tokens = opt.hooks.processAllTokens(tokens);
        }
        if (opt.walkTokens) {
          this.walkTokens(tokens, opt.walkTokens);
        }
        const parser = opt.hooks ? opt.hooks.provideParser(blockType) : (blockType ? _Parser.parse : _Parser.parseInline);
        let html = parser(tokens, opt);
        if (opt.hooks) {
          html = opt.hooks.postprocess(html);
        }
        return html;
      } catch(e) {
        return this.onError(e as Error, silent, false);
      }
    };

    return parse;
  }

  private onError(e: Error, silent: boolean, async: boolean): string | Promise<string> {
    e.message += '\nPlease report this to https://github.com/markedjs/marked.';

    if (silent) {
      const msg = '<p>An error occurred:</p><pre>'
        + escapeHtmlEntities(e.message + '', true)
        + '</pre>';
      return async ? Promise.resolve(msg) : msg;
    }

    if (async) {
      return Promise.reject(e);
    }
    throw e;
  }
}
