# syntax=docker/dockerfile:1.7@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e

# Digest-pinned for reproducible builds (#301). Bump the tag and digest together.
FROM python:3.12-slim@sha256:a6e34c598f2467ed0e9a8d349809fcd8b5c603269512df273a0bb1784edc11b1 AS base

# ADR 0023 — dependencies install from the committed uv.lock so the shipped
# tree is exactly the reviewed tree. The uv binary is copied from the
# version-tagged upstream image (same tag-pin posture as python:3.12-slim);
# bump the tag deliberately alongside the lockfile toolchain.
COPY --from=ghcr.io/astral-sh/uv:0.12.0 /uv /uvx /usr/local/bin/

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    UV_NO_CACHE=1 \
    UV_PYTHON_DOWNLOADS=never

WORKDIR /app

# `uv sync --frozen` refuses to re-resolve: the build fails if uv.lock is
# missing or stale rather than silently shipping an unreviewed tree.
# `--no-install-project` installs dependencies only — the app/ source is
# COPY'd in below and imported from /app, matching the previous
# metadata-only `pip install .` behavior.
COPY pyproject.toml README.md uv.lock ./

# #676 — spaCy's en_core_web_lg model (the NLP backbone of the Presidio
# AnalyzerEngine, ~560MB on disk) is a locked dependency like any other:
# uv.lock pins its URL and sha256, so the sync below installs and checks it
# and the image has the model at first request without a network round-trip.
# That URL is on github.com. An operator whose network cannot reach it (a
# restricted or air-gapped build) passes the same wheel from their own mirror:
#   --build-arg SPACY_MODEL_WHEEL_URL=https://mirror.example/en_core_web_lg-3.8.0-py3-none-any.whl
# The wheel is then installed from that URL against the hash uv.lock records,
# so a mirror can serve the file but not change it. gateway/README.md has the
# mirror setup.
ARG SPACY_MODEL_WHEEL_URL=""
COPY docker/spacy_model_requirement.py /tmp/spacy_model_requirement.py
RUN if [ -z "$SPACY_MODEL_WHEEL_URL" ]; then \
        uv sync --frozen --no-install-project; \
    else \
        uv sync --frozen --no-install-project --no-install-package en-core-web-lg \
        && python /tmp/spacy_model_requirement.py uv.lock "$SPACY_MODEL_WHEEL_URL" > /tmp/spacy-model.txt \
        && uv pip install --python /app/.venv/bin/python --no-deps --require-hashes -r /tmp/spacy-model.txt; \
    fi \
    && rm -f /tmp/spacy_model_requirement.py /tmp/spacy-model.txt

# Put the locked venv first on PATH so python/uvicorn (and the entrypoint's
# CMD) resolve to the synced environment.
ENV PATH="/app/.venv/bin:$PATH"

COPY app/ ./app/

# D0.5 — entrypoint script seeds /etc/lq-ai/gateway.yaml from the
# example file on first boot when the operator has mounted a writable
# named volume but not yet supplied a writable config. See
# entrypoint.sh + docs/adr/0010-gateway-config-hot-reload.md.
COPY entrypoint.sh /usr/local/bin/lq-ai-gateway-entrypoint.sh
RUN chmod +x /usr/local/bin/lq-ai-gateway-entrypoint.sh

# A3 (Inference Gateway scaffold) requires a ``gateway.yaml`` at startup.
# The image ships without one — the operator supplies it via a volume mount
# (see ``docker-compose.yml``). The gateway reads ``GATEWAY_CONFIG_PATH`` to
# find this file; default ``/etc/lq-ai/gateway.yaml`` matches the
# documented mount target. D0.5 changed the path from ``/etc/gateway.yaml``
# to ``/etc/lq-ai/gateway.yaml`` (a directory mount) so the entrypoint
# can seed a writable copy from the read-only example without
# touching the source-controlled file.
ENV GATEWAY_CONFIG_PATH=/etc/lq-ai/gateway.yaml \
    LQ_AI_GATEWAY_CONFIG_DIR=/etc/lq-ai

EXPOSE 8001

ENTRYPOINT ["/usr/local/bin/lq-ai-gateway-entrypoint.sh"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001"]
