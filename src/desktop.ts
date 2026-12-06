/**
 * The Windows (desktop) version runs the same app inside Electron. Its preload
 * script puts this object on the page; in a web browser it is missing and
 * `desktop` is null.
 */
export interface DesktopDirEntry {
  name: string;
  dir: boolean;
}

export interface DesktopApi {
  readonly platform: string;
  /** Documents\eDeltaCAD: where relative file names in macros are looked up. */
  readonly homeDir: string;
  /** Documents\eDeltaCAD\Symbols: the symbol files File > Symbols lists. */
  readonly symbolsDir: string;
  /** Make a path absolute (relative to homeDir). */
  resolve(path: string): string;
  /** Read a whole file; null if it does not exist. */
  readFile(path: string): Uint8Array | null;
  /** Write a whole file. Throws (with the system's message) if it can't. */
  writeFile(path: string, bytes: Uint8Array): void;
  exists(path: string): boolean;
  listDir(path: string): DesktopDirEntry[];
  /** Run a command line. With wait, resolves when it ends. */
  execute(command: string, wait: boolean): Promise<void>;
  showOpenDialog(opts: { title?: string; filters?: { name: string; extensions: string[] }[]; multiple?: boolean }): Promise<string[]>;
  showSaveDialog(opts: { title?: string; defaultPath?: string; filters?: { name: string; extensions: string[] }[] }): Promise<string | null>;
  /** Files given on the command line or opened from Explorer while running. */
  onOpenFile(cb: (path: string) => void): void;
  /** The path of a file dropped on the window ('' if it has none). */
  pathForFile(file: File): string;
}

export const desktop: DesktopApi | null = (globalThis as { edeltacadDesktop?: DesktopApi }).edeltacadDesktop ?? null;

export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}
