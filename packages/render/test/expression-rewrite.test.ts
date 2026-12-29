import { describe, expect, it } from 'vitest';
import { MAX_NESTING, rewriteArrayMath } from '../src/expression-rewrite.js';
import { evaluateExpression } from '../src/index.js';

/** Compare ignoring spaces and tabs (newlines stay significant). */
const n = (source: string): string => source.replace(/[ \t]+/g, '');

describe('BM3 expression array-maths rewriter', () => {
  it('rewrites binary arithmetic with helper calls and precedence', () => {
    expect(n(rewriteArrayMath('value + 1'))).toBe('__add(value,1)');
    expect(n(rewriteArrayMath('[1, 2] + 10'))).toBe('__add([1,2],10)');
    expect(n(rewriteArrayMath('a * 2 + b / 4'))).toBe('__add(__mul(a,2),__div(b,4))');
    expect(n(rewriteArrayMath('a - b - c'))).toBe('__sub(__sub(a,b),c)');
    expect(n(rewriteArrayMath('a % 2'))).toBe('(a%2)');
    expect(n(rewriteArrayMath('2 ** 3 ** 2'))).toBe('2**3**2');
    expect(n(rewriteArrayMath('a = b % c + 1'))).toBe('a=__add((b%c),1)');
    expect(n(rewriteArrayMath('a = b ** c + 1'))).toBe('a=__add(b**c,1)');
  });

  it('rewrites unary minus but keeps negative number literals', () => {
    expect(n(rewriteArrayMath('-value'))).toBe('__neg(value)');
    expect(n(rewriteArrayMath('-5'))).toBe('-5');
    expect(n(rewriteArrayMath('a - -5'))).toBe('__sub(a,-5)');
    expect(n(rewriteArrayMath('x = -a * -b'))).toBe('x=__mul(__neg(a),__neg(b))');
    expect(n(rewriteArrayMath('x = - -a'))).toBe('x=__neg(__neg(a))');
  });

  it('rewrites compound assignments', () => {
    expect(n(rewriteArrayMath('x += [1, 0]'))).toBe('x=__add(x,([1,0]))');
    expect(n(rewriteArrayMath('a -= -b'))).toBe('a=__sub(a,(__neg(b)))');
    expect(n(rewriteArrayMath('a *= b * c'))).toBe('a=__mul(a,(__mul(b,c)))');
    expect(n(rewriteArrayMath('a.b += c'))).toBe('a.b=__add(a.b,(c))');
    expect(n(rewriteArrayMath('a[b] /= 2'))).toBe('a[b]=__div(a[b],(2))');
    expect(n(rewriteArrayMath('for (let i = 0; i < 3; i++) { s += i; }'))).toBe(
      'for(leti=0;i<3;i++){s=__add(s,(i));}',
    );
  });

  it('keeps member chains, calls, postfix and exponentiation native', () => {
    expect(n(rewriteArrayMath('Math.round(time / 2)'))).toBe('Math.round(__div(time,2))');
    expect(n(rewriteArrayMath('a[0] + b.c(d + 1)'))).toBe('__add(a[0],b.c(__add(d,1)))');
    expect(n(rewriteArrayMath('x = a++ + ++b'))).toBe('x=__add(a++,++b)');
    expect(n(rewriteArrayMath('new Date().getTime() + 1'))).toBe('__add(newDate().getTime(),1)');
    expect(n(rewriteArrayMath('a?.b + 1'))).toBe('__add(a?.b,1)');
    expect(n(rewriteArrayMath('typeof x + 1'))).toBe('__add(typeofx,1)');
  });

  it('rewrites statements, blocks, functions and arrows without touching strings, templates or regexes', () => {
    expect(n(rewriteArrayMath('a ? b + 1 : c - 2'))).toBe('a?__add(b,1):__sub(c,2)');
    expect(n(rewriteArrayMath('if (a) b + 1; else c - 2'))).toBe('if(a)__add(b,1);else__sub(c,2)');
    expect(n(rewriteArrayMath('if (a > 1) { b + 1 } else { c - 1 }'))).toBe(
      'if(a>1){__add(b,1)}else{__sub(c,1)}',
    );
    expect(n(rewriteArrayMath('const o = { a: 1 + 2, b: [3 * 4] };'))).toBe(
      'consto={a:__add(1,2),b:[__mul(3,4)]};',
    );
    expect(n(rewriteArrayMath('function f(x) { return x + 1; } f(2)'))).toBe(
      'functionf(x){return__add(x,1);}f(2)',
    );
    expect(n(rewriteArrayMath('const f = (x) => x * 2; f(3)'))).toBe('constf=(x)=>__mul(x,2);f(3)');
    expect(n(rewriteArrayMath('return a + b;'))).toBe('return__add(a,b);');
    expect(n(rewriteArrayMath('"a" + "b"'))).toBe('__add("a","b")');
    expect(n(rewriteArrayMath('`${a+b}` + 1'))).toBe('__add(`${a+b}`,1)');
    expect(n(rewriteArrayMath('x = /a\\/b/.test(s) ? 1 + 2 : 3'))).toBe(
      'x=/a\\/b/.test(s)?__add(1,2):3',
    );
  });

  it('keeps line breaks, comments and automatic semicolon insertion intact', () => {
    expect(rewriteArrayMath('a + b\r\n+ c')).not.toContain('\r');
    expect(n(rewriteArrayMath('a + b\r\n+ c'))).toBe('__add(__add(a,b),\nc)');
    expect(n(rewriteArrayMath('// c\na + b'))).toBe('\n__add(a,b)');
    expect(rewriteArrayMath('a /*\n*/ + b')).toContain('\n');
    expect(rewriteArrayMath('x\n++y')).toBe('x\n++y');
    expect(rewriteArrayMath('a = 1\nb = 2')).toBe('a = 1\nb = 2');
    expect(n(rewriteArrayMath('a = 1\n+ 2'))).toBe('a=__add(1,\n2)');
  });

  it('rejects nesting beyond the bracket limit', () => {
    const ok = '('.repeat(MAX_NESTING) + '1' + ')'.repeat(MAX_NESTING);
    expect(evaluateExpression(ok, { time: 0 })).toBe(1);
    const deep = '('.repeat(MAX_NESTING + 1) + '1' + ')'.repeat(MAX_NESTING + 1);
    expect(rewriteArrayMath(deep)).toContain('throw new RangeError');
    expect(() => evaluateExpression(deep, { time: 0 })).toThrow(/nested too deeply/);
  });
});
