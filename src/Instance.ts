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
  if (Array.isArray(value)) for (let i = 0; i < value.length; i++) values.push(value[i]);
  else values.push(value);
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
      if (token.type === 'table') {
        const t = token as Tokens.Table;
        for (const c of t.header) pushValues(values, this.walkTokens(c.tokens, callback));
        for (const r of t.rows) for (const c of r) pushValues(values, this.walkTokens(c.tokens, callback));
      } else if (token.type === 'list') {
        pushValues(values, this.walkTokens((token as Tokens.List).items, callback));
      } else {
        const g = token as Tokens.Generic;
        const cts = this.defaults.extensions?.childTokens?.[g.type];
        if (cts) {
          for (const k of cts) if (g[k]) pushValues(values, this.walkTokens(g[k].flat(Infinity) as Token[], callback));
        } else if (g.tokens) {
          pushValues(values, this.walkTokens(g.tokens, callback));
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

    for (const pack of args) {
      // copy options to new object and keep async if set earlier
      const opts = { ...pack, async: this.defaults.async || pack.async || false } as MarkedOptions<ParserOutput, RendererOutput>;

      // ==-- Parse "addon" extensions --== //
      if (pack.extensions) {
        for (const ext of pack.extensions) {
          if (!ext.name) throw new Error('extension name required');
          if ('renderer' in ext) { // Renderer extensions
            const prev = extensions.renderers[ext.name];
            extensions.renderers[ext.name] = prev
              ? function(...a) {
                const ret = ext.renderer.apply(this, a);
                return ret === false ? prev.apply(this, a) : ret;
              }
              : ext.renderer;
          }
          if ('tokenizer' in ext) { // Tokenizer Extensions
            if (ext.level !== 'block' && ext.level !== 'inline') {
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
        }
        opts.extensions = extensions;
      }

      // ==-- Parse "overwrite" extensions --== //
      if (pack.renderer) {
        const r = this.defaults.renderer || new _Renderer<ParserOutput, RendererOutput>(this.defaults);
        applyOverrides(r as unknown as Record<string, unknown>, pack.renderer as Record<string, unknown>, 'renderer', ['options', 'parser'], (_p, fn, prev) => wrapFallback(r, fn, prev, true));
        opts.renderer = r;
      }
      if (pack.tokenizer) {
        const t = this.defaults.tokenizer || new _Tokenizer<ParserOutput, RendererOutput>(this.defaults);
        applyOverrides(t as unknown as Record<string, unknown>, pack.tokenizer as Record<string, unknown>, 'tokenizer', ['options', 'rules', 'lexer'], (_p, fn, prev) => wrapFallback(t, fn, prev));
        opts.tokenizer = t;
      }

      // ==-- Parse Hooks extensions --== //
      if (pack.hooks) {
        const h = this.defaults.hooks || new _Hooks<ParserOutput, RendererOutput>();
        applyOverrides(h as unknown as Record<string, unknown>, pack.hooks as Record<string, unknown>, 'hook', ['options', 'block'], (prop, fn, prev) => {
          if (_Hooks.passThroughHooks.has(prop)) {
            return (arg: unknown) => h.options.async && _Hooks.passThroughHooksRespectAsync.has(prop)
              ? (async() => prev.call(h, await fn.call(h, arg)))()
              : prev.call(h, fn.call(h, arg));
          }
          const sync = wrapFallback(h, fn, prev);
          return (...a: unknown[]) => h.options.async
            ? (async() => {
              const r = await fn.apply(h, a);
              return r === false ? prev.apply(h, a) : r;
            })()
            : sync(...a);
        });
        opts.hooks = h;
      }

      // ==-- Parse WalkTokens extensions --== //
      if (pack.walkTokens) {
        const walkTokens = this.defaults.walkTokens;
        const packWalktokens = pack.walkTokens;
        opts.walkTokens = function(token) {
          const values: MaybePromise[] = [];
          pushValues(values, packWalktokens.call(this, token));
          if (walkTokens) pushValues(values, walkTokens.call(this, token));
          return values;
        };
      }

      this.defaults = { ...this.defaults, ...opts };
    }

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
      if (src == null) {
        return this.onError(new Error('marked(): input parameter is undefined or null'), silent, isAsync);
      }
      if (typeof src !== 'string') {
        return this.onError(new Error('marked(): input parameter is of type '
          + Object.prototype.toString.call(src) + ', string expected'), silent, isAsync);
      }

      const h = opt.hooks;
      if (h) {
        h.options = opt;
        h.block = blockType;
      }
      const defLex = blockType ? _Lexer.lex : _Lexer.lexInline;
      const defParse = blockType ? _Parser.parse : _Parser.parseInline;

      if (isAsync) {
        return (async() => {
          if (h) src = await h.preprocess(src);
          let tokens = await (h ? await h.provideLexer(blockType) : defLex)(src, opt);
          if (h) tokens = await h.processAllTokens(tokens);
          if (opt.walkTokens) await Promise.all(this.walkTokens(tokens, opt.walkTokens));
          const html = await (h ? await h.provideParser(blockType) : defParse)(tokens, opt);
          return h ? h.postprocess(html) : html;
        })().catch((e: Error) => this.onError(e, silent, true));
      }

      try {
        if (h) src = h.preprocess(src) as string;
        let tokens = (h ? h.provideLexer(blockType) : defLex)(src, opt);
        if (h) tokens = h.processAllTokens(tokens);
        if (opt.walkTokens) this.walkTokens(tokens, opt.walkTokens);
        const html = (h ? h.provideParser(blockType) : defParse)(tokens, opt);
        return h ? h.postprocess(html) : html;
      } catch(e) {
        return this.onError(e as Error, silent, false);
      }
    };

    return parse;
  }

  private onError(e: Error, silent: boolean, async: boolean): string | Promise<string> {
    e.message += '\nPlease report this to https://github.com/markedjs/marked.';

    if (silent) {
      const msg = `<p>An error occurred:</p><pre>${escapeHtmlEntities(e.message + '', true)}</pre>`;
      return async ? Promise.resolve(msg) : msg;
    }

    if (async) return Promise.reject(e);
    throw e;
  }
}
