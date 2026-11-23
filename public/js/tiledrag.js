// Drag-to-reorder for the device tiles, with a mouse (press and move), a finger (press and hold, then move) or the keyboard
// (Alt + arrow keys on a tile). Tiles can move within a group or into another group. The caller reads the page order on drop.

const HOLD_MS = 320;
const SLOP = 7;

/** enableTileDrag(root, { onStart, onEnd, onDrop, announce }) -> { watch(tileEl), active(), destroy() } */
export function enableTileDrag(root, { onStart, onEnd, onDrop, announce }) {
  let drag = null; // { tile, ghost, offX, offY }
  let cleanups = [];

  const gridAt = (x, y) => {
    const el = document.elementFromPoint(x, y);
    const group = el?.closest('.group');
    return group ? group.querySelector('.tile-grid') : null;
  };

  function begin(tile, e, press) {
    const r = tile.getBoundingClientRect();
    const ghost = tile.cloneNode(true);
    ghost.classList.add('tile-ghost');
    ghost.removeAttribute('data-key');
    ghost.style.width = `${r.width}px`; ghost.style.height = `${r.height}px`;
    document.body.append(ghost);
    drag = { tile, ghost, offX: press.x - r.left, offY: press.y - r.top };
    tile.classList.add('is-dragging');
    document.body.classList.add('tile-dragging');
    onStart?.();
    move(e.clientX, e.clientY);
  }

  function move(x, y) {
    if (!drag) return;
    drag.ghost.style.transform = `translate(${x - drag.offX}px, ${y - drag.offY}px)`;
    const grid = gridAt(x, y);
    if (!grid) return;
    const over = document.elementFromPoint(x, y)?.closest('.tile');
    if (over && over !== drag.tile && over.parentElement === grid) {
      const r = over.getBoundingClientRect();
      const after = grid.children.length && (x > r.left + r.width / 2) && Math.abs(y - (r.top + r.height / 2)) < r.height / 2 + 8;
      const before = after ? over.nextSibling : over;
      if (before !== drag.tile) grid.insertBefore(drag.tile, before);
    } else if (!over && drag.tile.parentElement !== grid) grid.append(drag.tile);
    else if (!over && grid.lastElementChild !== drag.tile && grid.contains(drag.tile)) { /* in a gap: stay */ }
    // Keep the dragged tile under the finger near the screen edge.
    if (y < 70) window.scrollBy(0, -10); else if (y > innerHeight - 90) window.scrollBy(0, 10);
  }

  function finish(commit) {
    if (!drag) return;
    drag.ghost.remove();
    drag.tile.classList.remove('is-dragging');
    document.body.classList.remove('tile-dragging');
    drag = null;
    onEnd?.();
    if (commit) onDrop?.();
  }

  function watch(tile) {
    let hold = 0, press = null;
    const down = (e) => {
      if (e.button > 0 || e.target.closest('.tile-btn')) return;
      press = { x: e.clientX, y: e.clientY, id: e.pointerId, type: e.pointerType, moved: false };
      if (e.pointerType !== 'mouse') {
        hold = setTimeout(() => { if (press) { begin(tile, e, press); navigator.vibrate?.(12); } }, HOLD_MS);
      }
    };
    const mv = (e) => {
      if (!press || e.pointerId !== press.id) return;
      if (drag) { e.preventDefault(); move(e.clientX, e.clientY); return; }
      const dist = Math.hypot(e.clientX - press.x, e.clientY - press.y);
      if (dist > SLOP) {
        if (press.type === 'mouse') { press.moved = true; try { tile.setPointerCapture(e.pointerId); } catch {} begin(tile, e, press); }
        else { clearTimeout(hold); press = null; } // the finger is scrolling instead
      }
    };
    const up = (e) => {
      clearTimeout(hold);
      if (press && drag) { const wasDrag = true; finish(wasDrag); }
      press = null;
    };
    const cancel = () => { clearTimeout(hold); press = null; if (drag) finish(false); };
    // After a drag the browser would also fire a click on the tile link; swallow that one.
    const click = (e) => { if (tile.dataset.justDragged) { e.preventDefault(); e.stopPropagation(); delete tile.dataset.justDragged; } };
    const ctx = (e) => { if (hold || drag) e.preventDefault(); };
    const key = (e) => {
      if (!e.altKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
      const grid = tile.parentElement;
      const sibs = [...grid.children];
      const i = sibs.indexOf(tile);
      const j = i + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1);
      if (j < 0 || j >= sibs.length) return;
      e.preventDefault();
      grid.insertBefore(tile, j > i ? sibs[j].nextSibling : sibs[j]);
      tile.querySelector('.tile-link')?.focus();
      announce?.(`Moved to position ${j + 1} of ${sibs.length}`);
      onDrop?.();
    };
    // A touch that is being dragged must not also scroll the page.
    const tm = (e) => { if (drag) e.preventDefault(); };
    tile.addEventListener('pointerdown', down);
    tile.addEventListener('pointermove', mv);
    tile.addEventListener('pointerup', (e) => { const was = !!drag; up(e); if (was) tile.dataset.justDragged = '1', setTimeout(() => delete tile.dataset.justDragged, 60); });
    tile.addEventListener('pointercancel', cancel);
    tile.addEventListener('click', click, true);
    tile.addEventListener('contextmenu', ctx);
    tile.addEventListener('keydown', key);
    tile.addEventListener('touchmove', tm, { passive: false });
  }

  // Touch moves arrive on the element that got the first touch; the ghost follows from the document so it keeps up off the tile.
  const docMove = (e) => { if (drag && e.pointerType !== 'mouse') { e.preventDefault(); move(e.clientX, e.clientY); } };
  document.addEventListener('pointermove', docMove, { passive: false });
  const docUp = () => { if (drag) finish(true); };
  document.addEventListener('pointerup', docUp);
  cleanups.push(() => document.removeEventListener('pointermove', docMove), () => document.removeEventListener('pointerup', docUp));

  return {
    watch,
    active: () => !!drag,
    destroy() { finish(false); cleanups.forEach((f) => f()); cleanups = []; },
  };
}
