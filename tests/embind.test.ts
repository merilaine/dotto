import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ready } from '../src/image/embind.ts';

// The same kind of text as in the package for camera photos. The functions that
// Dotto has ready must do exactly what the real ones would do.
const both = (names: string[], body: string, given: ((log: unknown[]) => unknown)[], use: (made: any) => unknown) =>
  [new Function(...names, body), ready(names, body)].map((make) => {
    const log: unknown[] = [];
    return { log, answer: use(make(...given.map((g) => g(log)))) };
  });
const note = (name: string, answer: (...args: any[]) => unknown) => (log: unknown[]) => (...args: unknown[]) => {
  log.push([name, ...args]);
  return answer(...args);
};
const start = ['humanName', 'throwBindingError', 'invoker', 'fn', 'runDestructors', 'fromRetWire', 'toClassParamWire'];
const given = (more: ((log: unknown[]) => unknown)[]) => [() => 'open', () => null, note('invoker', (_, ...rest) => rest.join('+')), () => 7, note('clean', () => 0), note('back', (v) => `<${v}>`), note('self', (_, me) => me.id), ...more];

test('a method that gives something back and tidies up', () => {
  const names = [...start, 'toArg0Wire', 'toArg1Wire'];
  const body = 'return function (arg0,arg1) {\nvar destructors = [];\nvar thisWired = toClassParamWire(destructors, this);\nvar arg0Wired = toArg0Wire(destructors, arg0);\nvar arg1Wired = toArg1Wire(destructors, arg1);\nvar rv = invoker(fn,thisWired,arg0Wired,arg1Wired);\nrunDestructors(destructors);\nvar ret = fromRetWire(rv);\nreturn ret;\n}\n';
  const wire = (n: number) => note(`arg${n}`, (list, v) => (list.push(n), v * 2));
  const [real, own] = both(names, body, given([wire(0), wire(1)]), (made) => made.call({ id: 5 }, 10, 20));
  assert.equal(real.answer, '<5+20+40>');
  assert.deepEqual(own, real);
});

test('a plain function without an answer, with one value to clean', () => {
  const names = [...start, 'toArg0Wire', 'arg0Wired_dtor'];
  const body = 'return function (arg0) {\nvar arg0Wired = toArg0Wire(null, arg0);\ninvoker(fn,arg0Wired);\narg0Wired_dtor(arg0Wired);\n}\n';
  const [real, own] = both(names, body, given([note('arg0', (_, v) => v + 1), note('dtor', () => 0)]), (made) => made(1));
  assert.equal(real.answer, undefined);
  assert.deepEqual(own, real);
});

test('calls from the program into JavaScript', () => {
  const things = [{ add: (a: number, b: number) => a + b }, class { sum: number; constructor(a: number, b: number) { this.sum = a * b; } }, (a: number, b: number) => a - b];
  const names = ['toValue', 'argFromPtr0', 'argFromPtr1', 'getStringOrSymbol', 'toReturnWire', 'emval_returnValue'];
  const values = [() => (n: number) => things[n], note('first', (at) => at), note('second', (at) => at * 2), note('name', () => 'add'), () => 'wire', note('return', (...all) => JSON.stringify(all))];
  for (const [i, call] of ['toValue(handle)[getStringOrSymbol(methodName)]', 'new (toValue(handle))', 'toValue(handle)', ''].entries()) {
    const body = `return function (handle, methodName, destructorsRef, args) {\nreturn emval_returnValue(toReturnWire, destructorsRef, ${call}(argFromPtr0(args),argFromPtr1(args+8)))\n}`;
    const [real, own] = both(names, body, values, (made) => made(i, 3, 4, 100));
    assert.deepEqual(own, real);
  }
});

test('the package still makes its functions the way Dotto expects', () => {
  const code = readFileSync(new URL('../node_modules/libraw-wasm/dist/worker.js', import.meta.url), 'utf8');
  assert.equal(code.match(/new Function\(/g)?.length, 2);
  for (const part of ['invoker(${', 'var destructors = [];', 'return ret;', '}_dtor(', 'return function (handle, methodName, destructorsRef, args) {', '"new (toValue(handle))"', 'toValue(handle)[getStringOrSymbol(methodName)]']) assert.ok(code.includes(part), part);
});

test('anything else is refused', () => {
  assert.throws(() => ready([], 'return 1'), /cannot/);
});
