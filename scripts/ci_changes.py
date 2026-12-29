"""Select jobs and checkout paths for ci.yml. Accessibility runs separately on every PR.

`JOB_FILES` lists each selectable job's inputs. For known changes on a pull request, the job
checks out those inputs or skips when none changed. Add new inputs to the list in the same PR.
Some tests skip absent files, so CI explicitly checks for the Word manifest and skills before
running the API tests.

The script prints an output for `$GITHUB_OUTPUT` per job: `skip`, or the files to check out. It
prints nothing when it can't tell what a change affects. A job without an output runs on the whole
repository, which is also what happens on `main` and when this script fails.

`docs/test-strategy.md` §2 describes the policy.
"""

from __future__ import annotations

import subprocess

# A folder ends in "/" and stands for everything in it.
JOB_FILES: dict[str, tuple[str, ...]] = {
    "web": (
        "web/",
        # The Learn pages link to these and name audit actions, and a test checks both.
        "api/app/",
        "docs/",
        "gateway/app/",
        "skills/",
        "slack-bridge/",
        "teams-bridge/",
        "CODE_OF_CONDUCT.md",
        "CONTRIBUTING.md",
        "SECURITY.md",
    ),
    "word_addin": (
        "word-addin/",
        "tests/fixtures/word_addin_document_edits/",
    ),
    "desktop": ("desktop/",),
    "api": (
        "api/",
        "deploy/",
        "docs/PRD.md",
        "docs/api/",
        "docs/uat/adr35-chat/",
        "docs/word-addin.md",
        "script_runner/",
        "scripts/",
        "skills/",
        "tests/__init__.py",
        "tests/conftest.py",
        "tests/fixtures/",
        "tests/pyproject.toml",
        "tests/test_error_code_contract.py",
        "tests/test_observability.py",
        "word-addin/manifest.xml",
        # The contract tests compare these with the API's own.
        "gateway/app/__init__.py",
        "gateway/app/errors.py",
        "gateway/app/observability.py",
        ".dockerignore",
        # The pgvector image check reads the API job's Postgres service definition.
        ".github/workflows/ci.yml",
        "docker-compose.release.yml",
        "docker-compose.yml",
        "gateway.yaml.example",
        "ruff.toml",
    ),
    "gateway": (
        "gateway/",
        "deploy/helm/lq-ai/values-example.yaml",
        "docs/api/gateway-openapi.yaml",
        "skills/",
        "tests/__init__.py",
        "tests/conftest.py",
        "tests/fixtures/chat_attachment_messages.json",
        "tests/pii/",
        "tests/pyproject.toml",
        "docker-compose.release.yml",
        "gateway.yaml.example",
        "ruff.toml",
    ),
    "teams_bridge": ("teams-bridge/",),
}

# Changes to either workflow or the selector run every job.
CI_FILES = (
    ".github/workflows/accessibility.yml",
    ".github/workflows/ci.yml",
    "scripts/ci_changes.py",
)

# A path here skips selectable jobs unless it also matches a rule above.
# An unlisted path runs everything on the full repository.
OTHER_FILES = (
    ".github/",
    "proxy/",
    "site/",
    # The keyless job always runs these. Don't exclude all of tests/ because a new pytest
    # configuration there can affect both the API contracts and the gateway PII tests.
    "tests/eval-requirements.in",
    "tests/eval-requirements.txt",
    "tests/golden/",
    "tests/injection/",
    "tests/test_mutation_report.py",
    "CLAUDE.md",
    "GOVERNANCE.md",
    "LICENSE",
    "NOTICES.md",
    "README.md",
)


def matches(path: str, entries: tuple[str, ...]) -> bool:
    return any(path.startswith(e) if e.endswith("/") else path == e for e in entries)


def plan(changed: list[str]) -> dict[str, str]:
    """`skip` or a sparse-checkout list for each job. Empty means every job, on every file."""
    known = (*CI_FILES, *OTHER_FILES, *(e for files in JOB_FILES.values() for e in files))
    if not changed or not all(matches(path, known) for path in changed):
        return {}
    every_job = any(matches(path, CI_FILES) for path in changed)
    return {
        job: "\n".join(f"/{entry}" for entry in files)
        if every_job or any(matches(path, files) for path in changed)
        else "skip"
        for job, files in JOB_FILES.items()
    }


def changed_files() -> list[str]:
    """Files that differ between the target branch and GitHub's merge of the pull request into it.

    A renamed file counts under both names.
    """
    git = ["git", "rev-parse", "--verify", "--quiet", "HEAD^2"]
    subprocess.run(git, check=True, stdout=subprocess.DEVNULL)  # stop if HEAD is not a merge
    git = ["git", "diff", "--name-only", "--no-renames", "-z", "HEAD^1", "HEAD"]
    output = subprocess.run(git, check=True, stdout=subprocess.PIPE, text=True).stdout
    return [path for path in output.split("\0") if path]


if __name__ == "__main__":
    for name, value in plan(changed_files()).items():
        print(f"{name}<<END\n{value}\nEND")
