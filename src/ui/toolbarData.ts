/**
 * The tabbed toolbar, as laid out in DeltaCad: one tab per command family.
 * Each button uses one 20x17 cell of the tab's original bitmap strip and sends
 * the same command id as the matching menu item.
 */

export type ToolbarControl =
  | { kind: 'color' }
  | { kind: 'lineType'; fills?: boolean }
  | { kind: 'lineWeight' }
  | { kind: 'pointWeight' }
  | { kind: 'toggle'; label: string; id: string }
  | { kind: 'button'; label: string; id: string }
  | { kind: 'layer' }
  | { kind: 'font' }
  | { kind: 'fontStyle' }
  | { kind: 'textHeight' }
  | { kind: 'precision' }
  | { kind: 'arrowDirection' }
  | { kind: 'sample' }
  | { kind: 'macroList' };

export interface ToolbarButton {
  /** Menu command id this button runs. */
  id: number;
  tip: string;
}

export interface ToolbarTab {
  name: string;
  /** Function key that selects the tab, if any. */
  key?: string;
  icons: string;
  buttons: ToolbarButton[];
  controls: ToolbarControl[];
}

const drawProps: ToolbarControl[] = [{ kind: 'color' }, { kind: 'lineType' }, { kind: 'lineWeight' }];
const fillProps: ToolbarControl[] = [{ kind: 'color' }, { kind: 'lineType', fills: true }, { kind: 'lineWeight' }];

