/**
 * The Data Entry Line's number syntax: X,Y pairs, feet and inches, mixed
 * fractions and arithmetic with DeltaCad's function names.
 */

/** Largest magnitude DeltaCad accepts; bigger values are clamped. */
export const ENTRY_LIMIT = 100000;

export class EntryError extends Error {}

const FUNCS: Record<string, (x: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  sqrt: Math.sqrt,
  arcsin: Math.asin,
  arccos: Math.acos,
  arctan: Math.atan,
  ln: Math.log,
  invln: Math.exp,
  log: Math.log10,
  invlog: (x) => Math.pow(10, x),
  dtr: (x) => (x * Math.PI) / 180,
  rtd: (x) => (x * 180) / Math.PI,
  sqr: (x) => x * x,
};

type Tok = { t: 'num'; v: number } | { t: 'op'; v: string } | { t: 'id'; v: string };

function tokenize(src: string, decimalComma: boolean): Tok[] {
  const s = decimalComma ? src.replace(/,/g, '.') : src;
  const out: Tok[] = [];
  let i = 0;
  const num = /^(\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i;
  while (i < s.length) {
    const c = s[i];
    if (c === ' ' || c === '\t') {
      i++;
      continue;
    }
    const rest = s.slice(i);
    // Mixed number such as 6 1/2 (with an optional inch mark).
    const mixed = /^(\d+(?:\.\d+)?)\s+(\d+)\/(\d+)\s*("?)/.exec(rest);
    if (mixed && /^\d/.test(rest)) {
      out.push({ t: 'num', v: parseFloat(mixed[1]) + parseInt(mixed[2], 10) / parseInt(mixed[3], 10) });
      i += mixed[0].length;
      continue;
    }
    const m = num.exec(rest);
    if (m) {
      let v = parseFloat(m[0]);
      i += m[0].length;
      // Feet: 2' 5", 3' 6 1/2, 1'3 1/2"
      if (s[i] === "'") {
        i++;
        v *= 12;
        const inch = /^\s*(\d+(?:\.\d+)?)(?:\s+(\d+)\/(\d+))?(?:\/(\d+))?\s*"?/.exec(s.slice(i));
        if (inch && inch[0].trim()) {
          let inches = parseFloat(inch[1]);
          if (inch[2]) inches += parseInt(inch[2], 10) / parseInt(inch[3], 10);
          else if (inch[4]) inches /= parseInt(inch[4], 10);
          v += inches;
          i += inch[0].length;
        }
      } else if (s[i] === '"') i++;
      out.push({ t: 'num', v });
      continue;
    }
    if (/[a-z]/i.test(c)) {
      const id = /^[a-z]+/i.exec(rest)![0];
      out.push({ t: 'id', v: id.toLowerCase() });
      i += id.length;
      continue;
    }
    if (rest.startsWith('**')) {
      out.push({ t: 'op', v: '^' });
      i += 2;
      continue;
    }
    if ('+-*/^()'.includes(c)) {
      out.push({ t: 'op', v: c });
      i++;
      continue;
    }
    throw new EntryError(`Unexpected "${c}"`);
  }
  return out;
}

function evaluate(toks: Tok[]): number {
  let i = 0;
  const peek = () => toks[i];
  const isOp = (v: string) => {
    const t = toks[i];
    return t && t.t === 'op' && t.v === v;
  };
  const expr = (): number => {
    let v = term();
    while (isOp('+') || isOp('-')) {
      const op = (toks[i++] as { v: string }).v;
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  const term = (): number => {
    let v = power();
    while (isOp('*') || isOp('/')) {
      const op = (toks[i++] as { v: string }).v;
      const r = power();
      v = op === '*' ? v * r : v / r;
    }
    return v;
  };
  const power = (): number => {
    const b = unary();
    if (isOp('^')) {
      i++;
      return Math.pow(b, power());
    }
    return b;
  };
  const unary = (): number => {
    if (isOp('-')) {
      i++;
      return -unary();
    }
    if (isOp('+')) {
      i++;
      return unary();
    }
    return primary();
  };
  const primary = (): number => {
    const t = peek();
    if (!t) throw new EntryError('Missing a number');
    if (t.t === 'num') {
      i++;
      return t.v;
    }
    if (t.t === 'op' && t.v === '(') {
      i++;
      const v = expr();
      if (!isOp(')')) throw new EntryError('Missing )');
      i++;
      return v;
    }
    if (t.t === 'id') {
      i++;
      if (t.v === 'pi') return Math.PI;
      const f = FUNCS[t.v];
      if (!f) throw new EntryError(`Unknown function ${t.v}`);
      return f(primary());
    }
    throw new EntryError(`Unexpected "${t.v}"`);
  };
  const v = expr();
  if (i < toks.length) throw new EntryError('Extra input');
  return v;
}

/** Evaluate one number (an expression, feet and inches, a fraction). */
export function evaluateNumber(src: string, decimalComma = false): number {
  const v = evaluate(tokenize(src, decimalComma));
  if (!Number.isFinite(v)) throw new EntryError('Not a number');
  return Math.max(-ENTRY_LIMIT, Math.min(ENTRY_LIMIT, v));
}

/**
 * Split the Data Entry Line into numbers: "X,Y" gives two, a single
 * expression gives one. The list separator is a comma, or a semicolon when the
 * decimal separator is a comma.
 */
export function parseEntry(src: string, decimalComma = false): number[] {
  const sep = decimalComma ? ';' : ',';
  const parts = src.split(sep);
  if (parts.some((p) => !p.trim())) throw new EntryError('Missing a number');
  return parts.map((p) => evaluateNumber(p, decimalComma));
}
