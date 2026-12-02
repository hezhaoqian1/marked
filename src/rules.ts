const noopTest = { exec: () => null } as unknown as RegExp;
const listItemRegexCache = new Map<string, RegExp>();

function cachedIndentRegex(pat: string) {
  const cache: RegExp[] = [];
  return (indent: number) => {
    const i = Math.max(0, Math.min(3, indent - 1));
    cache[i] ??= new RegExp('^ {0,' + i + '}' + pat);
    return cache[i];
  };
}

function edit(regex: string | RegExp, ...reps: (string | RegExp)[]) {
  let s = typeof regex === 'string' ? regex : regex.source;
  const opt = reps.length & 1 ? reps.pop() as string : '';
  for (let i = 0; i < reps.length; i += 2) {
    const v = reps[i + 1];
    s = s.replace(reps[i], (typeof v === 'string' ? v : v.source).replace(other.caret, '$1'));
  }
  return new RegExp(s, opt);
}

const _tableAlign = '(?:\\|[ \\t]*)?:?-+:?[ \\t]*(?:\\|[ \\t]*:?-+:?[ \\t]*)*(?:\\|[ \\t]*)?';
const gfmTableHeader = '^ *([^\\n ].*)\\n {0,3}(' + _tableAlign + ')';

const blockquoteStart = /^ {0,3}>/;
const blockquoteSetextReplace2 = /^ {0,3}>[ \t]?/gm;
const _hrBody = '(?:-[ \\t]*){3,}|(?:_[ \\t]*){3,}|(?:\\*[ \\t]*){3,}';
const hrRegex = cachedIndentRegex(`(${_hrBody})(?:\\n+|$)`);
const ci = (s: string) => s.replace(/[a-z]/g, c => '[' + c + c.toUpperCase() + ']');
const _rawTag = ci('script|pre|style|textarea');
const _tag = ci('address|article|aside|base|basefont|blockquote|body|caption'
  + '|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption'
  + '|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe'
  + '|legend|li|link|main|menu|menuitem|meta|nav|noframes|ol|optgroup|option'
  + '|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title'
  + '|tr|track|ul');
// HTML blocks of types (1) to (6) can interrupt a paragraph, type (7) cannot.
// Type 5 (`<![CDATA[`) is strictly uppercase per CommonMark 0.31.2 §4.6.
const _htmlInterruptCore = `(?:</?(?:${_tag})(?:[ \\t]+|\\n|/?>|$)|<(?:(?:${_rawTag})(?:[\\s>]|$)|!--)|<\\?|<![A-Za-z]|<!\\[CDATA\\[)`;
const _heading = '#{1,6}(?:[ \\t\\n]|$)';
// CommonMark §4.5: a backtick fence's info string cannot contain backticks, so
// inline code spans like ```` ```foo``` ```` do not open a fenced code block.
const _fenceOpen = '(?:`{3,}(?=[^`\\n]*(?:\\n|$))|~~~)';

