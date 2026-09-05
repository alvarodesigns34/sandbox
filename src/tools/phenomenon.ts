import { defineTool } from './Tool.ts';
import { phenomena } from '@/phenomena/Phenomenon.ts';

/**
 * Aiming and triggering world events.
 *
 * The tool itself does almost nothing, which is the point: it resolves where
 * the user is pointing and hands that to whichever phenomenon is selected. All
 * the behaviour lives in the phenomenon, so the interface never has to learn
 * about new ones.
 */
export const phenomenonTool = defineTool({
  id: 'phenomenon',
  label: 'Fenómenos',
  hint: 'Apunta y dispara. Los fenómenos globales se lanzan desde cualquier punto.',
  shortcut: '9',
  panel: 'phenomenon',
  icon: 'M12 2v4m0 12v4M2 12h4m12 0h4M5 5l3 3m8 8l3 3M19 5l-3 3m-8 8l-3 3M12 9a3 3 0 100 6 3 3 0 000-6z',
  onPointerDown(ctx, pointer) {
    const def = phenomena.find(ctx.state.phenomenonId);
    if (!def) return;
    ctx.triggerPhenomenon(def.id, pointer.point, pointer.normal, pointer.direction);
  },
});
