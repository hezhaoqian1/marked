import {
  other,
  origInlineSets,
} from './rules.ts';

const [origInGfm] = origInlineSets;

/**
 * Helpers
 */
const ENTITY_BODY_RE = /(?:#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);/y;
const HTML_LABEL_SPECIAL_RE = /[\[\]`]/g;
const ESC_MAP: Record<number, string> = { 38: '&amp;', 60: '&lt;', 62: '&gt;', 34: '&quot;', 39: '&#39;' };

export function escapeHtmlEntities(html: string, encode?: boolean): string {
  // Fast V8 native regex pre-check skips clean strings without a JS per-char loop.
  if (!other.escapeTest.test(html)) return html;

  let out = '', last = 0;

  for (let i = 0; i < html.length; i++) {
    const c = html.charCodeAt(i), rep = ESC_MAP[c];
    if (!rep || (c === 38 && !encode && ((ENTITY_BODY_RE.lastIndex = i + 1), ENTITY_BODY_RE.test(html)))) continue;
    out += html.slice(last, i) + rep;
    last = i + 1;
  }

  return last ? out + html.slice(last) : html;
}

let unescRe: RegExp | undefined;

/**
 * Numeric character references are recognized outside code and are equivalent to the
 * character they name. Values that are zero, out of range, or a surrogate become the
 * replacement character. When `anyPunct` is provided (for link href/title, defs, and
 * fenced code info strings), backslash escapes and numeric character references are
 * resolved in a single left-to-right pass per CommonMark §2.4/§2.5.
 */
export function decodeNumericCharacterReferences(text: string, anyPunct?: RegExp): string {
  if (!text) return text;
  const isStock = anyPunct === origInGfm.anyPunctuation, hasBs = !isStock || text.includes('\\');
  if (!(text.includes('&#') && other.numericCharacterReference.test(text)) && !(anyPunct && hasBs && text.includes('&') && text.includes(';'))) {
    return anyPunct && hasBs ? text.replace(anyPunct, '$1') : text;
  }
  const ncr = other.numericCharacterReferenceOrAmpersand;
  const re = !anyPunct
    ? ncr
    : isStock
      ? (unescRe ??= new RegExp(anyPunct.source + '|' + ncr.source, 'gu'))
      : new RegExp(anyPunct.source + '|' + ncr.source, anyPunct.flags.replace('y', '') + (anyPunct.global ? '' : 'g'));
  // A decoded character or escaped `&` must not join its neighbours into a new reference,
  // so every `&` that is not already one is escaped here.
  return text.replace(re, (m: string, ...args: unknown[]) => {
    const k = args.length - (typeof args.at(-1) === 'string' ? 5 : 6);
    const n = (args[k] ?? args[k + 1]) as string | undefined;
    if (!n) {
      if (anyPunct) for (let i = 0; i < k; i++) if (args[i] !== undefined) return args[i] === '&' ? '&amp;' : args[i] as string;
      return anyPunct && m !== '&' ? m : '&amp;';
    }
    const code = parseInt(n, args[k] ? 10 : 16);
    if (!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
      return '�';
    }
    return code === 38 ? '&amp;' : String.fromCodePoint(code);
  });
}

export function cleanUrl(href: string) {
  try {
    return encodeURI(href).replace(other.percentDecode, '%');
  } catch {
    return null;
  }
}

function trimCell(str: string, start: number, end: number, unesc: boolean): string {
  const s = str.slice(start, end).trim();
  return unesc ? s.replace(other.slashPipe, '|') : s;
}

export function splitCells(tableRow: string, count?: number): string[] {
  const len = tableRow.length;
  const cells: string[] = [];
  let cellStart = 0, bs = 0, escPipe = false;

  for (let i = 0; i < len; i++) {
    const c = tableRow.charCodeAt(i);
    if (c === 92 /* \ */) {
      bs++;
      continue;
    }
    if (c === 124 /* | */) {
      if (bs & 1) {
        escPipe = true;
      } else {
        const cell = trimCell(tableRow, cellStart, i, escPipe);
        escPipe = false;
        // First cell in a row cannot be empty if preceded by a leading pipe
        if (cells.length || cellStart || cell) cells.push(cell);
        cellStart = i + 1;
      }
    }
    bs = 0;
  }

  const last = trimCell(tableRow, cellStart, len, escPipe);
  if (last) cells.push(last);

  if (count) {
    if (cells.length > count) cells.length = count;
    else while (cells.length < count) cells.push('');
  }

  return cells;
}

/**
 * Remove trailing characters in `c`. Equivalent to str.replace(/[c]*$/, '') without ReDoS.
 */
export function rtrim(str: string, c = ' \t\n') {
  let end = str.length;
  while (end && c.includes(str[end - 1])) end--;
  return str.slice(0, end);
}

export function trimTrailingBlankLines(str: string): string {
  let end = str.length, blanks = 0;
  for (;;) {
    const nl = end > 0 ? str.lastIndexOf('\n', end - 1) : -1;
    if (rtrim(str.slice(nl + 1, end), ' \t')) break;
    blanks++;
    if (nl < 0) return blanks <= 1 ? str : '';
    end = nl;
  }
  return blanks <= 1 ? str : str.slice(0, end);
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
  if (!str.includes(b[0]) && !str.includes(b[1])) return -1;

  const b0 = b.charCodeAt(0), b1 = b.charCodeAt(1);
  let level = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c === 92 /* \ */) i++;
    else if (c === b0) level++;
    else if (c === b1 && --level < 0) return i;
  }

  return level > 0 ? -2 : -1;
}

/** Tuple `[ev, mc]` where `ev` holds stride-4 `[pos, rStart, len, kind]` delimiter events. */
type DelimIndex = [number[], (Int32Array | undefined)[]];

/**
 * Lazy closer hints and delimiter indices for one inline `maskedSrc`:
 * `[maskedSrc, lastAst, lastUnd, lastDel, hasDblUnd, hasDblAst, tokenizer, idx?, reg?]`.
 * Held only while that pass runs (#4099, P0-5).
 */
export type EmStrongDelCloserHintFrame = [
  string,
  number,
  number,
  number,
  number,
  number,
  object,
  (DelimIndex | undefined)[]?,
  (RegExp | undefined)[]?,
];

const DELIMS = '*_~';
const emStrongScanRegs = new WeakMap<RegExp, [RegExp, RegExp]>();

/**
 * Active closer-hint frame for the synchronous inline pass currently running.
 * Nested passes save and restore the outer frame via `begin/endEmStrongDelCloserScan`
 * so `maskedSrc` and `tokenizer` are never retained after parsing returns (#4099).
 */
let activeCloserFrame: EmStrongDelCloserHintFrame | null = null;

function getBuiltInEmStrongRegs(endReg: RegExp, slot: 0 | 1): [RegExp, RegExp] | undefined {
  if (!origInlineSets.some(s => s[slot ? 'emStrongRDelimUnd' : 'emStrongRDelimAst'] === endReg)) return;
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
  const ch = DELIMS[slot], code = DELIMS.charCodeAt(slot);
  let i = src.length - 1;
  while (i > 0 && (i = src.lastIndexOf(ch, i)) > 0) {
    while (i > 0 && src.charCodeAt(i - 1) === code) i--;
    if (!i) return -1;
    if (!' \t\n\r\f'.includes(src[i - 1])) return i;
    i--;
  }
  return -1;
}

function readDelimMatch(match: RegExpExecArray): string | undefined {
  return match[1] || match[2] || match[3] || match[4] || match[5] || match[6];
}

function readDelimKind(match: RegExpExecArray): number {
  return match[3] || match[4] ? 0 : (match[5] || match[6] ? 2 : 1);
}

function getOrBuildDelimIndex(
  frame: EmStrongDelCloserHintFrame,
  slot: 0 | 1 | 2,
  scanReg: RegExp,
): DelimIndex {
  const idxs = frame[7] ??= [], regs = frame[8] ??= [];
  let index = idxs[slot];
  if (!index || regs[slot] !== scanReg) {
    const ev: number[] = [], maskedSrc = frame[0];
    scanReg.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = scanReg.exec(maskedSrc))) {
      const r = readDelimMatch(m);
      if (r) ev.push(m.index, m.index + m[0].length - r.length, r.length, readDelimKind(m));
    }
    idxs[slot] = index = [ev, []];
    regs[slot] = scanReg;
  }
  return index;
}

function getMaxCloseable(index: DelimIndex, classId: number, isDel?: boolean): Int32Array {
  let arr = index[1][classId];
  if (arr) return arr;
  const ev = index[0], m = ev.length >> 2;
  arr = new Int32Array(m + 1);
  const skipMod = isDel || !classId ? -1 : 3 - (classId >> 2), canClose = classId & 2, midRun = classId & 1;
  let mc = 0;
  for (let i = m - 1; i >= 0; i--) {
    const rLen = ev[(i << 2) + 2], k = ev[(i << 2) + 3];
    if (isDel && rLen !== classId + 1) {
      // ignore non-matching tilde run length
    } else if (!k) mc = mc > rLen ? mc - rLen : 0;
    else if (skipMod !== -1 && (k === 2 || canClose) && rLen % 3 === skipMod) {
      if (midRun && k === 2) mc = 0;
    } else mc += rLen;
    arr[i] = mc;
  }
  index[1][classId] = arr;
  return arr;
}

export function setEmSkip(
  state: { _e?: number } | undefined,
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
  state._e = skip;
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
  state?: { _e?: number },
): [number, number] | undefined {
  const frame = activeCloserFrame && activeCloserFrame[6] === tokenizer && activeCloserFrame[0] === maskedSrc
    ? activeCloserFrame
    : null;
  const lastCloser = cachedLastCloser(tokenizer, maskedSrc, slot, frame);
  const windowStart = srcStart + lLength;
  if (lastCloser < windowStart) return;

  const isDel = slot === 2;
  const builtIn = isDel || srcStart < 0 ? undefined : getBuiltInEmStrongRegs(endReg, slot);
  const scanReg = isDel
    ? (srcStart >= 0 && endReg === origInGfm.delRDelim && lLength <= 2 ? endReg : undefined)
    : builtIn?.[0];

  let scanStart = windowStart;
  if (builtIn) {
    const dSlot = (slot + 4) as 4 | 5;
    let hasDbl = frame ? frame[dSlot] : -1;
    if (hasDbl < 0) {
      hasDbl = +maskedSrc.includes(slot ? '**' : '__');
      if (frame) frame[dSlot] = hasDbl;
    }
    if (hasDbl) {
      builtIn[1].lastIndex = windowStart;
      scanStart += builtIn[1].exec(maskedSrc)?.[0].length ?? 0;
    }
  }

  let index = scanReg && frame?.[8]?.[slot] === scanReg ? frame[7]?.[slot] : undefined;
  let k = 0, delimTotal = lLength, midDelimTotal = 0, hops = 0, checkIndex = !!index;
  const haystack = scanReg ? maskedSrc : maskedSrc.slice(windowStart), reg = scanReg ?? endReg, limit = scanReg ? lastCloser : lastCloser - windowStart, baseOffset = scanReg ? -srcStart : lLength;
  if (!index) reg.lastIndex = scanReg ? scanStart : 0;

  for (;;) {
    if (checkIndex) {
      checkIndex = false;
      index ??= getOrBuildDelimIndex(frame!, slot, scanReg!);
      const ev = index[0];
      let lo = 0, hi = ev.length >> 2;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (ev[mid << 2] < scanStart) lo = mid + 1;
        else hi = mid;
      }
      k = lo;
      const rem = runLength % 3;
      const classId = isDel ? lLength - 1 : (rem ? (rem << 2) | (openerCanClose ? 2 : 0) | (midRun ? 1 : 0) : 0);
      if (lLength > getMaxCloseable(index, classId, isDel)[k]) {
        if (!isDel && state && lLength > 1) {
          setEmSkip(state, maskedSrc, srcStart, lLength, DELIMS.charCodeAt(slot), lLength - getMaxCloseable(index, pedantic ? 0 : (slot || !classId ? classId : classId | 1))[k]);
        }
        return;
      }
      delimTotal = lLength;
      midDelimTotal = 0;
    }
    let rLength: number, evKind: number, rStart: number;
    if (index) {
      const ev = index[0], o = k++ << 2;
      if (o >= ev.length) return;
      rStart = ev[o + 1] - srcStart;
      rLength = ev[o + 2];
      evKind = ev[o + 3];
    } else {
      const match = reg.exec(haystack);
      if (!match || match.index > limit) {
        if (scanReg && frame && (lLength > 2 || maskedSrc.length >= 64)) {
          checkIndex = true;
          continue;
        }
        return;
      }
      const rDelim = readDelimMatch(match);
      if (!rDelim) continue;
      if (scanReg && frame && ++hops > 16) {
        checkIndex = true;
        continue;
      }
      rLength = rDelim.length;
      evKind = readDelimKind(match);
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
 * Swap the active closer-hint frame for the current inline pass's `maskedSrc`.
 * Pass `(null, tokenizer, maskedSrc)` to enter a pass and `(prev)` to restore on exit.
 */
export function swapCloserFrame(
  next: EmStrongDelCloserHintFrame | null,
  tokenizer?: object,
  maskedSrc?: string,
): EmStrongDelCloserHintFrame | null {
  const prev = activeCloserFrame;
  activeCloserFrame = tokenizer ? [maskedSrc!, -2, -2, -2, -1, -1, tokenizer] : next;
  return prev;
}

/**
 * Index in `maskedSrc` of the last `*`, `_`, or `~` run that can close
 * emphasis, strong, or strikethrough. Uses the active inline-pass frame when
 * `tokenizer` and `maskedSrc` match; otherwise scans backward and discards the result.
 */
export function cachedLastCloser(
  tokenizer: object,
  maskedSrc: string,
  slot: 0 | 1 | 2,
  frame: EmStrongDelCloserHintFrame | null = activeCloserFrame?.[6] === tokenizer ? activeCloserFrame : null,
): number {
  const i = (slot + 1) as 1 | 2 | 3;
  return frame?.[0] === maskedSrc
    ? (frame[i] === -2 ? (frame[i] = findLastPossibleCloserBackward(maskedSrc, slot)) : frame[i])
    : findLastPossibleCloserBackward(maskedSrc, slot);
}

export function expandTabs(line: string, indent = 0) {
  let col = indent, out = '';
  for (const ch of line) {
    const n = ch === '\t' ? 4 - (col % 4) : 1;
    out += ch === '\t' ? ' '.repeat(n) : ch;
    col += n;
  }
  return out;
}

export function stepFence(fence: string | undefined, line: string, ro = other, skip?: boolean): string | undefined {
  if (skip) return fence;
  if (fence) {
    const cl = ro.blockquoteFenceClose.exec(line)?.[1];
    return cl && cl[0] === fence[0] && cl.length >= fence.length ? undefined : fence;
  }
  return ro.blockquoteFenceOpen.exec(line)?.[1];
}

/**
 * Expands the tabs in block quote markers and the indentation after them to spaces, with tab
 * stops measured from the start of the line. Inside fenced code the indentation is code content,
 * so a tab there stays literal. Lines from the first list item on are returned as is, because
 * the item's columns and the fences inside it are not tracked here.
 */
export function expandBlockquoteTabs(lines: string[]) {
  let fence: string | undefined, fDepth = 0, inList = false;
  return lines.map((line) => {
    if (inList) return line;
    let i = 0, col = 0, depth = 0, contentCol = 0, prefix = '';
    const maxDepth = fence ? fDepth : Infinity;
    while (depth < maxDepth) {
      let j = i, markerCol = col;
      while (line[j] === ' ' || line[j] === '\t') markerCol += line[j++] === '\t' ? 4 - (markerCol % 4) : 1;
      if (line[j] !== '>' || markerCol - contentCol > 3) break;
      prefix += ' '.repeat(markerCol - col) + '>';
      depth++;
      i = j + 1;
      col = markerCol + 1;
      contentCol = line[i] === ' ' || line[i] === '\t' ? col + 1 : col;
    }
    let expanded = line, keptIndent = line, content = line;
    if (depth) {
      let indent = '', kIndent = '';
      while ((line[i] === ' ' || line[i] === '\t') && col < contentCol + 4) {
        const added = line[i] === '\t' ? 4 - (col % 4) : 1, sp = ' '.repeat(added);
        indent += sp;
        kIndent += col < contentCol && added > 1 ? sp : line[i];
        col += added;
        i++;
      }
      const rest = line.slice(i);
      expanded = prefix + indent + rest;
      keptIndent = prefix + kIndent + rest;
      content = ' '.repeat(Math.max(0, col - contentCol)) + rest;
    }
    if (fence && fDepth !== depth) fence = undefined;
    if (fence) {
      if (fence = stepFence(fence, content)) return keptIndent;
      return expanded;
    }
    if (inList = other.blockquoteListItemStart.test(content)) return line;
    if (fence = stepFence(undefined, content)) fDepth = depth;
    return expanded;
  }).join('\n');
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
  const k = c1 === 63 ? 1 : c1 === 33 ? (src.charCodeAt(pos + 2) === 45 && src.charCodeAt(pos + 3) === 45 ? 0 : src.charCodeAt(pos + 2) === 91 ? 2 : 3) : 3;
  return (hints[k] === -2 ? (hints[k] = src.lastIndexOf(TAG_CLOSERS[k])) : hints[k]) >= pos + 2;
}

/** Tuple `[lastPosByLen, builtFrom]` for lazy backtick run-length indexing. */
export type BacktickState = [Map<number, number> | null, number];

/**
 * Find the exclusive end of the matching closing backtick run for the run
 * starting at `openPos`, or `-1` on miss. On the first miss, indexes the last
 * position of every run length in the same single pass so distinct unmatched
 * runs stay O(n).
 */
export function findClosingBackticks(src: string, openPos: number, state: BacktickState): number {
  const len = src.length;
  let openEnd = openPos + 1;
  while (openEnd < len && src.charCodeAt(openEnd) === 96) openEnd++;
  const openLen = openEnd - openPos;
  const cached = state[0];
  if (!cached || openPos < state[1] || (cached.get(openLen) ?? 0) > openPos) {
    let map: Map<number, number> | null = null, scan = openEnd;
    while (scan < len) {
      const tick = src.indexOf('`', scan);
      if (tick === -1) break;
      let end = tick + 1;
      while (end < len && src.charCodeAt(end) === 96) end++;
      const runLen = end - tick;
      if (runLen === openLen) return end;
      if (!cached) (map ??= new Map()).set(runLen, tick);
      scan = end;
    }
    if (!cached) {
      state[0] = map ?? new Map();
      state[1] = openEnd;
    }
  }
  return -1;
}

