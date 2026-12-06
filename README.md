# eDeltaCAD

A clone of the abandoned DeltaCAD program. Open Source for those who were left behind. Open, save, edit, and create new CAD files in the same easy to use interface.

eDeltaCAD aims to work exactly like DeltaCad 8: the same menus (word for word), the same tabbed toolbar and button bitmaps, the same status bar, keyboard shortcuts and dialogs, and the same `.DC` drawing files.

## Status

This is an early version. It can:

- Open DeltaCad `.DC` drawings (format versions 7.x and 8.x) and display them: lines, circles, arcs, ellipses, rectangles, polygons, curves, fills and hatching, text, dimensions and symbol inserts.
- Start a new drawing from the templates in DeltaCad's `New` folder.
- Save drawings back as `.DC` files (Save, Save As). An unchanged drawing is written back byte for byte, so nothing in old files is lost.
- Zoom and pan the way DeltaCad does: View All, Zoom In/Out, View Box, Center on Point, Previous, Set View Scale, bookmarks, mouse wheel and middle-click, scroll bars, Ctrl/Shift+arrow keys.
- Show up to nine drawings in windows that maximize, tile and cascade.
- Draw: points; lines (two point, continued, horizontal, vertical, angled, perpendicular, parallel); circles (center-radius, box, three point, two point, parallel); arcs (center, three point, two point); ellipses; rectangles, parallelograms, triangles, multi-sided shapes and polygons; splines; single line, multi-line (wrapped to a margin), curved, spline and parallel spline text, with the Text tab's insertion point and justification (Xyz), angle and spacing (More) and Reset buttons. Each command follows DeltaCad's input loop: click, type X,Y or a number on the Data Entry Line (feet and inches, fractions and expressions work), Enter or right click for the default, F2 for offsets, Esc to back out.
- Dimension: horizontal, vertical, angled, angled with angled extension lines, text pointer arrow, diameter, radius, angle, point-to-point, X,Y coordinate, arc length, length and area, using the Dimension tab's precision (decimal, fractions or feet and inches) and arrow direction. They are stored exactly as DeltaCad stores them, so the original program opens them.
- Snap to the nearest object point, to the grid or not at all, with the one-shot center and midpoint snaps.
- Select by clicking, by box or by polygon (Ctrl+click toggles), then move or copy, rotate (including `angle,count` copies), scale, mirror, erase, nudge with the arrow keys, cut, copy and paste. Erase single objects and change the z-order from the Edit tab.
- Edit tab: Edit Object (DeltaCad's Edit Line, Point, Circle, Text, Curved Text, Spline Text, Dim and Shape dialogs, laid out from the program's own dialog resources), Copy Properties, Move an Object Point, Slide an Endpoint (to a point, an intersecting line or a typed length), Create Corner, Chamfer and Radius, and Split. Shapes are turned into lines first, as DeltaCad does.
- Group selected objects into a named group, edit a group's insertion point, scale and angle (DeltaCad's Edit Group dialog), and ungroup it.
- File > Symbols: browse DeltaCad's own symbol libraries (`.SYM`) by file, section and name with a preview, then place the symbol like a paste. Add Symbol, Delete Symbol, Copy Symbol, Rename Symbol and New Symbol File change the libraries, written in DeltaCad's own format so the original program reads them.
- File > Export > Image File from screen saves the window as a JPG, BMP or PNG file at screen resolution or 72 to 2400 dpi.
- Layers: View > Set Layer (new, delete, rename, make current, on/off, all on, all off except one), View > View Layer, and Change Layer of selected objects. Objects on layers that are off are hidden and cannot be picked or snapped to; the on/off bits are saved in the file as DeltaCad saves them.
- Grid: View > Grid and Options > Grid (spacing, base, X/Y or isometric, visible points or lines, size, colour, display every n points) with Snap to Grid following it. Options > Background Color switches between white and black.
- Options: Drawing Scale/Units (scale buttons, 31 unit types, custom units, coordinates rescaled when the units change), Drawing Data (dimension, line, arrow, hatch and thickness values stored in the drawing), and the startup options for the Point, Line, Circle, Shapes, Text, Dimension and Spline tabs (kept in the browser), plus Reset Options.
- Printing: File > Set Print Region (named regions with their own area, print layers, scale or fit, orientation and a page preview, saved in the drawing), Print (all regions, one region or the active window, black and white), Print Preview with paging, and Printer Setup for the paper size. Regions larger than a sheet print across several sheets.
- File > Import and Export of DXF (any AutoCAD release in, R12 out, so every CAD program reads it) and DXB. Layers, colours, line types, heavy lines, text, groups (as blocks), splines, ellipses, polylines with arcs and solid fills come across; dimensions, curved text and hatching are exported as the lines, arrows and text DeltaCad draws. Dropping a .DXF or .DXB file on the window imports it.
- File > Import > DWG reads AutoCAD DWG files (R14 to 2018 and later) with [LibreDWG](https://www.gnu.org/software/libredwg/), compiled to WebAssembly and downloaded only the first time it is used. DWG export is not available yet: the browser build of LibreDWG cannot write DWG, so use DXF to send drawings to AutoCAD.
- Macros: DeltaCad's BASIC macro language (the Cypress Enable dialect: Sub and Function, ByRef and ByVal, arrays, user types, Select Case, On Error, Begin Dialog dialogs, MsgBox and InputBox, string, maths and date functions) with all 153 of DeltaCad's `dc...` macro functions for creating objects, setting parameters, selecting, walking and reading objects, layers, print regions, views and files. Run Macro, Edit Macro (an editor with line numbers, syntax check and error lines), Create New Macro and Macro Help (DeltaCad's function reference) are on the Macro tab and under Options > Macro. DeltaCad's twelve sample macros (Gears, Spiral, Calendar, Airfoil...) are on the list; macros you write or open from a `.bas` file are kept in the browser and can be saved back to a file. Everything a macro changes is one undo step.
- Undo and redo every change.

Commands that are not built yet are shown greyed out in the menus.

In Chrome and Edge, Save writes straight back to the file you opened. Other browsers download the saved drawing instead.

## Running it

You need [Node.js](https://nodejs.org/) 20 or later.

```sh
npm install
npm run dev        # starts the app at http://localhost:5173
npm test           # runs the test suite
npm run build      # builds a static site into dist/
```

Open a drawing with **File > Open** (Ctrl+O), or drag `.DC` files onto the window. The sample drawings that came with DeltaCad are in `public/samples/`; `http://localhost:5173/?open=samples/HOUSE.DC` opens one directly.

In a web browser a few of DeltaCad's shortcuts (Ctrl+N, Ctrl+W, Ctrl+F4) are taken by the browser itself. The Windows version frees them.

## Windows version

Download it from the [latest release](https://github.com/edeltakilo/eDeltaCAD/releases/tag/latest): `eDeltaCAD-Setup` installs it (with a Start menu entry, and `.DC` files open in eDeltaCAD when double-clicked), `eDeltaCAD-Portable` runs without installing. It is built from every change to `main` by `.github/workflows/windows.yml`.

It is the same app in an [Electron](https://www.electronjs.org/) window (`electron/`), plus what a web page can't do:

- Open and Save use the Windows file dialogs and real paths, so Save writes back to the file it opened, and drawings open from Explorer or the command line.
- Macros read and write real files: `Open ... For Output`, `dcOpenDrawing`, `dcSaveAs`, `dcExportScreentoBMPFile` and `dcExportScreentoJPGFile` take Windows paths, and `dcExecuteCommand` runs Windows commands. Relative file names are in `Documents\eDeltaCAD`.
- Symbol files are real files in `Documents\eDeltaCAD\Symbols`, where DeltaCad's libraries are copied on first start; macros can name any other path.

To run or build it yourself:

```sh
npm run desktop    # builds the app and opens it in Electron
npm run dist:win   # builds the installer and portable .exe into release/ (on Windows)
```

## Project layout

| Path | What it holds |
| --- | --- |
| `src/format/` | `.DC` files: container (`container.ts`), reader (`reader.ts`), writer (`writer.ts`), data model (`types.ts`) |
| `src/render/` | Turning drawings into screen output: geometry, viewport, Canvas renderer |
| `src/edit/` | Building and transforming entities, hit testing |
| `src/tools/` | Drawing and editing commands (`draw.ts`, `select.ts`) |
| `electron/` | The Windows version: the Electron main process and the bridge to files and commands (`src/desktop.ts` on the page side) |
| `src/ui/` | The DeltaCad window: menu bar, toolbar, status bar, drawing windows, dialogs |
| `src/ui/menuData.ts` | Menus and accelerators as compiled into DELTACAD.EXE (generated by `tools/gen_menus.py`) |
| `public/icons/` | DeltaCad's original toolbar bitmaps |
| `public/new/` | Templates for File > New |
| `tests/` | Tests, including all 39 sample drawings in `tests/fixtures/samples/` |
| `docs/FILE_FORMAT.md` | What is known about the `.DC` format |

## Licence

GNU General Public License v3 or later, see [LICENSE](LICENSE). DeltaCad is a trademark of Midnight Software; this project is not affiliated with them.
