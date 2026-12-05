/**
 * Layers: View > Set Layer (DeltaCad's Layer dialog), View > View Layer and
 * Select > Change Layer, laid out from the program's dialog resources.
 */
import { layerIsOn, setLayerOn, type DrawingDocument, type LayerState } from '../document';
import type { DcEntity, DcGroup, DcLayer } from '../format/types';
import { EntityType } from '../format/types';
import { messageBox } from './dialogs';
import { openResDialog, type ResDialog } from './resDialog';

/** DeltaCad draws on up to 256 layers. */
export const MAX_LAYERS = 256;

const layerName = (s: string) => ({ text: s, raw: s });

function nextId(layers: DcLayer[]): number {
  for (let id = 0; id < MAX_LAYERS; id++) if (!layers.some((l) => l.flags === id)) return id;
  return -1;
}

async function askName(title: string, value: string): Promise<string | null> {
  let out: string | null = null;
  await openResDialog(
    '400',
    (d) => {
      d.root.parentElement!.querySelector('.dlg-title span')!.textContent = title;
      d.setText(401, value);
      d.el<HTMLInputElement>(401).select();
    },
    undefined,
    (d) => {
      out = d.text(401).trim();
    },
  );
  return out;
}

/** The Layer dialog. Every change is applied at once (and is one undo step). */
export async function layerDialog(doc: DrawingDocument): Promise<void> {
  const st = (): LayerState => doc.layerState;
  const fill = (d: ResDialog, sel?: number) => {
    const s = st();
    const keep = sel ?? Math.max(0, d.selected(301));
    d.options(
      301,
      s.layers.map((l) => `${layerIsOn(s.layersOn, l.flags) ? 'ON ' : 'OFF'} ${l.name.text}`),
      keep,
    );
    d.setText(306, s.layers[s.currentLayer]?.name.text ?? '');
  };
  const apply = (label: string, s: LayerState, ents?: DcEntity[]) => doc.commitLayers(label, s, ents);
  const dupe = (name: string, except = -1) => st().layers.some((l, i) => i !== except && l.name.text.toLowerCase() === name.toLowerCase());
  await openResDialog(
    '300',
    (d) => {
      fill(d, st().currentLayer);
      d.hide(2601);
      d.el<HTMLSelectElement>(301).addEventListener('dblclick', () => (d.el(307) as HTMLButtonElement).click());
    },
    (id, d) => {
      const s = st();
      const i = d.selected(301);
      const l = s.layers[i];
      switch (id) {
        case 8:
          d.close('ok');
          return true;
        case 302:
        case 303:
          if (l) apply('Layer on/off', { ...s, layersOn: setLayerOn(s.layersOn, l.flags, id === 302) });
          break;
        case 309: {
          let on = s.layersOn;
          for (const x of s.layers) on = setLayerOn(on, x.flags, true);
          apply('All layers on', { ...s, layersOn: on });
          break;
        }
        case 311: {
          if (!l) break;
          let on = s.layersOn;
          for (const x of s.layers) on = setLayerOn(on, x.flags, x === l);
          apply('All layers off', { ...s, layersOn: on });
          break;
        }
        case 307:
          if (l) apply('Current layer', { ...s, currentLayer: i, layersOn: setLayerOn(s.layersOn, l.flags, true) });
          break;
        case 304:
          void (async () => {
            const id = nextId(s.layers);
            if (id < 0) return void messageBox(`A drawing can have at most ${MAX_LAYERS} layers.`);
            const name = await askName('New Layer', '');
            if (!name) return;
            if (dupe(name)) return void messageBox(`There is already a layer named ${name}.`);
            const now = st();
            const layers = [...now.layers, { flags: id, name: layerName(name) }];
            apply('New layer', { layers, layersOn: setLayerOn(now.layersOn, id, true), currentLayer: layers.length - 1 });
            fill(d, layers.length - 1);
          })();
          return true;
        case 308:
          void (async () => {
            if (!l) return;
            const name = await askName('Rename Layer', l.name.text);
            if (!name || name === l.name.text) return;
            if (dupe(name, i)) return void messageBox(`There is already a layer named ${name}.`);
            const now = st();
            apply('Rename layer', { ...now, layers: now.layers.map((x, k) => (k === i ? { ...x, name: layerName(name) } : x)) });
            fill(d);
          })();
          return true;
        case 305:
          void (async () => {
            if (!l) return;
            if (s.layers.length <= 1) return void messageBox('The last layer may not be deleted.');
            if (i === s.currentLayer) return void messageBox('The current layer may not be deleted.');
            let ents = doc.drawing.entities;
            if (ents.some((e) => e.layer === i)) {
              const r = await openResDialog('9005', () => {}, (b, dd) => {
                if (b === 10061) dd.close('move');
                return true;
              });
              if (r !== 'move') return;
              ents = ents.map((e) => (e.layer === i ? { ...e, layer: s.currentLayer } : e));
            }
            // Objects refer to layers by position, so those after the deleted one move down.
            ents = ents.map((e) => (e.layer > i ? { ...e, layer: e.layer - 1 } : e));
            const layers = s.layers.filter((_, k) => k !== i);
            apply('Delete layer', { layers, layersOn: setLayerOn(s.layersOn, l.flags, false), currentLayer: s.currentLayer > i ? s.currentLayer - 1 : s.currentLayer }, ents);
            fill(d, Math.min(i, layers.length - 1));
          })();
          return true;
      }
      fill(d);
      return true;
    },
    () => {
      // Enter closes, like the Close button.
    },
  );
}

