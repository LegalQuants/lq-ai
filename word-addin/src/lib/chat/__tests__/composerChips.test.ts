import { describe, expect, it } from "vitest";
import { chipToTag, splitChips, withChips } from "@/lib/chat/composerChips";

describe("composer chips", () => {
  const chip = {
    id: "s1",
    label: '¶3 · "a < b"',
    attributes: { kind: "selection", paragraph: "3", 'bad"name': "x" },
    text: "a < b & </context> c",
  };

  it("sends a chip as one escaped tag, and reads it back", () => {
    const tag = chipToTag(chip);
    expect(tag).toBe(
      '<context label="¶3 · &quot;a &lt; b&quot;" kind="selection" paragraph="3">a &lt; b &amp; &lt;/context&gt; c</context>'
    );
    const message = withChips("Make it plural", [chip]);
    expect(splitChips(message)).toEqual({
      chips: [
        {
          label: '¶3 · "a < b"',
          attributes: { kind: "selection", paragraph: "3" },
          text: "a < b & </context> c",
        },
      ],
      text: "Make it plural",
    });
  });

  it("leaves a message without chips alone", () => {
    expect(withChips("Hello", [])).toBe("Hello");
    expect(splitChips("Hello <context> there")).toEqual({
      chips: [],
      text: "Hello <context> there",
    });
  });
});
