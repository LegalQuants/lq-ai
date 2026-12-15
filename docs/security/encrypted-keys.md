# Encrypted-at-Rest Provider Keys — Operator Workflow

> **Status:** Operator-facing workflow for the encrypted-at-rest path landed in [ADR 0011 §"Encrypted-at-rest provider keys"](../adr/0011-transparency-first-model-selection.md#encrypted-at-rest-provider-keys). The CLI helpers ship in [`gateway/app/cli.py`](../../gateway/app/cli.py); the resolver in [`gateway/app/secrets.py`](../../gateway/app/secrets.py).
>
> **Audience:** Operators deploying the LQ.AI gateway. Assumes shell familiarity and basic secrets-vault hygiene; no crypto background required.

---

## Choosing how to deliver the master key

Configure one source for the gateway and its encryption CLI. Setting both a nonempty `LQ_AI_GATEWAY_MASTER_KEY` and `LQ_AI_GATEWAY_MASTER_KEY_FILE` causes startup to fail.

| Delivery method | Where the plaintext can exist | What to check before choosing it |
| --- | --- | --- |
| Direct environment variable | The gateway's process environment. If you supply the value through a `.env` file, that file also contains the key. | Check who can inspect the container configuration or process environment, and whether backups include the `.env` file. |
| Mounted host file | The file named by `LQ_AI_GATEWAY_MASTER_KEY_FILE`. The environment contains its path. An ordinary host file survives container shutdown, and snapshots or backups can retain earlier copies. | Make the file readable by the gateway's service identity with mode `0400` or `0600`. Decide whether host backups should include it and who can restore them. |
| Secret manager delivering a mounted file | The secret manager and the file it presents to the gateway. The mount can be memory-backed or disk-backed, depending on the platform. | Verify the backing storage, effective file permissions and cleanup behavior. The platform determines whether the mount persists on disk. |

With every method, the running gateway holds the plaintext master key in memory. Anyone who obtains both the master key and the corresponding encrypted provider credentials from `gateway.yaml` can decrypt those credentials. Protect a backup containing both as you would the provider keys themselves.

The gateway reads the master key once at startup. To rotate it, re-encrypt the provider credentials with the new key, deploy the matching ciphertexts and key, then restart the gateway. Keep the previous pair protected until you have verified the rollout. See [Master-key rotation](#master-key-rotation).

## Mounted credentials

The API and its workers accept `LQ_AI_GATEWAY_KEY_FILE`. The gateway accepts
`NAME_FILE` for the shared key, the configured inbound auth name, the master
key, and the credential names selected by its model and tool providers.
Each process reads the mount once at startup. Existing env-only installations
can continue using their current variables.

Supply either a nonempty `NAME` or `NAME_FILE`. An empty direct value allows
file delivery. A blank file setting or two active sources is an error. The
direct value is used verbatim. Secret files contain UTF-8 text of up to 64 KiB.
Surrounding whitespace, including a final newline, is trimmed. Mounted service keys and provider tokens used in HTTP
headers must then contain only printable ASCII. Vertex accepts a UTF-8 path
to its service-account file. The opened target must be a regular file,
readable by the service UID, with mode 0400 or 0600. Projected symlinks are
supported. A bad global source stops startup. An invalid provider file makes
that provider unavailable, including key-optional providers. Other providers
continue serving. A source conflict rejects startup.

### Docker Compose

Provision the shared file with your secret manager, set its owner to the
service identity and apply `chmod 0400` on the host. Set the following in
the environment file used with your installation.

```dotenv
LQ_AI_GATEWAY_KEY=
LQ_AI_GATEWAY_KEY_PATH=/srv/lq-ai/secrets/gateway-shared
```

Use both manifests on every operation, keeping your existing project name.
For release installs, use `docker-compose.release.yml` as the first file
with a release image containing mounted-secret support. Its gateway startup
command requires that support even for direct environment keys. When rolling
back to an older image, restore its matching release manifest and supply its
required direct gateway key before restarting.

```sh
docker compose -f docker-compose.yml -f deploy/compose.gateway-secrets.yml up -d
```

The override mounts the file into gateway, API, ingest-worker and arq-worker.
Compose file-backed secrets depend on host permissions and mount semantics.
Docker Desktop can present the host user's file as owned by the container's
effective UID. Check the effective UID
and target mode inside each service, for example with
`id && stat -Lc '%a %u:%g' /run/secrets/lq_gateway_key`. For master or
provider keys, add a secret to the gateway service only and set its
corresponding `NAME_FILE` to that mount.

### Host processes and orchestrators

For native processes set `LQ_AI_GATEWAY_KEY_FILE=/run/lq-ai/shared` in
the API, both workers and the gateway. Set
`LQ_AI_GATEWAY_MASTER_KEY_FILE=/run/lq-ai/master` in the gateway when using
encrypted provider keys. The encryption CLI also reads that mount.

In Kubernetes, project the Secret with `defaultMode: 0400`, mount the volume
read-only, and set the appropriate `NAME_FILE` environment variable. Verify
the projected target is readable by the effective service UID. If the
projector owns it as root and your service runs as another user, provision
an owner-only file for that UID (for example through a secret-manager agent).
For example, the relevant fields in a Pod spec for a single shared key are:

```yaml
containers:
  - name: gateway
    # Keep the deployment's image, command, and other container settings.
    env:
      - name: LQ_AI_GATEWAY_KEY_FILE
        value: /run/lq-secrets/shared
    volumeMounts:
      - {name: gateway-auth, mountPath: /run/lq-secrets, readOnly: true}
volumes:
  - name: gateway-auth
    secret:
      secretName: lq-ai-auth
      defaultMode: 0400
      items:
        - {key: gateway-key, path: shared}
```

Apply the corresponding mount to each API and worker Pod and remove its
existing direct shared-key environment entry.

Mounted files reduce exposure in process environments and rendered manifests.
Host root and principals with container exec or memory access can still read
credentials. Replace the shared key in a maintenance window and restart all
four consumers together. Reloading YAML or rebuilding an adapter keeps the
current credential snapshot. For a master-key change, follow the re-encryption
procedure below and retain the previous matching key and ciphertexts for
rollback. Restoring a previous shared key also requires coordinated restarts.

## Why this exists

Provider API keys (Anthropic, OpenAI, Vertex, etc.) historically lived in `gateway.yaml` as `api_key_env: ANTHROPIC_API_KEY` — the gateway resolved the literal at runtime by reading the host's environment. That works, but the plaintext key is still:

- visible in `ps eww` / `/proc/<pid>/environ` to anyone with shell access on the host,
- present in `.env` files that frequently land in backup snapshots,
- exposed to anything that reads `os.environ` (debuggers, accidental log dumps, errant exception handlers).

The encrypted-at-rest path closes this gap. The plaintext key only exists in two places: in the operator's secrets vault (where it always belonged) and in the gateway process's memory for the duration of an adapter call. `gateway.yaml` itself carries only a Fernet ciphertext, safe to commit to a private deployment repo or stage in build artifacts.

Both paths (`api_key_env` and `api_key_encrypted`) remain supported. Different providers in the same `gateway.yaml` can pick whichever fits the operator's threat model. The deprecated `api_key: ${ANTHROPIC_API_KEY}` direct-interpolation form stays loadable through M1 + M2 per ADR 0011 — operators with new deployments should prefer the encrypted path.

---

## What you're setting up

Two artifacts:

1. A **master key** — one urlsafe-base64 256-bit value. Generated once and stored in the operator's secrets vault. The gateway reads it at startup from `LQ_AI_GATEWAY_MASTER_KEY` or the file named by `LQ_AI_GATEWAY_MASTER_KEY_FILE`.
2. One **encrypted token per provider** — a Fernet ciphertext that wraps a plaintext provider API key under the master key. Pasted into `gateway.yaml` under `providers[].api_key_encrypted`.

The gateway decrypts each token in-memory at adapter build time. The plaintext never touches disk after the operator runs the encryption helper.

---

## One-time bootstrap

Run from the gateway service container (or from `gateway/` in a checkout with the gateway's Python environment active):

```bash
# 1. Generate the master key. Output goes to stdout; usage hint goes to stderr.
python -m app.cli generate-master-key
# → gAAAAAB...your-master-key... (urlsafe-base64; 44 chars)
```

Store this value in the operator's secrets vault — the same place other small high-value secrets live (a password manager, a hardware token, a Vault entry, an SSM parameter, a sealed K8s secret). The gateway never writes it anywhere; if you lose it, see [§"What if I lose the master key?"](#what-if-i-lose-the-master-key) below.

Use the same source for the encryption CLI and the gateway. For file delivery, follow [Mounted credentials](#mounted-credentials). For direct environment delivery, export the value:

```bash
export LQ_AI_GATEWAY_MASTER_KEY=gAAAAAB...your-master-key...
```

Deployment-target equivalents:

| Target | How to bind `LQ_AI_GATEWAY_MASTER_KEY` |
|---|---|
| `docker compose` | `environment:` block on the `gateway` service, or a `.env` entry the compose file consumes |
| Kubernetes | `envFrom: secretRef:` referencing a sealed-secret / external-secrets-operator entry |
| systemd | `EnvironmentFile=` pointing at a 0600-permission file |
| direct host | shell profile that the gateway service unit reads at start |

The master key lives in the gateway process; the api/ and web/ services don't need it.

---

## Encrypting each provider key

Once the master key is configured, wrap each provider's plaintext API key:

```bash
# Interactive path — recommended. The plaintext never appears in shell history.
python -m app.cli encrypt-key --provider anthropic-prod
# Provider key (input hidden): ********
# → gAAAAAB...token-for-this-provider... (paste into gateway.yaml)
```

```bash
# Piped path — useful when the plaintext comes from another command (e.g.,
# `vault read -field=value secret/anthropic`). The plaintext still doesn't land
# in history because it's never on a command line.
vault read -field=value secret/anthropic | python -m app.cli encrypt-key --provider anthropic-prod
```

Avoid `--plaintext "<key>"` (inline argument): the plaintext lands in shell history, in `ps` output for the lifetime of the process, and possibly in your terminal scrollback. The flag exists for non-interactive automation that already handles secret hygiene; humans should prefer the interactive prompt or stdin pipe.

Each invocation produces a different ciphertext for the same plaintext — Fernet generates a fresh nonce per call (authenticated encryption requires this for safety). Don't be alarmed when a re-encrypt produces a different token; that's expected, and the gateway decrypts it identically.

The `--provider` argument is purely informational; the encrypted token doesn't bind to a provider name, so technically any token decrypts under any master key. Pass `--provider` anyway so the stderr hint reminds you which `gateway.yaml` entry the token belongs to.

---

## Pasting into `gateway.yaml`

Replace the provider's `api_key_env:` line with `api_key_encrypted:` carrying the token:

```yaml
# Before (env-var path)
providers:
  - name: anthropic-prod
    type: anthropic
    base_url: https://api.anthropic.com
    api_key_env: ANTHROPIC_API_KEY      # ← reads $ANTHROPIC_API_KEY at startup
    tier: 4
    models:
      - claude-opus-4-7

# After (encrypted-at-rest path)
providers:
  - name: anthropic-prod
    type: anthropic
    base_url: https://api.anthropic.com
    api_key_encrypted: gAAAAAB...token-for-this-provider...
    tier: 4
    models:
      - claude-opus-4-7
```

Per ADR 0011 each provider entry uses **either** `api_key_env` **or** `api_key_encrypted`, not both. The config loader rejects mixed entries at startup so a typo doesn't silently fall back to a path the operator didn't intend.

Restart the gateway (or trigger config hot-reload per [ADR 0010](../adr/0010-gateway-config-hot-reload.md)) to pick up the change. The gateway logs decryption failures with the offending provider name and the master-key env var name — wrong key or mangled token both surface the same `DecryptError` because Fernet's authenticated encryption rejects both indistinguishably.

[`gateway.yaml.example`](../../gateway.yaml.example) carries the full canonical commentary on the two paths; that file is the reference any new deployment cargo-cults from.

---

## Master-key rotation

Rotate the master key when:

- a person who had access to the master key leaves the team or changes roles,
- the master key is suspected of compromise (logged accidentally, copy-pasted somewhere it shouldn't have been, found in a snapshot you can't fully redact),
- on whatever cadence the operator's compliance regime dictates (annually is common for SOC 2 / ISO 27001 deployments; the gateway doesn't enforce a cadence).

The procedure is the same in all cases:

1. **Generate a fresh master key.**
   ```bash
   python -m app.cli generate-master-key
   # → gAAAAAB...new-master-key...
   ```

2. **Re-encrypt every provider key under the new master key.** In the CLI process, point `LQ_AI_GATEWAY_MASTER_KEY_FILE` at a separately staged new key file, or set `LQ_AI_GATEWAY_MASTER_KEY` to the new value. Set only one source. Pull the plaintext provider keys from the secrets vault:
   ```bash
   for provider in anthropic-prod openai-prod vertex-anthropic; do
     vault read -field=value "secret/$provider" \
       | python -m app.cli encrypt-key --provider "$provider"
     # paste each new token into gateway.yaml under its provider entry
   done
   ```

3. **Update `gateway.yaml`** so each `api_key_encrypted:` carries the new token. The yaml diff is large (every encrypted token changes), but the wire-format key has not changed.

4. **Replace the master key** in the configured environment variable or mounted file. Keep the previous key and matching ciphertexts together in protected rollback storage until verification is complete.

5. **Restart the gateway** (a config reload re-reads `gateway.yaml` but does not rebuild adapters; only a start does). Verify with `GET /admin/v1/provider-keys` (gateway key header) that each provider reports `configured: true` — a stale master key surfaces as `DecryptError` at adapter-build time and the provider does not register, so it shows `configured: false`. (`GET /admin/v1/providers/health` is a `501` stub as of this writing; do not rely on it.)

6. **Revoke the old master key** in your secrets vault (or mark superseded with an audit-log entry — your vault's convention). The gateway never reads it again; nothing in the deployment will accept it.

7. **Optional belt-and-suspenders:** rotate the upstream provider keys themselves (request a new key from Anthropic / OpenAI / etc., revoke the old one). The master key only protects the at-rest form; if you suspect the plaintext provider key itself leaked, rotating the master key alone doesn't help.

There is no online rotation primitive — the gateway doesn't accept two master keys simultaneously. The yaml-swap-and-restart cycle takes seconds and is the supported path; if your deployment's failure budget can't absorb a gateway restart, blue-green a fresh gateway instance with the new master key + tokens, then switch the load balancer over.

---

## What if I lose the master key?

There is no recovery. This is by design — the master key is the cryptographic root of trust for every encrypted token in `gateway.yaml`, and if a stale master key could decrypt them, the encryption wouldn't protect against backup-tape leakage in the first place.

Recovery procedure when the master key is lost:

1. **Re-issue every provider key at the upstream provider.** Log into Anthropic / OpenAI / Vertex / Bedrock / Azure / etc., revoke the old API key, generate a fresh one. (You should treat the old plaintext keys as compromised: anyone who had access to both the old master key and `gateway.yaml` had access to the plaintext, even if you can't prove they did.)
2. **Generate a fresh master key** (`python -m app.cli generate-master-key`); store it in the secrets vault.
3. **Encrypt the new plaintext provider keys** under the new master key; paste the resulting tokens into `gateway.yaml`.
4. **Swap `LQ_AI_GATEWAY_MASTER_KEY`** in the gateway's deployment environment.
5. **Restart the gateway.**

Total effort scales with the number of providers configured. For a deployment with three or four providers, the lost-key recovery is 30–60 minutes of operator time, dominated by waiting for the upstream providers' "issue new API key" UIs.

The lesson is the same as for any cryptographic root of trust: back up the master key in at least two independent vault entries (e.g., the primary password manager + a sealed envelope in a safe) before you turn on encrypted keys in production. The master key is small enough that a printed sheet locked in a drawer is a defensible backup strategy.

---

## Verifying the setup

After bootstrap or rotation, a quick smoke:

```bash
# 1. Encrypted token round-trips on the host (unit-tests this every CI run, but worth a manual check).
python -m app.cli encrypt-key --provider test < <(echo "round-trip-canary")
# → gAAAAAB...token...

# 2. Gateway adapter status — confirms decryption succeeded at startup.
#    (GET /admin/v1/providers/health is a 501 stub; use the provider-keys list.)
curl -s http://localhost:8001/admin/v1/provider-keys \
  -H "X-LQ-AI-Gateway-Key: ${LQ_AI_GATEWAY_KEY}" | jq '.provider_keys[] | {provider, configured, source}'
# → each provider you've configured should report configured: true
#    (presence of a decryptable key, not upstream acceptance — step 3 checks that)

# 3. End-to-end dispatch — confirms the decrypted key reaches the upstream provider.
curl -sX POST http://localhost:8001/v1/chat/completions \
  -H "X-LQ-AI-Gateway-Key: $LQ_AI_GATEWAY_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"smart","messages":[{"role":"user","content":"ping"}]}' \
  | jq '.choices[0].message.content, .routed_provider, .routed_inference_tier'
```

A failure during step 2 with an error message naming `LQ_AI_GATEWAY_MASTER_KEY` means the gateway loaded `gateway.yaml` but couldn't decrypt one of the `api_key_encrypted` entries — most often a mismatched master key or a token that was edited (e.g., line-wrapped) when pasted into yaml.

---

## What this doesn't do

Calibrating the operator's expectations:

- **Encrypted at rest, not encrypted in use.** The plaintext provider key exists in `GatewayConfig.providers[*].api_key` in the gateway's heap for the duration of the process. A memory dump from a compromised gateway host still recovers the plaintext. The threat model is leakage of `gateway.yaml` (committed to a repo, included in a backup, exfiltrated from a snapshot) — not leakage of live process memory.
- **The master key is still a secret you have to keep.** The encryption moves the trust boundary from "anyone with read access to `gateway.yaml` or `.env`" to "anyone with read access to the master key." The latter should be a much smaller set of people and systems.
- **Per-user provider keys are out of scope** (ADR 0011 §"Out of scope"). The Inference Gateway is the security boundary; provider keys belong to the operator, not the end user. A multi-tenant deployment that bills end-users to their own provider accounts is a different architecture.
- **No HSM or KMS integration in M1.** The master key is a raw byte string the operator manages with their existing secrets tooling. Operators who want KMS-rooted master keys (AWS KMS / GCP KMS / HashiCorp Vault Transit) should treat that as a wrapper around the bootstrap step — fetch the master key from KMS at gateway start, bind it to `LQ_AI_GATEWAY_MASTER_KEY`, never write it to disk. A first-class KMS-resolution path is a candidate post-M1 enhancement; track interest as a DE if procurement requires it.

---

## References

- [ADR 0011 §"Encrypted-at-rest provider keys"](../adr/0011-transparency-first-model-selection.md#encrypted-at-rest-provider-keys) — the decision and threat-model framing.
- [`gateway/app/cli.py`](../../gateway/app/cli.py) — `generate-master-key` and `encrypt-key` subcommands.
- [`gateway/app/secrets.py`](../../gateway/app/secrets.py) — `ProviderKeyResolver`, `encrypt_value`, `generate_master_key`, error classes.
- [`gateway/tests/test_secrets.py`](../../gateway/tests/test_secrets.py) — unit-test surface: round-trips, mixed-source rejection, wrong-master-key behavior, corrupted-ciphertext detection.
- [`gateway.yaml.example`](../../gateway.yaml.example) — canonical reference for the two key-resolution paths on a provider entry.
- [ADR 0010 — Gateway config hot-reload](../adr/0010-gateway-config-hot-reload.md) — config-change rollout semantics that apply equally to the encrypted-key path.
- [PRD §1.3 — Transparency as a founding principle](../PRD.md#13-transparency-as-a-founding-principle) — the framing under which "encrypted by default" is the right default for new deployments.
