# syntax=docker/dockerfile:1@sha256:ecfaec9ed6d810b56388c508f4121597bfbba70d41a6dfeee4d8cad5f295fc32
# Initialize device type args
# use build args in the docker build command with --build-arg="BUILDARG=true"
ARG USE_CUDA=false
ARG USE_OLLAMA=false
ARG USE_SLIM=false
ARG USE_PERMISSION_HARDENING=false
# Tested with cu117 for CUDA 11 and cu121 for CUDA 12 (default)
ARG USE_CUDA_VER=cu128
# any sentence transformer model; models to use can be found at https://huggingface.co/models?library=sentence-transformers
# Leaderboard: https://huggingface.co/spaces/mteb/leaderboard 
# for better performance and multilangauge support use "intfloat/multilingual-e5-large" (~2.5GB) or "intfloat/multilingual-e5-base" (~1.5GB)
# IMPORTANT: If you change the embedding model (sentence-transformers/all-MiniLM-L6-v2) and vice versa, you aren't able to use RAG Chat with your previous documents loaded in the WebUI! You need to re-embed them.
ARG USE_EMBEDDING_MODEL=sentence-transformers/all-MiniLM-L6-v2
ARG USE_RERANKING_MODEL=""
ARG USE_AUXILIARY_EMBEDDING_MODEL=TaylorAI/bge-micro-v2

# Tiktoken encoding name; models to use can be found at https://huggingface.co/models?library=tiktoken
ARG USE_TIKTOKEN_ENCODING_NAME="cl100k_base"

ARG BUILD_HASH=dev-build
ARG BUILD_CHANNEL=unknown
# Override at your own risk - non-root configurations are untested
ARG UID=0
ARG GID=0

######## LQ.AI: Word pane ########
# The pane's source is outside this build context, so the caller passes it in. From the
# repository root:
#   docker build --build-context word-addin-src=word-addin --build-arg WORD_ADDIN=true \
#     --build-arg PUBLIC_LQ_AI_API_BASE_URL=/lq/api/v1 web
# Release images do this. Other builds leave WORD_ADDIN off and get no pane from here.
# The pane needs a path for PUBLIC_LQ_AI_API_BASE_URL, not a full URL.
# The marker keeps this stage from being empty: Docker's cache treats a copy from an empty
# stage as the last copy it made, so a build without the source could reuse an old one.
FROM scratch AS word-addin-src
COPY Dockerfile /source-not-provided

# LQ.AI: Digest-pinned for reproducible builds (#301). Bump the tag and digest together.
# The pane needs Node 24.15 or later. The web app's image below has an older 24.
FROM --platform=$BUILDPLATFORM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS word-addin
ARG WORD_ADDIN=false
WORKDIR /src/word-addin
COPY --from=word-addin-src / ./
RUN mkdir -p /src/web/static/word-addin \
    && if [ "$WORD_ADDIN" = "true" ]; then \
        test -f package-lock.json || { echo "Missing word-addin-src build context" >&2; exit 1; }; \
        npm ci --ignore-scripts; \
    fi
# Vite must reject an omitted mount. /api/v1 belongs to OpenWebUI on the release proxy.
ARG PUBLIC_LQ_AI_API_BASE_URL
RUN if [ "$WORD_ADDIN" = "true" ]; then npm run build; fi

######## WebUI frontend ########
# LQ.AI: Digest-pinned for reproducible builds (#301). Bump the tag and digest together.
FROM --platform=$BUILDPLATFORM node:24-alpine3.20@sha256:8fe019e0d57dbdce5f5c27c0b63d2775cf34b00e3755a7dea969802d7e0c2b25 AS build
ARG BUILD_HASH
ARG BUILD_CHANNEL
ARG USE_SLIM
ARG UID
ARG GID

