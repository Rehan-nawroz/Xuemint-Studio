/**
 * Expression source rewriting: binary `+ - * /`, unary `-` and the compound
 * assignments become calls to array-aware helpers, so `[1, 2] + 10` and `scale * 2` work the way
 * array-aware expressions do. Numbers keep native semantics (the helpers fall back to the native
 * operator), strings still concatenate, and `%`, `**` and every other operator stay native.
 *
 * Ported from EffectCraft `crates/expr/src/rewrite.rs` (MIT OR Apache-2.0); see THIRD_PARTY_NOTICES.md.
 */

export const MAX_NESTING = 32;
export const MAX_REWRITTEN_BYTES = 4 * 1024 * 1024;

type Kind = 'ident' | 'num' | 'str' | 'template' | 'regex' | 'punct';

type Tok = {
  kind: Kind;
  text: string;
  /** Whitespace before the token; comments become spaces and newlines. */
  ws: string;
  /** A line break precedes the token. */
  nl: boolean;
};

type TokItem = { kind: 'tok'; tok: Tok };
type GroupItem = { kind: 'group'; open: Tok; inner: Item[]; close: Tok | null };
type Item = TokItem | GroupItem;
type Piece = { ws: string; body: string };

const DELIM_KW = new Set([
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'do',
  'else',
  'export',
  'extends',
  'finally',
  'for',
  'if',
  'import',
  'in',
  'instanceof',
  'let',
  'return',
  'switch',
  'throw',
  'try',
  'var',
  'while',
  'with',
  'yield',
  'of',
]);
const PREFIX_KW = new Set(['typeof', 'void', 'delete', 'await', 'new']);
const HEADER_KW = new Set(['if', 'while', 'for', 'switch', 'catch', 'with']);
const REGEX_AFTER_KW = new Set([
  'return',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'case',
  'do',
  'else',
  'yield',
  'await',
]);
const ASSIGN = new Set([
  '=',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '**=',
  '<<=',
  '>>=',
  '>>>=',
  '&=',
  '|=',
  '^=',
  '&&=',
  '||=',
  '??=',
]);
const ARITH = new Set(['+', '-', '*', '/', '%']);
const PUNCT = [
  '>>>=',
  '...',
  '===',
  '!==',
  '**=',
  '<<=',
  '>>=',
  '>>>',
  '&&=',
  '||=',
  '??=',
  '=>',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '??',
  '?.',
  '++',
  '--',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^=',
  '**',
  '<<',
  '>>',
];

const TOO_DEEP = `expression is nested too deeply (more than ${MAX_NESTING} levels of brackets)`;
const TOO_LARGE = `expression exceeds the ${MAX_REWRITTEN_BYTES}-byte rewrite limit`;

function isLineBreak(ch: string): boolean {
  return ch === '\n' || ch === '\u2028' || ch === '\u2029';
}

function isSpace(ch: string): boolean {
  if (ch === '\t' || ch === '\v' || ch === '\f' || ch === ' ' || ch === '\u00a0' || ch === '\ufeff') return true;
  if (ch === '\u1680' || ch === '\u202f' || ch === '\u205f' || ch === '\u3000') return true;
  const code = ch.charCodeAt(0);
  if (code >= 0x2000 && code <= 0x200a) return true;
  return isLineBreak(ch);
}

function isIdentStart(ch: string): boolean {
  if (ch === '_' || ch === '$') return true;
  if (ch >= 'a' && ch <= 'z') return true;
  if (ch >= 'A' && ch <= 'Z') return true;
  const code = ch.charCodeAt(0);
  return code > 127 && !isSpace(ch);
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9');
}

function isHex(ch: string): boolean {
  return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
}

function identEscapeLen(c: string, i: number): number {
  if (c[i] !== '\\' || c[i + 1] !== 'u') return 0;
  if (c[i + 2] === '{') {
    let j = i + 3;
    while (j < c.length && isHex(c[j]!)) j += 1;
    if (j > i + 3 && c[j] === '}') return j - i + 1;
    return 0;
  }
  for (let k = i + 2; k < i + 6; k += 1) {
    if (k >= c.length || !isHex(c[k]!)) return 0;
  }
  return 6;
}

