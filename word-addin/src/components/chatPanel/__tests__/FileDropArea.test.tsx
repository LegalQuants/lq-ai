// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileDropArea } from "@/components/chatPanel/FileDropArea";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const file = (name = "a.txt") => new File(["hello"], name, { type: "text/plain" });

// A drag event as the browser makes it: a native event with a dataTransfer.
const drag = async (type: string, target: Element, files?: File[]) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", {
    value: { types: files ? ["Files"] : ["text/plain"], files: files ?? [], dropEffect: "none" },
  });
  await act(async () => {
    target.dispatchEvent(event);
  });
  return event;
};

const mount = async (
  props: { enabled?: boolean; onFiles?: (files: File[]) => void; hint?: string } = {}
) => {
  const onFiles = props.onFiles ?? vi.fn();
  await act(async () =>
    root.render(
      <MantineProvider env="test">
        <FileDropArea enabled={props.enabled ?? true} onFiles={onFiles} hint={props.hint}>
          <div data-testid="outer">
            <span data-testid="inner">chat</span>
          </div>
        </FileDropArea>
      </MantineProvider>
    )
  );
  return {
    onFiles,
    area: container.querySelector("[data-file-drop]") as HTMLElement,
    inner: container.querySelector("[data-testid='inner']") as HTMLElement,
  };
};

const prompt = () => container.textContent?.includes("Drop files to add them to this chat");

describe("FileDropArea", () => {
  it("shows the overlay while files are dragged over it", async () => {
    const { area } = await mount({ hint: ".pdf, up to 5 MB each" });
    expect(prompt()).toBe(false);
    await drag("dragenter", area, [file()]);
    expect(prompt()).toBe(true);
    expect(container.textContent).toContain(".pdf, up to 5 MB each");
  });

  it("hides the overlay again when the files are dragged away", async () => {
    const { area } = await mount();
    await drag("dragenter", area, [file()]);
    await drag("dragleave", area, [file()]);
    expect(prompt()).toBe(false);
  });

  it("stays up while the pointer crosses between children", async () => {
    const { area, inner } = await mount();
    await drag("dragenter", area, [file()]);
    await drag("dragenter", inner, [file()]);
    await drag("dragleave", area, [file()]);
    expect(prompt()).toBe(true);
    await drag("dragleave", inner, [file()]);
    expect(prompt()).toBe(false);
  });

  it("ignores a drag that carries no files, such as selected text", async () => {
    const { area } = await mount();
    await drag("dragenter", area);
    expect(prompt()).toBe(false);
    const dropped = await drag("drop", area);
    expect(dropped.defaultPrevented).toBe(false);
  });

  it("hands the dropped files over and clears the overlay", async () => {
    const files = [file("a.txt"), file("b.txt")];
    const { area, onFiles } = await mount();
    await drag("dragenter", area, files);
    const dropped = await drag("drop", area, files);
    expect(onFiles).toHaveBeenCalledWith(files);
    expect(prompt()).toBe(false);
    // Without this the browser opens the file instead of leaving it to the page.
    expect(dropped.defaultPrevented).toBe(true);
  });

  it("allows the drop by cancelling dragover", async () => {
    const { area } = await mount();
    const over = await drag("dragover", area, [file()]);
    expect(over.defaultPrevented).toBe(true);
  });

  it("does nothing when disabled", async () => {
    const { area, onFiles } = await mount({ enabled: false });
    expect(area).toBeNull();
    await drag("dragenter", container.firstElementChild as Element, [file()]);
    await drag("drop", container.firstElementChild as Element, [file()]);
    expect(prompt()).toBe(false);
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("drops the overlay when it is disabled mid-drag", async () => {
    const { area, onFiles } = await mount();
    await drag("dragenter", area, [file()]);
    expect(prompt()).toBe(true);
    await act(async () =>
      root.render(
        <MantineProvider env="test">
          <FileDropArea enabled={false} onFiles={onFiles}>
            <div>chat</div>
          </FileDropArea>
        </MantineProvider>
      )
    );
    expect(prompt()).toBe(false);
  });
});
