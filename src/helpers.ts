import {
  other,
  origDelRDelim,
  origEmStrongRDelimAst,
  origEmStrongRDelimAstGfm,
  origEmStrongRDelimAstPedantic,
  origEmStrongRDelimUnd,
  origEmStrongRDelimUndPedantic,
} from './rules.ts';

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

/** Tuple `[pos, rStart, len, kind, mc]` for cached per-slot delimiter events. */
type DelimIndex = [number[], number[], number[], number[], (Int32Array | undefined)[]];

/**
 * Lazy closer hints and delimiter indices for one inline `maskedSrc`:
 * `[maskedSrc, lastCloser[3], hasDbl[2], idx[3], reg[3]]`.
 * Held only while that pass runs (#4099, P0-5).
 */
type EmStrongDelCloserHintFrame = [
  string,
  [number, number, number],
  number[],
  (DelimIndex | undefined)[],
  (RegExp | undefined)[],
];

const DELIMS = '*_~';
const emStrongScanRegs = new WeakMap<RegExp, [RegExp, RegExp]>();

/**
 * Hint stacks for inline passes currently running. Keyed by the tokenizer
 * instance so parses do not share frames. Nested `inlineTokens` calls push
 * a frame. The entry is removed when the outermost pass ends, so
 * `maskedSrc` is not retained once parsing returns (#4099).
 */
const emStrongDelCloserHintStacks = new WeakMap<object, EmStrongDelCloserHintFrame[]>();

export function isBuiltInEmStrongRDelim(reg: RegExp, isUnd?: boolean): boolean {
  return isUnd
    ? (reg === origEmStrongRDelimUnd || reg === origEmStrongRDelimUndPedantic)
    : (reg === origEmStrongRDelimAst || reg === origEmStrongRDelimAstGfm || reg === origEmStrongRDelimAstPedantic);
}

function getBuiltInEmStrongRegs(endReg: RegExp, slot: 0 | 1): [RegExp, RegExp] | undefined {
  if (!isBuiltInEmStrongRDelim(endReg, slot === 1)) return;
  let pair = emStrongScanRegs.get(endReg);
  if (!pair) {
    const src = endReg.source;
    const bar = src.indexOf('|');
    pair = [new RegExp(src.slice(bar + 1), 'gu'), new RegExp(src.slice(1, bar), 'y')];
    emStrongScanRegs.set(endReg, pair);
  }
  return pair;
}

/**
 * Backward scan for the last `*`, `_`, or `~` run in `src` that is not preceded
 * by ASCII whitespace or the start of the string (#4099).
 */
function findLastPossibleCloserBackward(src: string, slot: 0 | 1 | 2): number {
  const ch = DELIMS[slot];
  const code = DELIMS.charCodeAt(slot);
  let i = src.length - 1;
  while (i > 0) {
    i = src.lastIndexOf(ch, i);
    if (i <= 0) return -1;
    while (i > 0 && src.charCodeAt(i - 1) === code) i--;
    if (i === 0) return -1;
    const prev = src.charCodeAt(i - 1);
    if (prev !== 32 && prev !== 9 && prev !== 10 && prev !== 13 && prev !== 12) return i;
    i--;
  }
  return -1;
}

function getOrBuildDelimIndex(
  frame: EmStrongDelCloserHintFrame,
  slot: 0 | 1 | 2,
  scanReg: RegExp,
): DelimIndex {
  let index = frame[3][slot];
  if (!index || frame[4][slot] !== scanReg) {
    const pos: number[] = [];
    const rStart: number[] = [];
    const len: number[] = [];
    const kind: number[] = [];
    const maskedSrc = frame[0];
    scanReg.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = scanReg.exec(maskedSrc)) !== null) {
      const rDelim = match[1] || match[2] || match[3] || match[4] || match[5] || match[6];
      if (!rDelim) continue;
      pos.push(match.index);
      rStart.push(match.index + match[0].length - rDelim.length);
      len.push(rDelim.length);
      kind.push(match[3] || match[4] ? 0 : (match[5] || match[6] ? 2 : 1));
    }
    index = [pos, rStart, len, kind, []];
    frame[3][slot] = index;
    frame[4][slot] = scanReg;
  }
  return index;
}

