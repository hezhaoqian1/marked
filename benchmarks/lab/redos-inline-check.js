import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../..');
const DEFAULT_TARGET = resolve(REPO_ROOT, 'lib/marked.esm.js');

const DEFAULT_GFM = { gfm: true, breaks: false, pedantic: false };
const COMMONMARK = { gfm: false, breaks: false, pedantic: false };
const GFM_INLINE_EXT = {
  ...DEFAULT_GFM,
  extensions: [{ name: 'noop', level: 'inline', tokenizer() { return undefined; } }],
};
const GFM_BREAKS = { gfm: true, breaks: true, pedantic: false };
const PEDANTIC = { gfm: false, breaks: false, pedantic: true };

export const CHECK_VECTORS = [
  // P0-4: inlineGfm.text / url O(n^2)
  {
    id: 'p0-4-underscore',
    group: 'P0-4',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => 'a_'.repeat(n),
  },
  {
    id: 'p0-4-bang-at',
    group: 'P0-4',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '!'.repeat(n) + '@',
  },
  {
    id: 'p0-4-underscore-at',
    group: 'P0-4',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => 'a_'.repeat(n) + '@',
  },
  {
    id: 'p0-4-www-und',
    group: 'P0-4',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => 'www._'.repeat(n) + 'a_b',
  },
  {
    id: 'p0-4-www-ab-plus-und',
    group: 'P0-4',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => 'www.a_b+_'.repeat(n) + 'a@!',
  },
  {
    id: 'p0-4-clipped-em-www-ab-plus',
    group: 'P0-4',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => '_www.a_b_+_'.repeat(n) + '@!',
  },
  {
    id: 'p0-4-inline-ext-urlbadend',
    group: 'P0-4',
    options: GFM_INLINE_EXT,
    sizes: [1000, 2000],
    build: (n) => 'www.a_b._a_._'.repeat(n),
  },
  {
    id: 'p0-4-nourlend-mailto-tilde',
    group: 'P0-4',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => '*' + 'mailto:a~mailto:a~'.repeat(n) + '@!',
  },
  {
    id: 'p0-4-nourlend-http-tilde',
    group: 'P0-4',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => '*' + 'http://a_~http://a_~'.repeat(n),
  },
  {
    id: 'p0-4-delim-opstack-rule9',
    group: 'P0-4',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => '(_' + '(__'.repeat(n) + 'foo@ok.com_',
  },
  {
    id: 'p0-4-pre-at-und',
    group: 'P0-4',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => '_a_'.repeat(n) + '@!',
  },
  {
    id: 'p0-4-mod3-u-dot2',
    group: 'P0-4',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => '_' + '.__.a_b.__.a_b'.repeat(n) + '@!',
  },
  {
    id: 'p0-4-mod3-uu-dot1',
    group: 'P0-4',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => '__' + '._.a_b._.a_b'.repeat(n) + '@!',
  },
  {
    id: 'p0-4-mod3-www-plus',
    group: 'P0-4',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => '_' + '.__.www.a_b+.__.www.a_b+'.repeat(n) + '@!',
  },
  {
    id: 'p0-4-mod3-www-noat',
    group: 'P0-4',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => '_' + '.__._www.a_b.__._www.a_b'.repeat(n),
  },
  {
    id: 'p0-4-mod3-fnwww',
    group: 'P0-4',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => '._.' + '.__a.__._www.c_d'.repeat(n),
  },
  {
    id: 'p0-4-mod3-fnemail',
    group: 'P0-4',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => '._.' + '.__a.__._a'.repeat(n) + '@!',
  },

  // P0-5: emStrong / del closer-bypass O(n^2)
  {
    id: 'p0-5-star-run',
    group: 'P0-5',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => '*'.repeat(n) + 'a*',
  },
  {
    id: 'p0-5-star-spaced',
    group: 'P0-5',
    options: DEFAULT_GFM,
    sizes: [500, 1000],
    build: (n) => '*a '.repeat(n) + 'a*',
  },
  {
    id: 'p0-5-strong-spaced',
    group: 'P0-5',
    options: DEFAULT_GFM,
    sizes: [500, 1000],
    build: (n) => '**a '.repeat(n) + 'a*',
  },
  {
    id: 'p0-5-under-spaced',
    group: 'P0-5',
    options: DEFAULT_GFM,
    sizes: [500, 1000],
    build: (n) => '_a '.repeat(n) + 'a_',
  },
  {
    id: 'p0-5-tilde-spaced',
    group: 'P0-5',
    options: DEFAULT_GFM,
    sizes: [500, 1000],
    build: (n) => '~a '.repeat(n) + 'a~',
  },
  {
    id: 'p0-5-dbl-tilde-sgl',
    group: 'P0-5',
    options: DEFAULT_GFM,
    sizes: [500, 1000],
    build: (n) => '~~a '.repeat(n) + 'a~',
  },

  // P0-6: link paren-title & pedantic closer-bypass O(n^2)
  {
    id: 'p0-6-link-paren-title',
    group: 'P0-6',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => '[a](b ('.repeat(n) + ')',
  },
  {
    id: 'p0-6-link-pedantic',
    group: 'P0-6',
    options: PEDANTIC,
    sizes: [1000, 2000],
    build: (n) => '[a](b'.repeat(n) + ')',
  },

  // P1-1: unclosed HTML comment / PI / decl / CDATA O(n^2)
  {
    id: 'p1-1-unclosed-comment',
    group: 'P1-1',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => 'a' + '<!--'.repeat(n),
  },
  {
    id: 'p1-1-unclosed-pi',
    group: 'P1-1',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => 'a' + '<?'.repeat(n),
  },
  {
    id: 'p1-1-unclosed-decl',
    group: 'P1-1',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => 'a' + '<!a '.repeat(n),
  },
  {
    id: 'p1-1-unclosed-cdata',
    group: 'P1-1',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => 'a' + '<![CDATA['.repeat(n),
  },
  {
    id: 'p1-1-unclosed-cdata-short',
    group: 'P1-1',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => 'a' + '<!CDATA['.repeat(n),
  },

  // P1-2: trailing whitespace inlineText / br / inlineBreaks.text O(n^2)
  {
    id: 'p1-2-br-trailing-spaces',
    group: 'P1-2',
    options: DEFAULT_GFM,
    sizes: [5000, 10000],
    build: (n) => 'a' + ' '.repeat(n) + '\n ',
  },
  {
    id: 'p1-2-br-repeated-hardbreaks',
    group: 'P1-2',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => 'a' + '  \n'.repeat(n),
  },
  {
    id: 'p1-2-breaks-trailing-space',
    group: 'P1-2',
    options: GFM_BREAKS,
    sizes: [5000, 10000],
    build: (n) => 't' + ' '.repeat(n) + '/_',
  },

  // P1-3: GFM rejected table header -> lheadingGfm full-doc scan O(n^2)
  {
    id: 'p1-3-table-rejected-lheading',
    group: 'P1-3',
    options: DEFAULT_GFM,
    sizes: [500, 1000],
    build: (n) => 'a | b\n:-:\n'.repeat(n),
  },

  // P1-4: Pedantic multiline paragraph -> lheading lookahead O(n^2)
  {
    id: 'p1-4-pedantic-para-lheading',
    group: 'P1-4',
    options: PEDANTIC,
    sizes: [500, 1000],
    build: (n) => 'a\n'.repeat(n),
  },

  // P1-5: distinct unmatched backtick runs O(B^1.5)
  {
    id: 'p1-5-codespan-distinct',
    group: 'P1-5',
    options: DEFAULT_GFM,
    sizes: [60, 120],
    scaleByBytes: true,
    build: (k) => Array.from({ length: k }, (_, i) => '`'.repeat(i + 1) + 'a').join(''),
  },

  // P1-6: tight-list multiline & lazy continuation O(n^2)
  {
    id: 'p1-6-list-lazy',
    group: 'P1-6',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => '- a\n' + 'b\n'.repeat(n),
  },
  {
    id: 'p1-6-list-multiline',
    group: 'P1-6',
    options: DEFAULT_GFM,
    sizes: [1000, 2000],
    build: (n) => '- a\n' + '  b\n'.repeat(n),
  },
  // P0-7 (Audit #11): tight-list HTML type-7 O(n^2) stall across GFM, CommonMark, Pedantic
  {
    id: 'p0-7-list-html7-gfm',
    group: 'P0-7',
    options: DEFAULT_GFM,
    sizes: [4000, 8000],
    build: (n) => '- a\n' + '  <x>\n'.repeat(n),
  },
  {
    id: 'p0-7-list-html7-cm',
    group: 'P0-7',
    options: COMMONMARK,
    sizes: [4000, 8000],
    build: (n) => '- a\n' + '  <x>\n'.repeat(n),
  },
  {
    id: 'p0-7-list-ped-html',
    group: 'P0-7',
    options: PEDANTIC,
    sizes: [6000, 12000],
    build: (n) => '- a\n' + '  <x>\n'.repeat(n) + '  </x>',
  },

  // P1-2 (Audit #12): leading-underscore GFM email autolink O(n) scaling on useDelimStack
  {
    id: 'p1-2-lead-und-www-repeat',
    group: 'P1-2',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '_www.a@b.c/'.repeat(n),
  },
  {
    id: 'p1-2-lead-und-www-tail-em',
    group: 'P1-2',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '_www.a@b.c/'.repeat(n) + ' _d_',
  },
  {
    id: 'p1-2-lead-und-www-x-bang',
    group: 'P1-2',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '_www.a@b.c/'.repeat(n) + '._x_!x',
  },
  {
    id: 'p1-2-lead-und-www-nested-close',
    group: 'P1-2',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '_www.a@b.c/'.repeat(n) + '_'.repeat(n),
  },
  {
    id: 'p1-2-nested-em-with-email',
    group: 'P1-2',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '***'.repeat(n) + 'a' + '**'.repeat(n) + ' foo_bar@example.com',
  },
  {
    id: 'p1-2-nested-em-around-email',
    group: 'P1-2',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '***'.repeat(n) + '_@a.b' + '**'.repeat(n),
  },
  {
    id: 'p1-2-lead-dot-und-bad-at',
    group: 'P1-2',
    options: DEFAULT_GFM,
    sizes: [4000, 8000],
    build: (n) => '_.'.repeat(n) + '@b',
  },
  {
    id: 'p1-2-lead-dot-und-bad-dom-close',
    group: 'P1-2',
    options: DEFAULT_GFM,
    sizes: [4000, 8000],
    build: (n) => '_.'.repeat(n) + '@b.c_x' + '_'.repeat(n),
  },
  {
    id: 'p1-2-lead-at-dash-und-tail-at',
    group: 'P1-2',
    options: DEFAULT_GFM,
    sizes: [4000, 8000],
    build: (n) => '_@' + '-_'.repeat(n) + ' @x.y',
  },

  // P1-1 (Audit #13): openMask inner left-flanking delimiter O(n) scaling
  {
    id: 'a13-outer-und-dot-und-at-close',
    group: 'A13',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '_ ' + '._'.repeat(n) + '@b.c' + '_'.repeat(n),
  },
  {
    id: 'a13-outer-und-dot-und-bad-xu',
    group: 'A13',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '_ ' + '._'.repeat(n) + 'a@b_' + 'x_'.repeat(n),
  },
  {
    id: 'a13-outer-und-rep-inner-mail',
    group: 'A13',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '_ ' + 'a._b@c.d_ '.repeat(n),
  },
  {
    id: 'a13-nested-dot-und-a-bad-dom',
    group: 'A13',
    options: DEFAULT_GFM,
    sizes: [4000, 8000],
    build: (n) => '._a'.repeat(n) + '@b.c_x' + '_'.repeat(n),
  },
  {
    id: 'a13-nested-dot-und-a-valid',
    group: 'A13',
    options: DEFAULT_GFM,
    sizes: [4000, 8000],
    build: (n) => '._a'.repeat(n) + '@b.c' + '_'.repeat(n),
  },
  {
    id: 'a13-nested-dot-und-a-x-close',
    group: 'A13',
    options: DEFAULT_GFM,
    sizes: [4000, 8000],
    build: (n) => '._a'.repeat(n) + '@b.c_x' + 'x_'.repeat(n),
  },
  {
    id: 'a13-nested-email-dot-close',
    group: 'A13',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '_' + '._a'.repeat(n) + '@b' + '.c__'.repeat(n),
  },
  {
    id: 'a13-nested-www-dot-und-close',
    group: 'A13',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '_' + '._www.a.'.repeat(n) + 'b_c' + '.d_e_.'.repeat(n),
  },
  {
    id: 'a13-nested-www-dash-und-close',
    group: 'A13',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '_' + '._www.a.'.repeat(n) + 'b_c' + '-d_e_-'.repeat(n),
  },
  {
    id: 'a13-nested-www-sibling-bad',
    group: 'A13',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '_' + '._www.z_._www.a.'.repeat(n) + 'b_' + 'y-_'.repeat(n),
  },
  {
    id: 'a13-nested-www-slash-path',
    group: 'A13',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '_' + '._www.'.repeat(n) + 'a_b/' + 'x.y.z_'.repeat(n),
  },
  {
    id: 'a13-same-end-www-dots',
    group: 'A13',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '__www.x._' + 'a_www.b_'.repeat(n) + 'c' + '.'.repeat(4 * n) + '_.e_',
  },
  {
    id: 'a13-same-end-www-alpha',
    group: 'A13',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '__www.x._' + 'a_www.b_'.repeat(n) + 'c' + 'd'.repeat(4 * n) + '_.e_',
  },
  {
    id: 'a13-same-end-www-interleaved',
    group: 'A13',
    options: DEFAULT_GFM,
    sizes: [2000, 4000],
    build: (n) => '__www.x._' + 'a_www.b_._c_'.repeat(n) + 'd'.repeat(4 * n) + '_.e_',
  },
];

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function resolveTargetEsm(rawTarget) {
  if (!rawTarget) {
    return DEFAULT_TARGET;
  }
  const abs = resolve(rawTarget);
  if (abs.endsWith('.js') || abs.endsWith('.mjs')) {
    return abs;
  }
  return resolve(abs, 'lib/marked.esm.js');
}

