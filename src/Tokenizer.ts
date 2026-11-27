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
  cachedLastPossibleEmStrongCloserIndex,
  cachedLastPossibleDelCloserIndex,
  canMatchTagAt,
  findClosingBackticks,
} from './helpers.ts';
import type { BacktickState, HtmlCloserHints } from './helpers.ts';
import {
  origBackpedal,
  origBlockquote,
  origBlockquoteSetextReplace2,
  origHr,
  origHrRegex,
  origInlineCode,
  origLheading,
  origList,
  origNestedBlockMarker,
  origPedanticLink,
  origPedanticParagraph,
  origTag,
} from './rules.ts';
import type { Rules } from './rules.ts';
import type { _Lexer } from './Lexer.ts';
import type { Links, Tokens, Token } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

const PED_LINE_BREAK_RE = /[\n\r\u2028\u2029]/g;
const PED_SETEXT_RE = /\n {0,3}(?:=+|-+)[ \t]*(?:\n|$)/;
let pedLabelOpen: RegExp | undefined;
let pedParaNoLheading: RegExp | undefined;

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
      if (stockCode) {
        const spanEnd = findClosingBackticks(label, i, bt ??= [null, 0], true);
        result += label.slice(i, spanEnd);
        i = spanEnd - 1;
        continue;
      }
      const code = rules.inline.code.exec(label.slice(i));
      if (code) {
        result += code[0];
        i += code[0].length - 1;
        continue;
      }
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

  const outerInLink = lexer.state.inLink;
  const outerLinkEmitted = lexer.state.linkEmitted;
  const outerInRawBlock = lexer.state.inRawBlock;
  lexer.state.inLink = true;
  lexer.state.linkEmitted = false;
  const tokens = lexer.inlineTokens(text);
  const textHasLink = lexer.state.linkEmitted;
  lexer.state.linkEmitted = outerLinkEmitted;
  lexer.state.inLink = outerInLink;

  if (!isImage) {
    // CommonMark: "Links may not contain other links, at any level of nesting."
    // Bail so the caller falls through to text and the inner link is the one kept.
    // Images are exempt: their text is flattened into an alt attribute.
    if (textHasLink) {
      // these tokens are discarded, so undo the raw-block state they opened;
      // leaving it set would suppress escaping for the text that is re-scanned
      lexer.state.inRawBlock = outerInRawBlock;
      return;
    }
    lexer.state.linkEmitted = true;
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
  const matchIndentToCode = raw.match(rules.other.indentCodeCompensation);

  if (matchIndentToCode === null) {
    return text;
  }

  const indent = matchIndentToCode[1].length;

  return text
    .split('\n')
    .map(node => {
      const matchIndentInNode = node.match(rules.other.beginningSpace);
      if (matchIndentInNode === null) {
        return node;
      }

      const [indentInNode] = matchIndentInNode;
      const tab = indentInNode.indexOf('\t');
      if (tab !== -1 && tab < indent) {
        if (canExpandTabs) {
          // The fence indent is at most three spaces. A tab within that indent
          // reaches column four, leaving the remaining columns as code content.
          return ' '.repeat(4 - indent) + node.slice(tab + 1);
        }
        // Container tokens lack the original tab column. Keep their existing
        // behavior for lines whose indentation ends inside a tab.
        if (raw[indent] === '~') {
          return node;
        }
      }

      // Up to the fence's own indentation is removed from each line, so a line
      // indented less than the fence loses whatever indentation it has.
      return node.slice(Math.min(indentInNode.length, indent));
    })
    .join('\n');
}

function isLabelEndInsideToken(src: string, label: string, labelStart: number, rules: Rules) {
  if (!label.includes('<')) {
    return false;
  }

  const stockCode = rules.inline.code === origInlineCode;
  const stockTag = rules.inline.tag === origTag;
  let bt: BacktickState | null = null;
  let htmlHints: HtmlCloserHints | null = null;

  for (let i = 0; i < label.length; i++) {
    if (label[i] === '\\') {
      i++;
      continue;
    }

    if (label[i] === '`') {
      if (stockCode) {
        i = findClosingBackticks(label, i, bt ??= [null, 0], true) - 1;
        continue;
      }
      const code = rules.inline.code.exec(label.slice(i));
      if (code) {
        i += code[0].length - 1;
        continue;
      }
    }

    if (label[i] !== '<') {
      continue;
    }

    const pos = labelStart + i;
    const tokenSrc = src.slice(pos);
    const token = ((!stockTag || canMatchTagAt(src, pos, htmlHints ??= [-2, -2, -2, -2]))
      ? rules.inline.tag.exec(tokenSrc)
      : null) || rules.inline.autolink.exec(tokenSrc);
    if (!token) {
      continue;
    }

    if (token[0].length > label.length - i) {
      return true;
    }
    i += token[0].length - 1;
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
    switch (url.charCodeAt(end - 1)) {
      case 33: // !
      case 34: // "
      case 39: // '
      case 42: // *
      case 44: // ,
      case 46: // .
      case 58: // :
      case 63: // ?
      case 95: // _
      case 126: // ~
        end--;
        break;
      case 41: // )
        if (openParens === -1) {
          openParens = 0;
          for (let i = 0; i < end; i++) {
            const c = url.charCodeAt(i);
            if (c === 40 /* ( */) {
              openParens++;
            } else if (c === 41 /* ) */) {
              closeParens++;
            }
          }
        }
        if (closeParens > openParens) {
          closeParens--;
          end--;
          break;
        }
        return end === url.length ? url : url.slice(0, end);
      case 59: { // ;
        let i = end - 2;
        while (i >= 0 && isAsciiAlnum(url.charCodeAt(i))) {
          i--;
        }
        if (i < end - 2 && i >= 0 && url.charCodeAt(i) === 38 /* & */) {
          end = i;
          break;
        }
        end--;
        if (i < end - 1) {
          return url.slice(0, end);
        }
        break;
      }
      default:
        return end === url.length ? url : url.slice(0, end);
    }
  }

  return end === url.length ? url : url.slice(0, end);
}

const nestedBlockMarkerSticky = / {0,3}(?:(?:[*+-]|\d{1,9}[.)])(?: |$)|> ?)/y;
const listBulletPrefix = /^ {0,3}(?:[*+-]|\d{1,9}[.)])/;
const setextUnderlineLine = /^ {0,3}(?:=+|-+) *$/;
const setextUnderlineWithTabs = /^ {0,3}(?:=+|-+)[ \t]*$/;
const leadingUpToThreeSpaces = /^ {0,3}/;

