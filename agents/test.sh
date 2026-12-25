#!/bin/sh
# Tries forget.py on the MultiPaaS that agents/Dockerfile names, and a real Postgres. CI can't: MultiPaaS is a private repository.
#   TEST_DATABASE_URL=postgresql://USER:PASSWORD@127.0.0.1:5432/postgres agents/test.sh ~/projects/MultiPaaS
# It makes its own databases there and drops them. It needs Python 3.11 or newer.
set -eu
repository=${1:?"Say where MultiPaaS is checked out"}
: "${TEST_DATABASE_URL:?"Say where a Postgres for testing is"}"
here=$(cd "$(dirname "$0")" && pwd)
commit=$(sed -n 's/^FROM .*:multipaas-\([0-9a-f]*\).*/\1/p' "$here/Dockerfile")
work=$(mktemp -d "${TMPDIR:-/tmp}/vizpilot-agents-test.XXXXXX")
trap 'rm -rf "$work"' EXIT
git -C "$repository" archive "$commit" | tar -x -C "$work"
python3 -m venv "$work/venv"
(cd "$work" && venv/bin/pip install -q -r requirements-dev.txt)
# agents/ itself holds nothing that should be written to
PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$work" "$work/venv/bin/python" -m pytest -q -p no:cacheprovider "$here/tests"
