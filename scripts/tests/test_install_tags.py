"""The install tags must agree across the files that publish and use them.

``release.yml`` publishes each image under one extra tag per kind of install (ADR 0025,
amendment of 2026-12-26). The Mac app is built to ask for one of them and the Helm chart for
another, so a name changed in one place would leave installs asking for a missing image.
"""

from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
CHART = ROOT / "deploy/helm/lq-ai"


def only_match(pattern: str, path: str) -> str:
    found = set(re.findall(pattern, (ROOT / path).read_text(encoding="utf-8")))
    assert len(found) == 1, f"{path}: expected one value for {pattern!r}, found {found}"
    return found.pop()


def published_kinds() -> list[str]:
    return only_match(r"for kind in ([a-z0-9 ]+); do", ".github/workflows/release.yml").split()


def test_mac_app_asks_for_a_published_tag() -> None:
    # The build setting and the check before it must also name the same tag.
    kind = only_match(
        r"IMAGE_TAG: \$\{\{ steps\.image-tag\.outputs\.value \}\}(\S*)",
        ".github/workflows/desktop-release.yml",
    )
    assert kind.removeprefix("-") in published_kinds()


def test_helm_chart_asks_for_a_published_tag() -> None:
    suffix = only_match(r'tagSuffix: "(.*)"', "deploy/helm/lq-ai/values.yaml")
    assert suffix.removeprefix("-") in published_kinds()


@pytest.mark.skipif(shutil.which("helm") is None, reason="helm is not installed")
@pytest.mark.parametrize(
    ("settings", "expected"),
    [
        (["image.tag=v0.10.0"], "v0.10.0-k8s"),
        (["image.tag=v1.2.3"], "v1.2.3-k8s"),
        # Published before the install tags existed.
        (["image.tag=v0.9.2"], "v0.9.2"),
        # Not a plain vX.Y.Z release.
        (["image.tag=latest"], "latest"),
        (["image.tag=v0.10.0-rc.1"], "v0.10.0-rc.1"),
        (["image.tag=v0.10.0-k8s"], "v0.10.0-k8s"),
        # Not this project's images.
        (["image.tag=v0.10.0", "image.owner=my-org"], "v0.10.0"),
        (["image.tag=v0.10.0", "image.registry=registry.example.com"], "v0.10.0"),
        # Turned off.
        (["image.tag=v0.10.0", "image.tagSuffix="], "v0.10.0"),
        (["image.tag=v0.10.0", "image.tagSuffix=null"], "v0.10.0"),
    ],
)
def test_helm_chart_image_tag(settings: list[str], expected: str) -> None:
    # The migration job is off by default. Turn it on, so that all four uses are checked.
    settings = [*settings, "migrations.enabled=true", "migrations.objectStoreClaim=claim"]
    rendered = subprocess.run(
        ["helm", "template", "lq-ai", str(CHART), "--values", str(CHART / "values-example.yaml")]
        + [argument for setting in settings for argument in ("--set", setting)],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    tags = re.findall(r'image: "\S+/lq-ai-(?:api|gateway|web):(\S+)"', rendered)
    assert tags == [expected] * 4
