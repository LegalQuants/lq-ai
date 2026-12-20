/** Check the deployment's supported range before mounting login or the document pane. */
import React, { useEffect, useState } from "react";
import { fetchVersionInfo } from "@/services/versionClient";
import type { VersionInfo } from "@/lib/version";
import { ActionIcon, Button, Flex, Group, Menu, Tabs, Text } from "@mantine/core";
import { DocumentChatTab } from "@/taskpane/DocumentChatTab";
import Login from "@/auth/Login";
import { useAuth } from "@/auth/AuthContext";
import { actions } from "@/actions";
import { IconLogout, IconMenu2Filled, IconSettings } from "@tabler/icons-react";
import { SettingsModal } from "@/features/settings/SettingsModal";

import { initializeApp } from "@/services/bootstrap";
import { useAtomValue } from "jotai";
import { modelsAtom } from "@/store";

type TabContent = {
  title: string;
  webAppPath: string;
  body: React.ReactNode;
  id: string;
  /** Left out of the tab bar: the tab is a placeholder until its feature lands. */
  hidden?: boolean;
};

const allTabs: TabContent[] = [
  {
    id: "Chat",
    title: "Chat with the open document",
    webAppPath: "/lq-ai",
    body: <DocumentChatTab />,
  },
  {
    id: "Skills",
    hidden: true,
    title: "Run a skill in Word",
    webAppPath: "/lq-ai",
    body: <Text>Choose a skill from the / menu in Chat.</Text>,
  },
  {
    id: "Playbooks",
    hidden: true,
    title: "Run a playbook in Word",
    webAppPath: "/lq-ai/playbooks",
    body: <Text>Run playbooks in the web app.</Text>,
  },
];
const tabs = allTabs.filter((tab) => !tab.hidden);

const invertedTabList = {
  panel: {
    flex: 1,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  } as React.CSSProperties,
  // ADR 0045: a neutral bar on the inset surface; the active tab is ink.
  list: {
    backgroundColor: "var(--mantine-color-gray-0)",
    borderBottom: "1px solid var(--mantine-color-default-border)",
    paddingLeft: "var(--mantine-spacing-sm)",
  },
  tab: {
    color: "var(--mantine-color-gray-7)",

    "&:hover": {
      backgroundColor: "var(--mantine-color-gray-1)",
      color: "var(--mantine-color-text)",
    },

    "&[data-active]": {
      color: "var(--mantine-color-text)",
      borderColor: "var(--mantine-color-text)",
    },

    "&[data-active]:hover": {
      backgroundColor: "var(--mantine-color-gray-1)",
    },
  },
  tabLabel: {
    fontWeight: 700,
  },
};

export const App: React.FC = () => {
  const { session, logout } = useAuth();
  const [version, setVersion] = useState<VersionInfo | null>(null);

  // Run the version handshake once on mount. Best-effort: a failed
  // request renders `status="unknown"` and the UI still renders — an
  // offline operator isn't blocked from at least seeing the task pane.
  useEffect(() => {
    let cancelled = false;
    void fetchVersionInfo().then((info) => {
      if (!cancelled) setVersion(info);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const supported = version?.status === "compatible" || version?.status === "unknown";
  useEffect(() => {
    if (version?.status !== "unknown") return;
    actions.showNotification(
      "Version check unavailable",
      "The add-in could not check compatibility. Contact your LQ.AI administrator if you have trouble.",
      false
    );
  }, [version]);

  // Startup data load (skills, models) — explicitly gated on `session`
  // existing, not a module-import-time self-invoke. Firing before login
  // would 401 (no bearer token to attach yet).
  //
  // Also self-heals rather than firing purely off a `session` identity
  // change: the task pane's webview isn't guaranteed to remount for every
  // circumstance that should trigger a (re-)load — React Fast Refresh
  // preserves this component's hook state across an HMR edit, and Word
  // can reuse an already-loaded task pane webview across document
  // switches. In both cases `session` is already truthy and never
  // transitions, so a `[session]`-only effect silently never re-fires and
  // the store stays empty. Checking the atoms themselves means any render
  // with an authenticated session and an empty store retries; `loadingRef`
  // guards against firing a second overlapping fetch while one is still
  // in flight (skills/models resolve independently inside
  // `Promise.all`, so the store can be "still empty" for one tick after
  // the other atom has already been populated).
  // Only the models decide: a deployment can have no skills at all, and an empty skill
  // list would then retry on every render.
  const models = useAtomValue(modelsAtom);
  const account = session?.user.id;
  const loadingRef = React.useRef(false);
  const [ready, setReady] = useState(models.data.length > 0);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    if (!account || !supported) return;
    if (models.data.length > 0) return;
    if (loadingRef.current) return;

    loadingRef.current = true;
    void initializeApp().finally(() => {
      loadingRef.current = false;
      setReady(true);
    });
  }, [account, models, supported]);

  if (!version) return <Text>Checking compatibility…</Text>;
  if (!supported) {
    const range = version.handshake;
    return (
      <Flex direction="column" p="md" gap="sm" role="alert">
        <Text fw={600}>
          {version.status === "addin_outdated" ? "Update the Word add-in" : "Update the deployment"}
        </Text>
        <Text>
          This add-in ({version.installed_version}) is outside the supported range
          {range &&
            ` ${range.addin_min_compatible_version}–${range.addin_max_compatible_version} for deployment ${range.deployment_version}`}
          . Refresh to load the latest bundle. If this continues, contact your LQ.AI administrator.
        </Text>
        <Button onClick={() => window.location.reload()}>Refresh</Button>
      </Flex>
    );
  }

  if (!session) {
    return (
      <div className="lq-app">
        <Login />
      </div>
    );
  }

  // Allow the server to signal mandatory enrollment before touching the Word document.
  if (!ready) return <Text>Loading account…</Text>;

  return (
    <div className="lq-app">
      <Flex
        component="main"
        direction="column"
        style={{ minHeight: 0, height: "100%", overflow: "hidden" }}
      >
        <Tabs
          defaultValue="Chat"
          style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
          styles={{ panel: invertedTabList.panel }}
        >
          <Tabs.List>
            <Group gap={2}>
              <Menu>
                <Menu.Target>
                  <ActionIcon variant="subtle" color="gray">
                    <IconMenu2Filled size={16} />
                  </ActionIcon>
                </Menu.Target>

                <Menu.Dropdown>
                  <Menu.Label>Commands</Menu.Label>
                  <Menu.Item
                    leftSection={<IconSettings size={14} />}
                    onClick={() => setSettingsOpen(true)}
                  >
                    Settings
                  </Menu.Item>
                  <Menu.Item leftSection={<IconLogout size={14} />} onClick={logout}>
                    Logout
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
              <SettingsModal opened={settingsOpen} onClose={() => setSettingsOpen(false)} />

              <Group gap={2}>
                {tabs.map((t, k) => (
                  <Tabs.Tab value={t.id} key={k}>
                    {t.id}
                  </Tabs.Tab>
                ))}
              </Group>
            </Group>
          </Tabs.List>
          {tabs.map((t, k) => (
            <Tabs.Panel value={t.id} key={k}>
              {t.body}
            </Tabs.Panel>
          ))}
        </Tabs>
      </Flex>
    </div>
  );
};
