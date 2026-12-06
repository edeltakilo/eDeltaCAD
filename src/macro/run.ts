/**
 * Running a macro: compile it, then drive its generator functions, awaiting
 * whatever they yield (a message box, a dialog, a display update).
 */
import declaresSrc from './declares.bas?raw';
import preludeSrc from './prelude.bas?raw';
import { compile, makeEnv, type CompileEnv } from './compile';
import { desktop } from '../desktop';
import { decodeCp1252, encodeCp1252 } from '../format/cp1252';
import { BasicError } from './parser';
import * as R from './runtime';

/** What a macro may ask of the user interface. */
export interface MacroUi {
  msgbox(prompt: string, buttons: number, title: string): Promise<number>;
  inputbox(prompt: string, title: string, def: string): Promise<string | null>;
  /** Show a Begin Dialog template filled from the record; returns -1 (OK), 0 (Cancel) or the push button's number. */
  dialog(rec: R.Rec, defaultButton?: number): Promise<number>;
  print(text: string): void;
  beep(): void;
}

/** The functions the compiled code calls through `H`. */
const HOST_FUNCTIONS = ['msgbox', 'inputbox', 'dialog'];

let env: CompileEnv | null = null;
export function macroEnv(): CompileEnv {
  return (env ??= makeEnv(preludeSrc, declaresSrc, HOST_FUNCTIONS));
}

/** Thrown when the user stops a macro. */
export const ABORT = { abort: true };

export interface MacroError {
  message: string;
  line: number;
}

export interface RunOptions {
  ui: MacroUi;
  /** DeltaCad's functions (a DcApi). */
  dc: object & { idle(): void; finish(): void };
  /** Resolves when the browser has painted. */
  frame(): Promise<void>;
  files?: MacroFiles;
}

/** A running macro: `done` settles when it ends; `stop()` ends it early. */
export interface MacroRun {
  done: Promise<MacroError | null>;
  stop(): void;
}

/** Check a macro for errors without running it. */
export function checkMacro(src: string): MacroError | null {
  try {
    const c = compile(src, macroEnv());
    new Function('$rt', c.js);
    if (!c.hasMain) return { message: 'The macro has no Sub Main', line: 0 };
    return null;
  } catch (e) {
    return toMacroError(e);
  }
}

function toMacroError(e: unknown): MacroError {
  if (e instanceof BasicError) {
    const m = /^Line (\d+): ([\s\S]*)$/.exec(e.message);
    return m ? { line: Number(m[1]), message: m[2] } : { line: 0, message: e.message };
  }
  return { line: 0, message: e instanceof Error ? e.message : String(e) };
}

export function runMacro(src: string, opts: RunOptions): MacroRun {
  let aborted = false;
  const run: MacroRun = {
    stop: () => {
      aborted = true;
    },
    done: Promise.resolve(null),
  };
  run.done = (async (): Promise<MacroError | null> => {
    let mod: { init: () => Generator; procs: Record<string, (...a: unknown[]) => Generator> };
    try {
      const c = compile(src, macroEnv());
      if (!c.hasMain) return { message: 'The macro has no Sub Main', line: 0 };
      const rt = makeRt(opts, () => aborted);
      mod = new Function('$rt', c.js)(rt);
    } catch (e) {
      return toMacroError(e);
    }
    const main = function* () {
      yield* mod.init();
      yield* mod.procs.main();
    };
    const g = main();
    try {
      let r = g.next();
      while (!r.done) {
        let v: unknown;
        try {
          v = await r.value;
        } catch (e) {
          r = g.throw(e);
          continue;
        }
        if (aborted) throw ABORT;
        r = g.next(v);
      }
      return null;
    } catch (e) {
      if (e === R.END || e === ABORT) return null;
      return toMacroError(e);
    } finally {
      opts.dc.finish();
    }
  })();
  return run;
}

function makeRt(opts: RunOptions, aborted: () => boolean) {
  const ui = opts.ui;
  let last = performance.now();
  const files = opts.files ?? new MacroFiles();
  const err = new R.ErrObject();
  const rt = {
    R,
    B: R.BUILTINS,
    D: opts.dc,
    n: 0,
    err,
    files,
    H: {
      msgbox: (prompt: unknown, buttons?: unknown, title?: unknown) => ui.msgbox(R.toStr(prompt), buttons === undefined ? 0 : R.toNum(buttons), title === undefined ? 'DeltaCad' : R.toStr(title)),
      inputbox: async (prompt: unknown, title?: unknown, def?: unknown) => (await ui.inputbox(R.toStr(prompt), title === undefined ? 'DeltaCad' : R.toStr(title), def === undefined ? '' : R.toStr(def))) ?? '',
      dialog: (rec: unknown, def?: unknown) => {
        if (!rec || typeof rec !== 'object' || !('$type' in rec) || !(rec as R.Rec).$type.dialog) throw new BasicError('Dialog needs a variable declared As a dialog (Dim dlg As MyDialog)');
        return ui.dialog(rec as R.Rec, def === undefined ? undefined : R.toNum(def));
      },
      print: (s: string) => ui.print(s),
      beep: () => ui.beep(),
      doevents: () => opts.frame(),
      sleep: (ms: unknown) => new Promise<void>((res) => setTimeout(res, Math.max(0, R.toNum(ms)))),
    },
    *aw(v: unknown): Generator<unknown, unknown, unknown> {
      if (v && typeof (v as Promise<unknown>).then === 'function') return yield v;
      return v;
    },
    *tick(): Generator<unknown, void, unknown> {
      rt.n = 0;
      if (aborted()) throw ABORT;
      const now = performance.now();
      if (now - last > 40) {
        opts.dc.idle();
        yield opts.frame();
        last = performance.now();
      }
    },
    at(e: unknown, line: number): unknown {
      if (e === R.END || e === ABORT) return e;
      if (e instanceof BasicError) return /^Line \d+:/.test(e.message) ? e : new BasicError(e.message, line);
      if (e instanceof RangeError && /call stack/i.test(e.message)) return new BasicError('Out of stack space (a procedure calls itself too many times)', line);
      return new BasicError(e instanceof Error ? e.message : String(e), line);
    },
    catchable: (e: unknown) => e !== R.END && e !== ABORT,
    raise(n: unknown, _src?: unknown, desc?: unknown): never {
      const num = R.bround(R.toNum(n));
      throw new R.RaisedError(num, desc === undefined ? R.errorText(num) : R.toStr(desc));
    },
  };
  return rt;
}

