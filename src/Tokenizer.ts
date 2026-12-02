import { _defaults } from './defaults.ts';
import {
  rtrim,
  splitCells,
  findClosingBracket,
  expandTabs,
  expandBlockquoteTabs,
  normalizeLabel,
  decodeNumericCharacterReferences,
  trimTrailingBlankLines,
  lastCodePoint,
  scanLinkSpans,
  snapProto,
  PED_LINK_TAIL_RE,
} from './helpers.ts';
import {
  origBackpedal,
  origBlockNormal,
  origBlockquote,
  origBlockquoteSetextReplace2,
  origBlockquoteStart,
  origGfmParagraph,
  origHr,
  origHrRegex,
  origInlineSets,
  origList,
  origPedanticLink,
  origTable,
} from './rules.ts';
import type { Rules } from './rules.ts';
import type { _Lexer } from './Lexer.ts';
import type { Links, Tokens, Token } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

function buildDelimEv(re: RegExp, target: string, lim: number): number[] {
  const out: number[] = [];
  re.lastIndex = 0;
  for (let m: RegExpExecArray | null; (m = re.exec(target)) && m.index <= lim;) {
    const r = m[1] || m[2] || m[3] || m[4] || m[5] || m[6];
    if (r) out.push(m.index, m.index + m[0].length - r.length, r.length, m[3] || m[4] ? 0 : m[5] || m[6] ? 2 : 1);
  }
  return out;
}

const TBL_L2 = / {0,3}[|:-]/y;
export const defLinks = new WeakSet<object>();
export const trimInline = new WeakSet<Token[]>();
export type BlockFrame = [string, Token[], boolean | Token, boolean, boolean, string?, number?, number?, number?] | ((fs: BlockFrame[]) => void);
export const activeDefer: [object | null, BlockFrame[] | null] = [null, null];
export const activeInlineDefer: [object | null, [string, Token[]] | null] = [null, null];
type DelimCacheEntry = [string, Map<RegExp, [number[], Int32Array[], RegExp | null]>];
export const delimCache = new WeakMap<object, DelimCacheEntry>();
export const setDelimCache = (lx: object, v?: DelimCacheEntry): void => {
  if (v) delimCache.set(lx, v);
  else delimCache.delete(lx);
};
const setDelimSkip = (st: { _e?: number } | undefined, maskedSrc: string, srcStart: number, src: string, n: number): void => {
  if (st && n > 1 && maskedSrc.slice(srcStart, srcStart + n) === src.slice(0, n)) st._e = n;
};
const takeDefer = (lx: object): BlockFrame[] | null => {
  if (activeDefer[0] !== lx) return null;
  const bf = activeDefer[1];
  activeDefer[1] = null;
  return bf;
};
const tailCache = new WeakMap<object, [string, number]>();
let pedFastLink: RegExp | undefined;
let inFinishDef = false;
let lastChildTd = '';

function runBqState<R>(st: { top: boolean, inBlockquote: boolean }, top: boolean, inBq: boolean, fn: () => R): R {
  const pt = st.top, pb = st.inBlockquote;
  st.top = top;
  st.inBlockquote = inBq;
  try { return fn(); } finally { st.top = pt; st.inBlockquote = pb; }
}

type LinePuller = ((index: number) => boolean) & { s: (from: number, to: number) => string; o: number[] };

function makeAutolink(raw: string, text: string, href: string): Tokens.Link {
  return { type: 'link', raw, text, href, autolink: true, tokens: [{ type: 'text', raw: text, text }] };
}

function makePuller(src: string, lines: string[], stop?: (ln: string, hasNl: boolean) => boolean): LinePuller {
  let pos = 0;
  const o = [0];
  const fn = ((ti: number) => {
    while (lines.length <= ti && pos < src.length) {
      const nl = src.indexOf('\n', pos), ln = nl < 0 ? src.slice(pos) : src.slice(pos, nl);
      if (stop?.(ln, nl !== -1)) {
        pos = src.length;
        break;
      }
      lines.push(ln);
      o.push(pos = nl < 0 ? src.length : nl + 1);
    }
    return ti < lines.length;
  }) as LinePuller;
  fn.o = o;
  fn.s = (a: number, b: number) => src.slice(o[a], o[b] - +(o[b] > o[a] && src.charCodeAt(o[b] - 1) === 10));
  return fn;
}

function indentCodeCompensation(raw: string, text: string, rules: Rules, canExpandTabs: boolean) {
  const ro = rules.other, m = ro.indentCodeCompensation.exec(raw);
  if (!m) return text;
  const indent = m[1].length;
  return text.split('\n').map(node => {
    const n = ro.beginningSpace.exec(node);
    if (!n) return node;
    const ind = n[0], tab = ind.indexOf('\t');
    if (tab !== -1 && tab < indent) {
      if (canExpandTabs) return ' '.repeat(4 - indent) + node.slice(tab + 1);
      if (raw[indent] === '~') return node;
    }
    return node.slice(Math.min(ind.length, indent));
  }).join('\n');
}

export function execMaskedLink(
  src: string,
  st: { _h?: [string, string, string] },
  rules: Rules,
  pedantic: boolean,
  isRef?: boolean,
  preMasked?: string,
): string[] | null {
  const ri = rules.inline, hm = st._h, hit = !preMasked && hm?.[2] === src;
  const mSrc = preMasked ?? (hit ? (hm[1] ? hm[1].slice(hm[0].length - src.length) : src) : scanLinkSpans(src, ri, 0, !pedantic));
  const masked = !!(preMasked || (hit ? hm[1] : mSrc !== src));
  const mRef = isRef ? ri.reflink.exec(mSrc) : null;
  const cap = mRef || (isRef
    ? ri.nolink.exec(mSrc)
    : (pedantic && ri.link === origPedanticLink
      ? (pedFastLink ??= new RegExp(origPedanticLink.source.slice(0, -7) + PED_LINK_TAIL_RE.source.slice(2)))
      : ri.link).exec(mSrc));
  if (!cap || !masked) return cap;
  const len = cap[0].length, ls = cap[0].charCodeAt(0) === 33 ? 2 : 1, le = ls + cap[1].length;
  if (cap[0] === src.slice(0, len) && (!isRef || mRef || src.charCodeAt(le + 1) !== 91)) return cap;
  if (isRef) {
    if (mRef && pedantic) return [src.slice(0, len), src.slice(ls, le), src.slice(len - mRef[2].length - 1, len - 1)];
    const rCap = src.charCodeAt(le + 1) === 91 ? ri.nolink.exec(src.slice(le + 1)) : null;
    if (rCap?.[1] && (mRef || (mSrc.slice(le + 1, le + rCap[1].length + 3) !== rCap[0] && ri.reflink.test(cap[0] + '[a]')))) {
      return [src.slice(0, le + rCap[1].length + 3), src.slice(ls, le), rCap[1]];
    }
    const rawNo = ri.nolink.exec(src);
    return rawNo?.[0].length === (mRef ? le + 1 : len) ? rawNo : null;
  }
  cap[0] = src.slice(0, len);
  cap[1] = src.slice(ls, le);
  if (cap[2]) {
    const i2 = mSrc.indexOf(cap[2], le + 2);
    cap[2] = src.slice(i2, i2 + cap[2].length);
    if (cap[3]) {
      const i3 = mSrc.indexOf(cap[3], i2 + cap[2].length);
      cap[3] = src.slice(i3, i3 + cap[3].length);
    }
  }
  return cap;
}

function oddTrailingBs(s: string): boolean {
  return (s.length - rtrim(s.slice(0, -1), '\\').length) % 2 === 0;
}

/**
 * GFM extended autolink path validation (backpedaling) in linear O(n) time:
 * strips trailing punctuation, unmatched trailing `)` (when total `)` > `(`),
 * and trailing entity-like `&alnum+;` references.
 */
function backpedalUrl(url: string): string {
  let end = url.length, diff: number | undefined;
  while (end > 0) {
    const ch = url[end - 1];
    if ('!"\'*,.:?_~'.includes(ch)) end--;
    else if (ch === ')') {
      diff ??= url.slice(0, end).split(')').length - url.slice(0, end).split('(').length;
      if (diff <= 0) break;
      diff--;
      end--;
    } else if (ch === ';') {
      let i = end - 2;
      while (i >= 0 && /[A-Za-z0-9]/.test(url[i])) i--;
      end = i < end - 2 && url.charCodeAt(i) === 38 ? i : end - 1;
    } else break;
  }
  return url.slice(0, end);
}

const listBulletPrefix = /^ {0,3}(?:[*+-]|\d{1,9}[.)])/;
const setextUnderlineWithTabs = /^ {0,3}(?:=+|-+)[ \t]*$/;

function isTextToken(tok: Token | undefined): tok is Tokens.Text | Tokens.Paragraph {
  return tok?.type === 'text' || tok?.type === 'paragraph';
}

function isPunct(c: string, ri: Rules['inline']): boolean {
  return c === '*' || c === '_' || ri.punctuation.test(c);
}

function hasLooseSpace(toks: Token[], from: number, anyLine: RegExp): boolean {
  for (let i = from; i < toks.length; i++) {
    if (toks[i].type === 'space' && anyLine.test(toks[i].raw)) return true;
  }
  return false;
}

function attachLooseCheckbox(item: Tokens.ListItem, cb: Tokens.Checkbox): void {
  const f = item.tokens[0], r = cb.raw;
  if (isTextToken(f) && f.tokens) {
    f.raw = r + f.raw;
    f.text = r + f.text;
    f.tokens.unshift(cb);
  } else item.tokens.unshift({ type: 'paragraph', raw: r, text: r, tokens: [cb] });
}

function stripTaskPrefix(
  tok: Tokens.Text | Tokens.Paragraph,
  inlineQueue: { src: string, tokens: Token[] }[],
  queueStart: number,
  re: RegExp,
): void {
  tok.raw = tok.raw.replace(re, '');
  tok.text = tok.text.replace(re, '');
  for (let j = queueStart; j < inlineQueue.length; j++) {
    if (inlineQueue[j].tokens === tok.tokens) {
      inlineQueue[j].src = inlineQueue[j].src.replace(re, '');
      break;
    }
  }
}

function convertListToLoose(list: Tokens.List): void {
  list.loose = true;
  for (const item of list.items) {
    if (!item.loose) {
      item.loose = true;
      if (item.task && item.tokens[0]?.type === 'checkbox') {
        attachLooseCheckbox(item, item.tokens.shift() as Tokens.Checkbox);
      }
    }
    for (const tok of item.tokens) {
      if (tok.type === 'text') {
        tok.type = 'paragraph';
      }
    }
  }
}

