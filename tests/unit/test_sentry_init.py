from typing import Any

import pytest
import sentry_sdk

import app.main
from app.main import create_app


@pytest.fixture
def sentry_init_kwargs(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    """Build the app with a DSN set, capturing what it passes to `sentry_sdk.init`.

    The real `init` is never called, so no client is installed for the rest of the suite.
    """
    captured: dict[str, Any] = {}
    monkeypatch.setattr(app.main.settings, "sentry_dsn", "https://key@bugsink.example/1")
    monkeypatch.setattr(app.main.sentry_sdk, "init", lambda **kwargs: captured.update(kwargs))
    create_app()
    return captured


def test_error_reports_carry_no_user_identity_cookies_or_bodies(
    sentry_init_kwargs: dict[str, Any],
) -> None:
    client: sentry_sdk.Client = sentry_sdk.Client(
        data_collection=sentry_init_kwargs["data_collection"]
    )
    resolved: dict[str, Any] = client.options["data_collection"]

    assert resolved["user_info"] is False
    assert resolved["cookies"]["mode"] == "off"
    assert resolved["http_bodies"] == []
