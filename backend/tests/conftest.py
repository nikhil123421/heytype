"""Test isolation and integration gating.

The hermetic suite must never read a real dotenv file (it holds secrets) and
must never touch a database. ``HEXTYPE_ENV_FILE=""`` disables dotenv loading in
``app.config.env_files()``. Integration tests (marker ``integration``) are skipped
unless ``HEXTYPE_INTEGRATION_DB=1``; they read the real .env themselves.
"""
import os

import pytest

INTEGRATION = os.environ.get("HEXTYPE_INTEGRATION_DB") == "1"

if not INTEGRATION:
    os.environ["HEXTYPE_ENV_FILE"] = ""


def pytest_collection_modifyitems(config, items):
    if INTEGRATION:
        return
    skip = pytest.mark.skip(reason="set HEXTYPE_INTEGRATION_DB=1 to run real-database tests")
    for item in items:
        if "integration" in item.keywords:
            item.add_marker(skip)
