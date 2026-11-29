import { _Tokenizer, execMaskedLink } from './Tokenizer.ts';
import { _defaults } from './defaults.ts';
import {
  other,
  block,
  inline,
  origAnyPunctOutsideCode,
  origBlockNormal,
  origBlockSkip,
  origInlineSets,
  origLheading,
  origLheadingGfm,
  origPedanticParagraph,
} from './rules.ts';
import {
  cachedLastCloser,
  canMatchTagAt,
  decodeNumericCharacterReferences,
  findClosingBackticks,
  lastCodePoint,
  matchHtmlOrAutolinkLen,
  normalizeLabel,
  scanLinkSpans,
  swapCloserFrame,
  withSaved,
} from './helpers.ts';
import type { BacktickState, HtmlCloserHints } from './helpers.ts';
import type { Token, TokensList, Tokens } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

const BLK_KEYS = 'code,fences,heading,hr,blockquote,list,html,def'.split(',');
const INL_KEYS = 'escape,link,reflink,tag,codespan,br,inlineText,emStrong,del,autolink,url'.split(',');
const IR_KEYS = 'tag,code,autolink,br,text,emStrongLDelim,url,emStrongRDelimAst,emStrongRDelimUnd,delRDelim'.split(',');
const [origInGfm, origInNorm, origInBreaks] = origInlineSets;
function sameProps(a: Record<string, unknown>, b: Record<string, unknown>, keys: string[]): boolean {
  return keys.every(k => a[k] === b[k]);
}
function isStockInline(t: { rules: _Tokenizer['rules'] }, ext?: { inline?: unknown; startInline?: unknown } | null): boolean {
  if (ext?.inline || ext?.startInline || !sameProps(t as unknown as Record<string, unknown>, _Tokenizer.prototype as unknown as Record<string, unknown>, INL_KEYS)) return false;
  const ri = t.rules.inline as unknown as Record<string, unknown>;
  return IR_KEYS.every(k => origInlineSets.some(s => s[k as keyof typeof origInGfm] === ri[k]));
}

const URL_PREFIX_RE = /^(?:(?:https?|ftp):\/\/|www\.|(?:mailto|xmpp):)/i;
const NOT_EMAIL_LOCAL_RE = /[^A-Za-z0-9._+-]/;
const ESC_OR_TICKS_RE = /\\[\p{P}\p{S}]|`+/gu;
const URL_CUE_RE = /:\/\/|www\.|(?:mailto|xmpp):|@/;
const FAST_TEXT_RE = /^(`+|~+|[^`~])[^\\<!\[`*~_]*/;
const mkMap = (s: string) => {
  const a: number[] = [];
  for (let i = 0; i < s.length; i++) a[s.charCodeAt(i)] = 1;
  return a;
};
const IS_TOK = mkMap('\\<![*_`~');
const IS_BLK = mkMap(' \t\n`~#>_*-+0123456789<[');
const normCr = (s: string) => s.includes('\r') ? s.replace(other.carriageReturn, '\n') : s;
const SETEXT_RE = /.\n {0,3}(?:=+|-+)[ \t]*(?:\n|$)/g;
const lhSep: (RegExp | undefined)[] = [];
let pedNoLh: RegExp | undefined;
let lhLead: RegExp | undefined;
function nextMatch(re: RegExp, s: string, p: number, c: number): number {
  if (c >= p) return c;
  re.lastIndex = p;
  return re.exec(s)?.index ?? Infinity;
}
function getLhSep(r: RegExp): RegExp {
  const k = r === origLheadingGfm ? 1 : 0;
  return lhSep[k] || (lhSep[k] = new RegExp(
    '[\\r\\u2028\\u2029]|\\n(?=' + r.source.slice(r.source.indexOf('\\n(?!') + 5, r.source.indexOf('))+?)')) + ')',
    'g',
  ));
}

function pushRawText(tokens: Token[], raw: string, escaped: boolean, decode?: boolean): void {
  const text = !escaped && decode ? decodeNumericCharacterReferences(raw) : raw;
  const lastToken = tokens.at(-1);
  if (lastToken?.type === 'text') {
    lastToken.raw += raw;
    lastToken.text += text;
  } else {
    tokens.push({ type: 'text', raw, text, escaped } as Tokens.Text);
  }
}

function pushOrMergeText(tokens: Token[], token: Tokens.Generic): void {
  const lastToken = tokens.at(-1);
  if (token.type === 'text' && lastToken?.type === 'text') {
    lastToken.raw += token.raw;
    lastToken.text += token.text;
  } else {
    tokens.push(token);
  }
}