function convertListToLoose(list: Tokens.List): void {
  list.loose = true;
  for (const item of list.items) {
    if (!item.loose) {
      item.loose = true;
      if (item.task && item.tokens[0]?.type === 'checkbox') {
        const checkboxToken = item.tokens.shift() as Tokens.Checkbox;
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

/**
 * Linear-time (O(1) fail on non-HR endings) equivalent of
 * `/^ {0,maxSpaces}((?:-[ \t]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})(?:\n+|$)/`.
 */
function isHrLine(str: string, maxSpaces: number, lineEnd?: number): boolean {
  let end = lineEnd ?? str.length;
  while (end > 0 && str.charCodeAt(end - 1) === 10 /* \n */) {
    end--;
  }
  while (end > 0) {
    const c = str.charCodeAt(end - 1);
    if (c === 32 /* ' ' */ || c === 9 /* '\t' */) {
      end--;
    } else {
      break;
    }
  }
  if (end < 3) {
    return false;
  }
  const hrChar = str.charCodeAt(end - 1);
  if (hrChar !== 45 /* - */ && hrChar !== 95 /* _ */ && hrChar !== 42 /* * */) {
    return false;
  }

  let start = 0;
  while (start < end && start < maxSpaces && str.charCodeAt(start) === 32 /* ' ' */) {
    start++;
  }
  if (start >= end || str.charCodeAt(start) !== hrChar) {
    return false;
  }

  let count = 0;
  for (let i = start; i < end; i++) {
    const c = str.charCodeAt(i);
    if (c === hrChar) {
      count++;
    } else if (c !== 32 /* ' ' */ && c !== 9 /* '\t' */) {
      return false;
    }
  }
  return count >= 3;
}

function processBlockquoteChunk(currentLines: string[], currentRaw: string, expandColumns: boolean, rules: Rules): string {
  return (expandColumns ? expandBlockquoteTabs(currentLines) : currentRaw)
    // a tab right after the block quote marker runs to the next tab stop, and
    // the marker only consumes one space of it; the rest is content.
    // After a space the marker consumes it whole, so later tabs stay literal.
    .replace(
      rules.other.blockquoteMarkerWhitespace,
      (_: string, marker: string, whitespace: string) => marker + expandTabs(whitespace, marker.length),
    )
    // precede setext continuation with 4 spaces so it isn't a setext
    .replace(rules.other.blockquoteSetextReplace, '\n    $1')
    .replace(rules.other.blockquoteSetextReplace2, '');
}

/**
 * Strip up to `depth` leading ` {0,3}>[ \t]?` blockquote markers from a single line.
 * O(1) zero-allocation fast path when `line` does not start with a quote marker.
 */
function stripQuoteMarkers(line: string, depth: number, rules: Rules): string {
  if (depth <= 0) {
    return line;
  }
  if (rules.other.blockquoteSetextReplace2 !== origBlockquoteSetextReplace2) {
    let result = line;
    for (let d = 0; d < depth; d++) {
      const next = result.replace(rules.other.blockquoteSetextReplace2, '');
      if (next === result) {
        break;
      }
      result = next;
    }
    return result;
  }
  let pos = 0;
  const len = line.length;
  for (let d = 0; d < depth; d++) {
    let spaces = 0;
    while (pos + spaces < len && spaces < 3 && line.charCodeAt(pos + spaces) === 32 /* ' ' */) {
      spaces++;
    }
    if (pos + spaces >= len || line.charCodeAt(pos + spaces) !== 62 /* '>' */) {
      break;
    }
    pos += spaces + 1;
    if (pos < len) {
      const next = line.charCodeAt(pos);
      if (next === 32 /* ' ' */ || next === 9 /* '\t' */) {
        pos++;
      }
    }
  }
  return pos === 0 ? line : line.slice(pos);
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

/**
 * Single-line equivalent of the `blockquoteParagraph` interruption lookahead in `rules.ts`.
 * 4+ leading spaces remain allowed as lazy paragraph continuation (CommonMark Ex. 238).
 */
function interruptsBlockquoteParagraph(line: string, rules: Rules, useFastBlockHr: boolean): boolean {
  const len = line.length;
  let pos = 0;
  let spaces = 0;
  while (pos < len) {
    const c = line.charCodeAt(pos);
    if (c === 32 /* ' ' */) {
      spaces++;
      pos++;
    } else if (c === 9 /* '\t' */) {
      spaces += 4;
      pos++;
    } else {
      break;
    }
  }
  if (pos >= len) {
    return true;
  }
  if (spaces > 3) {
    return false;
  }
  switch (line.charCodeAt(pos)) {
    case 35: // #
      return rules.other.headingBeginRegex(4).test(line);
    case 42: // *
    case 45: // -
      return (useFastBlockHr ? isHrLine(line, 3) : rules.block.hr.test(line))
        || rules.other.blockquoteListItemStart.test(line);
    case 95: // _
      return useFastBlockHr ? isHrLine(line, 3) : rules.block.hr.test(line);
    case 43: // +
    case 48:
    case 49:
    case 50:
    case 51:
    case 52:
    case 53:
    case 54:
    case 55:
    case 56:
    case 57: // 0-9
      return rules.other.blockquoteListItemStart.test(line);
    case 96: // `
    case 126: // ~
      return rules.other.blockquoteFenceOpen.test(line);
    case 60: // <
      return rules.other.htmlBeginRegex(4).test(line);
    default:
      return false;
  }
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
    const lineLen = line.length;
    let trimEnd = lineLen;
    while (trimEnd > 0 && line.charCodeAt(trimEnd - 1) === 32 /* ' ' */) {
      trimEnd--;
    }
    const suffixChar = trimEnd > 0 ? line.charCodeAt(trimEnd - 1) : 0;
    let hrRegionStart = lineLen;
    let hrRemaining = 0;
    if (suffixChar === 45 /* - */ || suffixChar === 95 /* _ */ || suffixChar === 42 /* * */) {
      let k = trimEnd;
      while (k > 0) {
        const c = line.charCodeAt(k - 1);
        if (c === suffixChar) {
          hrRemaining++;
          k--;
        } else if (c === 32 /* ' ' */) {
          k--;
        } else {
          break;
        }
      }
      hrRegionStart = k;
    }

    let pos = 0;
    while (pos < lineLen) {
      if (pos >= hrRegionStart && hrRemaining >= 3) {
        let sp = 0;
        while (pos + sp < trimEnd && sp < hrMaxSpaces && line.charCodeAt(pos + sp) === 32 /* ' ' */) {
          sp++;
        }
        if (pos + sp < trimEnd && line.charCodeAt(pos + sp) === suffixChar) {
          break;
        }
      }
      nestedBlockMarkerSticky.lastIndex = pos;
      const marker = nestedBlockMarkerSticky.exec(line);
      if (!marker) {
        break;
      }
      const nextPos = pos + marker[0].length;
      if (nextPos > hrRegionStart) {
        const countStart = pos > hrRegionStart ? pos : hrRegionStart;
        for (let j = countStart; j < nextPos; j++) {
          if (line.charCodeAt(j) === suffixChar) {
            hrRemaining--;
          }
        }
      }
      pos = nextPos;
    }
    return pos > 0 ? line.slice(pos) : line;
  }

  let lastBlock = line;
  let marker;
  while (!(useFastHr ? isHrLine(lastBlock, hrMaxSpaces) : hrRegex.test(lastBlock))
    && (marker = rules.other.nestedBlockMarker.exec(lastBlock))) {
    lastBlock = lastBlock.slice(marker[0].length);
  }
  return lastBlock;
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
  const expanded = afterBullet.replace(rules.other.leadingSpaceTab, ws => expandTabs(ws, bulletIndent));
  if (!expanded.trim()) {
    return bulletIndent + 1;
  }
  let contentIndent = expanded.search(rules.other.nonSpaceChar);
  if (contentIndent > 4) {
    contentIndent = 1;
  }
  return bulletIndent + contentIndent;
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

      // remove trailing #s
      if (this.rules.other.endingHash.test(text)) {
        const trimmed = rtrim(text, '#');
        if (this.options.pedantic) {
          text = trimmed.trim();
        } else if (!trimmed || this.rules.other.endingSpaceTabChar.test(trimmed)) {
          // CommonMark requires a space or tab before trailing #s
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
    canContinueBq: boolean,
    canContinueList: boolean,
  ): void {
    let offset = 0;
    let lastChild = lastItem.tokens.at(-1);

    if (lastChild?.type === 'blockquote' && canContinueBq) {
      const innerBq = lastChild as Tokens.Blockquote;
      offset = this.#continueBlockquote(innerBq, dedentedLines, 0, 0, true);
    } else if (lastChild?.type === 'list' && canContinueList) {
      const innerList = lastChild as Tokens.List;
      offset = this.#continueList(innerList, dedentedLines, 0, 0);
    }

    if (offset >= dedentedLines.length) {
      return;
    }

    const firstRemaining = dedentedLines[offset];
    let remainingStr = dedentedLines.slice(offset).join('\n');
    lastChild = lastItem.tokens.at(-1);
    const prevWasList = lastChild?.type === 'list' ? lastChild as Tokens.List : undefined;
    const startsWithBlank = this.rules.other.blankLine.test(firstRemaining);
    let savedCheckbox: Tokens.Checkbox | undefined;

    if (!startsWithBlank && (lastChild?.type === 'html' || lastChild?.type === 'code' || lastChild?.type === 'table')) {
      // Re-lex only the trailing leaf block (e.g. open HTML/fence, adjacent indented code, or GFM table rows).
      const oldChild = lastChild;
      lastItem.tokens.pop();
      if (oldChild.type === 'table') {
        const oldTable = oldChild as Tokens.Table;
        const tableCellTokens = new Set<Token[]>();
        for (const cell of oldTable.header) {
          tableCellTokens.add(cell.tokens);
        }
        for (const row of oldTable.rows) {
          for (const cell of row) {
            tableCellTokens.add(cell.tokens);
          }
        }
        const inlineQueue = this.lexer.inlineQueue;
        while (inlineQueue.length > 0 && tableCellTokens.has(inlineQueue[inlineQueue.length - 1].tokens)) {
          inlineQueue.pop();
        }
      }
      const oldRaw = oldChild.raw;
      remainingStr = (oldRaw.endsWith('\n') ? oldRaw : oldRaw + '\n') + remainingStr;
      lastChild = lastItem.tokens.at(-1);
    } else if (!startsWithBlank && (lastChild?.type === 'text' || lastChild?.type === 'paragraph')) {
      // Check if dedentedLines can promote the trailing paragraph/text into a setext heading or GFM table.
      let needsRelex = !!(this.options.gfm && !this.options.pedantic && this.rules.other.tableDelimiter.test(firstRemaining));
      if (!needsRelex) {
        for (let i = offset; i < dedentedLines.length; i++) {
          const dLine = dedentedLines[i];
          if (this.rules.other.blankLine.test(dLine)) {
            break;
          }
          if (setextUnderlineWithTabs.test(dLine)) {
            needsRelex = true;
            break;
          }
        }
      }
      if (needsRelex) {
        const oldText = lastItem.tokens.pop() as Tokens.Text | Tokens.Paragraph;
        const inlineQueue = this.lexer.inlineQueue;
        if (inlineQueue.length > 0 && inlineQueue[inlineQueue.length - 1].tokens === oldText.tokens) {
          inlineQueue.pop();
        }
        let oldRaw = oldText.raw;
        if (lastItem.task) {
          if (lastItem.tokens.length === 0 && oldText.tokens && oldText.tokens[0]?.type === 'checkbox') {
            savedCheckbox = oldText.tokens[0] as Tokens.Checkbox;
          } else if (lastItem.tokens.length === 1 && lastItem.tokens[0].type === 'checkbox') {
            savedCheckbox = lastItem.tokens.pop() as Tokens.Checkbox;
            oldRaw = savedCheckbox.raw + oldRaw;
          }
        }
        remainingStr = (oldRaw.endsWith('\n') ? oldRaw : oldRaw + '\n') + remainingStr;
        lastChild = lastItem.tokens.at(-1);
      }
    } else if (startsWithBlank && lastItem.tokens.length > 0) {
      // Preserve the blank-line separator between the existing item content and new lines
      remainingStr = '\n' + remainingStr;
    }

    // Preserve loose-task checkbox stripping if Lexer.blockTokens merges new text
    // into a first-item text/paragraph token whose `text` includes the checkbox prefix.
    const prevChild = (lastChild?.type === 'text' || lastChild?.type === 'paragraph')
      ? lastChild as Tokens.Text | Tokens.Paragraph
      : undefined;
    const prevChildWasParagraph = prevChild?.type === 'paragraph';
    const prevChildTextLen = prevChild ? prevChild.text.length : 0;
    const prevInline = prevChild ? this.lexer.inlineQueue.at(-1) : undefined;
    const preserveInlinePrefix = !!(prevChild && prevInline && prevInline.tokens === prevChild.tokens && prevInline.src !== prevChild.text);
    const prevInlineSrc = preserveInlinePrefix && prevInline ? prevInline.src : '';

    // Temporarily treat a loose-list trailing `paragraph` back as `text` while
    // `blockTokens(..., top = false)` runs so continuation lines merge identically
    // to `Tokenizer.list`'s first pass before loose conversion.
    if (prevChildWasParagraph && prevChild) {
      (prevChild as unknown as Tokens.Text).type = 'text';
    }

    const wasLoose = listToken.loose;
    const oldTokenCount = lastItem.tokens.length;
    const queueStart = this.lexer.inlineQueue.length;
    const top = this.lexer.state.top;
    this.lexer.state.top = false;
    try {
      this.lexer.blockTokens(remainingStr, lastItem.tokens, false);
    } finally {
      this.lexer.state.top = top;
      if (prevChildWasParagraph && prevChild) {
        (prevChild as unknown as Tokens.Paragraph).type = 'paragraph';
      }
    }

    if (preserveInlinePrefix && prevChild && prevInline && prevChild.text.length > prevChildTextLen) {
      prevInline.src = prevInlineSrc + prevChild.text.slice(prevChildTextLen);
    }

    // Merge a directly following same-marker list back into prevWasList (e.g. indented sibling bullet)
    if (prevWasList && !startsWithBlank && oldTokenCount < lastItem.tokens.length) {
      const nextTok = lastItem.tokens[oldTokenCount];
      if (nextTok.type === 'list') {
        const nextList = nextTok as Tokens.List;
        const sameKind = prevWasList.ordered === nextList.ordered && (
          this.options.pedantic
          || (prevWasList.ordered
            ? firstLineOf(prevWasList.raw).trimStart().replace(/^\d+/, '')[0] === firstLineOf(nextList.raw).trimStart().replace(/^\d+/, '')[0]
            : firstLineOf(prevWasList.raw).trimStart()[0] === firstLineOf(nextList.raw).trimStart()[0])
        );
        if (sameKind) {
          prevWasList.items.push(...nextList.items);
          prevWasList.raw += '\n' + nextList.raw;
          if (prevWasList.loose || nextList.loose) {
            convertListToLoose(prevWasList);
          }
          lastItem.tokens.splice(oldTokenCount, 1);
        }
      }
    }

    if (!listToken.loose) {
      for (let i = oldTokenCount; i < lastItem.tokens.length; i++) {
        const tok = lastItem.tokens[i];
        if (tok.type === 'space' && this.rules.other.anyLine.test(tok.raw)) {
          listToken.loose = true;
          break;
        }
      }
    }

    if (savedCheckbox) {
      const firstTok = lastItem.tokens[0];
      if (firstTok && (firstTok.type === 'text' || firstTok.type === 'paragraph')) {
        firstTok.raw = firstTok.raw.replace(this.rules.other.listReplaceTask, '');
        firstTok.text = firstTok.text.replace(this.rules.other.listReplaceTask, '');
        const inlineQueue = this.lexer.inlineQueue;
        for (let j = queueStart; j < inlineQueue.length; j++) {
          if (inlineQueue[j].tokens === firstTok.tokens) {
            inlineQueue[j].src = inlineQueue[j].src.replace(this.rules.other.listReplaceTask, '');
            break;
          }
        }
        if (listToken.loose && 'tokens' in firstTok && firstTok.tokens) {
          firstTok.raw = savedCheckbox.raw + firstTok.raw;
          firstTok.text = savedCheckbox.raw + firstTok.text;
          firstTok.tokens.unshift(savedCheckbox);
        } else {
          lastItem.tokens.unshift(savedCheckbox);
        }
      } else {
        lastItem.task = false;
        delete lastItem.checked;
      }
    }

    if (listToken.loose) {
      if (!wasLoose) {
        convertListToLoose(listToken);
      } else {
        for (let i = oldTokenCount; i < lastItem.tokens.length; i++) {
          if (lastItem.tokens[i].type === 'text') {
            lastItem.tokens[i].type = 'paragraph';
          }
        }
      }
    }
  }

  #continueBlockquote(
    bqToken: Tokens.Blockquote,
    lines: string[],
    startIdx: number,
    stripDepth: number,
    allowQuoted = true,
  ): number {
    let idx = startIdx;
    const useFastBlockHr = this.rules.block.hr === origHr;
    const canContinueBq = this.blockquote === _Tokenizer.prototype.blockquote
      && this.rules.block.blockquote === origBlockquote;
    const canContinueList = this.list === _Tokenizer.prototype.list
      && this.rules.block.list === origList;

    while (idx < lines.length) {
      const line = stripQuoteMarkers(lines[idx], stripDepth, this.rules);

      if (this.rules.other.blockquoteStart.test(line)) {
        if (!allowQuoted) {
          break;
        }
        const chunkLines: string[] = [];
        while (idx < lines.length) {
          const stripped = stripQuoteMarkers(lines[idx], stripDepth, this.rules);
          if (this.rules.other.blockquoteStart.test(stripped)) {
            chunkLines.push(stripped);
            idx++;
          } else {
            break;
          }
        }
        const chunkRaw = chunkLines.join('\n');
        const chunkText = processBlockquoteChunk(chunkLines, chunkRaw, false, this.rules);
        bqToken.raw = bqToken.raw ? `${bqToken.raw}\n${chunkRaw}` : chunkRaw;
        bqToken.text = bqToken.text ? `${bqToken.text}\n${chunkText}` : chunkText;

        const mergeFirstParagraph = !this.rules.other.blankLine.test(firstLineOf(chunkText));
        const top = this.lexer.state.top;
        const outerInBlockquote = this.lexer.state.inBlockquote;
        this.lexer.state.top = true;
        this.lexer.state.inBlockquote = true;
        try {
          this.lexer.blockTokens(chunkText, bqToken.tokens, mergeFirstParagraph);
        } finally {
          this.lexer.state.top = top;
          this.lexer.state.inBlockquote = outerInBlockquote;
        }
        continue;
      }

      const lastToken = bqToken.tokens.at(-1);
      if (!lastToken
        || lastToken.type === 'code'
        || lastToken.type === 'heading'
        || lastToken.type === 'hr'
        || lastToken.type === 'html'
        || lastToken.type === 'table'
        || lastToken.type === 'space'
        || endsWithBlankLine(bqToken.text, this.rules)) {
        break;
      }

      if (interruptsBlockquoteParagraph(line, this.rules, useFastBlockHr)) {
        break;
      }

      if (lastToken.type === 'blockquote') {
        const innerBq = lastToken as Tokens.Blockquote;
        if (canContinueBq) {
          const oldInnerRawLen = innerBq.raw.length;
          const nextIdx = this.#continueBlockquote(innerBq, lines, idx, stripDepth + 1, allowQuoted);
          if (nextIdx === idx) {
            break;
          }
          const consumedRaw = joinStrippedLines(lines, idx, nextIdx, stripDepth, this.rules);
          bqToken.raw = bqToken.raw ? `${bqToken.raw}\n${consumedRaw}` : consumedRaw;
          bqToken.text += innerBq.raw.slice(oldInnerRawLen);
          idx = nextIdx;
        } else {
          const remaining = joinStrippedLines(lines, idx, lines.length, stripDepth + 1, this.rules);
          const newText = innerBq.raw + '\n' + remaining;
          const outerInBlockquote = this.lexer.state.inBlockquote;
          this.lexer.state.inBlockquote = true;
          let newToken: Tokens.Blockquote;
          try {
            newToken = this.blockquote(newText)!;
          } finally {
            this.lexer.state.inBlockquote = outerInBlockquote;
          }
          bqToken.tokens[bqToken.tokens.length - 1] = newToken;
          const leftover = newText.substring(newToken.raw.length).replace(/^\n/, '');
          const leftoverCount = leftover ? leftover.split('\n').length : 0;
          const consumedCount = (lines.length - idx) - leftoverCount;
          if (consumedCount === 0) {
            break;
          }
          const consumedRaw = joinStrippedLines(lines, idx, idx + consumedCount, stripDepth, this.rules);
          bqToken.raw = bqToken.raw ? `${bqToken.raw}\n${consumedRaw}` : consumedRaw;
          bqToken.text += newToken.raw.slice(innerBq.raw.length);
          idx += consumedCount;
        }
      } else if (lastToken.type === 'list') {
        const innerList = lastToken as Tokens.List;
        if (canContinueList) {
          const nextIdx = this.#continueList(innerList, lines, idx, stripDepth);
          if (nextIdx === idx) {
            break;
          }
          const consumedRaw = joinStrippedLines(lines, idx, nextIdx, stripDepth, this.rules);
          bqToken.raw = bqToken.raw ? `${bqToken.raw}\n${consumedRaw}` : consumedRaw;
          bqToken.text = bqToken.text ? `${bqToken.text}\n${consumedRaw}` : consumedRaw;
          idx = nextIdx;
        } else {
          const remaining = joinStrippedLines(lines, idx, lines.length, stripDepth, this.rules);
          const newText = innerList.raw + '\n' + remaining;
          const newToken = this.list(newText)!;
          bqToken.tokens[bqToken.tokens.length - 1] = newToken;
          const consumedCount = newToken.raw.length > innerList.raw.length
            ? newText.slice(innerList.raw.length + 1, newToken.raw.length).split('\n').length
            : 0;
          if (consumedCount === 0) {
            break;
          }
          const consumedRaw = joinStrippedLines(lines, idx, idx + consumedCount, stripDepth, this.rules);
          bqToken.raw = bqToken.raw ? `${bqToken.raw}\n${consumedRaw}` : consumedRaw;
          bqToken.text = bqToken.text ? `${bqToken.text}\n${consumedRaw}` : consumedRaw;
          idx += consumedCount;
        }
      } else {
        // Mirror Tokenizer.blockquote: collect leading lazy lines plus any immediately
        // following quoted lines at stripDepth in ONE chunk so blank quoted lines
        // (e.g. `> > a\nb\n> >\n> > c`) preserve paragraph separation.
        const chunkLines: string[] = [];
        let inBq = false;
        while (idx < lines.length) {
          const stripped = stripQuoteMarkers(lines[idx], stripDepth, this.rules);
          if (this.rules.other.blockquoteStart.test(stripped)) {
            if (!allowQuoted) {
              break;
            }
            chunkLines.push(stripped);
            inBq = true;
            idx++;
          } else if (!inBq) {
            if (interruptsBlockquoteParagraph(stripped, this.rules, useFastBlockHr)) {
              break;
            }
            chunkLines.push(stripped);
            idx++;
          } else {
            break;
          }
        }
        if (chunkLines.length === 0) {
          break;
        }
        const chunkRaw = chunkLines.join('\n');
        const chunkText = processBlockquoteChunk(chunkLines, chunkRaw, false, this.rules);
        bqToken.raw = bqToken.raw ? `${bqToken.raw}\n${chunkRaw}` : chunkRaw;
        bqToken.text = bqToken.text ? `${bqToken.text}\n${chunkText}` : chunkText;

        const top = this.lexer.state.top;
        const outerInBlockquote = this.lexer.state.inBlockquote;
        this.lexer.state.top = true;
        this.lexer.state.inBlockquote = true;
        try {
          this.lexer.blockTokens(chunkText, bqToken.tokens, true);
        } finally {
          this.lexer.state.top = top;
          this.lexer.state.inBlockquote = outerInBlockquote;
        }
      }
    }

    return idx;
  }

  #continueList(
    listToken: Tokens.List,
    lines: string[],
    startIdx: number,
    stripDepth: number,
    minParentIndent = Infinity,
  ): number {
    const lastItem = listToken.items.at(-1);
    if (!lastItem) {
      return startIdx;
    }

    const pedantic = !!this.options.pedantic;
    const itemIndent = computeListItemIndent(firstLineOf(lastItem.raw), pedantic, this.rules);
    const nextBulletRegex = this.rules.other.nextBulletRegex(itemIndent);
    const hrRegex = this.rules.other.hrRegex(itemIndent);
    const useFastBlockHr = this.rules.block.hr === origHr;
    const useFastHr = this.rules.other.hrRegex === origHrRegex;
    const useFastNestedMarker = this.rules.other.nestedBlockMarker === origNestedBlockMarker;
    const hrMaxSpaces = Math.max(0, Math.min(3, itemIndent - 1));
    const fencesBeginRegex = this.rules.other.fencesBeginRegex(itemIndent);
    const headingBeginRegex = pedantic
      ? this.rules.other.pedanticHeadingBeginRegex(itemIndent)
      : this.rules.other.headingBeginRegex(itemIndent);
    const htmlBeginRegex = this.rules.other.htmlBeginRegex(itemIndent);
    const blockquoteBeginRegex = this.rules.other.blockquoteBeginRegex(itemIndent);
    const canContinueBq = this.blockquote === _Tokenizer.prototype.blockquote
      && this.rules.block.blockquote === origBlockquote;
    const canContinueList = this.list === _Tokenizer.prototype.list
      && this.rules.block.list === origList;

    // Reconstruct Tokenizer.list's exact trailing state (`line`, `blankLine`, `lineIsLazy`)
    // for `lastItem` so lazy continuation eligibility matches Tokenizer.list byte-for-byte.
    const getLastItemState = () => {
      const lastNl = lastItem.raw.lastIndexOf('\n');
      if (lastNl === -1) {
        const bullMatch = listBulletPrefix.exec(lastItem.raw);
        const bulletIndent = bullMatch ? bullMatch[0].length : 0;
        const afterBullet = lastItem.raw.slice(bulletIndent);
        const line = pedantic
          ? expandTabs(afterBullet, bulletIndent)
          : afterBullet.replace(this.rules.other.leadingSpaceTab, ws => expandTabs(ws, bulletIndent));
        return {
          line,
          blankLine: !line.trim(),
          singleLine: true,
          lineIsLazy: false,
        };
      }
      const rawLast = lastItem.raw.slice(lastNl + 1);
      const nextLast = pedantic ? rawLast.replace(this.rules.other.listReplaceNesting, '  ') : rawLast;
      const noTabs = pedantic
        ? nextLast
        : nextLast.replace(this.rules.other.leadingSpaceTab, ws => expandTabs(ws));
      return {
        line: noTabs.slice(itemIndent),
        blankLine: !nextLast.trim(),
        singleLine: false,
        lineIsLazy: noTabs.search(this.rules.other.nonSpaceChar) < itemIndent,
      };
    };

    const canLazyContinueAfter = (line: string, blankLine: boolean, singleLine: boolean, lineIsLazy: boolean): boolean => {
      if (blankLine) {
        return false;
      }
      let lastBlock = line;
      if (!pedantic && singleLine && !line.includes('\t')) {
        lastBlock = stripNestedBlockMarkers(lastBlock, hrMaxSpaces, hrRegex, useFastHr, useFastNestedMarker, this.rules);
        if (!lastBlock.trim()) {
          return false;
        }
      }
      if (lastBlock.replace(this.rules.other.tabCharGlobal, '    ').search(this.rules.other.nonSpaceChar) >= 4) {
        return false;
      }
      if (fencesBeginRegex.test(lastBlock)
        || headingBeginRegex.test(lastBlock)
        || htmlBeginRegex.test(lastBlock)
        || (useFastHr ? isHrLine(lastBlock, hrMaxSpaces) : hrRegex.test(lastBlock))) {
        return false;
      }
      if (!pedantic && !lineIsLazy) {
        const lastBlockLine = line.replace(this.rules.other.nestedContainerMarkers, '');
        if (this.rules.block.fences.test(lastBlockLine)
          || this.rules.block.heading.test(lastBlockLine)
          || (useFastBlockHr ? isHrLine(lastBlockLine, 3) : this.rules.block.hr.test(lastBlockLine))) {
          return false;
        }
      }
      return true;
    };

    let idx = startIdx;

    while (idx < lines.length) {
      const firstRaw = stripQuoteMarkers(lines[idx], stripDepth, this.rules);
      if (stripDepth > 0
        && !this.rules.other.blockquoteStart.test(firstRaw)
        && interruptsBlockquoteParagraph(firstRaw, this.rules, useFastBlockHr)) {
        break;
      }
      const firstNext = pedantic ? firstRaw.replace(this.rules.other.listReplaceNesting, '  ') : firstRaw;
      const firstNoTabs = pedantic
        ? firstNext
        : firstNext.replace(this.rules.other.leadingSpaceTab, ws => expandTabs(ws));

      if (fencesBeginRegex.test(firstNext)
        || headingBeginRegex.test(firstNext)
        || htmlBeginRegex.test(firstNext)
        || blockquoteBeginRegex.test(firstNext)
        || nextBulletRegex.test(firstNext)
        || (useFastHr ? isHrLine(firstNext, hrMaxSpaces) : hrRegex.test(firstNext))) {
        break;
      }

      const firstIndent = firstNoTabs.search(this.rules.other.nonSpaceChar);
      const firstIsIndentedOrBlank = firstIndent >= itemIndent || !firstNext.trim();

      // If called recursively down a nested-list spine and this line has enough
      // indentation to belong to an ancestor list, yield back to it.
      if (minParentIndent < Infinity
        && (firstRaw.charCodeAt(0) === 32 || firstRaw.charCodeAt(0) === 9)
        && (firstIsIndentedOrBlank || firstIndent >= minParentIndent)) {
        break;
      }

      if (firstIsIndentedOrBlank) {
        // Case 1: Indented item body continuation (or blank line inside item).
        // Collect all consecutive lines belonging to `lastItem` using Tokenizer.list's exact rules.
        let { line, blankLine, singleLine, lineIsLazy } = getLastItemState();
        const consumedRawLines: string[] = [];
        const dedentedLines: string[] = [];

        while (idx < lines.length) {
          const rawLine = stripQuoteMarkers(lines[idx], stripDepth, this.rules);
          if (stripDepth > 0
            && !this.rules.other.blockquoteStart.test(rawLine)
            && interruptsBlockquoteParagraph(rawLine, this.rules, useFastBlockHr)) {
            break;
          }
          const nextLine = pedantic ? rawLine.replace(this.rules.other.listReplaceNesting, '  ') : rawLine;
          const nextLineWithoutTabs = pedantic
            ? nextLine
            : nextLine.replace(this.rules.other.leadingSpaceTab, ws => expandTabs(ws));

          if (fencesBeginRegex.test(nextLine)
            || headingBeginRegex.test(nextLine)
            || htmlBeginRegex.test(nextLine)
            || blockquoteBeginRegex.test(nextLine)
            || nextBulletRegex.test(nextLine)
            || (useFastHr ? isHrLine(nextLine, hrMaxSpaces) : hrRegex.test(nextLine))) {
            break;
          }

          if (nextLineWithoutTabs.search(this.rules.other.nonSpaceChar) >= itemIndent || !nextLine.trim()) {
            dedentedLines.push(nextLineWithoutTabs.slice(itemIndent));
            lineIsLazy = false;
          } else {
            if (!canLazyContinueAfter(line, blankLine, singleLine, lineIsLazy)) {
              break;
            }
            const setextContinuation = !pedantic
              && setextUnderlineLine.test(nextLine)
              && this.rules.block.lheading.test(`${line}\n${nextLine}`);
            const continuation = setextContinuation
              ? `    ${nextLineWithoutTabs.replace(leadingUpToThreeSpaces, '')}`
              : nextLine;
            dedentedLines.push(continuation);
            lineIsLazy = true;
          }

          consumedRawLines.push(rawLine);
          blankLine = !nextLine.trim();
          singleLine = false;
          line = nextLineWithoutTabs.slice(itemIndent);
          idx++;
        }

        if (consumedRawLines.length === 0) {
          break;
        }

        // Trim trailing blank lines like Tokenizer.list's final trimEnd()
        const consumedRawStr = consumedRawLines.join('\n').trimEnd();
        const dedentedStr = dedentedLines.join('\n').trimEnd();
        while (dedentedLines.length > 0 && !dedentedLines[dedentedLines.length - 1].trim()) {
          dedentedLines.pop();
        }
        if (dedentedLines.length > 0) {
          this.#appendDedentedLinesToItem(listToken, lastItem, dedentedLines, canContinueBq, canContinueList);
        }
        lastItem.raw += '\n' + consumedRawStr;
        lastItem.text += '\n' + dedentedStr;
        listToken.raw += '\n' + consumedRawStr;
        continue;
      }

      // Case 2: Unindented lazy line (< itemIndent, non-blank) — O(1) per line hot path.
      const lastChild = lastItem.tokens.at(-1);
      if (!lastChild) {
        break;
      }
      const itemState = getLastItemState();
      if (!canLazyContinueAfter(itemState.line, itemState.blankLine, itemState.singleLine, itemState.lineIsLazy)) {
        break;
      }

      if (lastChild.type === 'blockquote') {
        if (!canContinueBq) {
          break;
        }
        const innerBq = lastChild as Tokens.Blockquote;
        const oldChildRawLen = innerBq.raw.length;
        const nextIdx = this.#continueBlockquote(innerBq, lines, idx, stripDepth, false);
        if (nextIdx === idx) {
          break;
        }
        const consumedRaw = joinStrippedLines(lines, idx, nextIdx, stripDepth, this.rules);
        lastItem.raw += '\n' + consumedRaw;
        lastItem.text += innerBq.raw.slice(oldChildRawLen);
        listToken.raw += '\n' + consumedRaw;
        idx = nextIdx;
        continue;
      }

      if (lastChild.type === 'list') {
        if (!canContinueList) {
          break;
        }
        const nextMinParent = itemIndent < minParentIndent ? itemIndent : minParentIndent;
        const nextIdx = this.#continueList(lastChild as Tokens.List, lines, idx, stripDepth, nextMinParent);
        if (nextIdx === idx) {
          break;
        }
        const consumedRaw = joinStrippedLines(lines, idx, nextIdx, stripDepth, this.rules);
        lastItem.raw += '\n' + consumedRaw;
        lastItem.text += '\n' + consumedRaw;
        listToken.raw += '\n' + consumedRaw;
        idx = nextIdx;
        continue;
      }

      if (lastChild.type !== 'text' && lastChild.type !== 'paragraph') {
        break;
      }

      // Collect consecutive unindented lazy lines directly into `lastChild` in O(1) per line.
      const addedRawLines: string[] = [];
      const addedTextLines: string[] = [];
      let prevLine = itemState.line;

      while (idx < lines.length) {
        const rawLine = stripQuoteMarkers(lines[idx], stripDepth, this.rules);
        if (stripDepth > 0
          && !this.rules.other.blockquoteStart.test(rawLine)
          && interruptsBlockquoteParagraph(rawLine, this.rules, useFastBlockHr)) {
          break;
        }
        const firstCode = rawLine.charCodeAt(0);
        const hasLeadingWs = firstCode === 32 || firstCode === 9;
        const nextLine = pedantic && hasLeadingWs
          ? rawLine.replace(this.rules.other.listReplaceNesting, '  ')
          : rawLine;
        const nextLineWithoutTabs = !pedantic && hasLeadingWs
          ? nextLine.replace(this.rules.other.leadingSpaceTab, ws => expandTabs(ws))
          : nextLine;

        if (fencesBeginRegex.test(nextLine)
          || headingBeginRegex.test(nextLine)
          || htmlBeginRegex.test(nextLine)
          || blockquoteBeginRegex.test(nextLine)
          || nextBulletRegex.test(nextLine)
          || (useFastHr ? isHrLine(nextLine, hrMaxSpaces) : hrRegex.test(nextLine))) {
          break;
        }

        if (hasLeadingWs) {
          const lineIndent = nextLineWithoutTabs.search(this.rules.other.nonSpaceChar);
          if (lineIndent === -1 || lineIndent >= itemIndent || lineIndent >= minParentIndent) {
            break;
          }
        } else if (rawLine.length === 0) {
          break;
        }

        const setextContinuation = !pedantic
          && setextUnderlineLine.test(nextLine)
          && this.rules.block.lheading.test(`${prevLine}\n${nextLine}`);
        const addedLine = setextContinuation
          ? nextLineWithoutTabs.replace(leadingUpToThreeSpaces, '')
          : nextLine;

        addedRawLines.push(rawLine);
        addedTextLines.push(addedLine);
        prevLine = nextLineWithoutTabs.slice(itemIndent);
        idx++;
      }

      if (addedRawLines.length === 0) {
        break;
      }

      const addedRawStr = addedRawLines.join('\n');
      const addedTextStr = addedTextLines.join('\n');
      const child = lastChild as Tokens.Text | Tokens.Paragraph;
      child.raw += (child.raw.endsWith('\n') ? '' : '\n') + addedTextStr;
      child.text += '\n' + addedTextStr;

      const lastInline = this.lexer.inlineQueue.at(-1);
      if (lastInline && lastInline.tokens === child.tokens) {
        lastInline.src += '\n' + addedTextStr;
      }

      lastItem.raw += '\n' + addedRawStr;
      lastItem.text += '\n' + addedTextStr;
      listToken.raw += '\n' + addedRawStr;
    }

    return idx;
  }

  blockquote(src: string): Tokens.Blockquote | undefined {
    const cap = this.rules.block.blockquote.exec(src);
    if (cap) {
      const lines = rtrim(cap[0], '\n').split('\n');
      let idx = 0;
      let raw = '';
      let text = '';
      const tokens: Token[] = [];
      const canContinueBq = this.blockquote === _Tokenizer.prototype.blockquote
        && this.rules.block.blockquote === origBlockquote;
      const canContinueList = this.list === _Tokenizer.prototype.list
        && this.rules.block.list === origList;

      while (idx < lines.length) {
        let inBlockquote = false;
        const chunkStart = idx;

        for (; idx < lines.length; idx++) {
          // get lines up to a continuation
          if (this.rules.other.blockquoteStart.test(lines[idx])) {
            inBlockquote = true;
          } else if (inBlockquote) {
            break;
          }
        }

        const currentLines = lines.slice(chunkStart, idx);
        const currentRaw = currentLines.join('\n');
        // expandBlockquoteTabs needs the marker's column, which is unknown inside a list item
        // or a block quote, where the outermost block quote has already expanded the markers
        const expandColumns = this.lexer.state.top && !this.lexer.state.inBlockquote && currentRaw.includes('\t');
        const currentText = processBlockquoteChunk(currentLines, currentRaw, expandColumns, this.rules);
        raw = raw ? `${raw}\n${currentRaw}` : currentRaw;
        text = text ? `${text}\n${currentText}` : currentText;

        // parse blockquote lines as top level tokens
        // merge paragraphs if this is a continuation
        const top = this.lexer.state.top;
        const outerInBlockquote = this.lexer.state.inBlockquote;
        this.lexer.state.top = true;
        this.lexer.state.inBlockquote = true;
        try {
          this.lexer.blockTokens(currentText, tokens, !this.rules.other.blankLine.test(firstLineOf(currentText)));
        } finally {
          this.lexer.state.top = top;
          this.lexer.state.inBlockquote = outerInBlockquote;
        }

        // if there is no continuation then we are done
        if (idx >= lines.length) {
          break;
        }

        const lastToken = tokens.at(-1);

        if (lastToken?.type === 'code' || lastToken?.type === 'heading' || lastToken?.type === 'hr' || lastToken?.type === 'html' || lastToken?.type === 'table') {
          // blockquote continuation cannot be preceded by a code block, heading, hr, html block or table
          break;
        } else if (lastToken?.type === 'blockquote') {
          const innerBq = lastToken as Tokens.Blockquote;
          if (canContinueBq) {
            // include continuation in nested blockquote without re-parsing
            const oldInnerRawLen = innerBq.raw.length;
            const nextIdx = this.#continueBlockquote(innerBq, lines, idx, 1);
            if (nextIdx > idx) {
              raw = `${raw}\n${lines.slice(idx, nextIdx).join('\n')}`;
              text += innerBq.raw.slice(oldInnerRawLen);
            }
            idx = nextIdx;
          } else {
            const remaining = lines.slice(idx);
            const continuation = remaining.join('\n');
            const newText = innerBq.raw + '\n' + continuation.replace(this.rules.other.blockquoteSetextReplace2, '');
            this.lexer.state.inBlockquote = true;
            let newToken: Tokens.Blockquote;
            try {
              newToken = this.blockquote(newText)!;
            } finally {
              this.lexer.state.inBlockquote = outerInBlockquote;
            }
            tokens[tokens.length - 1] = newToken;
            const leftover = newText.substring(newToken.raw.length).replace(/^\n/, '');
            const leftoverCount = leftover ? leftover.split('\n').length : 0;
            const consumedCount = remaining.length - leftoverCount;
            if (consumedCount > 0) {
              raw = `${raw}\n${remaining.slice(0, consumedCount).join('\n')}`;
            }
            text += newToken.raw.slice(innerBq.raw.length);
            idx += consumedCount;
          }

          // A leftover line that starts with '>' still belongs to this
          // blockquote; any other leftover line ends it.
          if (idx < lines.length && this.rules.other.blockquoteStart.test(lines[idx])) {
            continue;
          }
          break;
        } else if (lastToken?.type === 'list') {
          const innerList = lastToken as Tokens.List;
          if (canContinueList) {
            // include continuation in nested list without re-parsing
            const nextIdx = this.#continueList(innerList, lines, idx, 0);
            if (nextIdx > idx) {
              const consumed = lines.slice(idx, nextIdx).join('\n');
              raw = `${raw}\n${consumed}`;
              text = `${text}\n${consumed}`;
            }
            idx = nextIdx;
          } else {
            const remaining = lines.slice(idx);
            const newText = innerList.raw + '\n' + remaining.join('\n');
            const newToken = this.list(newText)!;
            tokens[tokens.length - 1] = newToken;
            const consumedCount = newToken.raw.length > innerList.raw.length
              ? newText.slice(innerList.raw.length + 1, newToken.raw.length).split('\n').length
              : 0;
            if (consumedCount > 0) {
              const consumed = remaining.slice(0, consumedCount).join('\n');
              raw = `${raw}\n${consumed}`;
              text = `${text}\n${consumed}`;
            }
            idx += consumedCount;
          }

          // A lazy line the list did not take is not a paragraph continuation,
          // e.g. after an empty list item, so it ends the blockquote.
          if (idx < lines.length && !this.rules.other.blockquoteStart.test(lines[idx])) {
            break;
          }
          continue;
        }
      }

      return {
        type: 'blockquote',
        raw,
        tokens,
        text,
      };
    }
  }

  list(src: string): Tokens.List | undefined {
    let cap = this.rules.block.list.exec(src);
    if (cap) {
      // Inside a list item, paragraph lines are lexed as text tokens, so a list after one would
      // interrupt the paragraph. Only a non-empty list starting with a bullet or 1 can do that
      if (!this.options.pedantic && this.lexer.state.lastToken?.type === 'text'
        && !this.rules.other.listInterruptsParagraph.test(src)) {
        return;
      }

      // src is only consumed from the front, so every raw below is a slice of
      // listSrc rather than a string built up line by line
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

      bull = isordered ? `\\d{1,9}\\${bull.slice(-1)}` : `\\${bull}`;

      if (this.options.pedantic) {
        bull = isordered ? bull : '[*+-]';
      }

      // Get next list item
      const itemRegex = this.rules.other.listItemRegex(bull);
      const useFastBlockHr = this.rules.block.hr === origHr;
      const useFastHr = this.rules.other.hrRegex === origHrRegex;
      const useFastNestedMarker = this.rules.other.nestedBlockMarker === origNestedBlockMarker;
      let endsWithBlankLine = false;
      // Check if current bullet point can start a new List Item
      while (src) {
        let endEarly = false;
        let itemContents = '';
        if (!(cap = itemRegex.exec(src))) {
          break;
        }

        if (useFastBlockHr ? isHrLine(cap[0], 3) : this.rules.block.hr.test(src)) { // End list if bullet was actually HR (possibly move into itemRegex?)
          break;
        }

        const itemStart = taken();
        src = src.substring(cap[0].length);

        const firstLine = firstLineOf(cap[2]);
        const bulletIndent = cap[1].length;
        let line = this.options.pedantic
          ? expandTabs(firstLine, bulletIndent)
          : firstLine.replace(this.rules.other.leadingSpaceTab, whitespace => expandTabs(whitespace, bulletIndent));
        let nextLine = firstLineOf(src);
        let blankLine = !line.trim();

        let indent = 0;
        if (this.options.pedantic) {
          indent = 2;
          itemContents = line.trimStart();
        } else if (blankLine) {
          indent = bulletIndent + 1;
        } else {
          indent = line.search(this.rules.other.nonSpaceChar); // Find first non-space char
          indent = indent > 4 ? 1 : indent; // Treat indented code blocks (> 4 spaces) as having only 1 indent
          itemContents = line.slice(indent);
          indent += bulletIndent;
        }

        if (blankLine && this.rules.other.blankLine.test(nextLine)) { // Items begin with at most one blank line
          src = src.substring(nextLine.length + 1);
          endEarly = true;
        }

        if (!endEarly) {
          const nextBulletRegex = this.rules.other.nextBulletRegex(indent);
          const hrRegex = this.rules.other.hrRegex(indent);
          const hrMaxSpaces = Math.max(0, Math.min(3, indent - 1));
          const fencesBeginRegex = this.rules.other.fencesBeginRegex(indent);
          const headingBeginRegex = this.options.pedantic
            ? this.rules.other.pedanticHeadingBeginRegex(indent)
            : this.rules.other.headingBeginRegex(indent);
          const htmlBeginRegex = this.rules.other.htmlBeginRegex(indent);
          const blockquoteBeginRegex = this.rules.other.blockquoteBeginRegex(indent);

          // A lazy line continues a paragraph, so it is not checked for the start of a block
          let lineIsLazy = false;

          // Check if following lines should be included in List Item
          while (src) {
            const rawLine = firstLineOf(src);
            let nextLineWithoutTabs;
            nextLine = rawLine;

            // Re-align to follow commonmark nesting rules
            if (this.options.pedantic) {
              nextLine = nextLine.replace(this.rules.other.listReplaceNesting, '  ');
              nextLineWithoutTabs = nextLine;
            } else {
              nextLineWithoutTabs = nextLine.replace(this.rules.other.leadingSpaceTab, whitespace => expandTabs(whitespace));
            }

            // End list item if found code fences
            if (fencesBeginRegex.test(nextLine)) {
              break;
            }

            // End list item if found start of new heading
            if (headingBeginRegex.test(nextLine)) {
              break;
            }

            // End list item if found start of html block
            if (htmlBeginRegex.test(nextLine)) {
              break;
            }

            // End list item if found start of blockquote
            if (blockquoteBeginRegex.test(nextLine)) {
              break;
            }

            // End list item if found start of new bullet
            if (nextBulletRegex.test(nextLine)) {
              break;
            }

            // Horizontal rule found
            if (useFastHr ? isHrLine(nextLine, hrMaxSpaces) : hrRegex.test(nextLine)) {
              break;
            }

            if (nextLineWithoutTabs.search(this.rules.other.nonSpaceChar) >= indent || !nextLine.trim()) { // Dedent if possible
              itemContents += '\n' + nextLineWithoutTabs.slice(indent);
              lineIsLazy = false;
            } else {
              // not enough indentation
              if (blankLine) {
                break;
              }

              // The first line of an item always starts a block, which can be a
              // nested list item or block quote. Look past their markers to the
              // block a lazy line would continue. Tabs are left alone because
              // their width depends on the column they start at.
              let lastBlock = line;
              if (!this.options.pedantic && !itemContents.includes('\n') && !line.includes('\t')) {
                lastBlock = stripNestedBlockMarkers(lastBlock, hrMaxSpaces, hrRegex, useFastHr, useFastNestedMarker, this.rules);
                if (!lastBlock.trim()) { // empty list item or block quote
                  break;
                }
              }

              // paragraph continuation unless last line was a different block level element
              if (lastBlock.replace(this.rules.other.tabCharGlobal, '    ').search(this.rules.other.nonSpaceChar) >= 4) { // indented code block
                break;
              }
              if (fencesBeginRegex.test(lastBlock)) {
                break;
              }
              if (headingBeginRegex.test(lastBlock)) {
                break;
              }
              if (htmlBeginRegex.test(lastBlock)) {
                break;
              }
              if (useFastHr ? isHrLine(lastBlock, hrMaxSpaces) : hrRegex.test(lastBlock)) {
                break;
              }
              if (!this.options.pedantic && !lineIsLazy) {
                // `line` is relative to the item content, so a block on it can be indented up to 3 spaces whatever
                // the item indent is. A nested list item or blockquote on it, as in `- # heading` or `> ---`, holds
                // a block that a lazy line cannot continue either, so check what follows those markers too.
                const lastBlockLine = line.replace(this.rules.other.nestedContainerMarkers, '');
                if (this.rules.block.fences.test(lastBlockLine) || this.rules.block.heading.test(lastBlockLine) || (useFastBlockHr ? isHrLine(lastBlockLine, 3) : this.rules.block.hr.test(lastBlockLine))) {
                  break;
                }
              }

              // A lazy continuation can look like a setext underline after
              // list indentation is removed. Keep it in the paragraph.
              const setextContinuation = !this.options.pedantic
                && /^ {0,3}(?:=+|-+) *$/.test(nextLine)
                && this.rules.block.lheading.test(`${line}\n${nextLine}`);
              const continuation = setextContinuation
                ? `    ${nextLineWithoutTabs.replace(/^ {0,3}/, '')}`
                : nextLine;
              itemContents += '\n' + continuation;
              lineIsLazy = true;
            }

            blankLine = !nextLine.trim();

            src = src.substring(rawLine.length + 1);
            line = nextLineWithoutTabs.slice(indent);
          }
        }

        // The loops above appended a '\n' the source may not have had. It could
        // only land on the item that exhausts src, whose raw is trimmed below,
        // and after which nothing reads endsWithBlankLine
        const raw = listSrc.slice(itemStart, taken());

        if (!list.loose) {
          // If the previous item ended with a blank line, the list is loose
          if (endsWithBlankLine) {
            list.loose = true;
          } else if (this.rules.other.doubleBlankLine.test(raw)) {
            endsWithBlankLine = true;
          }
        }

        list.items.push({
          type: 'list_item',
          raw,
          task: !!this.options.gfm && this.rules.other.listIsTask.test(itemContents),
          loose: false,
          text: itemContents,
          tokens: [],
        });
      }

      // Do not consume newlines at end of final item. Alternatively, make itemRegex *start* with any newlines to simplify/speed up endsWithBlankLine logic
      const lastItem = list.items.at(-1);
      if (lastItem) {
        lastItem.raw = lastItem.raw.trimEnd();
        lastItem.text = lastItem.text.trimEnd();
      } else {
        // not a list since there were no items
        return;
      }
      list.raw = listSrc.slice(0, taken()).trimEnd();

      // Item child tokens handled here at end because we needed to have the final item to trim it first
      // First pass: tokenize items and finalize list.loose from spacers before placing checkboxes
      // Where each item's inline queue entries start, so the checkbox is removed from its own text
      const queueStarts: number[] = [];
      for (const item of list.items) {
        this.lexer.state.top = false;
        queueStarts.push(this.lexer.inlineQueue.length);
        item.tokens = this.lexer.blockTokens(item.text, []);

        if (!list.loose) {
          // Check if list should be loose
          const spacers = item.tokens.filter(t => t.type === 'space');
          const hasMultipleLineBreaks = spacers.length > 0 && spacers.some(t => this.rules.other.anyLine.test(t.raw));

          list.loose = hasMultipleLineBreaks;
        }
      }

      // Second pass: place task checkboxes using the final list.loose
      for (let i = 0; i < list.items.length; i++) {
        const item = list.items[i];
        const itemToken = item.tokens[0];
        if (item.task && (itemToken?.type === 'text' || itemToken?.type === 'paragraph')) {
          // Remove checkbox markdown from item tokens
          item.text = item.text.replace(this.rules.other.listReplaceTask, '');
          itemToken.raw = itemToken.raw.replace(this.rules.other.listReplaceTask, '');
          itemToken.text = itemToken.text.replace(this.rules.other.listReplaceTask, '');
          // The first token queued its text first, so its entry is found right away
          const inlineQueue = this.lexer.inlineQueue;
          for (let j = queueStarts[i]; j < inlineQueue.length; j++) {
            if (inlineQueue[j].tokens === itemToken.tokens) {
              inlineQueue[j].src = inlineQueue[j].src.replace(this.rules.other.listReplaceTask, '');
              break;
            }
          }

          const taskRaw = this.rules.other.listTaskCheckbox.exec(item.raw);
          if (taskRaw) {
            const checkboxToken: Tokens.Checkbox = {
              type: 'checkbox',
              raw: taskRaw[0] + ' ',
              checked: taskRaw[0] !== '[ ]',
            };
            item.checked = checkboxToken.checked;
            if (list.loose) {
              if (item.tokens[0] && ['paragraph', 'text'].includes(item.tokens[0].type) && 'tokens' in item.tokens[0] && item.tokens[0].tokens) {
                item.tokens[0].raw = checkboxToken.raw + item.tokens[0].raw;
                item.tokens[0].text = checkboxToken.raw + item.tokens[0].text;
                item.tokens[0].tokens.unshift(checkboxToken);
              } else {
                item.tokens.unshift({
                  type: 'paragraph',
                  raw: checkboxToken.raw,
                  text: checkboxToken.raw,
                  tokens: [checkboxToken],
                });
              }
            } else {
              item.tokens.unshift(checkboxToken);
            }
          }
        } else if (item.task) {
          item.task = false;
        }
      }

      // Set all items to loose if list is loose
      if (list.loose) {
        for (const item of list.items) {
          item.loose = true;
          for (const token of item.tokens) {
            if (token.type === 'text') {
              token.type = 'paragraph';
            }
          }
        }
      }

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
    const cap = this.rules.block.def.exec(src);
    if (cap) {
      // outside angle brackets a link destination holds only balanced parentheses
      if (!this.rules.other.startAngleBracket.test(cap[2]) && findClosingBracket(cap[2], '()') !== -1) {
        return;
      }

      const tag = normalizeLabel(cap[1]);
      const href = cap[2] ? cap[2].replace(this.rules.other.hrefBrackets, '$1').replace(this.rules.inline.anyPunctuation, '$1') : '';
      const title = cap[3] ? cap[3].substring(1, cap[3].length - 1).replace(this.rules.inline.anyPunctuation, '$1') : cap[3];
      return {
        type: 'def',
        tag,
        raw: rtrim(cap[0], '\n'),
        href,
        title,
      };
    }
  }

  table(src: string): Tokens.Table | undefined {
    let headers: string[] | undefined;
    let aligns: string[] | undefined;
    if (this.options.gfm && !this.options.pedantic) {
      const header = this.rules.other.tableHeader.exec(src);
      if (!header || !this.rules.other.tableDelimiter.test(header[2])) {
        return;
      }
      headers = splitCells(header[1]);
      aligns = header[2].replace(this.rules.other.tableAlignChars, '').split('|');
      if (headers.length !== aligns.length) {
        return;
      }
    }
    const cap = this.rules.block.table.exec(src);
    if (!cap) {
      return;
    }

    if (!this.rules.other.tableDelimiter.test(cap[2])) {
      // delimiter row must have a pipe (|) or colon (:) otherwise it is a setext heading
      return;
    }

    headers ??= splitCells(cap[1]);
    aligns ??= cap[2].replace(this.rules.other.tableAlignChars, '').split('|');
    const rows = cap[3]?.trim() ? cap[3].replace(this.rules.other.tableRowBlankLine, '').split('\n') : [];

    const item: Tokens.Table = {
      type: 'table',
      raw: rtrim(cap[0], '\n'),
      header: [],
      align: [],
      rows: [],
    };

    if (headers.length !== aligns.length) {
      // header and align columns must be equal, rows can be different.
      return;
    }

    for (const align of aligns) {
      if (this.rules.other.tableAlignRight.test(align)) {
        item.align.push('right');
      } else if (this.rules.other.tableAlignCenter.test(align)) {
        item.align.push('center');
      } else if (this.rules.other.tableAlignLeft.test(align)) {
        item.align.push('left');
      } else {
        item.align.push(null);
      }
    }

    for (let i = 0; i < headers.length; i++) {
      item.header.push({
        text: headers[i],
        tokens: this.lexer.inline(headers[i]),
        header: true,
        align: item.align[i],
      });
    }

    for (const row of rows) {
      item.rows.push(splitCells(row, item.header.length).map((cell, i) => {
        return {
          text: cell,
          tokens: this.lexer.inline(cell),
          header: false,
          align: item.align[i],
        };
      }));
    }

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
    const rule = this.options.pedantic
      && this.rules.block.paragraph === origPedanticParagraph
      && !PED_SETEXT_RE.test(src)
      ? (pedParaNoLheading ??= new RegExp(origPedanticParagraph.source.replace('|' + origLheading.source.slice(1), '')))
      : this.rules.block.paragraph;
    const cap = rule.exec(src);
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
      if (!this.lexer.state.inLink && this.rules.other.startATag.test(cap[0])) {
        this.lexer.state.inLink = true;
      } else if (this.lexer.state.inLink && this.rules.other.endATag.test(cap[0])) {
        this.lexer.state.inLink = false;
      }
      if (!this.lexer.state.inRawBlock && this.rules.other.startPreScriptTag.test(cap[0])) {
        this.lexer.state.inRawBlock = true;
      } else if (this.lexer.state.inRawBlock && this.rules.other.endPreScriptTag.test(cap[0])) {
        this.lexer.state.inRawBlock = false;
      }

      return {
        type: 'html',
        raw: cap[0],
        inLink: this.lexer.state.inLink,
        inRawBlock: this.lexer.state.inRawBlock,
        block: false,
        text: cap[0],
      };
    }
  }

  link(src: string): Tokens.Link | Tokens.Image | undefined {
    // The link regex backtracks quadratically over unterminated-link inputs
    // like '[a](b'.repeat(n): at every '[' its greedy unquoted-href run
    // re-partitions the whole remainder while hunting for a ')' that never
    // comes. inlineTokens anchors one paren scan per run in
    // state.linkParenPossible; when it is false the regex cannot match, so
    // bail out before running it.
    if (this.lexer.state.linkParenPossible === false) {
      return undefined;
    }
    const first = src.charCodeAt(0);
    if (first !== 91 && first !== 33) return; // [ or !
    let cap: string[] | null = null;
    const pedLine = this.options.pedantic && this.rules.inline.link === origPedanticLink
      ? this.lexer.state.pedParenLine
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
          } else if (c === 40) {
            return;
          }
        }
        cap = [src.slice(0, close + 1), open[1], src.slice(openEnd, close)];
      }
    }
    cap ??= this.rules.inline.link.exec(src);
    if (cap) {
      const labelStart = cap[0].charAt(0) === '!' ? 2 : 1;
      if (!this.options.pedantic && isLabelEndInsideToken(src, cap[1], labelStart, this.rules)) {
        return;
      }

      const trimmedUrl = cap[2].trim();
      if (!this.options.pedantic && this.rules.other.startAngleBracket.test(trimmedUrl)) {
        // commonmark requires matching angle brackets
        if (!(this.rules.other.endAngleBracket.test(trimmedUrl))) {
          return;
        }

        // ending angle bracket cannot be escaped
        const rtrimSlash = rtrim(trimmedUrl.slice(0, -1), '\\');
        if ((trimmedUrl.length - rtrimSlash.length) % 2 === 0) {
          return;
        }
      } else {
        // find closing parenthesis
        const lastParenIndex = findClosingBracket(cap[2], '()');
        if (lastParenIndex === -2) {
          // more open parens than closed
          return;
        }

        if (lastParenIndex > -1) {
          const start = cap[0].indexOf('!') === 0 ? 5 : 4;
          const linkLen = start + cap[1].length + lastParenIndex;
          cap[2] = cap[2].substring(0, lastParenIndex);
          cap[0] = cap[0].substring(0, linkLen).trim();
          cap[3] = '';
        }
      }
      // The ')' that ends the match is the link closer only when it is not
      // escaped. `[foo](/url\)` has no closer; that paren is destination text.
      const unescaped = rtrim(cap[0].slice(0, -1), '\\');
      if ((cap[0].length - unescaped.length) % 2 === 0) {
        return;
      }
      let href = cap[2];
      let title = '';
      if (this.options.pedantic) {
        // split pedantic href and title
        const link = this.rules.other.pedanticHrefTitle.exec(href);

        if (link) {
          href = link[1];
          title = link[3];
        }
      } else {
        title = cap[3] ? cap[3].slice(1, -1) : '';
      }

      href = href.trim();
      if (this.rules.other.startAngleBracket.test(href)) {
        if (this.options.pedantic && !(this.rules.other.endAngleBracket.test(trimmedUrl))) {
          // pedantic allows starting angle bracket without ending angle bracket
          href = href.slice(1);
        } else {
          href = href.slice(1, -1);
        }
      }
      return outputLink(cap, {
        href: href ? href.replace(this.rules.inline.anyPunctuation, '$1') : href,
        title: title ? title.replace(this.rules.inline.anyPunctuation, '$1') : title,
      }, cap[0], this.lexer, this.rules);
    }
  }

  reflink(src: string, links: Links): Tokens.Link | Tokens.Image | Tokens.Text | undefined {
    const first = src.charCodeAt(0);
    if (first !== 91 && first !== 33) return; // [ or !
    let cap;
    if ((cap = this.rules.inline.reflink.exec(src))
      || (cap = this.rules.inline.nolink.exec(src))) {
      const labelStart = cap[0].charAt(0) === '!' ? 2 : 1;
      if (!this.options.pedantic && isLabelEndInsideToken(src, cap[1], labelStart, this.rules)) {
        return;
      }

      const label = normalizeLabel(cap[2] || cap[1]);
      const link = Object.hasOwn(links, label) ? links[label] : undefined;
      if (!link) {
        const text = cap[0].charAt(0);
        return {
          type: 'text',
          raw: text,
          text,
        };
      }
      return outputLink(cap, link, cap[0], this.lexer, this.rules);
    }
  }

  emStrong(src: string, maskedSrc: string, prevChar = ''): Tokens.Em | Tokens.Strong | undefined {
    let match = this.rules.inline.emStrongLDelim.exec(src);
    if (!match) return;
    if (!match[1] && !match[2] && !match[3] && !match[4]) return;

    const delimChar = match[0][0];
    // A mid-run opener (for example the second star of an unmatched `**`) must
    // only pair with a delimiter that can only close, otherwise it steals the
    // opener of a later span (`**a*b*c` must be `**a<em>b</em>c`).
    const midRun = prevChar === delimChar;

    // The start of this delimiter run may already be behind src, either taken
    // as text after the whole run failed to match or used to close an earlier
    // span. Flanking and rules 9-10 are about the whole run, so find its start.
    // Pedantic follows markdown.pl, which has no such rules.
    const srcStart = maskedSrc.length - src.length;
    let runStart = srcStart;
    while (!this.options.pedantic && runStart > 0 && maskedSrc[runStart - 1] === delimChar) {
      runStart--;
    }
    const runPrevChar = [...maskedSrc.slice(Math.max(0, runStart - 2), runStart)].at(-1) ?? '';
    // The other delimiter character counts as punctuation here (`_**a*`, `*_#_`)
    const runPrevPunct = runPrevChar === '*' || runPrevChar === '_' || !!this.rules.inline.punctuation.exec(runPrevChar);
    if (runStart < srcStart) {
      prevChar = runPrevChar;
    }
    const prevPunct = runStart < srcStart
      ? runPrevPunct
      : prevChar === '*' || prevChar === '_' || !!this.rules.inline.punctuation.exec(prevChar);

    // _ can't be between two alphanumerics. \p{L}\p{N} includes non-english alphabet/numbers as well
    if (match[4] && prevChar.match(this.rules.other.unicodeAlphaNumeric)) return;

    const nextChar = match[1] || match[3] || '';

    if (!nextChar || !prevChar || prevPunct) {
      // unicode Regex counts emoji as 1 char; spread into array for proper count (used multiple times below)
      const lLength = [...match[0]].length - 1;
      let rDelim, rLength, delimTotal = lLength, midDelimTotal = 0;

      // Rules 9-10 count the whole run, and also apply when the opener could
      // close as well (`a*b**`, where `*` is both left- and right-flanking).
      const runLength = srcStart - runStart + lLength;
      const openerCanClose = !this.options.pedantic && !!runPrevChar.trim()
        && (!!nextChar || (delimChar === '*' && !runPrevPunct));
      if (delimChar !== '*' && delimChar !== '_') return;
      const endReg = delimChar === '*' ? this.rules.inline.emStrongRDelimAst : this.rules.inline.emStrongRDelimUnd;
      const lastPossibleEmStrongCloserIndex = cachedLastPossibleEmStrongCloserIndex(this, maskedSrc, delimChar);
      const emStrongCloserWindowStart = maskedSrc.length - src.length + lLength;
      if (lastPossibleEmStrongCloserIndex < emStrongCloserWindowStart) return;
      // Clip maskedSrc to same section of string as src (move to lexer?)
      maskedSrc = maskedSrc.slice(-1 * src.length + lLength);
      const lastPossibleEmStrongCloserIndexInWindow = lastPossibleEmStrongCloserIndex - emStrongCloserWindowStart;
      endReg.lastIndex = 0;

      while ((match = endReg.exec(maskedSrc)) !== null) {
        if (match.index > lastPossibleEmStrongCloserIndexInWindow) break;
        rDelim = match[1] || match[2] || match[3] || match[4] || match[5] || match[6];

        if (!rDelim) continue; // skip single * in __abc*abc__

        rLength = [...rDelim].length;

        if (match[3] || match[4]) { // found another Left Delim
          delimTotal += rLength;
          continue;
        } else if (match[5] || match[6] || openerCanClose) { // either Left or Right Delim
          if (runLength % 3 && !((runLength + rLength) % 3)) { // CommonMark Emphasis Rules 9-10
            if (midRun && (match[5] || match[6])) {
              // A delimiter that can also open and cannot close this run
              // opens its own span; a later closer pairs with it, not with a
              // mid-run opener (`**a*a*` must be `**a<em>a</em>`).
              break;
            }
            midDelimTotal += rLength;
            continue;
          }
        }

        delimTotal -= rLength;

        if (delimTotal > 0) continue; // Haven't found enough closing delimiters

        // Remove extra characters. *a*** -> *a*
        rLength = Math.min(rLength, rLength + delimTotal + midDelimTotal);
        // char length can be >1 for unicode characters;
        const lastCharLength = [...match[0]][0].length;
        const raw = src.slice(0, lLength + match.index + lastCharLength + rLength);

        // Create `em` if smallest delimiter has odd char count. *a***
        if (Math.min(lLength, rLength) % 2) {
          const text = raw.slice(1, -1);
          return {
            type: 'em',
            raw,
            text,
            tokens: this.lexer.inlineTokens(text),
          };
        }

        // Create 'strong' if smallest delimiter has even char count. **a***
        const text = raw.slice(2, -2);
        return {
          type: 'strong',
          raw,
          text,
          tokens: this.lexer.inlineTokens(text),
        };
      }
    }
  }

  codespan(src: string): Tokens.Codespan | undefined {
    if (src.charCodeAt(0) !== 96) return; // `
    const cap = this.rules.inline.code.exec(src);
    if (cap) {
      let text = cap[2].replace(this.rules.other.newLineCharGlobal, ' ');
      const hasNonSpaceChars = this.rules.other.nonSpaceChar.test(text);
      const hasSpaceCharsOnBothEnds = this.rules.other.startingSpaceChar.test(text) && this.rules.other.endingSpaceChar.test(text);
      if (hasNonSpaceChars && hasSpaceCharsOnBothEnds) {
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
    let match = this.rules.inline.delLDelim.exec(src);
    if (!match) return;

    const nextChar = match[1] || '';

    if (!nextChar || !prevChar || this.rules.inline.punctuation.exec(prevChar)) {
      // unicode Regex counts emoji as 1 char; spread into array for proper count
      const lLength = [...match[0]].length - 1;
      let rDelim, rLength, delimTotal = lLength;

      const endReg = this.rules.inline.delRDelim;
      const lastPossibleDelCloserIndex = cachedLastPossibleDelCloserIndex(this, maskedSrc);
      const delCloserWindowStart = maskedSrc.length - src.length + lLength;
      if (lastPossibleDelCloserIndex < delCloserWindowStart) return;
      // Clip maskedSrc to same section of string as src
      maskedSrc = maskedSrc.slice(-1 * src.length + lLength);
      const lastPossibleDelCloserIndexInWindow = lastPossibleDelCloserIndex - delCloserWindowStart;
      endReg.lastIndex = 0;

      while ((match = endReg.exec(maskedSrc)) !== null) {
        if (match.index > lastPossibleDelCloserIndexInWindow) break;
        rDelim = match[1] || match[2] || match[3] || match[4] || match[5] || match[6];

        if (!rDelim) continue;

        rLength = [...rDelim].length;

        if (rLength !== lLength) continue;

        if (match[3] || match[4]) { // found another Left Delim
          delimTotal += rLength;
          continue;
        }

        delimTotal -= rLength;

        if (delimTotal > 0) continue; // Haven't found enough closing delimiters

        // Remove extra characters
        rLength = Math.min(rLength, rLength + delimTotal);
        // char length can be >1 for unicode characters
        const lastCharLength = [...match[0]][0].length;
        const raw = src.slice(0, lLength + match.index + lastCharLength + rLength);

        // Create del token - only single ~ or double ~~ supported
        const text = raw.slice(lLength, -lLength);
        return {
          type: 'del',
          raw,
          text,
          tokens: this.lexer.inlineTokens(text),
        };
      }
    }
  }

  autolink(src: string): Tokens.Link | undefined {
    if (src.charCodeAt(0) !== 60) return; // <
    const cap = this.rules.inline.autolink.exec(src);
    if (cap) {
      let text, href;
      if (cap[2] === '@') {
        text = cap[1];
        href = 'mailto:' + text;
      } else {
        text = cap[1];
        href = text;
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
