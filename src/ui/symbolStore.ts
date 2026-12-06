/**
 * Where symbol files (.SYM) live. In the Windows version they are real files in
 * Documents\eDeltaCAD\Symbols (or any path a macro names). In a web browser
 * the bundled libraries are read from the site, and libraries that are
 * changed or created are kept in the browser's storage under their names.
 */
import { baseName, desktop } from '../desktop';

export const BUNDLED_SYMBOL_FILES = [
  'BOLTS.SYM',
  'COTTERPIN.SYM',
  'DEFAULT.SYM',
  'DOORS.SYM',
  'ELECTRIC.SYM',
  'FURNITURE.SYM',
  'LANDSCAPE.SYM',
  'NUTS.SYM',
  'PIPING.SYM',
  'SCREWS.SYM',
  'WASHERS.SYM',
  'WINDOWS.SYM',
];

const KEY = 'edeltacad.symbols';

function stored(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {
    return {};
  }
}

function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(s: string): Uint8Array {
  const t = atob(s);
  const b = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i);
  return b;
}

const webName = (file: string) => baseName(file).toUpperCase();

function withSym(file: string): string {
  return /\.[^\\/.]+$/.test(file) ? file : `${file}.SYM`;
}

/** The full path (desktop) or stored name (web) for a symbol file name. */
export function symbolPath(file: string): string {
  file = withSym(file.trim());
  if (!desktop) return webName(file);
  return /^([a-z]:)?[\\/]/i.test(file) ? file : desktop.resolve(`${desktop.symbolsDir}/${file}`);
}

/** The symbol files File > Symbols lists. */
export async function listSymbolFiles(): Promise<string[]> {
  if (desktop) {
    return desktop
      .listDir(desktop.symbolsDir)
      .filter((e) => !e.dir && /\.sym$/i.test(e.name))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }
  return [...new Set([...BUNDLED_SYMBOL_FILES, ...Object.keys(stored())])].sort();
}

const cache = new Map<string, Promise<Uint8Array>>();

/** Read a symbol file; null if there is no such file. */
export async function loadSymbolFile(file: string): Promise<Uint8Array | null> {
  const path = symbolPath(file);
  if (desktop) return desktop.readFile(path);
  const s = stored()[path];
  if (s) return fromBase64(s);
  if (!BUNDLED_SYMBOL_FILES.includes(path)) return null;
  let p = cache.get(path);
  if (!p) {
    p = fetch(`symbols/${path}`).then(async (r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    });
    p.catch(() => cache.delete(path));
    cache.set(path, p);
  }
  return p;
}

export async function saveSymbolFile(file: string, bytes: Uint8Array): Promise<void> {
  const path = symbolPath(file);
  if (desktop) return desktop.writeFile(path, bytes);
  const s = stored();
  s[path] = toBase64(bytes);
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    throw new Error('The browser has no room left to keep this symbol file.');
  }
}
