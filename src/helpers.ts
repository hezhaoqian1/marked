import { other } from './rules.ts';

/**
 * Helpers
 */
function isValidEntityAt(str: string, ampIdx: number): boolean {
  const len = str.length;
  let i = ampIdx + 1;
  if (i >= len) {
    return false;
  }
  const c = str.charCodeAt(i);
  if (c === 35 /* # */) {
    i++;
    if (i >= len) {
      return false;
    }
    const next = str.charCodeAt(i);
    if (next === 120 /* x */ || next === 88 /* X */) {
      i++;
      const hexStart = i;
      const hexLimit = len < hexStart + 6 ? len : hexStart + 6;
      while (i < hexLimit) {
        const h = str.charCodeAt(i);
        if ((h >= 48 && h <= 57) || (h >= 65 && h <= 70) || (h >= 97 && h <= 102)) {
          i++;
        } else {
          break;
        }
      }
      return i > hexStart && i < len && str.charCodeAt(i) === 59; // ;
    }
    const decStart = i;
    const decLimit = len < decStart + 7 ? len : decStart + 7;
    while (i < decLimit) {
      const d = str.charCodeAt(i);
      if (d >= 48 && d <= 57) {
        i++;
      } else {
        break;
      }
    }
    return i > decStart && i < len && str.charCodeAt(i) === 59; // ;
  }
  const wordStart = i;
  while (i < len) {
    const w = str.charCodeAt(i);
    if ((w >= 48 && w <= 57) || (w >= 65 && w <= 90) || (w >= 97 && w <= 122) || w === 95) {
      i++;
    } else {
      break;
    }
  }
  return i > wordStart && i < len && str.charCodeAt(i) === 59; // ;
}

export function escapeHtmlEntities(html: string, encode?: boolean): string {
  // Fast V8 native regex pre-check skips clean strings without a JS per-char loop.
  if (!other.escapeTest.test(html)) {
    return html;
  }

  const len = html.length;
  let out = '';
  let lastIdx = 0;

  for (let i = 0; i < len; i++) {
    const c = html.charCodeAt(i);
    if (c > 62 || c < 34) {
      continue;
    }
    let replacement: string;
    switch (c) {
      case 38: // &
        if (!encode && isValidEntityAt(html, i)) {
          continue;
        }
        replacement = '&amp;';
        break;
      case 60: // <
        replacement = '&lt;';
        break;
      case 62: // >
        replacement = '&gt;';
        break;
      case 34: // "
        replacement = '&quot;';
        break;
      case 39: // '
        replacement = '&#39;';
        break;
      default:
        continue;
    }
    if (lastIdx !== i) {
      out += html.slice(lastIdx, i);
    }
    out += replacement;
    lastIdx = i + 1;
  }

  if (lastIdx === 0) {
    return html;
  }
  return lastIdx < len ? out + html.slice(lastIdx) : out;
}

/**
 * Numeric character references are recognized outside code and are equivalent to the
 * character they name. Values that are zero, out of range, or a surrogate become the
 * replacement character.
 */
export function decodeNumericCharacterReferences(text: string) {
  if (text.indexOf('&#') === -1 || !other.numericCharacterReference.test(text)) {
    return text;
  }
  // A decoded character must not join its neighbours into a new reference,
  // so every `&` that is not already one is escaped here.
  return text.replace(other.numericCharacterReferenceOrAmpersand, (ref: string, dec?: string, hex?: string) => {
    if (dec === undefined && hex === undefined) {
      return '&amp;';
    }
    const code = dec === undefined ? Number.parseInt(hex!, 16) : Number.parseInt(dec, 10);
    if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
      return '�';
    }
    return code === 38 ? '&amp;' : String.fromCodePoint(code);
  });
}

export function cleanUrl(href: string) {
  try {
    const encoded = encodeURI(href);
    return href.indexOf('%') !== -1 ? encoded.replace(other.percentDecode, '%') : encoded;
  } catch {
    return null;
  }
}

