/**
 * The Jotai store for the Word add-in.
 *
 * Providerless: `getDefaultStore()` is the same store instance every
 * un-provided `useAtom`/`useAtomValue` hook reads from, so action
 * functions can `store.set`/`store.get` directly without a `<Provider>`
 * wrapping `<App />` in taskpane.tsx. This fits a single-React-root task
 * pane that never remounts mid-session — there's no reset-on-remount use
 * case a Provider boundary would buy us.
 *
 * Reset account state at every session boundary. An async operation can capture
 * the revision to avoid writing back into a later account's store.
 */
import { atom, getDefaultStore, PrimitiveAtom } from "jotai";
import { atomWithStorage } from "jotai/utils";

import { SkillSummary } from "@/lib/types";
import type { ModelListResponse } from "@/lib/models";
import type { SkillInputDef, SkillInputValues } from "@/lib/skillInputs";
import { TEXT_SIZE } from "@/lib/textSize";
import type {
  CurrentTierResponse,
  Playbook,
  UserSkillResponse,
  UserSkillVersionItem,
} from "@/generated/types.gen";

export const store = getDefaultStore();

/* #region Atoms */

/**
 * The task pane's text size in px (lib/textSize.ts), set in Settings. Kept on this computer
 * in localStorage, like the colour scheme, and read at once so the pane doesn't draw at the
 * default first. actions.watchTextSize applies it to the page.
 */
export const textSizeAtom = atomWithStorage(
  "lq-ai.wordAddin.textSize",
  TEXT_SIZE.default,
  undefined,
  { getOnInit: true }
);

export const composerDraftAtom = atom<string>("");
export const stickyEnabledAtom = atom<boolean>(false);
export const stickyDirtyAtom = atom<boolean>(false);

//Skills
export const skillsAtom = atom<SkillSummary[]>([]);

/** Names, not full `SkillSummary` objects — serializes straight into
 *  `MessageCreate.attached_skills` at send time, and survives
 *  `skillsAtom` being refreshed/replaced. */
export const selectedSkillNamesAtom = atom<string[]>([]);

export const selectedSkillsAtom = atom((get) => {
  const names = get(selectedSkillNamesAtom);
  return get(skillsAtom).filter((s) => names.includes(s.name));
});

/**
 * Settings' "Keep skills on", as in the web app's chat panel: off, the skills in the row go
 * with the next message only and the row clears once it is answered; on, they stay for
 * follow-up messages. Off by default, as on the web; kept on this computer.
 */
export const keepSkillsOnAtom = atomWithStorage("lq-ai.wordAddin.keepSkillsOn", false, undefined, {
  getOnInit: true,
});

/** Each added skill's declared inputs (GET /skills/{name}/inputs), loaded when it is added. */
export const skillInputDefsAtom = atom<Record<string, SkillInputDef[] | undefined>>({});

/** What the user has typed into each added skill's inputs. */
export const skillInputValuesAtom = atom<SkillInputValues>({});

//User-authored skills — a distinct resource from the catalog above
// (`/api/v1/user-skills`, see services/skillClient.ts's `userSkillClient`).
export const userSkillsAtom = atom<UserSkillResponse[]>([]);
export const userSkillVersionsAtom = atom<UserSkillVersionItem[]>([]);

//Models — populated by services/modelClient.ts's `modelClient.get()`,
// self-invoked at module load.
export const modelsAtom = atom<ModelListResponse>({ object: "list", data: [] });
export const selectedModelIdAtom = atom<string | null>(null);

//Playbooks — populated by services/playbookClient.ts's `playbookClient.get()`.
// Not self-invoked (no consumer yet — see the client's own docstring).
export const playbooksAtom = atom<Playbook[]>([]);

//Inference tier — populated by services/tierClient.ts's `tierClient.get()`.
// Not self-invoked (no consumer yet — Header.tsx's tier pill is inert
// and Header isn't currently rendered by App.tsx).
export const currentTierAtom = atom<CurrentTierResponse | null>(null);

/* #endregion */

// Pane-local. A rejected credential invalidates the mounted document immediately,
// without revoking the shared login or waiting for React to unmount the pane.
export const sessionRevisionAtom = atom(0);
export const sessionRevision = () => store.get(sessionRevisionAtom);

export function resetSessionState(): void {
  store.set(sessionRevisionAtom, (revision) => revision + 1);
  store.set(skillsAtom, []);
  store.set(selectedSkillNamesAtom, []);
  store.set(skillInputDefsAtom, {});
  store.set(skillInputValuesAtom, {});
  store.set(userSkillsAtom, []);
  store.set(userSkillVersionsAtom, []);

  store.set(composerDraftAtom, "");
  store.set(stickyEnabledAtom, false);
  store.set(stickyDirtyAtom, false);
  store.set(modelsAtom, { object: "list", data: [] });
  store.set(selectedModelIdAtom, null);
  store.set(playbooksAtom, []);
  store.set(currentTierAtom, null);
}

export function resetStoreForTests(): void {
  resetSessionState();
  store.set(textSizeAtom, TEXT_SIZE.default);
  store.set(keepSkillsOnAtom, false);
}

/* #region  CreateField Atom */

// The Field Atom selects a slice of a larger atom and allows atomic writes,
// which then propgates to components and rerenders as necessary.

// Overload with a defaultValue narrows away `undefined` for optional Root fields,
// so consumers of e.g. shortcutsAtom don't each need their own fallback.
export function createFieldAtom<Root, K extends keyof Root>(
  rootAtom: PrimitiveAtom<Root>,
  key: K,
  defaultValue: NonNullable<Root[K]>
): PrimitiveAtom<NonNullable<Root[K]>>;
export function createFieldAtom<Root, K extends keyof Root>(
  rootAtom: PrimitiveAtom<Root>,
  key: K
): PrimitiveAtom<Root[K]>;
export function createFieldAtom<Root, K extends keyof Root>(
  rootAtom: PrimitiveAtom<Root>,
  key: K,
  defaultValue?: NonNullable<Root[K]>
) {
  return atom(
    (get) => get(rootAtom)[key] ?? defaultValue,
    (get, set, update: Root[K] | ((prev: Root[K]) => Root[K])) => {
      const rootPrev = get(rootAtom);
      const prev = (rootPrev[key] ?? defaultValue) as Root[K];
      const next =
        typeof update === "function" ? (update as (p: Root[K]) => Root[K])(prev) : update;

      if (Object.is(prev, next)) return;
      set(rootAtom, { ...rootPrev, [key]: next });
    }
  );
}

/* #endregion */