export const TOOLBAR_TABS: ToolbarTab[] = [
  {
    name: 'Select',
    key: 'F3',
    icons: 'IDB_SELECT',
    buttons: [
      { id: 8037, tip: 'Select objects' },
      { id: 8049, tip: 'Select objects in polygon' },
      { id: 8038, tip: 'Set base point' },
      { id: 8039, tip: 'Move selected objects' },
      { id: 8040, tip: 'Rotate selected objects' },
      { id: 8041, tip: 'Mirror selected objects' },
      { id: 8042, tip: 'Scale selected objects' },
      { id: 8043, tip: 'Group selected objects' },
      { id: 8044, tip: 'Erase selected objects' },
      { id: 8045, tip: 'Change selected text' },
      { id: 8046, tip: 'Change layer of selected objects' },
      { id: 8030, tip: 'Paste from clipboard' },
      { id: 8048, tip: 'Slide endpoints of selected lines' },
    ],
    controls: [
      { kind: 'color' },
      { kind: 'toggle', label: 'Copy', id: 'copy' },
      { kind: 'lineType' },
      { kind: 'lineWeight' },
      { kind: 'button', label: 'Options', id: 'selectOptions' },
      { kind: 'button', label: 'Misc', id: 'misc' },
    ],
  },
  {
    name: 'Edit',
    key: 'F4',
    icons: 'IDB_EDIT',
    buttons: [
      { id: 8051, tip: 'Edit object data' },
      { id: 8052, tip: 'Copy properties' },
      { id: 8053, tip: 'Move an object point' },
      { id: 8054, tip: 'Erase an object' },
      { id: 8055, tip: 'Slide an endpoint' },
      { id: 8056, tip: 'Create corner' },
      { id: 8057, tip: 'Create chamfer' },
      { id: 8058, tip: 'Create radius' },
      { id: 8059, tip: 'Split' },
      { id: 8060, tip: 'Z-order top' },
      { id: 8061, tip: 'Z-order bottom' },
      { id: 8062, tip: 'Calculator' },
    ],
    controls: [],
  },
  {
    name: 'View',
    key: 'F5',
    icons: 'IDB_VIEW',
    buttons: [
      { id: 8144, tip: 'View box' },
      { id: 8145, tip: 'Center view on point' },
      { id: 8142, tip: 'View all' },
      { id: 8146, tip: 'Previous view' },
      { id: 8143, tip: 'Set view scale' },
      { id: 8148, tip: 'View a single layer' },
      { id: 8141, tip: 'Zoom out' },
      { id: 8140, tip: 'Zoom in' },
      { id: 8152, tip: 'Grid' },
    ],
    controls: [
      { kind: 'button', label: 'Find Drawing', id: 'findDrawing' },
      { kind: 'button', label: 'Layer', id: 'layerDialog' },
      { kind: 'layer' },
    ],
  },
  {
    name: 'Point',
    key: 'F6',
    icons: 'IDB_POINT',
    buttons: [
      { id: 8064, tip: 'Point' },
      { id: 8065, tip: 'Equally spaced points' },
      { id: 8066, tip: 'All points in an object' },
      { id: 8067, tip: 'Mid-points' },
    ],
    controls: [
      { kind: 'color' },
      { kind: 'pointWeight' },
      { kind: 'toggle', label: 'Perm', id: 'perm' },
      { kind: 'toggle', label: 'Temp', id: 'temp' },
      { kind: 'button', label: 'Erase Temp', id: 'eraseTemp' },
    ],
  },
  {
    name: 'Line',
    key: 'F7',
    icons: 'IDB_LINE',
    buttons: [
      { id: 8070, tip: 'Line between two points' },
      { id: 8071, tip: 'Continued line' },
      { id: 8072, tip: 'Horizontal line' },
      { id: 8073, tip: 'Vertical line' },
      { id: 8074, tip: 'Angled line' },
      { id: 8075, tip: 'Perpendicular line' },
      { id: 8076, tip: 'Parallel line' },
    ],
    controls: drawProps,
  },
  {
    name: 'Circle',
    key: 'F8',
    icons: 'IDB_CIRCLE',
    buttons: [
      { id: 8079, tip: 'Circle by center and radius' },
      { id: 8080, tip: 'Circle in a box' },
      { id: 8081, tip: 'Circle through three points' },
      { id: 8082, tip: 'Circle tangent to three lines' },
      { id: 8083, tip: 'Arc by center and radius' },
      { id: 8084, tip: 'Arc through three points' },
      { id: 8085, tip: 'Ellipse' },
      { id: 8086, tip: 'Ellipse in a parallelogram' },
      { id: 8087, tip: 'Elliptical arc' },
      { id: 8088, tip: 'Parallel circle' },
      { id: 8089, tip: 'Two point circle' },
      { id: 8090, tip: 'Two point 180 degree arc' },
    ],
    controls: fillProps,
  },
  {
    name: 'Shapes',
    key: 'F9',
    icons: 'IDB_SHAPES',
    buttons: [
      { id: 8093, tip: 'Rectangle by corners' },
      { id: 8094, tip: 'Rectangle by center' },
      { id: 8095, tip: 'Parallelogram' },
      { id: 8096, tip: 'Triangle' },
      { id: 8097, tip: 'Multi-sided shape' },
      { id: 8098, tip: 'Polygon' },
      { id: 8099, tip: 'Add a point to a shape' },
      { id: 8100, tip: 'Remove a point from a shape' },
      { id: 8101, tip: 'Move a point of a shape' },
      { id: 8102, tip: 'Parallel shape' },
    ],
    controls: fillProps,
  },
  {
    name: 'Text',
    key: 'F10',
    icons: 'IDB_TEXT',
    buttons: [
      { id: 8105, tip: 'Single line text' },
      { id: 8106, tip: 'Multi line text' },
      { id: 8107, tip: 'Curved text' },
      { id: 8108, tip: 'Spline text' },
      { id: 8109, tip: 'Parallel spline text' },
    ],
    controls: [
      { kind: 'font' },
      { kind: 'fontStyle' },
      { kind: 'textHeight' },
      { kind: 'color' },
      { kind: 'button', label: 'Xyz', id: 'textInsertion' },
      { kind: 'button', label: 'More', id: 'textMore' },
      { kind: 'button', label: 'Reset', id: 'textReset' },
      { kind: 'sample' },
    ],
  },
  {
    name: 'Dimension',
    key: 'F11',
    icons: 'IDB_DIM',
    buttons: [
      { id: 8112, tip: 'Horizontal dimension' },
      { id: 8113, tip: 'Vertical dimension' },
      { id: 8114, tip: 'Angled dimension' },
      { id: 8115, tip: 'Angled dimension with angled extension lines' },
      { id: 8116, tip: 'Text pointer arrow' },
      { id: 8117, tip: 'Diameter dimension' },
      { id: 8118, tip: 'Radius dimension' },
      { id: 8119, tip: 'Angle dimension' },
      { id: 8120, tip: 'Point-to-point dimension' },
      { id: 8121, tip: 'X,Y coordinate dimension' },
      { id: 8122, tip: 'Arc length dimension' },
      { id: 8123, tip: 'Length of an object' },
      { id: 8124, tip: 'Area of an object' },
    ],
    controls: [
      { kind: 'color' },
      { kind: 'precision' },
      { kind: 'arrowDirection' },
      { kind: 'button', label: 'Font', id: 'dimFont' },
    ],
  },
  {
    name: 'Spline',
    icons: 'IDB_SPLINE',
    buttons: [
      { id: 8128, tip: 'Spline' },
      { id: 8129, tip: 'Continuous (closed) spline' },
      { id: 8130, tip: 'Add a point to a spline' },
      { id: 8131, tip: 'Remove a point from a spline' },
      { id: 8132, tip: 'Move a point of a spline' },
      { id: 8133, tip: 'Parallel spline' },
    ],
    controls: drawProps,
  },
  {
    name: 'Macro',
    icons: 'IDB_MACRO',
    buttons: [{ id: 8157, tip: 'Macro list' }],
    controls: [
      { kind: 'macroList' },
      { kind: 'button', label: 'Run Macro', id: 'runMacro' },
      { kind: 'button', label: 'Edit Macro', id: 'editMacro' },
      { kind: 'button', label: 'Create New Macro', id: 'newMacro' },
      { kind: 'button', label: 'Macro Help', id: 'macroHelp' },
    ],
  },
];

export const LINE_TYPES = ['Solid', 'Hidden', 'Center', 'Phantom', 'Cutting', 'Break', 'Stitch', 'Arrow', 'Two Arrow'];
export const FILL_TYPES = ['Filled', 'Hatched'];
export const LINE_WEIGHTS = ['Thin', 'Normal', 'Thick', 'Heavy', 'Wide'];
export const DIM_PRECISIONS = [
  '0', '.1', '.01', '.001', '.0001',
  '3 1/2', '3 1/4', '3 1/8', '3 1/16', '3 1/32', '3 1/64',
  '4\'-3"', '4\'-3 1/2"', '4\'-3 1/4"', '4\'-3 1/8"', '4\'-3 1/16"', '4\'-3 1/32"', '4\'-3 1/64"',
];
export const TEXT_HEIGHTS = ['other', '6', '7', '8', '9', '10', '11', '12', '14', '16', '18', '20', '22', '24', '26', '28', '36', '48', '72', 'other'];