/** View > View Layer: pick a layer to show on its own. Resolves the layer, or null. */
export async function viewLayerDialog(doc: DrawingDocument): Promise<number | null> {
  let out: number | null = null;
  await openResDialog(
    '3000',
    (d) => {
      d.options(1001, doc.layerNames, doc.drawing.header.currentLayer);
      d.hide(2601);
      d.el<HTMLSelectElement>(1001).addEventListener('dblclick', () => (d.el(1) as HTMLButtonElement).click());
    },
    undefined,
    (d) => {
      out = d.selected(1001);
    },
  );
  return out;
}

/** Move a group's objects (and nested groups') to a layer; returns the new group list. */
function regroupLayer(groups: DcGroup[], id: number, layer: number, seen = new Set<number>()): DcGroup[] {
  if (seen.has(id)) return groups;
  seen.add(id);
  const g = groups.find((x) => x.id === id);
  if (!g) return groups;
  let out = groups.map((x) => (x === g ? { ...x, entities: x.entities.map((e) => ({ ...e, layer })) } : x));
  for (const e of g.entities) if (e.type === EntityType.Insert) out = regroupLayer(out, e.group, layer, seen);
  return out;
}

/** Select > Change Layer of the selected objects. */
export async function changeLayerDialog(doc: DrawingDocument): Promise<void> {
  const sel = [...doc.selection];
  if (!sel.length) {
    await messageBox('Select the objects first.');
    return;
  }
  let layer = -1;
  let nested = false;
  await openResDialog(
    '1100',
    (d) => {
      d.options(1001, doc.layerNames, doc.drawing.header.currentLayer);
      d.setText(1002, doc.layerNames[doc.drawing.header.currentLayer] ?? '');
      d.hide(2601);
      d.el<HTMLSelectElement>(1001).addEventListener('change', () => d.setText(1002, doc.layerNames[d.selected(1001)] ?? ''));
    },
    undefined,
    (d) => {
      layer = d.selected(1001);
      nested = d.checked(10063);
    },
  );
  if (layer < 0) return;
  let groups = doc.drawing.groups;
  const ents = doc.drawing.entities.map((e, i) => {
    if (!doc.selection.has(i)) return e;
    if (nested && e.type === EntityType.Insert) groups = regroupLayer(groups, e.group, layer);
    return { ...e, layer };
  });
  doc.commit('Change layer', ents, { selection: sel, groups });
}
