import { ActionIcon, Button, Checkbox, MantineProvider } from "@mantine/core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { cssVariablesResolver, theme } from "../theme";

it.each(["light", "dark"] as const)(
  "pairs filled controls with live ink contrast in %s mode",
  (scheme) => {
    const markup = renderToStaticMarkup(
      <MantineProvider
        theme={theme}
        cssVariablesResolver={cssVariablesResolver}
        forceColorScheme={scheme}
      >
        <Button>Apply</Button>
        <ActionIcon aria-label="Send" variant="filled">
          ↑
        </ActionIcon>
        <Checkbox checked readOnly />
      </MantineProvider>
    );
    expect(markup).toContain("--button-color:var(--lq-on-accent)");
    expect(markup).toContain("--ai-color:var(--lq-on-accent)");
    expect(markup).toContain("--checkbox-icon-color:var(--lq-on-accent)");
  }
);