function mergeNextList(toks: Token[], prev: Tokens.List | undefined, idx: number, ped: boolean, loose: boolean): void {
  const next = toks[idx] as Tokens.List | undefined;
  if (!prev || next?.type !== 'list' || prev.ordered !== next.ordered
    || (!ped && prev.raw.replace(/^ *\d*/, '')[0] !== next.raw.replace(/^ *\d*/, '')[0])) return;
  if (loose || prev.loose || next.loose) {
    if (!prev.loose) convertListToLoose(prev);
    if (!next.loose) convertListToLoose(next);
  }
  prev.items.push(...next.items);
  prev.raw += '\n' + next.raw;
  toks.splice(idx, 1);
}

function firstLineOf(str: string): string {
  const nl = str.indexOf('\n');
  return nl === -1 ? str : str.slice(0, nl);
}

function lastLineOf(str: string): string {
  const nl = str.lastIndexOf('\n');
  return nl === -1 ? str : str.slice(nl + 1);
}

/**
 * Linear-time (O(1) fail on non-HR endings) equivalent of
 * `/^ {0,maxSpaces}((?:-[ \t]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})(?:\n+|$)/`.
 */
function isHrLine(str: string, maxSpaces: number): boolean {
  const end = rtrim(str).length, hr = str.charCodeAt(end - 1);
  if (end < 3 || (hr !== 45 && hr !== 95 && hr !== 42)) return false;
  let i = 0, count = 0;
  while (i < maxSpaces && str.charCodeAt(i) === 32) i++;
  if (str.charCodeAt(i) !== hr) return false;
  for (; i < end; i++) {
    const c = str.charCodeAt(i);
    if (c === hr) count++;
    else if (c !== 32 && c !== 9) return false;
  }
  return count >= 3;
}

function appendListRaw(listToken: Tokens.List, lastItem: Tokens.ListItem, rawStr: string, textStr: string, itemIndent: number, lastRaw = lastLineOf(rawStr)): void {
  lastItem.raw += '\n' + rawStr;
  lastItem.text += '\n' + textStr;
  listToken.raw += '\n' + rawStr;
  tailCache.set(lastItem, [lastRaw, itemIndent]);
}

function expandLeadingTabs(line: string, rules: Rules, indent = 0): string {
  let i = 0;
  while (line.charCodeAt(i) === 32) i++;
  return line.charCodeAt(i) === 9 ? line.replace(rules.other.leadingSpaceTab, ws => expandTabs(ws, indent)) : line;
}

function normListLine(raw: string, rules: Rules, pedantic: boolean): [string, string] {
  const s = pedantic ? raw.replace(rules.other.listReplaceNesting, '  ') : expandLeadingTabs(raw, rules);
  return [pedantic ? s : raw, s];
}

function parseTableHeader(row1: string, row2: string, ro: Rules['other']): [string[], string[]] | undefined {
  if (!ro.tableDelimiter.test(row2)) return;
  const headers = splitCells(row1);
  const aligns = row2.replace(ro.tableAlignChars, '').split('|');
  return headers.length === aligns.length ? [headers, aligns] : undefined;
}

function isTableInterrupt(l1: string, l2: string, ro: Rules['other']): boolean {
  TBL_L2.lastIndex = 0;
  const h = TBL_L2.test(l2) && !/^(?: {4}| {0,3}\t)/.test(l1) && ro.tableHeader.exec(l1 + '\n' + l2);
  return !!(h && parseTableHeader(h[1], h[2], ro));
}

function nextQuoteEnd(line: string, pos: number): number {
  let i = pos;
  const lim = pos + 3;
  while (i < lim && line.charCodeAt(i) === 32) i++;
  if (line.charCodeAt(i) !== 62) return -1;
  const c = line.charCodeAt(++i);
  return i + +(c === 32 || c === 9);
}

/**
 * Strip up to `depth` leading ` {0,3}>[ \t]?` blockquote markers from a single line.
 * O(1) zero-allocation fast path when `line` does not start with a quote marker.
 */
function stripQuoteMarkers(line: string, depth: number, rules: Rules, offs?: number[][], idx?: number): string {
  if (depth <= 0) return line;
  if (rules.other.blockquoteSetextReplace2 !== origBlockquoteSetextReplace2) {
    let result = line, next;
    while (depth-- > 0 && (next = result.replace(rules.other.blockquoteSetextReplace2, '')) !== result) result = next;
    return result;
  }
  let pos = 0, next;
  if (offs) {
    let o = offs[idx!];
    if (!o) {
      o = [0];
      while ((next = nextQuoteEnd(line, pos)) >= 0) o.push(pos = next);
      offs[idx!] = o;
    }
    pos = o[depth < o.length ? depth : o.length - 1];
  } else {
    while (depth-- > 0 && (next = nextQuoteEnd(line, pos)) >= 0) pos = next;
  }
  return pos ? line.slice(pos) : line;
}

function joinStrippedLines(lines: string[], start: number, end: number, stripDepth: number, rules: Rules, offs?: number[][]): string {
  const slice = lines.slice(start, end);
  return (stripDepth > 0 ? slice.map((l, i) => stripQuoteMarkers(l, stripDepth, rules, offs, start + i)) : slice).join('\n');
}

function isBlankLine(line: string, rules: Rules): boolean {
  return rules.other.blankLine.test(line);
}

/**
 * Single-line equivalent of the `blockquoteParagraph` interruption lookahead in `rules.ts`.
 * 4+ leading spaces remain allowed as lazy paragraph continuation (CommonMark Ex. 238).
 */
function interruptsBlockquoteParagraph(line: string, rules: Rules, hasNewline = true): boolean {
  if (isBlankLine(line, rules)) return hasNewline || !line;
  let pos = 0;
  while (pos < 4 && line.charCodeAt(pos) === 32) pos++;
  if (pos > 3 || line.charCodeAt(pos) === 9) return false;
  const ro = rules.other, c = line.charCodeAt(pos);
  return c === 35
    ? ro.headingBeginRegex(4).test(line)
    : c === 60
      ? ro.htmlBeginRegex(4).test(line)
      : c === 96 || c === 126
        ? ro.blockquoteFenceOpen.test(line)
        : ((c === 95 || c === 42 || c === 45) && (rules.block.hr === origHr ? isHrLine(line, 3) : rules.block.hr.test(line)))
      || ((c === 42 || c === 45 || c === 43 || (c >= 48 && c <= 57)) && ro.blockquoteListItemStart.test(line));
}

function computeListItemIndent(raw: string, pedantic: boolean): number {
  const b = pedantic ? 0 : (listBulletPrefix.exec(raw)?.[0].length ?? 0);
  if (!b) return 2;
  let i = b, col = b;
  for (let c; (c = raw.charCodeAt(i)) === 32 || c === 9; i++) col += c === 9 ? 4 - (col % 4) : 1;
  const ci = i === raw.length || raw.charCodeAt(i) === 10 ? 1 : col - b;
  return b + (ci > 4 ? 1 : ci);
}

function getItemLast(it: Tokens.ListItem, ci: number, pedantic: boolean, r: Rules): string {
  const cached = tailCache.get(it), rawLast = cached ? cached[0] : lastLineOf(it.raw);
  const isFirst = !cached && rawLast.length === it.raw.length;
  const b = isFirst ? (listBulletPrefix.exec(rawLast)?.[0].length ?? 0) : 0;
  return isFirst
    ? (pedantic ? expandTabs(rawLast.slice(b), b) : rawLast.slice(b))
    : (pedantic ? normListLine(rawLast, r, true)[1].slice(ci) : rawLast);
}

type ListMatchers = [
  RegExp, // fencesBegin
  RegExp, // headingBegin
  RegExp, // htmlBegin
  RegExp, // blockquoteBegin
  RegExp, // nextBullet
  RegExp | number, // hrRegex or fast-path maxSpaces
];

function makeListMatchers(rules: Rules, indent: number, pedantic: boolean): ListMatchers {
  const ro = rules.other;
  return [
    ro.fencesBeginRegex(indent),
    (pedantic ? ro.pedanticHeadingBeginRegex : ro.headingBeginRegex)(indent),
    ro.htmlBeginRegex(indent),
    ro.blockquoteBeginRegex(indent),
    ro.nextBulletRegex(indent),
    ro.hrRegex === origHrRegex ? Math.max(0, Math.min(3, indent - 1)) : ro.hrRegex(indent),
  ];
}

function endsListItem(line: string, m: ListMatchers, includeBlockquoteAndBullet: boolean): boolean {
  return (includeBlockquoteAndBullet && (m[4].test(line) || m[3].test(line)))
    || m[0].test(line)
    || m[1].test(line)
    || m[2].test(line)
    || (typeof m[5] === 'number' ? isHrLine(line, m[5]) : m[5].test(line));
}

function tailTokens(toks: Token[], r?: Rules, stopType?: string): Token[] | undefined {
  for (let lc = toks.at(-1); lc?.type === 'list' || lc?.type === 'blockquote'; lc = toks.at(-1)) {
    if (lc.type === stopType) return;
    if (lc.type === 'blockquote' && r && isBlankLine(tailCache.get(lc)?.[0] ?? lastLineOf((lc as Tokens.Blockquote).text), r)) return;
    const next = lc.type === 'list' ? (lc as Tokens.List).items.at(-1)?.tokens : (lc as Tokens.Blockquote).tokens;
    if (!next) return;
    toks = next;
  }
  return toks;
}

function canLazyContinuePedantic(line: string, blankLine: boolean, m: ListMatchers, rules: Rules): boolean {
  return !blankLine
    && line.replace(rules.other.tabCharGlobal, '    ').search(rules.other.nonSpaceChar) < 4
    && !endsListItem(line, m, false);
}

function appendLazyText(
  child: Tokens.Text | Tokens.Paragraph,
  rawStr: string,
  textStr: string,
  iq: { src: string, tokens: Token[] }[],
  lastRawLine: string,
): void {
  const c = tailCache.get(child);
  child.raw += ((c ? c[1] : child.raw.endsWith('\n')) ? '' : '\n') + rawStr;
  const lastInline = iq.at(-1);
  const sameSrc = !!lastInline && lastInline.tokens === child.tokens && lastInline.src === child.text;
  child.text += '\n' + textStr;
  if (lastInline && lastInline.tokens === child.tokens) lastInline.src = sameSrc ? child.text : lastInline.src + '\n' + textStr;
  tailCache.set(child, [lastRawLine, 0]);
}

