import { MantineProvider } from "@mantine/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "@/auth/AuthContext";
import TaskPaneLogin from "@/auth/Login";
import { apiRequest } from "@/services/apiClient";
import { getSession, storeSession } from "@/taskpane/auth";

// Exercise the form, real generated client and session boundary with a simulated server.
const login = {
  access_token: "access",
  expires_in: 3600,
  refresh_token: "refresh",
  user: { id: "alice", email: "a@example.org", is_admin: false, mfa_enabled: true },
};
const challenge = { mfa_token: "temporary", methods: ["totp", "recovery_code"] };
const json = (status: number, data: unknown) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const fetchMock = vi.fn<(request: Request) => Promise<Response>>();
let container: HTMLDivElement;
let root: Root;

function Pane() {
  const { user } = useAuth();
  return user ? <span>Welcome {user.id}</span> : <TaskPaneLogin />;
}

beforeEach(async () => {
  localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <MantineProvider>
        <AuthProvider>
          <Pane />
        </AuthProvider>
      </MantineProvider>
    )
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const fill = (selector: string, value: string) => {
  const input = container.querySelector<HTMLInputElement>(selector)!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const submit = async () => {
  await act(async () => {
    container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
  });
};

const signIn = async () => {
  fill('input[type="email"]', login.user.email);
  fill('input[type="password"]', "example");
  await submit();
};

const codeField = 'input[autocomplete="one-time-code"]';

it("opens the pane immediately when the server issues a session", async () => {
  fetchMock.mockResolvedValueOnce(
    json(200, { ...login, user: { ...login.user, mfa_enabled: false } })
  );
  await signIn();
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(container.textContent).toContain("Welcome alice");
  expect(getSession()?.access_token).toBe("access");
});

it.each([
  ["totp", "Authenticator code", "012345", "/api/v1"],
  ["totp", "Authenticator code", "012345", "/lq/api/v1"],
  ["recovery_code", "Recovery code", "abcd-efgh-ijkl", "/lq-ai-api/v1"],
])(
  "uses the server's %s challenge and verifies before storing a session",
  async (method, label, code, base) => {
    vi.stubGlobal("__WORD_LQ_API_PATH__", base);
    fetchMock.mockResolvedValueOnce(json(423, { ...challenge, methods: [method] }));
    fetchMock.mockResolvedValueOnce(json(200, login));
    await signIn();
    const first = fetchMock.mock.calls[0][0];
    expect(new URL(first.url).pathname).toBe(base + "/auth/login");
    expect(first.headers.has("Authorization")).toBe(false);
    expect(await first.json()).toEqual({ email: login.user.email, password: "example" });
    expect(container.querySelector("main h1")?.textContent).toBe("Verify your sign-in");
    expect(container.textContent).toContain(label);
    expect(container.querySelector('input[type="password"]')).toBeNull();
    expect(getSession()).toBeNull();
    expect(JSON.stringify(localStorage)).not.toContain(challenge.mfa_token);
    fill(codeField, code);
    await submit();
    const second = fetchMock.mock.calls[1][0];
    expect(new URL(second.url).pathname).toBe(base + "/auth/mfa/verify");
    expect(second.headers.has("Authorization")).toBe(false);
    expect(await second.json()).toEqual({ mfa_token: challenge.mfa_token, code });
    expect(container.textContent).toContain("Welcome alice");
    expect(getSession()?.user.id).toBe("alice");
  }
);

it("lets the user retry after a denial without resending their password", async () => {
  fetchMock.mockResolvedValueOnce(json(423, challenge));
  fetchMock.mockResolvedValueOnce(json(401, { detail: "Invalid MFA code" }));
  fetchMock.mockResolvedValueOnce(json(200, login));
  await signIn();
  expect(container.textContent).toContain("Authenticator or recovery code");
  fill(codeField, "000000");
  await submit();
  expect(getSession()).toBeNull();
  expect(container.textContent).toContain("expired");
  expect(container.querySelector<HTMLInputElement>(codeField)?.value).toBe("");
  fill(codeField, "111111");
  await submit();
  expect(getSession()?.user.id).toBe("alice");
  expect(await fetchMock.mock.calls[2][0].json()).toEqual({
    mfa_token: challenge.mfa_token,
    code: "111111",
  });
});

it("discards an expired challenge and clears credentials on start over", async () => {
  fetchMock.mockResolvedValueOnce(json(423, challenge));
  await signIn();
  fill(codeField, "000000");
  const cancel = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "Start over"
  );
  act(() => cancel!.click());
  expect(container.querySelector(codeField)).toBeNull();
  expect(container.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe("");
  expect(getSession()).toBeNull();
  expect(fetchMock).toHaveBeenCalledOnce();
});

it.each([{ methods: ["totp"] }, { mfa_token: "temporary", methods: ["unknown"] }])(
  "rejects malformed or unsupported challenges",
  async (body) => {
    fetchMock.mockResolvedValueOnce(json(423, body));
    await signIn();
    expect(getSession()).toBeNull();
    expect(container.textContent).toContain("unsupported");
    expect(container.querySelector(codeField)).toBeNull();
  }
);

it("still enforces a required password change after verification", async () => {
  fetchMock.mockResolvedValueOnce(json(423, challenge));
  fetchMock.mockResolvedValueOnce(
    json(200, { ...login, user: { ...login.user, must_change_password: true } })
  );
  await signIn();
  fill(codeField, "000000");
  await submit();
  expect(getSession()).toBeNull();
  expect(container.textContent).toContain("Change your password");
});

it("ignores a verification response after a different account signs in", async () => {
  let resolve!: (response: Response) => void;
  const pending = new Promise<Response>((done) => {
    resolve = done;
  });
  fetchMock.mockResolvedValueOnce(json(423, challenge)).mockReturnValueOnce(pending);
  await signIn();
  fill(codeField, "012345");
  await submit();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await act(async () => {
    storeSession({ ...login, user: { ...login.user, id: "bob" } });
    resolve(json(200, login));
  });
  expect(getSession()?.user.id).toBe("bob");
  expect(container.textContent).toContain("Welcome bob");
});

it.each(["detail", "error"])("handles an enrollment gate in the %s envelope", async (key) => {
  fetchMock.mockResolvedValueOnce(
    json(200, { ...login, user: { ...login.user, mfa_enabled: false } })
  );
  await signIn();
  fetchMock.mockResolvedValueOnce(json(403, { [key]: { code: "mfa_enrollment_required" } }));
  await act(async () => {
    await expect(apiRequest("/models")).rejects.toMatchObject({ status: 403 });
  });
  expect(getSession()).toBeNull();
  expect(container.textContent).toContain("Set up MFA");
});

it("does not turn unrelated permission errors into MFA requirements", async () => {
  fetchMock.mockResolvedValueOnce(json(200, login));
  await signIn();
  fetchMock.mockResolvedValueOnce(json(403, { detail: { code: "forbidden" } }));
  await expect(apiRequest("/skills")).rejects.toMatchObject({ status: 403 });
  expect(getSession()?.user.id).toBe("alice");
});

it("does not clear a new session when a previous account was denied access", async () => {
  fetchMock.mockResolvedValueOnce(json(200, login));
  await signIn();
  fetchMock.mockResolvedValueOnce(json(403, { detail: { code: "mfa_enrollment_required" } }));
  const pending = apiRequest("/models");
  act(() => {
    storeSession({ ...login, user: { ...login.user, id: "bob" } });
  });
  await expect(pending).rejects.toMatchObject({ status: 403 });
  expect(getSession()?.user.id).toBe("bob");
});

it("keeps the pane closed if the password is refused", async () => {
  fetchMock.mockResolvedValueOnce(json(401, { detail: "Invalid credentials" }));
  await signIn();
  expect(getSession()).toBeNull();
  expect(container.querySelector(".lq-wordmark")?.textContent).toBe("LQ.AI");
  expect(container.querySelector("main h1")?.textContent).toBe("Sign in");
  expect(container.querySelector('[aria-label="Toggle password visibility"]')).toBeTruthy();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "Incorrect email or password"
  );
  expect(container.querySelector(codeField)).toBeNull();
});
