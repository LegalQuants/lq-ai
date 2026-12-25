# LQ.AI Inference Gateway

Per [PRD §4](../docs/PRD.md#4-the-lq-ai-inference-gateway), the gateway is the security boundary — the only component holding privileged provider API keys, and the only egress path for customer prompts.

OpenAI-compatible surface (`/v1/chat/completions`, `/v1/embeddings`) plus admin endpoints under `/admin/v1`.

## Quick start

```bash
uv sync --extra dev               # creates .venv from the committed uv.lock
source .venv/bin/activate
uvicorn app.main:app --reload --port 8001
```

Dependencies are locked with [uv](https://docs.astral.sh/uv/) per
[ADR 0023](../docs/adr/0023-uv-lockfiles-gateway-api.md); after editing
`pyproject.toml`, run `uv lock` and commit the updated `uv.lock` (CI gates on
`uv lock --check`).

Health check: `curl http://localhost:8001/health`

## The spaCy model and mirrors

The anonymisation layer loads spaCy's `en_core_web_lg` model. spaCy publishes
it as a wheel on GitHub releases, not on PyPI, so `pyproject.toml` names it
with a URL source and `uv.lock` pins that URL and the wheel's SHA-256.
Both Docker images include the model. Gateway CI installs it for the
anonymisation tests. The deployment setting `anonymization.enabled` still
controls whether inference uses anonymisation.

The local quick start and `make install-gateway` omit the model. To enable
local testing with the real analyzer, run this from `gateway/`:

```bash
uv sync --frozen --extra dev --extra spacy-model
```

Keep the extra on subsequent syncs to retain the model.

On a network that cannot reach github.com, put the same wheel
(`en_core_web_lg-3.8.0-py3-none-any.whl`, the version in `uv.lock`) on a mirror
you control, and point the other packages at your PyPI mirror with
`UV_DEFAULT_INDEX`. The mirror's file must be byte for byte the one `uv.lock`
pins: the install checks its sha256 and refuses any other file.

- **Image build.** Pass the mirror's URL as a build argument. The build skips
  the model in the locked sync and installs it from the mirror against the
  locked hash (`docker/spacy_model_requirement.py`):

  ```bash
  docker build --build-arg SPACY_MODEL_WHEEL_URL=https://mirror.example/en_core_web_lg-3.8.0-py3-none-any.whl gateway
  docker build -f gateway/Dockerfile.release --build-arg SPACY_MODEL_WHEEL_URL=https://mirror.example/en_core_web_lg-3.8.0-py3-none-any.whl .
  ```

- **Development venv.** The same two steps by hand:

  ```bash
  uv sync --frozen --extra dev
  python docker/spacy_model_requirement.py uv.lock https://mirror.example/en_core_web_lg-3.8.0-py3-none-any.whl > /tmp/spacy-model.txt
  uv pip install --no-deps --require-hashes -r /tmp/spacy-model.txt
  ```

Without the model, the tests that load the real analyzer (marked
`spacy_model`) skip and say why. When `CI` is set (GitHub Actions sets
`CI=true` in every job) or `LQ_AI_REQUIRE_SPACY_MODEL=1`, they fail
instead. A test that loads the analyzer without that marker fails at the
download rather than reaching the network.

## Configuration

The gateway reads a single YAML config (`gateway.yaml`); see [`../gateway.yaml.example`](../gateway.yaml.example) for the full schema.

## Tests

```bash
pytest                    # unit + integration
pytest -m "not provider"  # skip real-provider integration tests
ruff check .
ruff format --check .
mypy .
```

## Status

M1 build in progress. See [`../docs/M1-IMPLEMENTATION-ORDER.md`](../docs/M1-IMPLEMENTATION-ORDER.md) for task breakdown.
