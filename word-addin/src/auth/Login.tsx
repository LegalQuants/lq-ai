import { Alert, Button, Stack, Text, Title } from "@mantine/core";
import { useAuth } from "@/auth/AuthContext";
import { signInToWord } from "@/auth/wordDialog";
import { useEffect, useRef, useState } from "react";

export default function TaskPaneLogin() {
  const { notice } = useAuth();
  const [alert, setAlert] = useState<string>();
  const [busy, setBusy] = useState(false);
  const attempt = useRef<AbortController | null>(null);
  useEffect(() => () => attempt.current?.abort(), []);

  const signIn = async () => {
    if (attempt.current) return;
    const controller = new AbortController();
    attempt.current = controller;
    setBusy(true);
    setAlert(undefined);
    try {
      await signInToWord(controller.signal);
    } catch {
      setAlert("Sign-in didn’t finish. Try again in a supported version of Word.");
    } finally {
      attempt.current = null;
      setBusy(false);
    }
  };

  return (
    <main className="lq-auth">
      <Stack className="lq-auth-form" gap="md">
        <div>
          <strong className="lq-wordmark">LQ.AI</strong>
          <div className="lq-identity">{window.location.host}</div>
        </div>
        <Title order={1}>Document chat</Title>
        <Text size="sm">
          {busy
            ? "Complete sign-in in the LQ.AI window."
            : "Sign in through your organization’s LQ.AI app to work with this document."}
        </Text>
        {!busy && (alert || notice) && (
          <Alert role="alert" color="red">
            {alert ?? notice}
          </Alert>
        )}
        {busy ? (
          <Button variant="subtle" onClick={() => attempt.current?.abort()}>
            Cancel sign-in
          </Button>
        ) : (
          <Button size="md" onClick={signIn}>
            Sign in to LQ.AI
          </Button>
        )}
      </Stack>
    </main>
  );
}
