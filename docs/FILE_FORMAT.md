# The DeltaCad .DC file format

This describes what eDeltaCAD knows about `.DC` drawings. The reader in `src/format/` follows it, and the tests check it against all 39 sample drawings.

All integers are little-endian.

## Container

| Offset | Size | Contents |
| --- | --- | --- |
| 0 | 3 | Magic `MCB` |
| 3 | 1 | Major version (7 or 8) |
| 4 | 1 | Minor version; full version = major x 100 + minor (700, 701, 800) |
| 5 | 77 | XOR key, stored in the clear |
| 82 | 4 | Block 1 compressed length *c* |
| 86 | 4 | Block 1 uncompressed length *u* |
| 90 | *c* | Block 1: obfuscated zlib stream |
| ... | | More blocks, each with its own length pair, until end of file |

DeltaCad writes at most 150,000 payload bytes per block.

**Obfuscation.** The key is split into eight sub-keys of lengths 2, 3, 5, 7, 11, 13, 17 and 19 (at offsets 0, 2, 5, 10, 17, 28, 41, 58). Data byte *n*, counted from the first data byte and continuing across blocks, is XORed with `subkey_p[n mod p]` for each prime *p*. Length fields are not obfuscated. The result is a plain zlib stream.

## Payload

Version 8 stores coordinates as doubles, colours as 3 bytes (0xBBGGRR) and text as UTF-16LE. Version 7 stores coordinates as int32 in 1/10,000 units, colours as a 1-byte palette index and text as Windows-1252. Below, **C** is a coordinate and **str(n)** is n characters.

1. **Thumbnail:** int32 total, int32 width, int32 height, int32 n, n bytes.
2. **Settings:** f64 drawing scale; C, C origin; 18 f64 line data; C; int32; f64; 5 C; int32. Then if version >= 3.01: C + 3 int32; >= 4.00: 2 f64; >= 6.00: str(16), str(16), int32, 4 bytes; >= 8.00: 32 custom colours (3 bytes each), int32 n + str(n) units name, f64 units scale.
3. **Header ints:** int32, then 8 int32.
4. **Layers:** int32 count; per layer 1 byte flags + (str(16) before 4.00, else int32 n + str(n)) name.
5. **Named views:** int32 current layer, int32 count; per entry 3 bytes, str(16) name, 2 bytes, colour, 1 byte, f64 scale, rect, 8 int32.
6. **Fonts:** int32 count; per font 8 int32 (weight is the 5th, italic the 6th) and str(32) face name.
7. **Objects** until end of data. Type byte 0x0F starts a group (symbol) definition: int32 id, then str(32) name before 7.01 or str(256) from 7.01. Every object after it belongs to that group.

### Settings values identified so far

Line data (paper inches), matching DeltaCad's Drawing Data dialog defaults:

| Index | Default | Meaning |
| --- | --- | --- |
| 1, 2, 3 | 0.005, 0.01, 0.02 | Thin, Normal, Thick line thickness (Heavy and Wide are the two f64 added in 4.00: 0.075, 0.15) |
| 4, 5 | 0.125, 0.0625 | Phantom dash, gap |
| 6, 7 | 0.125, 0.0625 | Center dash, gap |
| 8, 9 | 0.125, 0.03125 | Hidden dash, gap |
| 10, 11 | 0.25, 0.0625 | Cutting dash, gap |
| 12, 13 | 0.0625, 0.0625 | Stitch dash, gap |
| 14, 15 | 0.1, 0.25 | Break gap, width |
| 16, 17 | 0.25, 1.5 | Variable length part of line, min and max |

The f64 after the first int32 is the arrow length-to-width ratio (3.0), followed by dimension extension gap, extra extension, text gap, horizontal leader and short arrow length. The C before it is the arrow length (0.1875). The C added in 3.01 is the cross-hatch spacing (0.1).

## Objects

Every object starts with: type byte, line type, line weight, flags, colour, layer index, C size, rect. Version 7 stores the rect as four int32 (x1, y1, x2, y2); version 8 as four doubles (x, y, w, h) meaning x1 = x, y1 = y + h, x2 = x + w, y2 = y.

**Line type:** 0 Solid, 1 Hidden, 2 Center, 3 Phantom, 4 Cutting, 5 Break, 6 Stitch, 7 Arrow, 8 Two Arrow, 9 Filled, 10 and above Hatched. For dimensions this byte holds the dimension kind instead (0 horizontal, 1 vertical, ...).

**Line weight:** 0 Thin, 1 Normal, 2 Thick, 3 Heavy, 4 Wide.

**Colour palette** (version 7 index), from DELTACAD.EXE: 0 black, 1 red, 2 green, 3 yellow, 4 blue, 5 magenta, 6 dark red, 7 grey, 8 light grey, 9 cyan, 10 dark green, 11 olive, 12 navy, 13 purple, 14 teal, 15 white.

| Type | Object | Fields after the common header |
| --- | --- | --- |
| 0x00 | Point | none; position is (x1, y1) |
| 0x01 | Line | none. The rect is normalised (x1 <= x2, y1 >= y2); flag bits 0-1 give the direction: 0 horizontal, 1 vertical, 2 rising from (x1, y2) to (x2, y1), 3 falling from (x1, y1) to (x2, y2) |
| 0x02 | Circle or ellipse | none; the rect is its bounding box |
| 0x03 | Rectangle | none |
| 0x04 | Text | int32 n, int32 font index, C width, int32 line count, 6 C (x, y, char spacing, line spacing, angle, height in points), int32 justification flags, str(n). Version 7 stores angle in tenths of a degree and height in tenths of a point |
| 0x05 | Dimension | int32 n, int32, C, int32, 9 C (end A x, y, end B x, y, text x, y, text height in points, dimension line angle, extension line angle), version 8 only int32 + f64, then str(n) |
| 0x09 | Arc | 8 C (centre x, y, start x, y, end x, y, radius 1, radius 2), int32, f64 sweep in degrees. Arcs run counter-clockwise; start = end is a full circle |
| 0x0A | Rotated ellipse | 2 C radii, int32, 2 f64 (cos, sin of rotation); centre is the rect centre |
| 0x0B | Rotated elliptical arc | 8 C as 0x09, int32, 3 f64 (cos, sin, sweep) |
| 0x0C | Polygon | int32 n, n points |
| 0x0E | Curve | int32 n segments, 3n + 1 points: a chain of cubic Bezier curves |
| 0x10 | Symbol insert | int32 group id, C x, C y, f64 scale, C angle, int32 |
| 0x14 | Picture | int32 n, 3 f64, 2 int32, 4 f64, int32, n bytes (no samples) |
| 0x15 | Text variant | int32 n, int32, 6 C, int32, str(n) (no samples) |
| 0x18 | Spline text | int32 n, int32, 2 C, int32, int32 m, m points, str(n) (no samples) |

The rect of a text object bounds the (possibly rotated) text box, and its `width` is the measured width of the longest line, so text can be drawn at exactly the size DeltaCad used.

## Still to confirm

- The meaning of the remaining settings values and header ints.
- The int32 after arc geometry (always 0 except in a few arcs).
- Text justification flag bits beyond left (0), centre (2) and right (4).
- The object flags byte above bit 1 (for lines, bits 0-1 are the direction).
- The three object types with no samples.

A few single-object drawings saved from a working copy of DeltaCad would settle most of these.
