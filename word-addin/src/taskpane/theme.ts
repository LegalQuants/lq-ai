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
  defaultVariantColorsResolver,
  rem,
  type CSSVariablesResolver,
  type MantineColorsTuple,
} from "@mantine/core";

// --lq-accent #111114. 0–5 are the neutral surfaces, 7 is the filled hover.
const ink: MantineColorsTuple = [
  "#ffffff",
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
  "#f4f4f5",
  "#b4b4bb",
  "#8e8e96",
  "#6a6b72",
  "#25262b",
  "#1e1f23",
  "#141518",
  "#0e0f12",
  "#08080a",
  "#000000",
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
  // Mantine's auto-contrast resolves against the light shade at render time.
  // Let the same live CSS scheme choose both sides of the ink pair.
  variantColorResolver: (input) => {
    const defaults = defaultVariantColorsResolver(input);
    if (input.variant !== "filled" || input.color !== "ink") return defaults;
    return {
      ...defaults,
      background: "var(--lq-accent)",
      hover: "var(--lq-accent-hover)",
      color: "var(--lq-on-accent)",
    };
  },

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

  // ADR 0045 tiles, inputs, cards and composer. Reserve xs for checkboxes.
  radius: {
    xs: rem(4),
    sm: rem(10),
    md: rem(12),
    lg: rem(16),
    xl: rem(24),
  },
  defaultRadius: "md",
  // Raised surfaces use a soft shadow only in the light scheme.
  shadows: {
    xs: "0 1px 2px rgb(0 0 0 / 5%)",
    sm: "0 2px 4px rgb(0 0 0 / 6%)",
    md: "0 4px 12px rgb(0 0 0 / 8%)",
    lg: "0 8px 18px rgb(0 0 0 / 10%)",
    xl: "0 12px 28px rgb(0 0 0 / 12%)",
  },

  components: {
    Button: { defaultProps: { radius: "xl" } },
    ActionIcon: { defaultProps: { radius: "xl" } },
    Badge: { defaultProps: { radius: "xl" } },
    Checkbox: { defaultProps: { radius: "xs", iconColor: "var(--lq-on-accent)" } },
    // Every floating surface takes its shadow from here, not from the component.
    Menu: { defaultProps: { shadow: "md" } },
    Popover: { defaultProps: { shadow: "md" } },
    Combobox: { defaultProps: { shadow: "md" } },
    HoverCard: { defaultProps: { shadow: "md" } },
    InputWrapper: {
      styles: {
        label: {
          lineHeight: "1.4",
          marginBottom: rem(4),
          fontSize: rem(13),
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
    "--mantine-color-error": "var(--lq-danger)",
    "--mantine-color-red-text": "var(--lq-danger)",
    "--mantine-color-red-light-color": "var(--lq-danger)",
    "--mantine-color-body": "#0e0f12",
    "--mantine-color-text": "#f4f4f5",
    "--mantine-color-default": "#141518",
    "--mantine-color-default-color": "#f4f4f5",
    "--mantine-color-default-border": "#25262b",
    "--mantine-color-default-hover": "#1e1f23",
    "--mantine-color-anchor": "#ffffff",
    "--mantine-color-dimmed": "#8e8e96",
    "--mantine-color-placeholder": "#8e8e96",
    "--mantine-shadow-xs": "none",
    "--mantine-shadow-sm": "none",
    "--mantine-shadow-md": "none",
    "--mantine-shadow-lg": "none",
    "--mantine-shadow-xl": "none",
  },
});
