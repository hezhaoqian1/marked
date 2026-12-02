import {
  other,
  origInlineSets,
  origPunct,
} from './rules.ts';

const [origInGfm, , , origInPed] = origInlineSets;

export function snapProto(p: object): Record<string, unknown> {
  const o: Record<string, unknown> = Object.create(null);
  for (const k of Object.getOwnPropertyNames(p)) o[k] = (p as Record<string, unknown>)[k];
  return o;
}

/**
 * Helpers
 */
const HTML_LABEL_SPECIAL_RE = /[\[\]`]/g;
const ESC_MAP: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtmlEntities(html: string, encode?: boolean): string {
  if (!other.escapeTest.test(html)) return html;
  return html.replace(encode ? other.escapeReplace : other.escapeReplaceNoEncode, ch => ESC_MAP[ch]);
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
  if (!text.includes('&') || !text.includes(';') || (!(anyPunct && hasBs) && !other.numericCharacterReference.test(text))) {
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
    return !code || code > 0x10ffff || (code >> 11) === 27 ? '�' : code === 38 ? '&amp;' : String.fromCodePoint(code);
  });
}

const CLEAN_URL_RE = /^[\w:/.\-?#&=]*$/;

export function cleanUrl(href: string) {
  if (CLEAN_URL_RE.test(href)) return href;
  try {
    return encodeURI(href).replace(other.percentDecode, '%');
  } catch {
    return null;
  }
}

function trimCell(str: string, start: number, end: number, unesc: boolean): string {
  let c: number;
  while (start < end && ((c = str.charCodeAt(start)) === 32 || c === 9)) start++;
  while (end > start && ((c = str.charCodeAt(end - 1)) === 32 || c === 9)) end--;
  const s = str.slice(start, end);
  return unesc ? s.replace(other.slashPipe, '|') : s;
}

export function splitCells(tableRow: string, count?: number): string[] {
  const len = tableRow.length, cells: string[] = [];
  let cellStart = 0, bs = 0, escPipe = false;
  for (let i = 0; i < len; i++) {
    const c = tableRow.charCodeAt(i);
    if (c === 92 /* \ */) { bs++; continue; }
    if (c === 124 /* | */) {
      if (bs & 1) escPipe = true;
      else {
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

export function trimTrailingBlankLines(str: string, keep = 1): string {
  let end = str.length, blanks = 0;
  for (;;) {
    const c = str.charCodeAt(end - 1);
    if (end && c !== 10 && c !== 32 && c !== 9) break;
    const nl = end > 0 ? str.lastIndexOf('\n', end - 1) : -1;
    if (rtrim(str.slice(nl + 1, end), ' \t')) break;
    blanks++;
    if (nl < 0) return blanks <= keep ? str : '';
    end = nl;
  }
  return blanks <= keep ? str : str.slice(0, end);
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

export function findClosingBracket(str: string) {
  // an opening paren on its own is still unbalanced, so both have to be absent
  if (!str.includes('(') && !str.includes(')')) return -1;

  let level = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c === 92 /* \ */) i++;
    else if (c === 40) level++;
    else if (c === 41 && --level < 0) return i;
  }

  return level > 0 ? -2 : -1;
}

export function lastCodePoint(str: string, end: number): string {
  if (end <= 0) return '';
  return str.charCodeAt(end - 1) >> 10 === 55 && end > 1 && str.charCodeAt(end - 2) >> 10 === 54
    ? str.slice(end - 2, end)
    : str[end - 1];
}

export function expandTabs(line: string, indent = 0) {
  if (!line.includes('\t')) return line;
  let col = indent, out = '';
  for (const ch of line) {
    const n = ch === '\t' ? 4 - (col % 4) : 1;
    out += ch === '\t' ? ' '.repeat(n) : ch;
    col += n;
  }
  return out;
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
    let i = 0, col = 0, depth = 0, contentCol = 0, prefix = '', indent = '', kIndent = '';
    const maxDepth = fence ? fDepth : Infinity;
    while (depth < maxDepth) {
      let j = i, mc = col;
      while (line[j] === ' ' || line[j] === '\t') mc += line[j++] === '\t' ? 4 - (mc % 4) : 1;
      if (line[j] !== '>' || mc - contentCol > 3) break;
      prefix += ' '.repeat(mc - col) + '>';
      depth++;
      col = mc + 1;
      contentCol = line[i = j + 1] === ' ' || line[i] === '\t' ? col + 1 : col;
    }
    let rest = line, content = line;
    if (depth) {
      while ((line[i] === ' ' || line[i] === '\t') && col < contentCol + 4) {
        const ch = line[i++], n = ch === '\t' ? 4 - (col % 4) : 1, sp = ' '.repeat(n);
        indent += sp;
        kIndent += col < contentCol && n > 1 ? sp : ch;
        col += n;
      }
      rest = line.slice(i);
      content = ' '.repeat(Math.max(0, col - contentCol)) + rest;
    }
    if (fence && fDepth !== depth) fence = undefined;
    if (fence) {
      const cl = other.blockquoteFenceClose.exec(content)?.[1];
      if (cl && cl[0] === fence[0] && cl.length >= fence.length) fence = undefined;
      return prefix + (fence ? kIndent : indent) + rest;
    }
    if (inList = other.blockquoteListItemStart.test(content)) return line;
    if (fence = other.blockquoteFenceOpen.exec(content)?.[1]) fDepth = depth;
    return prefix + indent + rest;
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
export function canMatchTagAt(src: string, pos: number, hints: HtmlCloserHints, kind?: number): boolean {
  const c1 = kind === undefined ? src.charCodeAt(pos + 1) : 0;
  const k = kind ?? (c1 === 63 ? 1 : c1 === 33 ? (src.charCodeAt(pos + 2) === 45 && src.charCodeAt(pos + 3) === 45 ? 0 : src.charCodeAt(pos + 2) === 91 ? 2 : 3) : 3);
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
  let openEnd = openPos + 1;
  while (src.charCodeAt(openEnd) === 96) openEnd++;
  const openLen = openEnd - openPos, cached = state[0];
  if (!cached || openPos < state[1] || (cached.get(openLen) ?? 0) > openPos) {
    let map: Map<number, number> | null = null, scan = openEnd, tick: number;
    while ((tick = src.indexOf('`', scan)) !== -1) {
      let end = tick + 1;
      while (src.charCodeAt(end) === 96) end++;
      if (end - tick === openLen) return end;
      if (!cached) (map ??= new Map()).set(end - tick, tick);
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
  const ca = ri.autolink !== origInGfm.autolink || canMatchTagAt(src, pos, hints, 3);
  const s = (ct || ca) ? src.slice(pos) : '';
  return s ? (((ct ? ri.tag.exec(s) : null) || (ca ? ri.autolink.exec(s) : null))?.[0].length ?? 0) : 0;
}