/**
 * Match an inline HTML tag/comment/CDATA/PI/declaration or autolink at `pos`
 * in `src`, returning its matched length (`0` on miss).
 */
export function matchHtmlOrAutolinkLen(
  src: string,
  pos: number,
  ri: { tag: RegExp; autolink: RegExp },
  hints: HtmlCloserHints,
): number {
  const ct = ri.tag !== origInGfm.tag || canMatchTagAt(src, pos, hints);
  const ca = ri.autolink !== origInGfm.autolink || (hints[3] < -1 ? (hints[3] = src.lastIndexOf('>')) : hints[3]) >= pos + 2;
  const s = (ct || ca) ? src.slice(pos) : '';
  return s ? (((ct ? ri.tag.exec(s) : null) || (ca ? ri.autolink.exec(s) : null))?.[0].length ?? 0) : 0;
}

/**
 * Single-pass O(n) inline span scanner respecting CommonMark §6.3 precedence
 * (code spans, inline HTML tags/comments/CDATA/PIs/declarations, and autolinks
 * take precedence over link brackets `[`/`]` and `\[`/`\]` escapes):
 * - mode 0: neutralize `[`, `]`, and `` ` `` inside HTML/autolinks for link matching
 * - mode 1: replace HTML/autolinks containing `[` or `]` with same-length `<a...a>` for `#maskSrc` / `linkInText`
 * - mode 2: unescape `\[` and `\]` outside code spans and (when `skipHtml`) HTML/autolinks
 */