# LQ.AI: the release number shown in the attribution line. The release
# workflow passes the tag (vX.Y.Z); local builds leave it empty and the line
# shows no number. vite.config.ts bakes it in through `define`.
ARG LQ_AI_VERSION=""
ENV LQ_AI_VERSION=${LQ_AI_VERSION}
# LQ.AI: Vite/SvelteKit bakes PUBLIC_* env vars into the static build at
# `npm run build` time. Word builds must specify the same public path for
# both stages. Local Compose dev: passed via docker-compose.yml's
# `args:` from .env's PUBLIC_LQ_AI_API_BASE_URL=http://localhost:8000/api/v1.
ARG PUBLIC_LQ_AI_API_BASE_URL=/api/v1
# LQ.AI: "true" when the Word pane is built in (see the word-addin stage).
ARG WORD_ADDIN=false

# The bundle needs a large heap, and package.json's `build` script sets it (12288 MB).
# A NODE_OPTIONS set here would lose to that flag. With Vite 8 the build peaked at
# 4.8 GB (measured outside Docker, on macOS with Node 24); Vite 5 needed 10.7 GB. The
# limit is left as it was.

WORKDIR /app

# to store git revision in build
RUN apk add --no-cache git

COPY package.json package-lock.json ./
COPY scripts/install-dependencies.sh scripts/install-dependencies.sh
# Share the CPU-only install policy with CI and local development.
RUN sh scripts/install-dependencies.sh --force

COPY . .
COPY --from=word-addin /src/web/static/word-addin/ static/word-addin/
ENV APP_BUILD_HASH=${BUILD_HASH}
ENV APP_BUILD_CHANNEL=${BUILD_CHANNEL}
# SvelteKit/Vite reads PUBLIC_* vars from `.env` at build time. Writing
# the build arg into `.env` is the most reliable substitution path —
# `process.env` alone doesn't always trigger Vite's static replacement
# of `import.meta.env.PUBLIC_*` references in client code.
RUN printf 'PUBLIC_LQ_AI_API_BASE_URL=%s\n' "${PUBLIC_LQ_AI_API_BASE_URL}" > .env \
    && npm run build \
    && if [ "$WORD_ADDIN" = "true" ]; then \
        test -s build/word-addin/taskpane.html && test -s build/word-addin/commands.html; \
    fi \
    && if [ "$USE_SLIM" = "true" ]; then find build -type f -name '*.map' -delete; fi

# Prepare backend ownership before the final copy so static assets occupy one layer.
# Group 0 write access lets arbitrary OpenShift UIDs update these assets at startup.
RUN chown -R $UID:$GID /app/backend && \
    chgrp -R 0 /app/backend/open_webui/static && \
    chmod -R g=u /app/backend/open_webui/static

######## WebUI backend ########
# LQ.AI: Digest-pinned for reproducible builds (#301). Bump the tag and digest together.
FROM python:3.12-slim-trixie@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76 AS base

# Use args
ARG USE_CUDA
ARG USE_OLLAMA
ARG USE_CUDA_VER
ARG USE_SLIM
ARG USE_PERMISSION_HARDENING
ARG USE_EMBEDDING_MODEL
ARG USE_RERANKING_MODEL
ARG USE_AUXILIARY_EMBEDDING_MODEL
ARG UID
ARG GID

# Python settings
ENV PYTHONUNBUFFERED=1

## Basis ##
ENV ENV=prod \
    PORT=8080 \
    # pass build args to the build
    USE_OLLAMA_DOCKER=${USE_OLLAMA} \
    USE_CUDA_DOCKER=${USE_CUDA} \
    USE_SLIM_DOCKER=${USE_SLIM} \
    USE_CUDA_DOCKER_VER=${USE_CUDA_VER} \
    USE_EMBEDDING_MODEL_DOCKER=${USE_EMBEDDING_MODEL} \
    USE_RERANKING_MODEL_DOCKER=${USE_RERANKING_MODEL} \
    USE_AUXILIARY_EMBEDDING_MODEL_DOCKER=${USE_AUXILIARY_EMBEDDING_MODEL}

## Basis URL Config ##
ENV OLLAMA_BASE_URL="/ollama" \
    OPENAI_API_BASE_URL=""

## API Key and Security Config ##
ENV OPENAI_API_KEY="" \
    WEBUI_SECRET_KEY="" \
    SCARF_NO_ANALYTICS=true \
    DO_NOT_TRACK=true \
    ANONYMIZED_TELEMETRY=false

