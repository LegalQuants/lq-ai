#!/usr/bin/env bash
# Check the Word pane that release.yml builds into the published web image.
# Builds only the pane's stage of web/Dockerfile, so it takes about a minute.
# scripts/tests/test_release_check.py checks that release.yml passes these arguments.
set -euo pipefail
cd "$(dirname "$0")/.."

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fail() { echo "word-pane-image-check: FAIL: $*" >&2; exit 1; }

build() {
  docker build --progress=plain --target word-addin -f web/Dockerfile \
    --build-arg PUBLIC_LQ_AI_API_BASE_URL=/lq/api/v1 "$@" web
}

build --build-arg WORD_ADDIN=true --build-context word-addin-src=word-addin \
  -t lq-ai-word-pane-check:local >"$tmp/build.log" 2>&1 \
  || { tail -n 40 "$tmp/build.log" >&2; fail "the pane did not build"; }

docker run --rm --network none -w /src/web/static/word-addin lq-ai-word-pane-check:local sh -euc '
  test -s manifest.xml
  for page in taskpane commands; do
    files=$(grep -oE "/word-addin/assets/[^\"]+" $page.html)
    for file in $files; do test -s ".${file#/word-addin}"; done
  done
  grep -qF /lq/api/v1 assets/taskpane-*.js
' || fail "the pane is incomplete, or does not call /lq/api/v1"

# Asking for the pane without its source must stop the build, not ship an image without it.
if build --build-arg WORD_ADDIN=true >"$tmp/missing.log" 2>&1; then
  fail "the build passed without the pane's source"
fi
grep -q 'npm ci' "$tmp/missing.log" || fail "the build without the pane's source failed too early"

echo "word-pane-image-check: ok"
