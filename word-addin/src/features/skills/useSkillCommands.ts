import { useMemo } from "react";
import { useAtomValue } from "jotai";
import type { SlashCommand } from "@/lib/chat/chatTypes";
import { skillClient } from "@/services/skillClient";
import { selectedSkillNamesAtom, skillsAtom } from "@/store";

/**
 * One "/" command per skill in the catalog that isn't in the skill row yet. Choosing one
 * adds the skill to the row (SkillsRow), where its inputs can be filled in.
 */
export const useSkillCommands = (): ReadonlyArray<SlashCommand> => {
  const skills = useAtomValue(skillsAtom);
  const selected = useAtomValue(selectedSkillNamesAtom);
  return useMemo(
    () =>
      skills
        .filter((skill) => !selected.includes(skill.name))
        .map((skill): SlashCommand => ({
          kind: "action",
          id: `skill:${skill.name}`,
          label: skill.name,
          description: skill.title,
          group: "Skills",
          run: () => void skillClient.attach(skill.name),
        })),
    [skills, selected]
  );
};
