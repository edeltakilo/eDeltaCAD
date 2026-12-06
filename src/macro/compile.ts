/**
 * Compiles a parsed macro to JavaScript generator functions. Each BASIC
 * procedure becomes a `function*`; anything that waits for the user (a message
 * box, a dialog, a display update) yields a promise that the driver awaits.
 */
import { BasicError, parse, type Arg, type DimVar, type Expr, type Param, type Proc, type Program, type Stmt, type TypeRef } from './parser';
import { BUILTINS, NO_ARG_BUILTINS, VB_CONSTANTS } from './runtime';

export interface DeclareSig {
  name: string;
  params: Param[];
  ret: TypeRef | null;
}

export interface CompileEnv {
  /** Constants every macro sees (DeltaCad's dc... values). */
  constants: Map<string, unknown>;
  /** DeltaCad's macro functions, by lower-case name. */
  declares: Map<string, DeclareSig>;
  /** Functions the host provides that may wait for the user. */
  hostFunctions: Set<string>;
}

export interface Compiled {
  js: string;
  procs: string[];
  hasMain: boolean;
}

interface Var {
  js: string;
  type: string;
  byRef?: boolean;
  isArray?: boolean;
  rec?: string;
  len?: number;
  constVal?: unknown;
}

interface ProcInfo {
  name: string;
  js: string;
  kind: 'sub' | 'function';
  params: Param[];
  ret: TypeRef | null;
}

const SUFFIX_TYPES: Record<string, string> = { $: 'string', '%': 'integer', '&': 'long', '!': 'single', '#': 'double', '@': 'currency' };

const TYPE_NAMES = new Set(['integer', 'long', 'single', 'double', 'string', 'boolean', 'variant', 'date', 'object', 'currency', 'byte', 'any']);

