import { useEffect, useState, type FC } from "react";
import { useAtom } from "jotai";
import {
  Button,
  Group,
  type MantineColorScheme,
  Modal,
  SegmentedControl,
  Slider,
  Stack,
  Switch,
  Text,
  useMantineColorScheme,
} from "@mantine/core";
import { TEXT_SIZE } from "@/lib/textSize";
import { keepSkillsOnAtom, textSizeAtom } from "@/store";

//* The add-in's settings, opened from the task pane's menu: the theme (light, dark, or what
// the system uses), the text size (ported from ipbasis's task pane), and whether skills stay
// on after a message (the web app's "Keep skills on"). All apply at once and are kept on this
// computer in localStorage, not in the document.

const THEMES: { label: string; value: MantineColorScheme }[] = [
  { label: "Light", value: "light" },
  { label: "Dark", value: "dark" },
  { label: "System", value: "auto" },
];

type Props = { opened: boolean; onClose: () => void };

export const SettingsModal: FC<Props> = ({ opened, onClose }) => {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const [textSize, setTextSize] = useAtom(textSizeAtom);
  const [keepSkillsOn, setKeepSkillsOn] = useAtom(keepSkillsOnAtom);
  // The slider's own value while dragging; the size is set on release (see below).
  const [sliderSize, setSliderSize] = useState(textSize);
  useEffect(() => setSliderSize(textSize), [textSize]);

  return (
    <Modal opened={opened} onClose={onClose} title="Settings" centered size="sm">
      <Stack gap="md">
        <Stack gap={4}>
          <Text size="sm" fw={600}>
            Theme
          </Text>
          <SegmentedControl
            size="xs"
            fullWidth
            data={THEMES}
            value={colorScheme}
            onChange={(value) => setColorScheme(value as MantineColorScheme)}
          />
          <Text size="xs" c="dimmed">
            System follows your computer&apos;s light or dark setting.
          </Text>
        </Stack>

        <Stack gap={4}>
          <Text size="sm" fw={600}>
            Text size
          </Text>
          <Group gap={8} align="center" wrap="nowrap">
            {/* Applied on release, not while dragging: the size rescales the slider itself,
                which would move it out from under the pointer. */}
            <Slider
              style={{ flex: 1 }}
              size="sm"
              min={TEXT_SIZE.min}
              max={TEXT_SIZE.max}
              step={1}
              marks={[
                { value: TEXT_SIZE.min, label: `${TEXT_SIZE.min}` },
                { value: TEXT_SIZE.default, label: `${TEXT_SIZE.default}` },
                { value: TEXT_SIZE.max, label: `${TEXT_SIZE.max}` },
              ]}
              label={(value) => `${value}px`}
              value={sliderSize}
              onChange={setSliderSize}
              onChangeEnd={setTextSize}
              mb={12}
            />
            <Button
              size="xs"
              variant="default"
              disabled={textSize === TEXT_SIZE.default}
              onClick={() => setTextSize(TEXT_SIZE.default)}
            >
              Reset to {TEXT_SIZE.default}
            </Button>
          </Group>
          <Text size="xs" c="dimmed">
            The text size of this pane, from {TEXT_SIZE.min} to {TEXT_SIZE.max}. The theme and text
            size are kept on this computer, not in the document.
          </Text>
        </Stack>

        <Stack gap={4}>
          <Switch
            size="sm"
            label="Keep skills on"
            checked={keepSkillsOn}
            onChange={(event) => setKeepSkillsOn(event.currentTarget.checked)}
          />
          <Text size="xs" c="dimmed">
            Keep the skills you add for follow-up messages. Off, they go with the next message only,
            and the skill row clears once it is answered.
          </Text>
        </Stack>
      </Stack>
    </Modal>
  );
};
