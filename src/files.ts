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

const DC_TYPES = [{ description: 'DeltaCad drawing', accept: { 'application/octet-stream': ['.dc', '.DC'] } }];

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
export async function pickFilesToOpen(): Promise<OpenedFile[]> {
  const w = window as unknown as PickerWindow;
  try {
    const handles = await w.showOpenFilePicker!({ multiple: true, types: DC_TYPES });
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
export async function pickSaveHandle(suggestedName: string): Promise<FileHandleLike | null> {
  const w = window as unknown as PickerWindow;
  try {
    return await w.showSaveFilePicker!({ suggestedName, types: DC_TYPES });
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
