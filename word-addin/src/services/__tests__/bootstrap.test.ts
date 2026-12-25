import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("@/services/skillClient", () => ({
  skillClient: { get: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("@/services/modelClient", () => ({
  modelClient: { get: vi.fn().mockResolvedValue(true) },
}));

import { skillClient } from "@/services/skillClient";
import { modelClient } from "@/services/modelClient";
import { initializeApp } from "@/services/bootstrap";

describe("initializeApp", () => {
  beforeEach(() => {
    vi.mocked(skillClient.get).mockClear();
    vi.mocked(modelClient.get).mockClear();
  });

  it("loads the skills and the models", async () => {
    await expect(initializeApp()).resolves.toBe(true);
    expect(skillClient.get).toHaveBeenCalledTimes(1);
    expect(modelClient.get).toHaveBeenCalledTimes(1);
  });

  it("keeps the document locked when protected models cannot be loaded", async () => {
    vi.mocked(modelClient.get).mockResolvedValueOnce(false);
    await expect(initializeApp()).resolves.toBe(false);
  });
});