function measureMs(markedInstance, payload) {
  const t0 = performance.now();
  markedInstance.parse(payload);
  const first = performance.now() - t0;
  if (first >= 15) {
    return first;
  }
  const samples = [first];
  for (let i = 0; i < 4; i++) {
    const s = performance.now();
    markedInstance.parse(payload);
    samples.push(performance.now() - s);
  }
  return median(samples);
}

function runSemanticChecks(MarkedClass, LexerClass) {
  const m = new MarkedClass(DEFAULT_GFM);
  const checks = [];

  const check = (name, actual, expected) => {
    checks.push({
      name,
      passed: actual === expected,
      actual,
      expected,
    });
  };

  // P0-6 prototype-pollution ref safety (CommonMark renders __proto__ as <strong>proto</strong>, never as <a>)
  const shortcutProtoHtml = m.parse('[__proto__] [constructor] [toString]');
  check(
    'p0-6-proto-ref-safety',
    shortcutProtoHtml,
    '<p>[<strong>proto</strong>] [constructor] [toString]</p>\n',
  );
  const fullProtoHtml = m.parse('[a][__proto__] [b][constructor] [c][toString]');
  check(
    'p0-6-proto-full-ref-safety',
    fullProtoHtml,
    '<p>[a][<strong>proto</strong>] [b][constructor] [c][toString]</p>\n',
  );
  check(
    'p0-6-proto-no-anchor',
    shortcutProtoHtml.includes('<a ') || fullProtoHtml.includes('<a '),
    false,
  );
  const protoTokens = LexerClass.lex('[__proto__] [constructor]', { ...DEFAULT_GFM });
  check(
    'p0-6-links-null-proto',
    Object.getPrototypeOf(protoTokens.links),
    null,
  );

  // P1-1 HTML comment exact semantics
  check('p1-1-comment-short-gt', m.parse('a <!--> b'), '<p>a <!--> b</p>\n');
  check('p1-1-comment-short-dash-gt', m.parse('a <!---> b'), '<p>a <!---> b</p>\n');
  check('p1-1-comment-normal', m.parse('a <!-- a --> b'), '<p>a <!-- a --> b</p>\n');
  check('p1-1-comment-unclosed', m.parse('a <!-- unclosed'), '<p>a &lt;!-- unclosed</p>\n');

  // P0-4 / P0-5 / P1-2 sanity semantics
  check('p0-4-em-before-at', m.parse('._bar_@'), '<p>.<em>bar</em>@</p>\n');
  check('p0-5-nested-em-del', m.parse('**a *b* c** _d_ ~~e~~'), '<p><strong>a <em>b</em> c</strong> <em>d</em> <del>e</del></p>\n');
  check('p1-2-hard-break', m.parse('a  \nb'), '<p>a<br>b</p>\n');
  check('p1-2-trailing-ws-no-br', m.parse('a  \n ').includes('<br>'), false);

  return checks;
}

