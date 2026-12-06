/**
 * Run-time support for compiled macros: BASIC values and their conversions,
 * operators, arrays, records and the language's built-in functions.
 */
import { BasicError } from './parser';

// ------------------------------------------------------------------ values

/** A date: days since 30 December 1899, as Visual Basic stores them. */
export class BDate {
  constructor(public v: number) {}
  static fromJs(d: Date): BDate {
    const base = Date.UTC(1899, 11, 30);
    const local = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
    return new BDate((local - base) / 86400000);
  }
  toJs(): Date {
    const ms = Date.UTC(1899, 11, 30) + Math.round(this.v * 86400000);
    const u = new Date(ms);
    return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), u.getUTCHours(), u.getUTCMinutes(), u.getUTCSeconds());
  }
}

/** A BASIC array: any number of dimensions, each with its own lower bound. */
export class BArr {
  constructor(
    public type: string,
    public lb: number[],
    public ub: number[],
    public data: unknown[],
    public typeInfo?: RecordType,
  ) {}
  get size(): number {
    return this.data.length;
  }
  flat(idx: number[]): number {
    if (idx.length !== this.lb.length) throw new BasicError(idx.length ? 'Wrong number of dimensions' : 'Subscript out of range');
    let f = 0;
    let mul = 1;
    for (let d = 0; d < idx.length; d++) {
      const i = bround(idx[d]);
      if (i < this.lb[d] || i > this.ub[d]) throw new BasicError('Subscript out of range');
      f += (i - this.lb[d]) * mul;
      mul *= this.ub[d] - this.lb[d] + 1;
    }
    return f;
  }
}

/** A record: a user-defined Type or a dialog record. Field names are stored in lower case. */
export interface RecordType {
  name: string;
  fields: { name: string; type: string; bounds?: [number, number][]; len?: number; typeInfo?: RecordType }[];
  /** For a Begin Dialog template: its size, title and controls. */
  dialog?: { args: unknown[]; func?: string; controls: { kind: string; args: unknown[]; field?: string }[] };
}

export type Rec = { $type: RecordType; [field: string]: unknown };

export interface Ref {
  get(): unknown;
  set(v: unknown): void;
  /** For an array element: the array and the element's position, so a function can fill a run of elements. */
  arr?: BArr;
  flat?: number;
}

