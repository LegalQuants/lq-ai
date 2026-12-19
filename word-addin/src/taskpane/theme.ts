/**
 * Mantine theme for the Word add-in task pane.
 *
 * Mirrors the web shell's ADR 0045 scheme (docs/adr/0045-lq-ai-shell-redesign.md;
 * values from web/src/lib/lq-ai/styles/practice.css and typography.css) so the
 * add-in reads as the same product as `/lq-ai/*`:
 *
 * - `ink` is the primary colour: near-black buttons, selection, focus, links.
 * - `governance` (orange) is for the model tier, privileged matters and Trust &
 *   Privacy, and nothing else.
 * - `red` is overridden with the danger values: errors and destructive
 *   confirmations, and nothing else.
 * - `gray` is overridden with the neutral tokens, so `c="dimmed"`, borders and
 *   `variant="default"` pick them up.
 * - Info and warning are neutral ink with a distinct icon, not a hue. There is
 *   no success colour.
 *
 * Light and dark. The user picks in Settings (features/settings), and Mantine keeps
 * the choice in localStorage. Dark uses the `dark` neutrals below for surfaces and
 * flips the primary to the light end of `ink`, so filled buttons are light on dark.
 * The `--lq-*` CSS variables in taskpane.css carry the same values for plain CSS,
 * with a dark block keyed on Mantine's `data-mantine-color-scheme` attribute.
 *
 * Each tuple holds its token at index 6, Mantine's default primary shade, so
 * `filled` variants render the token itself.
 */
import {
  createTheme,
  rem,
  type CSSVariablesResolver,
  type MantineColorsTuple,
} from "@mantine/core";

// --lq-accent #111114. 0–5 are the neutral surfaces, 7 is the filled hover.
const ink: MantineColorsTuple = [
  "#f9f9fa",
  "#f1f1f3",
  "#e9e9ec",
  "#e4e4e7",
  "#b4b4bb",
  "#80828a",
  "#111114",
  "#2a2b30",
  "#08080a",
  "#000000",
];

// --lq-governance #a34a00.
const governance: MantineColorsTuple = [
  "#fdf3ea",
  "#fbe4cf",
  "#f5c69f",
  "#efa76b",
  "#e98c40",
  "#d06d15",
  "#a34a00",
  "#8a3f00",
  "#723400",
  "#5a2900",
];

// --lq-danger #b42318.
const danger: MantineColorsTuple = [
  "#fef3f2",
  "#fee4e2",
  "#fecdca",
  "#fda29b",
  "#f97066",
  "#f04438",
  "#b42318",
  "#912018",
  "#7a271a",
  "#55160c",
];

// The neutral tokens, light to dark. Mantine reads gray-6 as `dimmed` (tertiary
// text) and gray-7 as secondary text in places.
const gray: MantineColorsTuple = [
  "#f9f9fa", // --lq-inset
  "#f1f1f3", // --lq-surface-muted
  "#e9e9ec", // --lq-selected
  "#e4e4e7", // --lq-border
  "#b4b4bb",
  "#80828a", // --lq-border-strong
  "#65676f", // --lq-text-tertiary
  "#4f5158", // --lq-text-secondary
  "#25262b",
  "#111114", // --lq-text
];

// Dark neutrals, light to dark, in Mantine's order: 0 text, 2 dimmed, 4 borders,
// 5 hover, 6 default surfaces (inputs, menus), 7 the body.
const dark: MantineColorsTuple = [
  "#ececef",
  "#c4c5cb",
  "#8b8d94",
  "#6b6d75",
  "#3a3b41",
  "#2c2d32",
  "#232428",
  "#1a1b1e",
  "#141416",
  "#0e0e10",
];

const FONT_SANS = '-apple-system, "SF Pro Text", "Segoe UI", sans-serif';
const FONT_MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

export const theme = createTheme({
  primaryColor: "ink",
  // In dark, the light end of `ink`: filled buttons are near-white with dark text.
  primaryShade: { light: 6, dark: 0 },
  colors: { ink, governance, red: danger, gray, dark },
  black: "#111114",
  white: "#ffffff",
  autoContrast: true,

  fontFamily: FONT_SANS,
  fontFamilyMonospace: FONT_MONO,
  // ADR 0045 §4's scale: 12 captions, 13 secondary, 14 body, 16 message box, 20 titles.
  fontSizes: {
    xs: rem(12),
    sm: rem(13),
    md: rem(14),
    lg: rem(16),
    xl: rem(20),
  },
  headings: {
    fontFamily: FONT_SANS,
    fontWeight: "600",
    sizes: {
      h1: { fontWeight: "700", fontSize: rem(20), lineHeight: "1.3" },
      h2: { fontWeight: "600", fontSize: rem(14.5), lineHeight: "1.3" },
      h3: { fontWeight: "600", fontSize: rem(14), lineHeight: "1.3" },
    },
  },

  // Tighter than ADR 0045 §5's 10–24 scale: the task pane is too narrow for large corners.
  // 2 for inline marks, 4 for controls, inputs and menus (the default), 8 for cards and the
  // message box. Every radius in the add-in comes from here.
  radius: {
    xs: rem(2),
    sm: rem(4),
    md: rem(4),
    lg: rem(8),
    xl: rem(8),
  },
  defaultRadius: "sm",
  // From ipbasis's theme: darker and more defined than ADR 0045's soft shadows, so a menu
  // or popover stands clear of the document-coloured pane behind it.
  shadows: {
    xs: "0 1px 2px rgba(0, 0, 0, 0.44)",
    sm: "0 2px 4px rgba(0, 0, 0, 0.48)",
    md: "0 4px 10px rgba(0, 0, 0, 0.42)",
    lg: "0 8px 18px rgba(0, 0, 0, 0.56)",
    xl: "0 12px 28px rgba(0, 0, 0, 0.60)",
  },

  components: {
    // Buttons, icons and badges take the default radius, not ADR 0045 §5's pills: a pill's
    // ends waste width in the task pane.
    // Every floating surface takes its shadow from here, not from the component.
    Menu: { defaultProps: { shadow: "md" } },
    Popover: { defaultProps: { shadow: "md" } },
    Combobox: { defaultProps: { shadow: "md" } },
    HoverCard: { defaultProps: { shadow: "md" } },
    InputWrapper: {
      styles: {
        label: {
          lineHeight: "1.0",
          marginBottom: rem(0),
          fontSize: rem(12),
          color: "light-dark(var(--mantine-color-gray-7), var(--mantine-color-dark-1))",
        },
      },
    },
    Select: {
      styles: {
        dropdown: { boxShadow: "var(--mantine-shadow-md)" },
      },
    },
  },
});

// Mantine's own surface variables, set to the ADR 0045 neutrals.
export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: {
    "--mantine-color-body": "#ffffff",
    "--mantine-color-text": "#111114",
    "--mantine-color-dimmed": "#65676f",
    "--mantine-color-default": "#ffffff",
    "--mantine-color-default-hover": "#f1f1f3",
    "--mantine-color-default-color": "#111114",
    "--mantine-color-default-border": "#e4e4e7",
    "--mantine-color-placeholder": "#65676f",
    "--mantine-color-anchor": "#111114",
  },
  dark: {
    "--mantine-color-anchor": "#ececef",
    "--mantine-color-dimmed": "#8b8d94",
    "--mantine-color-placeholder": "#8b8d94",
  },
});