/**
 * Single-pass O(n) inline span scanner respecting CommonMark §6.3 precedence
 * (code spans, inline HTML tags/comments/CDATA/PIs/declarations, and autolinks
 * take precedence over link brackets `[`/`]` and `\[`/`\]` escapes):
 * - mode 0: neutralize `[`, `]`, and `` ` `` inside HTML/autolinks for link matching
 * - mode 1: replace HTML/autolinks containing `[` or `]` with same-length `<a...a>` for `#maskSrc` / `#linkInText`
 * - mode 2: unescape `\[` and `\]` outside code spans and (when `skipHtml`) HTML/autolinks
 */
export const PED_LINK_TAIL_RE = /\(((?:\\[^)\r\n\u2028\u2029]|[^()\\\r\n\u2028\u2029])*)\)/y;
let linkTailRe: RegExp | undefined;

export function scanLinkSpans(
  src: string,
  ri: { code: RegExp; tag: RegExp; autolink: RegExp; link?: RegExp },
  mode: 0 | 1 | 2 | 3,
  skipHtml = true,
): string {
  if (mode === 3 ? (!src.includes('\\') && !src.includes('``')) : mode === 2 ? !src.includes('\\') : (!src.includes('[') || (!src.includes('`') && (!skipHtml || !src.includes('<'))))) return src;
  const stockCode = mode === 3 || ri.code === origInGfm.code, doHtml = mode < 3 && skipHtml && (mode < 2 || src.includes('<'));
  const skipLinkTail = mode < 2 && ri.link === (skipHtml ? origInGfm.link : origInPed.link);
  let bt: BacktickState | null = null, hints: HtmlCloserHints | null = null, out = '', last = 0, depth = 0, lastParen = -2;
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    if (c === 92) {
      if (mode === 3) {
        const cp = src.codePointAt(i + 1);
        if (cp !== undefined && origPunct.test(String.fromCodePoint(cp))) {
          const len = cp > 0xffff ? 3 : 2;
          out += src.slice(last, i) + '+'.repeat(len);
          last = i + len;
          i += len - 1;
        } else i++;
      } else {
        const n = src[i + 1];
        if (mode === 2 && (n === '[' || n === ']')) {
          out += src.slice(last, i) + n;
          last = ++i + 1;
        } else i++;
      }
    } else if (skipLinkTail && c === 91) {
      depth++;
    } else if (skipLinkTail && c === 93 && depth > 0) {
      depth--;
      if (src.charCodeAt(i + 1) === 40 && (lastParen === -2 ? (lastParen = src.lastIndexOf(')')) : lastParen) > i + 1) {
        const lt = skipHtml
          ? (linkTailRe ??= new RegExp(origInGfm.link.source.slice(origInGfm.link.source.indexOf('\\]\\(') + 2), 'y'))
          : PED_LINK_TAIL_RE;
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
      if (mode !== 2 && maskEnd > start) {
        const seg = src.slice(start, maskEnd);
        const rep = mode === 3
          ? seg.replace(/`/g, '+')
          : c === 60 && mode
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

export function withSaved<T extends object, R>(obj: T | null | undefined, keys: readonly (keyof T)[], fn: () => R): R {
  if (!obj) return fn();
  const prev: Partial<T> = {};
  for (const k of keys) prev[k] = obj[k];
  try {
    return fn();
  } finally {
    Object.assign(obj, prev);
  }
}
