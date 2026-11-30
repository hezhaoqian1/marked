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
  scanDelimClose,
  scanLinkSpans,
  setEmSkip,
} from './helpers.ts';
import {
  origBackpedal,
  origBlockquote,
  origBlockquoteSetextReplace2,
  origBlockquoteStart,
  origHr,
  origHrRegex,
  origList,
  origPedanticLink,
  origTable,
} from './rules.ts';
import type { Rules } from './rules.ts';
import type { _Lexer } from './Lexer.ts';
import type { Links, Tokens, Token } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

const PED_LINE_BREAK_RE = /[\n\r\u2028\u2029]/g;
const BQ_STRIP_ONE = /^ {0,3}> ?/;
const BQ_STRIP_Y = / {0,3}>[ \t]?/y;
const TBL_L2 = / {0,3}[|:-]/y;
const hasTableL2 = (s: string, i = 0) => {
  TBL_L2.lastIndex = i;
  return TBL_L2.test(s);
};
const tailCache = new WeakMap<object, [string, number]>();
let pedLabelOpen: RegExp | undefined;

type LinePuller = (index: number) => boolean;

function makeAutolink(raw: string, text: string, href: string): Tokens.Link {
  return { type: 'link', raw, text, href, autolink: true, tokens: [{ type: 'text', raw: text, text }] };
}

function hasLine(lines: string[], idx: number, pull?: LinePuller): boolean {
  return idx < lines.length || !!pull?.(idx);
}

function outputLink(cap: string[], link: Pick<Tokens.Link, 'href' | 'title'>, raw: string, lexer: _Lexer, rules: Rules): Tokens.Link | Tokens.Image | undefined {
  const text = scanLinkSpans(cap[1], rules.inline, 2, !lexer.options.pedantic);
  const isImage = cap[0].charCodeAt(0) === 33, st = lexer.state;
  const oIn = st.inLink, oEm = st.linkEmitted, oRaw = st.inRawBlock;
  st.inLink = true;
  st.linkEmitted = false;
  const tokens = lexer.inlineTokens(text);
  const hasLink = st.linkEmitted;
  st.linkEmitted = oEm;
  st.inLink = oIn;
  if (!isImage) {
    // CommonMark: "Links may not contain other links, at any level of nesting."
    if (hasLink) {
      st.inRawBlock = oRaw;
      return;
    }
    st.linkEmitted = true;
  }
  return { type: isImage ? 'image' : 'link', raw, href: link.href, title: link.title || null, text, tokens };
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
  const ri = rules.inline;
  let mSrc = preMasked ?? src, masked = !!preMasked;
  if (!preMasked) {
    const hm = st._h;
    if (hm?.[2] === src) {
      if (hm[1]) {
        mSrc = hm[1].slice(hm[0].length - src.length);
        masked = true;
      }
    } else if ((mSrc = scanLinkSpans(src, ri, 0, !pedantic)) !== src) {
      masked = true;
    }
  }
  const mRef = isRef ? ri.reflink.exec(mSrc) : null;
  const cap = mRef || (isRef ? ri.nolink.exec(mSrc) : ri.link.exec(mSrc));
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
      if (i < end - 2 && url.charCodeAt(i) === 38) end = i;
      else { end--; if (i < end - 1) break; }
    } else break;
  }
  return end === url.length ? url : url.slice(0, end);
}

const listBulletPrefix = /^ {0,3}(?:[*+-]|\d{1,9}[.)])/;
const setextUnderlineWithTabs = /^ {0,3}(?:=+|-+)[ \t]*$/;
const leadingUpToThreeSpaces = /^ {0,3}/;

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

function joinLines(a: string, b: string): string {
  return a ? `${a}\n${b}` : b;
}

/**
 * Linear-time (O(1) fail on non-HR endings) equivalent of
 * `/^ {0,maxSpaces}((?:-[ \t]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})(?:\n+|$)/`.
 */
