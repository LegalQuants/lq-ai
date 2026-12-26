/** Check the deployment's supported range before mounting login or the document pane. */
import React, { useEffect, useState } from "react";
import { fetchVersionInfo } from "@/services/versionClient";
import type { VersionInfo } from "@/lib/version";
import { ActionIcon, Button, Flex, Menu, Text } from "@mantine/core";
import { DocumentChatTab } from "@/taskpane/DocumentChatTab";
import Login from "@/auth/Login";
import { useAuth } from "@/auth/AuthContext";
import { getSession, sameLogin } from "@/taskpane/auth";
import { IconLogout, IconMenu2Filled, IconSettings } from "@tabler/icons-react";
import { SettingsModal } from "@/features/settings/SettingsModal";

import { useAtomValue } from "jotai";
import { sessionRevision, sessionRevisionAtom } from "@/store";
import { initializeApp } from "@/services/bootstrap";

export const App: React.FC = () => {
  const { session, logout } = useAuth();
  const [version, setVersion] = useState<VersionInfo | null>(null);

  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void fetchVersionInfo().then((info) => {
      if (active) setVersion(info);
    });
    return () => {
      active = false;
    };
  }, [attempt]);

  const supported = version?.status === "compatible";
  const account = session?.loginId;
  const [retry, setRetry] = useState(0);
  const revision = useAtomValue(sessionRevisionAtom);
  const [access, setAccess] = useState<{
    id: string;
    revision: number;
    allowed: boolean;
  } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    setAccess(null);
    if (!account || !supported) return;
    let active = true;
    // Capture when validation starts. A concurrent denial invalidates this check
    // too. Only an explicit retry or a new login starts another check.
    const checking = sessionRevision();
    const finish = (allowed: boolean) => {
      if (active) setAccess({ id: account, revision: checking, allowed });
    };
    void initializeApp().then(finish, () => finish(false));
    return () => {
      active = false;
    };
  }, [account, retry, supported]);

  if (!version) return <Text>Checking compatibility…</Text>;
  if (version.status === "unknown") {
    return (
      <Flex component="main" direction="column" gap="sm" p="md">
        <Text role="alert">
          Couldn’t verify this LQ.AI deployment. Check your connection or contact your
          administrator.
        </Text>
        <Button
          onClick={() => {
            setVersion(null);
            setAttempt((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </Flex>
    );
  }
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

  if (!session) return <Login />;

  if (!access || access.id !== account) return <Text role="status">Checking account…</Text>;
  if (!access.allowed || access.revision !== revision || !sameLogin(session, getSession())) {
    return (
      <Flex component="main" direction="column" gap="sm" p="md">
        <Text role="alert">
          We couldn’t verify access. Document access is paused. Try again or sign out.
        </Text>
        <Button onClick={() => setRetry((n) => n + 1)}>Try again</Button>
        <Button variant="default" onClick={logout}>
          Sign out
        </Button>
      </Flex>
    );
  }

  return (
    <main className="lq-app">
      <header className="lq-pane-header">
        <div style={{ minWidth: 0 }}>
          <h1>
            <strong className="lq-wordmark">LQ.AI</strong> Chat
          </h1>
          <div className="lq-identity" title={session.user.email}>
            {session.user.email}
          </div>
        </div>
        <Menu position="bottom-end" returnFocus>
          <Menu.Target>
            <ActionIcon variant="subtle" color="gray" size={36} aria-label="Account and settings">
              <IconMenu2Filled size={18} aria-hidden />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown maw="92vw" style={{ overflowWrap: "anywhere" }}>
            <Menu.Label>{window.location.host}</Menu.Label>
            <Menu.Label>{session.user.email}</Menu.Label>
            <Menu.Item
              leftSection={<IconSettings size={16} />}
              onClick={() => setSettingsOpen(true)}
            >
              Settings
            </Menu.Item>
            <Menu.Item leftSection={<IconLogout size={16} />} onClick={logout}>
              Sign out
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </header>
      <SettingsModal opened={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <div className="lq-document-chat">
        <DocumentChatTab verifiedRevision={access.revision} />
      </div>
    </main>
  );
};
