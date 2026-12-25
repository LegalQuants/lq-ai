"""Agents are in effect for the tests in this folder unless a test says not.

The agent routes answer 404 with agents off (``app.agents.setting``). These
tests exercise the routes, so the app's settings are overridden to switch
agents on with the developer preview. A test that needs agents off uses the
``agents_off`` fixture.
"""

from __future__ import annotations

from collections.abc import Iterator

import pytest

from app.config import Settings, get_settings
from app.main import app


def settings_with_agents(*, enabled: bool, preview: bool) -> Settings:
    return get_settings().model_copy(
        update={"agents_enabled": enabled, "agents_developer_preview": preview}
    )


@pytest.fixture(autouse=True)
def agents_on() -> Iterator[Settings]:
    settings = settings_with_agents(enabled=True, preview=True)
    app.dependency_overrides[get_settings] = lambda: settings
    yield settings
    app.dependency_overrides.pop(get_settings, None)


@pytest.fixture
def agents_off(agents_on: Settings) -> Iterator[Settings]:
    settings = settings_with_agents(enabled=False, preview=False)
    app.dependency_overrides[get_settings] = lambda: settings
    yield settings
