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
  canMatchTagAt,
  findClosingBackticks,
  lastCodePoint,
  scanDelimClose,
  setEmSkip,
} from './helpers.ts';
import type { BacktickState, HtmlCloserHints } from './helpers.ts';
import {
  origBackpedal,
  origBlockquote,
  origBlockquoteSetextReplace2,
  origBlockquoteStart,
  origHr,
  origHrRegex,
  origHtmlInterrupt,
  origInlineCode,
  origList,
  origNestedBlockMarker,
  origPedanticLink,
  origTable,
  origTag,
} from './rules.ts';
import type { Rules } from './rules.ts';
import type { _Lexer } from './Lexer.ts';
import type { Links, Tokens, Token } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

const PED_LINE_BREAK_RE = /[\n\r\u2028\u2029]/g;
const BQ_STRIP_ONE = /^ {0,3}> ?/;
const TBL_L2 = / {0,3}[|:-]/y;
let htmlInterruptY: RegExp | undefined;
let pedLabelOpen: RegExp | undefined;

type LinePuller = (index: number) => boolean;

function hasLine(lines: string[], idx: number, pull?: LinePuller): boolean {
  return idx < lines.length || (pull ? pull(idx) : false);
}

function skipLabelCodeSpan(label: string, i: number, stockCode: boolean, bt: BacktickState, rules: Rules): number {
  if (stockCode) {
    return findClosingBackticks(label, i, bt, true);
  }
  const code = rules.inline.code.exec(label.slice(i));
  return code ? i + code[0].length : i + 1;
}

/**
 * Remove the bracket escapes that the label match consumed, but leave code
 * spans untouched: their content is literal, so a `\[` or `\]` inside a
 * code span is not an escape.
 */
function unescapeLinkLabel(label: string, rules: Rules): string {
  if (!label.includes('\\')) {
    return label;
  }
  const stockCode = rules.inline.code === origInlineCode;
  let bt: BacktickState | null = null;
  let result = '';
  for (let i = 0; i < label.length; i++) {
    if (label[i] === '`') {
      const spanEnd = skipLabelCodeSpan(label, i, stockCode, bt ??= [null, 0], rules);
      result += label.slice(i, spanEnd);
      i = spanEnd - 1;
      continue;
    }
    if (label[i] === '\\' && (label[i + 1] === '[' || label[i + 1] === ']')) {
      result += label[i + 1];
      i++;
      continue;
    }
    result += label[i];
  }
  return result;
}

function outputLink(cap: string[], link: Pick<Tokens.Link, 'href' | 'title'>, raw: string, lexer: _Lexer, rules: Rules): Tokens.Link | Tokens.Image | undefined {
  const href = link.href;
  const title = link.title || null;
  const text = unescapeLinkLabel(cap[1], rules);
  const isImage = cap[0].charAt(0) === '!';

  const st = lexer.state;
  const outerInLink = st.inLink;
  const outerLinkEmitted = st.linkEmitted;
  const outerInRawBlock = st.inRawBlock;
  st.inLink = true;
  st.linkEmitted = false;
  const tokens = lexer.inlineTokens(text);
  const textHasLink = st.linkEmitted;
  st.linkEmitted = outerLinkEmitted;
  st.inLink = outerInLink;

  if (!isImage) {
    // CommonMark: "Links may not contain other links, at any level of nesting."
    // Bail so the caller falls through to text and the inner link is the one kept.
    // Images are exempt: their text is flattened into an alt attribute.
    if (textHasLink) {
      // these tokens are discarded, so undo the raw-block state they opened;
      // leaving it set would suppress escaping for the text that is re-scanned
      st.inRawBlock = outerInRawBlock;
      return;
    }
    st.linkEmitted = true;
  }

  return {
    type: isImage ? 'image' : 'link',
    raw,
    href,
    title,
    text,
    tokens,
  };
}

function indentCodeCompensation(raw: string, text: string, rules: Rules, canExpandTabs: boolean) {
  const m = raw.match(rules.other.indentCodeCompensation);
  if (!m) return text;
  const indent = m[1].length;
  return text.split('\n').map(node => {
    const n = node.match(rules.other.beginningSpace);
    if (!n) return node;
    const ind = n[0];
    const tab = ind.indexOf('\t');
    if (tab !== -1 && tab < indent) {
      if (canExpandTabs) return ' '.repeat(4 - indent) + node.slice(tab + 1);
      if (raw[indent] === '~') return node;
    }
    return node.slice(Math.min(ind.length, indent));
  }).join('\n');
}

function isLabelEndInsideToken(src: string, label: string, labelStart: number, rules: Rules) {
  if (!label.includes('<')) return false;
  const ri = rules.inline;
  const stockCode = ri.code === origInlineCode;
  const stockTag = ri.tag === origTag;
  let bt: BacktickState | null = null;
  let htmlHints: HtmlCloserHints | null = null;

  for (let i = 0; i < label.length; i++) {
    const ch = label[i];
    if (ch === '\\') {
      i++;
    } else if (ch === '`') {
      i = skipLabelCodeSpan(label, i, stockCode, bt ??= [null, 0], rules) - 1;
    } else if (ch === '<') {
      const pos = labelStart + i;
      const tokenSrc = src.slice(pos);
      const token = ((!stockTag || canMatchTagAt(src, pos, htmlHints ??= [-2, -2, -2, -2]))
        ? ri.tag.exec(tokenSrc)
        : null) || ri.autolink.exec(tokenSrc);
      if (token) {
        if (token[0].length > label.length - i) return true;
        i += token[0].length - 1;
      }
    }
  }
  return false;
}

function isAsciiAlnum(code: number): boolean {
  return (code >= 48 && code <= 57)
    || (code >= 65 && code <= 90)
    || (code >= 97 && code <= 122);
}

/**
 * GFM extended autolink path validation (backpedaling) in linear O(n) time:
 * strips trailing punctuation, unmatched trailing `)` (when total `)` > `(`),
 * and trailing entity-like `&alnum+;` references.
 */
function backpedalUrl(url: string): string {
  let end = url.length;
  let openParens = -1;
  let closeParens = 0;

  while (end > 0) {
    const c = url.charCodeAt(end - 1);
    if ('!"\'*,.:?_~'.includes(url[end - 1])) {
      end--;
    } else if (c === 41) { // )
      if (openParens === -1) {
        openParens = 0;
        for (let i = 0; i < end; i++) {
          const ch = url.charCodeAt(i);
          if (ch === 40) openParens++;
          else if (ch === 41) closeParens++;
        }
      }
      if (closeParens <= openParens) break;
      closeParens--;
      end--;
    } else if (c === 59) { // ;
      let i = end - 2;
      while (i >= 0 && isAsciiAlnum(url.charCodeAt(i))) i--;
      if (i < end - 2 && i >= 0 && url.charCodeAt(i) === 38) { // &
        end = i;
      } else {
        end--;
        if (i < end - 1) break;
      }
    } else {
      break;
    }
  }

  return end === url.length ? url : url.slice(0, end);
}

const nestedBlockMarkerSticky = / {0,3}(?:(?:[*+-]|\d{1,9}[.)])(?: |$)|> ?)/y;
const listBulletPrefix = /^ {0,3}(?:[*+-]|\d{1,9}[.)])/;
const setextUnderlineLine = /^ {0,3}(?:=+|-+) *$/;
const setextUnderlineWithTabs = /^ {0,3}(?:=+|-+)[ \t]*$/;
const leadingUpToThreeSpaces = /^ {0,3}/;