function isBqLineInterrupted(line: string, stripDepth: number, rules: Rules, lazyOnly?: boolean): boolean {
  const bq = rules.other.blockquoteStart.test(line);
  return lazyOnly ? bq || interruptsBlockquoteParagraph(line, rules) : stripDepth > 0 && !bq && interruptsBlockquoteParagraph(line, rules);
}

/**
 * Tokenizer
 */
export class _Tokenizer<ParserOutput = string, RendererOutput = string> {
  options: MarkedOptions<ParserOutput, RendererOutput>;
  rules!: Rules; // set by the lexer
  lexer!: _Lexer<ParserOutput, RendererOutput>; // set by the lexer

  constructor(options?: MarkedOptions<ParserOutput, RendererOutput>) {
    this.options = options || _defaults;
  }

  space(src: string): Tokens.Space | undefined {
    const cap = this.rules.block.newline.exec(src);
    if (cap?.[0]) {
      return {
        type: 'space',
        raw: cap[0],
      };
    }
  }

  code(src: string): Tokens.Code | undefined {
    const cap = this.rules.block.code.exec(src);
    if (cap) {
      const raw = this.options.pedantic
        ? cap[0]
        : trimTrailingBlankLines(cap[0]);
      return {
        type: 'code',
        raw,
        codeBlockStyle: 'indented',
        text: raw.replace(this.rules.other.codeRemoveIndent, ''),
      };
    }
  }

  fences(src: string): Tokens.Code | undefined {
    const cap = this.rules.block.fences.exec(src);
    if (cap) {
      const raw = cap[0];
      let text = indentCodeCompensation(raw, cap[3] || '', this.rules, this.lexer.state.top && !this.lexer.state.inBlockquote);
      // The fence pattern consumes the final content newline outside the capture.
      // Keep it when the captured content ends in a blank line.
      if (cap[3] !== undefined && (!text || text.endsWith('\n'))) {
        text += '\n';
      }

      return {
        type: 'code',
        raw,
        lang: cap[2] ? decodeNumericCharacterReferences(cap[2].trim(), this.rules.inline.anyPunctuation) : cap[2],
        text,
      };
    }
  }

  heading(src: string): Tokens.Heading | undefined {
    const cap = this.rules.block.heading.exec(src);
    if (cap) {
      const ped = this.options.pedantic, ro = this.rules.other;
      let text = ped ? cap[2].trim() : rtrim(cap[2].replace(ro.leadingSpaceTab, ''), ' \t');
      if (ro.endingHash.test(text)) {
        const trimmed = rtrim(text, '#');
        if (ped || !trimmed || ro.endingSpaceTabChar.test(trimmed)) text = ped ? trimmed.trim() : rtrim(trimmed, ' \t');
      }
      return {
        type: 'heading',
        raw: rtrim(cap[0], '\n'),
        depth: cap[1].length,
        text,
        tokens: this.lexer.inline(text),
      };
    }
  }

  hr(src: string): Tokens.Hr | undefined {
    if (this.rules.block.hr === origHr) {
      const nl = src.indexOf('\n'), line = nl < 0 ? src : src.slice(0, nl);
      return isHrLine(line, 3) ? { type: 'hr', raw: line } : undefined;
    }
    const cap = this.rules.block.hr.exec(src);
    if (cap) {
      return {
        type: 'hr',
        raw: rtrim(cap[0], '\n'),
      };
    }
  }

