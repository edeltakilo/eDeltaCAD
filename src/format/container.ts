/**
 * The .DC container: "MCB" magic, version bytes, a 77-byte XOR key stored in the
 * clear, then one or more blocks of (compressed length, uncompressed length,
 * obfuscated zlib data).
 *
 * The key is split into eight sub-keys whose lengths are the primes 2..19. Each
 * data byte n (counted from the first data byte, across blocks) is XORed with
 * subkey_p[n mod p] for every prime p.
 */
import { unzlibSync, zlibSync } from 'fflate';

export const MAGIC = [0x4d, 0x43, 0x42]; // "MCB"
export const KEY_LENGTH = 77;
export const HEADER_LENGTH = 5 + KEY_LENGTH; // 82
/** DeltaCAD buffers up to this many payload bytes per block. */
export const BLOCK_SIZE = 150000;

const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19];
const OFFSETS = PRIMES.map((_, i) => PRIMES.slice(0, i).reduce((a, b) => a + b, 0));

export class DcFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DcFormatError';
  }
}

/** XOR `data` in place with the key stream, starting at stream position `counter`. */
export function applyKey(data: Uint8Array, key: Uint8Array, counter: number): void {
  for (let i = 0; i < data.length; i++) {
    let b = data[i];
    const n = counter + i;
    for (let k = 0; k < 8; k++) b ^= key[OFFSETS[k] + (n % PRIMES[k])];
    data[i] = b;
  }
}

export interface Unwrapped {
  version: number;
  key: Uint8Array;
  payload: Uint8Array;
}

export function isDcFile(bytes: Uint8Array): boolean {
  return bytes.length >= HEADER_LENGTH && MAGIC.every((m, i) => bytes[i] === m);
}

/** Strip the container: check the magic, de-obfuscate and inflate every block. */
export function unwrap(bytes: Uint8Array): Unwrapped {
  if (!isDcFile(bytes)) throw new DcFormatError('Not a DeltaCad drawing (missing MCB header)');
  const version = bytes[3] * 100 + bytes[4];
  const key = bytes.slice(5, HEADER_LENGTH);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: Uint8Array[] = [];
  let pos = HEADER_LENGTH;
  let counter = 0;
  let total = 0;
  while (pos < bytes.length) {
    if (pos + 8 > bytes.length) throw new DcFormatError('Truncated block header');
    const clen = view.getUint32(pos, true);
    const ulen = view.getUint32(pos + 4, true);
    pos += 8;
    if (pos + clen > bytes.length) throw new DcFormatError('Truncated block data');
    const block = bytes.slice(pos, pos + clen);
    pos += clen;
    applyKey(block, key, counter);
    counter += clen;
    let out: Uint8Array;
    try {
      out = unzlibSync(block);
    } catch (e) {
      throw new DcFormatError(`Corrupt compressed block: ${(e as Error).message}`);
    }
    if (out.length !== ulen) {
      throw new DcFormatError(`Block length mismatch: expected ${ulen}, got ${out.length}`);
    }
    parts.push(out);
    total += out.length;
  }
  const payload = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    payload.set(p, o);
    o += p.length;
  }
  return { version, key, payload };
}

/** Build a .DC container around a decoded payload. */
export function wrap(version: number, key: Uint8Array, payload: Uint8Array): Uint8Array {
  if (key.length !== KEY_LENGTH) throw new DcFormatError(`Key must be ${KEY_LENGTH} bytes`);
  const blocks: { clen: number; ulen: number; data: Uint8Array }[] = [];
  let counter = 0;
  for (let off = 0; off < payload.length || (off === 0 && payload.length === 0); off += BLOCK_SIZE) {
    const chunk = payload.subarray(off, Math.min(off + BLOCK_SIZE, payload.length));
    const data = zlibSync(chunk, { level: 6 });
    applyKey(data, key, counter);
    counter += data.length;
    blocks.push({ clen: data.length, ulen: chunk.length, data });
    if (payload.length === 0) break;
  }
  const size = HEADER_LENGTH + blocks.reduce((a, b) => a + 8 + b.clen, 0);
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  out.set(MAGIC, 0);
  out[3] = Math.floor(version / 100);
  out[4] = version % 100;
  out.set(key, 5);
  let pos = HEADER_LENGTH;
  for (const b of blocks) {
    view.setUint32(pos, b.clen, true);
    view.setUint32(pos + 4, b.ulen, true);
    out.set(b.data, pos + 8);
    pos += 8 + b.clen;
  }
  return out;
}