export function bround(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

export function err(msg: string): never {
  throw new BasicError(msg);
}

// ------------------------------------------------------------------ conversions

export function isNumericStr(s: string): boolean {
  const t = s.trim();
  return t !== '' && (/^[+-]?(\d+\.?\d*|\.\d+)([eEdD][+-]?\d+)?$/.test(t) || /^&[hH][0-9a-fA-F]+&?$/.test(t) || /^&[oO][0-7]+&?$/.test(t));
}

function parseNum(s: string): number {
  const t = s.trim();
  if (/^&[hH]/.test(t)) return parseInt(t.slice(2), 16);
  if (/^&[oO]/.test(t)) return parseInt(t.slice(2), 8);
  return parseFloat(t.replace(/[dD]/, 'e'));
}

export function toNum(v: unknown): number {
  switch (typeof v) {
    case 'number':
      return v;
    case 'boolean':
      return v ? -1 : 0;
    case 'undefined':
      return 0;
    case 'string': {
      if (isNumericStr(v)) return parseNum(v);
      const l = v.trim().toLowerCase();
      if (l === '') return 0;
      if (l === 'true') return -1;
      if (l === 'false') return 0;
      return err(`Type mismatch: "${v}" is not a number`);
    }
  }
  if (v === null) return 0;
  if (v instanceof BDate) return v.v;
  return err('Type mismatch');
}

export function numStr(n: number): string {
  if (!Number.isFinite(n)) return n > 0 ? '1.#INF' : n < 0 ? '-1.#INF' : '-1.#IND';
  if (n === 0) return '0';
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const a = Math.abs(n);
  if (a >= 1e15 || a < 1e-4) {
    const [m, e] = n.toExponential(14).split('e');
    const mant = m.replace(/\.?0+$/, '');
    const ex = parseInt(e, 10);
    return `${mant}E${ex < 0 ? '-' : '+'}${String(Math.abs(ex)).padStart(2, '0')}`;
  }
  return String(Number(n.toPrecision(15)));
}

export function toStr(v: unknown): string {
  switch (typeof v) {
    case 'string':
      return v;
    case 'number':
      return numStr(v);
    case 'boolean':
      return v ? 'True' : 'False';
    case 'undefined':
      return '';
  }
  if (v === null) return '';
  if (v instanceof BDate) return dateStr(v);
  if (v instanceof BArr) return err('Type mismatch: an array cannot be used as text');
  return err('Type mismatch');
}

export function toBool(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (v === undefined || v === null) return false;
  if (typeof v === 'string') {
    const l = v.trim().toLowerCase();
    if (l === 'true') return true;
    if (l === 'false' || l === '') return false;
    return toNum(v) !== 0;
  }
  if (v instanceof BDate) return v.v !== 0;
  return true;
}

export function toDate(v: unknown): BDate {
  if (v instanceof BDate) return v;
  if (typeof v === 'string' && !isNumericStr(v)) {
    const d = parseDate(v);
    if (!d) err(`Type mismatch: "${v}" is not a date`);
    return d;
  }
  return new BDate(toNum(v));
}

function parseDate(s: string): BDate | null {
  const t = s.trim();
  let m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?$/i.exec(t);
  if (m) {
    let y = parseInt(m[3], 10);
    if (y < 100) y += y < 30 ? 2000 : 1900;
    let hh = m[4] ? parseInt(m[4], 10) : 0;
    if (m[7]?.toLowerCase() === 'pm' && hh < 12) hh += 12;
    if (m[7]?.toLowerCase() === 'am' && hh === 12) hh = 0;
    return BDate.fromJs(new Date(y, parseInt(m[1], 10) - 1, parseInt(m[2], 10), hh, m[5] ? parseInt(m[5], 10) : 0, m[6] ? parseInt(m[6], 10) : 0));
  }
  m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(t);
  if (m) {
    let hh = parseInt(m[1], 10);
    if (m[4]?.toLowerCase() === 'pm' && hh < 12) hh += 12;
    if (m[4]?.toLowerCase() === 'am' && hh === 12) hh = 0;
    return new BDate((hh * 3600 + parseInt(m[2], 10) * 60 + (m[3] ? parseInt(m[3], 10) : 0)) / 86400);
  }
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : BDate.fromJs(d);
}

function dateStr(d: BDate): string {
  const j = d.toJs();
  const datePart = `${j.getMonth() + 1}/${j.getDate()}/${j.getFullYear()}`;
  const frac = d.v - Math.floor(d.v);
  if (Math.abs(frac) < 1e-9) return datePart;
  const h = j.getHours();
  const time = `${h % 12 || 12}:${String(j.getMinutes()).padStart(2, '0')}:${String(j.getSeconds()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  return Math.floor(d.v) === 0 ? time : `${datePart} ${time}`;
}

/** Convert a value for storage in a variable of a declared type. */
export function coerce(type: string, v: unknown, len?: number): unknown {
  switch (type) {
    case 'integer': {
      const n = bround(toNum(v));
      if (n < -32768 || n > 32767) err('Overflow');
      return n;
    }
    case 'long': {
      const n = bround(toNum(v));
      if (n < -2147483648 || n > 2147483647) err('Overflow');
      return n;
    }
    case 'byte': {
      const n = bround(toNum(v));
      if (n < 0 || n > 255) err('Overflow');
      return n;
    }
    case 'single':
      return Math.fround(toNum(v));
    case 'double':
      return toNum(v);
    case 'currency':
      return Math.round(toNum(v) * 10000) / 10000;
    case 'string': {
      const s = toStr(v);
      return len ? s.slice(0, len).padEnd(len, ' ') : s;
    }
    case 'boolean':
      return toBool(v);
    case 'date':
      return toDate(v);
    default:
      return v;
  }
}

export function defaultValue(type: string, typeInfo?: RecordType, len?: number): unknown {
  switch (type) {
    case 'integer':
    case 'long':
    case 'byte':
    case 'single':
    case 'double':
    case 'currency':
      return 0;
    case 'string':
      return len ? ' '.repeat(len) : '';
    case 'boolean':
      return false;
    case 'date':
      return new BDate(0);
    case 'object':
      return null;
    case 'variant':
    case '':
      return undefined;
  }
  if (typeInfo) return newRecord(typeInfo);
  return undefined;
}

// ------------------------------------------------------------------ operators

const isStr = (v: unknown): v is string => typeof v === 'string';

export function add(a: unknown, b: unknown): unknown {
  if (typeof a === 'number' && typeof b === 'number') return a + b;
  if (isStr(a) && isStr(b)) return a + b;
  if ((isStr(a) && (b === undefined || b === null)) || (isStr(b) && (a === undefined || a === null))) return toStr(a) + toStr(b);
  if ((isStr(a) && !isNumericStr(a)) || (isStr(b) && !isNumericStr(b))) return toStr(a) + toStr(b);
  if (a instanceof BDate || b instanceof BDate) return new BDate(toNum(a) + toNum(b));
  return toNum(a) + toNum(b);
}
export const sub = (a: unknown, b: unknown) => (a instanceof BDate && !(b instanceof BDate) ? new BDate(toNum(a) - toNum(b)) : toNum(a) - toNum(b));
export const mul = (a: unknown, b: unknown) => toNum(a) * toNum(b);
export function div(a: unknown, b: unknown): number {
  const d = toNum(b);
  if (d === 0) err('Division by zero');
  return toNum(a) / d;
}
export function idiv(a: unknown, b: unknown): number {
  const d = bround(toNum(b));
  if (d === 0) err('Division by zero');
  return Math.trunc(bround(toNum(a)) / d);
}
export function mod(a: unknown, b: unknown): number {
  const d = bround(toNum(b));
  if (d === 0) err('Division by zero');
  return bround(toNum(a)) % d;
}
export const pow = (a: unknown, b: unknown) => Math.pow(toNum(a), toNum(b));
export const neg = (a: unknown) => -toNum(a);
export const cat = (a: unknown, b: unknown) => toStr(a) + toStr(b);

let textCompare = false;
export function setTextCompare(on: boolean): void {
  textCompare = on;
}

export function cmp(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0;
  if (isStr(a) && isStr(b)) {
    const x = textCompare ? a.toLowerCase() : a;
    const y = textCompare ? b.toLowerCase() : b;
    return x < y ? -1 : x > y ? 1 : 0;
  }
  if ((isStr(a) && !isNumericStr(a) && a !== '') || (isStr(b) && !isNumericStr(b) && b !== '')) {
    // A number compares less than any text.
    if (!isStr(a) && a !== undefined) return -1;
    if (!isStr(b) && b !== undefined) return 1;
    const x = toStr(a);
    const y = toStr(b);
    return x < y ? -1 : x > y ? 1 : 0;
  }
  const x = toNum(a);
  const y = toNum(b);
  return x < y ? -1 : x > y ? 1 : 0;
}
export const eq = (a: unknown, b: unknown) => cmp(a, b) === 0;
export const ne = (a: unknown, b: unknown) => cmp(a, b) !== 0;
export const lt = (a: unknown, b: unknown) => cmp(a, b) < 0;
export const gt = (a: unknown, b: unknown) => cmp(a, b) > 0;
export const le = (a: unknown, b: unknown) => cmp(a, b) <= 0;
export const ge = (a: unknown, b: unknown) => cmp(a, b) >= 0;

const asInt = (v: unknown) => (typeof v === 'boolean' ? (v ? -1 : 0) : bround(toNum(v)) | 0);
export const and = (a: unknown, b: unknown) => (typeof a === 'boolean' && typeof b === 'boolean' ? a && b : asInt(a) & asInt(b));
export const or = (a: unknown, b: unknown) => (typeof a === 'boolean' && typeof b === 'boolean' ? a || b : asInt(a) | asInt(b));
export const xor = (a: unknown, b: unknown) => (typeof a === 'boolean' && typeof b === 'boolean' ? a !== b : asInt(a) ^ asInt(b));
export const eqv = (a: unknown, b: unknown) => (typeof a === 'boolean' && typeof b === 'boolean' ? a === b : ~(asInt(a) ^ asInt(b)));
export const imp = (a: unknown, b: unknown) => (typeof a === 'boolean' && typeof b === 'boolean' ? !a || b : ~asInt(a) | asInt(b));
export const not = (a: unknown) => (typeof a === 'boolean' ? !a : ~asInt(a));
export const is = (a: unknown, b: unknown) => a === b;

export function like(s: unknown, p: unknown): boolean {
  const pat = toStr(p);
  let re = '';
  for (let i = 0; i < pat.length; i++) {
    const c = pat[i];
    if (c === '?') re += '.';
    else if (c === '*') re += '.*';
    else if (c === '#') re += '\\d';
    else if (c === '[') {
      const end = pat.indexOf(']', i);
      if (end < 0) err('Bad pattern');
      let set = pat.slice(i + 1, end);
      if (set.startsWith('!')) set = '^' + set.slice(1);
      re += `[${set.replace(/\\/g, '\\\\')}]`;
      i = end;
    } else re += c.replace(/[.+^${}()|\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, textCompare ? 'is' : 's').test(toStr(s));
}

// ------------------------------------------------------------------ arrays and records

export function newArr(type: string, bounds: [number, number][], typeInfo?: RecordType, len?: number): BArr {
  const lb = bounds.map((b) => bround(b[0]));
  const ub = bounds.map((b) => bround(b[1]));
  let n = 1;
  for (let d = 0; d < lb.length; d++) {
    if (ub[d] < lb[d]) err('Subscript out of range');
    n *= ub[d] - lb[d] + 1;
  }
  if (n > 50_000_000) err('Out of memory');
  const data = new Array(n);
  for (let i = 0; i < n; i++) data[i] = defaultValue(type, typeInfo, len);
  return new BArr(type, lb, ub, data, typeInfo);
}

export function redim(arr: BArr | undefined, type: string, bounds: [number, number][], preserve: boolean, typeInfo?: RecordType): BArr {
  const fresh = newArr(arr?.type ?? type, bounds, arr?.typeInfo ?? typeInfo);
  if (!arr) return fresh;
  if (preserve && arr.lb.length) {
    if (fresh.lb.length !== arr.lb.length) err('Wrong number of dimensions');
    // Copy the elements that exist in both shapes.
    const walk = (d: number, idx: number[]) => {
      if (d < 0) {
        const ok = idx.every((v, k) => v >= fresh.lb[k] && v <= fresh.ub[k]);
        if (ok) fresh.data[fresh.flat(idx)] = arr.data[arr.flat(idx)];
        return;
      }
      for (let i = arr.lb[d]; i <= arr.ub[d]; i++) {
        idx[d] = i;
        walk(d - 1, idx);
      }
    };
    walk(arr.lb.length - 1, new Array(arr.lb.length));
  }
  // Change the array in place, so references to it see the new shape.
  arr.lb = fresh.lb;
  arr.ub = fresh.ub;
  arr.data = fresh.data;
  return arr;
}

export function erase(arr: unknown): void {
  if (!(arr instanceof BArr)) return;
  for (let i = 0; i < arr.data.length; i++) arr.data[i] = defaultValue(arr.type, arr.typeInfo);
}

export function idx(a: unknown, ix: unknown[]): unknown {
  if (a instanceof BArr) return a.data[a.flat(ix.map(toNum))];
  if (typeof a === 'string') err('Type mismatch: text is not an array');
  return err(a === undefined ? 'Subscript out of range (the array has no elements)' : 'Type mismatch: not an array');
}

export function aset(a: unknown, ix: unknown[], v: unknown): void {
  if (!(a instanceof BArr)) err(a === undefined ? 'Subscript out of range (the array has no elements)' : 'Type mismatch: not an array');
  a.data[a.flat(ix.map(toNum))] = a.typeInfo ? v : coerce(a.type, v);
}

export function eref(a: unknown, ix: unknown[]): Ref {
  if (!(a instanceof BArr)) err(a === undefined ? 'Subscript out of range (the array has no elements)' : 'Type mismatch: not an array');
  const f = a.flat(ix.map(toNum));
  return {
    get: () => a.data[f],
    set: (v) => {
      a.data[f] = a.typeInfo ? v : coerce(a.type, v);
    },
    arr: a,
    flat: f,
  };
}

export const tmp = (v: unknown): Ref => ({ get: () => v, set: () => undefined });

export function newRecord(t: RecordType): Rec {
  const r: Rec = { $type: t };
  for (const f of t.fields) {
    r[f.name] = f.bounds ? newArr(f.type, f.bounds, f.typeInfo, f.len) : defaultValue(f.type, f.typeInfo, f.len);
  }
  return r;
}

function fieldOf(o: unknown, name: string): { r: Rec; f: RecordType['fields'][number] | undefined } {
  if (!o || typeof o !== 'object' || !('$type' in (o as object))) err(o === null || o === undefined ? 'Object variable not set' : `'.${name}' is not a field of this value`);
  const r = o as Rec;
  const f = r.$type.fields.find((x) => x.name === name);
  if (!f && !(name in r)) err(`'${name}' is not a field of ${r.$type.name}`);
  return { r, f };
}

export function mget(o: unknown, name: string): unknown {
  if (o instanceof ErrObject) return o.get(name);
  return fieldOf(o, name).r[name];
}

export function mset(o: unknown, name: string, v: unknown): void {
  if (o instanceof ErrObject) return o.set(name, v);
  const { r, f } = fieldOf(o, name);
  r[name] = f && !f.typeInfo && !f.bounds ? coerce(f.type, v, f.len) : v;
}

export function mref(o: unknown, name: string): Ref {
  return { get: () => mget(o, name), set: (v) => mset(o, name, v) };
}

export function* iter(c: unknown): Generator<unknown> {
  if (c instanceof BArr) {
    yield* c.data;
    return;
  }
  err('For Each needs an array');
}

// ------------------------------------------------------------------ Err

export class ErrObject {
  number = 0;
  description = '';
  source = '';
  line = 0;
  get(name: string): unknown {
    if (name === 'number') return this.number;
    if (name === 'description') return this.description;
    if (name === 'source') return this.source;
    if (name === 'erl') return this.line;
    err(`Err has no property ${name}`);
  }
  set(name: string, v: unknown): void {
    if (name === 'number') this.number = toNum(v);
    else if (name === 'description') this.description = toStr(v);
    else if (name === 'source') this.source = toStr(v);
    else err(`Err has no property ${name}`);
  }
  clear(): void {
    this.number = 0;
    this.description = '';
  }
  from(e: unknown, line: number): void {
    if (e instanceof RaisedError) {
      this.number = e.number;
      this.description = e.description;
    } else {
      const m = e instanceof Error ? e.message.replace(/^Line \d+: /, '') : String(e);
      this.number = ERROR_NUMBERS.find(([re]) => re.test(m))?.[1] ?? 5;
      this.description = m;
    }
    this.line = line;
  }
}

export class RaisedError extends BasicError {
  constructor(
    public number: number,
    public description: string,
  ) {
    super(description || `Error ${number}`);
  }
}

const ERROR_NUMBERS: [RegExp, number][] = [
  [/^Overflow/, 6],
  [/^Out of memory/, 7],
  [/^Subscript out of range/, 9],
  [/^Division by zero/, 11],
  [/^Type mismatch/, 13],
  [/^Object variable not set/, 91],
  [/^File not found/, 53],
  [/^Bad file/, 52],
  [/^Input past end of file/, 62],
];

// ------------------------------------------------------------------ Format

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function format(v: unknown, fmt?: unknown): string {
  if (fmt === undefined || toStr(fmt) === '') {
    return toStr(v);
  }
  const f = toStr(fmt);
  const named = f.toLowerCase();
  if (v instanceof BDate || /^(general date|long date|medium date|short date|long time|medium time|short time)$/.test(named) || (/[ymdhns]/i.test(f) && !/[0#]/.test(f) && !(typeof v === 'number'))) {
    return formatDate(toDate(v), f);
  }
  const n = toNum(v);
  switch (named) {
    case 'general number':
      return numStr(n);
    case 'currency':
      return (n < 0 ? '-$' : '$') + groupDigits(Math.abs(n).toFixed(2));
    case 'fixed':
      return n.toFixed(2);
    case 'standard':
      return (n < 0 ? '-' : '') + groupDigits(Math.abs(n).toFixed(2));
    case 'percent':
      return (n * 100).toFixed(2) + '%';
    case 'scientific':
      return sci(n, 2, true);
    case 'yes/no':
      return n ? 'Yes' : 'No';
    case 'true/false':
      return n ? 'True' : 'False';
    case 'on/off':
      return n ? 'On' : 'Off';
  }
  // Sections: positive;negative;zero
  const parts = splitSections(f);
  if (parts.length > 1) {
    if (n < 0 && parts[1] !== undefined) return formatNum(-n, parts[1]);
    if (n === 0 && parts[2] !== undefined) return formatNum(0, parts[2]);
  }
  return (n < 0 ? '-' : '') + formatNum(Math.abs(n), parts[0]);
}

function splitSections(f: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (const c of f) {
    if (c === '"') q = !q;
    if (c === ';' && !q) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

function groupDigits(s: string): string {
  const [i, d] = s.split('.');
  const g = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return d !== undefined ? `${g}.${d}` : g;
}

function sci(n: number, digits: number, upper: boolean): string {
  const [m, e] = n.toExponential(digits).split('e');
  const ex = parseInt(e, 10);
  return `${m}${upper ? 'E' : 'e'}${ex < 0 ? '-' : '+'}${String(Math.abs(ex)).padStart(2, '0')}`;
}

function formatNum(n: number, f: string): string {
  // Literal text: quoted strings and backslash escapes.
  let pct = false;
  let pattern = '';
  const lits: { at: number; s: string }[] = [];
  for (let i = 0; i < f.length; i++) {
    const c = f[i];
    if (c === '"') {
      const end = f.indexOf('"', i + 1);
      lits.push({ at: pattern.length, s: f.slice(i + 1, end < 0 ? f.length : end) });
      i = end < 0 ? f.length : end;
    } else if (c === '\\') {
      lits.push({ at: pattern.length, s: f[i + 1] ?? '' });
      i++;
    } else if (c === '%') {
      pct = true;
      pattern += '%';
    } else pattern += c;
  }
  if (pct) n *= 100;
  const em = /[eE][+-]/.exec(pattern);
  let body: string;
  if (em) {
    const mant = pattern.slice(0, em.index);
    const dec = (mant.split('.')[1] ?? '').replace(/[^0#]/g, '').length;
    const expDigits = pattern.slice(em.index + 2).replace(/[^0#]/g, '').length || 1;
    const [m, e] = n.toExponential(dec).split('e');
    const ex = parseInt(e, 10);
    body = `${m}${em[0][0]}${ex < 0 ? '-' : em[0][1] === '+' ? '+' : ''}${String(Math.abs(ex)).padStart(expDigits, '0')}`;
  } else {
    const dot = pattern.indexOf('.');
    const intPat = dot < 0 ? pattern : pattern.slice(0, dot);
    const decPat = dot < 0 ? '' : pattern.slice(dot + 1);
    const decAll = decPat.replace(/[^0#]/g, '');
    const decMin = (decAll.match(/0/g) ?? []).length;
    let s = n.toFixed(decAll.length);
    let [ip, dp = ''] = s.split('.');
    // Optional decimal places (#) drop trailing zeros.
    while (dp.length > decMin && dp.endsWith('0')) dp = dp.slice(0, -1);
    const minInt = (intPat.match(/0/g) ?? []).length;
    if (ip === '0' && minInt === 0) ip = '';
    ip = ip.padStart(minInt, '0');
    if (intPat.includes(',')) ip = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    s = ip + (dot >= 0 && (dp.length || decPat.includes('0')) ? '.' + dp : dot >= 0 && decAll.length === 0 ? '.' : '');
    // Text around the digits.
    const pre = intPat.replace(/[0#,]/g, '').replace(/%/g, '');
    const post = decPat.replace(/[0#]/g, '').replace(/%/g, '');
    body = pre + s + post + (pct ? '%' : '');
  }
  if (lits.length) {
    // Put literal text where it sat in the pattern: before or after the number.
    const before = lits.filter((l) => l.at === 0).map((l) => l.s).join('');
    const after = lits.filter((l) => l.at > 0).map((l) => l.s).join('');
    body = before + body + after;
  }
  return body;
}

function formatDate(d: BDate, f: string): string {
  const j = d.toJs();
  const named = f.toLowerCase();
  if (named === 'general date') return dateStr(d);
  if (named === 'short date') return `${j.getMonth() + 1}/${j.getDate()}/${j.getFullYear()}`;
  if (named === 'long date') return `${DAYS[j.getDay()]}, ${MONTHS[j.getMonth()]} ${j.getDate()}, ${j.getFullYear()}`;
  if (named === 'medium date') return `${j.getDate()}-${MONTHS[j.getMonth()].slice(0, 3)}-${String(j.getFullYear()).slice(2)}`;
  if (named === 'long time' || named === 'medium time' || named === 'short time') {
    const h = j.getHours();
    if (named === 'short time') return `${String(h).padStart(2, '0')}:${String(j.getMinutes()).padStart(2, '0')}`;
    return `${h % 12 || 12}:${String(j.getMinutes()).padStart(2, '0')}${named === 'long time' ? ':' + String(j.getSeconds()).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`;
  }
  const ampm = /am\/pm|a\/p/i.test(f);
  return f.replace(/yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|nn|n|ss|s|am\/pm|a\/p/gi, (tok, off: number) => {
    const t = tok.toLowerCase();
    const h = j.getHours();
    // 'm' after an hour means minutes.
    const prev = f.slice(0, off).toLowerCase();
    const minute = (t === 'mm' || t === 'm') && /h+[^a-z]*$/.test(prev);
    switch (t) {
      case 'yyyy':
        return String(j.getFullYear());
      case 'yy':
        return String(j.getFullYear()).slice(2);
      case 'mmmm':
        return MONTHS[j.getMonth()];
      case 'mmm':
        return MONTHS[j.getMonth()].slice(0, 3);
      case 'mm':
        return minute ? String(j.getMinutes()).padStart(2, '0') : String(j.getMonth() + 1).padStart(2, '0');
      case 'm':
        return minute ? String(j.getMinutes()) : String(j.getMonth() + 1);
      case 'dddd':
        return DAYS[j.getDay()];
      case 'ddd':
        return DAYS[j.getDay()].slice(0, 3);
      case 'dd':
        return String(j.getDate()).padStart(2, '0');
      case 'd':
        return String(j.getDate());
      case 'hh':
        return String(ampm ? h % 12 || 12 : h).padStart(2, '0');
      case 'h':
        return String(ampm ? h % 12 || 12 : h);
      case 'nn':
        return String(j.getMinutes()).padStart(2, '0');
      case 'n':
        return String(j.getMinutes());
      case 'ss':
        return String(j.getSeconds()).padStart(2, '0');
      case 's':
        return String(j.getSeconds());
      case 'am/pm':
        return h < 12 ? (tok[0] === 'A' ? 'AM' : 'am') : tok[0] === 'A' ? 'PM' : 'pm';
      case 'a/p':
        return h < 12 ? 'a' : 'p';
    }
    return tok;
  });
}

// ------------------------------------------------------------------ built-in functions

let rndSeed = 0x2545f491;
let lastRnd = 0;
function rnd(n?: unknown): number {
  const x = n === undefined ? 1 : toNum(n);
  if (x === 0) return lastRnd;
  if (x < 0) rndSeed = Math.floor(Math.abs(x) * 1e6) | 1;
  // xorshift32: repeatable after Randomize with a seed.
  rndSeed ^= rndSeed << 13;
  rndSeed ^= rndSeed >>> 17;
  rndSeed ^= rndSeed << 5;
  lastRnd = (rndSeed >>> 0) / 4294967296;
  return lastRnd;
}

const opt = (v: unknown, d: unknown) => (v === undefined ? d : v);
const int = (v: unknown) => bround(toNum(v));

function instr(a: unknown, b: unknown, c?: unknown, d?: unknown): number {
  // InStr([start,] string1, string2 [, compare])
  let start = 1;
  let s1: string;
  let s2: string;
  let textMode = textCompare;
  if (c === undefined) {
    s1 = toStr(a);
    s2 = toStr(b);
  } else {
    start = int(a);
    s1 = toStr(b);
    s2 = toStr(c);
    if (d !== undefined) textMode = int(d) === 1;
  }
  if (start < 1) err('Invalid procedure call: InStr start must be 1 or more');
  if (textMode) {
    s1 = s1.toLowerCase();
    s2 = s2.toLowerCase();
  }
  if (s2 === '') return start <= s1.length + 1 ? start : 0;
  return s1.indexOf(s2, start - 1) + 1;
}

export const BUILTINS: Record<string, (...a: unknown[]) => unknown> = {
  abs: (x) => Math.abs(toNum(x)),
  asc: (s) => {
    const t = toStr(s);
    if (!t) err('Invalid procedure call: Asc of empty text');
    return t.charCodeAt(0);
  },
  atn: (x) => Math.atan(toNum(x)),
  cbool: (x) => toBool(x),
  cdate: (x) => toDate(x),
  cvdate: (x) => toDate(x),
  cdbl: (x) => toNum(x),
  cint: (x) => coerce('integer', x),
  clng: (x) => coerce('long', x),
  csng: (x) => coerce('single', x),
  cstr: (x) => toStr(x),
  cvar: (x) => x,
  ccur: (x) => coerce('currency', x),
  cbyte: (x) => coerce('byte', x),
  chr: (x) => String.fromCharCode(int(x)),
  cos: (x) => Math.cos(toNum(x)),
  date: () => new BDate(Math.floor(BDate.fromJs(new Date()).v)),
  dateserial: (y, m, d) => BDate.fromJs(new Date(int(y), int(m) - 1, int(d))),
  datevalue: (s) => new BDate(Math.floor(toDate(s).v)),
  timeserial: (h, m, s) => new BDate((int(h) * 3600 + int(m) * 60 + int(s)) / 86400),
  timevalue: (s) => {
    const d = toDate(s);
    return new BDate(d.v - Math.floor(d.v));
  },
  day: (d) => toDate(d).toJs().getDate(),
  month: (d) => toDate(d).toJs().getMonth() + 1,
  year: (d) => toDate(d).toJs().getFullYear(),
  weekday: (d) => toDate(d).toJs().getDay() + 1,
  hour: (d) => toDate(d).toJs().getHours(),
  minute: (d) => toDate(d).toJs().getMinutes(),
  second: (d) => toDate(d).toJs().getSeconds(),
  now: () => BDate.fromJs(new Date()),
  time: () => {
    const d = BDate.fromJs(new Date());
    return new BDate(d.v - Math.floor(d.v));
  },
  timer: () => {
    const d = new Date();
    return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000;
  },
  exp: (x) => Math.exp(toNum(x)),
  fix: (x) => Math.trunc(toNum(x)),
  int: (x) => Math.floor(toNum(x)),
  format: (v, f) => format(v, f),
  hex: (x) => (int(x) >>> 0).toString(16).toUpperCase().replace(/^F{4}(?=[0-9A-F]{4}$)/, (m) => (int(x) < 0 && int(x) >= -32768 ? '' : m)),
  oct: (x) => (int(x) >>> 0).toString(8),
  instr,
  instrrev: (s, f, start, _c) => {
    const t = toStr(s);
    const st = start === undefined || int(start) === -1 ? t.length : int(start);
    return t.lastIndexOf(toStr(f), st - 1) + 1;
  },
  isarray: (v) => v instanceof BArr,
  isdate: (v) => v instanceof BDate || (typeof v === 'string' && parseDate(v) !== null),
  isempty: (v) => v === undefined,
  isnull: (v) => v === null,
  isnumeric: (v) => typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && isNumericStr(v)),
  isobject: (v) => v === null || (typeof v === 'object' && !(v instanceof BArr) && !(v instanceof BDate)),
  isnothing: (v) => v === null,
  lbound: (a, d) => {
    if (!(a instanceof BArr)) err('Type mismatch: LBound needs an array');
    return a.lb[int(opt(d, 1)) - 1] ?? err('Subscript out of range');
  },
  ubound: (a, d) => {
    if (!(a instanceof BArr)) err('Type mismatch: UBound needs an array');
    return a.ub[int(opt(d, 1)) - 1] ?? err('Subscript out of range');
  },
  lcase: (s) => toStr(s).toLowerCase(),
  ucase: (s) => toStr(s).toUpperCase(),
  left: (s, n) => toStr(s).slice(0, Math.max(0, int(n))),
  right: (s, n) => {
    const t = toStr(s);
    const k = Math.max(0, int(n));
    return k ? t.slice(-k) : '';
  },
  mid: (s, start, n) => {
    const t = toStr(s);
    const st = int(start);
    if (st < 1) err('Invalid procedure call: Mid start must be 1 or more');
    return n === undefined ? t.slice(st - 1) : t.substr(st - 1, Math.max(0, int(n)));
  },
  len: (s) => (s instanceof BArr ? err('Type mismatch') : toStr(s).length),
  log: (x) => {
    const v = toNum(x);
    if (v <= 0) err('Invalid procedure call: Log of a number that is not positive');
    return Math.log(v);
  },
  ltrim: (s) => toStr(s).replace(/^ +/, ''),
  rtrim: (s) => toStr(s).replace(/ +$/, ''),
  trim: (s) => toStr(s).replace(/^ +| +$/g, ''),
  rnd,
  sgn: (x) => Math.sign(toNum(x)),
  sin: (x) => Math.sin(toNum(x)),
  space: (n) => ' '.repeat(Math.max(0, int(n))),
  sqr: (x) => {
    const v = toNum(x);
    if (v < 0) err('Invalid procedure call: Sqr of a negative number');
    return Math.sqrt(v);
  },
  str: (x) => {
    const n = toNum(x);
    return n >= 0 ? ' ' + numStr(n) : numStr(n);
  },
  strcomp: (a, b, c) => {
    const tm = c !== undefined ? int(c) === 1 : textCompare;
    const x = tm ? toStr(a).toLowerCase() : toStr(a);
    const y = tm ? toStr(b).toLowerCase() : toStr(b);
    return x < y ? -1 : x > y ? 1 : 0;
  },
  string: (n, c) => (typeof c === 'number' ? String.fromCharCode(c) : toStr(c).charAt(0)).repeat(Math.max(0, int(n))),
  strreverse: (s) => [...toStr(s)].reverse().join(''),
  tan: (x) => Math.tan(toNum(x)),
  val: (s) => {
    const t = toStr(s).replace(/[ \t]/g, '');
    const m = /^[+-]?(\d+\.?\d*|\.\d+)([eEdD][+-]?\d+)?/.exec(t);
    if (/^&[hH][0-9a-fA-F]+/.test(t)) return parseInt(t.slice(2), 16);
    return m ? parseFloat(m[0].replace(/[dD]/, 'e')) : 0;
  },
  round: (x, d) => {
    const k = Math.pow(10, int(opt(d, 0)));
    return bround(toNum(x) * k) / k;
  },
  choose: (i, ...xs) => xs[int(i) - 1],
  iif: (c, a, b) => (toBool(c) ? a : b),
  replace: (s, f, r, start, count) => {
    let t = toStr(s).slice(int(opt(start, 1)) - 1);
    const find = toStr(f);
    if (!find) return t;
    let n = count === undefined ? -1 : int(count);
    let out = '';
    let i = 0;
    for (;;) {
      const j = n === 0 ? -1 : t.indexOf(find, i);
      if (j < 0) break;
      out += t.slice(i, j) + toStr(r);
      i = j + find.length;
      n--;
    }
    t = out + t.slice(i);
    return t;
  },
  split: (s, d, limit) => {
    const sep = d === undefined ? ' ' : toStr(d);
    let parts = sep === '' ? [toStr(s)] : toStr(s).split(sep);
    const l = limit === undefined ? -1 : int(limit);
    if (l > 0 && parts.length > l) parts = [...parts.slice(0, l - 1), parts.slice(l - 1).join(sep)];
    return new BArr('string', [0], [parts.length - 1], parts);
  },
  join: (a, d) => {
    if (!(a instanceof BArr)) err('Type mismatch: Join needs an array');
    return a.data.map(toStr).join(d === undefined ? ' ' : toStr(d));
  },
  array: (...xs) => new BArr('variant', [0], [xs.length - 1], xs),
  environ: () => '',
  curdir: () => 'C:\\',
  freefile: () => 0,
};

/** Names that read as values with no arguments (Now, Date, Timer...). */
export const NO_ARG_BUILTINS = new Set(['date', 'now', 'time', 'timer', 'rnd', 'freefile', 'curdir']);

export const VB_CONSTANTS: Record<string, unknown> = {
  vbcrlf: '\r\n',
  vbcr: '\r',
  vblf: '\n',
  vbnewline: '\r\n',
  vbtab: '\t',
  vbnullstring: '',
  vbnullchar: '\0',
  vbokonly: 0,
  vbokcancel: 1,
  vbabortretryignore: 2,
  vbyesnocancel: 3,
  vbyesno: 4,
  vbretrycancel: 5,
  vbcritical: 16,
  vbquestion: 32,
  vbexclamation: 48,
  vbinformation: 64,
  vbdefaultbutton1: 0,
  vbdefaultbutton2: 256,
  vbdefaultbutton3: 512,
  vbok: 1,
  vbcancel: 2,
  vbabort: 3,
  vbretry: 4,
  vbignore: 5,
  vbyes: 6,
  vbno: 7,
  vbbinarycompare: 0,
  vbtextcompare: 1,
  vbempty: 0,
  vbnull: 1,
  vbinteger: 2,
  vblong: 3,
  vbsingle: 4,
  vbdouble: 5,
  vbcurrency: 6,
  vbdate: 7,
  vbstring: 8,
  vbobject: 9,
  vbboolean: 11,
  vbvariant: 12,
  vbarray: 8192,
  vbsunday: 1,
  vbmonday: 2,
  vbtuesday: 3,
  vbwednesday: 4,
  vbthursday: 5,
  vbfriday: 6,
  vbsaturday: 7,
  pi: undefined,
};
delete VB_CONSTANTS.pi;

// ------------------------------------------------------------------ helpers the compiler uses

/** Thrown by End and Stop. */
export const END = { end: true };

/** A missing optional ByRef argument. */
export function missing(def: unknown): Ref & { $missing: true } {
  let v = def;
  return { get: () => v, set: (x) => (v = x), $missing: true };
}
export const isMissing = (r: Ref) => (r as { $missing?: boolean }).$missing === true;

/** Assigning to an array variable: from another array or a function's array result. */
export function setArray(cur: unknown, v: unknown): unknown {
  if (v instanceof BArr) {
    if (cur instanceof BArr) {
      cur.lb = [...v.lb];
      cur.ub = [...v.ub];
      cur.data = [...v.data];
      return cur;
    }
    return v;
  }
  return err('Type mismatch: only an array can be assigned to an array');
}

export function randomize(seed?: unknown): void {
  const s = seed === undefined ? Date.now() : toNum(seed) * 1000;
  rnd(-Math.abs(s) - 1);
}

const ERROR_TEXT: Record<number, string> = {
  5: 'Invalid procedure call',
  6: 'Overflow',
  7: 'Out of memory',
  9: 'Subscript out of range',
  11: 'Division by zero',
  13: 'Type mismatch',
  52: 'Bad file name or number',
  53: 'File not found',
  62: 'Input past end of file',
  91: 'Object variable not set',
};
export const errorText = (n: unknown) => ERROR_TEXT[bround(toNum(n))] ?? (toNum(n) ? `Application-defined or object-defined error` : '');

/** Print shows numbers with a leading space (or minus sign) and a trailing space, as Visual Basic does. */
export function printItem(v: unknown): string {
  if (typeof v === 'number') return (v < 0 ? '-' : ' ') + numStr(Math.abs(v)) + ' ';
  return toStr(v);
}