function runExtensions<P, R>(
  lexer: _Lexer<P, R>,
  exts: ((this: { lexer: _Lexer<P, R> }, src: string, tokens: Token[]) => Tokens.Generic | undefined | void)[] | undefined,
  src: string,
  tokens: Token[],
): Tokens.Generic | undefined {
  if (exts) {
    for (const fn of exts) {
      const token = fn.call({ lexer }, src, tokens);
      if (token) return token;
    }
  }
}

function clipToExtensionStart<P, R>(
  lexer: _Lexer<P, R>,
  src: string,
  starts: ((this: { lexer: _Lexer<P, R> }, src: string) => number | void)[] | undefined,
): string {
  if (!starts) return src;
  let idx = Infinity;
  const sub = src.slice(1);
  for (const fn of starts) {
    const s = fn.call({ lexer }, sub);
    if (typeof s === 'number' && s >= 0 && s < idx) idx = s;
  }
  return idx < Infinity ? src.slice(0, idx + 1) : src;
}

/**
 * Linear-time replacement for `anyPunctuationOutsideCode` in `#maskSrc`:
 * matches escaped punctuation and backtick runs left-to-right so escaped
 * backticks never open fake code spans, skips over real code spans (leaving
 * backslashes inside them intact while masking inner backticks with `+`),
 * and masks escaped punctuation outside code spans with `+` of identical length.
 */
