"""#676 — the spaCy model is a locked dependency, a mirror cannot change it, and tests never download it."""

from __future__ import annotations

import importlib.util
import tomllib
from pathlib import Path
from types import ModuleType, SimpleNamespace

import pytest

from tests import conftest

GATEWAY = Path(__file__).resolve().parents[1]
MIRROR = "https://mirror.example/models/en_core_web_lg-3.8.0-py3-none-any.whl"


def _load_helper() -> ModuleType:
    path = GATEWAY / "docker" / "spacy_model_requirement.py"
    spec = importlib.util.spec_from_file_location("spacy_model_requirement", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


helper = _load_helper()


def _locked_model() -> dict[str, object]:
    lock = tomllib.loads((GATEWAY / "uv.lock").read_text(encoding="utf-8"))
    (package,) = [p for p in lock["package"] if p["name"] == "en-core-web-lg"]
    return dict(package)


def test_the_model_is_locked_with_a_sha256() -> None:
    package = _locked_model()
    (wheel,) = package["wheels"]  # type: ignore[misc]
    assert str(wheel["hash"]).startswith("sha256:")
    pyproject = tomllib.loads((GATEWAY / "pyproject.toml").read_text(encoding="utf-8"))
    project = pyproject["project"]
    assert "en-core-web-lg" not in project["dependencies"]
    extras = project["optional-dependencies"]
    assert "en-core-web-lg" not in extras["dev"]
    assert extras["spacy-model"] == ["en-core-web-lg"]
    assert pyproject["tool"]["uv"]["sources"]["en-core-web-lg"]["url"] == wheel["url"]


def test_the_declared_model_metadata_matches_the_pinned_wheel() -> None:
    """`uv lock` trusts this entry instead of reading the wheel, so it must not go stale."""
    pyproject = tomllib.loads((GATEWAY / "pyproject.toml").read_text(encoding="utf-8"))
    uv = pyproject["tool"]["uv"]
    (declared,) = [m for m in uv["dependency-metadata"] if m["name"] == "en-core-web-lg"]

    url = uv["sources"]["en-core-web-lg"]["url"]
    assert url.endswith(f"/en_core_web_lg-{declared['version']}-py3-none-any.whl")
    assert declared["version"] == _locked_model()["version"]


def test_requirement_pairs_the_mirror_url_with_the_locked_hash() -> None:
    (wheel,) = _locked_model()["wheels"]  # type: ignore[misc]
    lock_text = (GATEWAY / "uv.lock").read_text(encoding="utf-8")

    line = helper.requirement(lock_text, MIRROR)

    assert line == f"en-core-web-lg @ {MIRROR} --hash={wheel['hash']}"
    assert "github.com" not in line


def test_requirement_refuses_a_url_that_is_not_a_wheel() -> None:
    lock_text = (GATEWAY / "uv.lock").read_text(encoding="utf-8")
    with pytest.raises(ValueError, match="wheel"):
        helper.requirement(lock_text, "https://mirror.example/models/")


def test_requirement_refuses_a_lock_without_the_model() -> None:
    with pytest.raises(ValueError, match="no en-core-web-lg"):
        helper.requirement('version = 1\n[[package]]\nname = "spacy"\n', MIRROR)
    unhashed = '[[package]]\nname = "en-core-web-lg"\nwheels = [{ url = "x.whl" }]\n'
    with pytest.raises(ValueError, match="sha256"):
        helper.requirement(unhashed, MIRROR)


def test_main_prints_the_line_and_fails_on_errors(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert helper.main(["prog", str(GATEWAY / "uv.lock"), MIRROR]) == 0
    assert capsys.readouterr().out.startswith(f"en-core-web-lg @ {MIRROR} --hash=sha256:")

    empty = tmp_path / "uv.lock"
    empty.write_text("version = 1\n", encoding="utf-8")
    assert helper.main(["prog", str(empty), MIRROR]) == 1
    assert "no en-core-web-lg" in capsys.readouterr().err
    assert helper.main(["prog"]) == 2


@pytest.mark.parametrize("dockerfile", ["Dockerfile", "Dockerfile.release"])
def test_the_images_install_the_model_from_the_lock(dockerfile: str) -> None:
    text = (GATEWAY / dockerfile).read_text(encoding="utf-8")
    assert "spacy download" not in text
    assert "ARG SPACY_MODEL_WHEEL_URL" in text
    default, mirror = text.split("ARG SPACY_MODEL_WHEEL_URL", 1)[1].split("else", 1)
    assert "uv sync --frozen --no-install-project --extra spacy-model" in default
    assert "--extra spacy-model" not in mirror
    assert "--require-hashes" in mirror


def _item(marked: bool) -> pytest.Item:
    marker = object() if marked else None
    return SimpleNamespace(get_closest_marker=lambda name: marker)  # type: ignore[return-value]


def test_a_model_test_skips_when_the_model_is_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(conftest, "spacy_model_installed", lambda: False)
    for name in conftest.REQUIRE_SPACY_MODEL_ENVS:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("CI", "false")  # an explicit false keeps the skip
    with pytest.raises(pytest.skip.Exception, match="en_core_web_lg is not installed"):
        conftest.pytest_runtest_setup(_item(marked=True))
    conftest.pytest_runtest_setup(_item(marked=False))  # other tests run


@pytest.mark.parametrize("name", ["CI", "LQ_AI_REQUIRE_SPACY_MODEL"])
def test_a_model_test_fails_when_ci_requires_the_model(
    monkeypatch: pytest.MonkeyPatch, name: str
) -> None:
    monkeypatch.setattr(conftest, "spacy_model_installed", lambda: False)
    for other in conftest.REQUIRE_SPACY_MODEL_ENVS:
        monkeypatch.delenv(other, raising=False)
    monkeypatch.setenv(name, "true")
    with pytest.raises(pytest.fail.Exception, match=f"{name} is set"):
        conftest.pytest_runtest_setup(_item(marked=True))


def test_a_model_test_runs_when_the_model_is_installed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(conftest, "spacy_model_installed", lambda: True)
    monkeypatch.setenv("CI", "true")
    conftest.pytest_runtest_setup(_item(marked=True))


def test_a_download_attempt_names_the_marker() -> None:
    with pytest.raises(RuntimeError, match=r"pytest.mark.spacy_model"):
        conftest._refuse_spacy_download("en_core_web_lg")
