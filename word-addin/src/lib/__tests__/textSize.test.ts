import { describe, expect, it } from "vitest";
import { clampTextSize, TEXT_SIZE, textSizeScale } from "@/lib/textSize";

describe("text size", () => {
  it("keeps the size in range and whole", () => {
    expect(clampTextSize(9)).toBe(TEXT_SIZE.min);
    expect(clampTextSize(30)).toBe(TEXT_SIZE.max);
    expect(clampTextSize(15.4)).toBe(15);
    expect(clampTextSize(Number.NaN)).toBe(TEXT_SIZE.default);
  });

  it("scales from the default", () => {
    expect(textSizeScale(TEXT_SIZE.default)).toBe(1);
    expect(textSizeScale(17.5)).toBeCloseTo(18 / 14);
  });
});