export const other = {
  codeRemoveIndent: /^(?: {0,3}\t| {1,4})/gm,
  listInterruptsParagraph: /^ {0,3}(?:[*+-]|0{0,8}1[.)])[ \t]+[^ \t\n]/,
  outputLinkReplace: /\\([\[\]])/g,
  indentCodeCompensation: /^( {1,3})(?:`{3}|~{3})/,
  beginningSpace: /^[ \t]{1,3}/,
  endingHash: /#$/,
  startingSpaceChar: /^ /,
  endingSpaceChar: / $/,
  endingSpaceTabChar: /[ \t]$/,
  nonSpaceChar: /[^ ]/,
  newLineCharGlobal: /\n/g,
  tabCharGlobal: /\t/g,
  leadingSpaceTab: /^[ \t]+/,
  multipleSpaceGlobal: /\s+/g,
  blankLine: /^[ \t]*$/,
  doubleBlankLine: /\n[ \t]*\n[ \t]*$/,
  textIndentedContinuation: /^(?:\n(?: {4}| {0,3}\t)[ \t]*[^ \t\n][^\n]*)+/,
  blockquoteStart,
  // Neutralize a lazy setext underline, including one with trailing tabs.
  // CommonMark §4.3 allows those tabs on a real underline, so the same class
  // has to be recognized here or a lazy `===\t` becomes a heading.
  blockquoteSetextReplace: /\n {0,3}((?:=+|-+)[ \t]*)(?=\n|$)/g,
  blockquoteSetextReplace2,
  blockquoteMarkerWhitespace: /^( {0,3}>)(\t[ \t]*)/gm,
  blockquoteFenceOpen: /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/,
  blockquoteFenceClose: /^ {0,3}(`{3,}|~{3,})[ \t]*$/,
  blockquoteListItemStart: /^ {0,3}(?:[*+-]|\d{1,9}[.)])(?:[ \t]|$)/,
  nestedBlockMarker: /^ {0,3}(?:(?:[*+-]|\d{1,9}[.)])(?: |$)|> ?)/,
  listReplaceNesting: /^ {1,4}(?=( {4})*[^ ])/g,
  listIsTask: /^\[[ xX]\][ \t]+\S/,
  listReplaceTask: /^\[[ xX]\][ \t]+/,
  listTaskCheckbox: /\[[ xX]\]/,
  anyLine: /\n.*\n/,
  hrefBrackets: /^<(.*)>$/,
  tableHeader: new RegExp(gfmTableHeader + '(?:\\n|$)'),
  tableDelimiter: /[:|]/,
  tableAlignChars: /^\||\|[ \t]*$/g,
  tableRowBlankLine: /\n[ \t]*$/,
  tableAlignRight: /^[ \t]*-+:[ \t]*$/,
  tableAlignCenter: /^[ \t]*:-+:[ \t]*$/,
  tableAlignLeft: /^[ \t]*:-+[ \t]*$/,
  startATag: /^<a(\s|>)/i,
  endATag: /^<\/a(\s|>)/i,
  startPreScriptTag: /^<(pre|code|kbd|script)(\s|>)/i,
  endPreScriptTag: /^<\/(pre|code|kbd|script)(\s|>)/i,
  startAngleBracket: /^</,
  endAngleBracket: />$/,
  pedanticHrefTitle: /^([^'"]*[^\s])\s+(['"])(.*)\2/,
  unicodeAlphaNumeric: /[\p{L}\p{N}]/u,
  numericCharacterReference: /&#(?:(\d{1,7})|[Xx]([A-Fa-f0-9]{1,6}));/,
  numericCharacterReferenceOrAmpersand: /&#(?:(\d{1,7})|[Xx]([A-Fa-f0-9]{1,6}));|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/g,
  escapeTest: /[&<>"']/,
  escapeReplace: /[&<>"']/g,
  escapeTestNoEncode: /[<>"']|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/,
  escapeReplaceNoEncode: /[<>"']|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/g,
  caret: /(^|[^\[])\^/g,
  percentDecode: /%25(?=[a-fA-F0-9]{2})/g,
  findPipe: /\|/g,
  splitPipe: / \|/,
  slashPipe: /\\\|/g,
  carriageReturn: /\r\n|\r/g,
  spaceLine: /^ +$/gm,
  notSpaceStart: /^\S*/,
  endingNewline: /\n$/,
  listItemRegex: (bull: string) => {
    let r = listItemRegexCache.get(bull);
    if (!r) {
      r = new RegExp(`^( {0,3}${bull})((?:[\t ][^\\n]*)?(?:\\n|$))`);
      if (listItemRegexCache.size < 16) listItemRegexCache.set(bull, r);
    }
    return r;
  },
  nextBulletRegex: cachedIndentRegex('(?:[*+-]|\\d{1,9}[.)])((?:[ \t][^\\n]*)?(?:\\n|$))'),
  hrRegex,
  fencesBeginRegex: cachedIndentRegex(_fenceOpen),
  // an ATX heading needs a space, tab, or end of line after the hashes, so lines
  // like `#tag` or `#\u00a0foo` do not end a list item; pedantic mode accepts them
  headingBeginRegex: cachedIndentRegex(_heading),
  pedanticHeadingBeginRegex: cachedIndentRegex('#'),
  // a list item ends where a paragraph would be interrupted, so this mirrors the
  // html start conditions in the paragraph rule below; type 7 is excluded there
  htmlBeginRegex: cachedIndentRegex(_htmlInterruptCore),
  blockquoteBeginRegex: cachedIndentRegex('>'),
  // list item and blockquote markers that open nested blocks at the start of a line, as in `- > # heading`
  nestedContainerMarkers: /^(?: {0,3}(?:(?:[*+-]|\d{1,9}[.)])[ \t]+|>[ \t]?))+/,
};

/**
 * Block-Level Grammar
 */

const hr = hrRegex(4);
const bullet = / {0,3}(?:[*+-]|\d{1,9}[.)])/;
// The underline may end with spaces or tabs (CommonMark §4.3). Internal
// spaces or tabs still fail to match, and more than three spaces of indent
// still do not.
// edit() block interrupt keys: J=bull, K=code, Y=hr, M=heading, G=blockquote,
// Q=fences, O=list, U=html, V=table, W=lheading.
const createLheading = (tablePat: string, tableVal: string) => applyBlockInterrupts(
  /^(?!J(?:[ \t\n]|$)|(?: {4}| {0,3}\t)|Q|G|M|U)((?:.|\n(?![ \t]*\n|O|Q|G|M|Y|U|V))+?)\n {0,3}(=+|-+)[ \t]*(?:\n+|$)/,
  other.listInterruptsParagraph, // only paragraph-interrupting lists can interrupt a setext heading
  'J', bullet,
  'Y', ` {0,3}(?:${_hrBody})(?:\\n+|$)`, // thematic break can interrupt (non-capturing)
  tablePat, tableVal,
);
const _paragraph = /^([^\n]+(?:\n(?!Y|M|W|G|Q|O|U|V|[ \t]+(?:\n|$))[^\n]+)*)/;
// CommonMark §4.7: a link label can have at most 999 characters inside the brackets.
const _blockLabel = /(?!\s*\])(?:\\[^\n]|\\(?=\n)|[^\[\]\\\n]|\n(?![ \t]*\n)){1,999}(?=\])(?<=(?<!\\)(?:\\\\)*\[[\s\S]{1,999})/;
const _title = /"(?:\\[^\n]|\\(?=\n)|[^"\\\n]|\n(?![ \t]*\n))*"|'(?:\\[^\n]|\\(?=\n)|[^'\\\n]|\n(?![ \t]*\n))*'|\((?:\\[^\n]|\\(?=\n)|[^()\\\n]|\n(?![ \t]*\n))*\)/;
const list = /^( {0,3}(?:[*+-]|\d{1,9}[.)]))([ \t][^\n]*?)?(?:\n|$)/;
const _comment = /<!--(?:-?>|[\s\S]*?(?:-->|$))/;

