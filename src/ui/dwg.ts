/**
 * DWG import through LibreDWG (GPL v3), compiled to WebAssembly. The library is
 * about 8 MB, so it is only downloaded the first time a DWG file is imported.
 * LibreDWG turns the DWG into DXF, which the DXF importer then reads.
 */
import wasmUrl from '../../node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm?url';

type Lib = { dwg_write_dxf(content: ArrayBuffer): Uint8Array | null };
let lib: Promise<Lib> | null = null;

function load(): Promise<Lib> {
  lib ??= (async () => {
    const { createModule, LibreDwg } = await import('@mlightcad/libredwg-web');
    const mod = await createModule({ locateFile: () => wasmUrl });
    return LibreDwg.createByWasmInstance(mod) as unknown as Lib;
  })();
  lib.catch(() => (lib = null));
  return lib;
}

/** Convert a DWG file to DXF bytes. */
export async function dwgToDxf(bytes: Uint8Array): Promise<Uint8Array> {
  const l = await load();
  const copy = bytes.slice().buffer;
  const dxf = l.dwg_write_dxf(copy);
  if (!dxf || !dxf.length) throw new Error('LibreDWG could not read this DWG file.');
  return dxf;
}