function classifyPair(m1, m2, timeoutMs, scaleByBytes) {
  if (m1.error || m2.error) {
    return { status: 'ERROR', ratio: null, exponent: null };
  }
  if (m2.skipped || m1.ms > timeoutMs || m2.ms > timeoutMs) {
    return { status: 'SEVERE/TIMEOUT', ratio: null, exponent: null };
  }
  const ratio = m2.ms / Math.max(m1.ms, 0.25);
  const sizeRatio = scaleByBytes ? m2.bytes / m1.bytes : m2.n / m1.n;
  let exponent = null;
  if (m2.ms > 0 && m1.ms > 0 && sizeRatio > 1) {
    exponent = Math.log(m2.ms / m1.ms) / Math.log(sizeRatio);
  }

  let status = 'LINEAR';
  if (m2.ms < 3) {
    status = 'LINEAR';
  } else if (exponent !== null && exponent >= 1.5 && m2.ms > 10) {
    status = 'SUPERLINEAR';
  } else if (exponent !== null && exponent < 1.35) {
    status = 'LINEAR';
  } else {
    status = 'WATCH';
  }
  return { status, ratio, exponent };
}

function printHelp() {
  console.log([
    'Usage: node benchmarks/lab/redos-inline-check.js [options]',
    '',
    'Options:',
    '  --target <path>    Worktree dir or lib/marked.esm.js path (default: ./lib/marked.esm.js)',
    '  --filter <substr>  Filter vectors by id or group (e.g. P0-4, P0-5, p1-1)',
    '  --timeout <ms>     Skip N2 if N1 exceeds this cutoff (default: 150)',
    '  --json             Emit JSON report',
    '  --help, -h         Show this help',
  ].join('\n'));
}

