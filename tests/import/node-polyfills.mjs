// NEW: Test-process polyfills required by the bundled modern PDF.js build on Node 22/24.
// App/browser source is unchanged. No rendering, parsing or geometry results are mocked here.
function defineIfMissing(target, name, value) {
  if (typeof target[name] !== 'function') Object.defineProperty(target, name, { value, writable: true, configurable: true });
}
export function installPdfNodePolyfills() {
  for (const prototype of [Map.prototype, WeakMap.prototype]) {
    defineIfMissing(prototype, 'getOrInsert', function (key, value) {
      if (this.has(key)) return this.get(key);
      this.set(key, value); return value;
    });
    defineIfMissing(prototype, 'getOrInsertComputed', function (key, callback) {
      if (this.has(key)) return this.get(key);
      const value = callback(key); this.set(key, value); return value;
    });
  }
  defineIfMissing(Uint8Array.prototype, 'toHex', function () { return Buffer.from(this).toString('hex'); });
  defineIfMissing(Uint8Array, 'fromHex', function (value) {
    if (typeof value !== 'string' || value.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(value)) throw new SyntaxError('Invalid hexadecimal data');
    return new Uint8Array(Buffer.from(value, 'hex'));
  });
  defineIfMissing(Uint8Array.prototype, 'toBase64', function () { return Buffer.from(this).toString('base64'); });
  defineIfMissing(Uint8Array, 'fromBase64', function (value) { return new Uint8Array(Buffer.from(value, 'base64')); });
}
