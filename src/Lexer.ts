import { _Tokenizer, activeDefer, defLinks, execMaskedLink, origTok, trimInline } from './Tokenizer.ts';
import type { BlockFrame } from './Tokenizer.ts';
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
  canMatchTagAt,
  decodeNumericCharacterReferences,
  findClosingBackticks,
  lastCodePoint,
  matchHtmlOrAutolinkLen,
  normalizeLabel,
  rtrim,
  scanLinkSpans,
  withSaved,
} from './helpers.ts';
import type { BacktickState, HtmlCloserHints } from './helpers.ts';
import type { Token, TokensList, Tokens } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

const BLK_KEYS = 'code,fences,heading,hr,blockquote,list,html,def'.split(',');
const INL_KEYS = 'escape,link,reflink,tag,codespan,br,inlineText,emStrong,del,autolink,url'.split(',');
const IR_KEYS = 'text,br,tag,code,autolink,blockSkip,emStrongLDelim,url,emStrongRDelimAst,emStrongRDelimUnd,delRDelim'.split(',');
const [origInGfm] = origInlineSets;
const sameProps = (a: Record<string, unknown>, b: Record<string, unknown>, keys: string[]) => keys.every(k => a[k] === b[k]);
function isStockInlineCore(t: { rules: _Tokenizer['rules'] }): boolean {
  const ri = t.rules.inline as unknown as Record<string, unknown>;
  return sameProps(t as unknown as Record<string, unknown>, origTok, INL_KEYS)
    && origInlineSets.some(s => sameProps(ri, s as unknown as Record<string, unknown>, IR_KEYS));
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

const UNICODE_PUNCT_RE = /[\p{P}\p{S}]/u;
const PED_OPEN_PUNCT_RE = /[\p{Pi}\p{Ps}"']/u;

/** Tuple `[ch, len, orig, flags(1=open|2=close|4=pedDual), pos, node, prev, next, tok]`. */
type DelimNode = [number, number, number, number, number, number, number, number, Token];

function pushRawText(tokens: Token[], raw: string, escaped: boolean, decode?: boolean, tok?: Tokens.Generic, noMerge?: Token): void {
  const text = tok ? tok.text : (!escaped && decode ? decodeNumericCharacterReferences(raw) : raw);
  const lastToken = tokens.at(-1);
  if (lastToken?.type === 'text' && lastToken !== noMerge) {
    lastToken.raw += raw;
    lastToken.text += text;
  } else {
    tokens.push(tok ?? { type: 'text', raw, text, escaped } as Tokens.Text);
  }
}

const delimCharClass = (s: string) => (!s || /\s/.test(s) ? 1 : UNICODE_PUNCT_RE.test(s) ? 2 : 0);
const canCloseUrl = (f: number, ch: number, n: number, top?: DelimNode) =>
  f === 2 || (f === 3 && (ch === 126 || !(n % 3) || top?.[0] !== ch || (top[2] + n) % 3));

function classifyDelimRun(fullSrc: string, pos: number, len: number, ch: number, gfm: boolean, ped: boolean): number {
  if (ch === 126 && len > 2) return 0;
  const before = lastCodePoint(fullSrc, pos), cp = fullSrc.codePointAt(pos + len);
  const after = cp === undefined ? '' : String.fromCodePoint(cp);
  const b = delimCharClass(before), a = delimCharClass(after);
  if (ped) {
    const open = a !== 1 && (ch === 95 ? !!b : (a < 2 || PED_OPEN_PUNCT_RE.test(after) || !!b));
    const close = b !== 1;
    const dual = close && a !== 1 && !(b === 0 && a === 2);
    return +open | (+close << 1) | (+dual << 2);
  }
  const gfmStar = gfm && ch === 42;
  const left = a !== 1 && (a < 2 || (gfmStar && after === '~') || !!b);
  const right = b !== 1 && (b < 2 || (gfmStar && before === '~') || !!a);
  return ch === 95
    ? +(left && (!right || b === 2)) | (+(right && (!left || a === 2)) << 1)
    : +left | (+right << 1);
}

function processDelims(tokens: Token[], tokBase: number, delims: DelimNode[], fullSrc: string, ped: boolean): void {
  const nodes = tokens.slice(tokBase), prev = nodes.map((_, i) => i - 1), next = nodes.map((_, i) => i + 1);
  next[nodes.length - 1] = -1;
  let head = 0, ci = 0;

  const pushNode = (out: Token[], tok: Token) => {
    if (tok.type === 'text') pushRawText(out, tok.raw, false, false, tok as Tokens.Generic);
    else out.push(tok);
  };
  const unlink = (i: number) => {
    const p = delims[i][6], n = delims[i][7];
    if (p >= 0) delims[p][7] = n;
    if (n >= 0) delims[n][6] = p;
    return n;
  };
  const bottom = new Int32Array(14).fill(-1);

  while (ci >= 0) {
    const c = delims[ci];
    if (!(c[3] & 2)) { ci = c[7]; continue; }
    const ch = c[0], cOrig = c[2], cOpen = c[3] & 1, cDual = ped ? (c[3] & 4) : cOpen;
    const slot = ch === 126 ? 11 + cOrig : (ch === 95 ? 6 : 0) + (cDual ? 3 : 0) + (cOrig % 3);
    const stop = bottom[slot];
    let oi = c[6];
    while (oi >= 0 && delims[oi][4] > stop) {
      const o = delims[oi];
      if ((o[3] & 1) && o[0] === ch
        && (ch === 126 ? o[2] === cOrig : !(((ped ? (o[3] & 4) : (o[3] & 2)) || cDual) && (cOrig % 3) && !((o[2] + cOrig) % 3)))) {
        break;
      }
      oi = o[6];
    }

    if (oi < 0 || delims[oi][4] <= stop) {
      bottom[slot] = c[6] >= 0 ? delims[c[6]][4] : -1;
      ci = cOpen ? c[7] : unlink(ci);
      continue;
    }

    const o = delims[oi], use = ch === 126 ? o[1] : (o[1] >= 2 && c[1] >= 2 ? 2 : 1);
    const inner: Token[] = [];
    for (let cur = next[o[5]]; cur !== c[5]; cur = next[cur]) pushNode(inner, nodes[cur]);
    const innerStart = o[4] + o[1], wi = nodes.length;
    nodes.push({
      type: ch === 126 ? 'del' : use === 2 ? 'strong' : 'em',
      raw: fullSrc.slice(innerStart - use, c[4] + use),
      text: fullSrc.slice(innerStart, c[4]),
      tokens: inner,
    } as Token);

    const trim = (d: DelimNode) => {
      if (d[1] -= use) (nodes[d[5]] as Tokens.Text).raw = (nodes[d[5]] as Tokens.Text).text = nodes[d[5]].raw.slice(0, d[1]);
    };
    trim(o);
    trim(c);
    c[4] += use;

    const L = o[1] ? o[5] : prev[o[5]], R = c[1] ? c[5] : next[c[5]];
    prev.push(L);
    next.push(R);
    if (L >= 0) next[L] = wi; else head = wi;
    if (R >= 0) prev[R] = wi;

    o[7] = ci;
    c[6] = oi;
    if (!o[1]) unlink(oi);
    if (!c[1]) ci = unlink(ci);
  }

  tokens.length = tokBase;
  for (let cur = head; cur >= 0; cur = next[cur]) pushNode(tokens, nodes[cur]);
}

function runExtensions<P, R>(
  lexer: _Lexer<P, R>,
  exts: ((this: { lexer: _Lexer<P, R> }, src: string, tokens: Token[]) => Tokens.Generic | undefined | void)[],
  src: string,
  tokens: Token[],
): Tokens.Generic | undefined {
  for (const fn of exts) {
    const token = fn.call({ lexer }, src, tokens);
    if (token) return token;
  }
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
  return last ? out + src.slice(last) : src;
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
    /** Pre-masked `[fullSrc, maskedSrc, activeSrc]` neutralizing link brackets inside HTML/autolinks/code spans. */
    _h?: [string, string, string];
    /** Unmatched `*`/`_` prefix length safe to emit as literal text on the stock inline path (P0-5). */
    _e?: number;
    /** Per-lexer flag set by `inlineTokens` when `www.` cannot start after the preceding text/escape token. */
    _u?: boolean;
    /** Cached `true` across `lex()` inline queue drain when all inline tokenizers/rules are stock. */
    _s?: boolean;
    /** True while lexing a non-pedantic link/image label where trailing hard line breaks are valid. */
    _b?: boolean;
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
    st._s = (!o.hooks?.emStrongMask && isStockInlineCore(this.tokenizer)) || undefined;
    try {
      for (let i = 0; i < q.length; i++) {
        const next = q[i];
        // an inline <a>, <pre>, <code>, <kbd> or <script> left open ends with the block
        // holding it; carried over, it would suppress later autolinks or text escaping
        st.inLink = st.inRawBlock = false;
        this.inlineTokens(trimInline.has(next.tokens) ? rtrim(next.src) : next.src, next.tokens);
      }
    } finally {
      st._s = undefined;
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
    const st = this.state, outerLastToken = st.lastToken, outerInBq = st.inBlockquote;
    const prevDl = activeDefer[0], prevDf = activeDefer[1];
    try {
      return this.#blockTokens(src, tokens, lastParagraphClipped);
    } finally {
      activeDefer[0] = prevDl;
      activeDefer[1] = prevDf;
      st.top = true;
      st.inBlockquote = outerInBq;
      st.lastToken = outerLastToken;
    }
  }

  #blockTokens(src: string, tokens: Token[], lastParagraphClipped: boolean) {
    this.tokenizer.lexer = this;
    const st = this.state;
    const ped = this.options.pedantic;
    if (ped) {
      src = src.replace(other.tabCharGlobal, '    ').replace(other.spaceLine, '');
    }
    const iq = this.inlineQueue;
    const ext = this.options.extensions;
    const t = this.tokenizer;
    const p = origTok;
    const rb = t.rules.block;
    const b0 = origBlockNormal;
    const stockPara = t.paragraph === p.paragraph;
    const mergeAdjacentParagraphs = this.options.gfm && !ped && stockPara;
    const stockBlock = !ped && t.space === p.space && rb.newline === b0.newline
      && sameProps(t as unknown as Record<string, unknown>, p, BLK_KEYS)
      && sameProps(rb as unknown as Record<string, unknown>, b0 as unknown as Record<string, unknown>, BLK_KEYS);
    const stockLheading = t.lheading === p.lheading
      && (rb.lheading === origLheading || rb.lheading === origLheadingGfm);
    let frames: BlockFrame[] | undefined;
    let pending: BlockFrame[] | undefined;
    const canDefer = this.blockTokens === origBlockTokens;
    const canDeferList = canDefer && t.list === p.list, canDeferBq = canDefer && t.blockquote === p.blockquote;
    let fSrc = src, fToks = tokens, clipped = lastParagraphClipped;
    let fullSrc = fSrc, nextSetext = -1, nextBlank = -1, pedEnd = -1, lastEndsNl = false;
    const push = (tok: Tokens.Generic) => {
      fToks.push(tok);
      lastEndsNl = tok.raw.endsWith('\n');
    };
    const append = (tok: Tokens.Paragraph | Tokens.Text, raw: string, text: string, pop?: boolean) => {
      tok.raw += (lastEndsNl ? '' : '\n') + raw;
      tok.text += '\n' + text;
      if (pop) iq.pop();
      iq.at(-1)!.src = tok.text;
      lastEndsNl = raw.endsWith('\n');
    };
    const hasLh = (pos0: number, re: RegExp) => {
      if (nextSetext < pos0) { SETEXT_RE.lastIndex = pos0; nextSetext = SETEXT_RE.exec(fullSrc)?.index ?? Infinity; }
      if (nextSetext === Infinity) return false;
      if (nextBlank < pos0) {
        const sep = lhSep[re === origLheadingGfm ? 1 : 0] ||= new RegExp(
          '[\\r\\u2028\\u2029]|\\n(?=' + re.source.slice(re.source.indexOf('\\n(?!') + 5, re.source.indexOf('))+?)')) + ')',
          'g',
        );
        sep.lastIndex = pos0;
        nextBlank = sep.exec(fullSrc)?.index ?? Infinity;
      }
      return nextBlank >= nextSetext;
    };
    activeDefer[1] = null;
    for (;;) {
      let srcLength = Infinity;
      let lastParagraph: Token | undefined;
      lastEndsNl = !clipped && !!fToks.at(-1)?.raw.endsWith('\n');
      while (fSrc) {
        if (fSrc.length < srcLength) {
          srcLength = fSrc.length;
        } else {
          this.#infiniteLoopError(fSrc.charCodeAt(0));
          break;
        }

        const lastToken = st.lastToken = fToks.at(-1), lt = lastToken?.type;
        const afterDef = !ped && lt === 'def';
        let token: Tokens.Generic | undefined;

        if (ext?.block && (token = runExtensions(this, ext.block, fSrc, fToks))) {
          fSrc = fSrc.slice(token.raw.length);
          push(token);
          clipped = false;
          continue;
        }

        const c0 = fSrc.charCodeAt(0);
        if (!stockBlock || IS_BLK[c0]) {
          if (!stockBlock || c0 <= 32) {
            // newline
            if (token = t.space(fSrc)) {
              fSrc = fSrc.slice(token.raw.length);
              if (token.raw === '\n' && lastToken) {
                // if there's a single \n as a spacer, it's terminating the last line,
                // so move it there so that we don't get unnecessary paragraph tags
                lastToken.raw += '\n';
                lastEndsNl = true;
              } else {
                fToks.push(token);
              }
              continue;
            }

            // code
            if (!afterDef && (token = t.code(fSrc))) {
              fSrc = fSrc.slice(token.raw.length);
              // An indented code block cannot interrupt a paragraph.
              if (lt === 'paragraph' || lt === 'text') {
                append(lastToken as Tokens.Paragraph | Tokens.Text, token.raw, ped ? token.text : rtrim(token.text, '\n'));
              } else {
                fToks.push(token);
              }
              continue;
            }
          }

          // fences, heading, hr, blockquote, list, html
          if (token = t.fences(fSrc) || t.heading(fSrc) || t.hr(fSrc)
              || (canDeferBq ? (activeDefer[0] = this, activeDefer[1] = pending ??= [], token = t.blockquote(fSrc), activeDefer[1] = null, token) : t.blockquote(fSrc))
              || (canDeferList ? (activeDefer[0] = this, activeDefer[1] = pending ??= [], token = t.list(fSrc), activeDefer[1] = null, token) : t.list(fSrc))
              || t.html(fSrc)) {
            if (pending?.length) {
              const fs = frames ??= [];
              fs.push([fSrc, fToks, token, st.top, st.inBlockquote, fullSrc, nextSetext, nextBlank, pedEnd]);
              for (let i = 0; i < pending.length; i++) fs.push(pending[i]);
              pending.length = 0;
              break;
            }
            fToks.push(token);
            fSrc = fSrc.slice(token.raw.length);
            continue;
          }

          // def
          const ws = (afterDef && rb.def === b0.def && /^(?: {4}| {0,3}\t)[ \t]*(?=\[)/.exec(fSrc)?.[0]) || '';
          if (lt !== 'text' && (!stockBlock || c0 === 32 || c0 === 91 || ws) && (token = t.def(fSrc.slice(ws.length)))) {
            if (ws) token.raw = ws + token.raw;
            fSrc = fSrc.slice(token.raw.length);
            if (lt === 'paragraph') {
              append(lastToken as Tokens.Paragraph, token.raw, token.raw);
            } else {
              // The first definition of a label wins, but a later one still consumes its text
              if (!this.tokens.links[token.tag]) {
                this.tokens.links[token.tag] = { href: token.href, title: token.title };
                defLinks.add(token);
              }
              fToks.push(token);
            }
            continue;
          }
        }

        // table (gfm), lheading
        const pos = fullSrc.length - fSrc.length;
        if (token = t.table(fSrc)
            || ((!stockLheading || hasLh(pos, rb.lheading))
              ? t.lheading(fSrc) || (stockLheading && afterDef ? t.lheading('\0' + fSrc) : undefined)
              : undefined)) {
          if (c0 && token.raw[0] === '\0') {
            token.raw = token.raw.slice(1);
            token.text = iq.at(-1)!.src = token.text.slice(1).trim();
          }
          fSrc = fSrc.slice(token.raw.length);
          if (!ped && clipped && lt === 'paragraph' && token.type === 'heading'
              && t.lheading === p.lheading && iq.at(-2)?.tokens === lastToken!.tokens) {
            append(lastToken as Tokens.Paragraph, token.raw, token.text, true);
            Object.assign(lastToken!, { type: 'heading', depth: token.depth, text: iq.at(-1)!.src = lastToken!.text.trim() });
          } else {
            fToks.push(token);
          }
          continue;
        }

        // top-level paragraph
        // prevent paragraph consuming extensions by clipping 'src' to extension start
        const cutSrc = this.#clipExt(fSrc, ext?.startBlock);
        if (st.top) {
          if (ped && stockPara && rb.paragraph === origPedanticParagraph && cutSrc === fSrc) {
            if (pos >= pedEnd) {
              const cap = (pedNoLh ??= new RegExp(origPedanticParagraph.source.replace('|' + origLheading.source.slice(1), ''))).exec(fSrc);
              pedEnd = cap ? pos + cap[0].length : pos;
            }
            if (pedEnd > pos) {
              let end = pedEnd, q = fullSrc.indexOf('\n', pos) + 1;
              while (q > 0 && q < end) {
                const hit = hasLh(q, origLheading);
                if (nextSetext === Infinity) break;
                const leadRe = lhLead ??= new RegExp('(?:' + origLheading.source.slice(4, origLheading.source.indexOf(')((?:.')) + ')', 'y');
                if (hit && ((leadRe.lastIndex = q), !leadRe.test(fullSrc))) {
                  end = q - 1;
                  break;
                }
                q = fullSrc.indexOf('\n', hit ? q : nextBlank) + 1;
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
          if ((clipped || (lastToken === lastParagraph && mergeAdjacentParagraphs)) && lt === 'paragraph') {
            append(lastToken as Tokens.Paragraph, token.raw, token.text, true);
            lastParagraph = lastToken;
          } else {
            push(token);
            lastParagraph = token;
          }
          clipped = cutSrc.length !== fSrc.length;
          fSrc = fSrc.slice(token.raw.length);
          continue;
        }

        // text
        if (token = t.text(fSrc)) {
          fSrc = fSrc.slice(token.raw.length);
          if (lt === 'text') {
            append(lastToken as Tokens.Text, token.raw, token.text, true);
          } else {
            push(token);
          }
          continue;
        }

        if (fSrc) {
          this.#infiniteLoopError(fSrc.charCodeAt(0));
          break;
        }
      }
      while (frames?.length && typeof frames.at(-1) === 'function') (frames.pop() as (fs: BlockFrame[]) => void)(frames);
      if (!frames?.length) break;
      const next = frames.pop() as Exclude<BlockFrame, (fs: BlockFrame[]) => void>, c = next[2];
      fToks = next[1];
      st.top = next[3];
      st.inBlockquote = next[4];
      if (typeof c === 'boolean') {
        fSrc = next[0];
        clipped = c;
        fullSrc = fSrc;
        nextSetext = nextBlank = pedEnd = -1;
      } else {
        fToks.push(c);
        fSrc = next[0].slice(c.raw.length);
        clipped = false;
        fullSrc = next[5]!;
        nextSetext = next[6]!;
        nextBlank = next[7]!;
        pedEnd = next[8]!;
      }
    }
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
      const cap = execMaskedLink(orig.slice(off), {}, this.tokenizer.rules, !!this.options.pedantic, true, scan.slice(off));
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
  #linkInText(text: string): boolean {
    if (!text.includes('[')) {
      return false;
    }

    const ri = this.tokenizer.rules.inline;
    const scan = scanLinkSpans(text, ri, 1, !this.options.pedantic);
    const hasMask = scan !== text;
    if (this.#maskBlocks(scan, true)) return true;

    ri.reflinkSearch.lastIndex = 0;

    for (const match of scan.matchAll(ri.reflinkSearch)) {
      const match0 = match[0], res = match0[0] !== '!' ? this.#resolveRef(text, scan, hasMask, match.index, match0, text.length - match.index) : null;
      // a candidate holding a link is not a link either, so it does not count
      if (res && !(res[1] > 1 && this.#linkInText(text.slice(match.index + 1, match.index + res[1] - 1)))) return true;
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
    const ri = t.rules.inline;
    const o = this.options, ext = o.extensions, ped = !!o.pedantic;
    const stockCore = st._s ?? isStockInlineCore(t);
    const stockInline = stockCore && !ext?.inline && !ext?.startInline;
    const maskHook = o.hooks?.emStrongMask;
    const stockUrlGfm = stockCore && ri.url === origInGfm.url;
    const hasHardBr = stockInline && src.includes(ri.br === origInGfm.br ? '  \n' : '\n');
    const hasUrlCue = stockUrlGfm && URL_CUE_RE.test(src);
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
    const hasBrk = src.includes('[');
    const hm = hasBrk ? scanLinkSpans(src, ri, 0, !ped) : src;
    const useDelimStack = stockCore;
    const hasDel = ri.delLDelim === origInGfm.delLDelim;
    const maskedSrc = (!useDelimStack || maskHook) && (maskHook || !stockInline || /[*_~]/.test(src)) ? this.#maskSrc(src, hm !== src) : src;
    const prevLP = st.linkParenPossible, prevHM = st._h, prevUW = st._u;
    st.linkParenPossible = src.includes(')');
    st._h = hasBrk ? [src, hm === src ? '' : hm, src] : undefined;
    try {
      const fullSrc = src, dSrc = maskHook ? maskedSrc : fullSrc;
      const tokBase = tokens.length;
      let delims: DelimNode[] | null = null;
      const open = [0, 0, 0, 0];
      let openMask = 0, noUrlEnd = 0, noUrlMask = 0, noUrlClip = 0;
      const needOpen = (stockUrlGfm && hasUrlCue) || (!stockInline && !!ext?.startInline);
      const trackOpen = (d: DelimNode, prev?: DelimNode) => {
        const os = d[0] === 42 ? 0 : d[0] === 95 ? 1 : 1 + d[1];
        if (open[os] && canCloseUrl(d[3], d[0], d[1], prev)) {
          if (!(open[os] = Math.max(0, open[os] - d[1]))) openMask &= ~(1 << os);
        } else if (d[3] & 1) { open[os] += d[1]; openMask |= 1 << os; }
      };
      const trailingWsStart = stockInline && !st._b && fullSrc.includes('\n') ? fullSrc.trimEnd().length : fullSrc.length;
      let htmlHints: HtmlCloserHints | null = null;
      let btState: BacktickState | null = null;
      let lastDouble: [number, number, number] | null = null;
      let delimRunEnd = 0, delimRunFlags = 0;
      let noEmailBefore = 0;
      let lastAt = -2;
      let keepPrevChar = false;
      let prevChar = '';
      let srcLength = Infinity;
      while (src) {
        if (src.length < srcLength) {
          srcLength = src.length;
        } else {
          this.#infiniteLoopError(src.charCodeAt(0));
          break;
        }

        const pos = fullSrc.length - src.length;

        if (!keepPrevChar) {
          prevChar = '';
        }
        keepPrevChar = false;

        let token: Tokens.Generic | undefined;

        // extensions
        if (ext?.inline) {
          const prevLen = tokens.length;
          token = runExtensions(this, ext.inline, src, tokens);
          if (delims?.length) {
            const ld = delims.at(-1)!;
            if (tokens.length !== prevLen || tokens[tokBase + ld[5]] !== ld[8] || ld[8].raw.length !== ld[1]) {
              let w = 0;
              for (let i = 0; i < delims.length; i++) {
                const d = delims[i], slot = tokens.indexOf(d[8], tokBase);
                if (slot < 0 || d[8].raw.length !== d[1]) continue;
                d[5] = slot - tokBase;
                d[6] = w - 1;
                d[7] = -1;
                if (w) delims[w - 1][7] = w;
                delims[w++] = d;
              }
              delims.length = w;
              if (!w) delims = null;
              if (needOpen) {
                open.fill(0);
                openMask = 0;
                if (delims) for (let i = 0; i < delims.length; i++) trackOpen(delims[i], delims[i - 1]);
              }
            }
          }
          if (token) {
            src = src.slice(token.raw.length);
            tokens.push(token);
            continue;
          }
        }

        const noMerge = delims?.at(-1)?.[8];
        const firstCode = src.charCodeAt(0);
        if (!stockInline || IS_TOK[firstCode] || (hasHardBr && pos < trailingWsStart && (firstCode === 32 || firstCode === 10))) {
          if (st._h) st._h[2] = src;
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
            if (token.type === 'text') pushRawText(tokens, token.raw, false, false, token, noMerge);
            else tokens.push(token);
            continue;
          }

          st._e = 0;
          if (useDelimStack && (firstCode === 42 || firstCode === 95 || (hasDel && firstCode === 126))
            && dSrc.charCodeAt(pos) === firstCode) {
            let n: number, flags: number;
            if (pos < delimRunEnd) {
              n = delimRunEnd - pos;
              flags = delimRunFlags;
            } else {
              n = 1;
              while (src.charCodeAt(n) === firstCode && dSrc.charCodeAt(pos + n) === firstCode) n++;
              flags = classifyDelimRun(fullSrc, pos, n, firstCode, hasDel, ped);
              delimRunEnd = pos + n;
              delimRunFlags = flags;
            }
            if ((flags & 1) && !stockInline && ext?.startInline && n > 1) {
              const os = firstCode === 42 ? 0 : firstCode === 95 ? 1 : 1 + n;
              if (!((flags & 2) && open[os])) {
                const cl = this.#clipExt(src, ext.startInline).length;
                if (cl < n) {
                  const di = firstCode === 42 ? 0 : firstCode === 95 ? 1 : 2;
                  const ld = lastDouble ??= [-2, -2, -2];
                  if (ld[di] === -2) ld[di] = fullSrc.lastIndexOf(firstCode === 42 ? '**' : firstCode === 95 ? '__' : '~~');
                  if (ld[di] < pos + n) {
                    if (firstCode === 126) flags = 0;
                    n = cl;
                  }
                }
              }
            }
            if (flags) {
              const run = src.slice(0, n), tok: Tokens.Text = { type: 'text', raw: run, text: run, escaped: st.inRawBlock };
              const list = delims ??= [], idx = list.length;
              if (idx) list[idx - 1][7] = idx;
              const node: DelimNode = [firstCode, n, n, flags, pos, tokens.length - tokBase, idx - 1, -1, tok];
              list.push(node);
              if (needOpen) trackOpen(node, list[idx - 1]);
              tokens.push(tok);
              src = src.slice(n);
              continue;
            }
            st._e = n;
          } else if (token = (!useDelimStack ? t.emStrong(src, maskedSrc, prevChar) : undefined)
            || ((!stockInline || (firstCode === 96 && findClosingBackticks(fullSrc, pos, btState ??= [null, 0]) !== -1)) ? t.codespan(src) : undefined)
            || ((!stockInline || pos < trailingWsStart) ? t.br(src) : undefined)
            || (!useDelimStack ? t.del(src, maskedSrc, prevChar) : undefined)
            || t.autolink(src)) {
            src = src.slice(token.raw.length);
            tokens.push(token);
            continue;
          }
        }

        // url (gfm)
        if (!st.inLink && (!st._e || firstCode === 95) && (!stockUrlGfm || hasUrlCue)) {
          // GFM §6.9: an extended `www.` autolink may only start at line start,
          // after whitespace, or after `*`, `_`, `~`, or `(`. Non-text tokens
          // like `[` (failed reflink) or `\[`/`\"`/`\.` (escape) must not allow
          // a following `www.` to trigger an autolink.
          const lt = firstCode === 119 && pos && ri.url === origInGfm.url && src.startsWith('www.') ? tokens.at(-1)?.type : '';
          const bw = (lt === 'text' || lt === 'escape') && !/[\s*_~(]/.test(fullSrc[pos - 1]);
          const isPfx = !bw && URL_PREFIX_RE.test(src);
          const canUrl = !stockUrlGfm || isPfx
            || (pos >= noEmailBefore && (lastAt === -2 && (lastAt = fullSrc.lastIndexOf('@')), pos < lastAt));
          if (canUrl) {
            st._u = bw;
            let urlSrc = src;
            if (openMask && stockUrlGfm) {
              if (isPfx && pos < noUrlEnd && !(openMask & ~noUrlMask) && (!noUrlClip || (openMask & noUrlClip))) {
                if (noUrlClip) urlSrc = src.slice(0, noUrlEnd - pos);
              } else {
                let i = 0, sawAt = isPfx, clipBit = 0;
                for (; i < src.length; i++) {
                  const c = src.charCodeAt(i);
                  if (isPfx ? (c <= 32 || c === 60 || (c >= 160 && /\s/.test(src[i]))) : ((sawAt || c !== 64) && NOT_EMAIL_LOCAL_RE.test(src[i]))) break;
                  if (c === 64) sawAt = true;
                  else if (sawAt && (c === 42 || c === 95 || (hasDel && c === 126)) && dSrc.charCodeAt(pos + i) === c) {
                    let n = 1;
                    while (src.charCodeAt(i + n) === c && dSrc.charCodeAt(pos + i + n) === c) n++;
                    const os = c === 42 ? 0 : c === 95 ? 1 : 1 + n;
                    if (open[os] && canCloseUrl(classifyDelimRun(fullSrc, pos + i, n, c, hasDel, ped), c, n, delims!.at(-1))) {
                      urlSrc = src.slice(0, i);
                      clipBit = 1 << os;
                      break;
                    }
                    i += n - 1;
                  }
                }
                if (isPfx) {
                  noUrlMask = pos < noUrlEnd && pos + i === noUrlEnd ? noUrlMask | openMask : openMask;
                  noUrlEnd = pos + i;
                  noUrlClip = clipBit;
                }
              }
            }
            token = t.url(urlSrc);
            if (urlSrc !== src && token?.raw.length !== urlSrc.length) token = isPfx ? token : t.url(src);
            st._u = false;
            if (token) {
              st._e = 0;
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
        let raw: string;
        const clipSrc = !useFastText && !stockInline ? this.#clipExt(src, ext?.startInline) : src;
        const emE = st._e && (stockInline || clipSrc.length >= st._e) ? st._e : 0;
        if (emE) {
          raw = src.slice(0, emE);
          st._e = 0;
          pushRawText(tokens, raw, st.inRawBlock, false, undefined, noMerge);
        } else if (stockInline && pos >= trailingWsStart) {
          pushRawText(tokens, src, st.inRawBlock, false, undefined, noMerge);
          break;
        } else if (useFastText) {
          raw = FAST_TEXT_RE.exec(src)![0];
          pushRawText(tokens, raw, st.inRawBlock, hasEntity, undefined, noMerge);
        } else if (token = t.inlineText(clipSrc)) {
          raw = token.raw;
          if (token.type === 'text') pushRawText(tokens, token.raw, false, false, token, noMerge);
          else tokens.push(token);
        } else {
          this.#infiniteLoopError(firstCode);
          break;
        }
        src = src.slice(raw.length);
        const lc = lastCodePoint(raw, raw.length);
        if (lc !== '_' || src[0] !== '_') prevChar = lc; // Track prevChar before string of ____ started
        keepPrevChar = true;
      }

      if (delims) processDelims(tokens, tokBase, delims, fullSrc, ped);
      return tokens;
    } finally {
      // Restore the outer run's flag for the rest of its loop.
      st._u = prevUW;
      st.linkParenPossible = prevLP;
      st._h = prevHM;
    }
  }

  /**
   * Mask links, code spans, raw html and autolinks. blockSkip finds every
   * `<...>` run, but only real raw html and autolinks take precedence over
   * emphasis: other text in angle brackets, like `<*name*>`, stays unmasked so
   * emphasis can open and close in it. A tag may also run past the first `>`,
   * as in `<a title=">">`, so mask the whole tag.
   */
  #maskBlocks(src: string): string;
  #maskBlocks(src: string, findLink: true): boolean;
  #maskBlocks(src: string, findLink?: boolean): string | boolean {
    const ri = this.tokenizer.rules.inline;
    const { blockSkip } = ri;
    if (!findLink && blockSkip === origBlockSkip && !/[`<\[]/.test(src)) {
      return src;
    }
    let htmlHints: HtmlCloserHints | null = null, masked = '', last = 0, match: RegExpExecArray | null;
    blockSkip.lastIndex = 0;
    while ((match = blockSkip.exec(src))) {
      const start = match.index, m0 = match[0];
      let end = start + m0.length;
      if (src[start] === '<') {
        const htmlLen = matchHtmlOrAutolinkLen(src, start, ri, htmlHints ??= [-2, -2, -2, -2]);
        blockSkip.lastIndex = end = start + (htmlLen || 1);
        if (!htmlLen || findLink) continue;
      } else if (findLink) {
        if (ri.link.test(m0) && src[start - 1] !== '!') return true;
        continue;
      }
      masked += src.slice(last, start) + '[' + 'a'.repeat(end - start - 2) + ']';
      last = end;
    }
    return findLink ? false : (last ? masked + src.slice(last) : src);
  }

  /**
   * Mask links, code, html and escapes so emStrong and del do not see their
   * delimiters inside them.
   */
  #maskSrc(src: string, needLinkMask?: boolean): string {
    // String with links masked to avoid interference with em and strong
    const ri = this.tokenizer.rules.inline;
    let maskedSrc = needLinkMask ? scanLinkSpans(src, ri, 1, !this.options.pedantic) : src;

    // Mask out reflinks
    const links = this.tokens.links;
    if (links && src.includes('[')) {
      for (const k in links) {
        if (!Object.hasOwn(links, k)) continue;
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
            const rep = refStart > 1 && match0[0] !== '!' && this.#linkInText(src.slice(off + 1, off + refStart - 1))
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
        break;
      }
    }

    // Mask out escaped characters.
    // Every mask must keep the length it replaces: emStrong and del line
    // maskedSrc up with src by slicing from the end. `anyPunctuation` matches
    // unicode punctuation, so an escaped astral character is 3 code units.
    // A backslash inside a code span is literal, not an escape. Mask the
    // backticks inside the span instead, so blockSkip still skips all of it.
    maskedSrc = ri.anyPunctuationOutsideCode === origAnyPunctOutsideCode
      ? maskEscapesAndCodeSpans(maskedSrc)
      : maskedSrc.replace(ri.anyPunctuationOutsideCode, (match0, code, punct) =>
        punct ? '+'.repeat(match0.length) : code ? code + match0.slice(code.length, -code.length).replace(/`/g, '+') + code : match0);

    // Mask out other blocks and blocks from extensions
    maskedSrc = this.#maskBlocks(maskedSrc);
    return this.options.hooks?.emStrongMask?.call({ lexer: this }, maskedSrc) ?? maskedSrc;
  }

  #clipExt(src: string, starts: ((this: { lexer: _Lexer<ParserOutput, RendererOutput> }, src: string) => number | void)[] | undefined): string {
    if (!starts) return src;
    let idx = Infinity;
    const sub = src.slice(1);
    for (const fn of starts) {
      const s = fn.call({ lexer: this }, sub);
      if (typeof s === 'number' && s >= 0 && s < idx) idx = s;
    }
    return idx < Infinity ? src.slice(0, idx + 1) : src;
  }

  #infiniteLoopError(byte: number) {
    const errMsg = 'Infinite loop on byte: ' + byte;
    if (this.options.silent) console.error(errMsg);
    else throw new Error(errMsg);
  }
}

const origBlockTokens = _Lexer.prototype.blockTokens;
