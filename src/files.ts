/**
 * Opening and saving files. Uses the File System Access API where the browser
 * has it (so Save writes back to the same file), and falls back to an upload
 * input and a download link elsewhere.
 */

export interface FileHandleLike {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: BufferSource | Blob): Promise<void>; close(): Promise<void> }>;
}

interface PickerWindow {
  showOpenFilePicker?: (opts: unknown) => Promise<FileHandleLike[]>;
  showSaveFilePicker?: (opts: unknown) => Promise<FileHandleLike>;
}

export interface FileType {
  description: string;
  accept: Record<string, string[]>;
}

const DC_TYPES: FileType[] = [{ description: 'DeltaCad drawing', accept: { 'application/octet-stream': ['.dc', '.DC'] } }];

export const fileType = (description: string, ext: string): FileType[] => [{ description, accept: { 'application/octet-stream': [ext.toLowerCase(), ext.toUpperCase()] } }];

export interface OpenedFile {
  name: string;
  bytes: Uint8Array;
  handle?: FileHandleLike;
}

export function hasFilePickers(): boolean {
  const w = window as unknown as PickerWindow;
  return typeof w.showOpenFilePicker === 'function' && typeof w.showSaveFilePicker === 'function';
}

/** Show the system Open dialog. Returns [] when cancelled. */
export async function pickFilesToOpen(types: FileType[] = DC_TYPES, multiple = true): Promise<OpenedFile[]> {
  const w = window as unknown as PickerWindow;
  try {
    const handles = await w.showOpenFilePicker!({ multiple, types });
    return Promise.all(
      handles.map(async (h) => {
        const f = await h.getFile();
        return { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), handle: h };
      }),
    );
  } catch (e) {
    if ((e as Error).name === 'AbortError') return [];
    throw e;
  }
}

/** Show the system Save As dialog. Returns null when cancelled. */
export async function pickSaveHandle(suggestedName: string, types: FileType[] = DC_TYPES): Promise<FileHandleLike | null> {
  const w = window as unknown as PickerWindow;
  try {
    return await w.showSaveFilePicker!({ suggestedName, types });
  } catch (e) {
    if ((e as Error).name === 'AbortError') return null;
    throw e;
  }
}

export async function writeToHandle(handle: FileHandleLike, bytes: Uint8Array): Promise<void> {
  const s = await handle.createWritable();
  await s.write(bytes as unknown as BufferSource);
  await s.close();
}

/** Fallback: let the browser download the file. */
export function downloadFile(name: string, bytes: Uint8Array): void {
  const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** "Sheet1" -> "Sheet1.DC"; keeps an existing extension. */
export function withDcExtension(name: string): string {
  return /\.dc$/i.test(name) ? name : `${name}.DC`;
}

/** Fallback open: a one-off file input. Resolves [] if nothing is picked. */
export function pickWithInput(accept: string): Promise<OpenedFile[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    input.addEventListener('change', async () => {
      const files = [...(input.files ?? [])];
      input.remove();
      resolve(await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))));
    });
    input.addEventListener('cancel', () => {
      input.remove();
      resolve([]);
    });
    document.body.append(input);
    input.click();
  });
}
