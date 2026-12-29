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
  docker build --progress=plain --target word-addin -f web/Dockerfile "$@" web
}

mount=(--build-arg PUBLIC_LQ_AI_API_BASE_URL=/lq/api/v1)
source_context=(--build-context word-addin-src=word-addin)
build --build-arg WORD_ADDIN=true "${source_context[@]}" "${mount[@]}" \
  --iidfile "$tmp/image" >"$tmp/build.log" 2>&1 \
  || { tail -n 40 "$tmp/build.log" >&2; fail "the pane did not build"; }

docker run --rm --network none -w /src/web/static/word-addin "$(cat "$tmp/image")" sh -euc '
  test -s manifest.xml
  for size in 16 32 80; do test -s "assets/icon-$size.png"; done
  for page in taskpane commands; do
    grep -qE "/word-addin/assets/[^\"]+\.js\"" "$page.html"
    files=$(grep -oE "/word-addin/assets/[^\"]+" $page.html)
    for file in $files; do test -s ".${file#/word-addin}"; done
  done
  grep -qE "/word-addin/assets/[^\"]+\.css\"" taskpane.html
  grep -qF /lq/api/v1 assets/taskpane-*.js
' || fail "the pane is incomplete, or does not call /lq/api/v1"

# Omit each required input separately and check the reason for the failure.
if build --build-arg WORD_ADDIN=true "${mount[@]}" >"$tmp/missing.log" 2>&1; then
  fail "the build passed without the pane's source"
fi
grep -q 'Missing word-addin-src build context$' "$tmp/missing.log" \
  || { tail -n 40 "$tmp/missing.log" >&2; fail "expected the missing source guard"; }
if build --build-arg WORD_ADDIN=true "${source_context[@]}" >"$tmp/mount.log" 2>&1; then
  fail "the build passed without the public API mount"
fi
grep -q 'Set PUBLIC_LQ_AI_API_BASE_URL to the same-origin' "$tmp/mount.log" \
  || { tail -n 40 "$tmp/mount.log" >&2; fail "expected Vite to reject the missing mount"; }

# Ordinary web builds require neither input. The empty copy preserves any prebuilt pane.
build --iidfile "$tmp/default" >"$tmp/default.log" 2>&1 \
  || { tail -n 40 "$tmp/default.log" >&2; fail "default web build requires Word inputs"; }
docker run --rm --network none -w /src/web/static/word-addin "$(cat "$tmp/default")" sh -euc '
  test -z "$(ls -A)"
' || fail "the default stage supplied a pane"

echo "word-pane-image-check: ok"
