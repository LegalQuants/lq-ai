import type { ChatConnection } from "@/lib/chat/chatTypes";
import { documentEditsEvents, toDocumentEditsRequest } from "@/lib/chat/documentEditsTurn";
import { parseDocumentEditsResponse } from "@/lib/liveDocument/documentEdits";
import {
  describeMissingInputs,
  resolveSkillInputs,
  type SkillInputValues,
} from "@/lib/skillInputs";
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

type SkillDraft = { skills: string[]; values: SkillInputValues };

function inputsForTurn({ skills, values }: SkillDraft) {
  const defs = store.get(skillInputDefsAtom);
  if (skills.some((name) => !Array.isArray(defs[name]))) {
    throw new Error(
      "Skill inputs aren’t available yet. Wait or remove the skill and add it again."
    );
  }
  if (skills.length > 16) throw new Error("Choose up to 16 skills.");
  const { skillInputs, missing } = resolveSkillInputs(skills, defs, values);
  const catalog = store.get(skillsAtom);
  const titleOf = (name: string) => catalog.find((s) => s.name === name)?.title ?? name;
  if (missing.length) throw new Error(describeMissingInputs(missing, titleOf));
  return { skills, skillInputs };
}

// Keep an immutable wire snapshot, including nested defaults. Each attempt
// still serializes a freshly read document and a freshly validated selection.
function sender(snapshot: string, revision: number, draft?: SkillDraft): ChatConnection["send"] {
  return async function* (request, signal, checkAccess) {
    if (signal.aborted || revision !== sessionRevision()) return;
    checkAccess?.();
    const inputs: ReturnType<typeof inputsForTurn> = JSON.parse(snapshot);
    const response = await apiRequest<unknown>("/word-addin/document-edits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(toDocumentEditsRequest(request, inputs)),
      signal,
      checkAccess,
    });
    if (signal.aborted || revision !== sessionRevision()) return;
    checkAccess?.();
    const events = documentEditsEvents(parseDocumentEditsResponse(response));
    if (
      draft?.skills.length &&
      !store.get(keepSkillsOnAtom) &&
      store.get(selectedSkillNamesAtom) === draft.skills &&
      store.get(skillInputValuesAtom) === draft.values
    )
      skillClient.clearRow();
    yield* events;
  };
}

function prepare() {
  const revision = sessionRevision();
  const draft = {
    skills: store.get(selectedSkillNamesAtom),
    values: store.get(skillInputValuesAtom),
  };
  const snapshot = JSON.stringify(inputsForTurn(draft));
  return {
    send: sender(snapshot, revision, draft),
    regenerate: sender(snapshot, revision),
  };
}

export const documentEditsConnection: ChatConnection = {
  continuesAfterTools: false,
  prepare,
  clearDraft: skillClient.clearRow,
  send: (request, signal, checkAccess) => prepare().send(request, signal, checkAccess),
};
