import { useEffect, useState } from "react";
import { useAtomValue } from "jotai";
import { initializeApp } from "@/services/bootstrap";
import { sessionRevision, sessionRevisionAtom } from "@/store";
import { getSession, refreshAccessToken, sameLogin, type AuthSession } from "./auth";

type Access = {
  id: string;
  revision: number;
  checking: boolean;
  opened: boolean;
  until: number;
};

/** An expired pane keeps its local proposal state while locked. A replaced
 * login or terminal denial invalidates the entire conversation instead. */
export function useDocumentAccess(session: AuthSession | null, supported: boolean) {
  const id = session?.loginId;
  const revision = useAtomValue(sessionRevisionAtom);
  const [attempt, setAttempt] = useState(0);
  const [access, setAccess] = useState<Access | null>(null);

  useEffect(() => {
    if (!id || !supported) return;
    const checking = sessionRevision();
    let active = true;
    const publish = (until: number, pending: boolean) => {
      if (!active) return;
      setAccess((old) => ({
        id,
        revision: checking,
        checking: pending,
        opened: !!until || !!(old?.opened && old.id === id && old.revision === checking),
        until,
      }));
    };
    async function verify() {
      const login = getSession();
      if (!login || login.loginId !== id) return null;
      if (Date.now() >= login.expires_at) {
        const fresh = await refreshAccessToken(login);
        if (!fresh || !sameLogin(login, fresh) || Date.now() >= fresh.expires_at) return null;
      }
      if (!active || checking !== sessionRevision() || !sameLogin(login, getSession())) return null;
      return initializeApp();
    }
    publish(0, true);
    void verify().then(
      (until) => publish(until ?? 0, false),
      () => publish(0, false)
    );
    return () => {
      active = false;
    };
    // A rotation never starts a check or recovers a denial. A new sign-in
    // remounts this hook. Otherwise the user must explicitly retry.
  }, [id, supported, attempt]);

  const current = getSession();
  const same =
    !!access && access.id === id && access.revision === revision && sameLogin(session, current);
  const deadline = same && current ? Math.min(access.until, current.expires_at) : 0;

  useEffect(() => {
    if (!access || !deadline) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const left = deadline - Date.now();
      if (left <= 0) {
        setAccess((old) => (old === access ? { ...old, until: 0 } : old));
      } else {
        timer = setTimeout(check, Math.min(left, 2147483647));
      }
    };
    check();
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [access, deadline]);

  return {
    checking: !access || access.id !== id || (same && access.checking),
    opened: same && access.opened,
    until: Date.now() < deadline ? deadline : 0,
    revision,
    retry: () => setAttempt((value) => value + 1),
  };
}