  #lexItem(src: string, toks: Token[], clipped = false, top = false): Token[] {
    const st = this.lexer.state, prevTop = st.top;
    st.top = top;
    try { return this.lexer.blockTokens(src, toks, clipped); } finally { st.top = prevTop; }
  }

  #appendDedentedLinesToItem(
    listToken: Tokens.List,
    lastItem: Tokens.ListItem,
    dedentedLines: string[],
    bf?: BlockFrame[] | null,
    onDone?: (fs: BlockFrame[]) => void,
    dedentedStr?: string,
  ): boolean {
    const ro = this.rules.other, initLen = dedentedLines.length;
    while (dedentedLines.length && isBlankLine(dedentedLines.at(-1)!, this.rules)) dedentedLines.pop();
    if (!dedentedLines.length) return false;
    const reuseDed = dedentedLines.length === initLen ? dedentedStr : undefined;
    const lastDedented = dedentedLines.at(-1)!;
    const iq = this.lexer.inlineQueue;
    const toks = lastItem.tokens;
    let lastChild = toks.at(-1);

    const afterOffset = (offset: number, curBf?: BlockFrame[] | null): boolean => {
      if (offset >= dedentedLines.length) return false;

      const firstRemaining = dedentedLines[offset];
      let remainingStr = !offset && reuseDed !== undefined ? reuseDed : dedentedLines.slice(offset).join('\n');
      lastChild = toks.at(-1);
      const prevWasList = lastChild?.type === 'list' ? lastChild as Tokens.List : undefined;
      const startsWithBlank = isBlankLine(firstRemaining, this.rules);
      const hadBlank = offset > 0 && isBlankLine(dedentedLines[offset - 1], this.rules);
      let savedCheckbox: Tokens.Checkbox | undefined;
      const prependRaw = (r: string) => (r.endsWith('\n') ? r : r + '\n') + remainingStr;

      if (startsWithBlank) {
        this.#finishDef(toks);
        if (toks.length) remainingStr = '\n' + remainingStr;
      } else if (lastChild?.type === 'html' || lastChild?.type === 'code' || lastChild?.type === 'table') {
        const oldChild = toks.pop()!;
        if (oldChild.type === 'table') {
          const t = oldChild as Tokens.Table;
          let n = t.header.length;
          for (const r of t.rows) n += r.length;
          if (n && iq.length >= n && iq[iq.length - n].tokens === t.header[0].tokens
            && iq.at(-1)!.tokens === (t.rows.at(-1) ?? t.header).at(-1)!.tokens) {
            iq.length -= n;
          }
        }
        remainingStr = prependRaw(oldChild.raw);
      } else if (isTextToken(lastChild)) {
        const tb = this.rules.block.table;
        let needsRelex = tb === origTable
          ? isTableInterrupt(tailCache.get(lastChild)?.[0] ?? lastLineOf(rtrim(lastChild.raw, '\n')), firstRemaining, ro)
          : !!(this.options.gfm && !this.options.pedantic && ro.tableDelimiter.test(firstRemaining));
        for (let i = offset; !needsRelex && i < dedentedLines.length && !isBlankLine(dedentedLines[i], this.rules); i++) {
          needsRelex = setextUnderlineWithTabs.test(dedentedLines[i]);
        }
        if (needsRelex && this.#finishDef(toks)) {
          needsRelex = isTextToken(toks.at(-1));
        }
        if (needsRelex) {
          const oldText = toks.pop() as Tokens.Text | Tokens.Paragraph;
          if (iq.at(-1)?.tokens === oldText.tokens) iq.pop();
          let oldRaw = oldText.raw;
          if (lastItem.task) {
            if (!toks.length && oldText.tokens?.[0]?.type === 'checkbox') savedCheckbox = oldText.tokens[0] as Tokens.Checkbox;
            else if (toks.length === 1 && toks[0].type === 'checkbox') oldRaw = (savedCheckbox = toks.pop() as Tokens.Checkbox).raw + oldRaw;
          }
          remainingStr = prependRaw(oldRaw);
        }
      }

      lastChild = toks.at(-1);
      const prevChild = isTextToken(lastChild) ? lastChild : undefined;
      const prevChildWasParagraph = prevChild?.type === 'paragraph';
      const prevChildTextLen = prevChild?.text.length ?? 0;
      const lastIq = iq.at(-1);
      const prevInline = prevChild && lastIq && lastIq.tokens === prevChild.tokens && lastIq.src !== prevChild.text ? lastIq : undefined;
      const prevInlineSrc = prevInline?.src ?? '';

      const pc = prevChild && tailCache.get(prevChild);
      if (prevChildWasParagraph) (prevChild as unknown as Tokens.Text).type = 'text';

      const wasLoose = listToken.loose;
      const oldTokenCount = toks.length;
      const queueStart = iq.length;
      const clipped = !!prevChild && !(pc ? pc[1] : prevChild.raw.endsWith('\n'));
      const finish = () => {
        if (prevChildWasParagraph) (prevChild as unknown as Tokens.Paragraph).type = 'paragraph';
        if (prevChild && toks.at(-1) === prevChild) tailCache.set(prevChild, [lastDedented, 0]);

        if (prevInline && prevChild!.text.length > prevChildTextLen) {
          prevInline.src = prevInlineSrc + prevChild!.text.slice(prevChildTextLen);
        }

        if (!startsWithBlank) {
          if (toks.length > oldTokenCount && prevChild) this.#finishDef(toks, oldTokenCount);
          mergeNextList(toks, prevWasList, oldTokenCount, !!this.options.pedantic, hadBlank);
          if (hadBlank && toks.length > oldTokenCount && toks[oldTokenCount].type !== 'space') {
            toks.splice(oldTokenCount, 0, { type: 'space', raw: '\n\n' });
          }
        }

        if (!listToken.loose) listToken.loose = hasLooseSpace(toks, oldTokenCount, ro.anyLine);

        if (savedCheckbox) {
          const firstTok = toks[0];
          if (isTextToken(firstTok)) {
            stripTaskPrefix(firstTok, iq, queueStart, ro.listReplaceTask);
            if (listToken.loose) attachLooseCheckbox(lastItem, savedCheckbox);
            else toks.unshift(savedCheckbox);
          } else {
            lastItem.task = false;
            delete lastItem.checked;
          }
        }

        if (listToken.loose) {
          if (!wasLoose) convertListToLoose(listToken);
          else for (let i = oldTokenCount; i < toks.length; i++) if (toks[i].type === 'text') toks[i].type = 'paragraph';
        }
      };

      if (curBf) {
        dedentedLines.length = 0;
        curBf.push((fs: BlockFrame[]) => {
          finish();
          onDone?.(fs);
        });
        curBf.push([remainingStr, toks, clipped, false, this.lexer.state.inBlockquote]);
        return true;
      }

      try {
        this.#lexItem(remainingStr, toks, clipped);
      } finally {
        if (prevChildWasParagraph) (prevChild as unknown as Tokens.Paragraph).type = 'paragraph';
      }
      finish();
      return false;
    };

    const lt = lastChild?.type;
    let offset = 0;
    if ((lt === 'blockquote' || lt === 'list') && this.#canContinue(lt === 'list')) {
      const done = (endOff: number, fs: BlockFrame[]) => {
        if (!afterOffset(endOff, fs)) onDone?.(fs);
      };
      offset = lt === 'list'
        ? this.#continueList(lastChild as Tokens.List, dedentedLines, 0, 0, Infinity, undefined, false, bf, done)
        : this.#continueBlockquote(lastChild as Tokens.Blockquote, dedentedLines, 0, 0, true, undefined, false, bf, done);
      if (offset < 0) return true;
    }
    return afterOffset(offset, bf);
  }

  #finishDef(toks: Token[], end = toks.length, stopType?: string): boolean {
    if (end < toks.length) {
      const from = Math.max(0, end - 2), sub = toks.slice(from, end);
      return this.#finishDef(sub) && (toks.splice(from, end - from, ...sub), true);
    }
    const t = this.options.pedantic ? undefined : tailTokens(toks, undefined, stopType), lc = t?.at(-1);
    if (!t || !(isTextToken(lc) || lc?.type === 'heading')) return false;
    const p = t.at(-2), td = p?.type === 'def' && !(p as Tokens.Def).title && /^ {0,3}["'(]/.test(lc.raw) ? p as Tokens.Def : undefined;
    if (!td && !/^ {0,3}\[/.test(lc.raw)) return false;
    const tRaw = td ? rtrim(td.raw, '\n') : '', raw = td ? tRaw + '\n' + lc.raw : lc.raw, prev = inFinishDef;
    const hCut = lc.type === 'heading' ? rtrim(raw, '\n').lastIndexOf('\n') : -1;
    inFinishDef = true;
    try {
      const d = this.def(hCut > -1 ? raw.slice(0, hCut) : raw);
      if (!d || (td && d.raw.length <= tRaw.length)) return false;
      const iq = this.lexer.inlineQueue;
      if (iq.at(-1)?.tokens === lc.tokens) iq.pop();
      t.pop();
      if (td) {
        if (defLinks.has(td)) delete this.lexer.tokens.links[td.tag];
        t.pop();
      }
      this.#lexItem(hCut > -1 ? d.raw : raw, t, false, lc.type !== 'text');
      if (hCut > -1) {
        inFinishDef = false;
        this.#lexItem(raw.slice(d.raw.length + +(raw[d.raw.length] === '\n')), t, true, true);
      }
      return true;
    } finally {
      inFinishDef = prev;
    }
  }

  #canContinue(isList?: boolean): boolean {
    const k = isList ? 'list' : 'blockquote';
    return this[k] === origTok[k] && this.rules.block[k] === (isList ? origList : origBlockquote);
  }

  #continueChild(
    parentToks: Token[],
    lines: string[],
    idx: number,
    stripDepth: number,
    allowQuoted: boolean,
    minIndent: number,
    pull?: LinePuller,
    bqShift: 0 | 1 = 0,
  ): number {
    const lc = parentToks.at(-1) as Tokens.Blockquote | Tokens.List;
    const isBq = lc.type === 'blockquote', r = this.rules, ro = r.other, pedantic = !!this.options.pedantic;
    if (this.#canContinue(!isBq)) {
      let cur: Tokens.Blockquote | Tokens.List = lc;
      let d = isBq ? stripDepth + bqShift : stripDepth, aq = allowQuoted, min = minIndent;
      let curLine = stripQuoteMarkers(lines[idx], d, r);
      const chain: (['b', Tokens.Blockquote, number, boolean, boolean, string] | ['l', Tokens.List, Tokens.ListItem, number, number, string])[] = [];
      for (;;) {
        if (cur.type === 'blockquote') {
          if (ro.blockquoteStart.test(curLine)) break;
          const child = cur.tokens.at(-1), clt = child?.type;
          if ((clt !== 'blockquote' && clt !== 'list') || !this.#canContinue(clt === 'list')
            || isBlankLine(tailCache.get(cur)?.[0] ?? lastLineOf(cur.text), r)
            || interruptsBlockquoteParagraph(curLine, r)) break;
          chain.push(['b', cur, d, clt === 'blockquote', aq, curLine]);
          cur = child as Tokens.Blockquote | Tokens.List;
          if (clt === 'blockquote') {
            d++;
            curLine = stripQuoteMarkers(curLine, 1, r);
          } else min = Infinity;
        } else {
          const item = cur.items.at(-1), child = item?.tokens.at(-1), clt = child?.type;
          if (!item || (clt !== 'list' && clt !== 'blockquote') || !this.#canContinue(clt === 'list')) break;
          if (isBqLineInterrupted(curLine, d, r, true)) break;
          const [firstNext] = normListLine(curLine, r, pedantic);
          const ci = tailCache.get(item)?.[1] || computeListItemIndent(item.raw, pedantic);
          const raw2 = item.raw;
          const ln2 = !pedantic && !tailCache.has(item) && raw2.length > ci && raw2.charCodeAt(raw2.length - 1) > 32
            ? undefined
            : getItemLast(item, ci, pedantic, r);
          const m2 = makeListMatchers(r, ci, pedantic), bl2 = ln2 !== undefined && isBlankLine(ln2, r);
          if (bl2 || endsListItem(firstNext, m2, true) || (pedantic && !canLazyContinuePedantic(ln2!, bl2, m2, r))) break;
          chain.push(['l', cur, item, d, ci, curLine]);
          cur = child as Tokens.Blockquote | Tokens.List;
          if (clt === 'list') min = Infinity;
          else aq = false;
        }
      }
      const leafOldLen = cur.raw.length;
      let nextIdx = cur.type === 'blockquote'
        ? this.#continueBlockquote(cur, lines, idx, d, aq, pull)
        : this.#continueList(cur, lines, idx, d, min, pull, true);
      if (nextIdx === idx) return idx;
      const offs: number[][] = [];
      const joinStrip = (start: number, end: number, depth: number, single?: string): string =>
        single !== undefined && end === start + 1 ? single : joinStrippedLines(lines, start, end, depth, r, offs);
      let childTd = cur.type === 'blockquote' ? (leafOldLen ? '\n' : '') + joinStrip(idx, nextIdx, d, curLine) : '';
      for (let k = chain.length - 1; k >= 0; k--) {
        const e = chain[k];
        if (e[0] === 'l') {
          const cr = joinStrip(idx, nextIdx, e[3], e[5]);
          appendListRaw(e[1], e[2], cr, cr, e[4]);
        } else {
          const bq = e[1], cr = joinStrip(idx, nextIdx, e[2], e[5]);
          const td = e[3] ? childTd : cr;
          const addedRaw = bq.raw ? '\n' + cr : cr;
          bq.raw += addedRaw;
          bq.text = e[3] ? bq.text + td : (bq.text ? bq.text + '\n' + cr : cr);
          tailCache.set(bq, [lastLineOf(td), 0]);
          if (e[4] && (nextIdx < lines.length || pull?.(nextIdx))
            && ro.blockquoteStart.test(stripQuoteMarkers(lines[nextIdx], e[2], r, offs, nextIdx))) {
            const beforeNext = nextIdx;
            nextIdx = this.#continueBlockquote(bq, lines, nextIdx, e[2], true, pull);
            childTd = nextIdx > beforeNext ? addedRaw + '\n' + joinStrip(beforeNext, nextIdx, e[2]) : addedRaw;
          } else {
            childTd = addedRaw;
          }
        }
      }
      lastChildTd = childTd;
      return nextIdx;
    }
    if (bqShift) pull?.(Infinity);
    else if (isBq && r.other.blockquoteStart.test(stripQuoteMarkers(lines[idx], stripDepth, r))) return idx;
    const newText = lc.raw + '\n' + joinStrippedLines(lines, idx, bqShift ? lines.length : idx + 1, stripDepth + (isBq ? bqShift : 0), r);
    const st = this.lexer.state, cur = runBqState(st, st.top && !!bqShift, st.inBlockquote || isBq, () => isBq ? this.blockquote(newText) : this.list(newText));
    if (!cur || cur.raw.length <= lc.raw.length) return idx;
    lastChildTd = isBq ? cur.raw.slice(lc.raw.length) : '';
    parentToks[parentToks.length - 1] = cur;
    if (!bqShift) return idx + 1;
    const tail = newText.slice(cur.raw.length).replace(/^[ \t]*(?:\n|$)/, '');
    return lines.length - (tail ? tail.split('\n').length : 0);
  }

  #continueBlockquote(
    bqToken: Tokens.Blockquote,
    lines: string[],
    startIdx: number,
    stripDepth: number,
    allowQuoted = true,
    pull?: LinePuller,
    outer?: boolean,
    bf?: BlockFrame[] | null,
    onDone?: (endIdx: number, fs: BlockFrame[]) => void,
  ): number {
    let idx = startIdx;
    const r = this.rules;
    const ro = r.other;
    const st = this.lexer.state;
    const stockStrip = ro.blockquoteSetextReplace2 === origBlockquoteSetextReplace2 && ro.blockquoteStart === origBlockquoteStart;

    while (idx < lines.length || pull?.(idx)) {
      const line = stripQuoteMarkers(lines[idx], stripDepth, r);
      const isQuoted = ro.blockquoteStart.test(line);
      if (isQuoted) {
        if (!allowQuoted) break;
      } else if (!(outer && !idx)) {
        const lastToken = bqToken.tokens.at(-1), lt = lastToken?.type;
        if (!lt || /^(?:code|heading|hr|html|table|space)$/.test(lt)
          || (!outer && (isBlankLine(tailCache.get(bqToken)?.[0] ?? lastLineOf(bqToken.text), r) || interruptsBlockquoteParagraph(line, r)))) {
          break;
        }
        if (lt === 'blockquote' || lt === 'list') {
          const nextIdx = this.#continueChild(bqToken.tokens, lines, idx, stripDepth, allowQuoted, Infinity, pull, 1);
          if (nextIdx === idx) break;
          const cr = nextIdx === idx + 1 ? line : joinStrippedLines(lines, idx, nextIdx, stripDepth, r);
          const td = lt === 'blockquote' ? lastChildTd : cr;
          lastChildTd = '';
          bqToken.raw = bqToken.raw ? bqToken.raw + '\n' + cr : cr;
          bqToken.text = lt === 'blockquote' ? bqToken.text + td : (bqToken.text ? bqToken.text + '\n' + cr : cr);
          tailCache.set(bqToken, [lastLineOf(td), 0]);
          idx = nextIdx;
          continue;
        }
      }

      const cIdx = idx;
      const chunkLines: string[] = [line];
      let inBq = isQuoted, hasTab = line.includes('\t');
      idx++;
      while (idx < lines.length || pull?.(idx)) {
        const stripped = stripQuoteMarkers(lines[idx], stripDepth, r);
        if (ro.blockquoteStart.test(stripped)) {
          if (!allowQuoted) break;
          inBq = true;
        } else if (inBq || (!outer && ((!allowQuoted && setextUnderlineWithTabs.test(stripped)) || interruptsBlockquoteParagraph(stripped, r)))) {
          break;
        }
        chunkLines.push(stripped);
        if (!hasTab && stripped.includes('\t')) hasTab = true;
        idx++;
      }

      const hasNl = chunkLines.length > 1;
      const chunkRaw = hasNl ? (pull && !stripDepth ? pull.s(cIdx, idx) : chunkLines.join('\n')) : line;
      let chunkText: string;
      if (!hasTab && isQuoted && stockStrip) {
        chunkText = hasNl ? chunkLines.map(l => l.slice(nextQuoteEnd(l, 0))).join('\n') : line.slice(nextQuoteEnd(line, 0));
      } else {
        // expandBlockquoteTabs needs the marker's column, which is unknown inside a list item
        // or a block quote, where the outermost block quote has already expanded the markers
        chunkText = outer && st.top && !st.inBlockquote && hasTab ? expandBlockquoteTabs(chunkLines) : chunkRaw;
        if (hasTab) {
          chunkText = chunkText.replace(
            ro.blockquoteMarkerWhitespace,
            (_: string, marker: string, whitespace: string) => marker + expandTabs(whitespace, marker.length),
          );
        }
        if (hasNl) chunkText = chunkText.replace(ro.blockquoteSetextReplace, '\n    $1');
        chunkText = chunkText.replace(ro.blockquoteSetextReplace2, '');
      }
      bqToken.raw = bqToken.raw ? bqToken.raw + '\n' + chunkRaw : chunkRaw;
      bqToken.text = bqToken.text ? bqToken.text + '\n' + chunkText : chunkText;
      tailCache.set(bqToken, [hasNl ? lastLineOf(chunkText) : chunkText, 0]);
      const outerTop = st.top, outerInBq = st.inBlockquote, toks = bqToken.tokens, lastTok = toks.at(-1);
      const resumeBq = (fs: BlockFrame[]) => {
        const end = runBqState(st, outerTop, outerInBq, () => this.#continueBlockquote(bqToken, lines, idx, stripDepth, allowQuoted, pull, outer, fs, onDone));
        if (end >= 0) onDone?.(end, fs);
      };
      const lexRem = (remText: string, prevList: Tokens.List | undefined, hadBlank: boolean, curBf?: BlockFrame[] | null): boolean => {
        const oldLen = toks.length;
        const clipped = !isQuoted || (!hadBlank && !isBlankLine(firstLineOf(remText), r));
        const afterChunk = () => {
          mergeNextList(toks, prevList, oldLen, !!this.options.pedantic, hadBlank);
          const isH = toks.at(-1)?.type === 'heading';
          if (oldLen && !prevList && (toks.length > oldLen || isH)) {
            this.#finishDef(toks, toks[oldLen - 1]?.type === 'def' && (toks.length > oldLen + 1 || isH) ? oldLen + 1 : oldLen);
          }
        };
        if (curBf) {
          const isOnly = !(idx < lines.length || pull?.(idx));
          if (isOnly && outer) lines.length = 0;
          curBf.push(isOnly && !oldLen && outer
            ? () => this.#finishDef(toks, undefined, 'blockquote')
            : (fs: BlockFrame[]) => {
              runBqState(st, true, true, afterChunk);
              if (isOnly) onDone?.(idx, fs);
              else resumeBq(fs);
            });
          curBf.push([remText, toks, clipped, true, true]);
          return true;
        }
        this.lexer.blockTokens(remText, toks, clipped);
        afterChunk();
        return false;
      };

      const deferred = runBqState(st, true, true, () => {
        if (lastTok?.type === 'list' && this.#canContinue(true)) {
          const prevList = lastTok as Tokens.List;
          const ls = chunkText.split('\n');
          const finishList = (off: number, curBf?: BlockFrame[] | null): boolean => {
            if (off >= ls.length) { ls.length = 0; return false; }
            this.#finishDef(toks);
            const hadBlank = off > 0 && isBlankLine(ls[off - 1], r);
            const rem = off ? ls.slice(off).join('\n') : chunkText;
            ls.length = 0;
            return lexRem(rem, prevList, hadBlank, curBf);
          };
          const offset = this.#continueList(prevList, ls, 0, 0, Infinity, undefined, false, bf, (endOff, fs) => {
            if (!runBqState(st, true, true, () => finishList(endOff, fs))) resumeBq(fs);
          });
          return offset < 0 || finishList(offset, bf);
        }
        return lexRem(chunkText, undefined, false, bf);
      });
      if (deferred) return -1;
    }

    return idx;
  }

  #continueList(
    listToken: Tokens.List,
    lines: string[],
    startIdx: number,
    stripDepth: number,
    minParentIndent = Infinity,
    pull?: LinePuller,
    lazyOnly = false,
    bf?: BlockFrame[] | null,
    onDone?: (endIdx: number, fs: BlockFrame[]) => void,
  ): number {
    const lastItem = listToken.items.at(-1);
    if (!lastItem) return startIdx;

    const pedantic = !!this.options.pedantic;
    const r = this.rules;
    const ro = r.other;
    const itemIndent = tailCache.get(lastItem)?.[1] || computeListItemIndent(lastItem.raw, pedantic);
    const matchers = makeListMatchers(r, itemIndent, pedantic);

    let idx = startIdx;
    const deferAppend = (dedent: string[], raw: string, txt: string, last?: string, reuseTxt?: string): boolean => {
      appendListRaw(listToken, lastItem, raw, txt, itemIndent, last);
      return this.#appendDedentedLinesToItem(listToken, lastItem, dedent, bf, bf
        ? (fs: BlockFrame[]) => {
          const end = this.#continueList(listToken, lines, idx, stripDepth, minParentIndent, pull, lazyOnly, fs, onDone);
          if (end >= 0) onDone?.(end, fs);
        }
        : undefined, reuseTxt);
    };

    while (idx < lines.length || pull?.(idx)) {
      const firstRaw = stripQuoteMarkers(lines[idx], stripDepth, r);
      if (isBqLineInterrupted(firstRaw, stripDepth, r, lazyOnly)) break;
      const [firstNext, firstNoTabs] = normListLine(firstRaw, r, pedantic);
      if (endsListItem(firstNext, matchers, true)) break;

      const firstIndent = firstNoTabs.search(ro.nonSpaceChar);
      const firstIsIndentedOrBlank = firstIndent >= itemIndent || isBlankLine(firstNext, r);

      if (!lazyOnly && minParentIndent < Infinity
        && (firstRaw.charCodeAt(0) === 32 || firstRaw.charCodeAt(0) === 9)
        && (firstIsIndentedOrBlank || firstIndent >= minParentIndent)) {
        break;
      }

      const line = getItemLast(lastItem, itemIndent, pedantic, r);
      const blankLine = isBlankLine(line, r);

      if (!lazyOnly && firstIsIndentedOrBlank) {
        const cIdx = idx;
        const consumedRawLines: string[] = [];
        const dedentedLines: string[] = [];
        let pedLine = line, pedBlank = blankLine;
        while (idx < lines.length || pull?.(idx)) {
          const rawLine = stripQuoteMarkers(lines[idx], stripDepth, r);
          if (isBqLineInterrupted(rawLine, stripDepth, r)) break;
          const [nextLine, noTabs] = normListLine(rawLine, r, pedantic);
          if (endsListItem(nextLine, matchers, true)) break;
          const isBlank = isBlankLine(nextLine, r), lead = noTabs.search(ro.nonSpaceChar);
          if (isBlank || lead >= itemIndent) {
            dedentedLines.push(noTabs.slice(itemIndent));
          } else if (pedantic && canLazyContinuePedantic(pedLine, pedBlank, matchers, r)) {
            dedentedLines.push(nextLine);
          } else break;
          pedLine = noTabs.slice(itemIndent);
          pedBlank = isBlank;
          consumedRawLines.push(rawLine);
          idx++;
        }

        if (!consumedRawLines.length) break;
        const consumedRawStr = trimTrailingBlankLines(pull && !stripDepth ? pull.s(cIdx, idx) : consumedRawLines.join('\n'), 0);
        const dedentedStr = trimTrailingBlankLines(dedentedLines.join('\n'), 0);
        if (deferAppend(dedentedLines, consumedRawStr, dedentedStr, consumedRawLines.at(-1)!, dedentedStr)) return -1;
        continue;
      }

      const lastChild = lastItem.tokens.at(-1), tail = !pedantic ? tailTokens(lastItem.tokens, r)?.at(-1) : undefined;
      if (!lastChild || blankLine || (pedantic
        ? (!isTextToken(lastChild) && !canLazyContinuePedantic(line, blankLine, matchers, r))
        : !(isTextToken(tail) || tail?.type === 'def'))) break;

      if (lastChild.type === 'blockquote' || lastChild.type === 'list') {
        const nextIdx = this.#continueChild(lastItem.tokens, lines, idx, stripDepth, false, lazyOnly ? Infinity : Math.min(itemIndent, minParentIndent), pull);
        if (nextIdx === idx) break;
        const consumedRaw = joinStrippedLines(lines, idx, nextIdx, stripDepth, r);
        appendListRaw(listToken, lastItem, consumedRaw, consumedRaw, itemIndent);
        idx = nextIdx;
        continue;
      }

      if (lastChild.type === 'def' && !pedantic) {
        idx++;
        if (deferAppend([firstNext], firstRaw, firstNext)) return -1;
        continue;
      }

      if (!isTextToken(lastChild)) break;

      let addedRaw = '', addedText = '', addedRawText = '', lastRt = '';

      while (idx < lines.length || pull?.(idx)) {
        const rawLine = stripQuoteMarkers(lines[idx], stripDepth, r);
        if (isBqLineInterrupted(rawLine, stripDepth, r, lazyOnly)) break;
        const [nextLine, nextLineWithoutTabs] = normListLine(rawLine, r, pedantic);
        if (endsListItem(nextLine, matchers, true)) break;
        const li = nextLineWithoutTabs.search(ro.nonSpaceChar);
        if (li === -1 || (!lazyOnly && li >= itemIndent) || li >= minParentIndent) break;
        const isSetext = !pedantic && setextUnderlineWithTabs.test(nextLine) && r.block.lheading.test('a\n' + nextLine);
        const st = isSetext ? nextLineWithoutTabs.replace(/^ {0,3}/, '') : '';
        const rs = isSetext ? '    ' + st : nextLine;
        const ts = lazyOnly && li >= itemIndent ? nextLine.replace(ro.leadingSpaceTab, '') : isSetext ? st : (!pedantic && li >= 4 ? nextLine.replace(ro.codeRemoveIndent, '') : nextLine);
        const sep = addedRaw ? '\n' : '';
        addedRaw += sep + rawLine;
        addedRawText += sep + (lastRt = rs);
        addedText += sep + ts;
        idx++;
      }

      if (!addedRaw) break;
      appendLazyText(lastChild as Tokens.Text | Tokens.Paragraph, addedRawText, addedText, this.lexer.inlineQueue, lastRt);
      appendListRaw(listToken, lastItem, addedRaw, addedText, itemIndent);
    }

    return idx;
  }

  blockquote(src: string): Tokens.Blockquote | undefined {
    const bf = takeDefer(this.lexer), r = this.rules;
    let lines: string[], pull: LinePuller | undefined;
    if (r.block.blockquote === origBlockquote && r.other.blockquoteStart === origBlockquoteStart) {
      if (!origBlockquoteStart.test(src)) return;
      lines = [];
      let canLazy = false;
      pull = makePuller(src, lines, (ln, hasNl) => {
        const qe = nextQuoteEnd(ln, 0);
        if (qe > 0) {
          canLazy = qe < ln.length && (ln.charCodeAt(qe) > 32 || ((!!lines.length || !ln.startsWith('    ', qe)) && !isBlankLine(ln.slice(qe), r)));
          return false;
        }
        return !canLazy || interruptsBlockquoteParagraph(ln, r, hasNl);
      });
    } else {
      const cap = r.block.blockquote.exec(src);
      if (!cap) return;
      lines = rtrim(cap[0], '\n').split('\n');
    }

    const bqToken: Tokens.Blockquote = { type: 'blockquote', raw: '', tokens: [], text: '' };
    if (this.#continueBlockquote(bqToken, lines, 0, 0, true, pull, true, bf, () => this.#finishDef(bqToken.tokens)) < 0) return bqToken;
    this.#finishDef(bqToken.tokens);
    return bqToken;
  }

  list(src: string): Tokens.List | undefined {
    const bf = takeDefer(this.lexer), r = this.rules;
    const ro = r.other;
    const pedantic = !!this.options.pedantic;
    let cap = r.block.list === origList ? listBulletPrefix.exec(src) : r.block.list.exec(src);
    if (cap && r.block.list === origList) {
      const nc = src.charCodeAt(cap[0].length);
      if (nc !== 32 && nc !== 9 && nc !== 10 && !Number.isNaN(nc)) cap = null;
    }
    if (cap) {
      const lt = this.lexer.state.lastToken?.type;
      if (!pedantic && (lt === 'text' || lt === 'def') && !ro.listInterruptsParagraph.test(src)) {
        return;
      }

      const listSrc = src;
      let bull = (cap[1] ?? cap[0]).trim();
      const isordered = bull.length > 1;

      const list: Tokens.List = {
        type: 'list',
        raw: '',
        ordered: isordered,
        start: isordered ? +bull.slice(0, -1) : '',
        loose: false,
        items: [],
      };

      bull = isordered ? `\\d{1,9}\\${bull.slice(-1)}` : (pedantic ? '[*+-]' : `\\${bull}`);

      const itemRegex = ro.listItemRegex(bull);
      const iq = this.lexer.inlineQueue;
      const queueStarts: number[] = [];
      let nextLex = 0;
      const flushItems = () => {
        for (; nextLex < list.items.length; nextLex++) {
          const it = list.items[nextLex];
          if (queueStarts[nextLex] === -1) {
            queueStarts[nextLex] = iq.length;
            it.tokens = this.#lexItem(it.text, []);
          }
        }
      };
      const deferItems = (curBf: BlockFrame[], to: number, qAll?: boolean) => {
        for (let i = to; i >= nextLex; i--) {
          if (queueStarts[i] === -1) {
            const it = list.items[i];
            curBf.push([it.text, it.tokens, false, false, inBq]);
            if (qAll || it.task) curBf.push(() => { queueStarts[i] = iq.length; });
          }
        }
      };
      const inBq = this.lexer.state.inBlockquote;
      let endsWithBlankLine = false, lastLazy = false;
      const finishItem = (item: Tokens.ListItem, itemStart: number, itemContents: string, itemQStart: number) => {
        const raw = listSrc.slice(itemStart, listSrc.length - src.length);
        if (!list.loose) {
          if (endsWithBlankLine) list.loose = true;
          else if (raw.includes('\n')) endsWithBlankLine = ro.doubleBlankLine.test(raw);
        }
        item.raw = raw;
        item.task = !!this.options.gfm && ro.listIsTask.test(itemContents);
        lastLazy = itemQStart >= 0;
        if (itemQStart < 0) {
          item.text = itemContents;
          queueStarts.push(itemQStart);
          list.items.push(item);
        }
      };

      const runItems = (curBf: BlockFrame[] | null): void => {
        while (src) {
          let itemContents = '';
          if (!(cap = itemRegex.exec(src))) break;
          if (r.block.hr === origHr ? isHrLine(cap[0], 3) : r.block.hr.test(src)) break;

          const itemStart = listSrc.length - src.length;
          src = src.slice(cap[0].length);

          const firstLine = firstLineOf(cap[2]);
          const bulletIndent = cap[1].length;
          const line = pedantic
            ? expandTabs(firstLine, bulletIndent)
            : expandLeadingTabs(firstLine, r, bulletIndent);
          const blankLine = isBlankLine(line, r);

          let indent = pedantic ? 2 : bulletIndent + 1;
          if (pedantic) {
            itemContents = line.trimStart();
          } else if (!blankLine) {
            indent = line.search(ro.nonSpaceChar);
            indent = indent > 4 ? 1 : indent;
            itemContents = line.slice(indent);
            indent += bulletIndent;
          }

          const item: Tokens.ListItem = { type: 'list_item', raw: '', task: false, loose: false, text: '', tokens: [] };
          let itemQStart = -1, lastBlank = blankLine, pedLine = line, nextLine: string;
          if (blankLine && isBlankLine(nextLine = firstLineOf(src), r)) {
            src = src.slice(nextLine.length + 1);
          } else if (src) {
            const matchers = makeListMatchers(r, indent, pedantic);
            while (src) {
              const rawLine = firstLineOf(src);
              const [nl, noTabs] = normListLine(rawLine, r, pedantic);
              if (endsListItem(nl, matchers, true)) break;
              const isBlank = isBlankLine(nl, r), lead = noTabs.search(ro.nonSpaceChar);
              let out: string;
              if (isBlank || lead >= indent) {
                out = noTabs.slice(indent);
              } else if (pedantic) {
                if (!canLazyContinuePedantic(pedLine, lastBlank, matchers, r)) break;
                out = nl;
              } else {
                if (lastBlank) break;
                const itemIdx = list.items.length;
                item.text = itemContents;
                tailCache.set(item, ['x', indent]);
                list.items.push(item);
                const runCont = (fs: BlockFrame[] | null) => {
                  const lines: string[] = [], pull = makePuller(src, lines);
                  const afterCont = (n: number, fs2: BlockFrame[] | null) => {
                    src = src.slice(pull.o[n]);
                    this.#finishDef(item.tokens);
                    if (fs2) {
                      finishItem(item, itemStart, itemContents, queueStarts[itemIdx]);
                      runItems(fs2);
                    }
                  };
                  const n = this.#continueList(list, lines, 0, 0, Infinity, pull, false, fs, afterCont);
                  if (n >= 0) afterCont(n, fs);
                };
                if (curBf) {
                  queueStarts.push(-1);
                  curBf.push(runCont);
                  deferItems(curBf, itemIdx, true);
                  nextLex = itemIdx + 1;
                  return;
                }
                flushItems();
                itemQStart = iq.length;
                queueStarts.push(itemQStart);
                item.tokens = this.#lexItem(itemContents, []);
                runCont(null);
                break;
              }
              pedLine = noTabs.slice(indent);
              lastBlank = isBlank;
              itemContents += '\n' + out;
              src = src.slice(rawLine.length + 1);
            }
          }

          finishItem(item, itemStart, itemContents, itemQStart);
        }

        const lastItem = list.items.at(-1);
        if (!lastItem) return;
        list.raw = trimTrailingBlankLines(listSrc.slice(0, listSrc.length - src.length), 0);
        lastItem.raw = trimTrailingBlankLines(lastItem.raw, 0);
        lastItem.text = trimTrailingBlankLines(lastItem.text, 0);

        const finalize = () => {
          if (!list.loose) {
            for (const it of list.items) {
              if (hasLooseSpace(it.tokens, 0, ro.anyLine)) { list.loose = true; break; }
            }
          }
          const leaf = tailTokens(lastItem.tokens, undefined, lastLazy ? undefined : 'list')?.at(-1);
          if (isTextToken(leaf) && leaf.tokens) trimInline.add(leaf.tokens);
          for (let i = 0; i < list.items.length; i++) {
            const item = list.items[i], itemToken = item.tokens[0];
            if (!item.task) continue;
            if (!isTextToken(itemToken)) {
              item.task = false;
              continue;
            }
            item.text = item.text.replace(ro.listReplaceTask, '');
            stripTaskPrefix(itemToken, iq, queueStarts[i], ro.listReplaceTask);
            const taskRaw = ro.listTaskCheckbox.exec(item.raw);
            if (taskRaw) {
              const cb: Tokens.Checkbox = { type: 'checkbox', raw: taskRaw[0] + ' ', checked: taskRaw[0] !== '[ ]' };
              item.checked = cb.checked;
              if (list.loose) attachLooseCheckbox(item, cb);
              else item.tokens.unshift(cb);
            }
          }
          if (list.loose) convertListToLoose(list);
        };

        if (curBf && nextLex < list.items.length) {
          curBf.push(finalize);
          deferItems(curBf, list.items.length - 1);
        } else {
          flushItems();
          finalize();
        }
      };

      runItems(bf);
      if (!list.items.length) return;
      return list;
    }
  }

  html(src: string): Tokens.HTML | undefined {
    const cap = this.rules.block.html.exec(src);
    if (cap) {
      // an html block of type 7 cannot interrupt a paragraph, so a lazy
      // continuation line that starts one continues the paragraph instead
      const lt = this.lexer.state.lastToken;
      if ((isTextToken(lt) || (!this.options.pedantic && lt?.type === 'def')) && !this.rules.other.htmlBeginRegex(4).test(src)) {
        return;
      }

      const raw = trimTrailingBlankLines(cap[0]);
      return {
        type: 'html',
        block: true,
        raw,
        pre: /^(?:pre|script|style)$/i.test(cap[1] || ''),
        text: raw,
      };
    }
  }

  def(src: string): Tokens.Def | undefined {
    const r = this.rules;
    let cap = r.block.def.exec(src);
    if (cap) {
      const ro = r.other, ap = r.inline.anyPunctuation;
      let raw = rtrim(cap[0], '\n');
      if (!this.options.pedantic && !inFinishDef && raw.includes('\n')) {
        const gfmStock = this.options.gfm && r.block.paragraph === origGfmParagraph;
        let s = (gfmStock ? origBlockNormal.paragraph : r.block.paragraph).exec(raw)?.[0] ?? '';
        const sx = s.search(ro.blockquoteSetextReplace);
        if (sx > -1) s = s.slice(0, sx);
        if (gfmStock && ro.tableDelimiter.test(s)) {
          const ls = s.split('\n');
          for (let i = 1; i + 1 < ls.length; i++) {
            if (isTableInterrupt(ls[i], ls[i + 1], ro)) {
              s = ls.slice(0, i).join('\n');
              break;
            }
          }
        }
        if (s.length < raw.length && (!(cap = r.block.def.exec(s)) || !(raw = rtrim(cap[0], '\n')))) return;
      }
      if (!ro.startAngleBracket.test(cap[2]) && findClosingBracket(cap[2]) !== -1) return;
      return {
        type: 'def',
        tag: normalizeLabel(cap[1]),
        raw,
        href: cap[2] ? decodeNumericCharacterReferences(cap[2].replace(ro.hrefBrackets, '$1'), ap) : '',
        title: cap[3] ? decodeNumericCharacterReferences(cap[3].slice(1, -1), ap) : cap[3],
      };
    }
  }

  table(src: string): Tokens.Table | undefined {
    const ro = this.rules.other;
    let parsed: [string[], string[]] | undefined;
    const tableRule = this.rules.block.table;
    if (tableRule === origTable || (this.options.gfm && !this.options.pedantic && !tableRule.source)) {
      const nl = src.indexOf('\n');
      if (nl === -1) return;
      TBL_L2.lastIndex = nl + 1;
      if (!TBL_L2.test(src)) return;
      const header = ro.tableHeader.exec(src);
      if (!header || !(parsed = parseTableHeader(header[1], header[2], ro))) return;
    }
    const cap = tableRule.exec(src);
    if (!cap || !(parsed ??= parseTableHeader(cap[1], cap[2], ro))) return;

    const [headers, aligns] = parsed;
    const rows = cap[3] && rtrim(cap[3]) ? cap[3].replace(ro.tableRowBlankLine, '').split('\n') : [];

    const align = aligns.map(a =>
      ro.tableAlignRight.test(a)
        ? 'right'
        : ro.tableAlignCenter.test(a)
          ? 'center'
          : ro.tableAlignLeft.test(a)
            ? 'left'
            : null);
    const toCell = (header: boolean) => (text: string, i: number): Tokens.TableCell => ({
      text,
      tokens: this.lexer.inline(text),
      header,
      align: align[i],
    });
    const toBodyCell = toCell(false);
    return {
      type: 'table',
      raw: rtrim(cap[0], '\n'),
      align,
      header: headers.map(toCell(true)),
      rows: rows.map(row => splitCells(row, headers.length).map(toBodyCell)),
    };
  }

  lheading(src: string): Tokens.Heading | undefined {
    const cap = this.rules.block.lheading.exec(src);
    if (cap) {
      const text = cap[1].trim();
      return {
        type: 'heading',
        raw: rtrim(cap[0], '\n'),
        depth: cap[2][0] === '=' ? 1 : 2,
        text,
        tokens: this.lexer.inline(text),
      };
    }
  }

  paragraph(src: string): Tokens.Paragraph | undefined {
    const cap = this.rules.block.paragraph.exec(src);
    if (cap) {
      const text = cap[1].endsWith('\n') ? cap[1].slice(0, -1) : cap[1];
      return {
        type: 'paragraph',
        raw: cap[0],
        text,
        tokens: this.lexer.inline(text),
      };
    }
  }

  text(src: string): Tokens.Text | undefined {
    const cap = this.rules.block.text.exec(src);
    if (cap) {
      const ro = this.rules.other;
      let raw = cap[0], text = raw;
      // Indented code cannot interrupt the text, so indented lines continue it
      // up to the next blank line
      const continuation = ro.textIndentedContinuation.exec(src.slice(raw.length));
      if (continuation) {
        raw += continuation[0];
        text += continuation[0].replace(ro.codeRemoveIndent, '');
      }
      return {
        type: 'text',
        raw,
        text,
        tokens: this.lexer.inline(text),
      };
    }
  }

  escape(src: string): Tokens.Escape | undefined {
    if (src.charCodeAt(0) !== 92) return; // \\
    const cap = this.rules.inline.escape.exec(src);
    if (cap) {
      return {
        type: 'escape',
        raw: cap[0],
        text: cap[1],
      };
    }
  }

  tag(src: string): Tokens.Tag | undefined {
    if (src.charCodeAt(0) !== 60) return; // <
    const cap = this.rules.inline.tag.exec(src);
    if (cap) {
      const st = this.lexer.state, ro = this.rules.other, t = cap[0];
      if (st.inLink ? ro.endATag.test(t) : ro.startATag.test(t)) st.inLink = !st.inLink;
      if (st.inRawBlock ? ro.endPreScriptTag.test(t) : ro.startPreScriptTag.test(t)) st.inRawBlock = !st.inRawBlock;

      return {
        type: 'html',
        raw: t,
        inLink: st.inLink,
        inRawBlock: st.inRawBlock,
        block: false,
        text: t,
      };
    }
  }

  link(src: string): Tokens.Link | Tokens.Image | undefined {
    const st = this.lexer.state, first = src.charCodeAt(0);
    if (st.linkParenPossible === false || (first !== 91 && first !== 33)) return; // [ or !
    const r = this.rules;
    const ri = r.inline;
    const pedantic = !!this.options.pedantic;
    const cap = execMaskedLink(src, st, r, pedantic);
    if (cap) {
      const ro = r.other, rawUrl = cap[2];
      let href = rawUrl, title = !pedantic && cap[3] ? cap[3].slice(1, -1) : '';
      if (!pedantic && ro.startAngleBracket.test(rawUrl)) {
        if (!ro.endAngleBracket.test(rawUrl) || oddTrailingBs(rawUrl)) return;
      } else {
        const lastParenIndex = findClosingBracket(rawUrl);
        if (lastParenIndex === -2) return;
        if (lastParenIndex > -1) {
          href = rawUrl.slice(0, lastParenIndex);
          cap[0] = cap[0].slice(0, (cap[0].charCodeAt(0) === 33 ? 5 : 4) + cap[1].length + lastParenIndex).trim();
          title = '';
        }
      }
      if (oddTrailingBs(cap[0])) return;
      if (pedantic) {
        const link = ro.pedanticHrefTitle.exec(href);
        if (link) {
          href = link[1];
          title = link[3];
        }
        href = href.trim();
      }

      if (ro.startAngleBracket.test(href)) {
        href = pedantic && !ro.endAngleBracket.test(rawUrl.trim()) ? href.slice(1) : href.slice(1, -1);
      }
      const anyPunct = ri.anyPunctuation;
      return this.#outputLink(cap, {
        href: decodeNumericCharacterReferences(href, anyPunct),
        title: decodeNumericCharacterReferences(title, anyPunct),
      });
    }
  }

  reflink(src: string, links: Links): Tokens.Link | Tokens.Image | Tokens.Text | undefined {
    const first = src.charCodeAt(0);
    if (first !== 91 && first !== 33) return; // [ or !
    const r = this.rules, cap = execMaskedLink(src, this.lexer.state, r, !!this.options.pedantic, true);
    if (!cap) return;
    const label = normalizeLabel(cap[2] || cap[1]);
    return Object.hasOwn(links, label)
      ? this.#outputLink(cap, links[label])
      : { type: 'text', raw: cap[0][0], text: cap[0][0] };
  }

  #outputLink(cap: string[], link: Pick<Tokens.Link, 'href' | 'title'>): Tokens.Link | Tokens.Image | undefined {
    const text = scanLinkSpans(cap[1], this.rules.inline, 2, !this.options.pedantic);
    const isImage = cap[0].charCodeAt(0) === 33, st = this.lexer.state;
    const oIn = st.inLink, oEm = st.linkEmitted, oRaw = st.inRawBlock, oB = st._b;
    st.inLink = true;
    st.linkEmitted = false;
    st._b = !this.options.pedantic;
    let tokens: Token[], hasLink: boolean;
    try {
      tokens = this.lexer.inlineTokens(text);
      hasLink = st.linkEmitted;
    } finally {
      st.linkEmitted = oEm;
      st.inLink = oIn;
      st._b = oB;
    }
    if (!isImage) {
      // CommonMark: "Links may not contain other links, at any level of nesting."
      if (hasLink) {
        st.inRawBlock = oRaw;
        return;
      }
      st.linkEmitted = true;
    }
    return { type: isImage ? 'image' : 'link', raw: cap[0], href: link.href, title: link.title || null, text, tokens };
  }

  #delimSpan(
    src: string,
    maskedSrc: string,
    lLength: number,
    endReg: RegExp,
    runLength = 0,
    openerCanClose = false,
    midRun = false,
  ): Tokens.Em | Tokens.Strong | Tokens.Del | undefined {
    const ch = src[0], srcStart = maskedSrc.length - src.length, windowStart = srcStart + lLength;
    const isDel = ch === '~', rem = runLength % 3, lx = this.lexer, st = lx?.state;
    const rKey = isDel ? 'delRDelim' : ch === '*' ? 'emStrongRDelimAst' : 'emStrongRDelimUnd';
    const isBuiltIn = !!st && srcStart >= 0 && (!isDel || lLength <= 2) && origInlineSets.some(s => endReg === s[rKey]);
    let ev: number[], k = 0, baseOff = lLength;
    if (isBuiltIn) {
      let cached = delimCache.get(lx);
      if (cached?.[0] !== maskedSrc) delimCache.set(lx, cached = [maskedSrc, new Map()]);
      let entry = cached[1].get(endReg);
      if (!entry) {
        const lastCloser = maskedSrc.lastIndexOf(ch), sRe = endReg.source, cut = sRe[0] === '^' ? sRe.indexOf('|') : -1;
        cached[1].set(endReg, entry = [
          lastCloser > 0 ? buildDelimEv(cut > 0 ? new RegExp(sRe.slice(cut + 1), endReg.flags) : endReg, maskedSrc, lastCloser) : [],
          [],
          lastCloser > 0 && cut > 0 && maskedSrc.includes(ch === '*' ? '__' : '**') ? new RegExp(sRe.slice(1, cut), 'y') : null,
        ]);
      }
      ev = entry[0];
      baseOff = -srcStart;
      let scanStart = windowStart;
      if (entry[2]) {
        entry[2].lastIndex = windowStart;
        scanStart += entry[2].exec(maskedSrc)?.[0].length ?? 0;
      }
      for (let hi = ev.length >> 2; k < hi;) {
        const mid = (k + hi) >>> 1;
        if (ev[mid << 2] < scanStart) k = mid + 1; else hi = mid;
      }
      const getMc = (cid: number) => {
        let arr = entry![1][cid];
        if (!arr) {
          const n = ev.length >> 2, skipMod = !isDel && cid ? 3 - (cid >> 1) : -1, canClose = !!(cid & 1);
          arr = new Int32Array(n + 1);
          let mc = 0;
          for (let i = n - 1; i >= 0; i--) {
            const o = i << 2, rLen = ev[o + 2], kind = ev[o + 3];
            if (!isDel || rLen === cid + 1) {
              if (!kind) mc = mc > rLen ? mc - rLen : 0;
              else if (skipMod === -1 || !(kind === 2 || canClose) || rLen % 3 !== skipMod) mc += rLen;
            }
            arr[i] = mc;
          }
          entry![1][cid] = arr;
        }
        return arr[k];
      };
      const maxClose = getMc(isDel ? lLength - 1 : (rem ? (rem << 1) | +openerCanClose : 0));
      if (lLength > maxClose) {
        if (!isDel) setDelimSkip(st, maskedSrc, srcStart, src, lLength - (this.options.pedantic ? getMc(0) : maxClose));
        return;
      }
    } else {
      const lastCloser = maskedSrc.lastIndexOf(ch);
      if (lastCloser < windowStart) return;
      ev = buildDelimEv(endReg, maskedSrc.slice(windowStart), lastCloser - windowStart);
    }

    let delimTotal = lLength, midDelimTotal = 0, midOpen = 0;
    for (let o = k << 2; o < ev.length; o += 4) {
      const rStart = ev[o + 1] + baseOff, rLength = ev[o + 2], evKind = ev[o + 3];
      if (isDel && rLength !== lLength) continue;
      if (!evKind) delimTotal += rLength;
      else if (!isDel && (evKind === 2 || openerCanClose) && rem && !((runLength + rLength) % 3)) {
        if (midRun && evKind === 2) midOpen = Math.abs(midOpen - rLength);
        midDelimTotal += rLength;
      } else {
        if (midOpen && delimTotal - rLength < lLength) {
          if (rLength % 3 !== rem) return;
          midOpen = 0;
        }
        if ((delimTotal -= rLength) <= 0) {
          const used = Math.min(rLength, rLength + delimTotal + midDelimTotal);
          const raw = src.slice(0, rStart + used);
          const d = isDel ? lLength : (Math.min(lLength, used) & 1 ? 1 : 2);
          const text = raw.slice(d, -d);
          const tokens: Token[] = activeInlineDefer[0] === lx ? (activeInlineDefer[1] = [text, []])[1] : lx.inlineTokens(text);
          return { type: isDel ? 'del' : d === 1 ? 'em' : 'strong', raw, text, tokens } as Tokens.Em | Tokens.Strong | Tokens.Del;
        }
      }
    }
  }

  emStrong(src: string, maskedSrc: string, prevChar = ''): Tokens.Em | Tokens.Strong | undefined {
    const first = src.charCodeAt(0);
    if (first !== 42 && first !== 95) return; // * or _
    const ri = this.rules.inline;
    const match = ri.emStrongLDelim.exec(src);
    if (!match) return;
    const after = match[1] || match[2] || match[3] || match[4];
    const srcStart = maskedSrc.length - src.length;
    const lLength = after ? match[0].length - after.length : match[0].length;
    const st = this.lexer?.state, pedantic = !!this.options.pedantic;
    if (!after) { setDelimSkip(st, maskedSrc, srcStart, src, lLength); return; }

    const midRun = prevChar.charCodeAt(0) === first;
    let runStart = srcStart;
    if (!pedantic) while (runStart > 0 && maskedSrc.charCodeAt(runStart - 1) === first) runStart--;
    const runPrevChar = lastCodePoint(maskedSrc, runStart);
    const runPrevPunct = isPunct(runPrevChar, ri);
    const prevPunct = runStart < srcStart ? (prevChar = runPrevChar, runPrevPunct) : isPunct(prevChar, ri);
    const nextChar = match[1] || match[3] || '';
    if ((match[4] && this.rules.other.unicodeAlphaNumeric.test(prevChar)) || (nextChar && prevChar && !prevPunct)) {
      if (pedantic ? first === 95 : runPrevChar === prevChar) setDelimSkip(st, maskedSrc, srcStart, src, lLength);
      return;
    }

    return this.#delimSpan(
      src, maskedSrc, lLength, first === 42 ? ri.emStrongRDelimAst : ri.emStrongRDelimUnd,
      srcStart - runStart + lLength, !pedantic && !!runPrevChar.trim() && (!!nextChar || (first === 42 && !runPrevPunct)), midRun,
    ) as Tokens.Em | Tokens.Strong | undefined;
  }

  codespan(src: string): Tokens.Codespan | undefined {
    if (src.charCodeAt(0) !== 96) return; // `
    const cap = this.rules.inline.code.exec(src);
    if (cap) {
      const ro = this.rules.other;
      let text = cap[2].replace(ro.newLineCharGlobal, ' ');
      if (ro.nonSpaceChar.test(text) && ro.startingSpaceChar.test(text) && ro.endingSpaceChar.test(text)) {
        text = text.slice(1, -1);
      }
      return {
        type: 'codespan',
        raw: cap[0],
        text,
      };
    }
  }

  br(src: string): Tokens.Br | undefined {
    const first = src.charCodeAt(0);
    if (first !== 32 && first !== 92 && first !== 10) return; // space, \\ or newline (breaks)
    const { br } = this.rules.inline;
    const cap = (this.lexer?.state._b
      ? (br === origInlineSets[0].br ? /^(?: {2,}|\\)\n[ \t]*/ : br === origInlineSets[2].br ? /^(?: *|\\)\n[ \t]*/ : br)
      : br).exec(src);
    if (cap) return { type: 'br', raw: cap[0] };
  }

  del(src: string, maskedSrc: string, prevChar = ''): Tokens.Del | undefined {
    if (src.charCodeAt(0) !== 126) return; // ~
    const ri = this.rules.inline;
    const match = ri.delLDelim.exec(src);
    if (!match || (match[1] && prevChar && !isPunct(prevChar, ri))) return;

    let lLength = 1;
    while (lLength < match[0].length && match[0].charCodeAt(lLength) === 126) lLength++;
    return this.#delimSpan(src, maskedSrc, lLength, ri.delRDelim) as Tokens.Del | undefined;
  }

  autolink(src: string): Tokens.Link | undefined {
    if (src.charCodeAt(0) !== 60) return; // <
    const cap = this.rules.inline.autolink.exec(src);
    if (cap) return makeAutolink(cap[0], cap[1], cap[2] === '@' ? 'mailto:' + cap[1] : cap[1]);
  }

  url(src: string): Tokens.Link | undefined {
    const ri = this.rules.inline, st = this.lexer?.state, bw = !!st?._u;
    if (st) st._u = false;
    // When `www.` is blocked by GFM §6.9's preceding-character rule, match at
    // most a single `@` email candidate prefix and flip `w` to `W` so the
    // case-sensitive `www.` branch is skipped in O(1) while email autolinks
    // like `[www.foo@bar.com]` still match without scanning past extra `@`s.
    let s = src;
    if (bw && src.startsWith('www.')) {
      const m = /^[\w.+-]+@[\w.-]+/.exec(src);
      if (!m) return;
      s = 'W' + m[0].slice(1);
    }
    const cap = ri.url.exec(s);
    if (!cap) return;
    if (cap[2] === '@') {
      const s = src.slice(0, cap[0].length);
      return makeAutolink(s, s, 'mailto:' + s);
    }
    const bp = ri._backpedal;
    if (bp === origBackpedal || '' + bp === '' + origBackpedal) cap[0] = backpedalUrl(cap[0]);
    else for (let prev; prev !== cap[0]; cap[0] = bp.exec(prev = cap[0])?.[0] ?? '');
    if (cap[0]) return makeAutolink(cap[0], cap[0], cap[1] === 'www.' ? 'http://' + cap[0] : cap[0]);
  }

  inlineText(src: string): Tokens.Text | undefined {
    const cap = this.rules.inline.text.exec(src);
    if (cap) {
      const escaped = this.lexer.state.inRawBlock;
      return {
        type: 'text',
        raw: cap[0],
        // raw HTML keeps whatever it was written with, everywhere else a numeric
        // character reference stands for the character itself
        text: escaped ? cap[0] : decodeNumericCharacterReferences(cap[0]),
        escaped,
      };
    }
  }
}

export const origTok = snapProto(_Tokenizer.prototype);
