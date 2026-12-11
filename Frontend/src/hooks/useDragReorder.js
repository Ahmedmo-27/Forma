import { useState } from 'react';

/**
 * Drag-and-drop reordering for a list, with the browser's own drag events (no library).
 *
 * Only the grip starts a drag: the row becomes draggable while the grip is pressed, so text in the row's inputs can
 * still be selected. Events stop at the row that handles them, so lists inside lists (foods inside a meal) don't
 * move their parent. Keep the up/down buttons as well: dragging needs a pointer.
 *
 *   const drag = useDragReorder((from, to) => setList(move(list, from, to)));
 *   <div {...drag.row(i)}><button {...drag.grip(i)} /> …</div>
 */
export default function useDragReorder(onMove, { disabled = false } = {}) {
  const [armed, setArmed] = useState(null);
  const [dragging, setDragging] = useState(null);
  const [over, setOver] = useState(null);

  const reset = () => { setArmed(null); setDragging(null); setOver(null); };

  const row = (index) => {
    if (disabled) return {};
    return {
      draggable: armed === index,
      onDragStart: (e) => {
        if (armed !== index) return;
        e.stopPropagation();
        setDragging(index);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(index));
      },
      onDragOver: (e) => {
        if (dragging === null) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        if (over !== index) setOver(index);
      },
      onDrop: (e) => {
        if (dragging === null) return;
        e.preventDefault();
        e.stopPropagation();
        if (dragging !== index) onMove(dragging, index);
        reset();
      },
      onDragEnd: reset,
      style: {
        opacity: dragging === index ? 0.45 : 1,
        outline: over === index && dragging !== null && dragging !== index ? '2px dashed var(--blue)' : 'none',
        outlineOffset: 3,
        borderRadius: 10,
      },
    };
  };

  const grip = (index) => (disabled ? {} : {
    type: 'button',
    onPointerDown: () => setArmed(index),
    onPointerUp: () => { if (dragging === null) setArmed(null); },
    style: { cursor: 'grab', touchAction: 'none' },
  });

  return { row, grip };
}
