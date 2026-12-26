import { describe, expect, it, vi } from "vitest";
import { canRemoveItem, composerChipView, itemChipView, sentChipView } from "@/lib/chat/chatChips";
import type { ContextItem } from "@/lib/chat/chatTypes";

const item: ContextItem = { id: "ref1", kind: "reference", label: "Smith", tokens: 3000 };

describe("itemChipView", () => {
  it("offers only the actions it was given handlers for", () => {
    const view = itemChipView(item, "tray", { excluded: new Set() });
    expect(view.onOpen).toBeUndefined();
    expect(view.onToggle).toBeUndefined();
    expect(view.onRemove).toBeUndefined();
  });

  it("passes the item to open and remove, and its id to toggle", () => {
    const onOpen = vi.fn();
    const onToggle = vi.fn();
    const onRemove = vi.fn();
    const view = itemChipView(item, "tray", { excluded: new Set(), onOpen, onToggle, onRemove });
    view.onOpen?.();
    view.onToggle?.();
    view.onRemove?.();
    expect(onOpen).toHaveBeenCalledWith(item);
    expect(onToggle).toHaveBeenCalledWith("ref1");
    expect(onRemove).toHaveBeenCalledWith(item);
  });

  it("doesn't offer to open an item with no viewer", () => {
    const view = itemChipView({ ...item, openable: false }, "thread", {
      excluded: new Set(),
      onOpen: vi.fn(),
    });
    expect(view.onOpen).toBeUndefined();
  });

  it("shows the error as the tooltip of a failed item, and marks a left-out one", () => {
    const view = itemChipView({ ...item, status: "error", error: "Too big" }, "tray", {
      excluded: new Set(["ref1"]),
    });
    expect(view.detail).toBe("Too big");
    expect(view.excluded).toBe(true);
  });
});

describe("canRemoveItem", () => {
  it("always lets the user remove their own file", () => {
    expect(canRemoveItem({ ...item, source: "user" }, false)).toBe(true);
  });

  it("lets a parent's item go only when the parent handles it and allows it", () => {
    expect(canRemoveItem(item, false)).toBe(false);
    expect(canRemoveItem(item, true)).toBe(true);
    expect(canRemoveItem({ ...item, removable: false }, true)).toBe(false);
  });
});

describe("composer and sent chips", () => {
  it("removes a composer chip by id, and only when the parent can", () => {
    const chip = { id: "s1", label: "¶3", text: "the fastener" };
    expect(composerChipView(chip).onRemove).toBeUndefined();
    const onRemove = vi.fn();
    composerChipView(chip, onRemove).onRemove?.();
    expect(onRemove).toHaveBeenCalledWith("s1");
  });

  it("never lets a sent chip be removed", () => {
    const view = sentChipView({ label: "¶3", attributes: {}, text: "the fastener" }, 0);
    expect(view.onRemove).toBeUndefined();
    expect(view.place).toBe("message");
  });
});
