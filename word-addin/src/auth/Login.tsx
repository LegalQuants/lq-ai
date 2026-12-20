import { Alert, Button, Card, PasswordInput, Stack, TextInput, Title } from "@mantine/core";
import { useAuth, type PendingMfa } from "@/auth/AuthContext";
import { type FormEvent, useState } from "react";

export default function TaskPaneLogin() {
  const auth = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<PendingMfa | null>(null);
  const [code, setCode] = useState("");
  const [alert, setAlert] = useState<string | null>(auth.notice ?? null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setAlert(null);
    try {
      if (challenge) {
        await challenge.verify(code);
      } else {
        const result = await auth.login(email.trim(), password, "taskpane");
        if ("verify" in result) setChallenge(result);
      }
    } catch (err) {
      setAlert(err instanceof Error ? err.message : "Unable to sign in.");
    } finally {
      setPassword("");
      setCode("");
      setBusy(false);
    }
  };

  const totp = challenge?.methods.includes("totp");
  const recovery = challenge?.methods.includes("recovery_code");
  const label = totp
    ? recovery
      ? "Authenticator or recovery code"
      : "Authenticator code"
    : "Recovery code";

  return (
    <Card mt="xl" mx="xs">
      <form onSubmit={submit}>
        <Stack>
          <Title order={2}>{challenge ? "Verify your sign-in" : "Sign in"}</Title>
          {challenge ? (
            <TextInput
              key="code"
              label={label}
              description={email}
              autoComplete="one-time-code"
              inputMode={recovery ? "text" : "numeric"}
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
              required
              disabled={busy}
              value={code}
              onChange={(event) => setCode(event.currentTarget.value)}
            />
          ) : (
            <>
              <TextInput
                label="Email address"
                type="email"
                autoComplete="username"
                required
                disabled={busy}
                value={email}
                onChange={(event) => setEmail(event.currentTarget.value)}
              />
              <PasswordInput
                label="Password"
                autoComplete="current-password"
                required
                disabled={busy}
                value={password}
                onChange={(event) => setPassword(event.currentTarget.value)}
              />
            </>
          )}
          {alert && <Alert color="red">{alert}</Alert>}
          <Button type="submit" loading={busy} disabled={!!challenge && !code.trim()}>
            {challenge ? "Verify" : "Sign in"}
          </Button>
          {challenge && (
            <Button
              type="button"
              variant="subtle"
              disabled={busy}
              onClick={() => {
                setChallenge(null);
                setCode("");
                setAlert(null);
              }}
            >
              Start over
            </Button>
          )}
        </Stack>
      </form>
    </Card>
  );
}
