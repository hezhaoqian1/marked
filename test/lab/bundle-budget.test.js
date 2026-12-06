import assert from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { Lexer } from '../../lib/marked.esm.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const LIB_DIR = resolve(__dirname, '../../lib');
const ESM_PATH = resolve(LIB_DIR, 'marked.esm.js');
const DTS_PATH = resolve(LIB_DIR, 'marked.d.ts');

// D20 hard ceiling (DECISIONS.md:27) and permanent upstream 20e15f0 raw baseline
const D20_HARD_GZ6_LIMIT = 27500;
const BASELINE_20E15F0_RAW = 71093;
const UPSTREAM_DTS_PRIVATE_COUNT = 3; // _Tokenizer, _Lexer, Marked

describe('D20 bundle size budget & .d.ts hygiene gate', () => {
  it('keeps lib/marked.esm.js strictly within D20 gz6 ceiling (<= 27,500 B) and below 20e15f0 raw baseline', () => {
    assert.ok(existsSync(ESM_PATH), 'lib/marked.esm.js missing (run npm run build:esbuild first)');
    const buf = readFileSync(ESM_PATH);
    const raw = buf.length;
    const gz6 = gzipSync(buf, { level: 6 }).length;
    const gz9 = gzipSync(buf, { level: 9 }).length;
    const headroom = D20_HARD_GZ6_LIMIT - gz6;

    assert.ok(
      gz6 <= D20_HARD_GZ6_LIMIT,
      `D20 gz6 budget exceeded: ${gz6} B > ${D20_HARD_GZ6_LIMIT} B (over by ${-headroom} B; raw=${raw} B, gz9=${gz9} B)`,
    );
    assert.ok(
      raw <= BASELINE_20E15F0_RAW,
      `Raw ESM size exceeded 20e15f0 baseline: ${raw} B > ${BASELINE_20E15F0_RAW} B`,
    );
  });

  it('prevents internal field leaks in lib/marked.d.ts and runtime Lexer.state', () => {
    assert.ok(existsSync(DTS_PATH), 'lib/marked.d.ts missing (run npm run build:types first)');
    const dts = readFileSync(DTS_PATH, 'utf8');
    const privateMatches = dts.match(/#private;/g) || [];
    assert.strictEqual(
      privateMatches.length,
      UPSTREAM_DTS_PRIVATE_COUNT,
      `Expected exactly ${UPSTREAM_DTS_PRIVATE_COUNT} upstream #private; markers in lib/marked.d.ts, got ${privateMatches.length}`,
    );
    assert.ok(!/\b_(?:bf|h|e|u|s|b)\b\??:/.test(dts), 'Internal Lexer state field leaked into lib/marked.d.ts');
    const stateMatch = /class _Lexer[\s\S]*?state:\s*\{([\s\S]*?)\};/.exec(dts);
    assert.ok(stateMatch, 'Could not locate _Lexer.state declaration in lib/marked.d.ts');
    assert.ok(!/\b_[a-zA-Z]\w*\??:/.test(stateMatch[1]), `Unexpected _-prefixed internal field in _Lexer.state:\n${stateMatch[1]}`);

    const lx = new Lexer();
    lx.lex('*a* [b](c) _d@e.f www.g.h');
    const internalKeys = Object.keys(lx.state).filter(k => k.startsWith('_'));
    assert.deepStrictEqual(internalKeys, [], `Internal keys leaked on runtime Lexer.state: ${internalKeys.join(', ')}`);
    assert.strictEqual(Object.getOwnPropertySymbols(lx.state).length, 0, 'Symbol keys leaked on runtime Lexer.state');
  });
});
