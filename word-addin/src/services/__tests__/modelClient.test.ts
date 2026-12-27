import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("@/services/apiClient", () => ({
  apiRequest: vi.fn(),
}));

vi.mock("@/actions", () => ({ actions: { showNotification: vi.fn() } }));

import { apiRequest } from "@/services/apiClient";
import { store, resetStoreForTests, modelsAtom, selectedModelIdAtom } from "@/store";
import { modelClient } from "@/services/modelClient";
import { actions } from "@/actions";
import type { ModelListResponse } from "@/lib/models";

const MODELS: ModelListResponse = {
  object: "list",
  data: [
    {
      id: "smart",
      object: "model",
      created: 0,
      owned_by: "lq-ai",
      lq_ai_kind: "alias",
      routed_inference_tier: 4,
      lq_ai_resolves_to: "anthropic-prod/claude-opus-4-7",
    },
    {
      id: "anthropic-prod/claude-haiku-4-5",
      object: "model",
      created: 0,
      owned_by: "anthropic-prod",
      lq_ai_kind: "provider_native",
    },
  ],
};

describe("modelClient", () => {
  beforeEach(() => {
    resetStoreForTests();
    vi.mocked(apiRequest).mockReset();
    vi.mocked(actions.showNotification).mockReset();
  });

  it("get() populates modelsAtom and defaults the selection to the smart alias", async () => {
    vi.mocked(apiRequest).mockResolvedValue(MODELS);

    await modelClient.get();

    expect(apiRequest).toHaveBeenCalledWith("/models", undefined, undefined);
    expect(store.get(modelsAtom)).toEqual(MODELS);
    expect(store.get(selectedModelIdAtom)).toBe("smart");
  });

  it("get() notifies instead of throwing on failure", async () => {
    vi.mocked(apiRequest).mockRejectedValue(new Error("401"));

    await expect(modelClient.get()).resolves.toBe(false);

    expect(store.get(modelsAtom)).toEqual({ object: "list", data: [] });
    expect(actions.showNotification).toHaveBeenCalledWith("Error Loading Models");
  });

  it("get() defaults selection to null when no models are configured", async () => {
    vi.mocked(apiRequest).mockResolvedValue({ object: "list", data: [] });

    await expect(modelClient.get()).resolves.toBe(true);

    expect(store.get(selectedModelIdAtom)).toBeNull();
  });

  it("select() sets the selected model id", () => {
    modelClient.select("anthropic-prod/claude-haiku-4-5");
    expect(store.get(selectedModelIdAtom)).toBe("anthropic-prod/claude-haiku-4-5");
  });
});

it("ignores the previous account's pending model catalog", async () => {
  vi.mocked(apiRequest).mockResolvedValueOnce(MODELS);
  const pending = modelClient.get();
  resetStoreForTests();
  await pending;
  expect(store.get(modelsAtom).data).toEqual([]);
  expect(store.get(selectedModelIdAtom)).toBeNull();
});
