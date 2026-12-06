import { _Tokenizer, activeDefer, activeInlineDefer, defLinks, delimCache, execMaskedLink, origTok, trimInline } from './Tokenizer.ts';
import type { BlockFrame } from './Tokenizer.ts';

export const origMask: [unknown] = [0];
import { _defaults } from './defaults.ts';
import {
  other,
  block,
  inline,
  origAnyPunctOutsideCode,
  origBlockNormal,
  origBlockPed,
  origBlockSkip,
  origBlockquoteSetextReplace2,
  origGfmParagraph,
  origInlineSets,
  origLheading,
  origLheadingGfm,
  origListItemRegex,
  origPedTag,
  origPunct,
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
  trimTrailingBlankLines,
  withSaved,
} from './helpers.ts';
import type { BacktickState, HtmlCloserHints } from './helpers.ts';
import type { Token, TokensList, Tokens } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

const TOK_KEYS = Object.keys(origTok);
const BLK_KEYS = TOK_KEYS.slice(1, 10);
const INL_KEYS = TOK_KEYS.slice(14);
const INL_DEF_KEYS = INL_KEYS.slice(4, 9);
const [origInGfm] = origInlineSets, INL_R_KEYS = Object.keys(origInGfm);
const sameProps = (a: Record<string, unknown>, b: Record<string, unknown>, keys = INL_R_KEYS) => keys.every(k => a[k] === b[k]);
function isStockInlineCore(t: { rules: _Tokenizer['rules'] }): boolean {
  const ri = t.rules.inline as unknown as Record<string, unknown>;
  return sameProps(t as unknown as Record<string, unknown>, origTok, INL_KEYS)
    && origInlineSets.some(s => sameProps(ri, s as unknown as Record<string, unknown>));
}

const URL_PREFIX_RE = /^(?:https?|ftp):\/\/[a-zA-Z0-9-]/i;
const NOT_EMAIL_LOCAL_RE = /[^\w.+-]/;
const URL_CUE_RE = /:\/\/|www\.|(?:mailto|xmpp):|@/;
const FAST_TEXT_RE = /^(?:`+|~+|[^`~])[^\\<![`*~_]*/;
const FAST_TOK_RE = /[\\<![`*~_]/;
const mkMap = (s: string) => {
  const a: number[] = [];
  for (let i = 0; i < s.length; i++) a[s.charCodeAt(i)] = 1;
  return a;
};
const IS_TOK = mkMap('\\<![`*~_');
const IS_BLK = mkMap(' \t\n`~#>_*-+0123456789<[');
const normSrc = (s: string) => (s.includes('\r') ? s.replace(other.carriageReturn, '\n') : s).replaceAll('\0', '\uFFFD');
const SETEXT_RE = /.\n {0,3}(?:=+|-+)[ \t]*(?:\n|$)/g;
const PED_CLOSE_RE = /(?:<\/(\w+))?>(?: *\n{2,}|\s*$)/g;
const PED_ATTR_RE = /"[^"]*"|'[^']*'|(\s[^'"/>\s]*)|(\/?>(?: *\n{2,}|\s*$))/y;
const lhSep: (RegExp | undefined)[] = [];
let pedNoLh: RegExp | undefined;
let lhLead: RegExp | undefined;

function appendTok(
  tok: Tokens.Paragraph | Tokens.Text,
  raw: string,
  text: string,
  iq: { src: string, tokens: Token[] }[],
  lastEndsNl: boolean,
  pop?: boolean,
): boolean {
  tok.raw += (lastEndsNl ? '' : '\n') + raw;
  if (pop) iq.pop();
  iq.at(-1)!.src = tok.text += '\n' + text;
  return raw.endsWith('\n');
}

function pedHtml(
  t: _Tokenizer,
  fSrc: string,
  fullSrc: string,
  pos: number,
  pedCl: Record<string, number>,
  lt?: string,
): Tokens.HTML | undefined {
  const pm = origPedTag.exec(fSrc);
  if (!pm) return t.html(fSrc);
  if (!('' in pedCl)) {
    pedCl[''] = 0;
    PED_CLOSE_RE.lastIndex = 0;
    for (let m: RegExpExecArray | null; (m = PED_CLOSE_RE.exec(fullSrc));) pedCl[''] = pedCl[m[1] || ''] = m.index;
  }
  if (pos >= pedCl['']) return;
  const end = pos + pm[0].length;
  if ((lt === 'text' || lt === 'paragraph') && !t.rules.other.htmlBeginRegex(4).test(fSrc)) return;
  if (pedCl[pm[1]] > end) return t.html(fSrc);
  if (pedCl['>' + (end - pm[1].length - 1)]) return;
  PED_ATTR_RE.lastIndex = end;
  for (let m: RegExpExecArray | null; (m = PED_ATTR_RE.exec(fullSrc));) {
    if (m[2]) {
      const raw = trimTrailingBlankLines(fullSrc.slice(pos, PED_ATTR_RE.lastIndex), 1);
      return { type: 'html', block: true, raw, pre: false, text: raw };
    }
    if (m[1]) {
      for (let j = -1; (j = m[1].indexOf('<', j + 1)) !== -1;) {
        const k = '>' + (m.index + j);
        if (pedCl[k]) return;
        pedCl[k] = 1;
      }
    }
  }
}

