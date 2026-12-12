// Sizing rules for the Vault panel's two dividers. Pure: no herdr imports, so the tests run under plain node.

export const SIDEBAR_DEFAULT = 320;
export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX_SHARE = 0.6;
export const TREE_SHARE = 0.55;
export const PANE_MIN = 80;
export const GRIP = 5;
export const KEY_STEP = 16;
export const DEFAULT_LAYOUT = { sidebar: SIDEBAR_DEFAULT, tree: null, collapsed: false, tabs: [], active: null };

import { sanitizeActive, sanitizeTabs } from "./tabs.js";

const isSize = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;

// A stored value that is not a complete, well-typed layout means the defaults, never a partial guess.
export function readLayout(value) {
  if (value === null || typeof value !== "object") return { ...DEFAULT_LAYOUT };
  const { sidebar, tree, collapsed = false } = value;
  if (!isSize(sidebar) || !(tree === null || isSize(tree)) || typeof collapsed !== "boolean") return { ...DEFAULT_LAYOUT };
  const openTabs = sanitizeTabs(value.tabs);
  return { sidebar, tree, collapsed, tabs: openTabs, active: sanitizeActive(openTabs, value.active) };
}

export function clampSidebar(px, panelWidth) {
  const upper = Math.max(SIDEBAR_MIN, Math.floor(panelWidth * SIDEBAR_MAX_SHARE));
  return Math.min(Math.max(px, SIDEBAR_MIN), upper);
}

export function clampTree(px, columnHeight) {
  const upper = Math.max(PANE_MIN, columnHeight - GRIP - PANE_MIN);
  return Math.min(Math.max(px, PANE_MIN), upper);
}

// The tree's height in px: the stored value, or 55% of the column when none is stored.
export function treeHeight(stored, columnHeight) {
  return clampTree(stored ?? Math.round(columnHeight * TREE_SHARE), columnHeight);
}

// Arrow keys move the divider: Left/Right for the vertical one, Up/Down for the horizontal one.
export function keyDelta(axis, key) {
  if (axis === "x") return key === "left" ? -KEY_STEP : key === "right" ? KEY_STEP : 0;
  return key === "up" ? -KEY_STEP : key === "down" ? KEY_STEP : 0;
}