function trimCellSlice(str: string, start: number, end: number): string {
  while (start < end) {
    const c = str.charCodeAt(start);
    if (c === 32 || c === 9) {
      start++;
    } else {
      break;
    }
  }
  while (end > start) {
    const c = str.charCodeAt(end - 1);
    if (c === 32 || c === 9) {
      end--;
    } else {
      break;
    }
  }
  if (start >= end) {
    return '';
  }
  const s = str.slice(start, end);
  const first = str.charCodeAt(start);
  const last = str.charCodeAt(end - 1);
  if (first < 33 || first >= 0xa0 || last < 33 || last >= 0xa0) {
    return s.trim();
  }
  return s;
}

export function splitCells(tableRow: string, count?: number): string[] {
  const len = tableRow.length;
  const cells: string[] = [];
  let cellStart = 0;
  let backslashes = 0;
  let hasEscapedPipe = false;

  for (let i = 0; i < len; i++) {
    const c = tableRow.charCodeAt(i);
    if (c === 92 /* \ */) {
      backslashes++;
      continue;
    }
    if (c === 124 /* | */) {
      if ((backslashes & 1) === 1) {
        hasEscapedPipe = true;
      } else {
        let cell = trimCellSlice(tableRow, cellStart, i);
        if (hasEscapedPipe) {
          cell = cell.replace(other.slashPipe, '|');
          hasEscapedPipe = false;
        }
        // First cell in a row cannot be empty if preceded by a leading pipe
        if (cells.length > 0 || cellStart > 0 || cell.length > 0) {
          cells.push(cell);
        }
        cellStart = i + 1;
      }
    }
    backslashes = 0;
  }

  let lastCell = trimCellSlice(tableRow, cellStart, len);
  if (hasEscapedPipe) {
    lastCell = lastCell.replace(other.slashPipe, '|');
  }
  if (lastCell.length > 0) {
    cells.push(lastCell);
  }

  if (count) {
    if (cells.length > count) {
      cells.length = count;
    } else {
      while (cells.length < count) {
        cells.push('');
      }
    }
  }

  return cells;
}

/**
 * Remove trailing 'c's. Equivalent to str.replace(/c*$/, '').
 * /c*$/ is vulnerable to REDOS.
 *
 * @param str
 * @param c
 * @param invert Remove suffix of non-c chars instead. Default falsey.
 */
export function rtrim(str: string, c: string, invert?: boolean) {
  const l = str.length;
  if (l === 0) {
    return '';
  }

  const code = c.charCodeAt(0);
  // Length of suffix matching the invert condition.
  let suffLen = 0;

  // Step left until we fail to match the invert condition.
  while (suffLen < l) {
    const currCode = str.charCodeAt(l - suffLen - 1);
    if ((currCode === code) !== !!invert) {
      suffLen++;
    } else {
      break;
    }
  }

  return suffLen === 0 ? str : str.slice(0, l - suffLen);
}

function isBlankRange(str: string, start: number, end: number): boolean {
  for (let i = start; i < end; i++) {
    const c = str.charCodeAt(i);
    if (c !== 32 /* ' ' */ && c !== 9 /* '\t' */) {
      return false;
    }
  }
  return true;
}

export function trimTrailingBlankLines(str: string): string {
  let lineEnd = str.length;
  let blankCount = 0;

  while (lineEnd >= 0) {
    const nl = lineEnd > 0 ? str.lastIndexOf('\n', lineEnd - 1) : -1;
    if (!isBlankRange(str, nl + 1, lineEnd)) {
      break;
    }
    blankCount++;
    if (nl === -1) {
      return blankCount <= 1 ? str : '';
    }
    lineEnd = nl;
  }

  if (blankCount <= 1) {
    // we want to keep single trailing blank lines
    return str;
  }

  return str.slice(0, lineEnd);
}

/**
 * Normalizes a link label so definitions and references can be matched.
 * CommonMark asks for a Unicode case fold, which `toLowerCase()` does not
 * reach: `ẞ` lowercases to `ß` and so never meets `SS`. Round-tripping
 * through upper case does, as in commonmark.js; the final `toLowerCase()`
 * keeps the folded label lower case, the form `def.tag` has always used.
 */
