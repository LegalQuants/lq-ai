import { sessionRevision, store, modelsAtom, selectedModelIdAtom } from "@/store";
import { actions } from "@/actions";
import { groupModels, defaultSelection, type ModelListResponse } from "@/lib/models";
import { apiRequest } from "@/services/apiClient";

/**
 * `GET /api/v1/models` — response comes back untyped (`unknown`) from the
 * generated client (the backend forwards the gateway's merged payload
 * verbatim, no declared `response_model`), so it's cast to
 * `lib/models.ts`'s hand-mirrored `ModelListResponse` — same caveat as
 * `skillClient.ts`'s catalog methods (see ../../CLAUDE.md's "Type fidelity
 * varies by endpoint").
 *
 * `get()` is called once from `services/bootstrap.ts`'s `initializeApp()`
 * after login — the model picker always needs the list, so there's no
 * lazy-load case to gate on mount.
 */
export const modelClient = {
  async get(onVerified?: (expiresAt: number) => void): Promise<boolean> {
    // apiRequest, not the generated listModelsApiV1ModelsGet: the generated client doesn't
    // refresh an expired access token, so a task pane reopened after expiry got a 401 here
    // and kept an empty model list. apiRequest refreshes and retries once.
    const revision = sessionRevision();
    let models: ModelListResponse;
    try {
      models = await apiRequest<ModelListResponse>("/models", undefined, onVerified);
    } catch {
      if (revision === sessionRevision()) actions.showNotification("Error Loading Models");
      return false;
    }
    if (revision !== sessionRevision() || !Array.isArray(models?.data)) return false;
    store.set(modelsAtom, models);

    const selected = defaultSelection(groupModels(models));
    store.set(selectedModelIdAtom, selected ? selected.id : null);
    return true;
  },

  /** Selection from `ModelCombobox` — persists across turns until
   *  changed again (no per-message override UI). `id` is either an alias
   *  (`"smart"`) or a raw `provider/model` form; both are sendable
   *  verbatim as `MessageCreate.model`, so no translation happens here. */
  select(id: string): void {
    store.set(selectedModelIdAtom, id);
  },
};
