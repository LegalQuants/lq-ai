import { apiRequest } from "@/services/apiClient";

/** The part of POST /enhance-prompt's response the composer uses. */
type EnhancePromptResponse = {
  interaction_id: string;
  expansion_applied: boolean;
  expanded_prompt: string;
  skip_reason?: string | null;
};

export type EnhanceResult = { applied: true; prompt: string } | { applied: false; reason: string };

/**
 * `POST /api/v1/enhance-prompt`: runs the enhance-prompt skill on what the user has typed
 * and returns the expanded prompt for the composer. The endpoint uses the `fast` alias
 * unless given a model; pass `model` when the catalog has no `fast`. Through apiRequest,
 * which refreshes an expired token. The PATCH that records whether the expansion was used is
 * not sent yet.
 */
export const enhancePromptClient = {
  async enhance(
    rawInput: string,
    options: { model?: string; skills?: { name: string; description?: string }[] } = {}
  ): Promise<EnhanceResult> {
    const response = await apiRequest<EnhancePromptResponse>("/enhance-prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        raw_input: rawInput,
        ...(options.skills?.length ? { attached_skills: options.skills } : {}),
        ...(options.model ? { model: options.model } : {}),
      }),
    });
    if (response.expansion_applied && response.expanded_prompt.trim())
      return { applied: true, prompt: response.expanded_prompt };
    return {
      applied: false,
      reason: response.skip_reason?.replace(/_/g, " ") || "The prompt didn't need enhancing.",
    };
  },
};