const applyBlockInterrupts = (s: string | RegExp, listInterrupt: RegExp | string, ...extra: (string | RegExp)[]) => edit(
  s, ...extra,
  'Y', hr,
  /M/g, ' {0,3}' + _heading,
  /G/g, blockquoteStart,
  /Q/g, ' {0,3}' + _fenceOpen,
  'O', listInterrupt,
  /U/g, ' {0,3}' + _htmlInterruptCore, // blocks can be interrupted by html blocks of types (1) to (6)
);

const lheading = createLheading('|V', '');
const lheadingGfm = createLheading('V', ' {0,3}(?=[ \\t:-]*[:|])' + _tableAlign + '\\n');

const createParagraph = (listInterrupt: RegExp, tableInterrupt?: RegExp) => applyBlockInterrupts(
  _paragraph,
  listInterrupt,
  '|W', '', // setext headings don't interrupt commonmark paragraphs
  tableInterrupt ? 'V' : '|V', tableInterrupt ?? '',
);

// a line with only whitespace after the marker is blank, so it must not start a
// paragraph that lazily continues onto the next line
// Only a paragraph can lazily continue the first quoted line. Indented code
// must not scan the remaining document looking for paragraph continuation.
// Later quoted lines may continue an earlier paragraph and keep the old rule.
const blockquote = edit(
  /^( {0,3}> ?(?:(?![ \t]*(?:\n|$)| {4})(K)|[^\n]*)(?:\n|$))(?: {0,3}> ?(?:(?![ \t]*(?:\n|$))(K)|[^\n]*)(?:\n|$))*/,
  // inside a blockquote a bare list marker (any number) starts a sibling list
  /K/g, createParagraph(/ {0,3}(?:[*+-]|\d{1,9}[.)])(?:[ \t]|\n|$)/),
);