export function normalizeLabel(label: string) {
  // The spec also asks for leading and trailing spaces, tabs and line endings
  // to be stripped, and for internal runs of them to collapse to one space.
  // Doing it here keeps every call site in agreement: the definition and the
  // reference have to normalize to the same key.
  return label.trim().replace(other.multipleSpaceGlobal, ' ').toLowerCase().toUpperCase().toLowerCase();
}

export function findClosingBracket(str: string, b: string) {
  // an opening bracket on its own is still unbalanced, so both have to be absent
  if (str.indexOf(b[0]) === -1 && str.indexOf(b[1]) === -1) {
    return -1;
  }

  const b0 = b.charCodeAt(0);
  const b1 = b.charCodeAt(1);
  let level = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c === 92 /* \ */) {
      i++;
    } else if (c === b0) {
      level++;
    } else if (c === b1) {
      level--;
      if (level < 0) {
        return i;
      }
    }
  }
  if (level > 0) {
    return -2;
  }

  return -1;
}

interface LastPossibleEmStrongCloserIndex {
  /** Last `*` run that can close emphasis or strong. `-1` if none. */
  '*': number;
  /** Last `_` run that can close emphasis or strong. `-1` if none. */
  _: number;
}

/**
 * Closer hints for one inline `maskedSrc`. Held only while that pass runs.
 */
interface EmStrongDelCloserHintFrame {
  maskedSrc: string;
  lastPossibleEmStrongCloserIndex: LastPossibleEmStrongCloserIndex;
  /** Last `~` run that can close strikethrough. `-1` if none. */
  lastPossibleDelCloserIndex: number;
}

/**
 * Hint stacks for inline passes currently running. Keyed by the tokenizer
 * instance so parses do not share frames. Nested `inlineTokens` calls push
 * a frame. The entry is removed when the outermost pass ends, so
 * `maskedSrc` is not retained once parsing returns (#4099).
 */
const emStrongDelCloserHintStacks = new WeakMap<object, EmStrongDelCloserHintFrame[]>();

/**
 * Last indexes of `*` / `_` runs that can close emphasis or strong, and of
 * a `~` run that can close strikethrough.
 *
 * A run can close only when it is not preceded by ASCII whitespace or the
 * start of the string. The right-delim regexes accept a closer only in
 * groups 1, 2, 5, and 6, and each of those requires that predecessor. When
 * the opener's window has no such run, the regex scan cannot succeed.
 * Finding one only means "keep looking": CommonMark rules 9–10 and mid-run
 * openers are still applied in the loop (#4099).
 */
function scanLastPossibleEmStrongDelClosers(src: string): EmStrongDelCloserHintFrame {
  const lastPossibleEmStrongCloserIndex: LastPossibleEmStrongCloserIndex = { '*': -1, _: -1 };
  let lastPossibleDelCloserIndex = -1;
  const len = src.length;
  for (let i = 0; i < len; i++) {
    const ch = src[i];
    if (ch !== '*' && ch !== '_' && ch !== '~') {
      continue;
    }
    // A leading run has no predecessor, same as one after a line break.
    const prev = i === 0 ? '\n' : src[i - 1];
    let j = i + 1;
    while (j < len && src[j] === ch) {
      j++;
    }
    if (prev !== ' ' && prev !== '\t' && prev !== '\n' && prev !== '\r' && prev !== '\f') {
      if (ch === '~') {
        lastPossibleDelCloserIndex = i;
      } else {
        lastPossibleEmStrongCloserIndex[ch] = i;
      }
    }
    i = j - 1;
  }
  return {
    maskedSrc: src,
    lastPossibleEmStrongCloserIndex,
    lastPossibleDelCloserIndex,
  };
}

/**
 * Scan `maskedSrc` once for the last `*` / `_` run that can close emphasis
 * or strong and the last `~` run that can close strikethrough.
 * `endEmStrongDelCloserScan` drops this frame when the inline pass ends.
 */
