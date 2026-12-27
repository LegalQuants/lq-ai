import { useState, type FC } from "react";
import { useAtomValue } from "jotai";
import {
  Anchor,
  Checkbox,
  Group,
  NumberInput,
  Button,
  Popover,
  Select,
  Stack,
  Text,
  Textarea,
} from "@mantine/core";
import { Icon } from "@/components/Icon";
import {
  enumOptions,
  isDocumentInput,
  isFormInput,
  needsUserInput,
  resolveSkillInputs,
  type SkillInputDef,
} from "@/lib/skillInputs";
import { skillClient } from "@/services/skillClient";
import {
  selectedSkillNamesAtom,
  skillInputDefsAtom,
  skillInputValuesAtom,
  skillsAtom,
} from "@/store";

//* The skills in use, as a row of pills inside the composer. They go with every message
// until removed. A skill with inputs opens a popover to fill them in, like the web app's
// skill row; a pill with a required input still empty is marked, and the send says which.

/** One input of the skill's form. Values are kept in the store as the user types. */
const InputField: FC<{ skill: string; def: SkillInputDef; value: unknown }> = ({
  skill,
  def,
  value,
}) => {
  const set = (next: unknown) => skillClient.setInput(skill, def.name, next);
  const common = {
    size: "xs" as const,
    label: def.name,
    description: def.description ?? undefined,
    withAsterisk: needsUserInput(def),
  };
  const options = enumOptions(def);
  if (options.length)
    return (
      <Select
        {...common}
        data={options}
        value={typeof value === "string" ? value : null}
        onChange={(next) => set(next ?? "")}
        clearable={!def.required}
        comboboxProps={{ withinPortal: false }}
      />
    );
  if (def.type === "boolean")
    return (
      <Checkbox
        size="xs"
        label={def.name}
        description={common.description}
        checked={value === true}
        onChange={(event) => set(event.currentTarget.checked)}
      />
    );
  if (def.type === "integer")
    return (
      <NumberInput
        {...common}
        value={typeof value === "number" ? value : ""}
        onChange={(next) => set(typeof next === "number" ? next : Number.NaN)}
      />
    );
  return (
    <Textarea
      {...common}
      autosize
      minRows={1}
      maxRows={6}
      placeholder={
        isDocumentInput(def)
          ? "Paste a value for this input. LQ.AI still receives document context."
          : undefined
      }
      value={typeof value === "string" ? value : value == null ? "" : String(value)}
      onChange={(event) => set(event.currentTarget.value)}
    />
  );
};

/** The popover's form: required inputs, then the optional ones behind "More options". */
const SkillForm: FC<{ skill: string; defs: SkillInputDef[] | undefined }> = ({ skill, defs }) => {
  const values = useAtomValue(skillInputValuesAtom)[skill] ?? {};
  const [more, setMore] = useState(false);
  if (!defs) return <Text size="xs">Loading the skill&apos;s inputs…</Text>;
  const shown = defs.filter(isFormInput);
  // A field the user hasn't touched shows its default, which is what will be sent.
  // The backend sends `default: null` for an input without one, which must show as empty.
  const valueOf = (def: SkillInputDef) =>
    (def.name in values ? values[def.name] : def.default) ?? undefined;
  const required = shown.filter((def) => def.required);
  const optional = shown.filter((def) => !def.required);
  return (
    <Stack gap={6}>
      {required.map((def) => (
        <InputField key={def.name} skill={skill} def={def} value={valueOf(def)} />
      ))}
      {optional.length > 0 && (
        <Anchor component="button" type="button" size="xs" onClick={() => setMore(!more)}>
          {more ? "Fewer options" : `More options (${optional.length})`}
        </Anchor>
      )}
      {more &&
        optional.map((def) => (
          <InputField key={def.name} skill={skill} def={def} value={valueOf(def)} />
        ))}
      {!shown.length && (
        <Text size="xs" c="dimmed">
          This skill takes no inputs.
        </Text>
      )}
    </Stack>
  );
};

export const SkillsRow: FC = () => {
  const selected = useAtomValue(selectedSkillNamesAtom);
  const catalog = useAtomValue(skillsAtom);
  const defs = useAtomValue(skillInputDefsAtom);
  const values = useAtomValue(skillInputValuesAtom);
  const [open, setOpen] = useState<string | null>(null);
  if (!selected.length) return null;
  const { missing } = resolveSkillInputs(selected, defs, values);
  return (
    <Group gap={4} px={6} pt={6} wrap="wrap">
      {selected.map((name) => {
        const skill = catalog.find((entry) => entry.name === name);
        const incomplete = missing.some((entry) => entry.skill === name);
        return (
          <Popover
            key={name}
            opened={open === name}
            onChange={(opened) => setOpen(opened ? name : null)}
            position="top-start"
            shadow="xs"
            width="80vw"
            withinPortal
            trapFocus
            returnFocus
          >
            <Popover.Target>
              <Button
                type="button"
                size="compact-sm"
                mih={30}
                maw="100%"
                variant="default"
                aria-expanded={open === name}
                aria-label={
                  (skill?.title ?? name) +
                  (incomplete ? ", required inputs missing" : ", skill options")
                }
                onClick={() => setOpen(open === name ? null : name)}
                title={incomplete ? "Fill in the skill's required inputs" : skill?.description}
                leftSection={incomplete ? <Icon.Warning size={14} aria-hidden /> : undefined}
              >
                <Text span inherit truncate>
                  {skill?.title ?? name}
                </Text>
              </Button>
            </Popover.Target>
            <Popover.Dropdown p="xs" mah="50vh" style={{ overflowY: "auto" }}>
              <Group justify="space-between" wrap="nowrap" mb={6}>
                <Text size="sm" fw={600} truncate>
                  {skill?.title ?? name}
                </Text>
                <Anchor
                  component="button"
                  type="button"
                  size="xs"
                  aria-label={"Remove " + (skill?.title ?? name)}
                  onClick={() => {
                    setOpen(null);
                    skillClient.detach(name);
                  }}
                >
                  Remove
                </Anchor>
              </Group>
              <SkillForm skill={name} defs={defs[name]} />
            </Popover.Dropdown>
          </Popover>
        );
      })}
    </Group>
  );
};