/** Tuple `[ch, len, orig, flags(1=open|2=close), pos, node, prev, next]`. */
type DelimNode = [number, number, number, number, number, number, number, number];

function pushRawText(tokens: Token[], raw: string, escaped: boolean, decode?: boolean, tok?: Tokens.Generic): void {
  const text = tok ? tok.text : (!escaped && decode ? decodeNumericCharacterReferences(raw) : raw);
  const lastToken = tokens.at(-1);
  if (lastToken?.type === 'text') {
    lastToken.raw += raw;
    lastToken.text += text;
  } else {
    tokens.push(tok ?? { type: 'text', raw, text, escaped } as Tokens.Text);
  }
}

function pushNode(out: Token[], tok: Token, fromDelim?: boolean): void {
  if (fromDelim && (tok as Tokens.Generic).type === 'delim') (tok as Tokens.Generic).type = 'text';
  if (tok.type === 'text') pushRawText(out, tok.raw, false, false, tok as Tokens.Generic);
  else out.push(tok);
}

const delimMask = (c: number, hasDel: boolean) => c === 42 ? 63 : c === 95 ? 4032 : hasDel && c === 126 ? 12288 : 0;
const delimSlot = (ch: number, n: number, f: number) => ch === 126 ? 11 + n : (ch === 95 ? 6 : 0) + (f === 3 ? 3 : 0) + (n % 3);
const delimCharClass = (s: string) => (!s || /\s/.test(s) ? 1 : origPunct.test(s) ? 2 : 0);
const urlCloseMask = (ch: number, n: number, f: number): number =>
  !(f & 2) ? 0 : ch === 126 ? 1 << (11 + n) : (n % 3 ? 63 & ~((8 + (f & 1)) << (3 - (n % 3))) : 63) << (ch === 95 ? 6 : 0);

function classifyDelimRun(fullSrc: string, pos: number, len: number, ch: number, gfm: boolean): number {
  if (ch === 126 && len > 2) return 0;
  const before = lastCodePoint(fullSrc, pos), cp = fullSrc.codePointAt(pos + len);
  const after = cp! >= 0 ? String.fromCodePoint(cp!) : '';
  const b = delimCharClass(before), a = delimCharClass(after), gfmStar = gfm && ch === 42;
  const left = a !== 1 && (a < 2 || (gfmStar && after === '~') || !!b);
  const right = b !== 1 && (b < 2 || (gfmStar && before === '~') || !!a);
  const u = ch === 95;
  return +(left && (!u || !right || b === 2)) | (+(right && (!u || !left || a === 2)) << 1);
}

const DELIM_BOTTOM = new Int32Array(14);

const mkDelimTok = (ch: number, use: number, fullSrc: string, innerStart: number, cPos: number, tokens: Token[]): Token => ({
  type: ch === 126 ? 'del' : use === 2 ? 'strong' : 'em',
  raw: fullSrc.slice(innerStart - use, cPos + use),
  text: fullSrc.slice(innerStart, cPos),
  tokens,
} as Token);

