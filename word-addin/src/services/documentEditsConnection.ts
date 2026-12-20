import type { ChatConnection } from "@/lib/chat/chatTypes";
import { documentEditsEvents, toDocumentEditsRequest } from "@/lib/chat/documentEditsTurn";
import { parseDocumentEditsResponse } from "@/lib/liveDocument/documentEdits";
import { describeMissingInputs, resolveSkillInputs } from "@/lib/skillInputs";
import { apiRequest } from "@/services/apiClient";
import { skillClient } from "@/services/skillClient";
import {
  keepSkillsOnAtom,
  sessionRevision,
  selectedSkillNamesAtom,
  skillInputDefsAtom,
  skillInputValuesAtom,
  skillsAtom,
  store,
} from "@/store";

/**
 * ChatPanel's connection for the Word add-in, over `POST /api/v1/word-addin/document-edits`.
 * One request per user message: the reply's proposal becomes a propose_document_edits call
 * the user approves and applies locally, and nothing is sent back after an apply
 * (`continuesAfterTools: false`). The next message carries what became of each edit, in
 * `history`. See `lib/chat/documentEditsTurn.ts`.
 *
 * The skills in the composer's skill row go with every message, with their inputs
 * (`skillInputs`); the gateway assembles them as in regular chat, and the server binds a
 * document input left empty to the open document. A skill with any other required input
 * the user hasn't filled in stops the send with a message that says which. Unless Settings'
 * "Keep skills on" is set, the row clears once the reply has come back, so the skills went
 * with that message only, as in the web app.
 *
 * The composer's thinking level has no field on this endpoint, so it isn't sent.
 */
export const documentEditsConnection: ChatConnection = {
  continuesAfterTools: false,
  async *send(request, signal) {
    const revision = sessionRevision();
    const skills = store.get(selectedSkillNamesAtom);
    const { skillInputs, missing } = resolveSkillInputs(
      skills,
      store.get(skillInputDefsAtom),
      store.get(skillInputValuesAtom)
    );
    if (missing.length) {
      const catalog = store.get(skillsAtom);
      const titleOf = (name: string) => catalog.find((s) => s.name === name)?.title ?? name;
      yield { type: "error", message: describeMissingInputs(missing, titleOf) };
      return;
    }
    // apiRequest adds the /api/v1 prefix.
    const response = await apiRequest<unknown>("/word-addin/document-edits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(toDocumentEditsRequest(request, { skills, skillInputs })),
      signal,
    });
    if (signal.aborted || revision !== sessionRevision()) return;
    if (skills.length && !store.get(keepSkillsOnAtom)) skillClient.clearRow();
    yield* documentEditsEvents(parseDocumentEditsResponse(response));
  },
};