#### Other models #########################################################
## whisper TTS model settings ##
ENV WHISPER_MODEL="base" \
    WHISPER_MODEL_DIR="/app/backend/data/cache/whisper/models"

## Embedding model settings ##
# Deprecated names on purpose: an image default under EMBEDDING_MODEL or RERANKING_MODEL
# would override a RAG_EMBEDDING_MODEL or RAG_RERANKING_MODEL set at run time.
ENV RAG_EMBEDDING_MODEL="$USE_EMBEDDING_MODEL_DOCKER" \
    RAG_RERANKING_MODEL="$USE_RERANKING_MODEL_DOCKER" \
    AUXILIARY_EMBEDDING_MODEL="$USE_AUXILIARY_EMBEDDING_MODEL_DOCKER" \
    SENTENCE_TRANSFORMERS_HOME="/app/backend/data/cache/embedding/models"

## Tiktoken model settings ##
ENV TIKTOKEN_ENCODING_NAME="cl100k_base" \
    TIKTOKEN_CACHE_DIR="/app/backend/data/cache/tiktoken"

## Hugging Face download cache ##
ENV HF_HOME="/app/backend/data/cache/embedding/models"

## Torch Extensions ##
# ENV TORCH_EXTENSIONS_DIR="/.cache/torch_extensions"

#### Other models ##########################################################

WORKDIR /app/backend

ENV HOME=/root
# Create user and group if not root
RUN if [ $UID -ne 0 ]; then \
    if [ $GID -ne 0 ]; then \
    addgroup --gid $GID app; \
    fi; \
    adduser --uid $UID --gid $GID --home $HOME --disabled-password --no-create-home app; \
    fi

RUN mkdir -p $HOME/.cache/chroma
RUN echo -n 00000000-0000-0000-0000-000000000000 > $HOME/.cache/chroma/telemetry_user_id

# Make sure the user has access to the app and root directory
RUN chown -R $UID:$GID /app $HOME

# Slim cannot bundle a local model server or GPU runtime.
RUN if [ "$USE_SLIM" = "true" ] && { [ "$USE_CUDA" = "true" ] || [ "$USE_OLLAMA" = "true" ]; }; then \
    echo "USE_SLIM cannot be combined with USE_CUDA or USE_OLLAMA" >&2; exit 1; fi

