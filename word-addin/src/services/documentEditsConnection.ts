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

function inputsForTurn() {
  const skills = store.get(selectedSkillNamesAtom);
  const defs = store.get(skillInputDefsAtom);
  if (skills.some((name) => !Array.isArray(defs[name]))) {
    throw new Error(
      "Skill inputs aren’t available yet. Wait or remove the skill and add it again."
    );
  }
  if (skills.length > 16) throw new Error("Choose up to 16 skills.");
  const { skillInputs, missing } = resolveSkillInputs(
    skills,
    defs,
    store.get(skillInputValuesAtom)
  );
  const catalog = store.get(skillsAtom);
  const titleOf = (name: string) => catalog.find((s) => s.name === name)?.title ?? name;
  if (missing.length) throw new Error(describeMissingInputs(missing, titleOf));
  return { skills, skillInputs };
}

// Snapshot once, after Word's fresh read and before the composer releases the draft.
function prepare(): ChatConnection["send"] {
  const revision = sessionRevision();
  const inputs = inputsForTurn();
  return async function* (request, signal) {
    if (signal.aborted || revision !== sessionRevision()) return;
    const response = await apiRequest<unknown>("/word-addin/document-edits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(toDocumentEditsRequest(request, inputs)),
      signal,
    });
    if (signal.aborted || revision !== sessionRevision()) return;
    const events = documentEditsEvents(parseDocumentEditsResponse(response));
    if (
      inputs.skills.length &&
      !store.get(keepSkillsOnAtom) &&
      store.get(selectedSkillNamesAtom) === inputs.skills
    )
      skillClient.clearRow();
    yield* events;
  };
}

export const documentEditsConnection: ChatConnection = {
  continuesAfterTools: false,
  prepare,
  send: (request, signal) => prepare()(request, signal),
};
