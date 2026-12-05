/**
 * Windows-1252 conversion used for version 7 text. Bytes with no assigned
 * character map to the matching C1 control code point, so decoding and
 * re-encoding is lossless.
 */
const HIGH = [
  0x20ac, 0x81, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x8d,
  0x017d, 0x8f, 0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a,
  0x0153, 0x9d, 0x017e, 0x0178,
];

const REVERSE = new Map<number, number>();
HIGH.forEach((cp, i) => REVERSE.set(cp, 0x80 + i));

export function decodeCp1252(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b >= 0x80 && b < 0xa0 ? HIGH[b - 0x80] : b);
  return s;
}

/** Characters outside Windows-1252 become '?'. */
export function encodeCp1252(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80 || (c >= 0xa0 && c < 0x100)) out[i] = c;
    else out[i] = REVERSE.get(c) ?? 0x3f;
  }
  return out;
}