function getMaxCloseable(index: DelimIndex, classId: number, isDel?: boolean): Int32Array {
  let arr = index[4][classId];
  if (arr) return arr;
  const len = index[2];
  const kind = index[3];
  const m = len.length;
  arr = new Int32Array(m + 1);
  const skipMod = isDel || !classId ? -1 : 3 - (classId >> 2);
  const openerCanClose = (classId & 2) !== 0;
  const midRun = (classId & 1) !== 0;
  const target = classId + 1;
  let mc = 0;
  for (let i = m - 1; i >= 0; i--) {
    const rLen = len[i];
    const k = kind[i];
    if (isDel && rLen !== target) {
      // ignore non-matching tilde run length
    } else if (k === 0) {
      mc = mc > rLen ? mc - rLen : 0;
    } else if (skipMod !== -1 && (k === 2 || openerCanClose) && rLen % 3 === skipMod) {
      if (midRun && k === 2) mc = 0;
    } else {
      mc += rLen;
    }
    arr[i] = mc;
  }
  index[4][classId] = arr;
  return arr;
}

export function setEmSkip(
  state: { emSkip?: number } | undefined,
  maskedSrc: string,
  start: number,
  len: number,
  code: number,
  skip = len,
): void {
  if (!state || skip <= 1 || start < 0 || start + len > maskedSrc.length) return;
  for (let i = 0; i < len; i++) {
    if (maskedSrc.charCodeAt(start + i) !== code) return;
  }
  state.emSkip = skip;
}

/**
 * Unified linear-time closer scan for both `emStrong` (`slot 0 | 1`) and `del`
 * (`slot 2`), supporting both custom and built-in right-delimiter regexes (P0-5).
 * Returns `[rawLen, rLength]` on match, or `undefined` on miss.
 */
export function scanDelimClose(
  tokenizer: object,
  maskedSrc: string,
  srcStart: number,
  slot: 0 | 1 | 2,
  lLength: number,
  endReg: RegExp,
  runLength = 0,
  openerCanClose = false,
  midRun = false,
  pedantic = false,
  state?: { emSkip?: number },
): [number, number] | undefined {
  const top = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1);
  const frame = top && top[0] === maskedSrc ? top : null;
  const lastCloser = cachedLastCloser(tokenizer, maskedSrc, slot, frame);
  const windowStart = srcStart + lLength;
  if (lastCloser < windowStart) return;

  const isDel = slot === 2;
  const builtIn = isDel || srcStart < 0 ? undefined : getBuiltInEmStrongRegs(endReg, slot);
  const scanReg = isDel
    ? (srcStart >= 0 && endReg === origDelRDelim && lLength <= 2 ? endReg : undefined)
    : builtIn?.[0];

  let scanStart = windowStart;
  if (builtIn) {
    let hasDbl = frame ? frame[2][slot] : -1;
    if (hasDbl < 0) {
      hasDbl = maskedSrc.includes(slot ? '**' : '__') ? 1 : 0;
      if (frame) frame[2][slot] = hasDbl;
    }
    if (hasDbl) {
      builtIn[1].lastIndex = windowStart;
      const orphan = builtIn[1].exec(maskedSrc);
      if (orphan) scanStart += orphan[0].length;
    }
  }

  let index = scanReg && frame && frame[4][slot] === scanReg ? frame[3][slot] : undefined;
  let k = 0, delimTotal = lLength, midDelimTotal = 0, hops = 0, checkIndex = !!index;
  const haystack = scanReg ? maskedSrc : maskedSrc.slice(windowStart);
  const reg = scanReg ?? endReg;
  const limit = scanReg ? lastCloser : lastCloser - windowStart;
  const baseOffset = scanReg ? -srcStart : lLength;
  if (!index) reg.lastIndex = scanReg ? scanStart : 0;

  for (;;) {
    if (checkIndex) {
      checkIndex = false;
      index ??= getOrBuildDelimIndex(frame!, slot, scanReg!);
      const posArr = index[0];
      let lo = 0, hi = posArr.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (posArr[mid] < scanStart) lo = mid + 1;
        else hi = mid;
      }
      k = lo;
      const rem = runLength % 3;
      const classId = isDel ? lLength - 1 : (rem ? (rem << 2) | (openerCanClose ? 2 : 0) | (midRun ? 1 : 0) : 0);
      if (lLength > getMaxCloseable(index, classId, isDel)[k]) {
        if (!isDel && state && lLength > 1) {
          const midClassId = pedantic ? 0 : (slot ? classId : (classId ? classId | 1 : 0));
          setEmSkip(state, maskedSrc, srcStart, lLength, DELIMS.charCodeAt(slot), lLength - getMaxCloseable(index, midClassId)[k]);
        }
        return;
      }
      delimTotal = lLength;
      midDelimTotal = 0;
    }
    let rLength: number, evKind: number, rStart: number;
    if (index) {
      if (k >= index[2].length) return;
      rLength = index[2][k];
      evKind = index[3][k];
      rStart = index[1][k] - srcStart;
      k++;
    } else {
      const match = reg.exec(haystack);
      if (!match || match.index > limit) {
        if (scanReg && frame && (lLength > 2 || maskedSrc.length >= 64)) {
          checkIndex = true;
          continue;
        }
        return;
      }
      const rDelim = match[1] || match[2] || match[3] || match[4] || match[5] || match[6];
      if (!rDelim) continue;
      if (scanReg && frame && ++hops > 16) {
        checkIndex = true;
        continue;
      }
      rLength = rDelim.length;
      evKind = match[3] || match[4] ? 0 : (match[5] || match[6] ? 2 : 1);
      rStart = baseOffset + match.index + match[0].length - rLength;
    }
    if (isDel && rLength !== lLength) continue;
    if (evKind === 0) {
      delimTotal += rLength;
      continue;
    }
    if (!isDel && (evKind === 2 || openerCanClose) && runLength % 3 && !((runLength + rLength) % 3)) {
      if (midRun && evKind === 2) {
        if (!index && scanReg && frame && lLength > 2) {
          checkIndex = true;
          continue;
        }
        return;
      }
      midDelimTotal += rLength;
      continue;
    }
    delimTotal -= rLength;
    if (delimTotal > 0) continue;
    rLength = Math.min(rLength, rLength + delimTotal + midDelimTotal);
    return [rStart + rLength, rLength];
  }
}