/**
 * Files a macro reads and writes with Open, Print #, Input # and Close. The
 * Windows version reads and writes the real files (relative names are in
 * Documents\eDeltaCAD). A browser page can't reach the disk by path, so there
 * they are kept in the browser's storage under their names.
 */
export class MacroFiles {
  private open_ = new Map<number, { name: string; mode: string; lines: string[]; pos: number; buf: string }>();
  private static KEY = 'edeltacad.macroFiles';

  private readText(name: string): string | undefined {
    if (desktop) {
      const b = desktop.readFile(desktop.resolve(name));
      return b ? decodeCp1252(b) : undefined;
    }
    return this.store()[name.toLowerCase()];
  }

  private store(): Record<string, string> {
    try {
      return JSON.parse(localStorage.getItem(MacroFiles.KEY) ?? '{}');
    } catch {
      return {};
    }
  }

  private save(name: string, text: string): void {
    if (desktop) {
      try {
        desktop.writeFile(desktop.resolve(name), encodeCp1252(text));
      } catch (e) {
        throw new BasicError(`Can't write ${name}: ${(e as Error).message}`);
      }
      return;
    }
    const s = this.store();
    s[name.toLowerCase()] = text;
    try {
      localStorage.setItem(MacroFiles.KEY, JSON.stringify(s));
    } catch {
      // Storage full: the file lasts until the page closes.
    }
  }

  private num(f: unknown): number {
    return R.bround(R.toNum(f));
  }

  private get(f: unknown) {
    const h = this.open_.get(this.num(f));
    if (!h) throw new BasicError('Bad file name or number');
    return h;
  }

  open(path: unknown, mode: string, f: unknown): void {
    const name = R.toStr(path);
    const n = this.num(f);
    if (this.open_.has(n)) throw new BasicError('File already open');
    const existing = this.readText(name);
    if (mode === 'input' && existing === undefined) throw new BasicError(`File not found: ${name}`);
    const text = mode === 'output' ? '' : (existing ?? '');
    this.open_.set(n, { name, mode, lines: text.split(/\r?\n/), pos: 0, buf: mode === 'append' ? text : '' });
  }

  close(fs: unknown[]): void {
    const nums = fs.length ? fs.map((f) => this.num(f)) : [...this.open_.keys()];
    for (const n of nums) {
      const h = this.open_.get(n);
      if (!h) continue;
      if (h.mode === 'output' || h.mode === 'append') this.save(h.name, h.buf);
      this.open_.delete(n);
    }
  }

  print(f: unknown, s: string): void {
    this.get(f).buf += s;
  }

  write(f: unknown, items: unknown[]): void {
    const h = this.get(f);
    h.buf += items.map((v) => (typeof v === 'string' ? `"${v}"` : typeof v === 'boolean' ? `#${v ? 'TRUE' : 'FALSE'}#` : R.toStr(v))).join(',') + '\r\n';
  }

  lineInput(f: unknown): string {
    const h = this.get(f);
    if (h.pos >= h.lines.length) throw new BasicError('Input past end of file');
    return h.lines[h.pos++];
  }

  input(f: unknown): unknown {
    const h = this.get(f);
    // Fields are comma separated; quoted text keeps its commas.
    for (;;) {
      if (h.pos >= h.lines.length) throw new BasicError('Input past end of file');
      const line = h.lines[h.pos];
      const m = /^\s*("([^"]*)"|[^,]*)\s*(,|$)/.exec(line);
      if (!m || (line.trim() === '' && m[3] === '')) {
        h.pos++;
        if (line.trim() === '') continue;
      }
      const rest = line.slice(m![0].length);
      if (rest.trim() === '' && m![3] !== ',') h.pos++;
      else h.lines[h.pos] = rest;
      const v = m![2] !== undefined ? m![2] : m![1].trim();
      return m![2] === undefined && R.isNumericStr(v) ? R.toNum(v) : v;
    }
  }

  freefile(): number {
    let n = 1;
    while (this.open_.has(n)) n++;
    return n;
  }

  eof(f: unknown): boolean {
    const h = this.get(f);
    return h.pos >= h.lines.length || (h.pos === h.lines.length - 1 && h.lines[h.pos] === '');
  }
}
