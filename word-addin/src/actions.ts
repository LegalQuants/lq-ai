import type React from "react";
import {
  composerDraftAtom,
  stickyDirtyAtom,
  stickyEnabledAtom,
  store,
  textSizeAtom,
} from "@/store";
import { textSizeScale } from "@/lib/textSize";
import { notifications } from "@mantine/notifications";

const checkForClipboardAccess = () => {
  const isOfficeOnline =
    typeof Office !== "undefined" && Office.context?.platform === Office.PlatformType?.OfficeOnline;
  const hasClipboard =
    !isOfficeOnline &&
    typeof navigator !== "undefined" &&
    typeof navigator.clipboard !== "undefined" &&
    typeof navigator.clipboard.write === "function" &&
    typeof ClipboardItem !== "undefined";
  return hasClipboard;
};

export const actions = {
  /**
   * Applies the text size from Settings to the page as `--mantine-scale`, and keeps it
   * applied as it changes; returns the unsubscribe. Called once at startup from
   * taskpane.tsx, so the sign-in screen gets it too. Inline on <html>, the variable wins over
   * the one Mantine writes for :root.
   */
  watchTextSize(): () => void {
    const root = document.documentElement;
    const apply = () =>
      root.style.setProperty("--mantine-scale", String(textSizeScale(store.get(textSizeAtom))));
    apply();
    const unsubscribe = store.sub(textSizeAtom, apply);
    return () => {
      unsubscribe();
      root.style.removeProperty("--mantine-scale");
    };
  },

  setComposerDraft(text: string) {
    store.set(composerDraftAtom, text);
  },

  toggleSticky(): void {
    store.set(stickyEnabledAtom, (prev) => !prev);
    store.set(stickyDirtyAtom, true);
  },

  showNotification(
    title: string = "",
    message: React.ReactNode = "",
    autoClose: number | false = 5000
  ) {
    notifications.show({
      title,
      message,
      autoClose,
      color: "ink",
    });
  },

  showErrorNotification(
    title: string = "",
    message: React.ReactNode = "",
    autoClose: number | false = 5000
  ) {
    notifications.show({
      title,
      message,
      autoClose,
      color: "red",
    });
  },

  openExternalLink(url: string) {
    try {
      if (typeof Office !== "undefined" && Office?.context?.ui?.openBrowserWindow) {
        Office.context.ui.openBrowserWindow(url);
        return;
      }
    } catch (error) {
      console.warn("Failed to open external URL via Office API", error);
    }
    if (typeof window !== "undefined") {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  },

  async copyToClipboard(text: string) {
    const hasClipboard = checkForClipboardAccess();

    if (!hasClipboard) {
      this.showErrorNotification("Error", "Clipboard is Unavailable");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      this.showErrorNotification("Error", "Unable to Copy to Clipboard");
    }
    return;
  },

  async copyHtmlToClipboard(text: string) {
    const plainText =
      typeof document !== "undefined"
        ? (() => {
            const container = document.createElement("div");
            container.innerHTML = text;
            return container.textContent ?? container.innerText ?? text;
          })()
        : text;
    try {
      const htmlBlob = new Blob([text], { type: "text/html" });
      const textBlob = new Blob([plainText], { type: "text/plain" });
      const item = new ClipboardItem({ "text/html": htmlBlob, "text/plain": textBlob });
      await navigator.clipboard.write([item]);
    } catch {
      this.showErrorNotification("Error", "Unable to Copy to Clipboard");
    }
  },
};
