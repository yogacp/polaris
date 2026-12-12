// Pure selection model for the explorer rows. `order` is the visible paths in display order.
export function emptySelection() {
  return { selected: [], anchor: null, cursor: null };
}

// Cmd on macOS, Ctrl elsewhere: the modifier that adds or removes one row.
export function primaryDown(modifiers, macos) {
  return macos ? modifiers.platform === true : modifiers.control === true;
}

function single(path) {
  return { selected: [path], anchor: path, cursor: path };
}

function range(sel, order, from, to) {
  const i = order.indexOf(from), j = order.indexOf(to);
  if (i < 0 || j < 0) return single(to);
  const [lo, hi] = i <= j ? [i, j] : [j, i];
  return { selected: order.slice(lo, hi + 1), anchor: from, cursor: to };
}

function toggle(sel, order, path) {
  const on = sel.selected.includes(path)
    ? sel.selected.filter((p) => p !== path)
    : [...sel.selected, path];
  return { selected: order.filter((p) => on.includes(p)), anchor: path, cursor: path };
}

export function pick(sel, order, path, { shift = false, primary = false } = {}) {
  if (shift && sel.anchor !== null && order.includes(sel.anchor)) return range(sel, order, sel.anchor, path);
  if (primary) return toggle(sel, order, path);
  return single(path);
}

export function move(sel, order, delta, extend = false) {
  if (order.length === 0) return emptySelection();
  const current = order.indexOf(sel.cursor);
  const next = current < 0
    ? (delta > 0 ? 0 : order.length - 1)
    : Math.min(order.length - 1, Math.max(0, current + delta));
  if (!extend) return single(order[next]);
  const anchor = sel.anchor !== null && order.includes(sel.anchor) ? sel.anchor : order[current < 0 ? next : current];
  return range(sel, order, anchor, order[next]);
}

export function selectAll(order) {
  if (order.length === 0) return emptySelection();
  return { selected: order.slice(), anchor: order[0], cursor: order[order.length - 1] };
}

// Dragging a selected row drags the whole selection; any other row drags alone.
export function dragSet(sel, path) {
  return sel.selected.includes(path) ? sel.selected.slice() : [path];
}

export function prune(sel, order) {
  return {
    selected: order.filter((p) => sel.selected.includes(p)),
    anchor: order.includes(sel.anchor) ? sel.anchor : null,
    cursor: order.includes(sel.cursor) ? sel.cursor : null,
  };
}
