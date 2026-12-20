/**
 * Task pane entry point.
 *
 * Office.onReady fires when the Office.js library is ready. We render the
 * React shell once the Office context is available for reading and editing.
 */
import { createRoot } from "react-dom/client";
import { App } from "@/taskpane/App";
import { cssVariablesResolver, theme } from "@/taskpane/theme";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { AuthProvider } from "@/auth/AuthContext";
import { actions } from "@/actions";
import { store } from "@/store";
import { Provider } from "jotai";
import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import "@mantine/tiptap/styles.css";
import "@/taskpane/taskpane.css";

Office.onReady(() => {
  const container = document.getElementById("lq-taskpane-root");
  if (!container) {
    // Defensive: HTML shell guarantees this element exists. If it's missing
    // we want a visible failure surface rather than a silent no-op.
    throw new Error("lq-taskpane-root element missing from taskpane.html");
  }
  // Before the first render, so the pane draws at the chosen text size from the start.
  actions.watchTextSize();
  const root = createRoot(container);
  root.render(
    <MantineProvider
      theme={theme}
      cssVariablesResolver={cssVariablesResolver}
      // The user's choice from Settings, kept by Mantine in localStorage; light until then.
      defaultColorScheme="light"
    >
      {/* Portal target for actions.showNotification() (src/actions.ts) —
          notifications.show() no-ops without this mounted once in the tree. */}
      <Notifications />
      <Provider store={store}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </Provider>
    </MantineProvider>
  );
});