let linkTailRe: RegExp | undefined;

export function scanLinkSpans(
  src: string,
  ri: { code: RegExp; tag: RegExp; autolink: RegExp; link?: RegExp },
  mode: 0 | 1 | 2,
  skipHtml = true,
): string {
  if (mode === 2 ? !src.includes('\\') : (!src.includes('[') || (!src.includes('`') && (!skipHtml || !src.includes('<'))))) return src;
  const stockCode = ri.code === origInGfm.code, doHtml = skipHtml && (mode < 2 || src.includes('<'));
  const skipLinkTail = mode < 2 && (ri.link === origInGfm.link || !skipHtml);
  let bt: BacktickState | null = null, hints: HtmlCloserHints | null = null, out = '', last = 0, depth = 0, lastParen = -2;
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    if (c === 92) {
      const n = src[i + 1];
      if (mode === 2 && (n === '[' || n === ']')) {
        out += src.slice(last, i) + n;
        last = ++i + 1;
      } else {
        i++;
      }
    } else if (skipLinkTail && c === 91) {
      depth++;
    } else if (skipLinkTail && c === 93 && depth > 0) {
      depth--;
      if (src.charCodeAt(i + 1) === 40 && (lastParen === -2 ? (lastParen = src.lastIndexOf(')')) : lastParen) > i + 1) {
        const lt = linkTailRe ??= new RegExp(origInGfm.link.source.slice(origInGfm.link.source.indexOf('\\]\\(') + 2), 'y');
        lt.lastIndex = i + 1;
        const tm = lt.exec(src);
        if (tm) i += tm[0].length;
      }
    } else if (c === 96 || (doHtml && c === 60)) {
      let start = i;
      const end = c === 96
        ? (stockCode ? findClosingBackticks(src, i, bt ??= [null, 0]) : (ri.code.exec(src.slice(i))?.[0].length ?? 0) + i)
        : matchHtmlOrAutolinkLen(src, i, ri, hints ??= [-2, -2, -2, -2]) + i;
      if (end <= i) {
        if (c === 96) while (src.charCodeAt(i + 1) === 96) i++;
        continue;
      }
      if (c === 96) while (start < end && src.charCodeAt(start) === 96) start++;
      const maskEnd = end - (start - i);
      if (mode < 2 && maskEnd > start) {
        const seg = src.slice(start, maskEnd);
        const rep = c === 60 && mode
          ? (seg.search(HTML_LABEL_SPECIAL_RE) >= 0 ? '<' + 'a'.repeat(maskEnd - start - 2) + '>' : seg)
          : seg.replace(HTML_LABEL_SPECIAL_RE, c === 96 ? 'b' : 'a');
        if (rep !== seg) {
          out += src.slice(last, start) + rep;
          last = maskEnd;
        }
      }
      i = end - 1;
    }
  }
  return last ? out + src.slice(last) : src;
}

export function withSaved<T extends object, R>(obj: T | undefined | null, keys: readonly (keyof T)[], fn: () => R): R {
  if (!obj) return fn();
  const prev: Partial<T> = {};
  for (const k of keys) prev[k] = obj[k];
  try {
    return fn();
  } finally {
    Object.assign(obj, prev);
  }
}
