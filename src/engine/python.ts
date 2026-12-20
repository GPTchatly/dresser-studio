// ONLINE: the few Python behaviours the engine port must reproduce exactly, so that its
// refusals read word for word like backend/validation.py's and its numbers match the local engine's.

/** Python's repr() of a str: single quotes unless the text has a single quote and no double quote. */
export function pyRepr(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  let out = quote;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (char === quote || char === '\\') out += `\\${char}`;
    else if (char === '\t') out += '\\t';
    else if (char === '\n') out += '\\n';
    else if (char === '\r') out += '\\r';
    else if (code < 0x20 || code === 0x7f || (code !== 0x20 && NOT_PRINTABLE.test(char))) {
      out += code < 0x100 ? `\\x${hex(code, 2)}` : code < 0x10000 ? `\\u${hex(code, 4)}` : `\\U${hex(code, 8)}`;
    } else out += char;
  }
  return out + quote;
}
// str.isprintable() is false for these categories (space excepted).
const NOT_PRINTABLE = /^[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Zs}]$/u;
const hex = (value: number, digits: number) => value.toString(16).padStart(digits, '0');

/** Python 3.12+ sum() of floats: Neumaier's compensated summation, as CPython's builtin does it. */
export function pySum(values: Iterable<number>): number {
  let total = 0, compensation = 0;
  for (const value of values) {
    const next = total + value;
    compensation += Math.abs(total) >= Math.abs(value) ? (total - next) + value : (value - next) + total;
    total = next;
  }
  return compensation && Number.isFinite(compensation) ? total + compensation : total;
}

/** Python's min(a, b) and max(a, b): the first argument unless the second is strictly smaller (larger). */
export const pyMin = (a: number, b: number): number => (b < a ? b : a);
export const pyMax = (a: number, b: number): number => (b > a ? b : a);

/** The number of code points, as Python's len() of a str. */
export const pyLength = (text: string): number => Array.from(text).length;
