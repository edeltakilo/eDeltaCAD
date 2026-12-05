/**
 * In-memory model of a DeltaCAD drawing, mirroring the .DC file layout.
 *
 * The model keeps every field the file stores, including ones whose meaning
 * is not yet known, so that a drawing can be saved back without losing data.
 * Field names marked "unknown" are placeholders until their meaning is
 * confirmed (see docs/FILE_FORMAT.md).
 */

/** Colour as stored: a palette index (version 7) or a 24-bit 0xBBGGRR value (version 8). */
export type DcColor = { kind: 'index'; value: number } | { kind: 'rgb'; value: number };

/** A rectangle as DeltaCAD uses it: two corners, y1 is the top for boxes. */
export interface DcRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface DcPoint {
  x: number;
  y: number;
}

/**
 * A fixed-length or length-prefixed string. `text` is the visible value (cut at the
 * first NUL). `raw` keeps the full stored characters, including padding after the
 * NUL, so a save can reproduce the original bytes.
 */
export interface DcString {
  text: string;
  raw: string;
}

export interface DcThumbnail {
  total: number;
  width: number;
  height: number;
  data: Uint8Array;
}

export interface DcLayer {
  flags: number;
  name: DcString;
}

/** Entries of the second header table (named views; meaning still being confirmed). */
export interface DcView {
  bytes3: [number, number, number];
  name: DcString;
  bytes2: [number, number];
  color: DcColor;
  byte3: number;
  scale: number;
  rect: DcRect;
  rectRaw?: [number, number, number, number];
  ints: number[];
}

export interface DcFont {
  /** Windows LOGFONT fields: height, width, escapement, orientation, weight, italic, charset, ... */
  logfont: number[];
  face: DcString;
}

export interface DcHeader {
  thumbnail: DcThumbnail;
  scale: number;
  origin: DcPoint;
  settingsF: number[];
  settingsA: number;
  settingsB: number;
  settingsG0: number;
  settingsG: number[];
  settingsH: number;
  /** version >= 3.01 */
  settingsC?: { c: number; i: [number, number, number] };
  /** version >= 4.00 */
  settingsD?: [number, number];
  /** version >= 6.00 */
  str16a?: DcString;
  str16b?: DcString;
  settingsE?: number;
  settingsF4?: [number, number, number, number];
  /** version >= 8.00: 32-entry colour table */
  palette?: number[];
  units?: DcString;
  unitScale?: number;
  current: number;
  ints8: number[];
  layers: DcLayer[];
  currentLayer: number;
  views: DcView[];
  fonts: DcFont[];
}

/** Entity type codes as stored in the file. */
export const EntityType = {
  Point: 0x00,
  Line: 0x01,
  Ellipse: 0x02,
  Box: 0x03,
  Text: 0x04,
  Dimension: 0x05,
  Arc: 0x09,
  RotatedEllipse: 0x0a,
  RotatedArc: 0x0b,
  Shape: 0x0c,
  Spline: 0x0e,
  GroupStart: 0x0f,
  Insert: 0x10,
  Picture: 0x14,
  CText: 0x15,
  SpText: 0x18,
} as const;

/** Fields every entity record starts with. */
export interface DcEntityBase {
  lineType: number;
  lineWeight: number;
  flags: number;
  color: DcColor;
  layer: number;
  /** Largest extent of the object, as stored. */
  size: number;
  rect: DcRect;
  /** Version 8 stores rects as (x, y, w, h) doubles; kept so a save reproduces them exactly. */
  rectRaw?: [number, number, number, number];
}

export interface DcPointEntity extends DcEntityBase { type: 0x00 }
export interface DcLineEntity extends DcEntityBase { type: 0x01 }
export interface DcEllipseEntity extends DcEntityBase { type: 0x02 }
export interface DcBoxEntity extends DcEntityBase { type: 0x03 }

export interface DcArcEntity extends DcEntityBase {
  type: 0x09;
  center: DcPoint;
  start: DcPoint;
  end: DcPoint;
  /** First radius value (along the arc's own x axis once rotated). */
  rx: number;
  /** Second radius value. */
  ry: number;
  /** unknown: probably direction or arrowheads */
  i: number;
  angle: number;
}

export interface DcRotatedEllipseEntity extends DcEntityBase {
  type: 0x0a;
  radiusX: number;
  radiusY: number;
  i: number;
  cos: number;
  sin: number;
}

export interface DcRotatedArcEntity extends DcEntityBase {
  type: 0x0b;
  center: DcPoint;
  start: DcPoint;
  end: DcPoint;
  /** First radius value (along the arc's own x axis once rotated). */
  rx: number;
  /** Second radius value. */
  ry: number;
  i: number;
  cos: number;
  sin: number;
  angle: number;
}

export interface DcShapeEntity extends DcEntityBase {
  type: 0x0c;
  points: DcPoint[];
}

export interface DcSplineEntity extends DcEntityBase {
  type: 0x0e;
  /** Chain of cubic Bezier segments: 3n + 1 points. */
  points: DcPoint[];
}

export interface DcTextEntity extends DcEntityBase {
  type: 0x04;
  i1: number;
  width: number;
  i2: number;
  x: number;
  y: number;
  charSpacing: number;
  lineSpacing: number;
  /** degrees */
  angle: number;
  /** points */
  height: number;
  textFlags: number;
  text: DcString;
}

export interface DcCTextEntity extends DcEntityBase {
  type: 0x15;
  i1: number;
  geom: number[];
  i3: number;
  text: DcString;
}

export interface DcSpTextEntity extends DcEntityBase {
  type: 0x18;
  i1: number;
  geom: [number, number];
  i2: number;
  points: DcPoint[];
  text: DcString;
}

export interface DcDimensionEntity extends DcEntityBase {
  type: 0x05;
  i1: number;
  d1: number;
  i2: number;
  /** 9 values: end A (x, y), end B (x, y), text position (x, y), then extension/angle values */
  geom: number[];
  /** version 8 only */
  i3?: number;
  d2?: number;
  text: DcString;
}

export interface DcInsertEntity extends DcEntityBase {
  type: 0x10;
  group: number;
  x: number;
  y: number;
  scale: number;
  /** degrees */
  angle: number;
  i: number;
}

export interface DcPictureEntity extends DcEntityBase {
  type: 0x14;
  d3: [number, number, number];
  i2: [number, number];
  d4: [number, number, number, number];
  i: number;
  data: Uint8Array;
}

export type DcEntity =
  | DcPointEntity
  | DcLineEntity
  | DcEllipseEntity
  | DcBoxEntity
  | DcArcEntity
  | DcRotatedEllipseEntity
  | DcRotatedArcEntity
  | DcShapeEntity
  | DcSplineEntity
  | DcTextEntity
  | DcCTextEntity
  | DcSpTextEntity
  | DcDimensionEntity
  | DcInsertEntity
  | DcPictureEntity;

/** A group (symbol) definition: its entities are drawn wherever an Insert names its id. */
export interface DcGroup {
  id: number;
  name: DcString;
  entities: DcEntity[];
}

export interface DcDrawing {
  /** major * 100 + minor, e.g. 700, 701, 800 */
  version: number;
  /** The 77-byte XOR key the file was saved with. */
  key: Uint8Array;
  header: DcHeader;
  entities: DcEntity[];
  groups: DcGroup[];
}