export function beginEmStrongDelCloserScan(tokenizer: object, maskedSrc: string): void {
  const frame = scanLastPossibleEmStrongDelClosers(maskedSrc);
  const stack = emStrongDelCloserHintStacks.get(tokenizer);
  if (stack) {
    stack.push(frame);
  } else {
    emStrongDelCloserHintStacks.set(tokenizer, [frame]);
  }
}

/**
 * Drop the closer-hint frame for the inline pass that just finished.
 * Removing the last frame drops the tokenizer's `maskedSrc` reference.
 */
export function endEmStrongDelCloserScan(tokenizer: object): void {
  const stack = emStrongDelCloserHintStacks.get(tokenizer);
  if (!stack) {
    return;
  }
  stack.pop();
  if (stack.length === 0) {
    emStrongDelCloserHintStacks.delete(tokenizer);
  }
}

/**
 * Index in `maskedSrc` of the last `*` or `_` run that can close emphasis
 * or strong. Uses the active inline-pass scan when `maskedSrc` is that
 * pass's source; otherwise scans this string and discards the result.
 */
export function cachedLastPossibleEmStrongCloserIndex(tokenizer: object, maskedSrc: string, delim: '*' | '_'): number {
  const frame = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1);
  if (frame && frame.maskedSrc === maskedSrc) {
    return frame.lastPossibleEmStrongCloserIndex[delim];
  }
  return scanLastPossibleEmStrongDelClosers(maskedSrc).lastPossibleEmStrongCloserIndex[delim];
}

/**
 * Index in `maskedSrc` of the last `~` run that can close strikethrough.
 * Uses the active inline-pass scan when `maskedSrc` is that pass's
 * source; otherwise scans this string and discards the result.
 */
export function cachedLastPossibleDelCloserIndex(tokenizer: object, maskedSrc: string): number {
  const frame = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1);
  if (frame && frame.maskedSrc === maskedSrc) {
    return frame.lastPossibleDelCloserIndex;
  }
  return scanLastPossibleEmStrongDelClosers(maskedSrc).lastPossibleDelCloserIndex;
}

export function expandTabs(line: string, indent = 0) {
  let col = indent;
  let expanded = '';
  for (const char of line) {
    if (char === '\t') {
      const added = 4 - (col % 4);
      expanded += ' '.repeat(added);
      col += added;
    } else {
      expanded += char;
      col++;
    }
  }

  return expanded;
}

/**
 * Expands the tabs in block quote markers and the indentation after them to spaces, with tab
 * stops measured from the start of the line. Inside fenced code the indentation is code content,
 * so a tab there stays literal. Lines from the first list item on are returned as is, because
 * the item's columns and the fences inside it are not tracked here.
 */
export function expandBlockquoteTabs(lines: string[]) {
  let fence: { marker: string, depth: number } | undefined;
  let inListItem = false;
  return lines.map((line) => {
    if (inListItem) {
      return line;
    }
    const { depth, expanded, keptIndent, content } = splitBlockquoteLine(line, fence?.depth ?? Infinity);
    if (fence?.depth !== depth) {
      fence = undefined;
    }
    if (fence) {
      const close = other.blockquoteFenceClose.exec(content)?.[1];
      if (!close || close[0] !== fence.marker[0] || close.length < fence.marker.length) {
        return keptIndent;
      }
      fence = undefined;
      return expanded;
    }
    inListItem = other.blockquoteListItemStart.test(content);
    if (inListItem) {
      return line;
    }
    const open = other.blockquoteFenceOpen.exec(content)?.[1];
    if (open) {
      fence = { marker: open, depth };
    }
    return expanded;
  }).join('\n');
}

/**
 * Reads the `>` markers at the start of a line. `expanded` has the tabs in them and in the
 * content's first four columns of indentation expanded, `keptIndent` only the tab that the
 * optional space after the last marker cuts into, and `content` is what follows the markers.
 */