function skipString(c: string, i: number): number {
  const quote = c[i];
  let j = i + 1;
  while (j < c.length) {
    if (c[j] === '\\') {
      j += 2;
      continue;
    }
    if (c[j] === quote) return j + 1;
    j += 1;
  }
  return c.length;
}

function startsNumber(c: string, i: number): boolean {
  const ch = c[i];
  if (ch !== undefined && ch >= '0' && ch <= '9') return true;
  return ch === '.' && c[i + 1] !== undefined && c[i + 1]! >= '0' && c[i + 1]! <= '9';
}

function skipNumber(c: string, i: number): number {
  let j = i;
  if (c[j] === '0' && c[j + 1] !== undefined && 'xXbBoO'.includes(c[j + 1]!)) {
    j += 2;
    while (j < c.length && /[0-9A-Za-z_]/.test(c[j]!)) j += 1;
    return j;
  }
  let seenDot = false;
  while (j < c.length) {
    const ch = c[j]!;
    if ((ch >= '0' && ch <= '9') || ch === '_') {
      j += 1;
    } else if (ch === '.' && !seenDot) {
      seenDot = true;
      j += 1;
    } else if (ch === 'e' || ch === 'E') {
      const next = c[j + 1];
      if (next !== undefined && ((next >= '0' && next <= '9') || next === '+' || next === '-')) {
        j += 2;
        while (j < c.length && c[j]! >= '0' && c[j]! <= '9') j += 1;
      }
      break;
    } else {
      break;
    }
  }
  if (c[j] === 'n') j += 1;
  return j;
}

function skipRegex(c: string, i: number): number {
  let j = i + 1;
  let inClass = false;
  while (j < c.length && c[j] !== '\n' && c[j] !== '\r' && c[j] !== '\u2028' && c[j] !== '\u2029') {
    const ch = c[j]!;
    if (ch === '\\') {
      j += 2;
      continue;
    }
    if (ch === '[') inClass = true;
    else if (ch === ']') inClass = false;
    else if (ch === '/' && !inClass) break;
    j += 1;
  }
  j += 1;
  while (j < c.length && isIdentPart(c[j]!)) j += 1;
  return Math.min(j, c.length);
}

function regexAllowed(prev: Tok | undefined): boolean {
  if (prev === undefined) return true;
  switch (prev.kind) {
    case 'num':
    case 'str':
    case 'template':
    case 'regex':
      return false;
    case 'ident':
      return REGEX_AFTER_KW.has(prev.text);
    case 'punct':
      return !(prev.text === ')' || prev.text === ']' || prev.text === '}' || prev.text === '++' || prev.text === '--');
  }
}

function regexAllowedAfterChar(last: string): boolean {
  if (last === '') return true;
  if (isIdentPart(last)) return false;
  return !(last === ')' || last === ']' || last === '}' || last === '"' || last === "'" || last === '`');
}

function skipTemplate(c: string, i: number): number {
  const stack: Array<{ depth: number; last: string }> = [{ depth: 0, last: '' }];
  let j = i + 1;
  while (j < c.length && stack.length > 0) {
    const top = stack[stack.length - 1]!;
    const ch = c[j]!;
    if (top.depth === 0) {
      if (ch === '\\') {
        j += 2;
        continue;
      }
      if (ch === '`') {
        stack.pop();
        j += 1;
        continue;
      }
      if (ch === '$' && c[j + 1] === '{') {
        top.depth = 1;
        top.last = '';
        j += 2;
        continue;
      }
      j += 1;
      continue;
    }
    if (ch === '\\') {
      j += 2;
      continue;
    }
    if (ch === '{') {
      top.depth += 1;
      top.last = '{';
      j += 1;
      continue;
    }
    if (ch === '}') {
      top.depth -= 1;
      j += 1;
      continue;
    }
    if (ch === '`') {
      stack.push({ depth: 0, last: '' });
      j += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      j = skipString(c, j);
      top.last = '"';
      continue;
    }
    if (ch === '/' && c[j + 1] === '/') {
      j += 2;
      while (j < c.length && !isLineBreak(c[j]!)) j += 1;
      continue;
    }
    if (ch === '/' && c[j + 1] === '*') {
      j += 2;
      while (j < c.length && !(c[j] === '*' && c[j + 1] === '/')) j += 1;
      j = Math.min(c.length, j + 2);
      continue;
    }
    if (ch === '/' && regexAllowedAfterChar(top.last)) {
      j = skipRegex(c, j);
      top.last = '"';
      continue;
    }
    if (!isSpace(ch)) {
      if (ch >= '0' && ch <= '9') {
        const end = skipNumber(c, j);
        j = end;
        top.last = 'a';
        continue;
      }
      if (isIdentStart(ch)) {
        while (j < c.length && isIdentPart(c[j]!)) j += 1;
        top.last = 'a';
        continue;
      }
      top.last = ch;
    }
    j += 1;
  }
  return Math.min(j, c.length);
}

