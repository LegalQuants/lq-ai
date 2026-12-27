//* The task pane's text size, in px of body text. It becomes Mantine's `--mantine-scale`,
// which every rem size in the theme is multiplied by, so text, spacing, control heights and
// radii grow together. Ported from ipbasis's task pane (taskPaneAtoms.ts). Unlike ipbasis,
// the root font size is left alone: the add-in's theme is in rems of the browser's 16px root,
// with 14px body text, so the scale alone carries the change.

export const TEXT_SIZE = { min: 10, max: 18, default: 14 };

/** The size rounded and kept in range; the default for anything that isn't a number. */
export const clampTextSize = (size: number) =>
  Number.isFinite(size)
    ? Math.min(TEXT_SIZE.max, Math.max(TEXT_SIZE.min, Math.round(size)))
    : TEXT_SIZE.default;

/** The Mantine scale for a text size: 1 at the default. */
export const textSizeScale = (size: number) => clampTextSize(size) / TEXT_SIZE.default;