function parseCliArgs(argv) {
  const args = {
    target: null,
    filter: null,
    timeoutMs: 150,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      args.help = true;
    } else if (a === '--json') {
      args.json = true;
    } else if (a === '--target' && i + 1 < argv.length) {
      args.target = argv[++i];
    } else if (a === '--filter' && i + 1 < argv.length) {
      args.filter = argv[++i];
    } else if (a === '--timeout' && i + 1 < argv.length) {
      const rawTimeout = argv[++i];
      const parsed = Number(rawTimeout);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error('Invalid value for --timeout: "' + rawTimeout + '" (expected finite number > 0)');
      }
      args.timeoutMs = parsed;
    } else {
      throw new Error('Unknown argument: ' + a);
    }
  }
  return args;
}

function printReport(targetEsm, results, semanticChecks, timeoutMs) {
  console.log('ReDoS Open-Vector Diagnostic Check');
  console.log('Target: ' + targetEsm + ' (cutoff: ' + timeoutMs + 'ms)');
  const header = [
    'ID'.padEnd(30),
    'GROUP'.padEnd(6),
    'SIZES'.padStart(11),
    't(N1)'.padStart(9),
    't(N2)'.padStart(9),
    't2/t1'.padStart(7),
    'p'.padStart(6),
    'STATUS',
  ].join(' | ');
  console.log('-'.repeat(header.length + 10));
  console.log(header);
  console.log('-'.repeat(header.length + 10));

  for (const r of results) {
    const t1 = r.m1.error ? 'ERR' : r.m1.ms.toFixed(2) + 'ms';
    const t2 = r.m2.error ? 'ERR' : (r.m2.skipped ? 'SKIP' : r.m2.ms.toFixed(2) + 'ms');
    const ratioStr = r.ratio !== null ? r.ratio.toFixed(2) + 'x' : '-';
    const expStr = r.exponent !== null ? r.exponent.toFixed(2) : '-';
    console.log([
      r.id.padEnd(30),
      r.group.padEnd(6),
      r.sizes.join('/').padStart(11),
      t1.padStart(9),
      t2.padStart(9),
      ratioStr.padStart(7),
      expStr.padStart(6),
      r.status,
    ].join(' | '));
  }
  console.log('-'.repeat(header.length + 10));

  const failedChecks = semanticChecks.filter((c) => !c.passed);
  console.log(
    'Semantic & Security Checks: '
    + (semanticChecks.length - failedChecks.length) + '/' + semanticChecks.length + ' PASS',
  );
  for (const c of failedChecks) {
    console.log('  FAIL ' + c.name + ': expected ' + JSON.stringify(c.expected) + ', got ' + JSON.stringify(c.actual));
  }
}

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  if (cli.help) {
    printHelp();
    return;
  }

  const targetEsm = resolveTargetEsm(cli.target);
  if (!existsSync(targetEsm)) {
    throw new Error('Target ESM bundle not found: ' + targetEsm);
  }

  const mod = await import(pathToFileURL(targetEsm).href);
  const MarkedClass = mod.Marked;
  const LexerClass = mod.Lexer;

  // Lightweight warmup
  const warm = new MarkedClass(DEFAULT_GFM);
  for (let i = 0; i < 10; i++) {
    warm.parse('# H\n\n*a* **b** ~~c~~ [d](e) `f` <!-- g -->\n\n- i\n');
  }

  const selected = cli.filter
    ? CHECK_VECTORS.filter((v) => v.id.toLowerCase().includes(cli.filter.toLowerCase())
      || v.group.toLowerCase().includes(cli.filter.toLowerCase()))
    : CHECK_VECTORS;

  const results = [];
  for (const vector of selected) {
    const instance = new MarkedClass(vector.options);
    try {
      instance.parse(vector.build(Math.min(10, vector.sizes[0])));
    } catch {
      // Captured in main measurement if persistent
    }

    const [n1, n2] = vector.sizes;
    const p1 = vector.build(n1);
    const b1 = Buffer.byteLength(p1, 'utf8');
    let m1;
    try {
      m1 = { n: n1, bytes: b1, ms: measureMs(instance, p1), skipped: false, error: null };
    } catch(err) {
      m1 = { n: n1, bytes: b1, ms: null, skipped: false, error: err instanceof Error ? err.message : String(err) };
    }

    let m2;
    if (m1.error || m1.ms > cli.timeoutMs) {
      m2 = { n: n2, bytes: 0, ms: null, skipped: true, error: null };
    } else {
      const p2 = vector.build(n2);
      const b2 = Buffer.byteLength(p2, 'utf8');
      try {
        m2 = { n: n2, bytes: b2, ms: measureMs(instance, p2), skipped: false, error: null };
      } catch(err) {
        m2 = { n: n2, bytes: b2, ms: null, skipped: false, error: err instanceof Error ? err.message : String(err) };
      }
    }

    const summary = classifyPair(m1, m2, cli.timeoutMs, !!vector.scaleByBytes);
    results.push({
      id: vector.id,
      group: vector.group,
      sizes: vector.sizes,
      m1,
      m2,
      ...summary,
    });
  }

  const semanticChecks = runSemanticChecks(MarkedClass, LexerClass);
  const hasSemanticFailure = semanticChecks.some((c) => !c.passed);

  if (cli.json) {
    console.log(JSON.stringify({ targetEsm, timeoutMs: cli.timeoutMs, results, semanticChecks }, null, 2));
  } else {
    printReport(targetEsm, results, semanticChecks, cli.timeoutMs);
  }

  if (hasSemanticFailure) {
    process.exitCode = 1;
  }
}

function isMainEntry() {
  if (!process.argv[1]) {
    return false;
  }
  const selfPath = resolve(__filename);
  const argPath = resolve(process.argv[1]);
  if (process.platform === 'win32') {
    return selfPath.toLowerCase() === argPath.toLowerCase();
  }
  return selfPath === argPath;
}

if (isMainEntry()) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