function processDelims(tokens: Token[], tokBase: number, delims: DelimNode[], fullSrc: string): void {
  if (delims.length === 2) {
    const o = delims[0], c = delims[1], use = o[1];
    if ((o[3] & 1) && (c[3] & 2) && o[0] === c[0] && use === c[1] && use <= 2) {
      const oi = tokBase + o[5], ci = tokBase + c[5];
      tokens.splice(oi, ci - oi + 1, mkDelimTok(o[0], use, fullSrc, o[4] + use, c[4], tokens.slice(oi + 1, ci)));
      return;
    }
  }
  const nodes = tokens.slice(tokBase), nLen = nodes.length, prev: number[] = [], next: number[] = [];
  for (let i = 0; i < nLen; i++) { prev[i] = i - 1; next[i] = i + 1; }
  next[nLen - 1] = -1;
  let head = 0, ci = 0;

  const unlink = (i: number) => {
    const p = delims[i][6], n = delims[i][7];
    if (p >= 0) delims[p][7] = n;
    if (n >= 0) delims[n][6] = p;
    return n;
  };
  const bottom = DELIM_BOTTOM.fill(-1);

  while (ci >= 0) {
    const c = delims[ci];
    if (!(c[3] & 2)) { ci = c[7]; continue; }
    const [ch, , cOrig, cf] = c;
    const slot = delimSlot(ch, cOrig, cf), cm = urlCloseMask(ch, cOrig, cf);
    const stop = bottom[slot];
    let oi = c[6], o: DelimNode | undefined;
    while (oi >= 0 && delims[oi][4] > stop) {
      const d = delims[oi];
      if ((d[3] & 1) && (cm & (1 << delimSlot(d[0], d[2], d[3])))) { o = d; break; }
      oi = d[6];
    }

    if (!o) {
      bottom[slot] = c[6] >= 0 ? delims[c[6]][4] : -1;
      ci = cf & 1 ? c[7] : unlink(ci);
      continue;
    }

    const on = o[5], cn = c[5], use = o[1] > 1 && c[1] > 1 ? 2 : 1;
    const inner: Token[] = [];
    for (let cur = next[on]; cur !== cn; cur = next[cur]) pushNode(inner, nodes[cur], true);
    const wi = nodes.length;
    nodes.push(mkDelimTok(ch, use, fullSrc, o[4] + o[1], c[4], inner));

    o[7] = ci;
    c[6] = oi;
    if (o[1] -= use) { const n = nodes[on] as Tokens.Text; n.raw = n.text = n.raw.slice(0, o[1]); } else unlink(oi);
    if (c[1] -= use) { const n = nodes[cn] as Tokens.Text; n.raw = n.text = n.raw.slice(0, c[1]); } else ci = unlink(ci);
    c[4] += use;

    const L = o[1] ? on : prev[on], R = c[1] ? cn : next[cn];
    prev.push(L);
    next.push(R);
    if (L >= 0) next[L] = wi; else head = wi;
    if (R >= 0) prev[R] = wi;
  }

  tokens.length = tokBase;
  for (let cur = head; cur >= 0; cur = next[cur]) pushNode(tokens, nodes[cur], true);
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
    return withSaved(options?.tokenizer, ['options', 'rules', 'lexer'], () => new _Lexer<ParserOutput, RendererOutput>(options).inlineTokens(normSrc(src)));
  }

  /**
   * Preprocessing
   */
  lex(src: string) {
    this.blockTokens(normSrc(src), this.tokens);

    const st = this.state, q = this.inlineQueue, mh = this.options.hooks?.emStrongMask;
    st._s = (!(mh && mh !== origMask[0]) && isStockInlineCore(this.tokenizer)) || undefined;
    try {
      for (const next of q) {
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
    const [prevDl, prevDf, prevTok, prevRaw] = activeDefer;
    try {
      activeDefer[0] = this;
      activeDefer[1] = null;
      return this.#blockTokens(src, tokens, lastParagraphClipped);
    } finally {
      activeDefer[0] = prevDl;
      activeDefer[1] = prevDf;
      activeDefer[2] = prevTok;
      activeDefer[3] = prevRaw;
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
    const stockBlock = !ped && rb.newline === b0.newline
      && sameProps(t as unknown as Record<string, unknown>, p, BLK_KEYS)
      && sameProps(rb as unknown as Record<string, unknown>, b0 as unknown as Record<string, unknown>, BLK_KEYS);
    const stockLhRule = rb.lheading === origLheading || rb.lheading === origLheadingGfm;
    const stockLheading = t.lheading === p.lheading && stockLhRule;
    let frames: BlockFrame[] | undefined;
    let pending: BlockFrame[] | undefined;
    const canDefer = this.blockTokens === origBlockTokens, ro = t.rules.other;
    let fSrc = src, fToks = tokens, clipped = +lastParagraphClipped;
    let fullSrc = fSrc, nextSetext = -1, nextBlank = -1, pedEnd = -1, pedDef = 0, lastEndsNl: boolean;
    let pedCl: Record<string, number> | null = null;
    const hasLh = (pos0: number, re: RegExp) => {
      if (nextSetext < pos0) nextSetext = fullSrc.indexOf('\n', pos0) < 0 ? Infinity : (SETEXT_RE.lastIndex = pos0, SETEXT_RE.exec(fullSrc)?.index ?? Infinity);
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
        let token: Tokens.Generic | false | undefined;

        if (ext?.block && (token = runExtensions(this, ext.block, fSrc, fToks))) {
          fSrc = fSrc.slice(token.raw.length);
          fToks.push(token);
          lastEndsNl = token.raw.endsWith('\n');
          clipped = 0;
          continue;
        }

        const c0 = fSrc.charCodeAt(0), pos = fullSrc.length - fSrc.length;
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
            if (!afterDef && !(lt === 'paragraph' && (clipped > 1 || (!ped && clipped && stockLheading && hasLh(pos, rb.lheading)))) && (token = t.code(fSrc))) {
              fSrc = fSrc.slice(token.raw.length);
              // An indented code block cannot interrupt a paragraph.
              if (lt === 'paragraph' || lt === 'text') {
                lastEndsNl = appendTok(lastToken as Tokens.Paragraph | Tokens.Text, token.raw, ped ? token.text : rtrim(token.text, '\n'), iq, lastEndsNl);
              } else {
                fToks.push(token);
              }
              continue;
            }
          }

          // fences, heading, hr, blockquote, list, html
          if (token = t.fences(fSrc) || t.heading(fSrc) || t.hr(fSrc)
              || (canDefer && t.blockquote === p.blockquote && rb.blockquote === b0.blockquote && ro.blockquoteSetextReplace2 === origBlockquoteSetextReplace2 && (activeDefer[1] = pending ??= []), t.blockquote(fSrc))
              || (canDefer && t.list === p.list && rb.list === b0.list && ro.listItemRegex === origListItemRegex && (activeDefer[1] = pending ??= []), t.list(fSrc))
              || (ped && t.html === p.html && rb.html === origBlockPed.html ? pedHtml(t, fSrc, fullSrc, pos, pedCl ??= Object.create(null), lt) : t.html(fSrc))) {
            if (pending?.length) {
              const fs = frames ??= [];
              if (fs.length > src.length * 4 + 64) {
                this.#infiniteLoopError(fSrc.charCodeAt(0));
                return tokens;
              }
              fs.push([fSrc, fToks, token, st.top, st.inBlockquote, fullSrc, nextSetext, nextBlank, pedEnd, pedDef, pedCl]);
              for (const f of pending) fs.push(f);
              pending.length = 0;
              break;
            }
            fToks.push(token);
            fSrc = fSrc.slice(token.raw.length);
            continue;
          }

          // def
          const ws = (afterDef && rb.def === b0.def && /^(?: {4}| {0,3}\t)[ \t]*(?=\[)/.exec(fSrc)?.[0]) || '';
          const pDef = ped && t.def === p.def && rb.def === origBlockPed.def;
          if (lt !== 'text' && (!stockBlock || c0 === 32 || c0 === 91 || ws) && (!pDef || pos >= pedDef)) {
            if (token = t.def(fSrc.slice(ws.length))) {
              if (ws) token.raw = ws + token.raw;
              fSrc = fSrc.slice(token.raw.length);
              if (lt === 'paragraph') {
                lastEndsNl = appendTok(lastToken as Tokens.Paragraph, token.raw, token.raw, iq, lastEndsNl);
              } else {
                // The first definition of a label wins, but a later one still consumes its text
                this.tokens.links[token.tag] ??= (defLinks.add(token), { href: token.href, title: token.title });
                fToks.push(token);
              }
              continue;
            }
            if (pDef && /^ *\[/.test(fSrc)) pedDef = (fullSrc.indexOf(']', pos) + 1) || Infinity;
          }
        }

        const mergePara = lt === 'paragraph' && (clipped > 0 || (lastToken === lastParagraph && this.options.gfm && !ped && rb.paragraph === origGfmParagraph));

        // table (gfm), lheading
        if (token = t.table(fSrc)
            || ((!stockLheading || hasLh(pos, rb.lheading))
              && ((activeDefer[2] = fSrc, t.lheading(fSrc))
                || (stockLheading && (afterDef || (!ped && clipped > 0 && lt === 'paragraph')) && (activeDefer[2] = '\0' + fSrc, t.lheading(activeDefer[2] as string)))))) {
          if (c0 && token.raw[0] === '\0') {
            token.raw = token.raw.slice(1);
            activeDefer[3] = activeDefer[3]?.slice(1);
            token.text = iq.at(-1)!.src = token.text.slice(1).trim();
          }
          fSrc = fSrc.slice(token.raw.length);
          if (!ped && mergePara && token.type === 'heading'
              && token === activeDefer[2] && token.raw === activeDefer[3] && stockLhRule && iq.at(-2)?.tokens === lastToken!.tokens) {
            lastEndsNl = appendTok(lastToken as Tokens.Paragraph, token.raw, token.text, iq, lastEndsNl, true);
            (lastToken as Tokens.Heading).type = 'heading';
            (lastToken as Tokens.Heading).depth = token.depth;
            lastToken!.text = iq.at(-1)!.src = lastToken!.text.trim();
          } else {
            fToks.push(token);
          }
          continue;
        }

        // top-level paragraph
        // prevent paragraph consuming extensions by clipping 'src' to extension start
        const cutSrc = this.#clipExt(fSrc, ext?.startBlock);
        if (st.top) {
          if (ped && t.paragraph === p.paragraph && rb.paragraph === origBlockPed.paragraph && cutSrc === fSrc) {
            if (pos >= pedEnd) {
              pedEnd = pos + ((pedNoLh ??= new RegExp(origBlockPed.paragraph.source.replace('|' + origLheading.source.slice(1), ''))).exec(fSrc)?.[0].length ?? 0);
            }
            if (pedEnd > pos) {
              let end = pedEnd, q = fullSrc.indexOf('\n', pos) + 1;
              const leadRe = lhLead ??= new RegExp('(?:' + origLheading.source.slice(4, origLheading.source.indexOf(')((?:.')) + ')', 'y');
              while (q && q < end) {
                const hit = hasLh(q, origLheading);
                if (nextSetext === Infinity) break;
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
            activeDefer[2] = cutSrc;
            token = t.paragraph(cutSrc);
          }
        }
        if (token) {
          // A table-shaped header rejected by the table tokenizer is still
          // paragraph continuation, not a new block. Keep custom paragraph
          // tokenizers' choice to emit separate paragraphs unchanged.
          const isStockPara = token === activeDefer[2] && token.raw === activeDefer[3];
          if (mergePara && (clipped > 0 || isStockPara) && iq.at(-2)?.tokens === lastToken!.tokens) {
            lastEndsNl = appendTok(lastToken as Tokens.Paragraph, token.raw, token.text, iq, lastEndsNl, true);
            lastParagraph = lastToken;
          } else {
            fToks.push(token);
            lastEndsNl = token.raw.endsWith('\n');
            lastParagraph = isStockPara ? token : undefined;
          }
          clipped = cutSrc.length < fSrc.length
            ? (/^\n[ \t]+$/.test(cutSrc.slice(token.raw.length)) ? 2 : 1)
            : 0;
          fSrc = fSrc.slice(token.raw.length);
          continue;
        }

        // text
        if (token = t.text(fSrc)) {
          fSrc = fSrc.slice(token.raw.length);
          if (lt === 'text') {
            lastEndsNl = appendTok(lastToken as Tokens.Text, token.raw, token.text, iq, lastEndsNl, true);
          } else {
            fToks.push(token);
            lastEndsNl = token.raw.endsWith('\n');
          }
          continue;
        }

        this.#infiniteLoopError(fSrc.charCodeAt(0));
        break;
      }
      while (frames?.length && typeof frames.at(-1) === 'function') (frames.pop() as (fs: BlockFrame[]) => void)(frames);
      if (!frames?.length) break;
      const next = frames.pop() as Exclude<BlockFrame, (fs: BlockFrame[]) => void>;
      let s0!: string, c: boolean | Token;
      [s0, fToks, c, st.top, st.inBlockquote,
        fullSrc = ped ? s0.replace(other.spaceLine, '') : s0,
        nextSetext = -1, nextBlank = -1, pedEnd = -1, pedDef = 0, pedCl = null] = next;
      if (typeof c === 'boolean') {
        fSrc = fullSrc;
        clipped = +c;
      } else {
        fToks.push(c);
        fSrc = s0.slice(c.raw.length);
        clipped = 0;
      }
    }
    return tokens;
  }

  inline(src: string, tokens: Token[] = []) {
    this.inlineQueue.push({ src, tokens });
    return tokens;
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
    const mh = o.hooks?.emStrongMask, maskHook = mh && mh !== origMask[0];
    const stockUrlGfm = stockCore && ri.url === origInGfm.url;
    const useDelimStack = stockInline && !ped && !maskHook && this.inlineTokens === origInlineTokens;
    const hasDel = ri.delLDelim === origInGfm.delLDelim;
    const outTokens = tokens;
    const prevLP = st.linkParenPossible, prevHM = st._h, prevUW = st._u;
    const [prevID0, prevID1] = activeInlineDefer, prevDC = !useDelimStack ? delimCache.get(this) : undefined;
    activeInlineDefer[0] = activeInlineDefer[1] = null;
    type InlineFrame = [
      string, Token[], string, string, boolean, [string, string, string] | undefined,
      number, number, number, Token, ReturnType<typeof delimCache.get>,
      boolean, boolean, boolean, number, HtmlCloserHints | null, BacktickState | null,
    ];
    let iFrames: InlineFrame[] | undefined;
    let fullSrc!: string, maskedSrc!: string, noEmailBefore!: number, lastAt!: number, urlFailEnd!: number, urlBadEnd!: number, resumed = false;
    let fastNoBr!: boolean, hasUrlCue!: boolean, hasEntity!: boolean, trailingWsStart!: number;
    let htmlHints!: HtmlCloserHints | null, btState!: BacktickState | null;
    try {
      for (;;) {
        if (!resumed) {
          fastNoBr = stockInline && !src.includes(ri.br === origInGfm.br ? '  \n' : '\n');
          hasUrlCue = stockUrlGfm && URL_CUE_RE.test(src);
          hasEntity = fastNoBr && src.includes('&#');
          if (fastNoBr && !hasUrlCue && !maskHook && src && !FAST_TOK_RE.test(src)) {
            pushRawText(tokens, src, st.inRawBlock, hasEntity);
            src = '';
          } else {
            const hasBrk = src.includes('[');
            const hm = hasBrk ? scanLinkSpans(src, ri, 0, !ped) : src;
            fullSrc = src;
            maskedSrc = maskHook || (!useDelimStack && (!stockInline || /[*_~]/.test(src))) ? this.#maskSrc(src, hm !== src) : src;
            st.linkParenPossible = src.includes(')');
            st._h = hasBrk ? [src, hm === src ? '' : hm, src] : undefined;
            noEmailBefore = urlFailEnd = urlBadEnd = 0;
            lastAt = hasUrlCue ? src.lastIndexOf('@') : -1;
            trailingWsStart = stockInline && !st._b && src.includes('\n') ? src.trimEnd().length : src.length;
            htmlHints = btState = null;
          }
        }
        const tokBase = tokens.length;
        let delims: DelimNode[] | undefined;
        let open: Int32Array | undefined, opStack: number[] | undefined;
        let openMask = 0;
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

          let token: Tokens.Generic | false | undefined;

          // extensions
          if (ext?.inline && (token = runExtensions(this, ext.inline, src, tokens))) {
            src = src.slice(token.raw.length);
            tokens.push(token);
            continue;
          }

          const firstCode = src.charCodeAt(0);
          if (!stockInline || IS_TOK[firstCode] || (!fastNoBr && pos < trailingWsStart && (firstCode === 32 || firstCode === 10))) {
            if (st._h) st._h[2] = src;
            // escape, tag, link
            if (token = t.escape(src)
              || ((!stockInline || (firstCode === 60 && canMatchTagAt(fullSrc, pos, htmlHints ??= [-2, -2, -2, -2]))) && t.tag(src))
              || t.link(src)) {
              src = src.slice(token.raw.length);
              tokens.push(token);
              continue;
            }

            // reflink, nolink
            if (token = t.reflink(src, this.tokens.links)) {
              src = src.slice(token.raw.length);
              pushNode(tokens, token as Token);
              continue;
            }

            st._e = 0;
            if (useDelimStack && delimMask(firstCode, hasDel)) {
              let n = 1;
              while (src.charCodeAt(n) === firstCode) n++;
              const flags = classifyDelimRun(fullSrc, pos, n, firstCode, hasDel);
              if (flags) {
                const run = src.slice(0, n), list = delims ??= [], idx = list.length;
                if (idx) list[idx - 1][7] = idx;
                list.push([firstCode, n, n, flags, pos, tokens.length - tokBase, idx - 1, -1]);
                if (stockUrlGfm && hasUrlCue) {
                  const op = open ??= new Int32Array(40), st2 = opStack ??= [], cm = urlCloseMask(firstCode, n, flags);
                  let rem = n;
                  while (rem && (openMask & cm)) {
                    const u = st2.pop()!, b = st2.pop()!, use = rem > 1 && u > 1 ? 2 : 1;
                    if ((cm & (1 << b)) && (rem -= use, u > use)) st2.push(b, u - use);
                    else if (!--op[b]) openMask &= ~(1 << b);
                  }
                  if (rem && (flags & 1)) {
                    const b = delimSlot(firstCode, n, flags);
                    st2.push(b, rem);
                    if (!op[b]++) openMask |= 1 << b;
                  }
                }
                tokens.push({ type: 'delim', raw: run, text: run, escaped: st.inRawBlock } as unknown as Tokens.Text);
                src = src.slice(n);
                continue;
              }
              st._e = n;
            } else {
              if (!useDelimStack && this.inlineTokens === origInlineTokens
                && (stockCore || sameProps(t as unknown as Record<string, unknown>, origTok, INL_DEF_KEYS))) activeInlineDefer[0] = this;
              token = (!useDelimStack && t.emStrong(src, maskedSrc, prevChar))
                || ((!stockInline || (firstCode === 96 && findClosingBackticks(fullSrc, pos, btState ??= [null, 0]) !== -1)) && t.codespan(src))
                || ((!stockInline || pos < trailingWsStart) && t.br(src))
                || (!useDelimStack && t.del(src, maskedSrc, prevChar))
                || t.autolink(src);
              activeInlineDefer[0] = null;
              if (token) {
                const def = activeInlineDefer[1] as [string, Token[]] | null;
                if (def) {
                  if (token.raw && def[0].length < src.length) {
                    (iFrames ??= []).push([
                      src.slice(token.raw.length), tokens, fullSrc, maskedSrc, st.linkParenPossible, st._h,
                      noEmailBefore, lastAt, urlBadEnd, token, delimCache.get(this),
                      fastNoBr, hasUrlCue, hasEntity, trailingWsStart, htmlHints, btState,
                    ]);
                    [src, tokens] = def;
                    resumed = false;
                    break;
                  }
                  activeInlineDefer[1] = null;
                }
                src = src.slice(token.raw.length);
                tokens.push(token);
                continue;
              }
            }
          }

          // url (gfm)
          if (!st.inLink && (!st._e || firstCode === 95) && (!stockUrlGfm || hasUrlCue)) {
            const isWww = firstCode === 119 && /^www\.[a-zA-Z0-9-]/.test(src);
            let lt: string | undefined = isWww && pos && ri.url === origInGfm.url ? tokens.at(-1)?.type : '';
            const bw = (lt === 'text' || lt === 'escape') && !/[\s*_~(]/.test(fullSrc[pos - 1]);
            const hasAt = stockUrlGfm && pos < lastAt;
            const isPfx = !bw && (isWww || URL_PREFIX_RE.test(src) || (hasAt && /^(?:mailto|xmpp):/.test(src)));
            if (!stockUrlGfm || isPfx || hasAt) {
              let end = fullSrc.length, minU = -1;
              if (openMask) {
                let mask = 0;
                for (let b = 0; b < 14; b++) {
                  if (openMask & (1 << b)) {
                    const v = open![b + 14];
                    if (v <= pos) mask |= 1 << b;
                    else if (v < end) end = v;
                  }
                }
                if (mask) {
                  for (let i = 0, lim = end - pos; i < lim; i++) {
                    const c = src.charCodeAt(i);
                    if (/[\s<]/.test(src[i])) {
                      end = pos + i;
                      break;
                    }
                    if (mask & delimMask(c, hasDel)) {
                      let n = 1;
                      while (src.charCodeAt(i + n) === c) n++;
                      if (mask & urlCloseMask(c, n, classifyDelimRun(fullSrc, pos + i, n, c, hasDel))) {
                        end = pos + i;
                        break;
                      }
                      i += n - 1;
                    }
                  }
                }
                for (let b = 0, m = Infinity; b < 14; b++) {
                  if (mask & (1 << b)) open![b + 14] = end;
                  if ((openMask & 4032 & (1 << b)) && open![b + 14] < m) m = open![(minU = b) + 14];
                }
              }
              const canUrl = hasAt && pos >= (minU < 0 ? noEmailBefore : open![minU + 28]);
              if (!stockUrlGfm || (isPfx && pos >= (minU < 0 ? urlBadEnd : open![minU + 22])) || canUrl) {
                st._u = bw;
                const urlSrc = openMask ? src.slice(0, end - pos) : src;
                lt = stockUrlGfm && isPfx && isWww ? /^[\w.-]+/.exec(urlSrc)![0] : '';
                if (!lt || canUrl || urlSrc[lt.length] !== '+' || ri.url.test(lt + '+')) {
                  token = t.url(urlSrc);
                }
                st._u = false;
                if (token) {
                  st._e = 0;
                  src = src.slice(token.raw.length);
                  tokens.push(token);
                  continue;
                }
                if (lt) {
                  const e = pos + rtrim(lt, '._').lastIndexOf('_');
                  if (minU < 0) urlBadEnd = Math.max(urlBadEnd, e);
                  else open![minU + 22] = Math.max(open![minU + 22], e);
                }
                if (canUrl) {
                  const m = NOT_EMAIL_LOCAL_RE.exec(urlSrc);
                  const next = pos + (m ? m.index + 1 : urlSrc.length);
                  if (minU < 0) noEmailBefore = next; else open![minU + 28] = next;
                }
              }
            }
          }

          // text
          let raw: string;
          const clipSrc = ext?.startInline ? this.#clipExt(src, ext.startInline) : src;
          if (st._e && clipSrc.length >= st._e) {
            raw = src.slice(0, st._e);
            st._e = 0;
            pushRawText(tokens, raw, st.inRawBlock);
          } else if (stockInline && pos >= trailingWsStart) {
            pushRawText(tokens, src, st.inRawBlock);
            break;
          } else if (fastNoBr && (!hasUrlCue || pos >= urlFailEnd)
            && (raw = FAST_TEXT_RE.exec(src)![0], !hasUrlCue
              || (((src.charCodeAt(raw.length) !== 95 || pos >= lastAt)
                && !URL_CUE_RE.test(raw)) || ((urlFailEnd = pos + raw.length), false)))) {
            pushRawText(tokens, raw, st.inRawBlock, hasEntity);
          } else if (token = t.inlineText(clipSrc)) {
            raw = token.raw;
            pushNode(tokens, token as Token);
          } else {
            this.#infiniteLoopError(firstCode);
            break;
          }
          src = src.slice(raw.length);
          if (!useDelimStack) {
            const lc = lastCodePoint(raw, raw.length);
            if (lc !== '_' || src[0] !== '_') prevChar = lc; // Track prevChar before string of ____ started
            keepPrevChar = true;
          }
        }

        if (activeInlineDefer[1]) { activeInlineDefer[1] = null; continue; }
        if (delims) processDelims(tokens, tokBase, delims, fullSrc);
        if (!iFrames?.length) return outTokens;
        let tok: Token, dc: ReturnType<typeof delimCache.get>;
        [
          src, tokens, fullSrc, maskedSrc, st.linkParenPossible, st._h,
          noEmailBefore, lastAt, urlBadEnd, tok, dc,
          fastNoBr, hasUrlCue, hasEntity, trailingWsStart, htmlHints, btState,
        ] = iFrames.pop()!;
        tokens.push(tok);
        delimCache.set(this, dc);
        resumed = true;
      }
    } finally {
      activeInlineDefer[0] = prevID0;
      activeInlineDefer[1] = prevID1;
      if (!useDelimStack) delimCache.set(this, prevDC);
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
    if (!findLink && blockSkip === origBlockSkip && !/[`<[]/.test(src)) {
      return src;
    }
    let htmlHints: HtmlCloserHints | undefined, masked = '', last = 0, match: RegExpExecArray | null;
    blockSkip.lastIndex = 0;
    while ((match = blockSkip.exec(src))) {
      const start = match.index, m0 = match[0];
      let end = start + m0.length;
      if (m0[0] === '<') {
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
        const maskRefs = (s: string, base: number, find?: boolean): string => {
          if (find) {
            if (!s.includes('[')) return '';
            if (this.#maskBlocks(s, true)) return '1';
          }
          let out = '', last = 0, m: RegExpExecArray | null;
          reflinkSearch.lastIndex = 0;
          while ((m = reflinkSearch.exec(s))) {
            const idx = m.index, match0 = m[0], off = base + idx, isImg = match0[0] === '!';
            if (find && isImg) continue;
            let end = match0.length;
            const isCol = match0.endsWith('[]');
            let refStart = isCol ? +isImg : match0.lastIndexOf('[');
            let label = src.slice(off + refStart + 1, off + end - (isCol ? 3 : 1));
            if (hasMask && (match0 !== src.slice(off, off + end) || (refStart <= 1 && src.charCodeAt(off + end) === 91))) {
              const cap = execMaskedLink(src.slice(off), {}, this.tokenizer.rules, !!this.options.pedantic, true, maskedSrc.slice(off));
              if (!cap || cap[0].length > s.length - idx) continue;
              end = cap[0].length;
              refStart = cap[2] ? end - cap[2].length - 2 : 0;
              label = cap[2] || cap[1];
            }
            if (!Object.hasOwn(links, normalizeLabel(label))) continue;
            const sub = refStart > 1 ? s.slice(idx + 1, idx + refStart - 1) : '';
            if (find) {
              if (!(sub && maskRefs(sub, off + 1, true))) return '1';
              reflinkSearch.lastIndex = idx + match0.length;
              continue;
            }
            const rep = sub && !isImg && maskRefs(sub, off + 1, true)
              ? '[' + maskRefs(sub, off + 1) + '][' + 'a'.repeat(end - refStart - 2) + ']'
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
          return find ? '' : (last ? out + s.slice(last) : s);
        };
        maskedSrc = maskRefs(maskedSrc, 0);
        break;
      }
    }

    maskedSrc = ri.anyPunctuationOutsideCode === origAnyPunctOutsideCode
      ? scanLinkSpans(maskedSrc, ri, 3)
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
const origInlineTokens = _Lexer.prototype.inlineTokens;
