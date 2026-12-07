import { _Tokenizer, LEX_INT, activeDefer, activeInlineDefer, defLinks, delimCache, execMaskedLink, matchCodespan, origTok, trimInline } from './Tokenizer.ts';
import type { BlockFrame, LexInt } from './Tokenizer.ts';

export const origMask: [unknown] = [0];
import { _defaults } from './defaults.ts';
import {
  other,
  block,
  inline,
  origBlockNormal,
  origBlockPed,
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

const BLK_KEYS = Object.keys(origTok).slice(1, 10);
const INL_KEYS = Object.keys(origTok).slice(14);
const INL_DEF_KEYS = INL_KEYS.slice(4, 9);
const INL_R_KEYS = Object.keys(origInlineSets[0]);
const sameProps = (a: Record<string, unknown>, b: Record<string, unknown>, keys = INL_R_KEYS) => keys.every(k => a[k] === b[k]);
const isStockInlineCore = (t: { rules: _Tokenizer['rules'] }) =>
  sameProps(t as unknown as Record<string, unknown>, origTok, INL_KEYS)
  && origInlineSets.some(s => sameProps(t.rules.inline as unknown as Record<string, unknown>, s as unknown as Record<string, unknown>));

const URL_CUE_RE = /:\/\/|www\.|(?:mailto|xmpp):|@/;
const EMAIL_LOCAL_RE = /[\w.+-]*/y, EMAIL_DOM_RE = /@[\w-]+\./y;
const leadAt = (s: string, pos: number, chk: number): number => {
  if (pos < Math.abs(chk)) return chk;
  EMAIL_LOCAL_RE.lastIndex = pos;
  EMAIL_LOCAL_RE.test(s);
  const j = EMAIL_LOCAL_RE.lastIndex;
  if (s.charCodeAt(j) === 64) {
    EMAIL_DOM_RE.lastIndex = j;
    if (EMAIL_DOM_RE.test(s)) return j;
  }
  return -(j + 1);
};
const wwwBadAt = (s: string, e: number): number => {
  while (s[e - 1] === '.') e--;
  const u = s.lastIndexOf('_', e - 1);
  return u >= 0 && s.slice(u + 1, e).split('.', 3).length < 3 ? u : -1;
};
const FAST_TEXT_RE = /(?:`+|~+|[^`~])[^\\<![`*~_]*/y;
const IS_TOK: number[] = [], IS_BLK: number[] = [];
for (const c of '\\<![`*~_') IS_TOK[c.charCodeAt(0)] = 1;
for (const c of ' \t\n`~#>_*-+0123456789<[') IS_BLK[c.charCodeAt(0)] = 1;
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
  pop?: Token[],
): boolean {
  tok.raw += (lastEndsNl ? '' : '\n') + raw;
  tok.text += '\n' + text;
  if (pop && iq.at(-1)?.tokens === pop) iq.pop();
  if (tok.tokens && iq.at(-1)?.tokens === tok.tokens) iq.at(-1)!.src = tok.text;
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

const delimSlot = (ch: number, n: number, f: number) => ch === 126 ? 11 + n : (ch === 95 ? 6 : 0) + ((f & 3) === 3 ? 3 : 0) + (n % 3);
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

function processDelims(tokens: Token[], tokBase: number, delims: DelimNode[], fullSrc: string, pairMap?: Record<number, number>): number | void {
  if (!pairMap && delims.length === 2) {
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
    const slot = delimSlot(c[0], c[2], c[3]), cm = urlCloseMask(c[0], c[2], c[3]);
    let oi = c[6], o: DelimNode | undefined;
    for (; oi >= 0 && delims[oi][4] > bottom[slot]; oi = delims[oi][6]) {
      const d = delims[oi];
      if ((d[3] & 1) && (cm & (1 << delimSlot(d[0], d[2], d[3])))) { o = d; break; }
    }

    if (!o) {
      bottom[slot] = c[6] >= 0 ? delims[c[6]][4] : -1;
      ci = c[3] & 1 ? c[7] : unlink(ci);
      continue;
    }

    const use = o[1] > 1 && c[1] > 1 ? 2 : 1, inner: Token[] = [], wi = nodes.length;
    if (pairMap) {
      // Paired opener/closer slices are disjoint by char offset: encode distance & `use` (1|2) with sign (+open/-close).
      const s = o[4] + o[1] - use, k = (c[4] - s) * 2 + use - 1;
      pairMap[s] = k;
      pairMap[c[4]] = -k;
    } else {
      for (let cur = next[o[5]]; cur !== c[5]; cur = next[cur]) pushNode(inner, nodes[cur], true);
    }
    nodes.push(mkDelimTok(c[0], use, fullSrc, o[4] + o[1], c[4], inner));

    o[7] = ci;
    c[6] = oi;
    if (o[1] -= use) { const n = nodes[o[5]] as Tokens.Text; n.raw = n.text = n.raw.slice(0, o[1]); } else unlink(oi);
    if (c[1] -= use) { const n = nodes[c[5]] as Tokens.Text; n.raw = n.text = n.raw.slice(0, c[1]); } else ci = unlink(ci);
    c[4] += use;

    const L = o[1] ? o[5] : prev[o[5]], R = c[1] ? c[5] : next[c[5]];
    prev.push(L);
    next.push(R);
    if (L >= 0) next[L] = wi; else head = wi;
    if (R >= 0) prev[R] = wi;
  }

  if (pairMap) {
    for (const d of delims) if (d[1]) pairMap[d[4]] = 0;
    return 1;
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
    (this as unknown as Record<typeof LEX_INT, LexInt>)[LEX_INT] = { e: 0, u: false, b: false };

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

    const st = this.state, li = (this as unknown as Record<typeof LEX_INT, LexInt>)[LEX_INT], q = this.inlineQueue;
    li.s = ((this.options.hooks?.emStrongMask ?? origMask[0]) === origMask[0] && isStockInlineCore(this.tokenizer)) || undefined;
    try {
      for (let i = 0; i < q.length; i++) {
        const next = q[i];
        // an inline <a>, <pre>, <code>, <kbd> or <script> left open ends with the block
        // holding it; carried over, it would suppress later autolinks or text escaping
        st.inLink = st.inRawBlock = false;
        this.inlineTokens(trimInline.has(next.tokens) ? rtrim(next.src) : next.src, next.tokens);
      }
    } finally {
      li.s = undefined;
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
    const st = this.state, t = this.tokenizer;
    t.lexer = this;
    const ped = this.options.pedantic;
    if (ped) {
      src = src.replace(other.tabCharGlobal, '    ').replace(other.spaceLine, '');
    }
    const iq = this.inlineQueue;
    const ext = this.options.extensions;
    const rb = t.rules.block;
    const stockBlock = !ped && rb.newline === origBlockNormal.newline
      && sameProps(t as unknown as Record<string, unknown>, origTok, BLK_KEYS)
      && sameProps(rb as unknown as Record<string, unknown>, origBlockNormal as unknown as Record<string, unknown>, BLK_KEYS);
    const stockLheading = t.lheading === origTok.lheading && (rb.lheading === origLheading || rb.lheading === origLheadingGfm);
    let frames: BlockFrame[] | undefined;
    let pending: BlockFrame[] | undefined;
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
            if (!(!ped && lt === 'def') && !(lt === 'paragraph' && (clipped > 1 || (!ped && clipped && stockLheading && hasLh(pos, rb.lheading)))) && (token = t.code(fSrc))) {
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
              || (this.blockTokens === origBlockTokens && t.blockquote === origTok.blockquote && rb.blockquote === origBlockNormal.blockquote && t.rules.other.blockquoteSetextReplace2 === origBlockquoteSetextReplace2 && (activeDefer[1] = pending ??= []), t.blockquote(fSrc))
              || (this.blockTokens === origBlockTokens && t.list === origTok.list && rb.list === origBlockNormal.list && t.rules.other.listItemRegex === origListItemRegex && (activeDefer[1] = pending ??= []), t.list(fSrc))
              || (ped && t.html === origTok.html && rb.html === origBlockPed.html ? pedHtml(t, fSrc, fullSrc, pos, pedCl ??= Object.create(null), lt) : t.html(fSrc))) {
            if (pending?.length) {
              frames ??= [];
              if (frames.length > src.length * 4 + 64) {
                this.#infiniteLoopError(fSrc.charCodeAt(0));
                return tokens;
              }
              frames.push([fSrc, fToks, token, st.top, st.inBlockquote, fullSrc, nextSetext, nextBlank, pedEnd, pedDef, pedCl]);
              for (const f of pending) frames.push(f);
              pending.length = 0;
              break;
            }
            fToks.push(token);
            fSrc = fSrc.slice(token.raw.length);
            continue;
          }

          // def
          const ws = (!ped && lt === 'def' && rb.def === origBlockNormal.def && /^(?: {4}| {0,3}\t)[ \t]*(?=\[)/.exec(fSrc)?.[0]) || '';
          const pDef = ped && t.def === origTok.def && rb.def === origBlockPed.def;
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

        // table (gfm), lheading
        if (token = t.table(fSrc)
            || ((!stockLheading || hasLh(pos, rb.lheading))
              && ((activeDefer[2] = fSrc, t.lheading(fSrc))
                || (stockLheading && ((!ped && lt === 'def') || (!ped && clipped > 0 && lt === 'paragraph')) && (activeDefer[2] = '\0' + fSrc, t.lheading(activeDefer[2] as string)))))) {
          if (c0 && token.raw[0] === '\0') {
            token.raw = token.raw.slice(1);
            activeDefer[3] = activeDefer[3]?.slice(1);
            token.text = iq.at(-1)!.src = token.text.slice(1).trim();
          }
          fSrc = fSrc.slice(token.raw.length);
          if (!ped && lt === 'paragraph' && (clipped > 0 || (lastToken === lastParagraph && this.options.gfm && rb.paragraph === origGfmParagraph))
              && token.type === 'heading' && token === activeDefer[2] && token.raw === activeDefer[3]
              && (rb.lheading === origLheading || rb.lheading === origLheadingGfm) && lastToken!.tokens && iq.at(-2)?.tokens === lastToken!.tokens) {
            lastEndsNl = appendTok(lastToken as Tokens.Paragraph, token.raw, token.text, iq, lastEndsNl, token.tokens);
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
          if (ped && t.paragraph === origTok.paragraph && rb.paragraph === origBlockPed.paragraph && cutSrc === fSrc) {
            if (pos >= pedEnd) {
              pedEnd = pos + ((pedNoLh ??= new RegExp(origBlockPed.paragraph.source.replace('|' + origLheading.source.slice(1), ''))).exec(fSrc)?.[0].length ?? 0);
            }
            if (pedEnd > pos) {
              let end = pedEnd, q = fullSrc.indexOf('\n', pos) + 1;
              lhLead ??= new RegExp('(?:' + origLheading.source.slice(4, origLheading.source.indexOf(')((?:.')) + ')', 'y');
              while (q && q < end) {
                if (hasLh(q, origLheading)) {
                  lhLead.lastIndex = q;
                  if (!lhLead.test(fullSrc)) {
                    end = q - 1;
                    break;
                  }
                } else if (nextSetext === Infinity) {
                  break;
                } else {
                  q = nextBlank;
                }
                q = fullSrc.indexOf('\n', q) + 1;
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
          if (lt === 'paragraph' && (clipped > 0 || (lastToken === lastParagraph && this.options.gfm && !ped && rb.paragraph === origGfmParagraph && isStockPara))
              && lastToken!.tokens && iq.at(-2)?.tokens === lastToken!.tokens) {
            lastEndsNl = appendTok(lastToken as Tokens.Paragraph, token.raw, token.text, iq, lastEndsNl, token.tokens);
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
            lastEndsNl = appendTok(lastToken as Tokens.Text, token.raw, token.text, iq, lastEndsNl, token.tokens);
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
      const fr = frames.pop() as Exclude<BlockFrame, (fs: BlockFrame[]) => void>;
      const s0 = fr[0], c = fr[2];
      fToks = fr[1];
      st.top = fr[3];
      st.inBlockquote = fr[4];
      if (typeof c === 'boolean') {
        fSrc = fullSrc = ped ? s0.replace(other.spaceLine, '') : s0;
        nextSetext = nextBlank = pedEnd = -1;
        pedDef = 0;
        pedCl = null;
        clipped = +c;
      } else {
        fToks.push(c);
        fSrc = s0.slice(c.raw.length);
        fullSrc = fr[5]!;
        nextSetext = fr[6]!;
        nextBlank = fr[7]!;
        pedEnd = fr[8]!;
        pedDef = fr[9]!;
        pedCl = fr[10]!;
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
    const t = this.tokenizer;
    t.lexer = this;
    const st = this.state, li = (this as unknown as Record<typeof LEX_INT, LexInt>)[LEX_INT];
    const ri = t.rules.inline;
    const ext = this.options.extensions, ped = !!this.options.pedantic;
    const stockCore = li.s ?? isStockInlineCore(t);
    const stockInline = stockCore && !ext?.inline && !ext?.startInline;
    const hasMask = (this.options.hooks?.emStrongMask ?? origMask[0]) !== origMask[0];
    const stockUrlGfm = stockCore && ri.url === origInlineSets[0].url;
    const useDelimStack = stockInline && !ped && !hasMask && this.inlineTokens === origInlineTokens;
    const hasDel = ri.delLDelim === origInlineSets[0].delLDelim;
    const eInLink = st.inLink, eInRaw = st.inRawBlock, eEm = st.linkEmitted;
    const prevLP = st.linkParenPossible, prevHM = li.h, prevUW = li.u;
    const prevID0 = activeInlineDefer[0], prevID1 = activeInlineDefer[1], prevDC = !useDelimStack ? delimCache.get(this) : undefined;
    activeInlineDefer[0] = activeInlineDefer[1] = null;
    type InlineFrame = [
      string, Token[], string, string, boolean, [string, string, string] | undefined,
      number, number, number, Token, ReturnType<typeof delimCache.get>,
      boolean, boolean, boolean, number, HtmlCloserHints | null, BacktickState | null,
    ];
    let iFrames: InlineFrame[] | undefined, pairMap: Record<number, number> | undefined;
    let fullSrc!: string, maskedSrc!: string, noEmailBefore!: number, noEmailEnd!: number, noEmailDot!: number, lastAt!: number, urlFailEnd!: number, urlBadEnd!: number, urlBadLim!: number, leadChk = 0, resumed = false;
    let fastNoBr!: boolean, hasUrlCue!: boolean, hasEntity!: boolean, trailingWsStart!: number;
    let htmlHints!: HtmlCloserHints | null, btState!: BacktickState | null;
    try {
      for (;;) {
        if (!resumed) {
          fastNoBr = stockInline && !src.includes(ri.br === origInlineSets[0].br ? '  \n' : '\n');
          hasUrlCue = stockUrlGfm && URL_CUE_RE.test(src);
          hasEntity = fastNoBr && src.includes('&#');
          if (fastNoBr && !hasUrlCue && !hasMask && src && !/[\\<![`*~_]/.test(src)) {
            pushRawText(tokens, src, st.inRawBlock, hasEntity);
            src = '';
          } else {
            fullSrc = src;
            li.h = src.includes('[') ? [src, (maskedSrc = scanLinkSpans(src, ri, 0, !ped)) === src ? '' : maskedSrc, src] : undefined;
            maskedSrc = hasMask || (!useDelimStack && (!stockInline || /[*_~]/.test(src))) ? this.#maskSrc(src, !!li.h?.[1]) : src;
            st.linkParenPossible = src.includes(')');
            noEmailBefore = urlFailEnd = urlBadEnd = leadChk = 0;
            lastAt = hasUrlCue ? src.lastIndexOf('@') : -1;
            trailingWsStart = stockInline && !li.b && src.includes('\n') ? src.trimEnd().length : src.length;
            htmlHints = btState = null;
          }
        }
        const tokBase = tokens.length;
        let delims: DelimNode[] | undefined;
        let open: Int32Array | undefined, opStack: number[] | undefined, pStack: number[] | undefined;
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
          // Pop Pass-1 pairs whose closer was jumped over by a newly exposed Pass-2 codespan/tag/autolink.
          if (pStack) while (pStack.at(-1)! < pos) pStack.length -= 2;

          if (!keepPrevChar) {
            prevChar = '';
          }
          keepPrevChar = false;

          let token: Tokens.Generic | false | undefined, raw: string;

          // extensions
          if (ext?.inline && (token = runExtensions(this, ext.inline, src, tokens))) {
            src = src.slice(token.raw.length);
            tokens.push(token);
            continue;
          }

          let firstCode = src.charCodeAt(0);
          if (!stockInline || IS_TOK[firstCode] || (!fastNoBr && pos < trailingWsStart && (firstCode === 32 || firstCode === 10))) {
            if (li.h) li.h[2] = src;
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

            li.e = 0;
            if (useDelimStack && (firstCode === 42 || firstCode === 95 || (hasDel && firstCode === 126))) {
              let n = 1, flags = 0;
              const pm = resumed ? pairMap : undefined;
              if (pm?.[pos]) {
                const a = Math.abs(pm[pos]);
                n = (a & 1) + 1;
                if (pm[pos] > 0) {
                  flags = 1;
                  (pStack ??= []).push(pos, pos + (a >>> 1));
                } else if (pStack?.at(-2) === pos - (a >>> 1)) {
                  pStack.length -= 2;
                  flags = 2;
                }
              } else {
                while (src.charCodeAt(n) === firstCode) {
                  if (pm && pos + n in pm) break;
                  n++;
                }
                // Unmatched prefix of a partially matched opener run (e.g. `__www.a@b.c/foo_`): skip `t.url`.
                if (pm && pm[pos + n] > 0) firstCode = 0;
                else if (pm?.[pos] !== 0) {
                  flags = classifyDelimRun(fullSrc, pos, n, firstCode, hasDel);
                  if (flags && firstCode === 95 && !st.inLink && pos < lastAt && pos < (leadChk = leadAt(fullSrc, pos, leadChk))) {
                    if (pm) flags = 0; else pairMap ??= {};
                  }
                }
              }
              if (flags) {
                raw = src.slice(0, n);
                delims ??= [];
                if (delims.length) delims.at(-1)![7] = delims.length;
                delims.push([firstCode, n, n, flags, pos, tokens.length - tokBase, delims.length - 1, -1]);
                if (!resumed && hasUrlCue) {
                  open ??= new Int32Array(14);
                  opStack ??= [];
                  const cm = urlCloseMask(firstCode, n, flags);
                  let rem = n;
                  while (rem && (openMask & cm)) {
                    const u = opStack.pop()!, b = opStack.pop()!, use = rem > 1 && u > 1 ? 2 : 1;
                    if ((cm & (1 << b)) && (rem -= use, u > use)) opStack.push(b, u - use);
                    else if (!--open[b]) openMask &= ~(1 << b);
                  }
                  if (rem && (flags & 1)) {
                    const b = delimSlot(firstCode, n, flags);
                    opStack.push(b, rem);
                    if (!open[b]++) openMask |= 1 << b;
                  }
                }
                tokens.push({ type: 'delim', raw, text: raw, escaped: st.inRawBlock } as unknown as Tokens.Text);
                src = src.slice(n);
                continue;
              }
              li.e = n;
            } else {
              if (!useDelimStack && this.inlineTokens === origInlineTokens
                && (stockCore || sameProps(t as unknown as Record<string, unknown>, origTok, INL_DEF_KEYS))) activeInlineDefer[0] = this;
              token = (!useDelimStack && t.emStrong(src, maskedSrc, prevChar))
                || (stockInline ? (firstCode === 96 && matchCodespan(fullSrc, pos, btState ??= [null, 0, 0], t.rules.other)) : t.codespan(src))
                || ((!stockInline || pos < trailingWsStart) && t.br(src))
                || (!useDelimStack && t.del(src, maskedSrc, prevChar))
                || t.autolink(src);
              activeInlineDefer[0] = null;
              if (token) {
                // Only stock `Tokenizer.#delimSpan` writes `activeInlineDefer[1]`, always with non-empty `raw` and `text.length < src.length`.
                if (activeInlineDefer[1]) {
                  (iFrames ??= []).push([
                    src.slice(token.raw.length), tokens, fullSrc, maskedSrc, st.linkParenPossible, li.h,
                    noEmailBefore, lastAt, urlBadEnd, token, delimCache.get(this),
                    fastNoBr, hasUrlCue, hasEntity, trailingWsStart, htmlHints, btState,
                  ]);
                  [src, tokens] = activeInlineDefer[1] as [string, Token[]];
                  resumed = false;
                  break;
                }
                src = src.slice(token.raw.length);
                tokens.push(token);
                continue;
              }
            }
          }

          // url (gfm)
          if (!st.inLink && (!li.e || firstCode === 95) && (!stockUrlGfm || hasUrlCue)) {
            const isWww = firstCode === 119 && /^www\.[a-zA-Z0-9-]/.test(src);
            let lt: string | undefined = isWww && pos && ri.url === origInlineSets[0].url ? tokens.at(-1)?.type : '';
            const bw = (lt === 'text' || lt === 'escape') && !/[\s*_~(]/.test(fullSrc[pos - 1]);
            const isWeb = (isWww && !bw) || (((firstCode | 32) === 104 || (firstCode | 32) === 102) && /^(?:https?|ftp):\/\/[a-zA-Z0-9-]/i.test(src));
            const isPfx = isWeb || (pos < lastAt && (firstCode === 109 || firstCode === 120) && /^(?:mailto|xmpp):/.test(src));
            const isEm = pos < lastAt && pos < (leadChk = leadAt(fullSrc, pos, leadChk));
            if (!stockUrlGfm || isPfx || isEm) {
              // Defer GFM autolinks inside matching open delimiters to Pass 2 (`pairMap`), where exact CommonMark
              // delimiter pairs (incl. Rule 9/10, `f === 3`, escapes, and nested `_` openers) provide exact clip bounds.
              // `openMask` is 0 on Pass 2 and only uses bits 0..13; emails/`mailto:`/`xmpp:` only contain `_` (bits 6..11 = 4032).
              if (isWeb ? openMask : openMask & 4032) {
                pairMap ??= {};
              } else {
                const end = pStack?.at(-1) ?? fullSrc.length;
                const canUrl = isEm && end > leadChk + 3 && (pos >= noEmailBefore || (end <= noEmailEnd && end > noEmailDot && /[a-zA-Z0-9]/.test(fullSrc[end - 1])));
                // Cache rightmost offending `_` index under negative key `-end` (disjoint from `>= 0` delim indices)
                // so repeated intra-word `_www.` runs sharing the same `end` stay O(1), even across interleaved spans.
                if (!stockUrlGfm || canUrl || (isPfx && (pos >= urlBadEnd || (end < urlBadLim && pos > (pairMap![-end] ??= wwwBadAt(fullSrc, end)))))) {
                  li.u = bw;
                  const urlSrc = end < fullSrc.length ? src.slice(0, end - pos) : src;
                  lt = stockUrlGfm && isPfx && isWww ? /^[\w.-]+/.exec(urlSrc)![0] : '';
                  if (!lt || canUrl || urlSrc[lt.length] !== '+' || ri.url.test(lt + '+')) token = t.url(urlSrc);
                  li.u = false;
                  if (token) {
                    li.e = 0;
                    src = src.slice(token.raw.length);
                    tokens.push(token);
                    continue;
                  }
                  if (lt) {
                    const be = pos + rtrim(lt, '._').lastIndexOf('_');
                    if (be >= urlBadEnd) {
                      urlBadEnd = be;
                      urlBadLim = pos + lt.length;
                    }
                  }
                  if (canUrl) {
                    let tEnd = leadChk, j = noEmailBefore = leadChk + 1;
                    for (const p of /^[\w-]+(?:\.[\w-]+)*/.exec(urlSrc.slice(j - pos))![0].split('.')) {
                      if (j > noEmailBefore) {
                        const l = rtrim(p, '_-').length;
                        if (l) tEnd = j + l;
                        if (l < p.length) break;
                      } else noEmailDot = j + p.length + 1;
                      j += p.length + 1;
                    }
                    noEmailEnd = tEnd;
                  }
                }
              }
            }
          }

          // text
          const clipSrc = ext?.startInline ? this.#clipExt(src, ext.startInline) : src;
          if (li.e && clipSrc.length >= li.e) {
            raw = src.slice(0, li.e);
            li.e = 0;
            pushRawText(tokens, raw, st.inRawBlock);
          } else if (stockInline && pos >= trailingWsStart) {
            pushRawText(tokens, src, st.inRawBlock);
            break;
          } else if (fastNoBr && (!hasUrlCue || pos >= urlFailEnd)
            && (FAST_TEXT_RE.lastIndex = pos, FAST_TEXT_RE.test(fullSrc), raw = fullSrc.slice(pos, FAST_TEXT_RE.lastIndex), !hasUrlCue
              || (((fullSrc.charCodeAt(FAST_TEXT_RE.lastIndex) !== 95 || pos >= lastAt)
                && !URL_CUE_RE.test(raw)) || ((urlFailEnd = FAST_TEXT_RE.lastIndex), false)))) {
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
            if (raw.at(-1) !== '_' || src[0] !== '_') prevChar = lastCodePoint(raw, raw.length); // Track prevChar before string of ____ started
            keepPrevChar = true;
          }
        }

        if (activeInlineDefer[1]) { activeInlineDefer[1] = null; continue; }
        if (delims && processDelims(tokens, tokBase, delims, fullSrc, resumed ? undefined : pairMap)) {
          tokens.length = tokBase;
          src = fullSrc;
          st.inLink = eInLink;
          st.inRawBlock = eInRaw;
          st.linkEmitted = eEm;
          noEmailBefore = urlFailEnd = urlBadEnd = leadChk = 0;
          resumed = true;
          continue;
        }
        if (!iFrames?.length) return tokens;
        let tok: Token, dc: ReturnType<typeof delimCache.get>;
        [
          src, tokens, fullSrc, maskedSrc, st.linkParenPossible, li.h,
          noEmailBefore, lastAt, urlBadEnd, tok, dc,
          fastNoBr, hasUrlCue, hasEntity, trailingWsStart, htmlHints, btState,
        ] = iFrames.pop()!;
        tokens.push(tok);
        delimCache.set(this, dc);
        noEmailEnd = leadChk = 0;
        resumed = true;
      }
    } finally {
      activeInlineDefer[0] = prevID0;
      activeInlineDefer[1] = prevID1;
      if (!useDelimStack) delimCache.set(this, prevDC);
      li.u = prevUW;
      st.linkParenPossible = prevLP;
      li.h = prevHM;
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
    if (!findLink && blockSkip === origInlineSets[0].blockSkip && !/[`<[]/.test(src)) {
      return src;
    }
    let htmlHints: HtmlCloserHints | undefined, masked = '', last = 0, match: RegExpExecArray | null;
    blockSkip.lastIndex = 0;
    while ((match = blockSkip.exec(src))) {
      const start = match.index;
      let len = match[0].length;
      if (match[0][0] === '<') {
        len = matchHtmlOrAutolinkLen(src, start, ri, htmlHints ??= [-2, -2, -2, -2]);
        blockSkip.lastIndex = start + (len || 1);
        if (!len || findLink) continue;
      } else if (findLink) {
        if (ri.link.test(match[0]) && src[start - 1] !== '!') return true;
        continue;
      }
      masked += src.slice(last, start) + '[' + 'a'.repeat(len - 2) + ']';
      last = start + len;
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
        const maskRefs = (s: string, base: number, find?: boolean): string => {
          if (find) {
            if (!s.includes('[')) return '';
            if (this.#maskBlocks(s, true)) return '1';
          }
          let out = '', last = 0, m: RegExpExecArray | null;
          ri.reflinkSearch.lastIndex = 0;
          while ((m = ri.reflinkSearch.exec(s))) {
            const idx = m.index, off = base + idx, isImg = m[0][0] === '!';
            if (find && isImg) continue;
            let end = m[0].length;
            let refStart = m[0].endsWith('[]') ? +isImg : m[0].lastIndexOf('[');
            let label = src.slice(off + refStart + 1, off + end - (m[0].endsWith('[]') ? 3 : 1));
            if (maskedSrc !== src && (m[0] !== src.slice(off, off + end) || (refStart <= 1 && src.charCodeAt(off + end) === 91))) {
              const cap = execMaskedLink(src.slice(off), undefined, this.tokenizer.rules, !!this.options.pedantic, true, maskedSrc.slice(off));
              if (!cap || cap[0].length > s.length - idx) continue;
              end = cap[0].length;
              refStart = cap[2] ? end - cap[2].length - 2 : 0;
              label = cap[2] || cap[1];
            }
            if (!Object.hasOwn(links, normalizeLabel(label))) continue;
            const sub = refStart > 1 ? s.slice(idx + 1, idx + refStart - 1) : '';
            if (find) {
              if (!(sub && maskRefs(sub, off + 1, true))) return '1';
              ri.reflinkSearch.lastIndex = idx + m[0].length;
              continue;
            }
            out += s.slice(last, idx) + (sub && !isImg && maskRefs(sub, off + 1, true)
              ? '[' + maskRefs(sub, off + 1) + '][' + 'a'.repeat(end - refStart - 2) + ']'
              : '[' + 'a'.repeat(end - 2) + ']');
            last = idx + end;
            if (maskedSrc !== src && s.charCodeAt(last - 1) === 97 && src.charCodeAt(base + last - 1) !== 97) {
              const gt = s.indexOf('>', last);
              if (gt > last) {
                out += src.slice(base + last, base + gt);
                last = gt;
              }
            }
            ri.reflinkSearch.lastIndex = last;
          }
          return find ? '' : (last ? out + s.slice(last) : s);
        };
        maskedSrc = maskRefs(maskedSrc, 0);
        break;
      }
    }

    maskedSrc = ri.anyPunctuationOutsideCode === origInlineSets[0].anyPunctuationOutsideCode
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
