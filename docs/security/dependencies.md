# Dependencies & Vulnerability Monitoring

> **Scope:** how LQ.AI manages its dependency tree, monitors for vulnerabilities, and ships updates. Pairs with the SBOM shipped with every release (see [docs/security/releases/README.md](releases/README.md)).

## Dependency review

Per [CLAUDE.md's "Don't add libraries without justification" principle](../../CLAUDE.md), every new dependency added to `api/`, `gateway/`, or `web/` requires an explicit justification in the PR description. The bar is: "what does this give us that we couldn't reasonably build, and is the trade-off worth the SBOM entry?"

For dependencies touching:
- **Authentication / authorization / cryptography** — request human security review by a
  maintainer even outside the paths in [.github/CODEOWNERS](../../.github/CODEOWNERS).
- **LLM-provider SDKs** affect the Inference Gateway boundary (PRD §4) and require the same review.
- **Web frontend** — must not introduce React or other framework runtimes alongside SvelteKit; the boundary lives in [ADR 0009](../adr/0009-web-lq-ai-shell-coexistence.md).

## Lockfiles (gateway/, api/)

Per [ADR 0023](../adr/0023-uv-lockfiles-gateway-api.md), `gateway/` and `api/` are locked with [uv](https://docs.astral.sh/uv/). Two layers, deliberately separated:

- **Policy** — `pyproject.toml` keeps the tight range windows with rationale comments (intent: which versions we accept, and why).
- **Fact** — the committed `uv.lock` pins the exact resolved tree, transitives included (what actually ships).

This makes the shipped dependency tree a **reviewed artifact**: container images install with `uv sync --frozen`, so the tree in the image is exactly the tree in the lockfile diff a reviewer approved — the build fails rather than silently re-resolving. CI gates lock freshness with `uv lock --check`, which is the "lockfiles enforced in CI" commitment in the PRD's supply-chain posture (Appendix C risk 10, Appendix E). Dependency PRs therefore carry concrete name+version pairs that mechanical vetting (OSV advisory lookup, release-age cooldown, new-package detection in lockfile churn) can check.

The `web/` subsystem is out of scope here: its Python side still installs from the fork's `requirements.txt`, and consuming the fork's upstream-maintained `web/uv.lock` is a tracked follow-up (see ADR 0023's consequences).

## Teams bridge CI

The [Teams job](../../.github/workflows/ci.yml) checks [the bridge lock](../../teams-bridge/uv.lock)
and installs the bridge and dev extras on Python 3.12. It checks the isolated build's setuptools
wheel against the SHA-256 hash recorded in that lock.

The optional `teams` Compose profile builds the [bridge Dockerfile](../../teams-bridge/Dockerfile)
with `pip install .`. Its runtime versions can vary within the declared ranges. The
[release workflow](../../.github/workflows/release.yml) publishes images for the API, gateway,
web and proxy only. A change to the Teams CI lock alone does not patch a deployed bridge.

Dependabot proposes updates to the Teams lock. Maintainers review the changes and handle
the CI installer and build backend pins. For a setuptools update, verify the wheel hash,
update both version pins and the hash in [pyproject.toml](../../teams-bridge/pyproject.toml),
then run `uv lock` from `teams-bridge/` with the Teams job's version of uv.
Commit the regenerated lock with the manifest and run the [bridge checks](../test-strategy.md).

## Automated scanning

Two layers of automated dependency-vulnerability scanning:

1. **GitHub Advisory Database / Dependabot.** [`.github/dependabot.yml`](../../.github/dependabot.yml) configures monthly version updates (on the 28th) for `api/`, `gateway/` and `teams-bridge/` (uv), `web/`, `site/` and `word-addin/` (npm), and `.github/workflows/` (actions). Security updates do not wait for that schedule: an alert with a fix available can open a PR at any time, up to GitHub's limit on open security PRs. For the uv ecosystems, updates arrive as lock-pinned bumps against `uv.lock` with a 7-day release-age cooldown, not range widenings. `web/` is **security-updates only** (`open-pull-requests-limit: 0`): it is a vendored OpenWebUI fork pinned by [ADR 0001](../adr/0001-openwebui-fork-pin.md), so routine version currency arrives with the quarterly rebase rather than between refreshes. Advisories against `web/` packages still open PRs — that limit constrains version updates only.

   Container images are pinned by tag and multi-arch index digest (#301) and covered by two more ecosystems, which do version currency only and run weekly (Dependabot has no security-update channel for docker):
   - `docker`: the Dockerfiles in `api/`, `gateway/`, `slack-bridge/`, `teams-bridge/` and `proxy/`, plus the Helm chart's rustfs pin ([ADR 0036](../adr/0036-bundled-object-store-rustfs.md)).
   - `docker-compose`: the root compose files.

   Both refresh digests and allow patch tag moves only (minor and major tag bumps are ignored; 7-day cooldown). The exception is `ollama/ollama:latest` in `docker-compose.yml`: a refresh of `latest` is a real Ollama version upgrade, so it arrives as its own PR. The pinned bases in `web/Dockerfile` are not refreshed at all between rebases (`open-pull-requests-limit: 0`, and there is no advisory channel to fall back on), and the `# syntax=` directive pins are bumped by hand. Whether hosted Dependabot actually proposes digest-only refreshes for versioned tags is unconfirmed until the first docker PRs land (see the comment in `dependabot.yml`).
2. **SBOM scanning.** The SBOM produced by the release workflow (per [docs/security/releases/README.md](releases/README.md)) is in SPDX JSON format and is parseable by any SCA tool. Operators evaluating a specific release can run `grype sbom:./api.spdx.json` (or equivalent) to check the dependency snapshot.

## Update cadence

| Severity | Response time |
|---|---|
| Critical | Patch released within 30 days |
| High | Patch released within 60 days |
| Medium | Folded into the next minor release |
| Low | Folded as convenient |

These mirror the vulnerability-fix commitments in [SECURITY.md](../../SECURITY.md). The cadence applies to both first-party fixes (LQ.AI code) and dependency advisories (upstream library fixes).

## Operator workflows

### Verifying a release's dependency tree

```bash
# Download the SBOM attestation from the registry
cosign download attestation \
  --predicate-type=https://spdx.dev/Document \
  ghcr.io/legalquants/lq-ai-api:vX.Y.Z \
  | jq -r '.payload' | base64 -d | jq '.predicate' > api.spdx.json

# Scan with grype (or any SCA tool)
grype sbom:./api.spdx.json
```

### Pinning to a specific patch version

Set `image.tag` to the release you want in your reviewed `my-values.yaml`, as
[Pin the image version](../operate/install-helm.md#pin-the-image-version) describes.
Upgrade in the namespace where you installed the release. If your current namespace differs,
add `--namespace <original-namespace>` to the command below.

```bash
helm upgrade lq-ai ./deploy/helm/lq-ai -f my-values.yaml
```

## Known transitive risks

- **OpenWebUI fork.** `web/` is forked from OpenWebUI at the version pinned in [ADR 0001](../adr/0001-openwebui-fork-pin.md). Upstream advisories affect us; we track them and pull fixes per the cadence above. The fork pin means we don't auto-update with upstream master.
- **pgvector / Postgres.** Vector-index queries are powered by pgvector. Advisories against pgvector are uncommon (it's a thin C extension), but the Postgres major version (16 at M1) follows community LTS.

## Reporting a vulnerability in a dependency

If you find a vulnerability in a dependency that we ship, report it to the upstream project first; advise us via the channel in [SECURITY.md](../../SECURITY.md) so we can fast-track the bump if the advisory is severe enough.
