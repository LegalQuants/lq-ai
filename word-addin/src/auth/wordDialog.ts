import { sessionRevision } from "@/store";
import {
  apiBase,
  deploymentOrigin,
  getSession,
  revokeWord,
  storeSession,
  withSessionLock,
  wordAuth,
  type LoginResponseWire,
} from "@/taskpane/auth";

function encode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));

/** One attempt owns a single dialog, one verifier and one storage transaction. */
export async function signInToWord(signal: AbortSignal): Promise<void> {
  const origin = deploymentOrigin();
  const revision = sessionRevision();
  if (
    !origin.startsWith("https://") ||
    !crypto.subtle ||
    !Office.context.requirements.isSetSupported("DialogApi", "1.2") ||
    !Office.context.requirements.isSetSupported("DialogOrigin", "1.1")
  ) {
    throw new Error("Secure Office dialogs are unavailable.");
  }
  const callback = origin + "/lq-ai/login";
  const state = random();
  const verifier = random();
  const challenge = encode(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))
  );
  const expires = Date.now() + 5 * 60_000;
  const current = () =>
    !signal.aborted && Date.now() < expires && revision === sessionRevision() && !getSession();
  if (!current()) throw new Error("Session changed.");

  return new Promise<void>((resolve, reject) => {
    let dialog: Office.Dialog | undefined;
    let phase: "opening" | "ready" | "exchange" | "closed" = "opening";
    const exchange = new AbortController();
    function finish(success = false) {
      if (phase === "closed") return;
      phase = "closed";
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      exchange.abort();
      if (success) resolve();
      else reject(new Error("Word authorization ended."));
      dialog?.close();
    }
    const cancel = () => finish();
    const timer = setTimeout(cancel, expires - Date.now());
    signal.addEventListener("abort", cancel, { once: true });

    async function redeem(code: string) {
      let login: LoginResponseWire | undefined;
      try {
        const requestedAt = Date.now();
        const response = await wordAuth(
          "exchange",
          { state, code, callback, code_verifier: verifier },
          exchange.signal
        );
        if (!response.ok) throw new Error();
        const result: LoginResponseWire = await response.json();
        login = result;
        await withSessionLock(() => {
          if (phase !== "exchange" || !current()) throw new Error();
          storeSession(result, requestedAt);
          login = undefined;
          finish(true);
        });
      } catch {
        cancel();
        if (login?.logout_token) void revokeWord(login.logout_token);
      }
    }

    try {
      Office.context.ui.displayDialogAsync(
        callback + "?word=1",
        { displayInIframe: false, height: 70, width: 40 },
        (result) => {
          if (result.status !== Office.AsyncResultStatus.Succeeded) return cancel();
          if (phase === "closed" || !current()) {
            result.value.close();
            return cancel();
          }
          const opened = result.value;
          dialog = opened;
          try {
            opened.addEventHandler(Office.EventType.DialogEventReceived, cancel);
            opened.addEventHandler(Office.EventType.DialogMessageReceived, (event) => {
              if (phase === "closed") return;
              try {
                if (!current() || !("message" in event) || event.origin !== origin) return cancel();
                const body = JSON.parse(event.message);
                if (
                  body?.type === "ready" &&
                  phase === "opening" &&
                  Object.keys(body).length === 1
                ) {
                  phase = "ready";
                  opened.messageChild(
                    JSON.stringify({
                      type: "word",
                      state,
                      code_challenge: challenge,
                      code_challenge_method: "S256",
                      callback,
                      api: apiBase(),
                    }),
                    { targetOrigin: origin }
                  );
                  return;
                }
                if (
                  phase !== "ready" ||
                  body?.type !== "authorized" ||
                  body.state !== state ||
                  Object.keys(body).length !== 3 ||
                  typeof body.code !== "string" ||
                  !/^[\w-]{43}$/.test(body.code)
                )
                  return cancel();
                phase = "exchange";
                void redeem(body.code);
              } catch {
                cancel();
              }
            });
          } catch {
            cancel();
          }
        }
      );
    } catch {
      cancel();
    }
  });
}
