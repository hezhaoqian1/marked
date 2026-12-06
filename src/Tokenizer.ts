import { _defaults } from './defaults.ts';
import {
  rtrim,
  splitCells,
  findClosingBracket,
  expandTabs,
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
    if (!m[0].length) re.lastIndex++;
  }
  return out;
}

const TBL_L2 = / {0,3}[|:-][ \t|:-]*(?:\n|$)/y;
export const defLinks = new WeakSet<object>();
export const trimInline = new WeakSet<Token[]>();
export type BlockFrame = [string, Token[], boolean | Token, boolean, boolean, string?, number?, number?, number?, number?, (Record<string, number> | null)?] | ((fs: BlockFrame[]) => void);
export const activeDefer: [object | null, BlockFrame[] | null, Token | string | undefined, string | undefined] = [null, null, undefined, undefined];
export const activeInlineDefer: [object | null, [string, Token[]] | null] = [null, null];
type DelimCacheEntry = [string, Map<RegExp, [number[], Int32Array[], RegExp | null]>];
export const delimCache = new WeakMap<object, DelimCacheEntry | undefined>();
export const LEX_INT = Symbol('i');
export interface LexInt {
  h?: [string, string, string];
  e: number;
  u: boolean;
  s?: boolean;
  b: boolean;
}
type LexWithInt = { [LEX_INT]?: LexInt } | undefined;
const setDelimSkip = (li: LexInt | undefined, maskedSrc: string, srcStart: number, src: string, n: number): void => {
  if (li && n > 1 && maskedSrc.slice(srcStart, srcStart + n) === src.slice(0, n)) li.e = n;
};
const takeDefer = (lx: object): BlockFrame[] | null => {
  const bf = activeDefer[0] === lx ? activeDefer[1] : null;
  if (bf) activeDefer[1] = null;
  return bf;
};
const tailCache = new WeakMap<object, [string, number]>();
let pedFastLink: RegExp | undefined;
let inFinishDef = false;
let lastChildTd = '';

function finishCont(n: number, fs: BlockFrame[] | null, onDone?: (endIdx: number, fs: BlockFrame[]) => void) {
  if (n >= 0) onDone?.(n, fs!);
}

function runBqState<R>(st: { top: boolean, inBlockquote: boolean }, top: boolean, inBq: boolean, fn: () => R): R {
  const pt = st.top, pb = st.inBlockquote;
  st.top = top;
  st.inBlockquote = inBq;
  try { return fn(); } finally { st.top = pt; st.inBlockquote = pb; }
}

type LinePuller = ((index: number) => boolean) & { s: (from: number, to: number) => string; o: number[] };

function makePuller(src: string, lines: string[], stop?: (ln: string, hasNl: boolean) => boolean): LinePuller {
  let pos = 0;
  const o = [0];
  const fn = ((ti: number) => {
    while (lines.length <= ti && pos < src.length) {
      const nl = src.indexOf('\n', pos), end = nl < 0 ? src.length : nl, ln = src.slice(pos, end);
      if (stop?.(ln, nl >= 0)) { pos = src.length; break; }
      lines.push(ln);
      o.push(pos = nl < 0 ? end : nl + 1);
    }
    return ti < lines.length;
  }) as LinePuller;
  fn.o = o;
  fn.s = (a: number, b: number) => src.slice(o[a], o[b] - +(o[b] > o[a] && src.charCodeAt(o[b] - 1) === 10));
  return fn;
}

export function execMaskedLink(
  src: string,
  hm: [string, string, string] | undefined,
  rules: Rules,
  pedantic: boolean,
  isRef?: boolean,
  preMasked?: string,
): string[] | null {
  const ri = rules.inline, hit = !preMasked && hm?.[2] === src;
  const mSrc = preMasked ?? (hit ? (hm[1] ? hm[1].slice(hm[0].length - src.length) : src) : scanLinkSpans(src, ri, 0, !pedantic));
  const mRef = isRef ? ri.reflink.exec(mSrc) : null;
  const cap = mRef || (isRef
    ? ri.nolink.exec(mSrc)
    : (pedantic && ri.link === origPedanticLink
      ? (pedFastLink ??= new RegExp(origPedanticLink.source.slice(0, -7) + PED_LINK_TAIL_RE.source.slice(2)))
      : ri.link).exec(mSrc));
  if (!cap || !(preMasked || (hit ? hm[1] : mSrc !== src))) return cap;
  const len = cap[0].length, ls = cap[0].charCodeAt(0) === 33 ? 2 : 1, le = ls + cap[1].length;
  if (cap[0] === src.slice(0, len) && (!isRef || mRef || src.charCodeAt(le + 1) !== 91)) return cap;
  if (isRef) {
    if (mRef && pedantic) return [src.slice(0, len), src.slice(ls, le), src.slice(len - mRef[2].length - 1, len - 1)];
    const rCap = src.charCodeAt(le + 1) === 91 ? ri.nolink.exec(src.slice(le + 1)) : null;
    const end = rCap?.[1] ? le + rCap[1].length + 3 : 0;
    if (end && (mRef || (mSrc.slice(le + 1, end) !== rCap![0] && ri.reflink.test(cap[0] + '[a]')))) {
      return [src.slice(0, end), src.slice(ls, le), rCap![1]];
    }
    const rawNo = ri.nolink.exec(src);
    return rawNo?.[0].length === (mRef ? le + 1 : len) ? rawNo : null;
  }
  cap[0] = src.slice(0, len);
  cap[1] = src.slice(ls, le);
  for (let k = 2, p = le + 2; k <= 3 && cap[k]; k++) {
    p = mSrc.indexOf(cap[k], p);
    cap[k] = src.slice(p, p += cap[k].length);
  }
  return cap;
}

/**
 * GFM extended autolink path validation (backpedaling) in linear O(n) time:
 * strips trailing punctuation, unmatched trailing `)` (when total `)` > `(`),
 * and trailing entity-like `&alnum+;` references.
 */
function backpedalUrl(url: string): string {
  let end = url.length, diff: number | undefined;
  while (end) {
    const ch = url[end - 1];
    if ('?!.,:*_\'"~'.includes(ch)) end--;
    else if (ch === ')') {
      diff ??= url.slice(0, end).split(')').length - url.slice(0, end).split('(').length;
      if (diff-- <= 0) break;
      end--;
    } else if (ch === ';') {
      let i = end - 2;
      while (i >= 0 && /[a-zA-Z0-9]/.test(url[i])) i--;
      end = i < end - 2 && url.charCodeAt(i) === 38 ? i : end - 1;
    } else break;
  }
  return url.slice(0, end);
}

const listBulletPrefix = /^ {0,3}(?:[*+-]|\d{1,9}[.)])(?=[ \t\n]|$)/;
const setextUnderlineWithTabs = /^ {0,3}(?:=+|-+)[ \t]*$/;

function isTextToken(tok: Token | undefined): tok is Tokens.Text | Tokens.Paragraph {
  return tok?.type === 'text' || tok?.type === 'paragraph';
}

