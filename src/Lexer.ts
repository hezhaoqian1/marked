import { _Tokenizer } from './Tokenizer.ts';
import { _defaults } from './defaults.ts';
import {
  other,
  block,
  inline,
  origAnyPunctOutsideCode,
  origAutolink,
  origBlockSkip,
  origBrBreaks,
  origBrNormal,
  origDelRDelim,
  origEmStrongLDelim,
  origEmStrongLDelimGfm,
  origEmStrongLDelimPedantic,
  origGfmUrl,
  origInlineCode,
  origInlineTextBreaks,
  origInlineTextGfm,
  origInlineTextNormal,
  origLheading,
  origLheadingGfm,
  origBlockNormal,
  origNoopTest,
  origPedanticParagraph,
  origTag,
} from './rules.ts';
import {
  beginEmStrongDelCloserScan,
  cachedLastCloser,
  canMatchTagAt,
  decodeNumericCharacterReferences,
  endEmStrongDelCloserScan,
  findClosingBackticks,
  isBuiltInEmStrongRDelim,
  normalizeLabel,
} from './helpers.ts';
import type { BacktickState, HtmlCloserHints } from './helpers.ts';
import type { Token, TokensList, Tokens } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

const URL_PREFIX_RE = /^(?:(?:https?|ftp):\/\/|www\.|(?:mailto|xmpp):)/i;
const NOT_EMAIL_LOCAL_RE = /[^A-Za-z0-9._+-]/;
const ESC_OR_TICKS_RE = /\\[\p{P}\p{S}]|`+/gu;
const URL_CUE_RE = /:\/\/|www\.|(?:mailto|xmpp):|@/;
const FAST_TEXT_RE = /^(`+|~+|[^`~])[^\\<!\[`*~_]*/;
const IS_TOK: number[] = [];
for (const c of '\\<![*_`~') IS_TOK[c.charCodeAt(0)] = 1;
const IS_BLK: number[] = [];
for (const c of ' \t\n`~#>_*-+0123456789<[') IS_BLK[c.charCodeAt(0)] = 1;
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

function appendToBlockText(
  lastToken: Tokens.Paragraph | Tokens.Text,
  raw: string,
  text: string,
  inlineQueue: { src: string, tokens: Token[] }[],
  popQueue?: boolean,
): void {
  lastToken.raw += (lastToken.raw.endsWith('\n') ? '' : '\n') + raw;
  lastToken.text += '\n' + text;
  if (popQueue) inlineQueue.pop();
  inlineQueue.at(-1)!.src = lastToken.text;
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
  if (!exts) return;
  for (let i = 0; i < exts.length; i++) {
    const token = exts[i].call({ lexer }, src, tokens);
    if (token) return token;
  }
}