# Keep the slim runtime free of local document/audio processing tools.
# Git-based tool requirements require the standard image.
RUN apt-get update && \
    apt-get install -y --no-install-recommends \
    curl jq ca-certificates zstd \
    && if [ "$USE_SLIM" != "true" ]; then \
    apt-get install -y --no-install-recommends \
    git build-essential gcc libmariadb-dev ffmpeg libsm6 libxext6; \
    fi && rm -rf /var/lib/apt/lists/*

# install python dependencies
COPY --chown=$UID:$GID ./backend/requirements*.lock ./

# Set UV_LINK_MODE to copy to prevent 0-byte file corruption in QEMU arm64 cross-builds
ENV UV_LINK_MODE=copy

ENV UV_COMPILE_BYTECODE=1

RUN --mount=from=ghcr.io/astral-sh/uv:0.12.10@sha256:2bb3ebca0a796a155094a27773d290c4b074572e6107f171d88d086682fd2500,source=/uv,target=/bin/uv \
    set -e; \
    if [ "$USE_SLIM" = "true" ]; then \
    uv pip install --system --no-deps --require-hashes -r requirements-slim.lock --no-cache-dir; \
    elif [ "$USE_CUDA" = "true" ]; then \
    # If you use CUDA the whisper and embedding model will be downloaded on first use
    # Keep the matching 2.9.1 trio: torch 2.10.0 causes SIGILL on RPi 4 (#21349),
    # and newer torchaudio wheels cannot load against torch 2.9.1.
    pip3 install torch==2.9.1 torchvision==0.24.1 torchaudio==2.9.1 --index-url https://download.pytorch.org/whl/$USE_CUDA_DOCKER_VER --no-cache-dir; \
    uv pip install --system --no-deps --require-hashes -r requirements.lock --no-cache-dir; \
    python -c "import os; from sentence_transformers import SentenceTransformer; SentenceTransformer(os.environ['RAG_EMBEDDING_MODEL'], device='cpu')"; \
    python -c "import os; from sentence_transformers import SentenceTransformer; SentenceTransformer(os.environ.get('AUXILIARY_EMBEDDING_MODEL', 'TaylorAI/bge-micro-v2'), device='cpu')"; \
    python -c "import os; from faster_whisper import WhisperModel; WhisperModel(os.environ['WHISPER_MODEL'], device='cpu', compute_type='int8', download_root=os.environ['WHISPER_MODEL_DIR'])"; \
    python -c "import os; import tiktoken; tiktoken.get_encoding(os.environ['TIKTOKEN_ENCODING_NAME'])"; \
    else \
    pip3 install torch==2.9.1 torchvision==0.24.1 torchaudio==2.9.1 --index-url https://download.pytorch.org/whl/cpu --no-cache-dir; \
    uv pip install --system --no-deps --require-hashes -r requirements.lock --no-cache-dir; \
    if [ "$USE_SLIM" != "true" ]; then \
    python -c "import os; from sentence_transformers import SentenceTransformer; SentenceTransformer(os.environ['RAG_EMBEDDING_MODEL'], device='cpu')"; \
    python -c "import os; from sentence_transformers import SentenceTransformer; SentenceTransformer(os.environ.get('AUXILIARY_EMBEDDING_MODEL', 'TaylorAI/bge-micro-v2'), device='cpu')"; \
    python -c "import os; from faster_whisper import WhisperModel; WhisperModel(os.environ['WHISPER_MODEL'], device='cpu', compute_type='int8', download_root=os.environ['WHISPER_MODEL_DIR'])"; \
    python -c "import os; import tiktoken; tiktoken.get_encoding(os.environ['TIKTOKEN_ENCODING_NAME'])"; \
    fi; \
    fi; \
    mkdir -p /app/backend/data; chown -R $UID:$GID /app/backend/data/; \
    if [ -d /app/backend/data/cache ]; then chmod -R a+rX /app/backend/data/cache; fi; \
    rm -rf /var/lib/apt/lists/*;

# Install Ollama if requested
RUN if [ "$USE_OLLAMA" = "true" ]; then \
    date +%s > /tmp/ollama_build_hash && \
    echo "Cache broken at timestamp: `cat /tmp/ollama_build_hash`" && \
    curl -fsSL https://ollama.com/install.sh | sh && \
    command -v ollama && \
    rm -rf /var/lib/apt/lists/*; \
    fi

# copy embedding weight from build
# RUN mkdir -p /root/.cache/chroma/onnx_models/all-MiniLM-L6-v2
# COPY --from=build /app/onnx /root/.cache/chroma/onnx_models/all-MiniLM-L6-v2/onnx

# copy built frontend files
COPY --chown=$UID:$GID --from=build /app/build /app/build
COPY --chown=$UID:$GID --from=build /app/CHANGELOG.md /app/CHANGELOG.md
COPY --chown=$UID:$GID --from=build /app/package.json /app/package.json

# copy backend files with the ownership and static permissions prepared above
COPY --from=build /app/backend .

RUN python -m compileall -q -x site-packages /usr/local/lib/python3.* open_webui

EXPOSE 8080

HEALTHCHECK CMD curl --silent --fail http://localhost:${PORT:-8080}/health | jq -ne 'input.status == true' || exit 1

# Minimal, atomic permission hardening for OpenShift (arbitrary UID):
# - Group 0 owns /app and /root
# - Directories are group-writable and have SGID so new files inherit GID 0
RUN if [ "$USE_PERMISSION_HARDENING" = "true" ]; then \
    set -eux; \
    chgrp -R 0 /app /root || true; \
    chmod -R g+rwX /app /root || true; \
    find /app -type d -exec chmod g+s {} + || true; \
    find /root -type d -exec chmod g+s {} + || true; \
    fi

USER $UID:$GID

ARG BUILD_HASH
ENV WEBUI_BUILD_HASH=${BUILD_HASH}
ENV DOCKER=true

CMD [ "bash", "start.sh"]