/**
 * Normal Block Grammar
 */

const blockNormal = {
  blockquote,
  code: /^((?: {4}| {0,3}\t)[^\n]+(?:\n(?:[ \t]*(?:\n|$))*)?)+/,
  def: edit(
    /^ {0,3}\[(J)\]:[ \t]*(?:\n[ \t]*)?([^<\x00-\x20\x7f][^\x00-\x20\x7f]*|<(?:\\.|[^\n<>\\])*>)(?:(?:[ \t]+(?:\n[ \t]*)?|\n[ \t]*)(K))?[ \t]*(?:\n+|$)/,
    'J', _blockLabel,
    // CommonMark §4.7 / §6.3: titles may span lines, must consume an escaped
    // delimiter, and cannot contain a blank line (empty or spaces/tabs only).
    'K', _title,
  ),
  fences: /^ {0,3}(`{3,}(?=[^`\n]*(?:\n|$))|~{3,})([^\n]*)(?:\n|$)(?:|([\s\S]*?)(?:\n|$))(?: {0,3}(?:(?=`)\1`*|(?=~)\1~*)[ \t]*(?=\n|$)|$)/,
  heading: /^ {0,3}(#{1,6})(?=[ \t\n]|$)(.*)(?:\n+|$)/,
  hr,
  html: edit(
    '^ {0,3}(?:' // optional indentation
    + `<(${_rawTag})(?:[\\s>]|$)[\\s\\S]*?(?:</(?:${_rawTag})>[^\\n]*\\n*|$)` // (1)
    + '|M[^\\n]*(\\n+|$)' // (2)
    + '|<\\?(?:>|[\\s\\S]*?(?:\\?>|$))[^\\n]*\\n*' // (3)
    + '|<![A-Za-z][\\s\\S]*?(?:>[^\\n]*\\n*|$)' // (4)
    + '|<!\\[CDATA\\[[\\s\\S]*?(?:\\]\\]>[^\\n]*\\n*|$)' // (5)
    + `|(?:</?(Q)(?:[ \\t]+|\\n|/?>|$)|(?:<(?!(?:${_rawTag})(?![a-zA-Z0-9-]))([a-zA-Z][a-zA-Z0-9-]*)(?:J)*?[ \\t]*/?|</[a-zA-Z][a-zA-Z0-9-]*[ \\t]*)>(?=[ \\t]*(?:\\n|$)))[\\s\\S]*?(?:(?:\\n[ \t]*)+\\n|$)` // (6)-(7)
    + ')',
    'M', _comment,
    'Q', _tag,
    'J', /[ \t]+[a-zA-Z:_][\w.:-]*(?:[ \t]*=[ \t]*(?:"[^"\n]*"|'[^'\n]*'|[^\s"'=<>`]+))?/,
  ),
  lheading,
  list,
  newline: /^(?:[ \t]*(?:\n|$))+/,
  // only non-empty lists starting from 1 can interrupt paragraphs
  paragraph: createParagraph(other.listInterruptsParagraph),
  table: noopTest,
  text: /^[^\n]+/,
};

type BlockKeys = keyof typeof blockNormal;

/**
 * GFM Block Grammar
 */

const gfmTable = applyBlockInterrupts(
  gfmTableHeader + '(?:\\n((?:(?![ \\t]*\\n|Y|M|G|K|Q|O|U).*(?:\\n|$))*)\\n*|$)', // Cells
  ' {0,3}(?:[*+-]|0{0,8}1[.)])[ \\t]', // any bullet ends the table rows
  'K', '(?: {4}| {0,3}\t)[^\\n]',
);

const gfmParagraph = createParagraph(other.listInterruptsParagraph, other.tableHeader);

const blockGfm: Record<BlockKeys, RegExp> = {
  ...blockNormal,
  lheading: lheadingGfm,
  table: gfmTable,
  paragraph: gfmParagraph,
};

/**
 * Pedantic grammar (original John Gruber's loose markdown specification)
 */

const pedanticParagraph = edit(
  _paragraph,
  'Y', hr,
  'M', ' *#{1,6} *[^\n]',
  'G', ' {0,3}>',
  '|Q|O|U|V', '',
  'W', lheading, // last, so the replacements above do not match inside it
);

const _pedTag = '(?!(?:'
  + 'a|em|strong|small|s|cite|q|dfn|abbr|data|time|code|var|samp|kbd|sub'
  + '|sup|i|b|u|mark|ruby|rt|rp|bdi|bdo|span|br|wbr|ins|del|img)'
  + '\\b)\\w+(?!:|[^\\w\\s@]*@)\\b';
const pedTagStart = new RegExp(`^ *<(${_pedTag})`);

const blockPedantic: Record<BlockKeys, RegExp> = {
  ...blockNormal,
  html: edit(
    '^ *(?:M(?: *\\n|\\s*$)|<(Q)[\\s\\S]+?</\\1>(?: *\\n{2,}|\\s*$)|<Q(?:"[^"]*"|\'[^\']*\'|\\s[^\'"/>\\s]*)*?/?>(?: *\\n{2,}|\\s*$))',
    'M', _comment,
    /Q/g, _pedTag,
  ),
  def: /^ *\[([^\]]+)\]: *<?([^\s>]+)>?(?: +(["(][^\n]+[")]))? *(?:\n+|$)/,
  heading: /^(#{1,6})(.*)(?:\n+|$)/,
  fences: noopTest, // fences not supported
  lheading: /^(.+?)\n {0,3}(=+|-+) *(?:\n+|$)/,
  paragraph: pedanticParagraph,
};

/**
 * Inline-Level Grammar
 */

const br = /^( {2,}|\\)\n(?!\s*$)[ \t]*/;

// list of unicode punctuation marks, plus any missing characters from CommonMark spec
const _punctuation = /[\p{P}\p{S}]/u;
const _punctuationOrSpace = /[\s\p{P}\p{S}]/u;
const _notPunctuationOrSpace = /[^\s\p{P}\p{S}]/u;

// GFM allows ~ inside strong and em for strikethrough
const _punctuationGfmStrongEm = /(?!~)[\p{P}\p{S}]/u;

// sequences em should skip over [title](link), `code`, <html>
const blockSkip = /\[[^\[\]]*?\]\((?:\\[\s\S]|[^\\\(\)]|\((?:\\[\s\S]|[^\\\(\)])*\))*\)|(?<!`)(?<a>`+)[^`]+\k<a>(?!`)|<(?! )/g;

// edit() delimiter keys: J=notPunctSpace, K=punctSpace, M=punct.
const emStrongLDelimCore = /^(?:\*+(?:((?!\*)M)|([^\s*]))?)|^_+(?:((?!_)M)|([^\s_]))?/;

const buildRDelim = (core: string, gfm?: boolean) => edit(
  core,
  /J/g, gfm ? /(?:[^\s\p{P}\p{S}]|~)/u : _notPunctuationOrSpace,
  /K/g, gfm ? /(?!~)[\s\p{P}\p{S}]/u : _punctuationOrSpace,
  /M/g, gfm ? _punctuationGfmStrongEm : _punctuation,
  /N/g, _notPunctuationOrSpace,
  /R/g, _punctuation,
  'gu',
);

const rDelimCore = (ch: string, q: string, run: string, alt = '', pedantic = false, hasRule6 = true) =>
  (alt ? `^[^_*]*?${alt}[^_*]*?${q}[^_*]*?(?=${alt})|` : '')
  + `[^${ch}]+(?=[^${ch}])` // Consume to delim
  + `|(?!${q})M(${run})(?=[\\s]|$)` // (1) #*** can only be a Right Delimiter
  + `|J(${run})(?!${q})(?=K|$)` // (2) a***#, a*** can only be a Right Delimiter
  + `|(?!${q})${pedantic ? '[\\s]' : 'K'}(${run})(?=N)` // (3) Left Delimiter
  + `|[\\s](${run})(?!${q})(?=R)` // (4) Left Delimiter
  + `|(?!${q})M(${run})(?!${q})(?=R)` // (5) Left or Right Delimiter
  + (hasRule6 ? (pedantic ? `|(?:(?!${q})M|J)(${run})(?!${q})(?=J)` : `|J(${run})(?=J)`) : ''); // (6)

const emStrongRDelimAstCore = rDelimCore('*', '\\*', '\\*+', '__');

// `anyPunctuation` for the em/strong mask. A backslash is literal inside a code
// span, so a code span (matched like `inline.code`), or a backtick run that
// opens none, is matched whole and kept; only the escapes outside code spans
// are masked.
const anyPunctuationOutsideCode = edit(/(`+)(?:[^`]|[^`][\s\S]*?[^`])\1(?!`)|`+|\\(M)/, /M/g, _punctuation, 'gu');

// One matched pair of brackets, holding no bracket of its own.
const _inlineLabelBrackets = /\[(?:\\[\s\S]|[^\[\]\\])*\]/;
// CommonMark lets the brackets in a link label nest to any depth, which a regex
// cannot follow, so it stops at a fixed one. Two levels is what the spec suite
// asks for: a third and a fourth flip no further example.
const _inlineLabel = edit(
  /(?:\[(?:J|\\[\s\S]|[^\[\]\\])*\]|\\[\s\S]|[^\[\]\\])*?/,
  'J', _inlineLabelBrackets,
);

// Bare link destinations allow balanced parentheses (CommonMark asks for at
// least three levels of nesting) and backslash escapes, but must stop before
// an unmatched ')' so adjacent links like `[a](b)[a](b)...` don't scan to the
// end of the paragraph on every link.
const _bareHrefChar = /\\[^\x00-\x20\x7f]|\\(?=[ \t\n])|[^\x00-\x20\x7f\\()]/;
let _bareHrefParens = '';
for (let i = 0; i < 3; i++) {
  _bareHrefParens = `\\((?:${_bareHrefChar.source}${_bareHrefParens && '|' + _bareHrefParens})*\\)`;
}

// `reflink` and `nolink` are anchored, so the tokenizer tries each of them at a
// single position. `reflinkSearch` drops the anchors and runs with the global
// flag, which makes every '[' in the source a start position. A label crosses a
// bracket only by escaping it, and nothing caps how often it does, so a
// candidate that can never match still scans to the end of the source and the
// whole pass costs O(n^2).
//
// The labels below bound that scan. `_boundedInlineLabel` limits how many
// escapes, code spans and nested brackets a link text may hold, leaving runs of
// ordinary characters unbounded so link text of any length is still found.
// `_boundedBlockLabel` limits the label itself to 999 items, which is every
// label CommonMark allows: "A link label can have at most 999 characters
// inside the square brackets."
const _boundedBlockLabel = /(?!\s*\])(?:\\[\s\S]|[^\[\]\\]){1,999}(?=\])(?<=(?<!\\)(?:\\\\)*\[[\s\S]{1,999})/;
const _boundedInlineLabel = edit(
  /(?:[^\[\]\\]*(?:\[(?:J|\\[\s\S]|[^\[\]\\])*\]|\\[\s\S])){0,999}?[^\[\]\\]*?/,
  'J', _inlineLabelBrackets,
);

const _caseInsensitiveProtocol = ci('https?|ftp');
const _extendedEmail = /[\w.+-]+@[\w-]+(?:\.[\w-]*[a-zA-Z0-9])+(?![\w-])/;

/**
 * Normal Inline Grammar
 */

const inlineNormal = {
  _backpedal: noopTest, // only used for GFM url
  anyPunctuation: edit(/\\(M)/, /M/g, _punctuation, 'gu'),
  anyPunctuationOutsideCode,
  autolink: edit(
    /^<(J:[^\x00-\x20\x7f<>]*|K)>/,
    'J', /[a-zA-Z][a-zA-Z0-9+.-]{1,31}/,
    'K', /[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+(@)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*/,
  ),
  blockSkip,
  br,
  code: /^(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/,
  del: noopTest,
  delLDelim: noopTest,
  delRDelim: noopTest,
  emStrongLDelim: edit(emStrongLDelimCore, /M/g, _punctuation, 'u'),
  emStrongRDelimAst: buildRDelim(emStrongRDelimAstCore),
  // Normal: no rule 6 for _ (a___a cannot close as emphasis).
  emStrongRDelimUnd: buildRDelim(rDelimCore('_', '_', '_+', '\\*\\*', false, false)),
  escape: /^\\([!"#$%&'()*+,\-./:;<=>?@\[\]\\^_`{|}~])/,
  link: edit(
    /^!?\[(J)\]\([ \t\n]*(<(?:\\.|[^\n<>\\])*>|K|(?=\)))(?:(?:[ \t]+(?:\n[ \t]*)?|\n[ \t]*)(M))?[ \t\n]*\)/,
    'J', _inlineLabel,
    'K', `(?!<)(?:${_bareHrefChar.source}|${_bareHrefParens})+`,
    'M', _title,
  ),
  nolink: edit(/^!?\[(K)\](?:\[\])?/, 'K', _blockLabel),
  punctuation: edit(/^((?![*_])K)/, /K/g, _punctuationOrSpace, 'u'),
  reflink: edit(/^!?\[(J)\]\[(K)\]/, 'J', _inlineLabel, 'K', _blockLabel),
  reflinkSearch: edit(
    /!?\[(J)\]\[(K)\]|!?\[(K)\](?:\[\])?(?!\()/,
    'J', _boundedInlineLabel,
    /K/g, _boundedBlockLabel,
    'g',
  ),
  tag: /^(?:<!--(?:-?>|[\s\S]*?-->)|<\/[a-zA-Z][a-zA-Z0-9-]*\s*>|<[a-zA-Z][a-zA-Z0-9-]*(?:\s+[a-zA-Z:_][\w.:-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*?\s*\/?>|<\?[\s\S]*?\?>|<![a-zA-Z][^>]*>|<!\[CDATA\[[\s\S]*?\]\]>)/,
  text: /^(`+|[^`])(?:(?= {2,}\n)|[\s\S]*?(?:(?=[\\<!\[`*_]|\b_|$)|[^ ](?= {2,}\n)))/,
  url: noopTest,
};

type InlineKeys = keyof typeof inlineNormal;

/**
 * Pedantic Inline Grammar
 */

const pedanticLink = edit(/^!?\[(J)\]\((.*?)\)/, 'J', _inlineLabel);

const inlinePedantic: Record<InlineKeys, RegExp> = {
  ...inlineNormal,
  // Pedantic: exclude opening punct/quotes from left-delim punct; rule 3 requires whitespace; rule 6 allows punct before close.
  emStrongLDelim: edit(emStrongLDelimCore, /M/g, /(?![\p{Pi}\p{Ps}"'])[\p{P}\p{S}]/u, 'u'),
  emStrongRDelimAst: buildRDelim(rDelimCore('*', '\\*', '\\*+', '__', true)),
  emStrongRDelimUnd: buildRDelim(rDelimCore('_', '_', '_+', '\\*\\*', true)),
  link: pedanticLink,
  reflink: edit(/^!?\[(J)\]\s*\[([^\]]*)\]/, 'J', _inlineLabel),
};

/**
 * GFM Inline Grammar
 */

const gfmBackpedal = /^(?:[^?!.,:;*_'"~()&]+|\([^)]*\)|&(?![a-zA-Z0-9]+;$)|[?!.,:;*_'"~)](?!$))+/;
const inlineTextGfm = edit(
  /^(?:[A-Za-z0-9.+-]+(?=@)|(`+|~+|[^`~J])(?=[J]+@)|(`+|~+|[^`~])(?:(?=[`~])|(?= {2,}\n)|[\s\S]*?(?:(?=[\\<!\[`*~_]|\b_|K|$)|[^ ](?= {2,}\n)|[^J](?=[J]+@))))/,
  /J/g, '\\w.+-',
  // GFM §6.9: extended protocol/email-protocol autolinks cannot start mid-word (e.g. sftp://, foohttp://),
  // and `www.` may only start at line start, after whitespace, or after `*`, `_`, `~`, or `(`.
  'K', '(?<![a-zA-Z0-9])(?:(?:M):\\/\\/|(?:mailto|xmpp):)|(?<![^\\s*_~(])www\\.',
  'M', _caseInsensitiveProtocol,
);

const inlineGfm: Record<InlineKeys, RegExp> = {
  ...inlineNormal,
  emStrongRDelimAst: buildRDelim(emStrongRDelimAstCore, true),
  emStrongLDelim: edit(emStrongLDelimCore, /M/g, _punctuationGfmStrongEm, 'u'),
  delLDelim: edit(/^~~?(?:((?!~)M)|[^\s~])/, /M/g, _punctuation, 'u'),
  delRDelim: buildRDelim(rDelimCore('~', '~', '~~?')),
  url: edit(
    /^(?:mailto:J|xmpp:J(?:\/[A-Za-z0-9@.]+)?)|^((?:K):\/\/|www\.)[a-zA-Z0-9-][\w.-]*(?![\w.-])(?<!_[^._]*(?:\.[^._]*)?[a-zA-Z0-9-][._]*|_[._]*(?![?!.,:;*_'"~)]*(?:[\s<]|$)))[^\s<]*|^M/,
    /J/g, _extendedEmail,
    'K', _caseInsensitiveProtocol,
    'M', _extendedEmail.source.replace('@', '(@)'),
  ),
  _backpedal: gfmBackpedal,
  del: /^(~~?)(?=[^\s~])((?:\\[\s\S]|[^\\])*?(?:\\[\s\S]|[^\s~\\]))\1(?=[^~]|$)/,
  text: inlineTextGfm,
};

/**
 * GFM + Line Breaks Inline Grammar
 */

const inlineBreaks: Record<InlineKeys, RegExp> = {
  ...inlineGfm,
  br: edit(br, '{2,}', '*'),
  text: edit(inlineTextGfm, /\{2,\}/g, '*'),
};

/**
 * Immutable module-load snapshots of built-in RegExps/helpers so fast-path
 * guards cannot be bypassed by in-place mutations on `rules.*`.
 */
export const origBlockNormal = { ...blockNormal };
export const origBlockPed = { ...blockPedantic };
export const origInlineSets = [
  { ...inlineGfm },
  { ...inlineNormal },
  { ...inlineBreaks },
  { ...inlinePedantic },
];
export {
  _punctuation as origPunct,
  blockquote as origBlockquote,
  hr as origHr,
  list as origList,
  lheading as origLheading,
  lheadingGfm as origLheadingGfm,
  gfmTable as origTable,
  gfmParagraph as origGfmParagraph,
  pedTagStart as origPedTag,
  blockquoteStart as origBlockquoteStart,
  blockquoteSetextReplace2 as origBlockquoteSetextReplace2,
  hrRegex as origHrRegex,
  anyPunctuationOutsideCode as origAnyPunctOutsideCode,
  blockSkip as origBlockSkip,
  gfmBackpedal as origBackpedal,
  pedanticLink as origPedanticLink,
};

/**
 * exports
 */

export const block = {
  normal: blockNormal,
  gfm: blockGfm,
  pedantic: blockPedantic,
};

export const inline = {
  normal: inlineNormal,
  gfm: inlineGfm,
  breaks: inlineBreaks,
  pedantic: inlinePedantic,
};

export interface Rules {
  other: typeof other
  block: Record<BlockKeys, RegExp>
  inline: Record<InlineKeys, RegExp>
}