function maskEscapesAndCodeSpans(src: string): string {
  if (!src.includes('\\') && !src.includes('``')) {
    return src;
  }
  const bt: BacktickState = [null, 0];
  let out = '';
  let last = 0;
  let m: RegExpExecArray | null;
  ESC_OR_TICKS_RE.lastIndex = 0;
  while ((m = ESC_OR_TICKS_RE.exec(src))) {
    const i = m.index;
    const n = m[0].length;
    if (m[0].charCodeAt(0) === 92) { // \
      out += src.slice(last, i) + '+'.repeat(n);
      last = i + n;
    } else { // `
      const closeEnd = findClosingBackticks(src, i, bt);
      if (closeEnd !== -1) {
        const openEnd = i + n;
        const close = closeEnd - n;
        if (src.indexOf('`', openEnd) < close) {
          out += src.slice(last, openEnd) + src.slice(openEnd, close).replace(/`/g, '+');
          last = close;
        }
        ESC_OR_TICKS_RE.lastIndex = closeEnd;
      }
    }
  }
  return last === 0 ? src : out + src.slice(last);
}

/**
 * Block Lexer
 */
export class _Lexer<ParserOutput = string, RendererOutput = string> {
  tokens: TokensList;
  options: MarkedOptions<ParserOutput, RendererOutput>;
  state: {
    inLink: boolean;
    inRawBlock: boolean;
    /** a link was produced in the inline run currently being scanned */
    linkEmitted: boolean;
    /**
     * false while scanning an inline run whose source contains no ')',
     * letting Tokenizer.link bail out before its quadratic backtracking.
     * Anchored once per run by inlineTokens.
     */
    linkParenPossible: boolean;
    /** Pedantic per-line `)` bounds `[fullSrc, nextParen, lineStart, lineEnd]` for O(n) link scanning. */
    pedParenLine?: [string, number, number, number];
    /** Pre-masked `[fullSrc, maskedSrc, activeSrc]` neutralizing link brackets inside HTML/autolinks for O(n) scanning. */
    htmlMasked?: [string, string, string];
    /** Unmatched `*`/`_` prefix length safe to emit as literal text on the stock inline path (P0-5). */
    emSkip?: number;
    /** Per-lexer flag set by `inlineTokens` when `www.` cannot start after the preceding text/escape token. */
    urlNoWww?: boolean;
    /** Cached `true` across `lex()` inline queue drain when all inline tokenizers/rules are stock and no hooks/extensions can mutate them. */
    stockInline?: boolean;
    top: boolean;
    /** lexing the content of a block quote, whose nested markers the outermost one has expanded */
    inBlockquote: boolean;
    /** the last block token lexed in the current block run, so a tokenizer can check the token before it */
    lastToken?: Token;
  };

  public inlineQueue: { src: string, tokens: Token[] }[];

  private tokenizer: _Tokenizer<ParserOutput, RendererOutput>;

  constructor(options?: MarkedOptions<ParserOutput, RendererOutput>) {
    // TokenList cannot be created in one go
    this.tokens = [] as unknown as TokensList;
    this.tokens.links = Object.create(null);
    const o = this.options = options || _defaults;
    const t = this.tokenizer = o.tokenizer ||= new _Tokenizer<ParserOutput, RendererOutput>();
    t.options = o;
    t.lexer = this;
    this.inlineQueue = [];
    this.state = {
      inLink: false,
      inRawBlock: false,
      linkEmitted: false,
      linkParenPossible: true,
      top: true,
      inBlockquote: false,
    };

    t.rules = {
      other,
      block: o.pedantic ? block.pedantic : o.gfm ? block.gfm : block.normal,
      inline: o.pedantic ? inline.pedantic : o.gfm ? (o.breaks ? inline.breaks : inline.gfm) : inline.normal,
    };
  }

  /**
   * Expose Rules
   */
  static get rules() {
    return {
      block,
      inline,
    };
  }

  /**
   * Static Lex Method
   */
  static lex<ParserOutput = string, RendererOutput = string>(src: string, options?: MarkedOptions<ParserOutput, RendererOutput>): TokensList {
    return withSaved(options?.tokenizer, ['options', 'rules', 'lexer'], () => new _Lexer<ParserOutput, RendererOutput>(options).lex(src));
  }

  /**
   * Static Lex Inline Method
   */
  static lexInline<ParserOutput = string, RendererOutput = string>(src: string, options?: MarkedOptions<ParserOutput, RendererOutput>): Token[] {
    return withSaved(options?.tokenizer, ['options', 'rules', 'lexer'], () => new _Lexer<ParserOutput, RendererOutput>(options).inlineTokens(normCr(src)));
  }

  /**
   * Preprocessing
   */
  lex(src: string) {
    this.blockTokens(normCr(src), this.tokens);

    const st = this.state, q = this.inlineQueue, o = this.options;
    st.stockInline = (!o.hooks?.emStrongMask && isStockInline(this.tokenizer, o.extensions)) || undefined;
    try {
      for (let i = 0; i < q.length; i++) {
        const next = q[i];
        // an inline <pre>, <code>, <kbd> or <script> left open ends with the block
        // holding it; carried over, it would stop every later block's text from
        // being escaped
        st.inRawBlock = false;
        this.inlineTokens(next.src, next.tokens);
      }
    } finally {
      st.stockInline = undefined;
    }
    this.inlineQueue = [];

    return this.tokens;
  }

  /**
   * Lexing
   */
  blockTokens(src: string, tokens?: Token[], lastParagraphClipped?: boolean): Token[];
  blockTokens(src: string, tokens?: TokensList, lastParagraphClipped?: boolean): TokensList;
  blockTokens(src: string, tokens: Token[] = [], lastParagraphClipped = false) {
    this.tokenizer.lexer = this;
    // list items and block quotes lex their contents with a nested call, so
    // restore the outer last token when it returns
    const outerLastToken = this.state.lastToken;
    const ped = this.options.pedantic;
    if (ped) {
      src = src.replace(other.tabCharGlobal, '    ').replace(other.spaceLine, '');
    }

    const fullSrc = src;
    let nextSetext = -1;
    let nextBlank = -1;
    let pedEnd = -1;
    let srcLength = Infinity;
    let lastParagraph: Token | undefined;
    let lastEndsNl = !lastParagraphClipped && !!tokens.at(-1)?.raw.endsWith('\n');
    const iq = this.inlineQueue;
    const append = (tok: Tokens.Paragraph | Tokens.Text, raw: string, text: string, pop?: boolean) => {
      tok.raw += (lastEndsNl ? '' : '\n') + raw;
      tok.text += '\n' + text;
      if (pop) iq.pop();
      iq.at(-1)!.src = tok.text;
      lastEndsNl = raw.endsWith('\n');
    };
    const ext = this.options.extensions;
    const t = this.tokenizer;
    const p = _Tokenizer.prototype;
    const rb = t.rules.block;
    const b0 = origBlockNormal;
    const stockPara = t.paragraph === p.paragraph;
    const mergeAdjacentParagraphs = this.options.gfm && !ped && stockPara;
    const stockBlock = !ped && t.space === p.space && rb.newline === b0.newline
      && sameProps(t as unknown as Record<string, unknown>, p as unknown as Record<string, unknown>, BLK_KEYS)
      && sameProps(rb as unknown as Record<string, unknown>, b0 as unknown as Record<string, unknown>, BLK_KEYS);
    const stockLheading = t.lheading === p.lheading
      && (rb.lheading === origLheading || rb.lheading === origLheadingGfm);
    const hasSetext = (p: number, r: RegExp): boolean =>
      (nextSetext = nextMatch(SETEXT_RE, fullSrc, p, nextSetext)) < Infinity
      && (nextBlank = nextMatch(getLhSep(r), fullSrc, p, nextBlank)) >= nextSetext;
    while (src) {
      if (src.length < srcLength) {
        srcLength = src.length;
      } else {
        this.infiniteLoopError(src.charCodeAt(0));
        break;
      }

      const lastToken = this.state.lastToken = tokens.at(-1);
      let token: Tokens.Generic | undefined;

      if (ext?.block && (token = runExtensions(this, ext.block, src, tokens))) {
        src = src.slice(token.raw.length);
        tokens.push(token);
        lastParagraphClipped = false;
        continue;
      }

      const c0 = src.charCodeAt(0);
      if (!stockBlock || IS_BLK[c0]) {
        if (!stockBlock || c0 <= 32) {
          // newline
          if (token = t.space(src)) {
            src = src.slice(token.raw.length);
            if (token.raw.length === 1 && lastToken !== undefined) {
              // if there's a single \n as a spacer, it's terminating the last line,
              // so move it there so that we don't get unnecessary paragraph tags
              lastToken.raw += '\n';
              lastEndsNl = true;
            } else {
              tokens.push(token);
            }
            continue;
          }

          // code
          if (token = t.code(src)) {
            src = src.slice(token.raw.length);
            // An indented code block cannot interrupt a paragraph.
            if (lastToken?.type === 'paragraph' || lastToken?.type === 'text') {
              append(lastToken as Tokens.Paragraph | Tokens.Text, token.raw, token.text);
            } else {
              tokens.push(token);
            }
            continue;
          }
        }

        // fences, heading, hr, blockquote, list, html
        if (token = t.fences(src) || t.heading(src) || t.hr(src) || t.blockquote(src) || t.list(src) || t.html(src)) {
          src = src.slice(token.raw.length);
          tokens.push(token);
          continue;
        }

        // def
        if ((!stockBlock || c0 === 32 || c0 === 91) && (token = t.def(src))) {
          src = src.slice(token.raw.length);
          if (lastToken?.type === 'paragraph' || lastToken?.type === 'text') {
            append(lastToken as Tokens.Paragraph | Tokens.Text, token.raw, token.raw);
          } else {
            // The first definition of a label wins, but a later one still consumes its text
            this.tokens.links[token.tag] ||= { href: token.href, title: token.title };
            tokens.push(token);
          }
          continue;
        }
      }

      // table (gfm), lheading
      const pos = fullSrc.length - src.length;
      if (token = t.table(src)
        || ((!stockLheading || hasSetext(pos, rb.lheading)) ? t.lheading(src) : undefined)) {
        src = src.slice(token.raw.length);
        if (!ped && lastParagraphClipped && lastToken?.type === 'paragraph' && token.type === 'heading'
          && t.lheading === p.lheading && iq.at(-2)?.tokens === lastToken.tokens) {
          append(lastToken as Tokens.Paragraph, token.raw, token.text, true);
          Object.assign(lastToken, { type: 'heading', depth: token.depth, text: iq.at(-1)!.src = lastToken.text.trim() });
        } else {
          tokens.push(token);
        }
        continue;
      }

      // top-level paragraph
      // prevent paragraph consuming extensions by clipping 'src' to extension start
      const cutSrc = clipToExtensionStart(this, src, ext?.startBlock);
      if (this.state.top) {
        if (ped && stockPara && t.rules.block.paragraph === origPedanticParagraph && cutSrc === src) {
          if (pos >= pedEnd) {
            const cap = (pedNoLh ??= new RegExp(origPedanticParagraph.source.replace('|' + origLheading.source.slice(1), ''))).exec(src);
            pedEnd = cap ? pos + cap[0].length : pos;
          }
          if (pedEnd > pos) {
            let end = pedEnd, q = fullSrc.indexOf('\n', pos) + 1;
            if (q > 0 && q < end) {
              const leadRe = lhLead ??= new RegExp('(?:' + origLheading.source.slice(4, origLheading.source.indexOf(')((?:.')) + ')', 'y');
              while (q > 0 && q < end) {
                const hit = hasSetext(q, origLheading);
                if (nextSetext === Infinity) break;
                if (hit && ((leadRe.lastIndex = q), !leadRe.test(fullSrc))) {
                  end = q - 1;
                  break;
                }
                q = fullSrc.indexOf('\n', hit ? q : nextBlank) + 1;
              }
            }
            const raw = fullSrc.slice(pos, end);
            token = { type: 'paragraph', raw, text: raw, tokens: this.inline(raw) };
          }
        } else {
          token = t.paragraph(cutSrc);
        }
      }
      if (token) {
        // A table-shaped header rejected by the table tokenizer is still
        // paragraph continuation, not a new block. Keep custom paragraph
        // tokenizers' choice to emit separate paragraphs unchanged.
        if ((lastParagraphClipped || (lastToken === lastParagraph && mergeAdjacentParagraphs)) && lastToken?.type === 'paragraph') {
          append(lastToken as Tokens.Paragraph, token.raw, token.text, true);
          lastParagraph = lastToken;
        } else {
          tokens.push(token);
          lastParagraph = token;
          lastEndsNl = token.raw.endsWith('\n');
        }
        lastParagraphClipped = cutSrc.length !== src.length;
        src = src.slice(token.raw.length);
        continue;
      }

      // text
      if (token = t.text(src)) {
        src = src.slice(token.raw.length);
        if (lastToken?.type === 'text') {
          append(lastToken as Tokens.Text, token.raw, token.text, true);
        } else {
          tokens.push(token);
          lastEndsNl = token.raw.endsWith('\n');
        }
        continue;
      }

      if (src) {
        this.infiniteLoopError(src.charCodeAt(0));
        break;
      }
    }

    this.state.top = true;
    this.state.lastToken = outerLastToken;
    return tokens;
  }

  inline(src: string, tokens: Token[] = []) {
    this.inlineQueue.push({ src, tokens });
    return tokens;
  }

  #resolveRef(orig: string, scan: string, hasMask: boolean, off: number, match0: string, maxEnd: number): [number, number] | null {
    let end = match0.length;
    const isCol = match0.endsWith('[]');
    let refStart = isCol ? (match0[0] === '!' ? 1 : 0) : match0.lastIndexOf('[');
    let label = orig.slice(off + refStart + 1, off + end - (isCol ? 3 : 1));
    if (hasMask && (match0 !== orig.slice(off, off + end) || (refStart <= 1 && orig.charCodeAt(off + end) === 91))) {
      const cap = execMaskedLink(orig.slice(off), {}, this.tokenizer.rules, false, true, scan.slice(off));
      if (!cap || cap[0].length > maxEnd) return null;
      end = cap[0].length;
      refStart = cap[2] ? end - cap[2].length - 2 : 0;
      label = cap[2] || cap[1];
    }
    return Object.hasOwn(this.tokens.links, normalizeLabel(label)) ? [end, refStart] : null;
  }

  /**
   * Does this link text hold a link already? An image does not count: an image
   * may hold a link, a link may not.
   */
  private linkInText(text: string): boolean {
    if (!text.includes('[')) {
      return false;
    }

    const ri = this.tokenizer.rules.inline;
    const scan = this.options.pedantic ? text : scanLinkSpans(text, ri, 1);
    const hasMask = scan !== text;
    ri.blockSkip.lastIndex = ri.reflinkSearch.lastIndex = 0;
    for (const match of scan.matchAll(ri.blockSkip)) {
      // blockSkip also matches code spans and html, and the `!` of an image is
      // left out of the match, so read the character before it.
      if (ri.link.test(match[0]) && scan[match.index - 1] !== '!') return true;
    }

    for (const match of scan.matchAll(ri.reflinkSearch)) {
      const match0 = match[0], res = match0[0] !== '!' ? this.#resolveRef(text, scan, hasMask, match.index, match0, text.length - match.index) : null;
      // a candidate holding a link is not a link either, so it does not count
      if (res && !(res[1] > 1 && this.linkInText(text.slice(match.index + 1, match.index + res[1] - 1)))) return true;
    }

    return false;
  }

  /**
   * Lexing/Compiling
   */
  inlineTokens(src: string, tokens: Token[] = []): Token[] {
    this.tokenizer.lexer = this;
    const t = this.tokenizer;
    const st = this.state;
    const p = _Tokenizer.prototype;
    const ri = t.rules.inline;
    const ext = this.options.extensions;
    const stockInline = st.stockInline ?? isStockInline(t, ext);
    const maskHook = this.options.hooks?.emStrongMask;
    const stockUrlGfm = stockInline && ri.url === origInGfm.url;
    const hasHardBr = ri.br === origInNorm.br && ri.text !== origInBreaks.text
      ? src.includes('  \n')
      : src.includes('\n');
    const hasUrlCue = stockInline && (stockUrlGfm || ri.text !== origInNorm.text) && URL_CUE_RE.test(src);
    const useFastText = stockInline && !hasHardBr && !hasUrlCue;
    const hasEntity = useFastText && src.includes('&#');
    if (useFastText && !maskHook && src && !IS_TOK[src.charCodeAt(0)] && FAST_TEXT_RE.exec(src)![0].length === src.length) {
      pushRawText(tokens, src, st.inRawBlock, hasEntity);
      return tokens;
    }
    // One paren scan per inline run, shared with Tokenizer.link: without a
    // ')' ahead the link regex cannot match, and skipping it avoids its
    // quadratic backtracking over unterminated-link inputs like
    // `'[a](b'.repeat(n)`. Extension tokenizers can pass generated text to
    // nested runs, so each run must check its own source.
    const hasDelimiter = src.includes('*') || src.includes('_') || src.includes('~');
    const maskedSrc = hasDelimiter
      || maskHook
      || t.emStrong !== p.emStrong
      || t.del !== p.del
      ? this.#maskSrc(src)
      : src;
    const prevLP = st.linkParenPossible, prevPL = st.pedParenLine, prevHM = st.htmlMasked, prevUW = st.urlNoWww;
    st.linkParenPossible = src.includes(')');
    st.pedParenLine = this.options.pedantic && st.linkParenPossible ? [src, 0, 0, 0] : undefined;
    const hasOpenBracket = src.includes('[');
    const hm = hasOpenBracket && !this.options.pedantic && src.includes('<') ? scanLinkSpans(src, ri, 0) : src;
    st.htmlMasked = hasOpenBracket ? [src, hm === src ? '' : hm, src] : undefined;
    const prevCloser = hasDelimiter ? swapCloserFrame(null, t, maskedSrc) : null;
    try {
      const fullSrc = src;
      const lastCode = fullSrc.charCodeAt(fullSrc.length - 1);
      const trailingWsStart = stockInline
        && (lastCode <= 32 || lastCode >= 0xa0)
        && fullSrc.includes('\n')
        ? fullSrc.trimEnd().length
        : fullSrc.length;
      let htmlHints: HtmlCloserHints | null = null;
      let btState: BacktickState | null = null;
      let noEmailBefore = 0;
      let lastAt = -2;
      let keepPrevChar = false;
      let prevChar = '';
      let srcLength = Infinity;
      while (src) {
        if (src.length < srcLength) {
          srcLength = src.length;
        } else {
          this.infiniteLoopError(src.charCodeAt(0));
          break;
        }

        const pos = fullSrc.length - src.length;

        if (!keepPrevChar) {
          prevChar = '';
        }
        keepPrevChar = false;

        let token: Tokens.Generic | undefined;

        // extensions
        if (ext?.inline && (token = runExtensions(this, ext.inline, src, tokens))) {
          src = src.slice(token.raw.length);
          tokens.push(token);
          continue;
        }

        const firstCode = src.charCodeAt(0);
        if (!stockInline || IS_TOK[firstCode] || (hasHardBr && pos < trailingWsStart && (firstCode === 32 || firstCode === 10))) {
          if (st.htmlMasked) st.htmlMasked[2] = src;
          // escape, tag, link
          if (token = t.escape(src)
            || ((!stockInline || (firstCode === 60 && canMatchTagAt(fullSrc, pos, htmlHints ??= [-2, -2, -2, -2]))) ? t.tag(src) : undefined)
            || t.link(src)) {
            src = src.slice(token.raw.length);
            tokens.push(token);
            continue;
          }

          // reflink, nolink
          if (token = t.reflink(src, this.tokens.links)) {
            src = src.slice(token.raw.length);
            pushOrMergeText(tokens, token);
            continue;
          }

          // #4099 follow-up: for a run of `*`, `_`, or `~` with no possible closer
          // anywhere ahead in maskedSrc, consume the whole run as literal text in
          // one step while preserving raw-block escaping state.
          if (stockInline && (firstCode === 42 || firstCode === 95 || firstCode === 126)) {
            const slot: 0 | 1 | 2 = firstCode === 42 ? 0 : (firstCode === 95 ? 1 : 2);
            const maskPos = maskedSrc.length - src.length;
            if (cachedLastCloser(t, maskedSrc, slot) <= maskPos) {
              let runEnd = 1;
              while (runEnd < src.length && src.charCodeAt(runEnd) === firstCode) runEnd++;
              prevChar = src[0];
              pushRawText(tokens, src.slice(0, runEnd), st.inRawBlock);
              src = src.slice(runEnd);
              keepPrevChar = true;
              continue;
            }
          }

          // em & strong, code, br, del (gfm), autolink
          st.emSkip = 0;
          if (token = t.emStrong(src, maskedSrc, prevChar)
            || ((!stockInline || (firstCode === 96 && findClosingBackticks(fullSrc, pos, btState ??= [null, 0]) !== -1)) ? t.codespan(src) : undefined)
            || ((!stockInline || pos < trailingWsStart) ? t.br(src) : undefined)
            || t.del(src, maskedSrc, prevChar)
            || t.autolink(src)) {
            src = src.slice(token.raw.length);
            tokens.push(token);
            continue;
          }
        }

        // url (gfm)
        if (!st.inLink && (!stockUrlGfm || hasUrlCue)) {
          // GFM §6.9: an extended `www.` autolink may only start at line start,
          // after whitespace, or after `*`, `_`, `~`, or `(`. Non-text tokens
          // like `[` (failed reflink) or `\[`/`\"`/`\.` (escape) must not allow
          // a following `www.` to trigger an autolink.
          const lt = firstCode === 119 && pos && ri.url === origInGfm.url && src.startsWith('www.') ? tokens.at(-1)?.type : '';
          const bw = (lt === 'text' || lt === 'escape') && !/[\s*_~(]/.test(fullSrc[pos - 1]);
          const c0 = firstCode | 32;
          const canUrl = !stockUrlGfm
            || (!bw && (c0 === 104 || c0 === 102 || c0 === 119 || c0 === 109 || c0 === 120) && URL_PREFIX_RE.test(src))
            || (pos >= noEmailBefore && (lastAt === -2 && (lastAt = fullSrc.lastIndexOf('@')), pos < lastAt));
          if (canUrl) {
            st.urlNoWww = bw;
            token = t.url(src);
            st.urlNoWww = false;
            if (token) {
              src = src.slice(token.raw.length);
              tokens.push(token);
              continue;
            }
            if (stockUrlGfm && pos >= noEmailBefore) {
              const m = NOT_EMAIL_LOCAL_RE.exec(src);
              noEmailBefore = pos + (m ? m.index + 1 : src.length);
            }
          }
        }

        // text
        if (stockInline && (firstCode === 42 || firstCode === 95) && st.emSkip! > 1) {
          const skip = st.emSkip!;
          st.emSkip = 0;
          pushRawText(tokens, src.slice(0, skip), st.inRawBlock);
          src = src.slice(skip);
          if (firstCode !== 95) {
            prevChar = '*';
          }
          keepPrevChar = true;
          continue;
        }
        if (stockInline && pos >= trailingWsStart) {
          pushRawText(tokens, src, st.inRawBlock);
          break;
        }
        let raw: string;
        if (useFastText) {
          raw = FAST_TEXT_RE.exec(src)![0];
          pushRawText(tokens, raw, st.inRawBlock, hasEntity);
        } else if (token = t.inlineText(clipToExtensionStart(this, src, ext?.startInline))) {
          raw = token.raw;
          pushOrMergeText(tokens, token);
        } else {
          this.infiniteLoopError(firstCode);
          break;
        }
        src = src.slice(raw.length);
        const lc = lastCodePoint(raw, raw.length);
        if (lc !== '_') prevChar = lc; // Track prevChar before string of ____ started
        keepPrevChar = true;
      }

      return tokens;
    } finally {
      if (hasDelimiter) swapCloserFrame(prevCloser);
      // Restore the outer run's flag for the rest of its loop.
      st.urlNoWww = prevUW;
      st.linkParenPossible = prevLP;
      st.pedParenLine = prevPL;
      st.htmlMasked = prevHM;
    }
  }

  /**
   * Mask links, code spans, raw html and autolinks. blockSkip finds every
   * `<...>` run, but only real raw html and autolinks take precedence over
   * emphasis: other text in angle brackets, like `<*name*>`, stays unmasked so
   * emphasis can open and close in it. A tag may also run past the first `>`,
   * as in `<a title=">">`, so mask the whole tag.
   */
  #maskBlocks(src: string): string {
    const ri = this.tokenizer.rules.inline;
    const { blockSkip } = ri;
    if (blockSkip === origBlockSkip && !/[`<\[]/.test(src)) {
      return src;
    }
    let htmlHints: HtmlCloserHints | null = null;
    let masked = '';
    let last = 0;
    let match: RegExpExecArray | null;
    blockSkip.lastIndex = 0;
    while ((match = blockSkip.exec(src))) {
      const start = match.index + (match[2]?.length ?? 0);
      let end = match.index + match[0].length;
      if (src[start] === '<') {
        const htmlLen = matchHtmlOrAutolinkLen(src, start, ri, htmlHints ??= [-2, -2, -2, -2]);
        if (!htmlLen) {
          blockSkip.lastIndex = start + 1;
          continue;
        }
        blockSkip.lastIndex = end = start + htmlLen;
      }
      masked += src.slice(last, start) + '[' + 'a'.repeat(end - start - 2) + ']';
      last = end;
    }
    return last === 0 ? src : masked + src.slice(last);
  }

  /**
   * Mask links, code, html and escapes so emStrong and del do not see their
   * delimiters inside them.
   */
  #maskSrc(src: string): string {
    // String with links masked to avoid interference with em and strong
    const ri = this.tokenizer.rules.inline;
    let maskedSrc = this.options.pedantic ? src : scanLinkSpans(src, ri, 1);

    // Mask out reflinks
    if (this.tokens.links && src.includes('[')) {
      const reflinkSearch = ri.reflinkSearch, hasMask = maskedSrc !== src;
      const maskRefs = (s: string, base: number): string => {
        let out = '', last = 0, m: RegExpExecArray | null;
        reflinkSearch.lastIndex = 0;
        while ((m = reflinkSearch.exec(s))) {
          const idx = m.index, match0 = m[0], off = base + idx;
          const res = this.#resolveRef(src, maskedSrc, hasMask, off, match0, s.length - idx);
          if (!res) continue;
          const [end, refStart] = res;
          // CommonMark: "Links may not contain other links, at any level of
          // nesting." A candidate whose text already holds one never becomes a
          // link, so flattening the whole span would hide the emphasis that
          // does still apply inside it. Mask the links it holds instead.
          // Images are exempt: their text is flattened into an alt attribute.
          const rep = refStart > 1 && match0[0] !== '!' && this.linkInText(src.slice(off + 1, off + refStart - 1))
            ? '[' + maskRefs(s.slice(idx + 1, idx + refStart - 1), off + 1) + '][' + 'a'.repeat(end - refStart - 2) + ']'
            : '[' + 'a'.repeat(end - 2) + ']';
          out += s.slice(last, idx) + rep;
          last = idx + end;
          if (hasMask && s.charCodeAt(last - 1) === 97 && src.charCodeAt(base + last - 1) !== 97) {
            const gt = s.indexOf('>', last);
            if (gt > last) {
              out += src.slice(base + last, base + gt);
              last = gt;
            }
          }
          reflinkSearch.lastIndex = last;
        }
        return last ? out + s.slice(last) : s;
      };
      maskedSrc = maskRefs(maskedSrc, 0);
    }

    // Mask out escaped characters.
    // Every mask must keep the length it replaces: emStrong and del line
    // maskedSrc up with src by slicing from the end. `anyPunctuation` matches
    // unicode punctuation, so an escaped astral character is 3 code units.
    // A backslash inside a code span is literal, not an escape. Mask the
    // backticks inside the span instead, so blockSkip still skips all of it.
    if (ri.anyPunctuationOutsideCode === origAnyPunctOutsideCode) {
      maskedSrc = maskEscapesAndCodeSpans(maskedSrc);
    } else {
      maskedSrc = maskedSrc.replace(ri.anyPunctuationOutsideCode, (match0, code, punct) =>
        punct ? '+'.repeat(match0.length) : code ? code + match0.slice(code.length, -code.length).replace(/`/g, '+') + code : match0);
    }

    // Mask out other blocks and blocks from extensions
    maskedSrc = this.#maskBlocks(maskedSrc);
    return this.options.hooks?.emStrongMask?.call({ lexer: this }, maskedSrc) ?? maskedSrc;
  }

  private infiniteLoopError(byte: number) {
    const errMsg = 'Infinite loop on byte: ' + byte;
    if (this.options.silent) console.error(errMsg);
    else throw new Error(errMsg);
  }
}
