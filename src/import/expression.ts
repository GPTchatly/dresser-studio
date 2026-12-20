// NEW: Small, explicit arithmetic parser for pattern formulae. Never evaluates JavaScript or source code.
const FUNCTIONS: Record<string, (...values: number[]) => number> = {
  sqrt: Math.sqrt, abs: Math.abs, min: Math.min, max: Math.max, floor: Math.floor,
  ceil: Math.ceil, round: Math.round, pow: Math.pow,
  sin: v => Math.sin(v*Math.PI/180), cos:v=>Math.cos(v*Math.PI/180), tan:v=>Math.tan(v*Math.PI/180),
  asin:v=>Math.asin(v)*180/Math.PI, acos:v=>Math.acos(v)*180/Math.PI, atan:v=>Math.atan(v)*180/Math.PI,
};

/**
 * ONLINE (Stage 6 review, F4): a file's objects and formulas are tried again on every pass until they resolve, so one
 * file is held to this many steps in all: each try of a measurement, variable or object costs FORMULA_TRY_STEPS (a try
 * that fails, with its error, costs about as much as reading 160 characters), each formula read costs its length, and
 * each line a native draft measures between two points costs 8. About 0.1 µs a step; measured figures are in
 * limits/hobby.json.
 */
export const MAX_FORMULA_STEPS = 8_000_000;
export const FORMULA_TRY_STEPS = 160;
export const FORMULA_STEPS_MESSAGE = `Resolving the formulas in this file would take more than the ${MAX_FORMULA_STEPS.toLocaleString('en')} steps allowed for one file. Simplify the formulas, or split the file.`;
export interface FormulaWork { done: number }
export class FormulaBudgetError extends Error {}
export function spendFormulaSteps(work: FormulaWork | undefined, steps: number): void {
  if (!work) return;
  work.done += steps;
  if (work.done > MAX_FORMULA_STEPS) throw new FormulaBudgetError(FORMULA_STEPS_MESSAGE);
}

export function evaluateExpression(source: string, variables: Record<string, number> = {}, work?: FormulaWork): number {
  spendFormulaSteps(work, Math.min(source.length, 2001));
  if (!source || source.length > 2000) throw new Error('Missing or excessively long formula');
  const tokens: Array<{type:'number'|'name'|'op'; value:string}> = [];
  let remaining = source.trim();
  while (remaining) {
    const white = /^\s+/.exec(remaining); if (white) {remaining=remaining.slice(white[0].length); continue;}
    const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(remaining);
    if (number) {tokens.push({type:'number',value:number[0]});remaining=remaining.slice(number[0].length);continue;}
    const name = /^[#@\p{L}_][#@\p{L}\p{N}_]*/u.exec(remaining);
    if (name) {tokens.push({type:'name',value:name[0]});remaining=remaining.slice(name[0].length);continue;}
    const op=/^[+\-*/^(),]/.exec(remaining);
    if (op) {tokens.push({type:'op',value:op[0]});remaining=remaining.slice(op[0].length);continue;}
    throw new Error(`Unsupported formula token: ${remaining.slice(0,24)}`);
  }
  let index=0, depth=0;
  const peek=()=>tokens[index]?.value;
  const expect=(value:string)=>{if(peek()!==value)throw new Error(`Expected ${value}`);index++;};
  const primary=():number=>{
    if (++depth>64) throw new Error('Formula nesting limit exceeded');
    const token=tokens[index++];
    if(!token)throw new Error('Incomplete formula');
    let result:number;
    if(token.type==='number') result=Number(token.value);
    else if(token.value==='('){result=addition();expect(')');}
    else if(token.type==='name'){
      if(peek()==='('){
        const fn=Object.hasOwn(FUNCTIONS,token.value.toLowerCase())?FUNCTIONS[token.value.toLowerCase()]:undefined;
        if(!fn)throw new Error(`Unsupported function ${token.value}`);
        index++; const values:number[]=[];
        if(peek()!==')'){values.push(addition());while(peek()===','){index++;values.push(addition());}}
        expect(')');if(!values.length||values.length>32)throw new Error('Invalid function arguments');result=fn(...values);
      } else if(token.value.toLowerCase()==='pi') result=Math.PI;
      else if(Object.hasOwn(variables,token.value)) result=variables[token.value];
      else throw new Error(`Unresolved variable ${token.value}`);
    } else throw new Error(`Unexpected token ${token.value}`);
    depth--;return result;
  };
  const power=():number=>{const left=primary();if(peek()==='^'){index++;return left**unary();}return left;};
  const unary=():number=>{if(peek()==='+'){index++;return unary();}if(peek()==='-'){index++;return -unary();}return power();};
  const multiplication=():number=>{let left=unary();while(peek()==='*'||peek()==='/'){const op=peek();index++;const right=unary();left=op==='*'?left*right:left/right;}return left;};
  const addition=():number=>{let left=multiplication();while(peek()==='+'||peek()==='-'){const op=peek();index++;const right=multiplication();left=op==='+'?left+right:left-right;}return left;};
  const result=addition();
  if(index!==tokens.length)throw new Error(`Unexpected token ${peek()}`);
  if(!Number.isFinite(result)||Math.abs(result)>1e12)throw new Error('Formula result is not a finite, usable number');
  return result;
}