function isHrLine(str: string, maxSpaces: number): boolean {
  const end = rtrim(rtrim(str, '\n'), ' \t').length;
  if (end < 3) return false;
  const hr = str.charCodeAt(end - 1);
  if (hr !== 45 && hr !== 95 && hr !== 42) return false;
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

function appendListRaw(listToken: Tokens.List, lastItem: Tokens.ListItem, rawStr: string, textStr = rawStr, itemIndent = 0): void {
  lastItem.raw += '\n' + rawStr;
  lastItem.text += '\n' + textStr;
  listToken.raw += '\n' + rawStr;
  tailCache.set(lastItem, [lastLineOf(rawStr), itemIndent || (tailCache.get(lastItem)?.[1] ?? 0)]);
}

function expandLeadingTabs(line: string, rules: Rules, indent = 0): string {
  return line.includes('\t') ? line.replace(rules.other.leadingSpaceTab, ws => expandTabs(ws, indent)) : line;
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

function lazyLinePair(pedantic: boolean, nl: string, noTabs: string, li: number, r: Rules, stripAll?: boolean): [string, string] {
  const isSetext = !pedantic && setextUnderlineWithTabs.test(nl) && r.block.lheading.test('a\n' + nl);
  const st = isSetext ? noTabs.replace(leadingUpToThreeSpaces, '') : '';
  return [
    isSetext ? '    ' + st : nl,
    stripAll ? nl.replace(r.other.leadingSpaceTab, '') : isSetext ? st : (!pedantic && li >= 4 ? nl.replace(r.other.codeRemoveIndent, '') : nl),
  ];
}

/**
 * Strip up to `depth` leading ` {0,3}>[ \t]?` blockquote markers from a single line.
 * O(1) zero-allocation fast path when `line` does not start with a quote marker.
 */
function stripQuoteMarkers(line: string, depth: number, rules: Rules): string {
  if (depth <= 0) return line;
  if (rules.other.blockquoteSetextReplace2 !== origBlockquoteSetextReplace2) {
    let result = line, next;
    while (depth-- > 0 && (next = result.replace(rules.other.blockquoteSetextReplace2, '')) !== result) result = next;
    return result;
  }
  let pos = 0, m;
  while (depth-- > 0 && ((BQ_STRIP_Y.lastIndex = pos), (m = BQ_STRIP_Y.exec(line)))) pos += m[0].length;
  return pos ? line.slice(pos) : line;
}

function joinStrippedLines(lines: string[], start: number, end: number, stripDepth: number, rules: Rules): string {
  const slice = lines.slice(start, end);
  return (stripDepth > 0 ? slice.map(l => stripQuoteMarkers(l, stripDepth, rules)) : slice).join('\n');
}

function isBlankLine(line: string, rules: Rules): boolean {
  return rules.other.blankLine.test(line);
}

/**
 * Single-line equivalent of the `blockquoteParagraph` interruption lookahead in `rules.ts`.
 * 4+ leading spaces remain allowed as lazy paragraph continuation (CommonMark Ex. 238).
 */
function interruptsBlockquoteParagraph(line: string, rules: Rules, useFastBlockHr: boolean, hasNewline = true): boolean {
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
        : ((c === 95 || c === 42 || c === 45) && (useFastBlockHr ? isHrLine(line, 3) : rules.block.hr.test(line)))
      || ((c === 42 || c === 45 || c === 43 || (c >= 48 && c <= 57)) && ro.blockquoteListItemStart.test(line));
}

function computeListItemIndent(itemFirstRawLine: string, pedantic: boolean, rules: Rules): number {
  const bullMatch = pedantic ? null : listBulletPrefix.exec(itemFirstRawLine);
  if (!bullMatch) return 2;
  const bulletIndent = bullMatch[0].length;
  const expanded = expandLeadingTabs(itemFirstRawLine.slice(bulletIndent), rules, bulletIndent);
  if (isBlankLine(expanded, rules)) return bulletIndent + 1;
  const ci = expanded.search(rules.other.nonSpaceChar);
  return bulletIndent + (ci > 4 ? 1 : ci);
}

type ListMatchers = [
  RegExp, // fencesBegin
  RegExp, // headingBegin
  RegExp, // htmlBegin
  RegExp, // blockquoteBegin
  RegExp, // nextBullet
  RegExp, // hrRegex
  number, // hrMaxSpaces
  boolean, // useFastHr
  boolean, // useFastBlockHr
];

function makeListMatchers(rules: Rules, indent: number, pedantic: boolean): ListMatchers {
  const ro = rules.other;
  return [
    ro.fencesBeginRegex(indent),
    (pedantic ? ro.pedanticHeadingBeginRegex : ro.headingBeginRegex)(indent),
    ro.htmlBeginRegex(indent),
    ro.blockquoteBeginRegex(indent),
    ro.nextBulletRegex(indent),
    ro.hrRegex(indent),
    Math.max(0, Math.min(3, indent - 1)),
    ro.hrRegex === origHrRegex,
    rules.block.hr === origHr,
  ];
}

function endsListItem(line: string, m: ListMatchers, includeBlockquoteAndBullet: boolean): boolean {
  return (includeBlockquoteAndBullet && (m[4].test(line) || m[3].test(line)))
    || m[0].test(line)
    || m[1].test(line)
    || m[2].test(line)
    || (m[7] ? isHrLine(line, m[6]) : m[5].test(line));
}

function canLazyTokens(tokens: Token[], r: Rules): boolean {
  let toks = tokens;
  for (;;) {
    const last = toks.at(-1);
    if (!last) return false;
    if (last.type === 'blockquote') {
      const bq = last as Tokens.Blockquote;
      if (isBlankLine(tailCache.get(bq)?.[0] ?? lastLineOf(bq.text), r)) return false;
      toks = bq.tokens;
    } else if (last.type === 'list') {
      const sub = (last as Tokens.List).items.at(-1);
      if (!sub) return false;
      toks = sub.tokens;
    } else return isTextToken(last) || last.type === 'def';
  }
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

function isBqLineInterrupted(line: string, stripDepth: number, rules: Rules, useFastBlockHr: boolean, lazyOnly?: boolean): boolean {
  const bq = rules.other.blockquoteStart.test(line);
  return lazyOnly ? bq || interruptsBlockquoteParagraph(line, rules, useFastBlockHr) : stripDepth > 0 && !bq && interruptsBlockquoteParagraph(line, rules, useFastBlockHr);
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
    const cap = this.rules.block.hr.exec(src);
    if (cap) {
      return {
        type: 'hr',
        raw: rtrim(cap[0], '\n'),
      };
    }
  }

  #lexItem(src: string, toks: Token[], clipped = false): Token[] {
    const st = this.lexer.state, top = st.top;
    st.top = false;
    try { return this.lexer.blockTokens(src, toks, clipped); } finally { st.top = top; }
  }

  #appendDedentedLinesToItem(
    listToken: Tokens.List | null,
    lastItem: Tokens.ListItem,
    dedentedLines: string[],
  ): void {
    const ro = this.rules.other;
    while (dedentedLines.length && isBlankLine(dedentedLines.at(-1)!, this.rules)) dedentedLines.pop();
    if (!dedentedLines.length) return;
    const iq = this.lexer.inlineQueue;
    const toks = lastItem.tokens;
    let offset = 0;
    let lastChild = toks.at(-1);

    if (lastChild?.type === 'blockquote' && this.#canContinue()) {
      offset = this.#continueBlockquote(lastChild as Tokens.Blockquote, dedentedLines, 0, 0, true);
    } else if (lastChild?.type === 'list' && this.#canContinue(true)) {
      offset = this.#continueList(lastChild as Tokens.List, dedentedLines, 0, 0);
    }

    if (offset >= dedentedLines.length) return;

    const firstRemaining = dedentedLines[offset];
    let remainingStr = dedentedLines.slice(offset).join('\n');
    lastChild = toks.at(-1);
    const prevWasList = lastChild?.type === 'list' ? lastChild as Tokens.List : undefined;
    const startsWithBlank = isBlankLine(firstRemaining, this.rules);
    const hadBlank = offset > 0 && isBlankLine(dedentedLines[offset - 1], this.rules);
    let savedCheckbox: Tokens.Checkbox | undefined;
    const prependRaw = (r: string) => (r.endsWith('\n') ? r : r + '\n') + remainingStr;

    if (!startsWithBlank && (lastChild?.type === 'html' || lastChild?.type === 'code' || lastChild?.type === 'table')) {
      const oldChild = toks.pop()!;
      if (oldChild.type === 'table') {
        const t = oldChild as Tokens.Table, cells = new Set<Token[]>();
        for (const r of [t.header, ...t.rows]) for (const c of r) cells.add(c.tokens);
        while (iq.length && cells.has(iq.at(-1)!.tokens)) iq.pop();
      }
      remainingStr = prependRaw(oldChild.raw);
    } else if (!startsWithBlank && isTextToken(lastChild)) {
      const tb = this.rules.block.table;
      let needsRelex = !!(this.options.gfm && !this.options.pedantic && tb !== origTable && ro.tableDelimiter.test(firstRemaining));
      if (!needsRelex && tb === origTable && hasTableL2(firstRemaining)) {
        const ll = tailCache.get(lastChild)?.[0] ?? lastLineOf(rtrim(lastChild.raw, '\n'));
        const h = !/^(?: {4}| {0,3}\t)/.test(ll) && ro.tableHeader.exec(ll + '\n' + firstRemaining);
        needsRelex = !!(h && parseTableHeader(h[1], h[2], ro));
      }
      for (let i = offset; !needsRelex && i < dedentedLines.length && !isBlankLine(dedentedLines[i], this.rules); i++) {
        needsRelex = setextUnderlineWithTabs.test(dedentedLines[i]);
      }
      if (needsRelex) {
        const oldText = toks.pop() as Tokens.Text | Tokens.Paragraph;
        if (iq.at(-1)?.tokens === oldText.tokens) iq.pop();
        let oldRaw = oldText.raw;
        if (lastItem.task) {
          if (toks.length === 0 && oldText.tokens?.[0]?.type === 'checkbox') {
            savedCheckbox = oldText.tokens[0] as Tokens.Checkbox;
          } else if (toks.length === 1 && toks[0].type === 'checkbox') {
            savedCheckbox = toks.pop() as Tokens.Checkbox;
            oldRaw = savedCheckbox.raw + oldRaw;
          }
        }
        remainingStr = prependRaw(oldRaw);
      }
    } else if (startsWithBlank && toks.length > 0) {
      remainingStr = '\n' + remainingStr;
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

    const wasLoose = !!listToken?.loose;
    const oldTokenCount = toks.length;
    const queueStart = iq.length;
    try {
      this.#lexItem(remainingStr, toks, !!prevChild && !(pc ? pc[1] : prevChild.raw.endsWith('\n')));
    } finally {
      if (prevChildWasParagraph) (prevChild as unknown as Tokens.Paragraph).type = 'paragraph';
    }
    if (prevChild && toks.at(-1) === prevChild) tailCache.set(prevChild, [dedentedLines.at(-1)!, 0]);

    if (prevInline && prevChild!.text.length > prevChildTextLen) {
      prevInline.src = prevInlineSrc + prevChild!.text.slice(prevChildTextLen);
    }

    if (!startsWithBlank) {
      mergeNextList(toks, prevWasList, oldTokenCount, !!this.options.pedantic, hadBlank);
      if (hadBlank && toks.length > oldTokenCount && toks[oldTokenCount].type !== 'space') {
        toks.splice(oldTokenCount, 0, { type: 'space', raw: '\n\n' });
      }
    }

    if (!listToken) return;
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
  }

  #canContinue(isList?: boolean): boolean {
    const k = isList ? 'list' : 'blockquote';
    return this[k] === _Tokenizer.prototype[k] && this.rules.block[k] === (isList ? origList : origBlockquote);
  }

  #appendBlockquoteChunk(
    bqToken: Tokens.Blockquote,
    chunkLines: string[],
    expandTabsIfOuter: boolean,
    forceMergeParagraph = false,
  ): void {
    const chunkRaw = chunkLines.join('\n'), ro = this.rules.other, st = this.lexer.state;
    // expandBlockquoteTabs needs the marker's column, which is unknown inside a list item
    // or a block quote, where the outermost block quote has already expanded the markers
    const expandColumns = expandTabsIfOuter && st.top && !st.inBlockquote && chunkRaw.includes('\t');
    const chunkText = (expandColumns ? expandBlockquoteTabs(chunkLines) : chunkRaw)
      .replace(
        ro.blockquoteMarkerWhitespace,
        (_: string, marker: string, whitespace: string) => marker + expandTabs(whitespace, marker.length),
      )
      .replace(ro.blockquoteSetextReplace, '\n    $1')
      .replace(ro.blockquoteSetextReplace2, '');
    bqToken.raw = joinLines(bqToken.raw, chunkRaw);
    bqToken.text = joinLines(bqToken.text, chunkText);
    tailCache.set(bqToken, [lastLineOf(chunkText), 0]);

    const { top, inBlockquote } = st, toks = bqToken.tokens, lastTok = toks.at(-1);
    st.top = st.inBlockquote = true;
    try {
      let remText = chunkText, prevList: Tokens.List | undefined, hadBlank = false;
      if (lastTok?.type === 'list' && this.#canContinue(true)) {
        prevList = lastTok as Tokens.List;
        const lines = chunkText.split('\n');
        const offset = this.#continueList(prevList, lines, 0, 0);
        if (offset >= lines.length) return;
        hadBlank = offset > 0 && isBlankLine(lines[offset - 1], this.rules);
        remText = lines.slice(offset).join('\n');
      }
      const oldLen = toks.length;
      this.lexer.blockTokens(remText, toks, forceMergeParagraph || (!hadBlank && !isBlankLine(firstLineOf(remText), this.rules)));
      mergeNextList(toks, prevList, oldLen, !!this.options.pedantic, hadBlank);
    } finally {
      st.top = top;
      st.inBlockquote = inBlockquote;
    }
  }

  #continueChild(
    parentToks: Token[],
    lines: string[],
    idx: number,
    stripDepth: number,
    allowQuoted: boolean,
    minIndent: number,
    pull?: LinePuller,
    lazyOnly?: boolean,
    bqShift: 0 | 1 = 0,
  ): number {
    const lc = parentToks.at(-1) as Tokens.Blockquote | Tokens.List;
    const isBq = lc.type === 'blockquote', r = this.rules;
    if (this.#canContinue(!isBq)) {
      return isBq
        ? this.#continueBlockquote(lc, lines, idx, stripDepth + bqShift, allowQuoted, pull)
        : this.#continueList(lc, lines, idx, stripDepth, minIndent, pull, lazyOnly);
    }
    if (bqShift) pull?.(Infinity);
    else if (isBq && r.other.blockquoteStart.test(stripQuoteMarkers(lines[idx], stripDepth, r))) return idx;
    const end = bqShift ? lines.length : idx + 1;
    const newText = lc.raw + '\n' + joinStrippedLines(lines, idx, end, stripDepth + (isBq ? bqShift : 0), r);
    const st = this.lexer.state, { top, inBlockquote } = st;
    if (!bqShift) st.top = false;
    if (isBq) st.inBlockquote = true;
    let cur: Tokens.Blockquote | Tokens.List | undefined;
    try { cur = isBq ? this.blockquote(newText) : this.list(newText); } finally { st.top = top; st.inBlockquote = inBlockquote; }
    if (!cur || cur.raw.length <= lc.raw.length) return idx;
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
  ): number {
    let idx = startIdx;
    const r = this.rules;
    const ro = r.other;
    const useFastBlockHr = r.block.hr === origHr;

    while (hasLine(lines, idx, pull)) {
      const line = stripQuoteMarkers(lines[idx], stripDepth, r);
      const isQuoted = ro.blockquoteStart.test(line);
      if (isQuoted) {
        if (!allowQuoted) break;
      } else if (!(outer && !idx)) {
        const lastToken = bqToken.tokens.at(-1), lt = lastToken?.type;
        if (!lt || /^(?:code|heading|hr|html|table|space)$/.test(lt)
          || (!outer && (isBlankLine(tailCache.get(bqToken)?.[0] ?? lastLineOf(bqToken.text), r) || interruptsBlockquoteParagraph(line, r, useFastBlockHr)))) {
          break;
        }
        if (lt === 'blockquote' || lt === 'list') {
          const oldLen = (lastToken as Tokens.Blockquote | Tokens.List).raw.length;
          const nextIdx = this.#continueChild(bqToken.tokens, lines, idx, stripDepth, allowQuoted, Infinity, pull, true, 1);
          if (nextIdx === idx) break;
          const cr = joinStrippedLines(lines, idx, nextIdx, stripDepth, r);
          const td = lt === 'blockquote' ? (bqToken.tokens.at(-1) as Tokens.Blockquote).raw.slice(oldLen) : cr;
          bqToken.raw = joinLines(bqToken.raw, cr);
          bqToken.text = lt === 'blockquote' ? bqToken.text + td : joinLines(bqToken.text, cr);
          tailCache.set(bqToken, [lastLineOf(td), 0]);
          idx = nextIdx;
          continue;
        }
      }

      const chunkLines: string[] = [];
      let inBq = isQuoted;
      while (hasLine(lines, idx, pull)) {
        const stripped = stripQuoteMarkers(lines[idx], stripDepth, r);
        if (ro.blockquoteStart.test(stripped)) {
          if (!allowQuoted) break;
          inBq = true;
        } else if (inBq || (!outer && interruptsBlockquoteParagraph(stripped, r, useFastBlockHr))) {
          break;
        }
        chunkLines.push(stripped);
        idx++;
      }
      if (!chunkLines.length) break;
      this.#appendBlockquoteChunk(bqToken, chunkLines, !!outer, !isQuoted);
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
  ): number {
    const lastItem = listToken.items.at(-1);
    if (!lastItem) return startIdx;

    const pedantic = !!this.options.pedantic;
    const r = this.rules;
    const ro = r.other;
    const itemIndent = tailCache.get(lastItem)?.[1] || computeListItemIndent(firstLineOf(lastItem.raw), pedantic, r);
    const matchers = makeListMatchers(r, itemIndent, pedantic);
    const useFastBlockHr = matchers[8];

    let idx = startIdx;

    while (hasLine(lines, idx, pull)) {
      const firstRaw = stripQuoteMarkers(lines[idx], stripDepth, r);
      if (isBqLineInterrupted(firstRaw, stripDepth, r, useFastBlockHr, lazyOnly)) break;
      const [firstNext, firstNoTabs] = normListLine(firstRaw, r, pedantic);
      if (endsListItem(firstNext, matchers, true)) break;

      const firstIndent = firstNoTabs.search(ro.nonSpaceChar);
      const firstIsIndentedOrBlank = firstIndent >= itemIndent || isBlankLine(firstNext, r);

      if (!lazyOnly && minParentIndent < Infinity
        && (firstRaw.charCodeAt(0) === 32 || firstRaw.charCodeAt(0) === 9)
        && (firstIsIndentedOrBlank || firstIndent >= minParentIndent)) {
        break;
      }

      const cachedItem = tailCache.get(lastItem);
      const lastNl = cachedItem ? 0 : lastItem.raw.lastIndexOf('\n');
      let line = '', blankLine: boolean;
      if (lastNl === -1) {
        const b = listBulletPrefix.exec(lastItem.raw)?.[0].length ?? 0, after = lastItem.raw.slice(b);
        line = pedantic ? expandTabs(after, b) : after;
        blankLine = isBlankLine(line, r);
      } else {
        const rawLast = cachedItem ? cachedItem[0] : lastItem.raw.slice(lastNl + 1);
        blankLine = isBlankLine(rawLast, r);
        if (pedantic) line = normListLine(rawLast, r, true)[1].slice(itemIndent);
      }

      if (!lazyOnly && firstIsIndentedOrBlank) {
        const consumedRawLines: string[] = [];
        const dedentedLines: string[] = [];
        let pedLine = line, pedBlank = blankLine;
        while (hasLine(lines, idx, pull)) {
          const rawLine = stripQuoteMarkers(lines[idx], stripDepth, r);
          if (isBqLineInterrupted(rawLine, stripDepth, r, useFastBlockHr)) break;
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
        const consumedRawStr = rtrim(consumedRawLines.join('\n'));
        const dedentedStr = rtrim(dedentedLines.join('\n'));
        this.#appendDedentedLinesToItem(listToken, lastItem, dedentedLines);
        appendListRaw(listToken, lastItem, consumedRawStr, dedentedStr, itemIndent);
        continue;
      }

      const lastChild = lastItem.tokens.at(-1);
      if (!lastChild || blankLine || (pedantic
        ? (!isTextToken(lastChild) && !canLazyContinuePedantic(line, blankLine, matchers, r))
        : !canLazyTokens(lastItem.tokens, r))) break;

      if (lastChild.type === 'blockquote' || lastChild.type === 'list') {
        const nextIdx = this.#continueChild(lastItem.tokens, lines, idx, stripDepth, false, lazyOnly ? Infinity : Math.min(itemIndent, minParentIndent), pull, lazyOnly);
        if (nextIdx === idx) break;
        const consumedRaw = joinStrippedLines(lines, idx, nextIdx, stripDepth, r);
        appendListRaw(listToken, lastItem, consumedRaw, consumedRaw, itemIndent);
        idx = nextIdx;
        continue;
      }

      if (lastChild.type === 'def' && !pedantic) {
        this.#appendDedentedLinesToItem(listToken, lastItem, [firstNext]);
        appendListRaw(listToken, lastItem, firstRaw, firstNext, itemIndent);
        idx++;
        continue;
      }

      if (!isTextToken(lastChild)) break;

      const addedRawLines: string[] = [];
      const addedTextLines: string[] = [];
      const addedRawTextLines: string[] = [];

      while (hasLine(lines, idx, pull)) {
        const rawLine = stripQuoteMarkers(lines[idx], stripDepth, r);
        if (isBqLineInterrupted(rawLine, stripDepth, r, useFastBlockHr, lazyOnly)) break;
        const [nextLine, nextLineWithoutTabs] = normListLine(rawLine, r, pedantic);
        if (endsListItem(nextLine, matchers, true)) break;
        const li = nextLineWithoutTabs.search(ro.nonSpaceChar);
        if (li === -1 || (!lazyOnly && li >= itemIndent) || li >= minParentIndent) break;
        addedRawLines.push(rawLine);
        const [rs, ts] = lazyLinePair(pedantic, nextLine, nextLineWithoutTabs, li, r, lazyOnly && li >= itemIndent);
        addedRawTextLines.push(rs);
        addedTextLines.push(ts);
        idx++;
      }

      if (!addedRawLines.length) break;
      const addedTextStr = addedTextLines.join('\n');
      appendLazyText(lastChild as Tokens.Text | Tokens.Paragraph, addedRawTextLines.join('\n'), addedTextStr, this.lexer.inlineQueue, addedRawTextLines.at(-1)!);
      appendListRaw(listToken, lastItem, addedRawLines.join('\n'), addedTextStr, itemIndent);
    }

    return idx;
  }

  blockquote(src: string): Tokens.Blockquote | undefined {
    const r = this.rules, useFastBlockHr = r.block.hr === origHr, len = src.length;
    let lines: string[], pull: LinePuller | undefined;
    if (r.block.blockquote === origBlockquote && r.other.blockquoteStart === origBlockquoteStart) {
      if (!origBlockquoteStart.test(src)) return;
      lines = [];
      let pos = 0;
      let canLazy = false;
      pull = (targetIdx: number): boolean => {
        while (lines.length <= targetIdx && pos < len) {
          const nl = src.indexOf('\n', pos), ln = nl < 0 ? src.slice(pos) : src.slice(pos, nl);
          if (origBlockquoteStart.test(ln)) {
            const after = ln.replace(BQ_STRIP_ONE, '');
            canLazy = !isBlankLine(after, r) && !(!lines.length && after.startsWith('    '));
          } else if (!canLazy || interruptsBlockquoteParagraph(ln, r, useFastBlockHr, nl !== -1)) {
            pos = len;
            break;
          }
          lines.push(ln);
          pos = nl < 0 ? len : nl + 1;
        }
        return targetIdx < lines.length;
      };
    } else {
      const cap = r.block.blockquote.exec(src);
      if (!cap) return;
      lines = rtrim(cap[0], '\n').split('\n');
    }

    const bqToken: Tokens.Blockquote = { type: 'blockquote', raw: '', tokens: [], text: '' };
    this.#continueBlockquote(bqToken, lines, 0, 0, true, pull, true);
    return bqToken;
  }

  list(src: string): Tokens.List | undefined {
    const r = this.rules;
    const ro = r.other;
    const pedantic = !!this.options.pedantic;
    let cap = r.block.list.exec(src);
    if (cap) {
      if (!pedantic && this.lexer.state.lastToken?.type === 'text' && !ro.listInterruptsParagraph.test(src)) {
        return;
      }

      const listSrc = src;
      let bull = cap[1].trim();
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
      const useFastBlockHr = r.block.hr === origHr;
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
          if (!list.loose) list.loose = hasLooseSpace(it.tokens, 0, ro.anyLine);
        }
      };
      let endsWithBlankLine = false;
      while (src) {
        let endEarly = false;
        let itemContents = '';
        if (!(cap = itemRegex.exec(src))) break;
        if (useFastBlockHr ? isHrLine(cap[0], 3) : r.block.hr.test(src)) break;

        const itemStart = listSrc.length - src.length;
        src = src.slice(cap[0].length);

        const firstLine = firstLineOf(cap[2]);
        const bulletIndent = cap[1].length;
        let line = pedantic
          ? expandTabs(firstLine, bulletIndent)
          : expandLeadingTabs(firstLine, r, bulletIndent);
        const nextLine = firstLineOf(src);
        const blankLine = isBlankLine(line, r);

        let indent = pedantic ? 2 : bulletIndent + 1;
        if (pedantic) {
          itemContents = line.trimStart();
        } else if (!blankLine) {
          indent = line.search(ro.nonSpaceChar);
          indent = indent > 4 ? 1 : indent;
          itemContents = line = line.slice(indent);
          indent += bulletIndent;
        }

        if (blankLine && isBlankLine(nextLine, r)) {
          src = src.slice(nextLine.length + 1);
          endEarly = true;
        }

        const item: Tokens.ListItem = { type: 'list_item', raw: '', task: false, loose: false, text: '', tokens: [] };
        let itemQStart = -1, pending: string[] | undefined, lastBlank = blankLine, pedLine = line;
        if (!endEarly && src) {
          const matchers = makeListMatchers(r, indent, pedantic);
          while (src) {
            const rawLine = firstLineOf(src);
            const [nl, noTabs] = normListLine(rawLine, r, pedantic);
            if (endsListItem(nl, matchers, true)) break;
            const isBlank = isBlankLine(nl, r), lead = noTabs.search(ro.nonSpaceChar);
            let out: string;
            if (isBlank || lead >= indent) {
              out = noTabs.slice(indent);
              pending?.push(out);
            } else if (pedantic) {
              if (!canLazyContinuePedantic(pedLine, lastBlank, matchers, r)) break;
              out = nl;
            } else {
              if (lastBlank) break;
              if (!pending) {
                flushItems();
                itemQStart = iq.length;
                item.tokens = this.#lexItem(itemContents, []);
                pending = [];
              } else if (pending.length) {
                this.#appendDedentedLinesToItem(null, item, pending);
                pending.length = 0;
              }
              if (!canLazyTokens(item.tokens, r)) break;
              const lc = item.tokens.at(-1)!;
              if (lc.type === 'blockquote' || lc.type === 'list') {
                if (!this.#continueChild(item.tokens, [rawLine], 0, 0, false, Infinity, undefined, true)) break;
                out = rawLine;
              } else if (lc.type === 'def') {
                this.#appendDedentedLinesToItem(null, item, [nl]);
                out = nl;
              } else if (isTextToken(lc)) {
                const [rs, ts] = lazyLinePair(false, nl, noTabs, lead, r);
                appendLazyText(lc as Tokens.Text | Tokens.Paragraph, rs, ts, iq, rs);
                out = rs;
              } else break;
            }
            pedLine = noTabs.slice(indent);
            lastBlank = isBlank;
            itemContents += '\n' + out;
            src = src.slice(rawLine.length + 1);
          }
        }

        const raw = listSrc.slice(itemStart, listSrc.length - src.length);
        if (pending?.length) this.#appendDedentedLinesToItem(null, item, pending);

        if (!list.loose) {
          if (endsWithBlankLine) list.loose = true;
          else if (ro.doubleBlankLine.test(raw)) endsWithBlankLine = true;
        }

        item.raw = raw;
        item.task = !!this.options.gfm && ro.listIsTask.test(itemContents);
        item.text = itemContents;
        queueStarts.push(itemQStart);
        list.items.push(item);
      }

      const lastItem = list.items.at(-1);
      if (!lastItem) return;
      list.raw = rtrim(listSrc.slice(0, listSrc.length - src.length));
      for (let lc: Token | undefined = lastItem; lc;) {
        const t: string = lc.type, isList = t === 'list', isContainer = isList || t === 'list_item' || t === 'blockquote';
        if (isContainer || isTextToken(lc) || t === 'html') {
          lc.raw = rtrim(lc.raw);
          if ('text' in lc && lc.text) (lc as { text: string }).text = rtrim(lc.text as string);
        }
        if (isContainer) {
          lc = isList ? (lc as Tokens.List).items.at(-1) : (lc as Tokens.Blockquote | Tokens.ListItem).tokens.at(-1);
        } else {
          const li = iq.at(-1);
          if (isTextToken(lc) && li && li.tokens === lc.tokens) li.src = rtrim(li.src);
          break;
        }
      }

      flushItems();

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

      return list;
    }
  }

  html(src: string): Tokens.HTML | undefined {
    const cap = this.rules.block.html.exec(src);
    if (cap) {
      // an html block of type 7 cannot interrupt a paragraph, so a lazy
      // continuation line that starts one continues the paragraph instead
      if (isTextToken(this.lexer.state.lastToken) && !this.rules.other.htmlBeginRegex(4).test(src)) {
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
    const cap = r.block.def.exec(src);
    if (cap) {
      const ro = r.other, ap = r.inline.anyPunctuation;
      if (!ro.startAngleBracket.test(cap[2]) && findClosingBracket(cap[2]) !== -1) return;
      return {
        type: 'def',
        tag: normalizeLabel(cap[1]),
        raw: rtrim(cap[0], '\n'),
        href: cap[2] ? decodeNumericCharacterReferences(cap[2].replace(ro.hrefBrackets, '$1'), ap) : '',
        title: cap[3] ? decodeNumericCharacterReferences(cap[3].slice(1, -1), ap) : cap[3],
      };
    }
  }

  table(src: string): Tokens.Table | undefined {
    const ro = this.rules.other;
    let parsed: [string[], string[]] | undefined;
    const tableRule = this.rules.block.table;
    if (tableRule === origTable || (this.options.gfm && !this.options.pedantic && !(tableRule instanceof RegExp))) {
      if (tableRule === origTable) {
        const nl = src.indexOf('\n');
        if (nl === -1 || !hasTableL2(src, nl + 1)) return;
      }
      const header = ro.tableHeader.exec(src);
      if (!header || !(parsed = parseTableHeader(header[1], header[2], ro))) return;
    }
    const cap = tableRule.exec(src);
    if (!cap || !(parsed ??= parseTableHeader(cap[1], cap[2], ro))) return;

    const [headers, aligns] = parsed;
    const rows = cap[3]?.trim() ? cap[3].replace(ro.tableRowBlankLine, '').split('\n') : [];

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
        raw: cap[0],
        inLink: st.inLink,
        inRawBlock: st.inRawBlock,
        block: false,
        text: cap[0],
      };
    }
  }

  link(src: string): Tokens.Link | Tokens.Image | undefined {
    const st = this.lexer.state;
    if (st.linkParenPossible === false) return undefined;
    const first = src.charCodeAt(0);
    if (first !== 91 && first !== 33) return; // [ or !
    const r = this.rules;
    const ri = r.inline;
    const pedantic = !!this.options.pedantic;
    let cap: string[] | null = null;
    const pedLine = pedantic
      && this.link === _Tokenizer.prototype.link
      && !this.lexer.options.extensions?.inline
      && ri.link === origPedanticLink
      && !st._h?.[1]
      ? st._p
      : undefined;
    if (pedLine) {
      const open = (pedLabelOpen ??= new RegExp(origPedanticLink.source.slice(0, -7))).exec(src);
      if (!open) return;
      const full = pedLine[0], openEnd = open[0].length, pos = full.length - src.length, start = pos + openEnd;
      if (start < pedLine[2] || (pedLine[1] !== -1 && pedLine[1] < start)) pedLine[1] = full.indexOf(')', start);
      if (start < pedLine[2] || start >= pedLine[3]) {
        PED_LINE_BREAK_RE.lastIndex = start;
        pedLine[2] = start;
        pedLine[3] = PED_LINE_BREAK_RE.exec(full)?.index ?? full.length;
      }
      if (pedLine[1] !== -1 && pedLine[1] < pedLine[3]) {
        const close = pedLine[1] - pos;
        for (let j = openEnd; j < close; j++) {
          const c = src.charCodeAt(j);
          if (c === 92 ? ++j === close : c === 40) return;
        }
        cap = [src.slice(0, close + 1), open[1], src.slice(openEnd, close)];
      }
    }
    cap ??= execMaskedLink(src, st, r, pedantic);
    if (cap) {
      const ro = r.other, rawUrl = cap[2];
      if (!pedantic && ro.startAngleBracket.test(rawUrl)) {
        if (!ro.endAngleBracket.test(rawUrl) || oddTrailingBs(rawUrl)) return;
      } else {
        const lastParenIndex = findClosingBracket(rawUrl);
        if (lastParenIndex === -2) return;
        if (lastParenIndex > -1) {
          cap[2] = rawUrl.slice(0, lastParenIndex);
          cap[0] = cap[0].slice(0, (cap[0].charCodeAt(0) === 33 ? 5 : 4) + cap[1].length + lastParenIndex).trim();
          cap[3] = '';
        }
      }
      if (oddTrailingBs(cap[0])) return;
      let href = cap[2];
      let title = '';
      if (pedantic) {
        const link = ro.pedanticHrefTitle.exec(href);
        if (link) {
          href = link[1];
          title = link[3];
        }
        href = href.trim();
      } else if (cap[3]) {
        title = cap[3].slice(1, -1);
      }

      if (ro.startAngleBracket.test(href)) {
        href = pedantic && !ro.endAngleBracket.test(rawUrl.trim()) ? href.slice(1) : href.slice(1, -1);
      }
      const anyPunct = ri.anyPunctuation;
      return outputLink(cap, {
        href: decodeNumericCharacterReferences(href, anyPunct),
        title: decodeNumericCharacterReferences(title, anyPunct),
      }, cap[0], this.lexer, r);
    }
  }

  reflink(src: string, links: Links): Tokens.Link | Tokens.Image | Tokens.Text | undefined {
    const first = src.charCodeAt(0);
    if (first !== 91 && first !== 33) return; // [ or !
    const r = this.rules, cap = execMaskedLink(src, this.lexer.state, r, !!this.options.pedantic, true);
    if (!cap) return;
    const label = normalizeLabel(cap[2] || cap[1]);
    return Object.hasOwn(links, label)
      ? outputLink(cap, links[label], cap[0], this.lexer, r)
      : { type: 'text', raw: cap[0][0], text: cap[0][0] };
  }

  #mkSpan<T extends 'em' | 'strong' | 'del'>(type: T, raw: string, d: number) {
    const text = raw.slice(d, -d);
    return { type, raw, text, tokens: this.lexer.inlineTokens(text) };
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
    const st = this.lexer.state;
    const pedantic = !!this.options.pedantic;
    if (!after) {
      setEmSkip(st, maskedSrc, srcStart, lLength, first);
      return;
    }

    const midRun = prevChar.charCodeAt(0) === first;
    let runStart = srcStart;
    if (!pedantic) {
      while (runStart > 0 && maskedSrc.charCodeAt(runStart - 1) === first) {
        runStart--;
      }
    }
    const runPrevChar = lastCodePoint(maskedSrc, runStart);
    const runPrevPunct = isPunct(runPrevChar, ri);
    const prevPunct = runStart < srcStart ? (prevChar = runPrevChar, runPrevPunct) : isPunct(prevChar, ri);

    // _ can't be between two alphanumerics; punct-after-delim needs punct/start before it
    const nextChar = match[1] || match[3] || '';
    if ((match[4] && this.rules.other.unicodeAlphaNumeric.test(prevChar)) || (nextChar && prevChar && !prevPunct)) {
      if (pedantic ? first === 95 : runPrevChar === prevChar) setEmSkip(st, maskedSrc, srcStart, lLength, first);
      return;
    }

    const runLength = srcStart - runStart + lLength;
    const openerCanClose = !pedantic && !!runPrevChar.trim()
      && (!!nextChar || (first === 42 && !runPrevPunct));
    const slot: 0 | 1 = first === 42 ? 0 : 1;
    const hit = scanDelimClose(
      this, maskedSrc, srcStart, slot, lLength, slot ? ri.emStrongRDelimUnd : ri.emStrongRDelimAst,
      runLength, openerCanClose, midRun, pedantic, st,
    );
    if (!hit) return;
    const isEm = Math.min(lLength, hit[1]) & 1;
    return this.#mkSpan(isEm ? 'em' : 'strong', src.slice(0, hit[0]), isEm ? 1 : 2);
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
    const cap = this.rules.inline.br.exec(src);
    if (cap) {
      return {
        type: 'br',
        raw: cap[0],
      };
    }
  }

  del(src: string, maskedSrc: string, prevChar = ''): Tokens.Del | undefined {
    if (src.charCodeAt(0) !== 126) return; // ~
    const ri = this.rules.inline;
    const match = ri.delLDelim.exec(src);
    if (!match || (match[1] && prevChar && !isPunct(prevChar, ri))) return;

    let lLength = 1;
    while (lLength < match[0].length && match[0].charCodeAt(lLength) === 126) lLength++;
    const hit = scanDelimClose(this, maskedSrc, maskedSrc.length - src.length, 2, lLength, ri.delRDelim);
    if (!hit) return;
    return this.#mkSpan('del', src.slice(0, hit[0]), lLength);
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