/** Lower-case name without its type suffix. */
export function norm(name: string): string {
  return name.toLowerCase().replace(/[$%&!#@]$/, '');
}

function suffixType(name: string): string | null {
  return SUFFIX_TYPES[name.slice(-1)] ?? null;
}

const ident = (s: string) => s.replace(/[^a-z0-9_]/g, '_');

class Scope {
  vars = new Map<string, Var>();
  /** Declarations to emit at the top of the procedure. */
  decls: string[] = [];
  constructor(
    public parent: Scope | null,
    public prefix: string,
  ) {}
  lookup(key: string): Var | undefined {
    return this.vars.get(key) ?? this.parent?.lookup(key);
  }
}

const BIN_OPS: Record<string, string> = {
  '+': 'add',
  '-': 'sub',
  '*': 'mul',
  '/': 'div',
  '\\': 'idiv',
  mod: 'mod',
  '^': 'pow',
  '&': 'cat',
  '=': 'eq',
  '<>': 'ne',
  '<': 'lt',
  '>': 'gt',
  '<=': 'le',
  '>=': 'ge',
  and: 'and',
  or: 'or',
  xor: 'xor',
  eqv: 'eqv',
  imp: 'imp',
  like: 'like',
  is: 'is',
};

const DIALOG_FIELD_TYPES: Record<string, string> = {
  textbox: 'string',
  combobox: 'string',
  dropcombobox: 'string',
  checkbox: 'integer',
  optiongroup: 'integer',
  listbox: 'integer',
  droplistbox: 'integer',
};

export function compile(src: string, env: CompileEnv): Compiled {
  return new Compiler(parse(src), env).run();
}

class Compiler {
  private procs = new Map<string, ProcInfo>();
  private recTypes = new Map<string, string>();
  private module = new Scope(null, 'g_');
  private scope = this.module;
  private proc: ProcInfo | null = null;
  private withStack: string[] = [];
  private loops: { kind: string; label: string }[] = [];
  private labels: Map<string, number> | null = null;
  private hasOnError = false;
  private optionBase = 0;
  private explicit = false;
  private textCompare = false;
  private uid = 0;
  private out: string[] = [];

  constructor(
    private prog: Program,
    private env: CompileEnv,
  ) {}

  private err(msg: string, line?: number): never {
    throw new BasicError(msg, line);
  }

  run(): Compiled {
    const p = this.prog;
    for (const s of p.globals) {
      if (s.k === 'option') {
        if (s.what === 'base') this.optionBase = Number(s.value) || 0;
        else if (s.what === 'explicit') this.explicit = true;
        else if (s.what === 'compare') this.textCompare = s.value.toLowerCase() === 'text';
      }
    }
    for (const pr of p.procs) {
      const key = norm(pr.name);
      if (this.procs.has(key)) this.err(`'${pr.name}' is defined twice`, pr.line);
      this.procs.set(key, { name: pr.name, js: 'p_' + ident(key), kind: pr.kind, params: pr.params, ret: pr.ret });
    }
    for (const d of p.declares) {
      // A Declare in the macro itself: only DeltaCad's own functions can be called.
      if (!this.env.declares.has(norm(d.name))) this.err(`'${d.name}' is not a DeltaCad macro function, so it cannot be declared`, d.line);
    }
    // User types.
    const head: string[] = [];
    for (const t of p.types) {
      const key = norm(t.name);
      const js = 'T_' + ident(key);
      this.recTypes.set(key, js);
      const fields = t.fields.map((f) => this.fieldSpec(f, 0));
      head.push(`const ${js} = { name: ${JSON.stringify(t.name)}, fields: [${fields.join(', ')}] };`);
    }
    // Dialog templates, wherever they are defined, live at module level.
    const dialogs: string[] = [];
    const findDialogs = (body: Stmt[]) => {
      for (const s of body) {
        if (s.k === 'dialog') {
          const key = norm(s.name);
          if (!this.recTypes.has(key)) {
            const js = 'T_' + ident(key);
            this.recTypes.set(key, js);
            dialogs.push(`let ${js};`);
          }
        }
        for (const sub of childBodies(s)) findDialogs(sub);
      }
    };
    findDialogs(p.globals);
    for (const pr of p.procs) findDialogs(pr.body);

    // Module-level code.
    const init = this.block(p.globals, true);
    const initFn = `function* $init() {\n${this.textCompare ? 'R.setTextCompare(true);\n' : 'R.setTextCompare(false);\n'}let $ln = 0;\ntry {\n${init}\n} catch ($e) { throw $rt.at($e, $ln); }\n}`;
    const procJs = p.procs.map((pr) => this.procedure(pr));
    const names = [...this.procs.values()];
    this.out.push(
      '"use strict";',
      'const R = $rt.R, B = $rt.B, D = $rt.D, H = $rt.H;',
      ...head,
      ...dialogs,
      ...this.module.decls,
      initFn,
      ...procJs,
      `return { init: $init, procs: { ${names.map((n) => `${JSON.stringify(norm(n.name))}: ${n.js}`).join(', ')} } };`,
    );
    return { js: this.out.join('\n'), procs: names.map((n) => n.name), hasMain: this.procs.has('main') };
  }

  // -------------------------------------------------------------- declarations

  private typeOf(t: TypeRef | null, name: string): { type: string; rec?: string; len?: number } {
    if (!t) return { type: suffixType(name) ?? 'variant' };
    const low = t.name.toLowerCase();
    if (TYPE_NAMES.has(low)) return { type: low === 'any' ? 'variant' : low, len: t.len };
    const rec = this.recTypes.get(low);
    if (rec) return { type: 'record', rec };
    if (low === 'new' || low === 'collection') this.err(`'${t.name}' objects are not supported in DeltaCad macros`);
    return this.err(`Unknown type '${t.name}'`);
  }

  private fieldSpec(f: DimVar, line: number): string {
    const ti = this.typeOf(f.type, f.name);
    const parts = [`name: ${JSON.stringify(norm(f.name))}`, `type: ${JSON.stringify(ti.type)}`];
    if (ti.rec) parts.push(`typeInfo: ${ti.rec}`);
    if (ti.len) parts.push(`len: ${ti.len}`);
    if (f.bounds && f.bounds.length) {
      const b = f.bounds.map(([lo, hi]) => `[${lo ? this.constNum(lo, line) : this.optionBase}, ${this.constNum(hi, line)}]`);
      parts.push(`bounds: [${b.join(', ')}]`);
    }
    return `{ ${parts.join(', ')} }`;
  }

  private constNum(e: Expr, line: number): number {
    const v = this.constValue(e);
    if (typeof v !== 'number') this.err('Array bounds in a Type must be constant numbers', line);
    return v;
  }

  /** The value of a constant expression, or undefined when it isn't one. */
  private constValue(e: Expr): unknown {
    switch (e.k) {
      case 'num':
        return e.v;
      case 'str':
        return e.v;
      case 'bool':
        return e.v;
      case 'paren':
        return this.constValue(e.e);
      case 'name': {
        const v = this.scope.lookup(norm(e.name));
        if (v && v.constVal !== undefined) return v.constVal;
        const c = this.env.constants.get(norm(e.name));
        return c;
      }
      case 'un': {
        const v = this.constValue(e.e);
        if (typeof v !== 'number') return undefined;
        return e.op === '-' ? -v : e.op === 'not' ? ~v : undefined;
      }
      case 'bin': {
        const a = this.constValue(e.a);
        const b = this.constValue(e.b);
        if (typeof a === 'number' && typeof b === 'number') {
          switch (e.op) {
            case '+':
              return a + b;
            case '-':
              return a - b;
            case '*':
              return a * b;
            case '/':
              return b ? a / b : undefined;
            case '^':
              return Math.pow(a, b);
            case 'or':
              return a | b;
            case 'and':
              return a & b;
          }
        }
        if (typeof a === 'string' && typeof b === 'string' && (e.op === '&' || e.op === '+')) return a + b;
        return undefined;
      }
    }
    return undefined;
  }

  private declare(scope: Scope, name: string, info: Omit<Var, 'js'>, isStatic = false): Var {
    const key = norm(name);
    let js = scope.prefix + ident(key);
    if (isStatic && this.proc) {
      // A Static local keeps its value between calls: store it at module level.
      js = `s_${ident(norm(this.proc.name))}_${ident(key)}`;
      this.module.decls.push(`let ${js} = ${this.defaultJs(info)};`);
    } else if (info.constVal === undefined || scope !== this.module) {
      scope.decls.push(`let ${js} = ${this.defaultJs(info)};`);
    }
    const v: Var = { js, ...info };
    scope.vars.set(key, v);
    return v;
  }

  private defaultJs(v: Omit<Var, 'js'>): string {
    if (v.isArray || v.rec) return 'undefined';
    switch (v.type) {
      case 'integer':
      case 'long':
      case 'byte':
      case 'single':
      case 'double':
      case 'currency':
        return '0';
      case 'string':
        return v.len ? JSON.stringify(' '.repeat(v.len)) : '""';
      case 'boolean':
        return 'false';
      case 'date':
        return 'new R.BDate(0)';
      case 'object':
        return 'null';
    }
    return 'undefined';
  }

  /** The variable a name refers to, declaring it as a Variant on first use. */
  private varFor(name: string, line: number, create = true): Var | undefined {
    const key = norm(name);
    const v = this.scope.lookup(key);
    if (v) return v;
    if (!create) return undefined;
    if (this.explicit) this.err(`Variable not defined: ${name}`, line);
    return this.declare(this.scope, name, { type: suffixType(name) ?? 'variant' });
  }

  // -------------------------------------------------------------- procedures

  private procedure(pr: Proc): string {
    const info = this.procs.get(norm(pr.name))!;
    this.proc = info;
    this.scope = new Scope(this.module, 'v_');
    this.hasOnError = containsKind(pr.body, 'onerror');
    const params: string[] = [];
    const pre: string[] = [];
    for (const p of pr.params) {
      const key = norm(p.name);
      const a = 'a_' + ident(key);
      const ti = this.typeOf(p.type, p.name);
      if (p.paramArray) {
        params.push('...' + a);
        const js = 'v_' + ident(key);
        pre.push(`const ${js} = new R.BArr("variant", [0], [${a}.length - 1], ${a});`);
        this.scope.vars.set(key, { js, type: 'variant', isArray: true });
        continue;
      }
      params.push(a);
      const def = p.def ? this.expr(p.def) : 'undefined';
      const js = 'v_' + ident(key);
      if (p.byVal) {
        const val = p.optional ? `(${a} === undefined ? ${def} : ${a})` : a;
        pre.push(`let ${js} = ${p.isArray || ti.type === 'variant' || ti.rec ? val : `R.coerce(${JSON.stringify(ti.type)}, ${val})`};`);
        this.scope.vars.set(key, { js, type: p.isArray ? 'variant' : ti.type, isArray: p.isArray, rec: ti.rec });
      } else {
        pre.push(`const ${js} = ${a} === undefined ? R.missing(${def}) : ${a};`);
        this.scope.vars.set(key, { js, type: ti.type, byRef: true, isArray: p.isArray, rec: ti.rec });
      }
    }
    const isFn = pr.kind === 'function';
    const retT = isFn ? this.typeOf(pr.ret, pr.name) : null;
    const body = this.procBody(pr.body);
    const lines = [
      `function* ${info.js}(${params.join(', ')}) {`,
      'let $ln = ' + pr.line + ';',
      isFn ? `let $ret = ${this.defaultJs({ type: retT!.type, rec: retT!.rec })};` : '',
      this.hasOnError ? 'let $oe = 0, $oel = 0;' : '',
      ...pre,
      ...this.scope.decls,
      'try {',
      body,
      '} catch ($e) { throw $rt.at($e, $ln); }',
      isFn ? 'return $ret;' : '',
      '}',
    ];
    this.proc = null;
    this.scope = this.module;
    return lines.filter((l) => l !== '').join('\n');
  }

  /** A procedure body, as a state machine when it has line labels. */
  private procBody(body: Stmt[]): string {
    const labels = body.filter((s) => s.k === 'label');
    const nested = (b: Stmt[]): boolean => b.some((s) => childBodies(s).some((c) => c.some((x) => x.k === 'label') || nested(c)));
    if (nested(body)) {
      const l = findNested(body);
      this.err('Line labels must be at the start of the procedure body, not inside a block', l);
    }
    if (!labels.length) {
      this.labels = null;
      return this.block(body, false);
    }
    this.labels = new Map(labels.map((s, i) => [(s as { label: string }).label.toLowerCase(), i + 1]));
    const parts: string[] = ['let $pc = 0;', '$L: for (;;) {', 'switch ($pc) {', 'case 0:'];
    let seg: Stmt[] = [];
    const flush = () => {
      parts.push(this.block(seg, false));
      seg = [];
    };
    for (const s of body) {
      if (s.k === 'label') {
        flush();
        parts.push(`case ${this.labels.get(s.label.toLowerCase())}:`);
      } else seg.push(s);
    }
    flush();
    parts.push('}', 'break;', '}');
    return parts.join('\n');
  }

  private labelPc(label: string, line: number): number {
    const n = this.labels?.get(label.toLowerCase());
    if (n === undefined) this.err(`Label not defined: ${label}`, line);
    return n;
  }

  // -------------------------------------------------------------- statements

  private block(body: Stmt[], moduleLevel: boolean): string {
    return body.map((s) => this.stmt(s, moduleLevel)).join('\n');
  }

  private tick(): string {
    return 'if (++$rt.n > 4096) yield* $rt.tick();';
  }

  private stmt(s: Stmt, moduleLevel = false): string {
    const code = this.stmtCode(s, moduleLevel);
    if (!code) return '';
    const simple = !['if', 'select', 'for', 'foreach', 'while', 'do', 'with', 'goto', 'label', 'onerror', 'resume', 'exit', 'end', 'stop'].includes(s.k);
    const ln = `$ln = ${s.line};`;
    if (this.hasOnError && simple && !moduleLevel) {
      return `${ln} try { ${code} } catch ($e) { if ($oe === 0 || !$rt.catchable($e)) throw $e; $rt.err.from($e, ${s.line}); ${this.labels ? 'if ($oe === 2) { $pc = $oel; continue $L; }' : ''} }`;
    }
    return `${ln} ${code}`;
  }

  private stmtCode(s: Stmt, moduleLevel: boolean): string {
    switch (s.k) {
      case 'option':
        return '';
      case 'dim':
        return s.vars.map((v) => this.dimVar(v, s.scope, moduleLevel, s.line)).join(' ');
      case 'redim':
        return s.vars.map((v) => this.redimVar(v, s.preserve, s.line)).join(' ');
      case 'const':
        return s.items
          .map((it) => {
            const cv = this.constValue(it.e);
            const ti = this.typeOf(it.type, it.name);
            if (cv !== undefined && moduleLevel) {
              this.declare(this.scope, it.name, { type: ti.type, constVal: cv });
              return '';
            }
            const v = this.declare(this.scope, it.name, { type: ti.type });
            return `${v.js} = ${this.coerceJs(ti.type, this.expr(it.e))};`;
          })
          .join(' ');
      case 'assign':
        return this.assign(s.target, this.expr(s.e), s.line) + ';';
      case 'call':
        return this.callStmt(s.target, s.args, s.line) + ';';
      case 'if': {
        let code = '';
        s.arms.forEach((arm, i) => {
          code += `${i ? ' else ' : ''}if (R.toBool(${this.expr(arm.cond)})) {\n${this.block(arm.body, moduleLevel)}\n}`;
        });
        if (s.else) code += ` else {\n${this.block(s.else, moduleLevel)}\n}`;
        return code;
      }
      case 'select': {
        const t = `$s${++this.uid}`;
        let code = `{ const ${t} = ${this.expr(s.e)};\n`;
        let first = true;
        for (const c of s.cases) {
          if (!c.tests) {
            code += first ? `{\n${this.block(c.body, moduleLevel)}\n}` : ` else {\n${this.block(c.body, moduleLevel)}\n}`;
            break;
          }
          const conds = c.tests.map((t2) => {
            if (t2.k === 'eq') return `R.eq(${t}, ${this.expr(t2.e)})`;
            if (t2.k === 'range') return `(R.ge(${t}, ${this.expr(t2.a)}) && R.le(${t}, ${this.expr(t2.b)}))`;
            return `R.toBool(R.${BIN_OPS[t2.op]}(${t}, ${this.expr(t2.e)}))`;
          });
          code += `${first ? '' : ' else '}if (${conds.join(' || ')}) {\n${this.block(c.body, moduleLevel)}\n}`;
          first = false;
        }
        return code + '\n}';
      }
      case 'for': {
        const n = ++this.uid;
        const label = `$F${n}`;
        const get = this.expr(s.v);
        this.loops.push({ kind: 'for', label });
        const body = this.block(s.body, moduleLevel);
        this.loops.pop();
        const stepJs = s.step ? `R.toNum(${this.expr(s.step)})` : '1';
        return [
          `{ const $t${n} = R.toNum(${this.expr(s.to)}), $st${n} = ${stepJs};`,
          `${this.assign(s.v, this.expr(s.from), s.line)};`,
          `${label}: while ($st${n} >= 0 ? R.toNum(${get}) <= $t${n} : R.toNum(${get}) >= $t${n}) {`,
          this.tick(),
          body,
          `${this.assign(s.v, `R.add(${get}, $st${n})`, s.line)};`,
          '} }',
        ].join('\n');
      }
      case 'foreach': {
        const n = ++this.uid;
        const label = `$F${n}`;
        this.loops.push({ kind: 'for', label });
        const body = this.block(s.body, moduleLevel);
        this.loops.pop();
        return `${label}: for (const $x${n} of R.iter(${this.expr(s.coll)})) {\n${this.tick()}\n${this.assign(s.v, `$x${n}`, s.line)};\n${body}\n}`;
      }
      case 'while': {
        const label = `$W${++this.uid}`;
        this.loops.push({ kind: 'while', label });
        const body = this.block(s.body, moduleLevel);
        this.loops.pop();
        return `${label}: while (R.toBool(${this.expr(s.cond)})) {\n${this.tick()}\n${body}\n}`;
      }
      case 'do': {
        const label = `$D${++this.uid}`;
        this.loops.push({ kind: 'do', label });
        const body = this.block(s.body, moduleLevel);
        this.loops.pop();
        const test = (c: { until: boolean; cond: Expr }) => `${c.until ? '' : '!'}R.toBool(${this.expr(c.cond)})`;
        return [
          `${label}: for (;;) {`,
          this.tick(),
          s.pre ? `if (${test(s.pre)}) break;` : '',
          body,
          s.post ? `if (${test(s.post)}) break;` : '',
          '}',
        ].join('\n');
      }
      case 'exit': {
        if (s.what === 'sub' || s.what === 'function') {
          if (!this.proc) this.err(`Exit ${s.what} outside a procedure`, s.line);
          return this.proc.kind === 'function' ? 'return $ret;' : 'return;';
        }
        const kinds = s.what === 'for' ? ['for'] : ['do'];
        for (let i = this.loops.length - 1; i >= 0; i--) {
          if (kinds.includes(this.loops[i].kind)) return `break ${this.loops[i].label};`;
        }
        return this.err(`Exit ${s.what} is not inside a ${s.what === 'for' ? 'For' : 'Do'} loop`, s.line);
      }
      case 'goto':
        if (!this.proc) this.err('GoTo outside a procedure', s.line);
        return `{ $pc = ${this.labelPc(s.label, s.line)}; continue $L; }`;
      case 'gosub':
      case 'return':
        return this.err('GoSub and Return are not supported; call a Sub instead', s.line);
      case 'label':
        return this.err('Line labels must be at the start of the procedure body', s.line);
      case 'onerror':
        if (!this.proc) this.err('On Error outside a procedure', s.line);
        if (s.mode === 'zero') return '$oe = 0; $rt.err.clear();';
        if (s.mode === 'next') return '$oe = 1; $rt.err.clear();';
        return `$oe = 2; $oel = ${this.labelPc(s.label!, s.line)}; $rt.err.clear();`;
      case 'resume':
        if (s.mode === 'label') return `{ $rt.err.clear(); $pc = ${this.labelPc(s.label!, s.line)}; continue $L; }`;
        return this.err('Resume and Resume Next after an error handler are not supported; use Resume with a label', s.line);
      case 'end':
      case 'stop':
        return 'throw R.END;';
      case 'with': {
        const w = `$w${++this.uid}`;
        this.withStack.push(w);
        const body = this.block(s.body, moduleLevel);
        this.withStack.pop();
        return `{ const ${w} = ${this.expr(s.e)};\n${body}\n}`;
      }
      case 'erase':
        return s.names
          .map((n) => {
            const v = this.varFor(n, s.line, false);
            if (!v) this.err(`Variable not defined: ${n}`, s.line);
            return `R.erase(${this.readVar(v)});`;
          })
          .join(' ');
      case 'dialog':
        return this.dialogDef(s);
      case 'print': {
        let text = '';
        const parts: string[] = [];
        for (const it of s.items) {
          if (it.e) parts.push(`R.printItem(${this.expr(it.e)})`);
          if (it.sep === ',') parts.push('"\\t"');
        }
        text = parts.length ? parts.join(' + ') : '""';
        const last = s.items[s.items.length - 1];
        const nl = !last || !last.sep ? '"\\r\\n"' : '""';
        return s.file ? `$rt.files.print(${this.expr(s.file)}, ${text} + ${nl});` : `H.print(${text});`;
      }
      case 'open':
        return `$rt.files.open(${this.expr(s.path)}, ${JSON.stringify(s.mode)}, ${this.expr(s.file)});`;
      case 'close':
        return `$rt.files.close([${s.files.map((f) => this.expr(f)).join(', ')}]);`;
      case 'input':
        return s.targets
          .map((t) => `${this.assign(t, `$rt.files.${s.lineInput ? 'lineInput' : 'input'}(${this.expr(s.file)})`, s.line)};`)
          .join(' ');
      case 'write':
        return `$rt.files.write(${this.expr(s.file)}, [${s.items.map((e) => this.expr(e)).join(', ')}]);`;
    }
    return this.err('This statement is not supported', (s as Stmt).line);
  }

  private bounds(b: [Expr | null, Expr][]): string {
    return `[${b.map(([lo, hi]) => `[${lo ? this.expr(lo) : this.optionBase}, ${this.expr(hi)}]`).join(', ')}]`;
  }

  private dimVar(d: DimVar, kind: string, moduleLevel: boolean, line: number): string {
    const ti = this.typeOf(d.type, d.name);
    const scope = kind === 'global' || moduleLevel ? this.module : this.scope;
    const key = norm(d.name);
    if (scope.vars.has(key) && scope !== this.module) this.err(`'${d.name}' is already declared`, line);
    const isArray = d.bounds !== undefined;
    const isStatic = kind === 'static' && !moduleLevel;
    const v = scope.vars.get(key) ?? this.declare(scope, d.name, { type: ti.type, isArray, rec: ti.rec, len: ti.len }, isStatic);
    const rec = ti.rec ?? 'undefined';
    if (isArray) {
      if (!d.bounds!.length) return `if (${v.js} === undefined) ${v.js} = new R.BArr(${JSON.stringify(ti.type)}, [], [], [], ${rec});`;
      return `if (${v.js} === undefined) ${v.js} = R.newArr(${JSON.stringify(ti.type)}, ${this.bounds(d.bounds!)}, ${rec}${ti.len ? ', ' + ti.len : ''});`;
    }
    if (ti.rec) return `if (${v.js} === undefined) ${v.js} = R.newRecord(${ti.rec});`;
    return '';
  }

  private redimVar(d: DimVar, preserve: boolean, line: number): string {
    let v = this.varFor(d.name, line, false);
    const ti = this.typeOf(d.type, d.name);
    if (!v) v = this.declare(this.scope, d.name, { type: ti.type, isArray: true, rec: ti.rec });
    const target = v.byRef ? `${v.js}.get()` : v.js;
    const call = `R.redim(${target}, ${JSON.stringify(v.isArray ? v.type : ti.type)}, ${this.bounds(d.bounds ?? [])}, ${preserve}, ${v.rec ?? ti.rec ?? 'undefined'})`;
    return v.byRef ? `${v.js}.set(${call});` : `${v.js} = ${call};`;
  }

  private dialogDef(s: Extract<Stmt, { k: 'dialog' }>): string {
    const js = this.recTypes.get(norm(s.name))!;
    const args = s.args.map((a) => (a.e ? this.expr(a.e) : 'undefined'));
    const controls = s.controls.map((c) => {
      let field = 'undefined';
      const vals: string[] = [];
      for (const a of c.args) {
        if (a.e && a.e.k === 'str' && a.e.v.startsWith('.')) field = JSON.stringify(norm(a.e.v.slice(1)));
        else vals.push(a.e ? (a.wholeArray ? this.readName(a.e as Extract<Expr, { k: 'name' }>) : this.expr(a.e)) : 'undefined');
      }
      return `{ kind: ${JSON.stringify(c.kind)}, args: [${vals.join(', ')}], field: ${field} }`;
    });
    // Fields: one per control with an identifier that holds a value.
    const fields: string[] = [];
    let group: string | null = null;
    for (const c of s.controls) {
      const id = c.args.find((a) => a.e && a.e.k === 'str' && a.e.v.startsWith('.'));
      const t = DIALOG_FIELD_TYPES[c.kind];
      if (c.kind === 'optiongroup') group = id ? norm((id.e as { v: string }).v.slice(1)) : null;
      if (id && t) fields.push(`{ name: ${JSON.stringify(norm((id.e as { v: string }).v.slice(1)))}, type: ${JSON.stringify(t)} }`);
    }
    void group;
    return `${js} = { name: ${JSON.stringify(s.name)}, fields: [${fields.join(', ')}], dialog: { args: [${args.join(', ')}], func: ${s.func ? JSON.stringify(norm(s.func)) : 'undefined'}, controls: [${controls.join(', ')}] } };`;
  }

  // -------------------------------------------------------------- assignment and calls

  private coerceJs(type: string, js: string, len?: number): string {
    switch (type) {
      case 'variant':
      case 'record':
      case 'object':
        return js;
      case 'double':
        return `R.toNum(${js})`;
    }
    return `R.coerce(${JSON.stringify(type)}, ${js}${len ? ', ' + len : ''})`;
  }

  private readVar(v: Var): string {
    if (v.constVal !== undefined) return JSON.stringify(v.constVal);
    return v.byRef ? `${v.js}.get()` : v.js;
  }

  private writeVar(v: Var, js: string, line: number): string {
    if (v.constVal !== undefined || (v.js.startsWith('g_') && this.module.vars.get(v.js.slice(2))?.constVal !== undefined)) this.err('A constant cannot be changed', line);
    if (v.byRef) return `${v.js}.set(${js})`;
    if (v.isArray) return `${v.js} = R.setArray(${v.js}, ${js})`;
    return `${v.js} = ${this.coerceJs(v.type, js, v.len)}`;
  }

  private assign(target: Expr, js: string, line: number): string {
    switch (target.k) {
      case 'name': {
        const key = norm(target.name);
        if (this.proc?.kind === 'function' && key === norm(this.proc.name) && !this.scope.vars.has(key)) {
          const t = this.typeOf(this.proc.ret, this.proc.name);
          return `$ret = ${this.coerceJs(t.type, js)}`;
        }
        if (!this.scope.lookup(key) && (this.procs.has(key) || this.env.declares.has(key))) this.err(`'${target.name}' is a procedure, not a variable`, line);
        if (!this.scope.lookup(key) && this.env.constants.has(key)) this.err(`'${target.name}' is a constant and cannot be changed`, line);
        return this.writeVar(this.varFor(target.name, line)!, js, line);
      }
      case 'call': {
        const v = this.scope.lookup(norm(target.name));
        if (!v) this.err(`'${target.name}' is not an array`, line);
        return `R.aset(${this.readVar(v)}, [${this.argValues(target.args)}], ${js})`;
      }
      case 'member':
        return `R.mset(${this.objExpr(target.obj, line)}, ${JSON.stringify(norm(target.name))}, ${js})`;
      case 'mcall':
        return `R.aset(R.mget(${this.objExpr(target.obj, line)}, ${JSON.stringify(norm(target.name))}), [${this.argValues(target.args)}], ${js})`;
    }
    return this.err('This cannot be assigned to', line);
  }

  private objExpr(obj: Expr | null, line: number): string {
    if (obj) {
      if (obj.k === 'name' && norm(obj.name) === 'err' && !this.scope.lookup('err')) return '$rt.err';
      return this.expr(obj);
    }
    const w = this.withStack[this.withStack.length - 1];
    if (!w) this.err("'.' needs a With block", line);
    return w;
  }

  private argValues(args: Arg[]): string {
    return args.map((a) => (a.e ? this.expr(a.e) : 'undefined')).join(', ');
  }

  /** A reference to an argument, for a ByRef parameter. */
  private ref(a: Arg, line: number): string {
    const e = a.e;
    if (!e) return 'undefined';
    if (e.k === 'name') {
      const key = norm(e.name);
      const v = this.scope.lookup(key);
      if (v) {
        if (v.constVal !== undefined) return `R.tmp(${JSON.stringify(v.constVal)})`;
        if (v.byRef) return v.js;
        return `{ get: () => ${v.js}, set: ($v) => { ${this.writeVar(v, '$v', line)}; } }`;
      }
      if (this.procs.has(key) || this.env.declares.has(key) || this.env.constants.has(key) || key in VB_CONSTANTS || key in BUILTINS || this.env.hostFunctions.has(key)) {
        return `R.tmp(${this.expr(e)})`;
      }
      const nv = this.varFor(e.name, line)!;
      return `{ get: () => ${nv.js}, set: ($v) => { ${this.writeVar(nv, '$v', line)}; } }`;
    }
    if (e.k === 'call') {
      const v = this.scope.lookup(norm(e.name));
      if (v) return `R.eref(${this.readVar(v)}, [${this.argValues(e.args)}])`;
      return `R.tmp(${this.expr(e)})`;
    }
    if (e.k === 'member') return `R.mref(${this.objExpr(e.obj, line)}, ${JSON.stringify(norm(e.name))})`;
    if (e.k === 'mcall') return `R.eref(R.mget(${this.objExpr(e.obj, line)}, ${JSON.stringify(norm(e.name))}), [${this.argValues(e.args)}])`;
    return `R.tmp(${this.expr(e)})`;
  }

  /** Arguments in parameter order, as references or values. */
  private bindArgs(name: string, params: Param[], args: Arg[], line: number): string {
    const slots: (Arg | undefined)[] = [];
    let pos = 0;
    let rest: Arg[] = [];
    for (const a of args) {
      if (a.named) {
        const i = params.findIndex((p) => norm(p.name) === a.named);
        if (i < 0) this.err(`'${name}' has no parameter named ${a.named}`, line);
        slots[i] = a;
      } else {
        if (pos < params.length && params[pos].paramArray) {
          rest = args.slice(args.indexOf(a));
          break;
        }
        slots[pos++] = a;
      }
    }
    const fixed = params.filter((p) => !p.paramArray).length;
    if (pos > params.length || (slots.length > fixed && !params.some((p) => p.paramArray))) this.err(`Too many arguments for '${name}'`, line);
    const out: string[] = [];
    params.forEach((p, i) => {
      if (p.paramArray) {
        out.push(...rest.map((a) => (a.e ? this.expr(a.e) : 'undefined')));
        return;
      }
      const a = slots[i];
      if (!a || !a.e) {
        if (!p.optional && !p.def) this.err(`Argument '${p.name}' of '${name}' is missing`, line);
        out.push('undefined');
        return;
      }
      out.push(p.byVal ? this.expr(a.e) : this.ref(a, line));
    });
    while (out.length && out[out.length - 1] === 'undefined') out.pop();
    return out.join(', ');
  }

  private callUser(info: ProcInfo, args: Arg[], line: number): string {
    return `(yield* ${info.js}(${this.bindArgs(info.name, info.params, args, line)}))`;
  }

  private callDc(sig: DeclareSig, args: Arg[], line: number): string {
    // DeltaCad's functions take missing trailing arguments as zero, like the original.
    const slots: string[] = [];
    if (args.length > sig.params.length) this.err(`Too many arguments for '${sig.name}'`, line);
    sig.params.forEach((p, i) => {
      const a = args[i];
      if (!a || !a.e) slots.push('undefined');
      else slots.push(p.byVal ? this.expr(a.e) : this.ref(a, line));
    });
    return `(yield* $rt.aw(D.${norm(sig.name)}(${slots.join(', ')})))`;
  }

  private callBuiltin(key: string, args: Arg[], line: number): string | null {
    if (key === 'ismissing') {
      const a = args[0]?.e;
      if (a?.k === 'name') {
        const v = this.scope.lookup(norm(a.name));
        if (v?.byRef) return `R.isMissing(${v.js})`;
        if (v) return `(${v.js} === undefined)`;
      }
      return 'false';
    }
    if (key === 'error') {
      return `R.errorText(${args[0]?.e ? this.expr(args[0].e) : '$rt.err.number'})`;
    }
    if (key === 'eof') return `$rt.files.eof(${this.argValues(args)})`;
    if (key === 'freefile') return '$rt.files.freefile()';
    if (this.env.hostFunctions.has(key)) return `(yield* $rt.aw(H.${key}(${this.argValues(args)})))`;
    if (key in BUILTINS) {
      for (const a of args) if (a.named) this.err(`Named arguments are not supported for ${key}`, line);
      return `B.${key}(${this.argValues(args)})`;
    }
    return null;
  }

  private callStmt(target: Expr, args: Arg[], line: number): string {
    if (target.k === 'member' || target.k === 'mcall') {
      const obj = target.obj;
      const m = norm(target.name);
      if (obj && obj.k === 'name' && !this.scope.lookup(norm(obj.name))) {
        const o = norm(obj.name);
        if (o === 'err') {
          if (m === 'clear') return '$rt.err.clear()';
          if (m === 'raise') return `$rt.raise(${this.argValues(args)})`;
        }
        if (o === 'debug' && m === 'print') return `H.print(${args.map((a) => (a.e ? `R.toStr(${this.expr(a.e)})` : '""')).join(' + "\\t" + ') || '""'})`;
      }
      return this.err(`'${target.name}' is not a procedure`, line);
    }
    if (target.k !== 'name') return this.err('Expected a procedure name', line);
    const key = norm(target.name);
    const v = this.scope.lookup(key);
    if (v && !this.procs.has(key)) this.err(`'${target.name}' is a variable, not a procedure`, line);
    const info = this.procs.get(key);
    if (info) return this.callUser(info, args, line);
    const sig = this.env.declares.get(key);
    if (sig) return this.callDc(sig, args, line);
    switch (key) {
      case 'randomize':
        return `R.randomize(${this.argValues(args)})`;
      case 'beep':
        return 'H.beep()';
      case 'doevents':
        return 'yield* $rt.aw(H.doevents())';
      case 'dialog':
        return `(yield* $rt.aw(H.dialog(${this.argValues(args)})))`;
      case 'error':
        return `$rt.raise(${this.argValues(args)})`;
      case 'sleep':
        return `yield* $rt.aw(H.sleep(${this.argValues(args)}))`;
    }
    const b = this.callBuiltin(key, args, line);
    if (b) return b;
    return this.err(`Unknown procedure '${target.name}'`, line);
  }

  // -------------------------------------------------------------- expressions

  private readName(e: { name: string; line: number }): string {
    const key = norm(e.name);
    const v = this.scope.lookup(key);
    if (v) return this.readVar(v);
    if (this.proc?.kind === 'function' && key === norm(this.proc.name)) return '$ret';
    const info = this.procs.get(key);
    if (info) return this.callUser(info, [], e.line);
    if (this.env.constants.has(key)) return JSON.stringify(this.env.constants.get(key));
    if (key === 'err') return '$rt.err.number';
    if (key in VB_CONSTANTS) return JSON.stringify(VB_CONSTANTS[key]);
    const sig = this.env.declares.get(key);
    if (sig) return this.callDc(sig, [], e.line);
    if (key === 'freefile') return '$rt.files.freefile()';
    if (NO_ARG_BUILTINS.has(key) || this.env.hostFunctions.has(key) || key in BUILTINS) {
      const b = this.callBuiltin(key, [], e.line);
      if (b) return b;
    }
    return this.readVar(this.varFor(e.name, e.line)!);
  }

  expr(e: Expr): string {
    switch (e.k) {
      case 'num':
        return Object.is(e.v, -0) ? '0' : String(e.v);
      case 'str':
        return JSON.stringify(e.v);
      case 'bool':
        return String(e.v);
      case 'empty':
        return 'undefined';
      case 'nothing':
        return 'null';
      case 'paren':
        return `(${this.expr(e.e)})`;
      case 'name':
        return this.readName(e);
      case 'un':
        return e.op === 'not' ? `R.not(${this.expr(e.e)})` : e.op === '-' ? `R.neg(${this.expr(e.e)})` : `R.toNum(${this.expr(e.e)})`;
      case 'bin': {
        const fn = BIN_OPS[e.op];
        if (!fn) this.err(`Unknown operator ${e.op}`);
        return `R.${fn}(${this.expr(e.a)}, ${this.expr(e.b)})`;
      }
      case 'call': {
        const key = norm(e.name);
        const v = this.scope.lookup(key);
        if (v) return e.args.length ? `R.idx(${this.readVar(v)}, [${this.argValues(e.args)}])` : this.readVar(v);
        const info = this.procs.get(key);
        if (info) return this.callUser(info, e.args, e.line);
        const sig = this.env.declares.get(key);
        if (sig) return this.callDc(sig, e.args, e.line);
        if (key === 'dialog') return `(yield* $rt.aw(H.dialog(${this.argValues(e.args)})))`;
        const b = this.callBuiltin(key, e.args, e.line);
        if (b) return b;
        return this.err(`Unknown function or array '${e.name}'`, e.line);
      }
      case 'member':
        return `R.mget(${this.objExpr(e.obj, e.line)}, ${JSON.stringify(norm(e.name))})`;
      case 'mcall':
        return `R.idx(R.mget(${this.objExpr(e.obj, e.line)}, ${JSON.stringify(norm(e.name))}), [${this.argValues(e.args)}])`;
    }
  }
}

function childBodies(s: Stmt): Stmt[][] {
  switch (s.k) {
    case 'if':
      return [...s.arms.map((a) => a.body), ...(s.else ? [s.else] : [])];
    case 'select':
      return s.cases.map((c) => c.body);
    case 'for':
    case 'foreach':
    case 'while':
    case 'do':
    case 'with':
      return [s.body];
  }
  return [];
}

function containsKind(body: Stmt[], k: string): boolean {
  return body.some((s) => s.k === k || childBodies(s).some((b) => containsKind(b, k)));
}

function findNested(body: Stmt[]): number | undefined {
  for (const s of body) {
    for (const b of childBodies(s)) {
      const l = b.find((x) => x.k === 'label');
      if (l) return l.line;
      const n = findNested(b);
      if (n) return n;
    }
  }
  return undefined;
}

/** Parse the constants and declarations every macro sees. */
export function makeEnv(preludeSrc: string, declaresSrc: string, hostFunctions: string[]): CompileEnv {
  const constants = new Map<string, unknown>();
  const pre = parse(preludeSrc);
  for (const s of pre.globals) {
    if (s.k !== 'const') continue;
    for (const it of s.items) {
      const v = constValueSimple(it.e, constants);
      if (v === undefined) throw new Error(`Prelude constant ${it.name} is not constant`);
      constants.set(norm(it.name), v);
    }
  }
  const declares = new Map<string, DeclareSig>();
  for (const d of parse(declaresSrc).declares) declares.set(norm(d.name), d);
  return { constants, declares, hostFunctions: new Set(hostFunctions) };
}

function constValueSimple(e: Expr, known: Map<string, unknown>): unknown {
  switch (e.k) {
    case 'num':
    case 'str':
    case 'bool':
      return e.v;
    case 'paren':
      return constValueSimple(e.e, known);
    case 'name':
      return known.get(norm(e.name));
    case 'un': {
      const v = constValueSimple(e.e, known);
      return typeof v === 'number' && e.op === '-' ? -v : undefined;
    }
    case 'bin': {
      const a = constValueSimple(e.a, known);
      const b = constValueSimple(e.b, known);
      if (typeof a !== 'number' || typeof b !== 'number') return undefined;
      if (e.op === '+') return a + b;
      if (e.op === '-') return a - b;
      if (e.op === '*') return a * b;
      if (e.op === 'or') return a | b;
      return undefined;
    }
  }
  return undefined;
}
