import { Fragment } from "react";
import type React from "react";
import { Button, Group, Menu, Text } from "@mantine/core";
import { Icon } from "@/components/Icon";
import {
  CHAT_THINKING_LEVELS,
  type ChatModelOption,
  type ChatSettings,
  type ChatThinking,
} from "@/lib/chat/chatTypes";

const thinkingLabel: Record<ChatThinking, string> = {
  off: "Off",
  low: "Low",
  medium: "Medium",
  high: "High",
};

type Props = {
  models: ReadonlyArray<ChatModelOption>;
  settings: ChatSettings;
  onChange: (next: ChatSettings) => void;
};

// The model chip at the bottom of the composer. One menu for both knobs, because that is
// how people think of it: which model, and how hard it should think. The thinking levels
// show only when the settings carry one.
export const ComposerModelMenu: React.FC<Props> = ({ models, settings, onChange }) => {
  const current = models.find((model) => model.id === settings.modelId);
  const groups = [...new Set(models.map((model) => model.group))];

  return (
    <Menu position="top-start" withinPortal width={220}>
      <Menu.Target>
        {/* compact-xs: the same height as the toolbar's size="sm" icon buttons. */}
        <Button aria-label="Model and thinking" size="compact-xs" variant="light" color="gray">
          <Group gap={6} wrap="nowrap">
            <Text span inherit fw={500}>
              {current?.label ?? "Model"}
            </Text>
            {settings.thinking && (
              <Text span inherit c="dimmed">
                {thinkingLabel[settings.thinking]}
              </Text>
            )}
          </Group>
        </Button>
      </Menu.Target>
      {/* A gateway catalog can list dozens of models; a task pane is short, so it scrolls. */}
      <Menu.Dropdown mah={320} style={{ overflowY: "auto" }}>
        {groups.map((group) => (
          <Fragment key={group ?? ""}>
            <Menu.Label>{group ?? "Model"}</Menu.Label>
            {models
              .filter((model) => model.group === group)
              .map((model) => (
                <Menu.Item
                  key={model.id}
                  onClick={() => onChange({ ...settings, modelId: model.id })}
                  rightSection={model.id === settings.modelId ? <Icon.Check size={12} /> : null}
                >
                  {model.label}
                </Menu.Item>
              ))}
          </Fragment>
        ))}
        {settings.thinking && (
          <>
            <Menu.Divider />
            <Menu.Label>Thinking</Menu.Label>
            {CHAT_THINKING_LEVELS.map((level) => (
              <Menu.Item
                key={level}
                onClick={() => onChange({ ...settings, thinking: level })}
                rightSection={level === settings.thinking ? <Icon.Check size={12} /> : null}
              >
                {thinkingLabel[level]}
              </Menu.Item>
            ))}
          </>
        )}
      </Menu.Dropdown>
    </Menu>
  );
};