function punctLen(c: string, i: number): number {
  for (const p of PUNCT) {
    if (c.startsWith(p, i)) {
      if (p === '?.' && c[i + 2] !== undefined && c[i + 2]! >= '0' && c[i + 2]! <= '9') return 1;
      return p.length;
    }
  }
  return 1;
}

function lineBreaksAsNewlines(source: string): string {
  if (!source.includes('\r')) return source;
  return source.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function tokenize(c: string): { toks: Tok[]; tail: string } {
  const out: Tok[] = [];
  let ws = '';
  let i = 0;
  let prev: Tok | undefined;
  while (i < c.length) {
    const ch = c[i]!;
    if (isSpace(ch)) {
      ws += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && c[i + 1] === '/') {
      while (i < c.length && !isLineBreak(c[i]!)) i += 1;
      ws += ' ';
      continue;
    }
    if (ch === '/' && c[i + 1] === '*') {
      i += 2;
      while (i < c.length && !(c[i] === '*' && c[i + 1] === '/')) {
        if (c[i] === '\n') ws += '\n';
        i += 1;
      }
      i = Math.min(c.length, i + 2);
      ws += ' ';
      continue;
    }
    const start = i;
    let kind: Kind;
    if (ch === '"' || ch === "'") {
      i = skipString(c, i);
      kind = 'str';
    } else if (ch === '`') {
      i = skipTemplate(c, i);
      kind = 'template';
    } else if (startsNumber(c, i)) {
      i = skipNumber(c, i);
      kind = 'num';
    } else if (isIdentStart(ch) || identEscapeLen(c, i) > 0) {
      while (i < c.length) {
        if (isIdentPart(c[i]!)) i += 1;
        else if (identEscapeLen(c, i) > 0) i += identEscapeLen(c, i);
        else break;
      }
      kind = 'ident';
    } else if (ch === '/' && regexAllowed(prev)) {
      i = skipRegex(c, i);
      kind = 'regex';
    } else {
      i += punctLen(c, i);
      kind = 'punct';
    }
    let nl = false;
    for (const w of ws) {
      if (isLineBreak(w)) {
        nl = true;
        break;
      }
    }
    const tok: Tok = { kind, text: c.slice(start, i), ws, nl };
    out.push(tok);
    ws = '';
    prev = tok;
  }
  return { toks: out, tail: ws };
}

function closer(open: string): string {
  if (open === '(') return ')';
  if (open === '[') return ']';
  return '}';
}

function build(toks: Tok[]): Item[] {
  const stack: Array<{ open: Tok; parent: Item[] }> = [];
  let cur: Item[] = [];
  for (const t of toks) {
    if (t.kind === 'punct' && (t.text === '(' || t.text === '[' || t.text === '{')) {
      stack.push({ open: t, parent: cur });
      if (stack.length > MAX_NESTING) throw new RangeError(TOO_DEEP);
      cur = [];
    } else if (
      t.kind === 'punct' &&
      (t.text === ')' || t.text === ']' || t.text === '}') &&
      stack.length > 0 &&
      closer(stack[stack.length - 1]!.open.text) === t.text
    ) {
      const frame = stack.pop()!;
      const inner = cur;
      cur = frame.parent;
      cur.push({ kind: 'group', open: frame.open, inner, close: t });
    } else {
      cur.push({ kind: 'tok', tok: t });
    }
  }
  while (stack.length > 0) {
    const frame = stack.pop()!;
    const inner = cur;
    cur = frame.parent;
    cur.push({ kind: 'group', open: frame.open, inner, close: null });
  }
  return cur;
}

function itemTok(item: Item | undefined): Tok | undefined {
  return item !== undefined && item.kind === 'tok' ? item.tok : undefined;
}

function itemIs(item: Item | undefined, p: string): boolean {
  const t = itemTok(item);
  return t !== undefined && t.kind === 'punct' && t.text === p;
}

function itemGroup(item: Item | undefined): string | undefined {
  return item !== undefined && item.kind === 'group' ? item.open.text : undefined;
}

function itemWs(item: Item): string {
  return item.kind === 'tok' ? item.tok.ws : item.open.ws;
}

function itemNl(item: Item): boolean {
  return item.kind === 'tok' ? item.tok.nl : item.open.nl;
}

function itemIsKw(item: Item | undefined, kws: Set<string>): boolean {
  const t = itemTok(item);
  return t !== undefined && t.kind === 'ident' && kws.has(t.text);
}

function pushPiece(out: Piece, item: Item): void {
  const r = raw(item);
  out.body += r.ws + r.body;
}

function raw(item: Item): Piece {
  if (item.kind === 'tok') return { ws: item.tok.ws, body: item.tok.text };
  let body = item.open.text + rewriteSeq(item.inner, item.open.text === '{');
  if (item.close !== null) body += item.close.ws + item.close.text;
  return { ws: item.open.ws, body };
}

function endsValue(t: Tok): boolean {
  switch (t.kind) {
    case 'num':
    case 'str':
    case 'template':
    case 'regex':
      return true;
    case 'ident':
      return !DELIM_KW.has(t.text) && !PREFIX_KW.has(t.text);
    case 'punct':
      return t.text === ')' || t.text === ']' || t.text === '}' || t.text === '++' || t.text === '--';
  }
}

function startsOperand(items: Item[], i: number): boolean {
  const it = items[i];
  if (it === undefined) return false;
  if (it.kind === 'group') return it.open.text !== '{';
  const t = it.tok;
  switch (t.kind) {
    case 'num':
    case 'str':
    case 'template':
    case 'regex':
      return true;
    case 'ident':
      return !DELIM_KW.has(t.text);
    case 'punct':
      return t.text === '-' || t.text === '+' || t.text === '!' || t.text === '~' || t.text === '++' || t.text === '--';
  }
}

function isFunction(item: Item | undefined): boolean {
  return itemIsKw(item, new Set(['function']));
}

function functionAtom(items: Item[], i: number): [Piece, number] {
  const first = items[i];
  if (first === undefined) return [{ ws: '', body: '' }, i + 1];
  const p = raw(first);
  let j = i + 1;
  if (itemIs(items[j], '*')) {
    pushPiece(p, items[j]!);
    j += 1;
  }
  if (itemTok(items[j])?.kind === 'ident') {
    pushPiece(p, items[j]!);
    j += 1;
  }
  for (const g of ['(', '{']) {
    if (itemGroup(items[j]) === g) {
      pushPiece(p, items[j]!);
      j += 1;
    }
  }
  return [p, j];
}

function operand(items: Item[], i: number, depth: number): [Piece, number] | null {
  const first = items[i];
  if (first === undefined || !startsOperand(items, i)) return null;
  if (depth > MAX_NESTING) throw new RangeError(TOO_DEEP);
  const t = itemTok(first);
  if (t !== undefined && (t.kind === 'punct' || (t.kind === 'ident' && PREFIX_KW.has(t.text)))) {
    const inner = operand(items, i + 1, depth + 1);
    if (inner === null) return null;
    const [piece, j] = inner;
    let body: string;
    if (t.kind === 'punct' && t.text === '-') {
      if (itemTok(items[i + 1])?.kind === 'num') body = `-${piece.ws}${piece.body}`;
      else body = `__neg(${piece.ws}${piece.body})`;
    } else {
      const sep = t.kind === 'ident' && piece.ws === '' ? ' ' : '';
      body = `${t.text}${sep}${piece.ws}${piece.body}`;
    }
    return [{ ws: t.ws, body }, j];
  }
  let p: Piece;
  let j: number;
  if (isFunction(first)) {
    [p, j] = functionAtom(items, i);
  } else {
    p = raw(first);
    j = i + 1;
  }
  while (j < items.length) {
    const it = items[j]!;
    const member = itemIs(it, '.') || itemIs(it, '?.');
    const call = itemGroup(it) === '(' || itemGroup(it) === '[' || itemTok(it)?.kind === 'template';
    const incr = (itemIs(it, '++') || itemIs(it, '--')) && !itemNl(it);
    if (!(member || call || incr)) break;
    pushPiece(p, it);
    j += 1;
    if (member) {
      const n = items[j];
      if (n !== undefined && (itemTok(n)?.kind === 'ident' || itemGroup(n) === '(' || itemGroup(n) === '[')) {
        pushPiece(p, n);
        j += 1;
      }
    }
  }
  if (j < items.length && itemIs(items[j], '**')) {
    const rhs = operand(items, j + 1, depth + 1);
    if (rhs !== null) {
      p.body += `${itemWs(items[j]!)}**${rhs[0].ws}${rhs[0].body}`;
      j = rhs[1];
    }
  }
  return [p, j];
}

function atStatementStart(items: Item[], i: number, stmts: boolean): boolean {
  let at = i;
  if (i > 0) {
    const prev = itemTok(items[i - 1]);
    if (prev !== undefined && prev.kind === 'ident' && prev.text === 'async' && !itemNl(items[i]!)) at = i - 1;
  }
  if (at === 0) return stmts;
  const prev = items[at - 1]!;
  if (prev.kind === 'group') return true;
  const t = prev.tok;
  return (
    (t.kind === 'punct' && t.text === ';') ||
    (t.kind === 'ident' && (t.text === 'else' || t.text === 'do')) ||
    endsValue(t)
  );
}

function helper(op: string): string | undefined {
  switch (op) {
    case '+':
      return '__add';
    case '-':
      return '__sub';
    case '*':
      return '__mul';
    case '/':
      return '__div';
    default:
      return undefined;
  }
}

function bin(a: Piece, op: string, opWs: string, b: Piece): Piece {
  const h = helper(op);
  const body =
    h !== undefined
      ? `${h}(${a.body}, ${opWs}${b.ws}${b.body})`
      : `(${a.body}${opWs}${op}${b.ws}${b.body})`;
  return { ws: a.ws, body };
}

function fold(operands: Piece[], ops: Array<[string, string]>): Piece {
  const terms: Piece[] = [];
  const addOps: Array<[string, string]> = [];
  let acc: Piece = operands[0] ?? { ws: '', body: '' };
  for (let k = 0; k < ops.length; k += 1) {
    const [op, ws] = ops[k]!;
    const rhs = operands[k + 1]!;
    if (op === '+' || op === '-') {
      terms.push(acc);
      addOps.push([op, ws]);
      acc = rhs;
    } else {
      acc = bin(acc, op, ws, rhs);
    }
  }
  terms.push(acc);
  let result = terms[0]!;
  for (let k = 0; k < addOps.length; k += 1) {
    result = bin(result, addOps[k]![0], addOps[k]![1], terms[k + 1]!);
  }
  return result;
}

function chain(items: Item[], i: number): [Piece, number] | null {
  const first = operand(items, i, 0);
  if (first === null) return null;
  const operands: Piece[] = [first[0]];
  const ops: Array<[string, string]> = [];
  let j = first[1];
  while (j < items.length) {
    const opTok = itemTok(items[j]);
    if (opTok === undefined || opTok.kind !== 'punct' || !ARITH.has(opTok.text)) break;
    const rhs = operand(items, j + 1, 0);
    if (rhs === null) break;
    ops.push([opTok.text, opTok.ws]);
    operands.push(rhs[0]);
    j = rhs[1];
  }
  return [fold(operands, ops), j];
}

function assignmentEnd(items: Item[], i: number): number {
  let j = i;
  while (j < items.length) {
    const it = items[j]!;
    if (itemIs(it, ';') || itemIs(it, ',')) break;
    if (j > i && itemNl(it)) {
      const prev = itemTok(items[j - 1]);
      const continues = prev !== undefined && prev.kind === 'punct' && prev.text !== ')' && prev.text !== ']';
      if (!continues) break;
    }
    j += 1;
  }
  return j;
}

function rewriteSeq(items: Item[], stmts: boolean): string {
  let out = '';
  let i = 0;
  while (i < items.length) {
    const it = items[i]!;
    if (itemIsKw(it, HEADER_KW) && itemGroup(items[i + 1]) === '(') {
      const a = raw(it);
      const b = raw(items[i + 1]!);
      out += a.ws + a.body + b.ws + b.body;
      i += 2;
      continue;
    }
    if (isFunction(it) && atStatementStart(items, i, stmts)) {
      const [p, j] = functionAtom(items, i);
      out += p.ws + p.body;
      i = j;
      continue;
    }
    const parsed = chain(items, i);
    if (parsed !== null) {
      const [p, j] = parsed;
      const opTok = itemTok(items[j]);
      if (
        opTok !== undefined &&
        opTok.kind === 'punct' &&
        (opTok.text === '+=' || opTok.text === '-=' || opTok.text === '*=' || opTok.text === '/=')
      ) {
        const end = assignmentEnd(items, j + 1);
        const rhs = rewriteSeq(items.slice(j + 1, end), false);
        const h = helper(opTok.text[0]!) ?? '__add';
        const target = compoundAssignmentTarget(items, i, j);
        out += `${p.ws}${target} =${opTok.ws}${h}(${target}, (${rhs}))`;
        i = end;
        continue;
      }
      out += p.ws + p.body;
      i = j;
    } else {
      const r = raw(it);
      out += r.ws + r.body;
      i += 1;
    }
  }
  return out;
}

function rawRef(item: Item): string {
  if (item.kind === 'tok') return item.tok.ws + item.tok.text;
  let out = item.open.ws + item.open.text;
  if (hasAssign(item.inner)) {
    for (const inner of item.inner) out += rawRef(inner);
  } else {
    out += rewriteSeq(item.inner, item.open.text === '{');
  }
  if (item.close !== null) out += item.close.text;
  return out;
}

function hasAssign(items: Item[]): boolean {
  for (const it of items) {
    if (it.kind === 'tok') {
      if (it.tok.kind === 'punct' && ASSIGN.has(it.tok.text)) return true;
    } else if (hasAssign(it.inner)) {
      return true;
    }
  }
  return false;
}

function compoundAssignmentTarget(items: Item[], start: number, end: number): string {
  let out = '';
  for (let k = start; k < end; k += 1) out += rawRef(items[k]!);
  return out;
}

function throwCode(message: string): string {
  return `throw new RangeError(${JSON.stringify(message)});`;
}

/**
 * Rewrite expression source so arithmetic operators are array-aware (expression semantics).
 * Line breaks and whitespace are preserved; nesting or output beyond the limits becomes a
 * `throw new RangeError(...)` statement.
 */
export function rewriteArrayMath(source: string): string {
  try {
    if (source.length > MAX_REWRITTEN_BYTES) return throwCode(TOO_LARGE);
    const src = lineBreaksAsNewlines(source);
    const { toks, tail } = tokenize(src);
    const out = rewriteSeq(build(toks), true) + tail;
    if (out.length > MAX_REWRITTEN_BYTES) return throwCode(TOO_LARGE);
    return out;
  } catch (error) {
    if (error instanceof RangeError) return throwCode(error.message);
    throw error;
  }
}