const isCont = (t?: string) => t === 'blockquote' || t === 'list';
const bqLast = (bq: Tokens.Blockquote) => tailCache.get(bq)?.[0] ?? lastLineOf(bq.text);

function isPunct(c: string, ri: Rules['inline']): boolean {
  return c === '*' || c === '_' || ri.punctuation.test(c);
}

function hasLooseSpace(toks: Token[], from: number, anyLine: RegExp): boolean {
  for (let i = from; i < toks.length; i++) {
    if (toks[i].type === 'space' && anyLine.test(toks[i].raw)) return true;
  }
  return false;
}

function attachCheckbox(item: Tokens.ListItem, cb: Tokens.Checkbox, loose: boolean): void {
  const ts = item.tokens, f = ts[0], r = cb.raw;
  if (loose && isTextToken(f) && f.tokens) {
    f.raw = r + f.raw;
    f.text = r + f.text;
    f.tokens.unshift(cb);
  } else ts.unshift(loose ? { type: 'paragraph', raw: r, text: r, tokens: [cb] } : cb);
}

function stripTaskPrefix(
  tok: Tokens.Text | Tokens.Paragraph,
  inlineQueue: { src: string, tokens: Token[] }[],
  queueStart: number,
  re: RegExp,
  queueEnd = inlineQueue.length,
): void {
  tok.raw = tok.raw.replace(re, '');
  tok.text = tok.text.replace(re, '');
  for (let j = queueStart; j < queueEnd; j++) {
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
        attachCheckbox(item, item.tokens.shift() as Tokens.Checkbox, true);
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

function appendBq(bq: Tokens.Blockquote, cr: string, td: string, isChildBq: boolean): string {
  const added = bq.raw ? '\n' + cr : cr;
  bq.raw += added;
  bq.text = isChildBq ? bq.text + td : (bq.text ? bq.text + '\n' + td : td);
  tailCache.set(bq, [lastLineOf(td), 0]);
  return added;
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

const pedNorm = (s: string, r: Rules, ped: boolean) => ped ? s.replace(r.other.listReplaceNesting, '  ') : s;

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
  if (!depth) return line;
  if (rules.other.blockquoteSetextReplace2 !== origBlockquoteSetextReplace2) {
    let result = line, next;
    while (depth-- > 0 && (next = result.replace(rules.other.blockquoteSetextReplace2, '')) !== result) result = next;
    return result;
  }
  let pos = 0, next;
  if (offs) {
    let o = offs[idx!];
    if (!o) {
      offs[idx!] = o = [0];
      while ((next = nextQuoteEnd(line, pos)) >= 0) o.push(pos = next);
    }
    pos = o[Math.min(depth, o.length - 1)];
  } else {
    while (depth-- > 0 && (next = nextQuoteEnd(line, pos)) >= 0) pos = next;
  }
  return pos ? line.slice(pos) : line;
}

function joinStrippedLines(lines: string[], start: number, end: number, stripDepth: number, rules: Rules, offs?: number[][]): string {
  if (end === start + 1) return stripQuoteMarkers(lines[start], stripDepth, rules, offs, start);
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
function expandBlockquoteTabs(lines: string[], r: Rules) {
  const listCols: number[] = [];
  let fence = '', fDepth = 0, fLim = 0, blank = true;
  return lines.map((line) => {
    let i = 0, col = 0, depth = 0, cCol = 0, prefix = '', kInd = '', lim = listCols.at(-1) ?? 0, m: RegExpExecArray | null;
    for (;;) {
      if (fence && depth >= fDepth) break;
      let j = i, mc = col;
      while (line[j] === ' ' || line[j] === '\t') mc += line[j++] === '\t' ? 4 - (mc & 3) : 1;
      if (line[j] !== '>' || mc - cCol > 3 || (lim && depth === fDepth && mc - cCol >= lim)) break;
      prefix += ' '.repeat(mc - col) + '>';
      depth++;
      cCol = (col = mc + 1) + +(line[i = j + 1] === ' ' || line[i] === '\t');
    }
    if (depth !== fDepth) { listCols.length = lim = 0; blank = true; fence = ''; }
    fDepth = depth;
    const col0 = col;
    if (depth) {
      while ((line[i] === ' ' || line[i] === '\t') && col < cCol + lim + 4) {
        const n = line[i] === '\t' ? 4 - (col & 3) : 1;
        kInd += col < cCol + (fence ? fLim : 0) ? ' '.repeat(n) : line[i];
        col += n;
        i++;
      }
    }
    const rest = line.slice(i), ind = col - cCol;
    if (fence && (!rest || ind >= lim)) {
      if (rest && (m = r.other.blockquoteFenceClose.exec(' '.repeat(ind - lim) + rest)) && m[1][0] === fence[0] && m[1].length >= fence.length) fence = '';
      return prefix + (fence ? kInd : ' '.repeat(col - col0)) + rest;
    }
    fence = '';
    if (!rest) { blank = true; return prefix + ' '.repeat(col - col0); }
    let k = listCols.length;
    while (k && ind < listCols[k - 1]) k--;
    let sub = ' '.repeat(ind - (lim = listCols[k - 1] ?? 0)) + rest;
    if (!blank && !r.other.blockquoteStart.test(sub) && !interruptsBlockquoteParagraph(sub, r)) return prefix + (k < listCols.length && !setextUnderlineWithTabs.test(rest) ? kInd : ' '.repeat(col - col0)) + rest;
    listCols.length = k;
    prefix += ' '.repeat(cCol - col0 + lim);
    while (!isHrLine(sub, 3) && (m = listBulletPrefix.exec(sub))) {
      const tail = expandLeadingTabs(sub.slice(m[0].length), r, cCol + lim + m[0].length), w = tail.search(r.other.nonSpaceChar), pad = w > 0 && w < 5 ? w : 1;
      prefix += m[0] + ' '.repeat(w > 0 ? pad : +!!tail);
      listCols.push(lim += m[0].length + pad);
      sub = w < 0 ? '' : tail.slice(pad);
    }
    if ((m = r.other.blockquoteFenceOpen.exec(sub))) { fence = m[1]; fLim = lim + m[0].length - m[1].length; }
    blank = !sub || !!fence || isHrLine(sub, 3) || sub.startsWith('    ');
    return prefix + sub;
  }).join('\n');
}

function interruptsBlockquoteParagraph(line: string, rules: Rules, hasNewline = true, minIndent = Infinity): boolean {
  if (isBlankLine(line, rules)) return hasNewline || !line;
  let pos = 0;
  while (pos < 4 && line.charCodeAt(pos) === 32) pos++;
  const ro = rules.other, c = line.charCodeAt(pos);
  if (pos > 3 || c === 9) {
    return minIndent < Infinity && expandLeadingTabs(line, rules).search(ro.nonSpaceChar) >= minIndent;
  }
  if (pos >= minIndent) return true;
  return c === 35
    ? ro.headingBeginRegex(4).test(line)
    : c === 60
      ? ro.htmlBeginRegex(4).test(line)
      : c === 96 || c === 126
        ? ro.blockquoteFenceOpen.test(line)
        : ((c === 95 || c === 42 || c === 45) && (rules.block.hr === origHr ? isHrLine(line, 3) : rules.block.hr.test(line)))
      || ((c === 42 || c === 45 || c === 43 || (c > 47 && c < 58)) && ro.blockquoteListItemStart.test(line));
}

function computeListItemIndent(item: Tokens.ListItem, pedantic: boolean): number {
  const c = tailCache.get(item)?.[1];
  if (c) return c;
  const raw = item.raw, b = pedantic ? 0 : (listBulletPrefix.exec(raw)?.[0].length ?? 0);
  if (!b) return 2;
  let i = b, col = b, ch;
  for (; (ch = raw.charCodeAt(i)) === 32 || ch === 9; i++) col += ch === 9 ? 4 - (col % 4) : 1;
  const ci = col - b;
  return b + (!(ch >= 0) || ch === 10 || ci > 4 ? 1 : ci);
}

function getItemLast(it: Tokens.ListItem, ci: number, pedantic: boolean, r: Rules): string {
  const cached = tailCache.get(it), rawLast = cached ? cached[0] : lastLineOf(it.raw);
  if (!cached && rawLast.length === it.raw.length) {
    const b = listBulletPrefix.exec(rawLast)?.[0].length ?? 0, s = rawLast.slice(b);
    return pedantic ? expandTabs(s, b) : s;
  }
  return pedNorm(rawLast, r, pedantic).slice(pedantic ? ci : 0);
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

function endsListItem(line: string, [f, h, ht, bq, nb, hr]: ListMatchers, includeBlockquoteAndBullet = true): boolean {
  return (includeBlockquoteAndBullet && (nb.test(line) || bq.test(line)))
    || f.test(line)
    || h.test(line)
    || ht.test(line)
    || (typeof hr === 'number' ? isHrLine(line, hr) : hr.test(line));
}

function tailTokens(toks: Token[], r?: Rules, stopType?: string): Token[] | undefined {
  for (let lc = toks.at(-1); isCont(lc?.type); lc = toks.at(-1)) {
    if (lc!.type === stopType) return;
    if (lc!.type === 'blockquote' && r && isBlankLine(bqLast(lc as Tokens.Blockquote), r)) return;
    const next = lc!.type === 'list' ? (lc as Tokens.List).items.at(-1)?.tokens : (lc as Tokens.Blockquote).tokens;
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
    const raw = this.rules.block.newline.exec(src)?.[0];
    if (raw) return { type: 'space', raw };
  }

  code(src: string): Tokens.Code | undefined {
    const r = this.rules, cap = r.block.code.exec(src);
    if (cap) {
      const ped = this.options.pedantic;
      let raw = ped ? cap[0] : trimTrailingBlankLines(cap[0], 1);
      if (!ped && r.block.code === origBlockNormal.code && isTextToken(this.lexer?.state.lastToken)) {
        raw = raw.replace(/\n[ \t]*(?:\n[\s\S]*|$)/, '');
      }
      return {
        type: 'code',
        raw,
        codeBlockStyle: 'indented',
        text: raw.replace(r.other.codeRemoveIndent, ''),
      };
    }
  }

  fences(src: string): Tokens.Code | undefined {
    const r = this.rules, cap = r.block.fences.exec(src);
    if (cap) {
      const indent = r.other.indentCodeCompensation.exec(cap[0])?.[1].length;
      let text = cap[3] || '';
      if (indent) {
        const canExpand = this.lexer.state.top && !this.lexer.state.inBlockquote;
        text = text.split('\n').map(node => {
          const ind = r.other.beginningSpace.exec(node)?.[0];
          if (!ind) return node;
          const tab = ind.indexOf('\t'), hit = tab >= 0 && tab < indent;
          return hit && canExpand ? ' '.repeat(4 - indent) + node.slice(tab + 1) : hit && cap[0][indent] === '~' ? node : node.slice(Math.min(ind.length, indent));
        }).join('\n');
      }
      // The fence pattern consumes the final content newline outside the capture.
      // Keep it when the captured content ends in a blank line.
      if (cap[3] !== undefined && (!text || text.endsWith('\n'))) {
        text += '\n';
      }

      return {
        type: 'code',
        raw: cap[0],
        lang: cap[2] && decodeNumericCharacterReferences(cap[2].trim(), r.inline.anyPunctuation),
        text,
      };
    }
  }

  heading(src: string): Tokens.Heading | undefined {
    const cap = this.rules.block.heading.exec(src);
    if (cap) {
      const ped = this.options.pedantic, ro = this.rules.other;
      let text = ped ? cap[2].trim() : rtrim(cap[2].replace(ro.leadingSpaceTab, ''), ' \t');
      if (text.at(-1) === '#') {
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
    const hr = this.rules.block.hr;
    if (hr === origHr) {
      const line = firstLineOf(src);
      return isHrLine(line, 3) ? { type: 'hr', raw: line } : undefined;
    }
    const cap = hr.exec(src);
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
    const ro = this.rules.other;
    while (dedentedLines.length && isBlankLine(dedentedLines.at(-1)!, this.rules)) dedentedLines.pop();
    if (!dedentedLines.length) return false;
    const lastDedented = dedentedLines.at(-1)!;
    const iq = this.lexer.inlineQueue;
    const toks = lastItem.tokens;
    let lastChild = toks.at(-1);

    const afterOffset = (offset: number, curBf?: BlockFrame[] | null): boolean => {
      if (offset >= dedentedLines.length) return false;

      let remainingStr = !offset && dedentedStr !== undefined ? dedentedStr : dedentedLines.slice(offset).join('\n');
      lastChild = toks.at(-1);
      const prevWasList = lastChild?.type === 'list' ? lastChild as Tokens.List : undefined;
      const startsWithBlank = isBlankLine(dedentedLines[offset], this.rules);
      const hadBlank = offset > 0 && isBlankLine(dedentedLines[offset - 1], this.rules);
      let savedCheckbox: Tokens.Checkbox | undefined, oldRaw = '';

      if (startsWithBlank) {
        this.#finishDef(toks);
        if (toks.length) remainingStr = '\n' + remainingStr;
      } else if (lastChild?.type === 'html' || lastChild?.type === 'code' || lastChild?.type === 'table') {
        toks.pop();
        if (lastChild.type === 'table') {
          let n = (lastChild as Tokens.Table).header.length;
          for (const r of (lastChild as Tokens.Table).rows) n += r.length;
          if ((lastChild as Tokens.Table).header[0]?.tokens && iq[iq.length - n]?.tokens === (lastChild as Tokens.Table).header[0].tokens) {
            iq.length -= n;
          }
        }
        oldRaw = lastChild.raw;
      } else if (isTextToken(lastChild)) {
        let needsRelex = this.rules.block.table === origTable
          ? isTableInterrupt(tailCache.get(lastChild)?.[0] ?? lastLineOf(rtrim(lastChild.raw, '\n')), dedentedLines[offset], ro)
          : (this.options.gfm && !this.options.pedantic && ro.tableDelimiter.test(dedentedLines[offset]));
        for (let i = offset; !needsRelex && i < dedentedLines.length && !isBlankLine(dedentedLines[i], this.rules); i++) {
          needsRelex = setextUnderlineWithTabs.test(dedentedLines[i]);
        }
        if (needsRelex && (!this.#finishDef(toks) || isTextToken(toks.at(-1)))) {
          lastChild = toks.pop() as Tokens.Text | Tokens.Paragraph;
          if (iq.at(-1)?.tokens === lastChild.tokens) iq.pop();
          oldRaw = lastChild.raw;
          if (lastItem.task) {
            if (!toks.length && lastChild.tokens?.[0]?.type === 'checkbox') savedCheckbox = lastChild.tokens[0] as Tokens.Checkbox;
            else if (toks.length === 1 && toks[0].type === 'checkbox') oldRaw = (savedCheckbox = toks.pop() as Tokens.Checkbox).raw + oldRaw;
          }
        }
      }
      if (oldRaw) remainingStr = (oldRaw.endsWith('\n') ? oldRaw : oldRaw + '\n') + remainingStr;

      lastChild = toks.at(-1);
      const prevChild = isTextToken(lastChild) ? lastChild : undefined;
      const prevChildWasParagraph = prevChild?.type === 'paragraph';
      const prevChildTextLen = prevChild?.text.length ?? 0;
      const prevInline = prevChild && iq.at(-1)?.tokens === prevChild.tokens && iq.at(-1)!.src !== prevChild.text ? iq.at(-1) : undefined;
      const prevInlineSrc = prevInline?.src;

      if (prevChildWasParagraph) (prevChild as unknown as Tokens.Text).type = 'text';

      const wasLoose = listToken.loose;
      const oldTokenCount = toks.length;
      const queueStart = iq.length;
      const clipped = !!prevChild && (tailCache.has(prevChild) || !prevChild.raw.endsWith('\n'));
      const finish = () => {
        if (prevChildWasParagraph) (prevChild as unknown as Tokens.Paragraph).type = 'paragraph';
        if (prevChild && toks.at(-1) === prevChild) tailCache.set(prevChild, [lastDedented, 0]);

        if (prevInline && prevChild!.text.length > prevChildTextLen) {
          prevInline.src = prevInlineSrc! + prevChild!.text.slice(prevChildTextLen);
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
            attachCheckbox(lastItem, savedCheckbox, listToken.loose);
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
        }, [remainingStr, toks, clipped, false, this.lexer.state.inBlockquote]);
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
    if (isCont(lt) && this.#canContinue(lt === 'list')) {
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
    if (!(isTextToken(lc) || lc?.type === 'heading')) return false;
    const p = t!.at(-2), td = p?.type === 'def' && !(p as Tokens.Def).title && /^ {0,3}["'(]/.test(lc.raw) ? p as Tokens.Def : undefined;
    if (!td && !/^ {0,3}\[/.test(lc.raw)) return false;
    const raw = td ? rtrim(td.raw, '\n') + '\n' + lc.raw : lc.raw, prev = inFinishDef;
    const hCut = lc.type === 'heading' ? rtrim(raw, '\n').lastIndexOf('\n') : -1;
    inFinishDef = true;
    try {
      const d = this.def(hCut > -1 ? raw.slice(0, hCut) : raw);
      if (!d || (td && d.raw.length < raw.length - lc.raw.length)) return false;
      const iq = this.lexer.inlineQueue;
      if (iq.at(-1)?.tokens === lc.tokens) iq.pop();
      t!.pop();
      if (td) {
        if (defLinks.has(td)) delete this.lexer.tokens.links[td.tag];
        t!.pop();
      }
      this.#lexItem(hCut > -1 ? d.raw : raw, t!, false, lc.type !== 'text');
      if (hCut > -1) {
        inFinishDef = false;
        this.#lexItem(raw.slice(d.raw.length + +(raw[d.raw.length] === '\n')), t!, true, true);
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
    let d = stripDepth + (isBq ? bqShift : 0);
    if (this.#canContinue(!isBq)) {
      let cur: Tokens.Blockquote | Tokens.List = lc, curBq = isBq;
      let aq = allowQuoted;
      let curLine = stripQuoteMarkers(lines[idx], d, r);
      const chain: ([Tokens.Blockquote, number, boolean, boolean] | [Tokens.List, number, Tokens.ListItem, number])[] = [];
      for (;;) {
        const item = curBq ? undefined : (cur as Tokens.List).items.at(-1);
        const child = (curBq ? (cur as Tokens.Blockquote).tokens : item?.tokens)?.at(-1), clt = child?.type;
        const nextBq = clt === 'blockquote';
        if (!isCont(clt) || !this.#canContinue(!nextBq) || ro.blockquoteStart.test(curLine) || interruptsBlockquoteParagraph(curLine, r)) break;
        if (curBq) {
          if (isBlankLine(bqLast(cur as Tokens.Blockquote), r)) break;
          chain.push([cur as Tokens.Blockquote, d, nextBq, aq]);
          if (nextBq) {
            d++;
            curLine = stripQuoteMarkers(curLine, 1, r);
          }
        } else {
          const firstNext = pedNorm(curLine, r, pedantic);
          const ci = computeListItemIndent(item!, pedantic);
          const ln2 = getItemLast(item!, ci, pedantic, r);
          const m2 = makeListMatchers(r, ci, pedantic);
          if (isBlankLine(ln2, r) || endsListItem(firstNext, m2) || (pedantic && !canLazyContinuePedantic(ln2, false, m2, r))) break;
          chain.push([cur as Tokens.List, d, item!, ci]);
          if (nextBq) aq = false;
        }
        cur = child as Tokens.Blockquote | Tokens.List;
        curBq = nextBq;
      }
      let nextIdx = curBq
        ? this.#continueBlockquote(cur as Tokens.Blockquote, lines, idx, d, aq, pull, false, undefined, undefined, minIndent)
        : this.#continueList(cur as Tokens.List, lines, idx, d, minIndent, pull, true);
      if (nextIdx === idx) return idx;
      const offs: number[][] = [];
      let childTd = curBq ? '\n' + joinStrippedLines(lines, idx, nextIdx, d, r, offs) : '';
      for (let k = chain.length; k--;) {
        const [node, dep, v2, v3] = chain[k], cr = joinStrippedLines(lines, idx, nextIdx, dep, r, offs);
        if (node.type === 'list') {
          appendListRaw(node, v2 as Tokens.ListItem, cr, cr, v3 as number);
        } else {
          childTd = appendBq(node, cr, v2 ? childTd : cr, v2 as boolean);
          if (v3 && (nextIdx < lines.length || pull?.(nextIdx))
            && ro.blockquoteStart.test(stripQuoteMarkers(lines[nextIdx], dep, r, offs, nextIdx))) {
            const beforeNext = nextIdx;
            nextIdx = this.#continueBlockquote(node, lines, nextIdx, dep, true, pull);
            if (nextIdx > beforeNext) childTd += '\n' + joinStrippedLines(lines, beforeNext, nextIdx, dep, r, offs);
          }
        }
      }
      lastChildTd = childTd;
      return nextIdx;
    }
    if (bqShift) pull?.(Infinity);
    else if (isBq && ro.blockquoteStart.test(stripQuoteMarkers(lines[idx], stripDepth, r))) return idx;
    const newText = lc.raw + '\n' + joinStrippedLines(lines, idx, bqShift ? lines.length : idx + 1, d, r);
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
    minIndent = Infinity,
  ): number {
    let idx = startIdx;
    const r = this.rules;
    const ro = r.other;
    const st = this.lexer.state;

    while (idx < lines.length || pull?.(idx)) {
      const line = stripQuoteMarkers(lines[idx], stripDepth, r);
      const isQuoted = ro.blockquoteStart.test(line);
      if (isQuoted) {
        if (!allowQuoted) break;
      } else if (!(outer && !idx)) {
        const lastToken = bqToken.tokens.at(-1), lt = lastToken?.type;
        if (!lt || /^(?:code|heading|hr|html|table|space)$/.test(lt)
          || (!outer && (isBlankLine(bqLast(bqToken), r) || interruptsBlockquoteParagraph(line, r, true, minIndent)))) {
          break;
        }
        if (isCont(lt)) {
          const nextIdx = this.#continueChild(bqToken.tokens, lines, idx, stripDepth, allowQuoted, Infinity, pull, 1);
          if (nextIdx === idx) break;
          const cr = joinStrippedLines(lines, idx, nextIdx, stripDepth, r);
          const isChildBq = lt === 'blockquote';
          appendBq(bqToken, cr, isChildBq ? lastChildTd : cr, isChildBq);
          lastChildTd = '';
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
        } else if (inBq || (!outer && ((!allowQuoted && setextUnderlineWithTabs.test(stripped)) || interruptsBlockquoteParagraph(stripped, r, true, minIndent)))) {
          break;
        }
        chunkLines.push(stripped);
        hasTab ||= stripped.includes('\t');
        idx++;
      }

      const hasNl = chunkLines.length > 1;
      const chunkRaw = hasNl ? (pull && !stripDepth ? pull.s(cIdx, idx) : chunkLines.join('\n')) : line;
      let chunkText: string;
      if (!hasTab && isQuoted && ro.blockquoteSetextReplace2 === origBlockquoteSetextReplace2 && ro.blockquoteStart === origBlockquoteStart) {
        chunkText = hasNl ? chunkLines.map(l => l.slice(nextQuoteEnd(l, 0))).join('\n') : line.slice(nextQuoteEnd(line, 0));
      } else {
        // expandBlockquoteTabs needs the marker's column, which is unknown inside a list item
        // or a block quote, where the outermost block quote has already expanded the markers
        chunkText = hasTab && outer && st.top && !st.inBlockquote ? expandBlockquoteTabs(chunkLines, r) : chunkRaw;
        if (hasTab) {
          chunkText = chunkText.replace(
            ro.blockquoteMarkerWhitespace,
            (_: string, marker: string, whitespace: string) => marker + expandTabs(whitespace, marker.length),
          );
        }
        if (hasNl) chunkText = chunkText.replace(ro.blockquoteSetextReplace, '\n    $1');
        chunkText = chunkText.replace(ro.blockquoteSetextReplace2, '');
      }
      appendBq(bqToken, chunkRaw, chunkText, false);
      const outerTop = st.top, outerInBq = st.inBlockquote, toks = bqToken.tokens, lastTok = toks.at(-1);
      const resumeBq = (fs: BlockFrame[]) => finishCont(
        runBqState(st, outerTop, outerInBq, () => this.#continueBlockquote(bqToken, lines, idx, stripDepth, allowQuoted, pull, outer, fs, onDone)),
        fs,
        onDone,
      );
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
            }, [remText, toks, clipped, true, true]);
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
    const itemIndent = computeListItemIndent(lastItem, pedantic);
    const matchers = makeListMatchers(r, itemIndent, pedantic);

    let idx = startIdx, rawLine = '', nextLine = '', noTabs = '', lead = -1;
    const read = () => {
      if (!(idx < lines.length || pull?.(idx))) return false;
      rawLine = stripQuoteMarkers(lines[idx], stripDepth, r);
      if ((lazyOnly || stripDepth) && (ro.blockquoteStart.test(rawLine) ? lazyOnly : interruptsBlockquoteParagraph(rawLine, r))) return false;
      nextLine = pedNorm(rawLine, r, pedantic);
      if (endsListItem(nextLine, matchers)) return false;
      noTabs = pedantic ? nextLine : expandLeadingTabs(rawLine, r);
      lead = noTabs.search(ro.nonSpaceChar);
      return true;
    };
    const onCont = bf
      ? (fs: BlockFrame[]) => finishCont(this.#continueList(listToken, lines, idx, stripDepth, minParentIndent, pull, lazyOnly, fs, onDone), fs, onDone)
      : undefined;

    while (read()) {
      const firstIsIndentedOrBlank = lead >= itemIndent || isBlankLine(nextLine, r);

      if (!lazyOnly && minParentIndent < Infinity
        && (rawLine[0] === ' ' || rawLine[0] === '\t')
        && (firstIsIndentedOrBlank || lead >= minParentIndent)) {
        break;
      }

      const line = getItemLast(lastItem, itemIndent, pedantic, r);
      const blankLine = isBlankLine(line, r);

      if (!lazyOnly && firstIsIndentedOrBlank) {
        const cIdx = idx;
        const consumedRawLines: string[] = [];
        const dedentedLines: string[] = [];
        let pedLine = line, pedBlank = blankLine;
        do {
          const isBlank = isBlankLine(nextLine, r);
          if (isBlank || lead >= itemIndent) {
            dedentedLines.push(noTabs.slice(itemIndent));
          } else if (pedantic && canLazyContinuePedantic(pedLine, pedBlank, matchers, r)) {
            dedentedLines.push(nextLine);
          } else break;
          pedLine = noTabs.slice(itemIndent);
          pedBlank = isBlank;
          consumedRawLines.push(rawLine);
          idx++;
        } while (read());

        const dedentedStr = trimTrailingBlankLines(dedentedLines.join('\n'));
        appendListRaw(listToken, lastItem, trimTrailingBlankLines(pull && !stripDepth ? pull.s(cIdx, idx) : consumedRawLines.join('\n')), dedentedStr, itemIndent, consumedRawLines.at(-1)!);
        if (this.#appendDedentedLinesToItem(listToken, lastItem, dedentedLines, bf, onCont, dedentedStr)) return -1;
        continue;
      }

      const lastChild = lastItem.tokens.at(-1), tail = !pedantic ? tailTokens(lastItem.tokens, r)?.at(-1) : undefined;
      if (!lastChild || blankLine || (pedantic
        ? (!isTextToken(lastChild) && !canLazyContinuePedantic(line, false, matchers, r))
        : !(isTextToken(tail) || tail?.type === 'def'))) break;

      if (isCont(lastChild.type)) {
        const nextIdx = this.#continueChild(lastItem.tokens, lines, idx, stripDepth, false, lazyOnly ? Infinity : Math.min(itemIndent, minParentIndent), pull);
        if (nextIdx === idx) break;
        const consumedRaw = joinStrippedLines(lines, idx, nextIdx, stripDepth, r);
        appendListRaw(listToken, lastItem, consumedRaw, consumedRaw, itemIndent);
        idx = nextIdx;
        continue;
      }

      if (lastChild.type === 'def' && !pedantic) {
        idx++;
        appendListRaw(listToken, lastItem, rawLine, nextLine, itemIndent);
        if (this.#appendDedentedLinesToItem(listToken, lastItem, [nextLine], bf, onCont, nextLine)) return -1;
        continue;
      }

      if (!isTextToken(lastChild)) break;

      let addedRaw = '', addedText = '', addedRawText = '', lastRt = '';

      do {
        if (lead === -1 || (!lazyOnly && lead >= itemIndent) || lead >= minParentIndent) break;
        const isSetext = !pedantic && setextUnderlineWithTabs.test(nextLine) && r.block.lheading.test('a\n' + nextLine);
        const st = isSetext ? noTabs.trimStart() : '';
        const sep = addedRaw ? '\n' : '';
        addedRaw += sep + rawLine;
        addedRawText += sep + (lastRt = isSetext ? '    ' + st : nextLine);
        addedText += sep + (lazyOnly && lead >= itemIndent ? nextLine.replace(ro.leadingSpaceTab, '') : isSetext ? st : (!pedantic && lead >= 4 ? nextLine.replace(ro.codeRemoveIndent, '') : nextLine));
        idx++;
      } while (read());

      if (!addedRaw) break;
      const li = this.lexer.inlineQueue.at(-1);
      lastChild.raw += (!tailCache.has(lastChild) && lastChild.raw.endsWith('\n') ? '' : '\n') + addedRawText;
      if (li && li.tokens === lastChild.tokens) li.src += '\n' + addedText;
      lastChild.text += '\n' + addedText;
      tailCache.set(lastChild, [lastRt, 0]);
      appendListRaw(listToken, lastItem, addedRaw, addedText, itemIndent);
    }

    return idx;
  }

  blockquote(src: string): Tokens.Blockquote | undefined {
    const bf = takeDefer(this.lexer), r = this.rules;
    let lines: string[] = [], pull: LinePuller | undefined;
    if (r.block.blockquote === origBlockquote && r.other.blockquoteStart === origBlockquoteStart) {
      if (!origBlockquoteStart.test(src)) return;
      let canLazy = false;
      pull = makePuller(src, lines, (ln, hasNl) => {
        const qe = nextQuoteEnd(ln, 0);
        if (qe > 0) {
          canLazy = qe < ln.length && (!!lines.length || !ln.startsWith('    ', qe)) && !isBlankLine(ln.slice(qe), r);
          return false;
        }
        return !canLazy || interruptsBlockquoteParagraph(ln, r, hasNl);
      });
    } else {
      const cap = r.block.blockquote.exec(src);
      if (!cap) return;
      lines = rtrim(cap[0], '\n').split('\n');
    }

    const bqToken: Tokens.Blockquote = { type: 'blockquote', raw: '', tokens: [], text: '' }, done = () => this.#finishDef(bqToken.tokens);
    finishCont(this.#continueBlockquote(bqToken, lines, 0, 0, true, pull, true, bf, done), null, done);
    return bqToken;
  }

  list(src: string): Tokens.List | undefined {
    const bf = takeDefer(this.lexer), r = this.rules;
    const ro = r.other;
    const pedantic = !!this.options.pedantic;
    let cap = (r.block.list === origList ? listBulletPrefix : r.block.list).exec(src);
    if (cap) {
      if (!pedantic && (isTextToken(this.lexer.state.lastToken) || this.lexer.state.lastToken?.type === 'def') && !ro.listInterruptsParagraph.test(src)) {
        return;
      }

      const listSrc = src;
      let bull = (cap[1] ?? cap[0]).trim();

      const list: Tokens.List = {
        type: 'list',
        raw: '',
        ordered: bull.length > 1,
        start: bull.length > 1 ? +bull.slice(0, -1) : '',
        loose: false,
        items: [],
      };

      bull = bull.length > 1 ? `\\d{1,9}\\${bull.slice(-1)}` : (pedantic ? '[*+-]' : `\\${bull}`);

      const itemRegex = ro.listItemRegex(bull);
      const iq = this.lexer.inlineQueue;
      const queueStarts: number[] = [];
      let nextLex = 0;
      const flushItems = () => {
        for (; nextLex < list.items.length; nextLex++) {
          const it = list.items[nextLex];
          queueStarts[nextLex] = iq.length;
          it.tokens = this.#lexItem(it.text, it.tokens);
        }
      };
      const deferItems = (curBf: BlockFrame[], to: number, qAll?: boolean) => {
        for (let i = to; i >= nextLex; i--) {
          const it = list.items[i];
          curBf.push([it.text, it.tokens, false, false, this.lexer.state.inBlockquote]);
          if (qAll || it.task) curBf.push(() => { queueStarts[i] = iq.length; });
        }
      };
      let endsWithBlankLine = false, lastLazy = false, mIndent = -1;
      let cachedMatchers: ListMatchers;
      const finishItem = (item: Tokens.ListItem, itemStart: number, itemContents: string, isLazy: boolean) => {
        item.raw = listSrc.slice(itemStart, listSrc.length - src.length);
        if (!list.loose) {
          if (endsWithBlankLine) list.loose = true;
          else endsWithBlankLine = item.raw.includes('\n') && ro.doubleBlankLine.test(item.raw);
        }
        item.task = !!this.options.gfm && ro.listIsTask.test(itemContents);
        if (!(lastLazy = isLazy)) {
          item.text = itemContents;
          queueStarts.push(-1);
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

          const line = pedantic
            ? expandTabs(firstLineOf(cap[2]), cap[1].length)
            : expandLeadingTabs(firstLineOf(cap[2]), r, cap[1].length);
          let lastBlank = isBlankLine(line, r);

          let indent = pedantic ? 2 : cap[1].length + 1;
          if (pedantic) {
            itemContents = line.trimStart();
          } else if (!lastBlank) {
            indent = line.search(ro.nonSpaceChar);
            indent = indent > 4 ? 1 : indent;
            itemContents = line.slice(indent);
            indent += cap[1].length;
          }

          const item: Tokens.ListItem = { type: 'list_item', raw: '', task: false, loose: false, text: '', tokens: [] };
          let isLazy = false, pedLine = line, nextLine: string;
          if (lastBlank && isBlankLine(nextLine = firstLineOf(src), r)) {
            src = src.slice(nextLine.length + 1);
          } else if (src) {
            if (indent !== mIndent) cachedMatchers = makeListMatchers(r, mIndent = indent, pedantic);
            while (src) {
              const rawLine = firstLineOf(src);
              const nl = pedNorm(rawLine, r, pedantic);
              if (endsListItem(nl, cachedMatchers!)) break;
              const noTabs = pedantic ? nl : expandLeadingTabs(rawLine, r);
              const isBlank = isBlankLine(nl, r), lead = noTabs.search(ro.nonSpaceChar);
              let out: string;
              if (isBlank || lead >= indent) {
                out = noTabs.slice(indent);
              } else if (pedantic) {
                if (!canLazyContinuePedantic(pedLine, lastBlank, cachedMatchers!, r)) break;
                out = nl;
              } else {
                if (lastBlank) break;
                item.text = itemContents;
                tailCache.set(item, ['x', indent]);
                list.items.push(item);
                const runCont = (fs: BlockFrame[] | null) => {
                  const lines: string[] = [], pull = makePuller(src, lines);
                  const afterCont = (n: number, fs2: BlockFrame[] | null) => {
                    src = src.slice(pull.o[n]);
                    this.#finishDef(item.tokens);
                    if (fs2) {
                      finishItem(item, itemStart, itemContents, true);
                      runItems(fs2);
                    }
                  };
                  finishCont(this.#continueList(list, lines, 0, 0, Infinity, pull, false, fs, afterCont), fs, afterCont);
                };
                queueStarts.push(-1);
                if (curBf) {
                  curBf.push(runCont);
                  deferItems(curBf, list.items.length - 1, true);
                  nextLex = list.items.length;
                  return;
                }
                flushItems();
                isLazy = true;
                runCont(null);
                break;
              }
              pedLine = noTabs.slice(indent);
              lastBlank = isBlank;
              itemContents += '\n' + out;
              src = src.slice(rawLine.length + 1);
            }
          }

          finishItem(item, itemStart, itemContents, isLazy);
        }

        const lastItem = list.items.at(-1);
        if (!lastItem) return;
        list.raw = trimTrailingBlankLines(listSrc.slice(0, listSrc.length - src.length));
        lastItem.raw = trimTrailingBlankLines(lastItem.raw);
        lastItem.text = trimTrailingBlankLines(lastItem.text);

        const finalize = () => {
          list.loose ||= list.items.some(it => hasLooseSpace(it.tokens, 0, ro.anyLine));
          const leaf = tailTokens(lastItem.tokens, undefined, lastLazy ? undefined : 'list')?.at(-1);
          if (isTextToken(leaf) && leaf.tokens) trimInline.add(leaf.tokens);
          for (let i = list.items.length, qEnd = iq.length; i--;) {
            const item = list.items[i], qs = queueStarts[i];
            if (item.task) {
              if (isTextToken(item.tokens[0])) {
                item.text = item.text.replace(ro.listReplaceTask, '');
                stripTaskPrefix(item.tokens[0], iq, qs, ro.listReplaceTask, qEnd);
                const taskRaw = ro.listTaskCheckbox.exec(item.raw);
                if (taskRaw) attachCheckbox(item, { type: 'checkbox', raw: taskRaw[0] + ' ', checked: item.checked = taskRaw[0] !== '[ ]' }, list.loose);
              } else item.task = false;
            }
            if (qs >= 0) qEnd = qs;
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
      if (list.items.length) return list;
    }
  }

  html(src: string): Tokens.HTML | undefined {
    const lt = this.lexer?.state.lastToken;
    // an html block of type 7 cannot interrupt a paragraph, so a lazy
    // continuation line that starts one continues the paragraph instead
    if ((isTextToken(lt) || (!this.options.pedantic && lt?.type === 'def')) && !this.rules.other.htmlBeginRegex(4).test(src)) {
      return;
    }
    const cap = this.rules.block.html.exec(src);
    if (cap) {
      const raw = trimTrailingBlankLines(cap[0], 1);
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
        let s = ((gfmStock ? origBlockNormal.paragraph : r.block.paragraph).exec(raw)?.[0] ?? '').split(ro.blockquoteSetextReplace, 1)[0];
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
      const [, tag, href, title] = cap;
      if (href[0] !== '<' && findClosingBracket(href) !== -1) return;
      return {
        type: 'def',
        tag: normalizeLabel(tag),
        raw,
        href: decodeNumericCharacterReferences(href.replace(ro.hrefBrackets, '$1'), ap),
        title: title && decodeNumericCharacterReferences(title.slice(1, -1), ap),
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
      const tok: Tokens.Heading = {
        type: 'heading',
        raw: rtrim(cap[0], '\n'),
        depth: cap[2][0] === '=' ? 1 : 2,
        text,
        tokens: this.lexer.inline(text),
      };
      if (activeDefer[2] === src) { activeDefer[2] = tok; activeDefer[3] = tok.raw; }
      return tok;
    }
  }

  paragraph(src: string): Tokens.Paragraph | undefined {
    const cap = this.rules.block.paragraph.exec(src);
    if (cap) {
      const text = cap[1].endsWith('\n') ? cap[1].slice(0, -1) : cap[1];
      const tok: Tokens.Paragraph = {
        type: 'paragraph',
        raw: cap[0],
        text,
        tokens: this.lexer.inline(text),
      };
      if (activeDefer[2] === src) { activeDefer[2] = tok; activeDefer[3] = tok.raw; }
      return tok;
    }
  }

  text(src: string): Tokens.Text | undefined {
    const cap = this.rules.block.text.exec(src);
    if (cap) {
      const ro = this.rules.other;
      let raw = cap[0], text = raw;
      // Indented code cannot interrupt the text, so indented lines continue it
      // up to the next blank line
      const continuation = raw.length < src.length && ro.textIndentedContinuation.exec(src.slice(raw.length));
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
      st.inLink = st.inLink !== (st.inLink ? ro.endATag : ro.startATag).test(t);
      st.inRawBlock = st.inRawBlock !== (st.inRawBlock ? ro.endPreScriptTag : ro.startPreScriptTag).test(t);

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
    const pedantic = !!this.options.pedantic;
    const cap = execMaskedLink(src, (this.lexer as unknown as LexWithInt)?.[LEX_INT]?.h, r, pedantic);
    if (cap) {
      let href = cap[2], title = !pedantic && cap[3] ? cap[3].slice(1, -1) : '';
      if (!pedantic && cap[2][0] === '<') {
        if (cap[2].at(-1) !== '>' || !((cap[2].length - rtrim(cap[2].slice(0, -1), '\\').length) & 1)) return;
      } else {
        const lastParenIndex = findClosingBracket(cap[2]);
        if (lastParenIndex === -2) return;
        if (lastParenIndex > -1) {
          href = cap[2].slice(0, lastParenIndex);
          cap[0] = cap[0].slice(0, 4 + +(first === 33) + cap[1].length + lastParenIndex).trim();
          title = '';
        }
      }
      if (!((cap[0].length - rtrim(cap[0].slice(0, -1), '\\').length) & 1)) return;
      if (pedantic) {
        const link = r.other.pedanticHrefTitle.exec(href);
        if (link) [, href, , title] = link;
        href = href.trim();
      }

      if (href[0] === '<') href = href.slice(1, pedantic && cap[2].trim().at(-1) !== '>' ? undefined : -1);
      return this.#outputLink(cap, {
        href: decodeNumericCharacterReferences(href, r.inline.anyPunctuation),
        title: decodeNumericCharacterReferences(title, r.inline.anyPunctuation),
      });
    }
  }

  reflink(src: string, links: Links): Tokens.Link | Tokens.Image | Tokens.Text | undefined {
    const first = src.charCodeAt(0);
    if (first !== 91 && first !== 33) return; // [ or !
    const r = this.rules, cap = execMaskedLink(src, (this.lexer as unknown as LexWithInt)?.[LEX_INT]?.h, r, !!this.options.pedantic, true);
    if (!cap) return;
    const label = normalizeLabel(cap[2] || cap[1]);
    return Object.hasOwn(links, label)
      ? this.#outputLink(cap, links[label])
      : { type: 'text', raw: cap[0][0], text: cap[0][0] };
  }

  #outputLink(cap: string[], link: Pick<Tokens.Link, 'href' | 'title'>): Tokens.Link | Tokens.Image | undefined {
    const text = scanLinkSpans(cap[1], this.rules.inline, 2, !this.options.pedantic);
    const isImage = cap[0].charCodeAt(0) === 33, st = this.lexer.state, li = (this.lexer as unknown as LexWithInt)?.[LEX_INT];
    const oIn = st.inLink, oEm = st.linkEmitted, oRaw = st.inRawBlock, oB = li?.b;
    st.inLink = true;
    st.linkEmitted = false;
    if (li) li.b = !this.options.pedantic;
    let tokens: Token[], hasLink: boolean;
    try {
      tokens = this.lexer.inlineTokens(text);
      hasLink = st.linkEmitted;
    } finally {
      st.linkEmitted = oEm;
      st.inLink = oIn;
      if (li) li.b = !!oB;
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
    const isDel = ch === '~', rem = runLength % 3, lx = this.lexer;
    let ev: number[], k = 0, baseOff = lLength;
    if (lx?.state && srcStart >= 0 && (!isDel || lLength <= 2)
      && origInlineSets.some(s => endReg === s[isDel ? 'delRDelim' : ch === '*' ? 'emStrongRDelimAst' : 'emStrongRDelimUnd'])) {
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
      const sk = entry[2];
      if (sk) {
        sk.lastIndex = windowStart;
        scanStart += sk.exec(maskedSrc)?.[0].length ?? 0;
      }
      const nEv = ev.length >> 2;
      for (let hi = nEv; k < hi;) {
        const mid = (k + hi) >>> 1;
        if (ev[mid << 2] < scanStart) k = mid + 1; else hi = mid;
      }
      const getMc = (cid: number) => {
        let arr = entry![1][cid];
        if (!arr) {
          const skipMod = 3 - (cid >> 1);
          arr = entry![1][cid] = new Int32Array(nEv + 1);
          for (let i = nEv, mc = 0; i--;) {
            const o = i << 2, rLen = ev[o + 2], kind = ev[o + 3];
            if (!isDel || rLen === cid + 1) {
              if (!kind) mc = Math.max(0, mc - rLen);
              else if (rLen % 3 !== skipMod || (kind < 2 && !(cid & 1))) mc += rLen;
            }
            arr[i] = mc;
          }
        }
        return arr[k];
      };
      const maxClose = getMc(isDel ? lLength - 1 : (rem ? (rem << 1) | +openerCanClose : 0));
      if (lLength > maxClose) {
        if (!isDel) setDelimSkip((lx as unknown as LexWithInt)?.[LEX_INT], maskedSrc, srcStart, src, lLength - (this.options.pedantic ? getMc(0) : maxClose));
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
      else if ((evKind === 2 || openerCanClose) && rem && !((runLength + rLength) % 3)) {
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
          if (!raw) return;
          const d = isDel ? lLength : (Math.min(lLength, used) & 1 ? 1 : 2);
          const text = raw.slice(d, -d);
          const tokens: Token[] = activeInlineDefer[0] === lx && text.length < src.length ? (activeInlineDefer[1] = [text, []])[1] : lx.inlineTokens(text);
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
    const nextChar = match[1] || match[3] || '', after = nextChar || match[2] || match[4] || '';
    const srcStart = maskedSrc.length - src.length;
    const lLength = match[0].length - after.length;
    const li = (this.lexer as unknown as LexWithInt)?.[LEX_INT], pedantic = !!this.options.pedantic;
    if (!after) { setDelimSkip(li, maskedSrc, srcStart, src, lLength); return; }

    const midRun = prevChar.charCodeAt(0) === first;
    let runStart = srcStart;
    if (!pedantic) while (runStart > 0 && maskedSrc.charCodeAt(runStart - 1) === first) runStart--;
    const runPrevChar = lastCodePoint(maskedSrc, runStart);
    const runPrevPunct = isPunct(runPrevChar, ri);
    const prevPunct = runStart < srcStart ? (prevChar = runPrevChar, runPrevPunct) : isPunct(prevChar, ri);
    if ((match[4] && this.rules.other.unicodeAlphaNumeric.test(prevChar)) || (nextChar && prevChar && !prevPunct)) {
      if (pedantic ? first === 95 : runPrevChar === prevChar) setDelimSkip(li, maskedSrc, srcStart, src, lLength);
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
      if (text[0] === ' ' && text.at(-1) === ' ' && ro.nonSpaceChar.test(text)) {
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
    const cap = ((this.lexer as unknown as LexWithInt)?.[LEX_INT]?.b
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
    while (match[0].charCodeAt(lLength) === 126) lLength++;
    return this.#delimSpan(src, maskedSrc, lLength, ri.delRDelim) as Tokens.Del | undefined;
  }

  autolink(src: string): Tokens.Link | undefined {
    if (src.charCodeAt(0) !== 60) return; // <
    const cap = this.rules.inline.autolink.exec(src);
    if (cap) return { type: 'link', raw: cap[0], text: cap[1], href: cap[2] === '@' ? 'mailto:' + cap[1] : cap[1], autolink: true, tokens: [{ type: 'text', raw: cap[1], text: cap[1] }] };
  }

  url(src: string): Tokens.Link | undefined {
    const ri = this.rules.inline, li = (this.lexer as unknown as LexWithInt)?.[LEX_INT], bw = li?.u;
    if (li) li.u = false;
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
    let text = cap[0], href: string;
    if (cap[2] === '@') {
      text = src.slice(0, text.length);
      href = 'mailto:' + text;
    } else {
      const bp = ri._backpedal;
      if (bp === origBackpedal || '' + bp === '' + origBackpedal) text = backpedalUrl(text);
      else for (let prev; prev !== text; text = bp.exec(prev = text)?.[0] ?? '');
      if (!text) return;
      href = cap[1] === 'www.' ? 'http://' + text : text;
    }
    return { type: 'link', raw: text, text, href, autolink: true, tokens: [{ type: 'text', raw: text, text }] };
  }

  inlineText(src: string): Tokens.Text | undefined {
    const cap = this.rules.inline.text.exec(src);
    if (cap) {
      const escaped = this.lexer.state.inRawBlock, raw = cap[0];
      return { type: 'text', raw, text: escaped ? raw : decodeNumericCharacterReferences(raw), escaped };
    }
  }
}

export const origTok = snapProto(_Tokenizer.prototype);