function splitBlockquoteLine(line: string, maxDepth: number) {
  let i = 0;
  let col = 0;
  let depth = 0;
  let contentCol = 0;
  let prefix = '';

  while (depth < maxDepth) {
    let j = i;
    let markerCol = col;
    while (line[j] === ' ' || line[j] === '\t') {
      markerCol += tabWidth(line[j], markerCol);
      j++;
    }
    if (line[j] !== '>' || markerCol - contentCol > 3) {
      break;
    }
    prefix += ' '.repeat(markerCol - col) + '>';
    depth++;
    i = j + 1;
    col = markerCol + 1;
    contentCol = line[i] === ' ' || line[i] === '\t' ? col + 1 : col;
  }

  if (depth === 0) {
    return { depth, expanded: line, keptIndent: line, content: line };
  }

  let indent = '';
  let keptIndent = '';
  while ((line[i] === ' ' || line[i] === '\t') && col < contentCol + 4) {
    const added = tabWidth(line[i], col);
    indent += ' '.repeat(added);
    keptIndent += col < contentCol && added > 1 ? ' '.repeat(added) : line[i];
    col += added;
    i++;
  }

  const rest = line.slice(i);
  return {
    depth,
    expanded: prefix + indent + rest,
    keptIndent: prefix + keptIndent + rest,
    content: ' '.repeat(Math.max(0, col - contentCol)) + rest,
  };
}

function tabWidth(char: string, col: number) {
  return char === '\t' ? 4 - (col % 4) : 1;
}

const TAG_CLOSERS = ['-->', '?>', ']]>', '>'];

/** Tuple `[lastComment, lastPi, lastCdata, lastGt]`; `-2` = lazy uncomputed. */
export type HtmlCloserHints = [number, number, number, number];

/**
 * O(1) amortized pre-check for built-in `inline.tag` at `pos` using lazy
 * `lastIndexOf` closer hints so repeated unclosed `<!--`, `<?`, `<!a `,
 * `<![CDATA[`, or `<a ` fail without scanning to end-of-input.
 */
export function canMatchTagAt(src: string, pos: number, hints: HtmlCloserHints): boolean {
  const c1 = src.charCodeAt(pos + 1);
  const c2 = src.charCodeAt(pos + 2);
  let k = 3;
  if (c1 === 63) {
    k = 1;
  } else if (c1 === 33) {
    if (c2 === 45 && src.charCodeAt(pos + 3) === 45) k = 0;
    else if (c2 === 91) k = 2;
  }
  if (hints[k] === -2) hints[k] = src.lastIndexOf(TAG_CLOSERS[k]);
  return hints[k] >= pos + 2;
}

/** Tuple `[lastPosByLen, builtFrom]` for lazy backtick run-length indexing. */
export type BacktickState = [Map<number, number> | null, number];

/**
 * Find the exclusive end of the matching closing backtick run for the run
 * starting at `openPos`, or `-1` on miss (or `openEnd - maxK` when
 * `fallbackAdvance` is true, preserving interior-run label matching in O(1)).
 * On the first miss, indexes the last position of every run length in the same
 * single pass so distinct unmatched runs stay O(n).
 */
export function findClosingBackticks(
  src: string,
  openPos: number,
  state: BacktickState,
  fallbackAdvance?: boolean,
): number {
  const len = src.length;
  let openEnd = openPos + 1;
  while (openEnd < len && src.charCodeAt(openEnd) === 96) openEnd++;
  const openLen = openEnd - openPos;
  let cached = state[0];
  if (!cached || openPos < state[1] || (cached.get(openLen) ?? 0) > openPos) {
    const build = !cached;
    let map: Map<number, number> | null = null;
    let scan = openEnd;
    while (scan < len) {
      const tick = src.indexOf('`', scan);
      if (tick === -1) break;
      let end = tick + 1;
      while (end < len && src.charCodeAt(end) === 96) end++;
      const runLen = end - tick;
      if (runLen === openLen) return end;
      if (build) (map ??= new Map()).set(runLen, tick);
      scan = end;
    }
    if (build) {
      cached = state[0] = map ?? new Map();
      state[1] = openEnd;
    }
  }
  if (!fallbackAdvance) return -1;
  let maxK = 0;
  for (const [k, p] of cached!) {
    if (k < openLen && k > maxK && p >= openEnd) maxK = k;
  }
  return openEnd - maxK;
}