function clipToExtensionStart<P, R>(
  lexer: _Lexer<P, R>,
  src: string,
  starts: ((this: { lexer: _Lexer<P, R> }, src: string) => number | void)[] | undefined,
): string {
  if (!starts) return src;
  let startIndex = Infinity;
  const tempSrc = src.slice(1);
  starts.forEach((getStartIndex) => {
    const tempStart = getStartIndex.call({ lexer }, tempSrc);
    if (typeof tempStart === 'number' && tempStart >= 0) {
      startIndex = Math.min(startIndex, tempStart);
    }
  });
  return startIndex < Infinity ? src.substring(0, startIndex + 1) : src;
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
    /** Unmatched `*`/`_` prefix length safe to emit as literal text on the stock inline path (P0-5). */
    emSkip?: number;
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
    this.options = options || _defaults;
    this.options.tokenizer = this.options.tokenizer || new _Tokenizer<ParserOutput, RendererOutput>();
    this.tokenizer = this.options.tokenizer;
    this.tokenizer.options = this.options;
    this.tokenizer.lexer = this;
    this.inlineQueue = [];
    this.state = {
      inLink: false,
      inRawBlock: false,
      linkEmitted: false,
      linkParenPossible: true,
      top: true,
      inBlockquote: false,
    };

    const rules = {
      other,
      block: block.normal,
      inline: inline.normal,
    };

    if (this.options.pedantic) {
      rules.block = block.pedantic;
      rules.inline = inline.pedantic;
    } else if (this.options.gfm) {
      rules.block = block.gfm;
      if (this.options.breaks) {
        rules.inline = inline.breaks;
      } else {
        rules.inline = inline.gfm;
      }
    }
    this.tokenizer.rules = rules;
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
  static lex<ParserOutput = string, RendererOutput = string>(src: string, options?: MarkedOptions<ParserOutput, RendererOutput>) {
    const lexer = new _Lexer<ParserOutput, RendererOutput>(options);
    return lexer.lex(src);
  }

  /**
   * Static Lex Inline Method
   */
  static lexInline<ParserOutput = string, RendererOutput = string>(src: string, options?: MarkedOptions<ParserOutput, RendererOutput>) {
    const lexer = new _Lexer<ParserOutput, RendererOutput>(options);
    return lexer.inlineTokens(src);
  }

  /**
   * Preprocessing
   */
  lex(src: string) {
    if (src.includes('\r')) {
      src = src.replace(other.carriageReturn, '\n');
    }

    this.blockTokens(src, this.tokens);

    for (let i = 0; i < this.inlineQueue.length; i++) {
      const next = this.inlineQueue[i];
      // an inline <pre>, <code>, <kbd> or <script> left open ends with the block
      // holding it; carried over, it would stop every later block's text from
      // being escaped
      this.state.inRawBlock = false;
      this.inlineTokens(next.src, next.tokens);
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
    const ext = this.options.extensions;
    const t = this.tokenizer;
    const p = _Tokenizer.prototype;
    const rb = t.rules.block;
    const b0 = origBlockNormal;
    const stockPara = t.paragraph === p.paragraph;
    const mergeAdjacentParagraphs = this.options.gfm && !ped && stockPara;
    const stockBlock = !ped
      && t.space === p.space && rb.newline === b0.newline
      && t.code === p.code && rb.code === b0.code
      && t.fences === p.fences && rb.fences === b0.fences
      && t.heading === p.heading && rb.heading === b0.heading
      && t.hr === p.hr && rb.hr === b0.hr
      && t.blockquote === p.blockquote && rb.blockquote === b0.blockquote
      && t.list === p.list && rb.list === b0.list
      && t.html === p.html && rb.html === b0.html
      && t.def === p.def && rb.def === b0.def;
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

      this.state.lastToken = tokens.at(-1);
      let token: Tokens.Generic | undefined;

      if (ext?.block && (token = runExtensions(this, ext.block, src, tokens))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      const c0 = src.charCodeAt(0);
      if (!stockBlock || IS_BLK[c0]) {
        if (!stockBlock || c0 <= 32) {
          // newline
          if (token = t.space(src)) {
            src = src.substring(token.raw.length);
            const lastToken = tokens.at(-1);
            if (token.raw.length === 1 && lastToken !== undefined) {
              // if there's a single \n as a spacer, it's terminating the last line,
              // so move it there so that we don't get unnecessary paragraph tags
              lastToken.raw += '\n';
            } else {
              tokens.push(token);
            }
            continue;
          }

          // code
          if (token = t.code(src)) {
            src = src.substring(token.raw.length);
            const lastToken = tokens.at(-1);
            // An indented code block cannot interrupt a paragraph.
            if (lastToken?.type === 'paragraph' || lastToken?.type === 'text') {
              appendToBlockText(lastToken as Tokens.Paragraph | Tokens.Text, token.raw, token.text, this.inlineQueue);
            } else {
              tokens.push(token);
            }
            continue;
          }
        }

        // fences, heading, hr, blockquote, list, html
        if (token = t.fences(src) || t.heading(src) || t.hr(src) || t.blockquote(src) || t.list(src) || t.html(src)) {
          src = src.substring(token.raw.length);
          tokens.push(token);
          continue;
        }

        // def
        if ((!stockBlock || c0 === 32 || c0 === 91) && (token = t.def(src))) {
          src = src.substring(token.raw.length);
          const lastToken = tokens.at(-1);
          if (lastToken?.type === 'paragraph' || lastToken?.type === 'text') {
            appendToBlockText(lastToken as Tokens.Paragraph | Tokens.Text, token.raw, token.raw, this.inlineQueue);
          } else {
            // The first definition of a label wins, but a later one still consumes its text
            if (!this.tokens.links[token.tag]) {
              this.tokens.links[token.tag] = {
                href: token.href,
                title: token.title,
              };
            }
            tokens.push(token);
          }
          continue;
        }
      }

      // table (gfm), lheading
      const pos = fullSrc.length - src.length;
      if (token = t.table(src)
        || ((!stockLheading || hasSetext(pos, rb.lheading)) ? t.lheading(src) : undefined)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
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
            let end = pedEnd;
            let q = fullSrc.indexOf('\n', pos) + 1;
            if (q > 0 && q < end) {
              const leadRe = lhLead ??= new RegExp('(?:' + origLheading.source.slice(4, origLheading.source.indexOf(')((?:.')) + ')', 'y');
              while (q > 0 && q < end) {
                const hit = hasSetext(q, origLheading);
                if (nextSetext === Infinity) break;
                if (hit) {
                  leadRe.lastIndex = q;
                  if (!leadRe.test(fullSrc)) {
                    end = q - 1;
                    break;
                  }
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
        const lastToken = tokens.at(-1);
        // A table-shaped header rejected by the table tokenizer is still
        // paragraph continuation, not a new block. Keep custom paragraph
        // tokenizers' choice to emit separate paragraphs unchanged.
        if ((lastParagraphClipped || (lastToken === lastParagraph && mergeAdjacentParagraphs)) && lastToken?.type === 'paragraph') {
          appendToBlockText(lastToken as Tokens.Paragraph, token.raw, token.text, this.inlineQueue, true);
          lastParagraph = lastToken;
        } else {
          tokens.push(token);
          lastParagraph = token;
        }
        lastParagraphClipped = cutSrc.length !== src.length;
        src = src.substring(token.raw.length);
        continue;
      }

      // text
      if (token = t.text(src)) {
        src = src.substring(token.raw.length);
        const lastToken = tokens.at(-1);
        if (lastToken?.type === 'text') {
          appendToBlockText(lastToken as Tokens.Text, token.raw, token.text, this.inlineQueue, true);
        } else {
          tokens.push(token);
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

  /**
   * Does this link text hold a link already? An image does not count: an image
   * may hold a link, a link may not.
   */
  private linkInText(text: string): boolean {
    if (!text.includes('[')) {
      return false;
    }

    const linkRule = this.tokenizer.rules.inline.link;
    for (const match of text.matchAll(this.tokenizer.rules.inline.blockSkip)) {
      // blockSkip also matches code spans and html, and the `!` of an image is
      // left out of the match, so read the character before it.
      if (linkRule.test(match[0]) && text.charAt(match.index - 1) !== '!') {
        return true;
      }
    }

    for (const match of text.matchAll(this.tokenizer.rules.inline.reflinkSearch)) {
      const match0 = match[0];
      const refStart = match0.lastIndexOf('[');
      if (match0.charAt(0) === '!' || !Object.hasOwn(this.tokens.links, normalizeLabel(match0.slice(refStart + 1, -1)))) {
        continue;
      }
      // a candidate holding a link is not a link either, so it does not count
      if (refStart > 1 && this.linkInText(match0.slice(1, refStart - 1))) {
        continue;
      }
      return true;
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
    const rBr = ri.br;
    const rTxt = ri.text;
    const rDel = ri.delRDelim;
    const rLDelim = ri.emStrongLDelim;
    const stockInline = !ext?.inline
      && !ext?.startInline
      && t.escape === p.escape && t.link === p.link && t.reflink === p.reflink
      && t.tag === p.tag && ri.tag === origTag
      && t.codespan === p.codespan && ri.code === origInlineCode
      && t.br === p.br && (rBr === origBrNormal || rBr === origBrBreaks)
      && t.inlineText === p.inlineText && (rTxt === origInlineTextNormal || rTxt === origInlineTextGfm || rTxt === origInlineTextBreaks)
      && t.emStrong === p.emStrong && t.del === p.del
      && (rLDelim === origEmStrongLDelim || rLDelim === origEmStrongLDelimGfm || rLDelim === origEmStrongLDelimPedantic)
      && t.autolink === p.autolink && ri.autolink === origAutolink
      && t.url === p.url && (ri.url === origGfmUrl || ri.url === origNoopTest)
      && isBuiltInEmStrongRDelim(ri.emStrongRDelimAst)
      && isBuiltInEmStrongRDelim(ri.emStrongRDelimUnd, true)
      && (rDel === origDelRDelim || rDel === origNoopTest);
    const maskHook = this.options.hooks?.emStrongMask;
    const stockUrlGfm = stockInline && ri.url === origGfmUrl;
    const hasHardBr = rBr === origBrNormal && rTxt !== origInlineTextBreaks
      ? src.includes('  \n')
      : src.includes('\n');
    const hasUrlCue = stockInline && (stockUrlGfm || rTxt !== origInlineTextNormal) && URL_CUE_RE.test(src);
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
    const prevLinkParenPossible = st.linkParenPossible;
    const prevPedParenLine = st.pedParenLine;
    st.linkParenPossible = src.includes(')');
    st.pedParenLine = this.options.pedantic && st.linkParenPossible ? [src, 0, 0, 0] : undefined;
    const prevCloser = hasDelimiter ? beginEmStrongDelCloserScan(t, maskedSrc) : null;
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
          src = src.substring(token.raw.length);
          tokens.push(token);
          continue;
        }

        const firstCode = src.charCodeAt(0);
        if (!stockInline || IS_TOK[firstCode] || (hasHardBr && pos < trailingWsStart && (firstCode === 32 || firstCode === 10))) {
          // escape, tag, link
          if (token = t.escape(src)
            || ((!stockInline || (firstCode === 60 && canMatchTagAt(fullSrc, pos, htmlHints ??= [-2, -2, -2, -2]))) ? t.tag(src) : undefined)
            || t.link(src)) {
            src = src.substring(token.raw.length);
            tokens.push(token);
            continue;
          }

          // reflink, nolink
          if (token = t.reflink(src, this.tokens.links)) {
            src = src.substring(token.raw.length);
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
              pushRawText(tokens, src.substring(0, runEnd), st.inRawBlock);
              src = src.substring(runEnd);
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
            src = src.substring(token.raw.length);
            tokens.push(token);
            continue;
          }
        }

        // url (gfm)
        if (!st.inLink && (!stockUrlGfm || hasUrlCue)) {
          let canUrl = !stockUrlGfm;
          if (!canUrl) {
            const c0 = firstCode | 32;
            if ((c0 === 104 || c0 === 102 || c0 === 119 || c0 === 109 || c0 === 120) && URL_PREFIX_RE.test(src)) {
              canUrl = true;
            } else if (pos >= noEmailBefore) {
              if (lastAt === -2) lastAt = fullSrc.lastIndexOf('@');
              canUrl = pos < lastAt;
            }
          }
          if (canUrl) {
            if (token = t.url(src)) {
              src = src.substring(token.raw.length);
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
          pushRawText(tokens, src.substring(0, skip), st.inRawBlock);
          src = src.substring(skip);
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
        src = src.substring(raw.length);
        if (raw.slice(-1) !== '_') { // Track prevChar before string of ____ started
          prevChar = raw.slice(-1);
        }
        keepPrevChar = true;
      }

      return tokens;
    } finally {
      if (hasDelimiter) endEmStrongDelCloserScan(prevCloser);
      // Restore the outer run's flag for the rest of its loop.
      st.linkParenPossible = prevLinkParenPossible;
      st.pedParenLine = prevPedParenLine;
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
    const { blockSkip, tag, autolink } = this.tokenizer.rules.inline;
    if (blockSkip === origBlockSkip && !/[`<\[]/.test(src)) {
      return src;
    }
    const stockTag = tag === origTag;
    let htmlHints: HtmlCloserHints | null = null;
    let masked = '';
    let last = 0;
    let match: RegExpExecArray | null;
    blockSkip.lastIndex = 0;
    while ((match = blockSkip.exec(src))) {
      const start = match.index + (match[2] ? match[2].length : 0);
      let end = match.index + match[0].length;
      if (src.charAt(start) === '<') {
        const rest = src.slice(start);
        const html = ((!stockTag || canMatchTagAt(src, start, htmlHints ??= [-2, -2, -2, -2]))
          ? tag.exec(rest)
          : null) || autolink.exec(rest);
        if (!html) {
          blockSkip.lastIndex = start + 1;
          continue;
        }
        end = start + html[0].length;
        blockSkip.lastIndex = end;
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
    let maskedSrc = src;

    // Mask out reflinks
    if (this.tokens.links && src.includes('[')) {
      const reflinkSearch = this.tokenizer.rules.inline.reflinkSearch;
      const maskReflink = (match0: string): string => {
        const refStart = match0.lastIndexOf('[');
        if (!Object.hasOwn(this.tokens.links, normalizeLabel(match0.slice(refStart + 1, -1)))) {
          return match0;
        }
        // CommonMark: "Links may not contain other links, at any level of
        // nesting." A candidate whose text already holds one never becomes a
        // link, so flattening the whole span would hide the emphasis that
        // does still apply inside it. Mask the links it holds instead.
        // Images are exempt: their text is flattened into an alt attribute.
        if (refStart > 1 && match0.charAt(0) !== '!') {
          const text = match0.slice(1, refStart - 1);
          if (this.linkInText(text)) {
            return '[' + text.replace(reflinkSearch, maskReflink)
              + '][' + 'a'.repeat(match0.length - refStart - 2) + ']';
          }
        }
        return '[' + 'a'.repeat(match0.length - 2) + ']';
      };
      maskedSrc = maskedSrc.replace(reflinkSearch, maskReflink);
    }

    // Mask out escaped characters.
    // Every mask must keep the length it replaces: emStrong and del line
    // maskedSrc up with src by slicing from the end. `anyPunctuation` matches
    // unicode punctuation, so an escaped astral character is 3 code units.
    // A backslash inside a code span is literal, not an escape. Mask the
    // backticks inside the span instead, so blockSkip still skips all of it.
    if (this.tokenizer.rules.inline.anyPunctuationOutsideCode === origAnyPunctOutsideCode) {
      maskedSrc = maskEscapesAndCodeSpans(maskedSrc);
    } else {
      maskedSrc = maskedSrc.replace(this.tokenizer.rules.inline.anyPunctuationOutsideCode, (match0, code, punct) => {
        if (punct) {
          return '+'.repeat(match0.length);
        }
        if (code) {
          return code + match0.slice(code.length, -code.length).replace(/`/g, '+') + code;
        }
        return match0;
      });
    }

    // Mask out other blocks
    maskedSrc = this.#maskBlocks(maskedSrc);

    // Mask out blocks from extensions
    maskedSrc = this.options.hooks?.emStrongMask?.call({ lexer: this }, maskedSrc) ?? maskedSrc;

    return maskedSrc;
  }

  private infiniteLoopError(byte: number) {
    const errMsg = 'Infinite loop on byte: ' + byte;
    if (this.options.silent) {
      console.error(errMsg);
    } else {
      throw new Error(errMsg);
    }
  }
}
