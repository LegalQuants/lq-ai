"""Print the requirement line that installs the spaCy model from a mirror (#676).

Usage, as the gateway Dockerfiles run it:

    python spacy_model_requirement.py uv.lock https://mirror.example/en_core_web_lg-3.8.0-py3-none-any.whl

uv.lock records the model's GitHub URL and the sha256 of that wheel. A mirror
serves the same file at another URL, so the line pairs the mirror's URL with
the locked hash, and `uv pip install --require-hashes` refuses a file that
differs from the one the lockfile pins. Standard library only: it runs before
the venv exists.
"""

from __future__ import annotations

import sys
import tomllib
from pathlib import Path

PACKAGE = "en-core-web-lg"


def requirement(lock_text: str, url: str) -> str:
    """The pinned requirement line for the model at ``url``, hashed as uv.lock records it."""

    if not url.endswith(".whl"):
        raise ValueError(f"the mirror URL must end in the wheel's file name (.whl): {url}")
    for package in tomllib.loads(lock_text).get("package", []):
        if package.get("name") == PACKAGE:
            wheels = package.get("wheels", [])
            if len(wheels) != 1 or not str(wheels[0].get("hash", "")).startswith("sha256:"):
                raise ValueError(f"uv.lock does not record one sha256-hashed wheel for {PACKAGE}")
            return f"{PACKAGE} @ {url} --hash={wheels[0]['hash']}"
    raise ValueError(f"uv.lock has no {PACKAGE} package")


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print(f"usage: {argv[0]} UV_LOCK WHEEL_URL", file=sys.stderr)
        return 2
    try:
        print(requirement(Path(argv[1]).read_text(encoding="utf-8"), argv[2]))
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
