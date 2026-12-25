// The package for camera photos writes small functions as text while it runs and
// then makes real ones out of them. This page forbids that, because the same way
// could be used to run foreign code. The package only needs two kinds of
// functions, so here they are, ready made. src/guard.ts loads this file first.

type Fn = (...args: any[]) => any;

// Calls a function of the program and translates what goes in and out.
function invoker(has: Record<string, Fn>, names: string[], body: string): Fn {
  const count = names.filter((n) => /^toArg\d+Wire$/.test(n)).length;
  const cleaners = names.filter((n) => n.endsWith('_dtor'));
  const [stack, method, returns] = ['var destructors', 'var thisWired', 'return ret'].map((part) => body.includes(part));
  return function (this: unknown, ...args) {
    const destructors: unknown[] | null = stack ? [] : null;
    const wired: Record<string, unknown> = {};
    if (method) wired.thisWired = has.toClassParamWire(destructors, this);
    for (let i = 0; i < count; i++) wired[`arg${i}Wired`] = has[`toArg${i}Wire`](destructors, args[i]);
    const found = has.invoker(has.fn, ...Object.values(wired));
    if (stack) has.runDestructors(destructors);
    else for (const name of cleaners) has[name](wired[name.slice(0, -5)]);
    return returns ? has.fromRetWire(found) : undefined;
  };
}

// The other way round: the program calls something in JavaScript.
function caller(has: Record<string, Fn>, names: string[], body: string): Fn {
  const readers = names.filter((n) => n.startsWith('argFromPtr'));
  return (handle: number, method: number, destructors: number, args: number) => {
    const values = () => readers.map((name, i) => has[name](args + i * 8));
    let found;
    if (body.includes('new (toValue(handle))')) found = new (has.toValue(handle) as any)(...values());
    else if (body.includes('getStringOrSymbol(methodName)')) found = has.toValue(handle)[has.getStringOrSymbol(method)](...values());
    else if (body.includes('toValue(handle)')) found = has.toValue(handle)(...values());
    else found = values().at(-1);
    return has.toReturnWire ? has.emval_returnValue(has.toReturnWire, destructors, found) : undefined;
  };
}

// Takes the place of "new Function(names, body)".
export function ready(names: string[], body: string): Fn {
  const make = body.includes('invoker(fn') ? invoker : body.includes('(handle, methodName, destructorsRef, args)') ? caller : null;
  if (!make) throw new Error('Functions cannot be made from text here.');
  return (...given: Fn[]) => make(Object.fromEntries(names.map((name, i) => [name, given[i]])), names, body);
}

if ('WorkerGlobalScope' in globalThis) {
  const Plain = self.Function;
  const Ready = function (names: string[], body: string) {
    return ready(names, body);
  };
  Ready.prototype = Plain.prototype;
  self.Function = Ready as unknown as FunctionConstructor;
}
