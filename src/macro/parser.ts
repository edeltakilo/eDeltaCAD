/**
 * Lexer and parser for DeltaCad's macro language: Cypress Enable BASIC, a
 * close relative of Visual Basic for Applications with Word Basic dialogs.
 */

export class BasicError extends Error {
  constructor(
    message: string,
    public line = 0,
  ) {
    super(line ? `Line ${line}: ${message}` : message);
  }
}

// ------------------------------------------------------------------ lexer

export type TokKind = 'id' | 'num' | 'str' | 'op' | 'nl' | 'eof' | 'date';

export interface Tok {
  k: TokKind;
  /** Identifiers keep their spelling; `low` is the lower-case form. */
  v: string;
  low: string;
  n?: number;
  line: number;
  /** Whitespace came before this token (to tell `f (x)` from `f(x)`). */
  sp: boolean;
}

const OPS = ['<>', '<=', '>=', '=', '<', '>', '+', '-', '*', '/', '\\', '^', '&', '(', ')', ',', '.', ':', ';', '#'];

export function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  let line = 1;
  const n = src.length;
  let sp = false;
  const push = (k: TokKind, v: string, extra: Partial<Tok> = {}) => {
    out.push({ k, v, low: v.toLowerCase(), line, sp, ...extra });
    sp = false;
  };
  while (i < n) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\f' || c === ' ') {
      i++;
      sp = true;
      continue;
    }
    if (c === '\r' || c === '\n') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      i++;
      push('nl', '\n');
      line++;
      continue;
    }
    if (c === "'") {
      while (i < n && src[i] !== '\n' && src[i] !== '\r') i++;
      continue;
    }
    // Line continuation: an underscore after a space, then only spaces (or a comment) to the line end.
    if (c === '_' && (sp || i === 0)) {
      let j = i + 1;
      while (j < n && (src[j] === ' ' || src[j] === '\t')) j++;
      if (j >= n || src[j] === '\r' || src[j] === '\n' || src[j] === "'") {
        while (j < n && src[j] !== '\r' && src[j] !== '\n') j++;
        if (src[j] === '\r' && src[j + 1] === '\n') j++;
        i = j + 1;
        line++;
        sp = true;
        continue;
      }
    }
    if (c === '"') {
      let s = '';
      i++;
      for (;;) {
        if (i >= n || src[i] === '\n' || src[i] === '\r') throw new BasicError('String is missing its closing quote', line);
        if (src[i] === '"') {
          if (src[i + 1] === '"') {
            s += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        s += src[i++];
      }
      push('str', s);
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(\d*\.?\d*(?:[eEdD][+-]?\d+)?)([%&!#@]?)/.exec(src.slice(i))!;
      const text = m[1].replace(/[dD]/, 'e');
      i += m[0].length;
      push('num', m[0], { n: parseFloat(text) });
      continue;
    }
    if (c === '&' && /[hHoO]/.test(src[i + 1] ?? '')) {
      const hex = /[hH]/.test(src[i + 1]);
      const m = (hex ? /^&[hH]([0-9a-fA-F]+)&?/ : /^&[oO]([0-7]+)&?/).exec(src.slice(i));
      if (m) {
        let v = parseInt(m[1], hex ? 16 : 8);
        // &HFFFF is -1 as an Integer; with a trailing & it is a Long.
        if (!m[0].endsWith('&') && m[1].length <= 4 && v > 0x7fff) v -= 0x10000;
        else if (v > 0x7fffffff) v -= 0x100000000;
        i += m[0].length;
        push('num', m[0], { n: v });
        continue;
      }
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*[$%&!#@]?/.exec(src.slice(i))!;
      let word = m[0];
      // A type suffix '&' followed by an identifier character is the concatenation operator.
      if (/[&#]$/.test(word) && /[A-Za-z0-9_"(]/.test(src[i + word.length] ?? '')) word = word.slice(0, -1);
      i += word.length;
      if (word.toLowerCase() === 'rem' && !/[A-Za-z0-9_]/.test(src[i] ?? '')) {
        while (i < n && src[i] !== '\n' && src[i] !== '\r') i++;
        continue;
      }
      push('id', word);
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op) {
      i += op.length;
      push('op', op);
      continue;
    }
    throw new BasicError(`Unexpected character '${c}'`, line);
  }
  push('nl', '\n');
  push('eof', '');
  return out;
}

// ------------------------------------------------------------------ AST

export type Expr =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'empty' }
  | { k: 'nothing' }
  | { k: 'name'; name: string; line: number }
  /** name(args): an array element, a function call or a call on a variable's array. */
  | { k: 'call'; name: string; args: Arg[]; line: number }
  | { k: 'member'; obj: Expr | null; name: string; line: number }
  | { k: 'mcall'; obj: Expr | null; name: string; args: Arg[]; line: number }
  | { k: 'un'; op: string; e: Expr }
  | { k: 'bin'; op: string; a: Expr; b: Expr }
  | { k: 'paren'; e: Expr };

export interface Arg {
  e: Expr | null;
  /** `arr()` passes the whole array. */
  wholeArray?: boolean;
  named?: string;
}

export interface TypeRef {
  name: string;
  /** Fixed-length string (String * n). */
  len?: number;
}

export interface DimVar {
  name: string;
  type: TypeRef | null;
  /** Array bounds: [lower, upper] expressions per dimension; [] for a dynamic array `a()`. */
  bounds?: [Expr | null, Expr][];
  isNew?: boolean;
}

export interface Param {
  name: string;
  byVal: boolean;
  optional: boolean;
  def?: Expr;
  type: TypeRef | null;
  isArray: boolean;
  paramArray: boolean;
}

export interface CaseClause {
  /** null for Case Else. */
  tests: ({ k: 'eq'; e: Expr } | { k: 'range'; a: Expr; b: Expr } | { k: 'is'; op: string; e: Expr })[] | null;
  body: Stmt[];
}

export interface DialogControl {
  kind: string;
  args: Arg[];
  line: number;
}

export type Stmt = { line: number } & (
  | { k: 'dim'; vars: DimVar[]; scope: 'dim' | 'static' | 'global' }
  | { k: 'redim'; vars: DimVar[]; preserve: boolean }
  | { k: 'const'; items: { name: string; type: TypeRef | null; e: Expr }[] }
  | { k: 'assign'; target: Expr; e: Expr; set: boolean }
  | { k: 'call'; target: Expr; args: Arg[] }
  | { k: 'if'; arms: { cond: Expr; body: Stmt[] }[]; else: Stmt[] | null }
  | { k: 'select'; e: Expr; cases: CaseClause[] }
  | { k: 'for'; v: Expr; from: Expr; to: Expr; step: Expr | null; body: Stmt[] }
  | { k: 'foreach'; v: Expr; coll: Expr; body: Stmt[] }
  | { k: 'while'; cond: Expr; body: Stmt[] }
  | { k: 'do'; pre: { until: boolean; cond: Expr } | null; post: { until: boolean; cond: Expr } | null; body: Stmt[] }
  | { k: 'exit'; what: 'sub' | 'function' | 'for' | 'do' }
  | { k: 'goto'; label: string }
  | { k: 'gosub'; label: string }
  | { k: 'return' }
  | { k: 'label'; label: string }
  | { k: 'onerror'; mode: 'next' | 'goto' | 'zero'; label?: string }
  | { k: 'resume'; mode: 'next' | 'label' | 'same'; label?: string }
  | { k: 'end' }
  | { k: 'stop' }
  | { k: 'with'; e: Expr; body: Stmt[] }
  | { k: 'erase'; names: string[] }
  | { k: 'dialog'; name: string; args: Arg[]; func: string | null; controls: DialogControl[] }
  | { k: 'option'; what: string; value: string }
  | { k: 'print'; file: Expr | null; items: { e: Expr | null; sep: string }[] }
  | { k: 'open'; path: Expr; mode: string; file: Expr }
  | { k: 'close'; files: Expr[] }
  | { k: 'input'; file: Expr; targets: Expr[]; lineInput: boolean }
  | { k: 'write'; file: Expr; items: Expr[] }
);

export interface Proc {
  kind: 'sub' | 'function';
  name: string;
  params: Param[];
  ret: TypeRef | null;
  body: Stmt[];
  line: number;
  isStatic: boolean;
}

export interface TypeDef {
  name: string;
  fields: DimVar[];
}

export interface Program {
  procs: Proc[];
  types: TypeDef[];
  /** Module-level declarations and statements, in order. */
  globals: Stmt[];
  declares: { name: string; params: Param[]; ret: TypeRef | null; line: number }[];
}

// ------------------------------------------------------------------ parser

const END_BLOCK = new Set(['end', 'else', 'elseif', 'next', 'wend', 'loop', 'case']);

export function parse(src: string): Program {
  return new Parser(lex(src)).program();
}

class Parser {
  private i = 0;
  constructor(private t: Tok[]) {}

  private get tok(): Tok {
    return this.t[this.i];
  }
  private peek(o = 1): Tok {
    return this.t[Math.min(this.i + o, this.t.length - 1)];
  }
  private next(): Tok {
    return this.t[this.i++];
  }
  private isKw(w: string, o = 0): boolean {
    const t = this.peek(o);
    return t.k === 'id' && t.low === w;
  }
  private isOp(o: string): boolean {
    return this.tok.k === 'op' && this.tok.v === o;
  }
  private acceptKw(w: string): boolean {
    if (this.isKw(w)) {
      this.i++;
      return true;
    }
    return false;
  }
  private acceptOp(o: string): boolean {
    if (this.isOp(o)) {
      this.i++;
      return true;
    }
    return false;
  }
  private err(msg: string, line = this.tok.line): never {
    throw new BasicError(msg, line);
  }
  private expectKw(w: string): void {
    if (!this.acceptKw(w)) this.err(`Expected '${w}' but found '${this.tok.v || 'end of line'}'`);
  }
  private expectOp(o: string): void {
    if (!this.acceptOp(o)) this.err(`Expected '${o}' but found '${this.tok.v === '\n' ? 'end of line' : this.tok.v}'`);
  }
  private ident(): string {
    if (this.tok.k !== 'id') this.err(`Expected a name but found '${this.tok.v === '\n' ? 'end of line' : this.tok.v}'`);
    return this.next().v;
  }
  private atEnd(): boolean {
    return this.tok.k === 'nl' || this.tok.k === 'eof' || this.isOp(':') || this.isKw('else');
  }
  /** Skip blank lines and statement separators. */
  private skipNl(): void {
    while (this.tok.k === 'nl' || this.isOp(':')) this.i++;
  }
  private endStmt(): void {
    if (this.tok.k === 'nl' || this.isOp(':')) this.i++;
    else if (this.tok.k !== 'eof' && !this.isKw('else')) this.err(`Unexpected '${this.tok.v}'`);
  }

  program(): Program {
    const prog: Program = { procs: [], types: [], globals: [], declares: [] };
    this.skipNl();
    while (this.tok.k !== 'eof') {
      const line = this.tok.line;
      // Visibility and Static prefixes.
      let isStatic = false;
      let save = this.i;
      while (this.isKw('public') || this.isKw('private') || this.isKw('static') || this.isKw('global')) {
        if (this.isKw('static')) isStatic = true;
        this.i++;
      }
      if (this.isKw('sub') || this.isKw('function')) {
        prog.procs.push(this.proc(isStatic));
      } else if (this.isKw('type')) {
        prog.types.push(this.typeDef());
      } else if (this.isKw('declare')) {
        this.i++;
        const kind = this.next().low;
        if (kind !== 'sub' && kind !== 'function') this.err("Expected 'Sub' or 'Function'");
        const name = this.ident();
        while (!this.isOp('(') && !this.atEnd()) this.i++;
        const params = this.isOp('(') ? this.params() : [];
        const ret = this.acceptKw('as') ? this.typeRef() : null;
        prog.declares.push({ name, params, ret, line });
        this.endStmt();
      } else {
        this.i = save;
        if ((this.isKw('global') || this.isKw('public') || this.isKw('private')) && !this.isKw('const', 1)) {
          this.i++;
          prog.globals.push({ line, k: 'dim', vars: this.dimVars(), scope: 'global' });
          this.endStmt();
        } else {
          if (this.isKw('public') || this.isKw('private') || this.isKw('global')) this.i++;
          save = this.i;
          const s = this.statement();
          if (s) prog.globals.push(s);
        }
      }
      this.skipNl();
    }
    return prog;
  }

  private typeDef(): TypeDef {
    this.expectKw('type');
    const name = this.ident();
    this.endStmt();
    const fields: DimVar[] = [];
    this.skipNl();
    while (!(this.isKw('end') && this.isKw('type', 1))) {
      if (this.tok.k === 'eof') this.err("Missing 'End Type'");
      fields.push(...this.dimVars());
      this.endStmt();
      this.skipNl();
    }
    this.i += 2;
    return { name, fields };
  }

  private proc(isStatic: boolean): Proc {
    const line = this.tok.line;
    const kind = this.next().low as 'sub' | 'function';
    const name = this.ident();
    const params = this.isOp('(') ? this.params() : [];
    const ret = kind === 'function' && this.acceptKw('as') ? this.typeRef() : null;
    this.endStmt();
    const body = this.block();
    this.expectKw('end');
    if (!this.acceptKw(kind)) this.err(`Expected 'End ${kind === 'sub' ? 'Sub' : 'Function'}'`);
    return { kind, name, params, ret, body, line, isStatic };
  }

  private params(): Param[] {
    this.expectOp('(');
    const out: Param[] = [];
    if (this.acceptOp(')')) return out;
    do {
      let byVal = false;
      let optional = false;
      let paramArray = false;
      for (;;) {
        if (this.acceptKw('byval')) byVal = true;
        else if (this.acceptKw('byref')) byVal = false;
        else if (this.acceptKw('optional')) optional = true;
        else if (this.acceptKw('paramarray')) paramArray = true;
        else break;
      }
      const name = this.ident();
      let isArray = false;
      if (this.acceptOp('(')) {
        this.expectOp(')');
        isArray = true;
      }
      const type = this.acceptKw('as') ? this.typeRef() : null;
      const def = this.acceptOp('=') ? this.expr() : undefined;
      out.push({ name, byVal, optional: optional || def !== undefined, def, type, isArray, paramArray });
    } while (this.acceptOp(','));
    this.expectOp(')');
    return out;
  }

  private typeRef(): TypeRef {
    this.acceptKw('new');
    let name = this.ident();
    while (this.acceptOp('.')) name += '.' + this.ident();
    if (this.acceptOp('*')) {
      const n = this.next();
      return { name, len: n.n ?? 0 };
    }
    return { name };
  }

  /** Statements up to (not including) a block-ending keyword. */
  private block(): Stmt[] {
    const out: Stmt[] = [];
    this.skipNl();
    while (this.tok.k !== 'eof') {
      if (this.tok.k === 'id' && END_BLOCK.has(this.tok.low)) {
        // `End` alone (stop the program) is a statement, not a block end.
        if (this.tok.low === 'end' && (this.peek().k === 'nl' || this.peek().k === 'eof' || (this.peek().k === 'op' && this.peek().v === ':'))) {
          out.push({ line: this.tok.line, k: 'end' });
          this.i++;
          this.skipNl();
          continue;
        }
        break;
      }
      const s = this.statement();
      if (s) out.push(s);
      this.skipNl();
    }
    return out;
  }

  private dimVars(): DimVar[] {
    const out: DimVar[] = [];
    do {
      const name = this.ident();
      let bounds: [Expr | null, Expr][] | undefined;
      if (this.acceptOp('(')) {
        bounds = [];
        if (!this.isOp(')')) {
          do {
            const a = this.expr();
            if (this.acceptKw('to')) bounds.push([a, this.expr()]);
            else bounds.push([null, a]);
          } while (this.acceptOp(','));
        }
        this.expectOp(')');
      }
      let type: TypeRef | null = null;
      let isNew = false;
      if (this.acceptKw('as')) {
        isNew = this.isKw('new');
        type = this.typeRef();
      }
      out.push({ name, type, bounds, isNew });
    } while (this.acceptOp(','));
    return out;
  }

  private statement(): Stmt | null {
    const line = this.tok.line;
    const t = this.tok;
    // Labels: `name:` at the start of a line, or a line number.
    if (t.k === 'id' && this.peek().k === 'op' && this.peek().v === ':' && !['else', 'end'].includes(t.low) && this.isLineStart()) {
      this.i += 2;
      return { line, k: 'label', label: t.low };
    }
    if (t.k === 'num' && this.isLineStart()) {
      this.i++;
      return { line, k: 'label', label: String(t.n) };
    }
    if (t.k === 'id') {
      switch (t.low) {
        case 'dim':
        case 'static': {
          this.i++;
          const s: Stmt = { line, k: 'dim', vars: this.dimVars(), scope: t.low === 'static' ? 'static' : 'dim' };
          this.endStmt();
          return s;
        }
        case 'global':
        case 'public':
        case 'private':
          if (this.isKw('const', 1)) {
            this.i++;
            return this.statement();
          }
          this.i++;
          {
            const s: Stmt = { line, k: 'dim', vars: this.dimVars(), scope: 'global' };
            this.endStmt();
            return s;
          }
        case 'redim': {
          this.i++;
          const preserve = this.acceptKw('preserve');
          const s: Stmt = { line, k: 'redim', vars: this.dimVars(), preserve };
          this.endStmt();
          return s;
        }
        case 'const': {
          this.i++;
          const items: { name: string; type: TypeRef | null; e: Expr }[] = [];
          do {
            const name = this.ident();
            const type = this.acceptKw('as') ? this.typeRef() : null;
            this.expectOp('=');
            items.push({ name, type, e: this.expr() });
          } while (this.acceptOp(','));
          this.endStmt();
          return { line, k: 'const', items };
        }
        case 'option': {
          this.i++;
          const what = this.ident().toLowerCase();
          const value = this.atEnd() ? '' : this.next().v;
          this.endStmt();
          return { line, k: 'option', what, value };
        }
        case 'if':
          return this.ifStmt();
        case 'select':
          return this.selectStmt();
        case 'for':
          return this.forStmt();
        case 'while': {
          this.i++;
          const cond = this.expr();
          this.endStmt();
          const body = this.block();
          this.expectKw('wend');
          return { line, k: 'while', cond, body };
        }
        case 'do': {
          this.i++;
          let pre: { until: boolean; cond: Expr } | null = null;
          if (this.isKw('while') || this.isKw('until')) pre = { until: this.next().low === 'until', cond: this.expr() };
          this.endStmt();
          const body = this.block();
          this.expectKw('loop');
          let post: { until: boolean; cond: Expr } | null = null;
          if (this.isKw('while') || this.isKw('until')) post = { until: this.next().low === 'until', cond: this.expr() };
          return { line, k: 'do', pre, post, body };
        }
        case 'exit': {
          this.i++;
          const w = this.next().low;
          if (!['sub', 'function', 'for', 'do'].includes(w)) this.err("Expected 'Sub', 'Function', 'For' or 'Do' after 'Exit'");
          return { line, k: 'exit', what: w as 'sub' | 'function' | 'for' | 'do' };
        }
        case 'goto':
          this.i++;
          return { line, k: 'goto', label: this.next().low };
        case 'gosub':
          this.i++;
          return { line, k: 'gosub', label: this.next().low };
        case 'return':
          this.i++;
          return { line, k: 'return' };
        case 'on':
          if (this.isKw('error', 1)) {
            this.i += 2;
            if (this.acceptKw('resume')) {
              this.expectKw('next');
              return { line, k: 'onerror', mode: 'next' };
            }
            this.expectKw('goto');
            const lbl = this.next();
            if (lbl.k === 'num' && lbl.n === 0) return { line, k: 'onerror', mode: 'zero' };
            return { line, k: 'onerror', mode: 'goto', label: lbl.low };
          }
          break;
        case 'resume':
          this.i++;
          if (this.acceptKw('next')) return { line, k: 'resume', mode: 'next' };
          if (this.atEnd() || (this.tok.k === 'num' && this.tok.n === 0)) {
            if (!this.atEnd()) this.i++;
            return { line, k: 'resume', mode: 'same' };
          }
          return { line, k: 'resume', mode: 'label', label: this.next().low };
        case 'stop':
          this.i++;
          return { line, k: 'stop' };
        case 'with': {
          this.i++;
          const e = this.expr();
          this.endStmt();
          const body = this.block();
          this.expectKw('end');
          this.expectKw('with');
          return { line, k: 'with', e, body };
        }
        case 'erase': {
          this.i++;
          const names = [this.ident()];
          while (this.acceptOp(',')) names.push(this.ident());
          return { line, k: 'erase', names };
        }
        case 'begin':
          if (this.isKw('dialog', 1)) return this.dialogDef();
          break;
        case 'let':
          this.i++;
          return this.assignOrCall(line, false);
        case 'set':
          this.i++;
          return this.assignOrCall(line, true);
        case 'call': {
          this.i++;
          const name = this.ident();
          let target: Expr = { k: 'name', name, line };
          while (this.isOp('.')) {
            this.i++;
            target = { k: 'member', obj: target, name: this.ident(), line };
          }
          const args = this.isOp('(') ? this.argList() : [];
          return { line, k: 'call', target, args };
        }
        case 'print':
          return this.printStmt();
        case 'open':
          return this.openStmt();
        case 'close': {
          this.i++;
          const files: Expr[] = [];
          while (!this.atEnd()) {
            this.acceptOp('#');
            files.push(this.expr());
            if (!this.acceptOp(',')) break;
          }
          return { line, k: 'close', files };
        }
        case 'line':
          if (this.isKw('input', 1)) {
            this.i += 2;
            this.acceptOp('#');
            const file = this.expr();
            this.expectOp(',');
            return { line, k: 'input', file, targets: [this.postfix()], lineInput: true };
          }
          break;
        case 'input':
          if (this.peek().k === 'op' && this.peek().v === '#') {
            this.i += 2;
            const file = this.expr();
            const targets: Expr[] = [];
            while (this.acceptOp(',')) targets.push(this.postfix());
            return { line, k: 'input', file, targets, lineInput: false };
          }
          break;
        case 'write':
          if (this.peek().k === 'op' && this.peek().v === '#') {
            this.i += 2;
            const file = this.expr();
            const items: Expr[] = [];
            while (this.acceptOp(',')) items.push(this.expr());
            return { line, k: 'write', file, items };
          }
          break;
      }
    }
    if (this.isOp('.') || t.k === 'id') return this.assignOrCall(line, false);
    this.err(`Unexpected '${t.v === '\n' ? 'end of line' : t.v}'`);
  }

  private isLineStart(): boolean {
    const prev = this.t[this.i - 1];
    return !prev || prev.k === 'nl';
  }

  private assignOrCall(line: number, isSet: boolean): Stmt {
    const start = this.i;
    const target = this.postfix();
    if (this.acceptOp('=')) {
      const e = this.expr();
      return { line, k: 'assign', target, e, set: isSet };
    }
    if (isSet) this.err("Expected '='");
    if (this.atEnd()) {
      // `Foo`, `Foo(a, b)` or `obj.Method(a)`.
      if (target.k === 'call') return { line, k: 'call', target: { k: 'name', name: target.name, line }, args: target.args };
      if (target.k === 'mcall') return { line, k: 'call', target: { k: 'member', obj: target.obj, name: target.name, line }, args: target.args };
      return { line, k: 'call', target, args: [] };
    }
    // `Foo a, b` or `Foo (a), b`: arguments without parentheses, starting right after the name.
    this.i = start;
    let callee: Expr;
    if (this.isOp('.')) {
      this.i++;
      callee = { k: 'member', obj: null, name: this.ident(), line };
    } else callee = { k: 'name', name: this.ident(), line };
    while (this.isOp('.') && this.peek().k === 'id' && !this.peek().sp && !this.tok.sp) {
      this.i++;
      callee = { k: 'member', obj: callee, name: this.ident(), line };
    }
    const args: Arg[] = [];
    if (!this.atEnd()) {
      do {
        if (this.isOp(',')) args.push({ e: null });
        else args.push(this.arg());
      } while (this.acceptOp(','));
    }
    return { line, k: 'call', target: callee, args };
  }

  private arg(): Arg {
    // Named argument: name := value.
    if (this.tok.k === 'id' && this.peek().k === 'op' && this.peek().v === ':' && this.peek(2).k === 'op' && this.peek(2).v === '=') {
      const named = this.next().low;
      this.i += 2;
      return { e: this.expr(), named };
    }
    // Whole array: name() .
    if (this.tok.k === 'id' && this.peek().k === 'op' && this.peek().v === '(' && this.peek(2).k === 'op' && this.peek(2).v === ')') {
      const after = this.peek(3);
      if (after.k === 'nl' || after.k === 'eof' || (after.k === 'op' && (after.v === ',' || after.v === ')' || after.v === ':'))) {
        const name = this.next().v;
        this.i += 2;
        return { e: { k: 'name', name, line: this.tok.line }, wholeArray: true };
      }
    }
    return { e: this.expr() };
  }

  private argList(): Arg[] {
    this.expectOp('(');
    const args: Arg[] = [];
    if (this.acceptOp(')')) return args;
    do {
      if (this.isOp(',') || this.isOp(')')) args.push({ e: null });
      else args.push(this.arg());
    } while (this.acceptOp(','));
    this.expectOp(')');
    return args;
  }

  private ifStmt(): Stmt {
    const line = this.tok.line;
    this.expectKw('if');
    const cond = this.expr();
    this.expectKw('then');
    if (this.tok.k !== 'nl' && this.tok.k !== 'eof') {
      // Single-line If: statements separated by ':' up to the line end, with an optional Else.
      const body = this.inlineStmts();
      let els: Stmt[] | null = null;
      if (this.acceptKw('else')) els = this.inlineStmts();
      // A trailing `End If` on the same line is tolerated.
      if (this.isKw('end') && this.isKw('if', 1)) this.i += 2;
      return { line, k: 'if', arms: [{ cond, body }], else: els };
    }
    const arms: { cond: Expr; body: Stmt[] }[] = [{ cond, body: this.block() }];
    let els: Stmt[] | null = null;
    for (;;) {
      if (this.acceptKw('elseif')) {
        const c = this.expr();
        this.expectKw('then');
        arms.push({ cond: c, body: this.block() });
      } else if (this.isKw('else') && this.isKw('if', 1) && this.peek().line === this.tok.line) {
        this.i += 2;
        const c = this.expr();
        this.expectKw('then');
        arms.push({ cond: c, body: this.block() });
      } else if (this.acceptKw('else')) {
        els = this.block();
      } else break;
    }
    this.expectKw('end');
    this.expectKw('if');
    return { line, k: 'if', arms, else: els };
  }

  private inlineStmts(): Stmt[] {
    const out: Stmt[] = [];
    for (;;) {
      while (this.acceptOp(':'));
      if (this.tok.k === 'nl' || this.tok.k === 'eof' || this.isKw('else')) break;
      if (this.isKw('end') && this.isKw('if', 1)) break;
      const s = this.statement();
      if (s) out.push(s);
      if (!this.isOp(':')) break;
    }
    return out;
  }

  private selectStmt(): Stmt {
    const line = this.tok.line;
    this.expectKw('select');
    this.expectKw('case');
    const e = this.expr();
    this.endStmt();
    this.skipNl();
    const cases: CaseClause[] = [];
    while (this.acceptKw('case')) {
      if (this.acceptKw('else')) {
        cases.push({ tests: null, body: this.block() });
        continue;
      }
      const tests: NonNullable<CaseClause['tests']> = [];
      do {
        if (this.acceptKw('is')) {
          const op = this.next().v;
          tests.push({ k: 'is', op, e: this.expr() });
        } else if (this.tok.k === 'op' && ['<', '>', '<=', '>=', '<>', '='].includes(this.tok.v)) {
          const op = this.next().v;
          tests.push({ k: 'is', op, e: this.expr() });
        } else {
          const a = this.expr();
          if (this.acceptKw('to')) tests.push({ k: 'range', a, b: this.expr() });
          else tests.push({ k: 'eq', e: a });
        }
      } while (this.acceptOp(','));
      cases.push({ tests, body: this.block() });
    }
    this.expectKw('end');
    this.expectKw('select');
    return { line, k: 'select', e, cases };
  }

  private forStmt(): Stmt {
    const line = this.tok.line;
    this.expectKw('for');
    if (this.acceptKw('each')) {
      const v = this.postfix();
      this.expectKw('in');
      const coll = this.expr();
      this.endStmt();
      const body = this.block();
      this.expectKw('next');
      if (!this.atEnd()) this.postfix();
      return { line, k: 'foreach', v, coll, body };
    }
    const v = this.postfix();
    this.expectOp('=');
    const from = this.expr();
    this.expectKw('to');
    const to = this.expr();
    const step = this.acceptKw('step') ? this.expr() : null;
    this.endStmt();
    const body = this.block();
    this.expectKw('next');
    // `Next i` (any name: Enable does not check it) or `Next i, j` closing two loops.
    if (!this.atEnd()) {
      this.postfix();
      if (this.isOp(',')) {
        // `Next j, i`: leave `Next i` for the enclosing loop.
        this.t[this.i] = { ...this.t[this.i], k: 'id', v: 'Next', low: 'next' };
        return { line, k: 'for', v, from, to, step, body };
      }
    }
    return { line, k: 'for', v, from, to, step, body };
  }

  private dialogDef(): Stmt {
    const line = this.tok.line;
    this.i += 2;
    const name = this.ident();
    const args: Arg[] = [];
    let func: string | null = null;
    if (!this.atEnd()) {
      do {
        if (this.isOp('.')) {
          this.i++;
          func = this.ident();
        } else args.push({ e: this.expr() });
      } while (this.acceptOp(','));
    }
    this.endStmt();
    const controls: DialogControl[] = [];
    this.skipNl();
    while (!(this.isKw('end') && this.isKw('dialog', 1))) {
      if (this.tok.k === 'eof') this.err("Missing 'End Dialog'", line);
      const cl = this.tok.line;
      const kind = this.ident().toLowerCase();
      const cargs: Arg[] = [];
      if (!this.atEnd()) {
        do {
          if (this.isOp('.')) {
            this.i++;
            cargs.push({ e: { k: 'str', v: '.' + this.ident() } });
          } else cargs.push(this.arg());
        } while (this.acceptOp(','));
      }
      controls.push({ kind, args: cargs, line: cl });
      this.endStmt();
      this.skipNl();
    }
    this.i += 2;
    return { line, k: 'dialog', name, args, func, controls };
  }

  private printStmt(): Stmt {
    const line = this.tok.line;
    this.i++;
    let file: Expr | null = null;
    if (this.acceptOp('#')) {
      file = this.expr();
      this.acceptOp(',');
    }
    const items: { e: Expr | null; sep: string }[] = [];
    while (!this.atEnd()) {
      const e = this.isOp(';') || this.isOp(',') ? null : this.expr();
      let sep = '';
      if (this.isOp(';') || this.isOp(',')) sep = this.next().v;
      items.push({ e, sep });
      if (!sep) break;
    }
    return { line, k: 'print', file, items };
  }

  private openStmt(): Stmt {
    const line = this.tok.line;
    this.i++;
    const path = this.expr();
    let mode = 'random';
    if (this.acceptKw('for')) mode = this.ident().toLowerCase();
    while (this.acceptKw('access') || this.acceptKw('read') || this.acceptKw('write') || this.acceptKw('shared') || this.acceptKw('lock'));
    this.expectKw('as');
    this.acceptOp('#');
    const file = this.expr();
    if (this.acceptKw('len')) {
      this.expectOp('=');
      this.expr();
    }
    return { line, k: 'open', path, mode, file };
  }

  // -------------------------------------------------------------- expressions

  expr(): Expr {
    return this.imp();
  }
  private binLevel(ops: string[], nextFn: () => Expr): Expr {
    let a = nextFn();
    for (;;) {
      const t = this.tok;
      const op = t.k === 'op' ? t.v : t.k === 'id' ? t.low : '';
      if (!ops.includes(op)) return a;
      this.i++;
      a = { k: 'bin', op, a, b: nextFn() };
    }
  }
  private imp(): Expr {
    return this.binLevel(['imp'], () => this.eqv());
  }
  private eqv(): Expr {
    return this.binLevel(['eqv'], () => this.xor());
  }
  private xor(): Expr {
    return this.binLevel(['xor'], () => this.or());
  }
  private or(): Expr {
    return this.binLevel(['or'], () => this.and());
  }
  private and(): Expr {
    return this.binLevel(['and'], () => this.not());
  }
  private not(): Expr {
    if (this.acceptKw('not')) return { k: 'un', op: 'not', e: this.not() };
    return this.cmp();
  }
  private cmp(): Expr {
    return this.binLevel(['=', '<>', '<', '>', '<=', '>=', 'like', 'is'], () => this.concat());
  }
  private concat(): Expr {
    return this.binLevel(['&'], () => this.add());
  }
  private add(): Expr {
    return this.binLevel(['+', '-'], () => this.mod());
  }
  private mod(): Expr {
    return this.binLevel(['mod'], () => this.idiv());
  }
  private idiv(): Expr {
    return this.binLevel(['\\'], () => this.mul());
  }
  private mul(): Expr {
    return this.binLevel(['*', '/'], () => this.neg());
  }
  private neg(): Expr {
    if (this.acceptOp('-')) return { k: 'un', op: '-', e: this.neg() };
    if (this.acceptOp('+')) return this.neg();
    return this.pow();
  }
  private pow(): Expr {
    let a = this.postfix();
    while (this.acceptOp('^')) {
      // -2^2 = -4: the exponent may carry its own sign.
      const b = this.isOp('-') ? (this.i++, { k: 'un', op: '-', e: this.postfix() } as Expr) : this.postfix();
      a = { k: 'bin', op: '^', a, b };
    }
    return a;
  }

  postfix(): Expr {
    const t = this.tok;
    const line = t.line;
    let e: Expr;
    if (t.k === 'num') {
      this.i++;
      e = { k: 'num', v: t.n! };
    } else if (t.k === 'str') {
      this.i++;
      e = { k: 'str', v: t.v };
    } else if (this.acceptOp('(')) {
      e = { k: 'paren', e: this.expr() };
      this.expectOp(')');
    } else if (this.isOp('.')) {
      // `.field` inside With.
      this.i++;
      const name = this.ident();
      e = this.isOp('(') && !this.tok.sp ? { k: 'mcall', obj: null, name, args: this.argList(), line } : { k: 'member', obj: null, name, line };
    } else if (t.k === 'id') {
      switch (t.low) {
        case 'true':
          this.i++;
          return { k: 'bool', v: true };
        case 'false':
          this.i++;
          return { k: 'bool', v: false };
        case 'empty':
        case 'null':
          this.i++;
          return { k: 'empty' };
        case 'nothing':
          this.i++;
          return { k: 'nothing' };
        case 'new':
          this.i++;
          return { k: 'call', name: 'CreateObject', args: [{ e: { k: 'str', v: this.ident() } }], line };
      }
      this.i++;
      e = this.isOp('(') ? { k: 'call', name: t.v, args: this.argList(), line } : { k: 'name', name: t.v, line };
    } else {
      this.err(`Expected a value but found '${t.v === '\n' ? 'end of line' : t.v}'`);
    }
    // Members and calls on members: a.b, a.b(1), a(1).b
    while (this.isOp('.') && this.peek().k === 'id') {
      this.i++;
      const name = this.ident();
      e = this.isOp('(') ? { k: 'mcall', obj: e, name, args: this.argList(), line } : { k: 'member', obj: e, name, line };
    }
    return e;
  }
}