export function lastCodePoint(str: string, end: number): string {
  if (end <= 0) return '';
  return (str.charCodeAt(end - 1) & 0xfc00) === 0xdc00 && end > 1 && (str.charCodeAt(end - 2) & 0xfc00) === 0xd800
    ? str.slice(end - 2, end)
    : str[end - 1];
}

/**
 * Push a lazy closer-hint frame for the current inline pass's `maskedSrc`.
 * `endEmStrongDelCloserScan` drops this frame when the inline pass ends.
 */
export function beginEmStrongDelCloserScan(tokenizer: object, maskedSrc: string): void {
  const frame: EmStrongDelCloserHintFrame = [
    maskedSrc,
    [-2, -2, -2],
    [-1, -1],
    [],
    [],
  ];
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

function cachedLastCloser(
  tokenizer: object,
  maskedSrc: string,
  slot: 0 | 1 | 2,
  frame: EmStrongDelCloserHintFrame | null = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1) ?? null,
): number {
  if (frame && frame[0] === maskedSrc) {
    return frame[1][slot] === -2 ? (frame[1][slot] = findLastPossibleCloserBackward(maskedSrc, slot)) : frame[1][slot];
  }
  return findLastPossibleCloserBackward(maskedSrc, slot);
}

/**
 * Index in `maskedSrc` of the last `*` or `_` run that can close emphasis
 * or strong. Uses the active inline-pass frame when `maskedSrc` matches;
 * otherwise scans backward and discards the result.
 */
export function cachedLastPossibleEmStrongCloserIndex(tokenizer: object, maskedSrc: string, delim: '*' | '_'): number {
  return cachedLastCloser(tokenizer, maskedSrc, delim === '*' ? 0 : 1);
}

/**
 * Index in `maskedSrc` of the last `~` run that can close strikethrough.
 * Uses the active inline-pass frame when `maskedSrc` matches; otherwise
 * scans backward and discards the result.
 */
export function cachedLastPossibleDelCloserIndex(tokenizer: object, maskedSrc: string): number {
  return cachedLastCloser(tokenizer, maskedSrc, 2);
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
