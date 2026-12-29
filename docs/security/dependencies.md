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

The [Web Dockerfile](../../web/Dockerfile) installs Python dependencies from
`web/backend/requirements.lock` or `requirements-slim.lock`. After changing the corresponding
`.txt` files, run [`web/backend/update-locks.sh`](../../web/backend/update-locks.sh) and review
the regenerated locks. Updating the fork's `web/uv.lock` alone leaves these image pins unchanged.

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

### GitHub Advisory Database and Dependabot

[`.github/dependabot.yml`](../../.github/dependabot.yml) schedules version updates by
ecosystem. The limits below apply to open version PRs per configuration entry. Dependabot
can open security PRs outside the schedule, subject to
[GitHub's separate limit of 10 open security PRs](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference#open-pull-requests-limit).

| Ecosystem and scope | Updates | Version PR limit | Cooldown |
|---|---|---|---|
| uv in `api/`, `gateway/` and `teams-bridge/` | Monthly on the 28th | 5 each | 7 days |
| npm in `site/` and `word-addin/` | Monthly on the 28th | 5 each | 7 days |
| GitHub Actions in `.github/workflows/` | Monthly on the 28th | 5 (default) | 7 days |
| npm in `web/` and `desktop/`, uv in `web/`, pip in `web/backend/` | Security updates only | 0 each | None |
| Docker in `api/`, `gateway/`, `slack-bridge/`, `teams-bridge/`, `proxy/` and `deploy/helm/lq-ai/` | Weekly | 5 (default, shared) | 7 days |
| Docker in `web/` | Weekly | 4 | None |
| Docker Compose in the repository root | Weekly | 5 (default) | 7 days |

Review the `uv.lock` diff for each monthly uv update. Routine Web package
updates arrive with the quarterly OpenWebUI rebase ([ADR 0001](../adr/0001-openwebui-fork-pin.md)).
The Web Docker entry checks the Node and Python base images independently of that rebase.
Only Python has a tag restriction there, keeping it on 3.12.

The other Docker and Compose entries allow digest refreshes and patch tags only (#301).
Keep the Helm and Compose rustfs pins in sync ([ADR 0036](../adr/0036-bundled-object-store-rustfs.md)).
A new digest for `ollama/ollama:latest` can upgrade Ollama and gets its own PR.
Image PRs are scheduled version updates. Maintainers also check base-image advisories
and verify digests because Dependabot can suppress same-tag updates. Update Dockerfile
`# syntax=` and `COPY --from` uv pins by hand.

### SBOM scanning

The [release workflow](../../.github/workflows/release.yml) produces an [SPDX JSON SBOM](releases/README.md). Operators can
run `grype sbom:./api.spdx.json` or an equivalent tool to check a release's dependencies.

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