function attachLooseCheckbox(item: Tokens.ListItem, checkboxToken: Tokens.Checkbox): void {
  const firstTok = item.tokens[0];
  if (firstTok && (firstTok.type === 'text' || firstTok.type === 'paragraph') && 'tokens' in firstTok && firstTok.tokens) {
    firstTok.raw = checkboxToken.raw + firstTok.raw;
    firstTok.text = checkboxToken.raw + firstTok.text;
    firstTok.tokens.unshift(checkboxToken);
  } else {
    item.tokens.unshift({
      type: 'paragraph',
      raw: checkboxToken.raw,
      text: checkboxToken.raw,
      tokens: [checkboxToken],
    });
  }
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

function firstLineOf(str: string): string {
  const nl = str.indexOf('\n');
  return nl === -1 ? str : str.slice(0, nl);
}

function joinLines(a: string, b: string): string {
  return a ? `${a}\n${b}` : b;
}

/**
 * Linear-time (O(1) fail on non-HR endings) equivalent of
 * `/^ {0,maxSpaces}((?:-[ \t]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})(?:\n+|$)/`.
 */
function isHrLine(str: string, maxSpaces: number): boolean {
  let end = str.length;
  while (end > 0 && str.charCodeAt(end - 1) === 10) end--;
  while (end > 0 && (str.charCodeAt(end - 1) === 32 || str.charCodeAt(end - 1) === 9)) end--;
  if (end < 3) return false;
  const hr = str.charCodeAt(end - 1);
  if (hr !== 45 && hr !== 95 && hr !== 42) return false;
  let start = 0;
  while (start < end && start < maxSpaces && str.charCodeAt(start) === 32) start++;
  if (start >= end || str.charCodeAt(start) !== hr) return false;
  let count = 0;
  for (let i = start; i < end; i++) {
    const c = str.charCodeAt(i);
    if (c === hr) count++;
    else if (c !== 32 && c !== 9) return false;
  }
  return count >= 3;
}

function isBlockHr(line: string, rules: Rules, useFastBlockHr: boolean): boolean {
  return useFastBlockHr ? isHrLine(line, 3) : rules.block.hr.test(line);
}

function appendListRaw(listToken: Tokens.List, lastItem: Tokens.ListItem, rawStr: string, textStr = rawStr): void {
  lastItem.raw += '\n' + rawStr;
  lastItem.text += '\n' + textStr;
  listToken.raw += '\n' + rawStr;
}

function expandLeadingTabs(line: string, rules: Rules, indent = 0): string {
  return line.includes('\t') ? line.replace(rules.other.leadingSpaceTab, ws => expandTabs(ws, indent)) : line;
}

function normListLine(raw: string, rules: Rules, pedantic: boolean): [string, string] {
  if (pedantic) {
    const s = raw.replace(rules.other.listReplaceNesting, '  ');
    return [s, s];
  }
  return [raw, expandLeadingTabs(raw, rules)];
}

function parseTableHeader(row1: string, row2: string, ro: Rules['other']): [string[], string[]] | undefined {
  if (!ro.tableDelimiter.test(row2)) return;
  const headers = splitCells(row1);
  const aligns = row2.replace(ro.tableAlignChars, '').split('|');
  return headers.length === aligns.length ? [headers, aligns] : undefined;
}

function isSetextLazyContinuation(pedantic: boolean, prevLine: string, nextLine: string, rules: Rules): boolean {
  return !pedantic
    && setextUnderlineLine.test(nextLine)
    && rules.block.lheading.test(`${prevLine}\n${nextLine}`);
}

/**
 * Strip up to `depth` leading ` {0,3}>[ \t]?` blockquote markers from a single line.
 * O(1) zero-allocation fast path when `line` does not start with a quote marker.
 */
function stripQuoteMarkers(line: string, depth: number, rules: Rules): string {
  if (depth <= 0) return line;
  if (rules.other.blockquoteSetextReplace2 !== origBlockquoteSetextReplace2) {
    let result = line;
    for (let d = 0; d < depth; d++) {
      const next = result.replace(rules.other.blockquoteSetextReplace2, '');
      if (next === result) break;
      result = next;
    }
    return result;
  }
  let pos = 0;
  const len = line.length;
  for (let d = 0; d < depth; d++) {
    let spaces = 0;
    while (pos + spaces < len && spaces < 3 && line.charCodeAt(pos + spaces) === 32) spaces++;
    if (pos + spaces >= len || line.charCodeAt(pos + spaces) !== 62) break;
    pos += spaces + 1;
    if (pos < len && (line.charCodeAt(pos) === 32 || line.charCodeAt(pos) === 9)) pos++;
  }
  return pos ? line.slice(pos) : line;
}

function joinStrippedLines(lines: string[], start: number, end: number, stripDepth: number, rules: Rules): string {
  if (stripDepth <= 0) {
    return lines.slice(start, end).join('\n');
  }
  const out: string[] = [];
  for (let i = start; i < end; i++) {
    out.push(stripQuoteMarkers(lines[i], stripDepth, rules));
  }
  return out.join('\n');
}

function endsWithBlankLine(text: string, rules: Rules): boolean {
  const lastNl = text.lastIndexOf('\n');
  const lastLine = lastNl === -1 ? text : text.slice(lastNl + 1);
  return rules.other.blankLine.test(lastLine);
}

function isBlockquoteLeafTerminal(type: string | undefined): boolean {
  return type === 'code' || type === 'heading' || type === 'hr' || type === 'html' || type === 'table';
}

/**
 * Single-line equivalent of the `blockquoteParagraph` interruption lookahead in `rules.ts`.
 * 4+ leading spaces remain allowed as lazy paragraph continuation (CommonMark Ex. 238).
 */
function interruptsBlockquoteParagraph(line: string, rules: Rules, useFastBlockHr: boolean, hasNewline = true): boolean {
  const len = line.length;
  let pos = 0;
  let spaces = 0;
  for (; pos < len; pos++) {
    const c = line.charCodeAt(pos);
    if (c === 32) spaces++;
    else if (c === 9) spaces += 4;
    else break;
  }
  if (pos >= len) return hasNewline || len === 0;
  if (spaces > 3) return false;
  const ro = rules.other;
  const c = line.charCodeAt(pos);
  if (c === 35) return ro.headingBeginRegex(4).test(line);
  if (c === 42 || c === 45) return isBlockHr(line, rules, useFastBlockHr) || ro.blockquoteListItemStart.test(line);
  if (c === 95) return isBlockHr(line, rules, useFastBlockHr);
  if (c === 43 || (c >= 48 && c <= 57)) return ro.blockquoteListItemStart.test(line);
  if (c === 96 || c === 126) return ro.blockquoteFenceOpen.test(line);
  if (c === 60) {
    htmlInterruptY ??= new RegExp(origHtmlInterrupt.source, 'y');
    htmlInterruptY.lastIndex = 0;
    return htmlInterruptY.test(hasNewline ? line + '\n' : line);
  }
  return false;
}

function stripNestedBlockMarkers(
  line: string,
  hrMaxSpaces: number,
  hrRegex: RegExp,
  useFastHr: boolean,
  useFastNestedMarker: boolean,
  rules: Rules,
): string {
  if (useFastHr && useFastNestedMarker) {
    let te = line.length;
    while (te > 0 && line.charCodeAt(te - 1) === 32) te--;
    const sc = te > 0 ? line.charCodeAt(te - 1) : 0;
    let hrStart = line.length;
    let hrRem = 0;
    if (sc === 45 || sc === 95 || sc === 42) {
      let k = te;
      for (; k > 0; k--) {
        const c = line.charCodeAt(k - 1);
        if (c === sc) hrRem++;
        else if (c !== 32) break;
      }
      hrStart = k;
    }
    let pos = 0;
    while (pos < line.length) {
      if (pos >= hrStart && hrRem >= 3) {
        let sp = 0;
        while (pos + sp < te && sp < hrMaxSpaces && line.charCodeAt(pos + sp) === 32) sp++;
        if (pos + sp < te && line.charCodeAt(pos + sp) === sc) break;
      }
      nestedBlockMarkerSticky.lastIndex = pos;
      const m = nestedBlockMarkerSticky.exec(line);
      if (!m) break;
      const np = pos + m[0].length;
      for (let j = pos > hrStart ? pos : hrStart; j < np; j++) if (line.charCodeAt(j) === sc) hrRem--;
      pos = np;
    }
    return pos > 0 ? line.slice(pos) : line;
  }

  let lb = line;
  let m;
  while (!(useFastHr ? isHrLine(lb, hrMaxSpaces) : hrRegex.test(lb))
    && (m = rules.other.nestedBlockMarker.exec(lb))) {
    lb = lb.slice(m[0].length);
  }
  return lb;
}

function computeListItemIndent(itemFirstRawLine: string, pedantic: boolean, rules: Rules): number {
  if (pedantic) {
    return 2;
  }
  const bullMatch = listBulletPrefix.exec(itemFirstRawLine);
  if (!bullMatch) {
    return 2;
  }
  const bulletIndent = bullMatch[0].length;
  const afterBullet = itemFirstRawLine.slice(bulletIndent);
  const expanded = expandLeadingTabs(afterBullet, rules, bulletIndent);
  if (!expanded.trim()) {
    return bulletIndent + 1;
  }
  let contentIndent = expanded.search(rules.other.nonSpaceChar);
  if (contentIndent > 4) {
    contentIndent = 1;
  }
  return bulletIndent + contentIndent;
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
  boolean, // useFastNestedMarker
];

function makeListMatchers(rules: Rules, indent: number, pedantic: boolean): ListMatchers {
  const ro = rules.other;
  return [
    ro.fencesBeginRegex(indent),
    pedantic ? ro.pedanticHeadingBeginRegex(indent) : ro.headingBeginRegex(indent),
    ro.htmlBeginRegex(indent),
    ro.blockquoteBeginRegex(indent),
    ro.nextBulletRegex(indent),
    ro.hrRegex(indent),
    Math.max(0, Math.min(3, indent - 1)),
    ro.hrRegex === origHrRegex,
    rules.block.hr === origHr,
    ro.nestedBlockMarker === origNestedBlockMarker,
  ];
}

function endsListItem(line: string, m: ListMatchers, includeBlockquoteAndBullet: boolean): boolean {
  return m[0].test(line)
    || m[1].test(line)
    || m[2].test(line)
    || (includeBlockquoteAndBullet && (m[3].test(line) || m[4].test(line)))
    || (m[7] ? isHrLine(line, m[6]) : m[5].test(line));
}

function canLazyContinueList(
  line: string,
  blankLine: boolean,
  singleLine: boolean,
  lineIsLazy: boolean,
  pedantic: boolean,
  m: ListMatchers,
  rules: Rules,
): boolean {
  if (blankLine) return false;
  let lastBlock = line;
  if (!pedantic && singleLine && !line.includes('\t')) {
    lastBlock = stripNestedBlockMarkers(lastBlock, m[6], m[5], m[7], m[9], rules);
    if (!lastBlock.trim()) return false;
  }
  if (lastBlock.replace(rules.other.tabCharGlobal, '    ').search(rules.other.nonSpaceChar) >= 4) return false;
  if (endsListItem(lastBlock, m, false)) return false;
  if (!pedantic && !lineIsLazy) {
    const lastBlockLine = line.replace(rules.other.nestedContainerMarkers, '');
    if (rules.block.fences.test(lastBlockLine)
      || rules.block.heading.test(lastBlockLine)
      || isBlockHr(lastBlockLine, rules, m[8])) {
      return false;
    }
  }
  return true;
}

function isBqLineInterrupted(line: string, stripDepth: number, rules: Rules, useFastBlockHr: boolean): boolean {
  return stripDepth > 0
    && !rules.other.blockquoteStart.test(line)
    && interruptsBlockquoteParagraph(line, rules, useFastBlockHr);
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
    if (cap && cap[0].length > 0) {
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
      const text = raw.replace(this.rules.other.codeRemoveIndent, '');
      return {
        type: 'code',
        raw,
        codeBlockStyle: 'indented',
        text,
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
      if (cap[3] !== undefined && (text === '' || text.endsWith('\n'))) {
        text += '\n';
      }

      return {
        type: 'code',
        raw,
        lang: cap[2] ? cap[2].trim().replace(this.rules.inline.anyPunctuation, '$1') : cap[2],
        text,
      };
    }
  }

  heading(src: string): Tokens.Heading | undefined {
    const cap = this.rules.block.heading.exec(src);
    if (cap) {
      let text = cap[2].trim();

      if (this.rules.other.endingHash.test(text)) {
        const trimmed = rtrim(text, '#');
        if (this.options.pedantic || !trimmed || this.rules.other.endingSpaceTabChar.test(trimmed)) {
          text = trimmed.trim();
        }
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

  #appendDedentedLinesToItem(
    listToken: Tokens.List,
    lastItem: Tokens.ListItem,
    dedentedLines: string[],
  ): void {
    const ro = this.rules.other;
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
    const startsWithBlank = ro.blankLine.test(firstRemaining);
    let savedCheckbox: Tokens.Checkbox | undefined;

    if (!startsWithBlank && (lastChild?.type === 'html' || lastChild?.type === 'code' || lastChild?.type === 'table')) {
      const oldChild = lastChild;
      toks.pop();
      if (oldChild.type === 'table') {
        const oldTable = oldChild as Tokens.Table;
        const cells = new Set<Token[]>();
        const addRow = (r: Tokens.TableCell[]) => r.forEach(c => cells.add(c.tokens));
        addRow(oldTable.header);
        oldTable.rows.forEach(addRow);
        while (iq.length > 0 && cells.has(iq.at(-1)!.tokens)) iq.pop();
      }
      const oldRaw = oldChild.raw;
      remainingStr = (oldRaw.endsWith('\n') ? oldRaw : oldRaw + '\n') + remainingStr;
      lastChild = toks.at(-1);
    } else if (!startsWithBlank && (lastChild?.type === 'text' || lastChild?.type === 'paragraph')) {
      let needsRelex = !!(this.options.gfm && !this.options.pedantic && ro.tableDelimiter.test(firstRemaining));
      if (!needsRelex) {
        for (let i = offset; i < dedentedLines.length; i++) {
          const dLine = dedentedLines[i];
          if (ro.blankLine.test(dLine)) break;
          if (setextUnderlineWithTabs.test(dLine)) {
            needsRelex = true;
            break;
          }
        }
      }
      if (needsRelex) {
        const oldText = toks.pop() as Tokens.Text | Tokens.Paragraph;
        if (iq.length > 0 && iq.at(-1)!.tokens === oldText.tokens) iq.pop();
        let oldRaw = oldText.raw;
        if (lastItem.task) {
          if (toks.length === 0 && oldText.tokens?.[0]?.type === 'checkbox') {
            savedCheckbox = oldText.tokens[0] as Tokens.Checkbox;
          } else if (toks.length === 1 && toks[0].type === 'checkbox') {
            savedCheckbox = toks.pop() as Tokens.Checkbox;
            oldRaw = savedCheckbox.raw + oldRaw;
          }
        }
        remainingStr = (oldRaw.endsWith('\n') ? oldRaw : oldRaw + '\n') + remainingStr;
        lastChild = toks.at(-1);
      }
    } else if (startsWithBlank && toks.length > 0) {
      remainingStr = '\n' + remainingStr;
    }

    const prevChild = (lastChild?.type === 'text' || lastChild?.type === 'paragraph')
      ? lastChild as Tokens.Text | Tokens.Paragraph
      : undefined;
    const prevChildWasParagraph = prevChild?.type === 'paragraph';
    const prevChildTextLen = prevChild ? prevChild.text.length : 0;
    const prevInline = prevChild ? iq.at(-1) : undefined;
    const preserveInlinePrefix = !!(prevChild && prevInline && prevInline.tokens === prevChild.tokens && prevInline.src !== prevChild.text);
    const prevInlineSrc = preserveInlinePrefix && prevInline ? prevInline.src : '';

    if (prevChildWasParagraph && prevChild) {
      (prevChild as unknown as Tokens.Text).type = 'text';
    }

    const wasLoose = listToken.loose;
    const oldTokenCount = toks.length;
    const queueStart = iq.length;
    const st = this.lexer.state;
    const top = st.top;
    st.top = false;
    try {
      this.lexer.blockTokens(remainingStr, toks, false);
    } finally {
      st.top = top;
      if (prevChildWasParagraph && prevChild) {
        (prevChild as unknown as Tokens.Paragraph).type = 'paragraph';
      }
    }

    if (preserveInlinePrefix && prevChild && prevInline && prevChild.text.length > prevChildTextLen) {
      prevInline.src = prevInlineSrc + prevChild.text.slice(prevChildTextLen);
    }

    if (prevWasList && !startsWithBlank && oldTokenCount < toks.length && toks[oldTokenCount].type === 'list') {
      const nextList = toks[oldTokenCount] as Tokens.List;
      const markerOf = (raw: string) => {
        const s = firstLineOf(raw).trimStart();
        return prevWasList.ordered ? s.replace(/^\d+/, '')[0] : s[0];
      };
      if (prevWasList.ordered === nextList.ordered && (this.options.pedantic || markerOf(prevWasList.raw) === markerOf(nextList.raw))) {
        prevWasList.items.push(...nextList.items);
        prevWasList.raw += '\n' + nextList.raw;
        if (prevWasList.loose || nextList.loose) convertListToLoose(prevWasList);
        toks.splice(oldTokenCount, 1);
      }
    }

    if (!listToken.loose) {
      for (let i = oldTokenCount; i < toks.length; i++) {
        if (toks[i].type === 'space' && ro.anyLine.test(toks[i].raw)) {
          listToken.loose = true;
          break;
        }
      }
    }

    if (savedCheckbox) {
      const firstTok = toks[0];
      if (firstTok && (firstTok.type === 'text' || firstTok.type === 'paragraph')) {
        stripTaskPrefix(firstTok as Tokens.Text | Tokens.Paragraph, iq, queueStart, ro.listReplaceTask);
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
    return isList
      ? this.list === _Tokenizer.prototype.list && this.rules.block.list === origList
      : this.blockquote === _Tokenizer.prototype.blockquote && this.rules.block.blockquote === origBlockquote;
  }

  #appendBlockquoteChunk(
    bqToken: Tokens.Blockquote,
    chunkLines: string[],
    expandTabsIfOuter: boolean,
    forceMergeParagraph = false,
  ): void {
    const chunkRaw = chunkLines.join('\n');
    const ro = this.rules.other;
    // expandBlockquoteTabs needs the marker's column, which is unknown inside a list item
    // or a block quote, where the outermost block quote has already expanded the markers
    const expandColumns = expandTabsIfOuter && this.lexer.state.top && !this.lexer.state.inBlockquote && chunkRaw.includes('\t');
    const chunkText = (expandColumns ? expandBlockquoteTabs(chunkLines) : chunkRaw)
      // a tab right after the block quote marker runs to the next tab stop, and
      // the marker only consumes one space of it; the rest is content.
      // After a space the marker consumes it whole, so later tabs stay literal.
      .replace(
        ro.blockquoteMarkerWhitespace,
        (_: string, marker: string, whitespace: string) => marker + expandTabs(whitespace, marker.length),
      )
      // precede setext continuation with 4 spaces so it isn't a setext
      .replace(ro.blockquoteSetextReplace, '\n    $1')
      .replace(ro.blockquoteSetextReplace2, '');
    bqToken.raw = joinLines(bqToken.raw, chunkRaw);
    bqToken.text = joinLines(bqToken.text, chunkText);

    const st = this.lexer.state;
    const top = st.top;
    const outerInBlockquote = st.inBlockquote;
    st.top = true;
    st.inBlockquote = true;
    try {
      this.lexer.blockTokens(chunkText, bqToken.tokens, forceMergeParagraph || !ro.blankLine.test(firstLineOf(chunkText)));
    } finally {
      st.top = top;
      st.inBlockquote = outerInBlockquote;
    }
  }

  #continueNestedInBlockquote(
    bqToken: Tokens.Blockquote,
    lastToken: Tokens.Blockquote | Tokens.List,
    lines: string[],
    idx: number,
    stripDepth: number,
    allowQuoted: boolean,
    pull?: LinePuller,
  ): number {
    const isBq = lastToken.type === 'blockquote';
    const r = this.rules;
    let consumedCount: number;
    let textDelta: string | undefined;
    if (this.#canContinue(!isBq)) {
      if (isBq) {
        const oldInnerRawLen = lastToken.raw.length;
        consumedCount = this.#continueBlockquote(lastToken, lines, idx, stripDepth + 1, allowQuoted, pull) - idx;
        textDelta = lastToken.raw.slice(oldInnerRawLen);
      } else {
        consumedCount = this.#continueList(lastToken, lines, idx, stripDepth, Infinity, pull) - idx;
      }
    } else {
      pull?.(Infinity);
      const remaining = joinStrippedLines(lines, idx, lines.length, stripDepth + (isBq ? 1 : 0), r);
      const newText = lastToken.raw + '\n' + remaining;
      let newToken: Tokens.Blockquote | Tokens.List;
      if (isBq) {
        const st = this.lexer.state;
        const outerInBlockquote = st.inBlockquote;
        st.inBlockquote = true;
        try {
          newToken = this.blockquote(newText)!;
        } finally {
          st.inBlockquote = outerInBlockquote;
        }
        const leftover = newText.substring(newToken.raw.length).replace(/^\n/, '');
        consumedCount = (lines.length - idx) - (leftover ? leftover.split('\n').length : 0);
        textDelta = newToken.raw.slice(lastToken.raw.length);
      } else {
        newToken = this.list(newText)!;
        consumedCount = newToken.raw.length > lastToken.raw.length
          ? newText.slice(lastToken.raw.length + 1, newToken.raw.length).split('\n').length
          : 0;
      }
      bqToken.tokens[bqToken.tokens.length - 1] = newToken;
    }
    if (consumedCount > 0) {
      const consumedRaw = joinStrippedLines(lines, idx, idx + consumedCount, stripDepth, r);
      bqToken.raw = joinLines(bqToken.raw, consumedRaw);
      if (!isBq) bqToken.text = joinLines(bqToken.text, consumedRaw);
    }
    if (isBq) bqToken.text += textDelta!;
    return idx + consumedCount;
  }

  #continueBlockquote(
    bqToken: Tokens.Blockquote,
    lines: string[],
    startIdx: number,
    stripDepth: number,
    allowQuoted = true,
    pull?: LinePuller,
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
      } else {
        const lastToken = bqToken.tokens.at(-1);
        if (!lastToken
          || isBlockquoteLeafTerminal(lastToken.type)
          || lastToken.type === 'space'
          || endsWithBlankLine(bqToken.text, r)
          || interruptsBlockquoteParagraph(line, r, useFastBlockHr)) {
          break;
        }
        if (lastToken.type === 'blockquote' || lastToken.type === 'list') {
          const nextIdx = this.#continueNestedInBlockquote(
            bqToken,
            lastToken as Tokens.Blockquote | Tokens.List,
            lines,
            idx,
            stripDepth,
            allowQuoted,
            pull,
          );
          if (nextIdx === idx) break;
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
        } else if (inBq || interruptsBlockquoteParagraph(stripped, r, useFastBlockHr)) {
          break;
        }
        chunkLines.push(stripped);
        idx++;
      }
      if (!chunkLines.length) break;
      this.#appendBlockquoteChunk(bqToken, chunkLines, false, !isQuoted);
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
  ): number {
    const lastItem = listToken.items.at(-1);
    if (!lastItem) return startIdx;

    const pedantic = !!this.options.pedantic;
    const r = this.rules;
    const ro = r.other;
    const itemIndent = computeListItemIndent(firstLineOf(lastItem.raw), pedantic, r);
    const matchers = makeListMatchers(r, itemIndent, pedantic);
    const useFastBlockHr = matchers[8];

    const getLastItemState = () => {
      const lastNl = lastItem.raw.lastIndexOf('\n');
      if (lastNl === -1) {
        const bullMatch = listBulletPrefix.exec(lastItem.raw);
        const bulletIndent = bullMatch ? bullMatch[0].length : 0;
        const afterBullet = lastItem.raw.slice(bulletIndent);
        const line = pedantic
          ? expandTabs(afterBullet, bulletIndent)
          : expandLeadingTabs(afterBullet, r, bulletIndent);
        return { line, blankLine: !line.trim(), singleLine: true, lineIsLazy: false };
      }
      const [nextLast, noTabs] = normListLine(lastItem.raw.slice(lastNl + 1), r, pedantic);
      return {
        line: noTabs.slice(itemIndent),
        blankLine: !nextLast.trim(),
        singleLine: false,
        lineIsLazy: noTabs.search(ro.nonSpaceChar) < itemIndent,
      };
    };

    let idx = startIdx;

    while (hasLine(lines, idx, pull)) {
      const firstRaw = stripQuoteMarkers(lines[idx], stripDepth, r);
      if (isBqLineInterrupted(firstRaw, stripDepth, r, useFastBlockHr)) break;
      const [firstNext, firstNoTabs] = normListLine(firstRaw, r, pedantic);
      if (endsListItem(firstNext, matchers, true)) break;

      const firstIndent = firstNoTabs.search(ro.nonSpaceChar);
      const firstIsIndentedOrBlank = firstIndent >= itemIndent || !firstNext.trim();

      if (minParentIndent < Infinity
        && (firstRaw.charCodeAt(0) === 32 || firstRaw.charCodeAt(0) === 9)
        && (firstIsIndentedOrBlank || firstIndent >= minParentIndent)) {
        break;
      }

      if (firstIsIndentedOrBlank) {
        let { line, blankLine, singleLine, lineIsLazy } = getLastItemState();
        const consumedRawLines: string[] = [];
        const dedentedLines: string[] = [];

        while (hasLine(lines, idx, pull)) {
          const rawLine = stripQuoteMarkers(lines[idx], stripDepth, r);
          if (isBqLineInterrupted(rawLine, stripDepth, r, useFastBlockHr)) break;
          const [nextLine, nextLineWithoutTabs] = normListLine(rawLine, r, pedantic);
          if (endsListItem(nextLine, matchers, true)) break;

          if (nextLineWithoutTabs.search(ro.nonSpaceChar) >= itemIndent || !nextLine.trim()) {
            dedentedLines.push(nextLineWithoutTabs.slice(itemIndent));
            lineIsLazy = false;
          } else {
            if (!canLazyContinueList(line, blankLine, singleLine, lineIsLazy, pedantic, matchers, r)) break;
            dedentedLines.push(isSetextLazyContinuation(pedantic, line, nextLine, r)
              ? `    ${nextLineWithoutTabs.replace(leadingUpToThreeSpaces, '')}`
              : nextLine);
            lineIsLazy = true;
          }

          consumedRawLines.push(rawLine);
          blankLine = !nextLine.trim();
          singleLine = false;
          line = nextLineWithoutTabs.slice(itemIndent);
          idx++;
        }

        if (!consumedRawLines.length) break;
        const consumedRawStr = consumedRawLines.join('\n').trimEnd();
        const dedentedStr = dedentedLines.join('\n').trimEnd();
        while (dedentedLines.length > 0 && !dedentedLines.at(-1)!.trim()) dedentedLines.pop();
        if (dedentedLines.length > 0) this.#appendDedentedLinesToItem(listToken, lastItem, dedentedLines);
        appendListRaw(listToken, lastItem, consumedRawStr, dedentedStr);
        continue;
      }

      const lastChild = lastItem.tokens.at(-1);
      if (!lastChild) break;
      const itemState = getLastItemState();
      if (!canLazyContinueList(itemState.line, itemState.blankLine, itemState.singleLine, itemState.lineIsLazy, pedantic, matchers, r)) break;

      if (lastChild.type === 'blockquote' || lastChild.type === 'list') {
        const isBq = lastChild.type === 'blockquote';
        if (!this.#canContinue(!isBq)) break;
        const oldChildRawLen = lastChild.raw.length;
        const nextIdx = isBq
          ? this.#continueBlockquote(lastChild as Tokens.Blockquote, lines, idx, stripDepth, false, pull)
          : this.#continueList(lastChild as Tokens.List, lines, idx, stripDepth, Math.min(itemIndent, minParentIndent), pull);
        if (nextIdx === idx) break;
        const consumedRaw = joinStrippedLines(lines, idx, nextIdx, stripDepth, r);
        if (isBq) {
          lastItem.raw += '\n' + consumedRaw;
          lastItem.text += lastChild.raw.slice(oldChildRawLen);
          listToken.raw += '\n' + consumedRaw;
        } else {
          appendListRaw(listToken, lastItem, consumedRaw);
        }
        idx = nextIdx;
        continue;
      }

      if (lastChild.type !== 'text' && lastChild.type !== 'paragraph') break;

      const addedRawLines: string[] = [];
      const addedTextLines: string[] = [];
      let prevLine = itemState.line;

      while (hasLine(lines, idx, pull)) {
        const rawLine = stripQuoteMarkers(lines[idx], stripDepth, r);
        if (isBqLineInterrupted(rawLine, stripDepth, r, useFastBlockHr)) break;
        const [nextLine, nextLineWithoutTabs] = normListLine(rawLine, r, pedantic);
        if (endsListItem(nextLine, matchers, true)) break;
        const li = nextLineWithoutTabs.search(ro.nonSpaceChar);
        if (li === -1 || li >= itemIndent || li >= minParentIndent) break;
        addedRawLines.push(rawLine);
        addedTextLines.push(isSetextLazyContinuation(pedantic, prevLine, nextLine, r)
          ? nextLineWithoutTabs.replace(leadingUpToThreeSpaces, '')
          : nextLine);
        prevLine = nextLineWithoutTabs.slice(itemIndent);
        idx++;
      }

      if (!addedRawLines.length) break;
      const addedTextStr = addedTextLines.join('\n');
      const child = lastChild as Tokens.Text | Tokens.Paragraph;
      child.raw += (child.raw.endsWith('\n') ? '' : '\n') + addedTextStr;
      child.text += '\n' + addedTextStr;
      const lastInline = this.lexer.inlineQueue.at(-1);
      if (lastInline && lastInline.tokens === child.tokens) lastInline.src += '\n' + addedTextStr;
      appendListRaw(listToken, lastItem, addedRawLines.join('\n'), addedTextStr);
    }

    return idx;
  }

  blockquote(src: string): Tokens.Blockquote | undefined {
    const r = this.rules;
    const ro = r.other;
    const stockBq = r.block.blockquote === origBlockquote
      && ro.blockquoteStart === origBlockquoteStart;
    const useFastBlockHr = r.block.hr === origHr;
    const len = src.length;
    let lines: string[];
    let pull: LinePuller | undefined;
    if (stockBq) {
      let s = 0;
      while (s < 3 && src.charCodeAt(s) === 32) s++;
      if (src.charCodeAt(s) !== 62) return;
      lines = [];
      let pos = 0;
      let canLazy = false;
      pull = (targetIdx: number): boolean => {
        while (lines.length <= targetIdx && pos < len) {
          const nl = src.indexOf('\n', pos);
          const ln = nl === -1 ? src.slice(pos) : src.slice(pos, nl);
          if (origBlockquoteStart.test(ln)) {
            const after = ln.replace(BQ_STRIP_ONE, '');
            canLazy = !ro.blankLine.test(after)
              && !(lines.length === 0 && after.startsWith('    '));
            lines.push(ln);
          } else if (canLazy && !interruptsBlockquoteParagraph(ln, r, useFastBlockHr, nl !== -1)) {
            lines.push(ln);
          } else {
            pos = len;
            break;
          }
          pos = nl === -1 ? len : nl + 1;
        }
        return targetIdx < lines.length;
      };
    } else {
      const cap = r.block.blockquote.exec(src);
      if (!cap) return;
      lines = rtrim(cap[0], '\n').split('\n');
    }

    let idx = 0;
    const bqToken: Tokens.Blockquote = {
      type: 'blockquote',
      raw: '',
      tokens: [],
      text: '',
    };

    while (hasLine(lines, idx, pull)) {
      let inBlockquote = false;
      const chunkStart = idx;

      for (; hasLine(lines, idx, pull); idx++) {
        if (ro.blockquoteStart.test(lines[idx])) {
          inBlockquote = true;
        } else if (inBlockquote) {
          break;
        }
      }

      this.#appendBlockquoteChunk(bqToken, lines.slice(chunkStart, idx), true);

      const lastToken = bqToken.tokens.at(-1);
      if (isBlockquoteLeafTerminal(lastToken?.type) || !hasLine(lines, idx, pull)) break;

      if (lastToken?.type === 'blockquote' || lastToken?.type === 'list') {
        idx = this.#continueNestedInBlockquote(
          bqToken,
          lastToken as Tokens.Blockquote | Tokens.List,
          lines,
          idx,
          0,
          true,
          pull,
        );
        if (lastToken.type === 'blockquote') {
          if (hasLine(lines, idx, pull) && ro.blockquoteStart.test(lines[idx])) continue;
          break;
        }
        if (hasLine(lines, idx, pull) && !ro.blockquoteStart.test(lines[idx])) break;
      }
    }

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
      const taken = () => listSrc.length - src.length;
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
      let endsWithBlankLine = false;
      while (src) {
        let endEarly = false;
        let itemContents = '';
        if (!(cap = itemRegex.exec(src))) break;
        if (useFastBlockHr ? isHrLine(cap[0], 3) : r.block.hr.test(src)) break;

        const itemStart = taken();
        src = src.substring(cap[0].length);

        const firstLine = firstLineOf(cap[2]);
        const bulletIndent = cap[1].length;
        let line = pedantic
          ? expandTabs(firstLine, bulletIndent)
          : expandLeadingTabs(firstLine, r, bulletIndent);
        let nextLine = firstLineOf(src);
        let blankLine = !line.trim();

        let indent = 0;
        if (pedantic) {
          indent = 2;
          itemContents = line.trimStart();
        } else if (blankLine) {
          indent = bulletIndent + 1;
        } else {
          indent = line.search(ro.nonSpaceChar);
          indent = indent > 4 ? 1 : indent;
          itemContents = line.slice(indent);
          indent += bulletIndent;
        }

        if (blankLine && ro.blankLine.test(nextLine)) {
          src = src.substring(nextLine.length + 1);
          endEarly = true;
        }

        if (!endEarly) {
          const matchers = makeListMatchers(r, indent, pedantic);
          let lineIsLazy = false;

          while (src) {
            const rawLine = firstLineOf(src);
            const [normNext, nextLineWithoutTabs] = normListLine(rawLine, r, pedantic);
            nextLine = normNext;

            if (endsListItem(nextLine, matchers, true)) break;

            if (nextLineWithoutTabs.search(ro.nonSpaceChar) >= indent || !nextLine.trim()) {
              itemContents += '\n' + nextLineWithoutTabs.slice(indent);
              lineIsLazy = false;
            } else {
              if (!canLazyContinueList(line, blankLine, !itemContents.includes('\n'), lineIsLazy, pedantic, matchers, r)) {
                break;
              }
              itemContents += '\n' + (isSetextLazyContinuation(pedantic, line, nextLine, r)
                ? `    ${nextLineWithoutTabs.replace(leadingUpToThreeSpaces, '')}`
                : nextLine);
              lineIsLazy = true;
            }

            blankLine = !nextLine.trim();
            src = src.substring(rawLine.length + 1);
            line = nextLineWithoutTabs.slice(indent);
          }
        }

        const raw = listSrc.slice(itemStart, taken());

        if (!list.loose) {
          if (endsWithBlankLine) list.loose = true;
          else if (ro.doubleBlankLine.test(raw)) endsWithBlankLine = true;
        }

        list.items.push({
          type: 'list_item',
          raw,
          task: !!this.options.gfm && ro.listIsTask.test(itemContents),
          loose: false,
          text: itemContents,
          tokens: [],
        });
      }

      const lastItem = list.items.at(-1);
      if (!lastItem) return;
      lastItem.raw = lastItem.raw.trimEnd();
      lastItem.text = lastItem.text.trimEnd();
      list.raw = listSrc.slice(0, taken()).trimEnd();

      const iq = this.lexer.inlineQueue;
      const queueStarts: number[] = [];
      for (const item of list.items) {
        this.lexer.state.top = false;
        queueStarts.push(iq.length);
        item.tokens = this.lexer.blockTokens(item.text, []);
        if (!list.loose) {
          list.loose = item.tokens.some(t => t.type === 'space' && ro.anyLine.test(t.raw));
        }
      }

      for (let i = 0; i < list.items.length; i++) {
        const item = list.items[i];
        const itemToken = item.tokens[0];
        if (item.task && (itemToken?.type === 'text' || itemToken?.type === 'paragraph')) {
          item.text = item.text.replace(ro.listReplaceTask, '');
          stripTaskPrefix(itemToken as Tokens.Text | Tokens.Paragraph, iq, queueStarts[i], ro.listReplaceTask);

          const taskRaw = ro.listTaskCheckbox.exec(item.raw);
          if (taskRaw) {
            const checkboxToken: Tokens.Checkbox = {
              type: 'checkbox',
              raw: taskRaw[0] + ' ',
              checked: taskRaw[0] !== '[ ]',
            };
            item.checked = checkboxToken.checked;
            if (list.loose) attachLooseCheckbox(item, checkboxToken);
            else item.tokens.unshift(checkboxToken);
          }
        } else if (item.task) {
          item.task = false;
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
      if (this.lexer.state.lastToken?.type === 'paragraph' && !this.rules.other.htmlBeginRegex(4).test(src)) {
        return;
      }

      const raw = trimTrailingBlankLines(cap[0]);
      const token: Tokens.HTML = {
        type: 'html',
        block: true,
        raw,
        pre: cap[1] === 'pre' || cap[1] === 'script' || cap[1] === 'style',
        text: raw,
      };
      return token;
    }
  }

  def(src: string): Tokens.Def | undefined {
    const r = this.rules;
    const cap = r.block.def.exec(src);
    if (cap) {
      if (!r.other.startAngleBracket.test(cap[2]) && findClosingBracket(cap[2], '()') !== -1) return;
      const ap = r.inline.anyPunctuation;
      return {
        type: 'def',
        tag: normalizeLabel(cap[1]),
        raw: rtrim(cap[0], '\n'),
        href: cap[2] ? cap[2].replace(r.other.hrefBrackets, '$1').replace(ap, '$1') : '',
        title: cap[3] ? cap[3].substring(1, cap[3].length - 1).replace(ap, '$1') : cap[3],
      };
    }
  }

  table(src: string): Tokens.Table | undefined {
    const ro = this.rules.other;
    let parsed: [string[], string[]] | undefined;
    const tableRule = this.rules.block.table;
    if (this.options.gfm && !this.options.pedantic && (tableRule === origTable || !(tableRule instanceof RegExp))) {
      if (tableRule === origTable) {
        const nl = src.indexOf('\n');
        if (nl === -1) return;
        TBL_L2.lastIndex = nl + 1;
        if (!TBL_L2.test(src)) return;
      }
      const header = ro.tableHeader.exec(src);
      if (!header || !(parsed = parseTableHeader(header[1], header[2], ro))) {
        return;
      }
    }
    const cap = tableRule.exec(src);
    if (!cap) {
      return;
    }

    parsed ??= parseTableHeader(cap[1], cap[2], ro);
    if (!parsed) {
      // delimiter row must have a pipe (|) or colon (:) and matching column counts
      return;
    }

    const [headers, aligns] = parsed;
    const rows = cap[3]?.trim() ? cap[3].replace(ro.tableRowBlankLine, '').split('\n') : [];

    const item: Tokens.Table = {
      type: 'table',
      raw: rtrim(cap[0], '\n'),
      header: [],
      align: [],
      rows: [],
    };

    for (const align of aligns) {
      item.align.push(
        ro.tableAlignRight.test(align)
          ? 'right'
          : ro.tableAlignCenter.test(align)
            ? 'center'
            : ro.tableAlignLeft.test(align)
              ? 'left'
              : null,
      );
    }

    const toCell = (header: boolean) => (text: string, i: number): Tokens.TableCell => ({
      text,
      tokens: this.lexer.inline(text),
      header,
      align: item.align[i],
    });
    const toBodyCell = toCell(false);
    item.header = headers.map(toCell(true));
    item.rows = rows.map(row => splitCells(row, item.header.length).map(toBodyCell));

    return item;
  }

  lheading(src: string): Tokens.Heading | undefined {
    const cap = this.rules.block.lheading.exec(src);
    if (cap) {
      const text = cap[1].trim();
      return {
        type: 'heading',
        raw: rtrim(cap[0], '\n'),
        depth: cap[2].charAt(0) === '=' ? 1 : 2,
        text,
        tokens: this.lexer.inline(text),
      };
    }
  }

  paragraph(src: string): Tokens.Paragraph | undefined {
    const cap = this.rules.block.paragraph.exec(src);
    if (cap) {
      const text = cap[1].charAt(cap[1].length - 1) === '\n'
        ? cap[1].slice(0, -1)
        : cap[1];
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
      let raw = cap[0];
      let text = cap[0];
      // Indented code cannot interrupt the text, so indented lines continue it
      // up to the next blank line
      const continuation = this.rules.other.textIndentedContinuation.exec(src.slice(raw.length));
      if (continuation) {
        raw += continuation[0];
        text += continuation[0].replace(this.rules.other.codeRemoveIndent, '');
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
      const st = this.lexer.state;
      const ro = this.rules.other;
      if (!st.inLink && ro.startATag.test(cap[0])) {
        st.inLink = true;
      } else if (st.inLink && ro.endATag.test(cap[0])) {
        st.inLink = false;
      }
      if (!st.inRawBlock && ro.startPreScriptTag.test(cap[0])) {
        st.inRawBlock = true;
      } else if (st.inRawBlock && ro.endPreScriptTag.test(cap[0])) {
        st.inRawBlock = false;
      }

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
      ? st.pedParenLine
      : undefined;
    if (pedLine) {
      const open = (pedLabelOpen ??= new RegExp(origPedanticLink.source.slice(0, -7))).exec(src);
      if (!open) return;
      const full = pedLine[0];
      const openEnd = open[0].length;
      const pos = full.length - src.length;
      const start = pos + openEnd;
      if (start < pedLine[2] || (pedLine[1] !== -1 && pedLine[1] < start)) {
        pedLine[1] = full.indexOf(')', start);
      }
      if (start < pedLine[2] || start >= pedLine[3]) {
        PED_LINE_BREAK_RE.lastIndex = start;
        const br = PED_LINE_BREAK_RE.exec(full);
        pedLine[2] = start;
        pedLine[3] = br ? br.index : full.length;
      }
      if (pedLine[1] !== -1 && pedLine[1] < pedLine[3]) {
        const close = pedLine[1] - pos;
        for (let j = openEnd; j < close; j++) {
          const c = src.charCodeAt(j);
          if (c === 92) {
            if (++j === close) return;
          } else if (c === 40) return;
        }
        cap = [src.slice(0, close + 1), open[1], src.slice(openEnd, close)];
      }
    }
    cap ??= ri.link.exec(src);
    if (cap) {
      const ro = r.other;
      const isImg = cap[0].charCodeAt(0) === 33;
      if (!pedantic && isLabelEndInsideToken(src, cap[1], isImg ? 2 : 1, r)) return;

      const trimmedUrl = cap[2].trim();
      if (!pedantic && ro.startAngleBracket.test(trimmedUrl)) {
        if (!ro.endAngleBracket.test(trimmedUrl)
          || (trimmedUrl.length - rtrim(trimmedUrl.slice(0, -1), '\\').length) % 2 === 0) return;
      } else {
        const lastParenIndex = findClosingBracket(cap[2], '()');
        if (lastParenIndex === -2) return;
        if (lastParenIndex > -1) {
          cap[2] = cap[2].substring(0, lastParenIndex);
          cap[0] = cap[0].substring(0, (isImg ? 5 : 4) + cap[1].length + lastParenIndex).trim();
          cap[3] = '';
        }
      }
      if ((cap[0].length - rtrim(cap[0].slice(0, -1), '\\').length) % 2 === 0) return;
      let href = cap[2];
      let title = '';
      if (pedantic) {
        const link = ro.pedanticHrefTitle.exec(href);
        if (link) {
          href = link[1];
          title = link[3];
        }
      } else if (cap[3]) {
        title = cap[3].slice(1, -1);
      }

      href = href.trim();
      if (ro.startAngleBracket.test(href)) {
        href = pedantic && !ro.endAngleBracket.test(trimmedUrl) ? href.slice(1) : href.slice(1, -1);
      }
      const anyPunct = ri.anyPunctuation;
      return outputLink(cap, {
        href: href ? href.replace(anyPunct, '$1') : href,
        title: title ? title.replace(anyPunct, '$1') : title,
      }, cap[0], this.lexer, r);
    }
  }

  reflink(src: string, links: Links): Tokens.Link | Tokens.Image | Tokens.Text | undefined {
    const first = src.charCodeAt(0);
    if (first !== 91 && first !== 33) return; // [ or !
    const r = this.rules;
    const ri = r.inline;
    const cap = ri.reflink.exec(src) || ri.nolink.exec(src);
    if (cap) {
      if (!this.options.pedantic && isLabelEndInsideToken(src, cap[1], cap[0].charCodeAt(0) === 33 ? 2 : 1, r)) return;
      const label = normalizeLabel(cap[2] || cap[1]);
      const link = Object.hasOwn(links, label) ? links[label] : undefined;
      if (!link) {
        const text = cap[0].charAt(0);
        return { type: 'text', raw: text, text };
      }
      return outputLink(cap, link, cap[0], this.lexer, r);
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
    const st = this.lexer.state;
    const pedantic = !!this.options.pedantic;
    if (!after) {
      setEmSkip(st, maskedSrc, srcStart, lLength, first);
      return;
    }

    const delimChar = first === 42 ? '*' : '_';
    const midRun = prevChar === delimChar;
    let runStart = srcStart;
    if (!pedantic) {
      while (runStart > 0 && maskedSrc.charCodeAt(runStart - 1) === first) {
        runStart--;
      }
    }
    const runPrevChar = lastCodePoint(maskedSrc, runStart);
    const runPrevPunct = runPrevChar === '*' || runPrevChar === '_' || !!ri.punctuation.exec(runPrevChar);
    if (runStart < srcStart) {
      prevChar = runPrevChar;
    }
    const prevPunct = runStart < srcStart
      ? runPrevPunct
      : prevChar === '*' || prevChar === '_' || !!ri.punctuation.exec(prevChar);

    // _ can't be between two alphanumerics; punct-after-delim needs punct/start before it
    const nextChar = match[1] || match[3] || '';
    if ((match[4] && prevChar.match(this.rules.other.unicodeAlphaNumeric)) || (nextChar && prevChar && !prevPunct)) {
      if (pedantic ? first === 95 : runPrevChar === prevChar) setEmSkip(st, maskedSrc, srcStart, lLength, first);
      return;
    }

    const runLength = srcStart - runStart + lLength;
    const openerCanClose = !pedantic && !!runPrevChar.trim()
      && (!!nextChar || (first === 42 && !runPrevPunct));
    const slot: 0 | 1 = first === 42 ? 0 : 1;
    const endReg = slot === 0 ? ri.emStrongRDelimAst : ri.emStrongRDelimUnd;
    const hit = scanDelimClose(
      this, maskedSrc, srcStart, slot, lLength, endReg,
      runLength, openerCanClose, midRun, pedantic, st,
    );
    if (!hit) return;
    const raw = src.slice(0, hit[0]);
    const isEm = Math.min(lLength, hit[1]) % 2;
    const text = isEm ? raw.slice(1, -1) : raw.slice(2, -2);
    return {
      type: isEm ? 'em' : 'strong',
      raw,
      text,
      tokens: this.lexer.inlineTokens(text),
    };
  }

  codespan(src: string): Tokens.Codespan | undefined {
    if (src.charCodeAt(0) !== 96) return; // `
    const cap = this.rules.inline.code.exec(src);
    if (cap) {
      const ro = this.rules.other;
      let text = cap[2].replace(ro.newLineCharGlobal, ' ');
      if (ro.nonSpaceChar.test(text) && ro.startingSpaceChar.test(text) && ro.endingSpaceChar.test(text)) {
        text = text.substring(1, text.length - 1);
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
    if (!match || (match[1] && prevChar && !ri.punctuation.exec(prevChar))) return;

    let lLength = 1;
    while (lLength < match[0].length && match[0].charCodeAt(lLength) === 126) lLength++;
    const hit = scanDelimClose(this, maskedSrc, maskedSrc.length - src.length, 2, lLength, ri.delRDelim);
    if (!hit) return;
    const raw = src.slice(0, hit[0]);
    const text = raw.slice(lLength, -lLength);
    return {
      type: 'del',
      raw,
      text,
      tokens: this.lexer.inlineTokens(text),
    };
  }

  autolink(src: string): Tokens.Link | undefined {
    if (src.charCodeAt(0) !== 60) return; // <
    const cap = this.rules.inline.autolink.exec(src);
    if (cap) {
      const text = cap[1];
      const href = cap[2] === '@' ? 'mailto:' + text : text;

      return {
        type: 'link',
        raw: cap[0],
        text,
        href,
        autolink: true,
        tokens: [
          {
            type: 'text',
            raw: text,
            text,
          },
        ],
      };
    }
  }

  url(src: string): Tokens.Link | undefined {
    let cap;
    if (cap = this.rules.inline.url.exec(src)) {
      let text, href;
      if (cap[2] === '@') {
        text = cap[0];
        href = 'mailto:' + text;
      } else {
        // do extended autolink path validation
        const backpedalRule = this.rules.inline._backpedal;
        if (backpedalRule === origBackpedal
          || (backpedalRule.source === origBackpedal.source && backpedalRule.flags === origBackpedal.flags)) {
          cap[0] = backpedalUrl(cap[0]);
        } else {
          let prevCapZero;
          do {
            prevCapZero = cap[0];
            cap[0] = backpedalRule.exec(cap[0])?.[0] ?? '';
          } while (prevCapZero !== cap[0]);
        }
        if (!cap[0]) {
          return;
        }
        text = cap[0];
        if (cap[1] === 'www.') {
          href = 'http://' + cap[0];
        } else {
          href = cap[0];
        }
      }
      return {
        type: 'link',
        raw: cap[0],
        text,
        href,
        autolink: true,
        tokens: [
          {
            type: 'text',
            raw: text,
            text,
          },
        ],
      };
    }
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
