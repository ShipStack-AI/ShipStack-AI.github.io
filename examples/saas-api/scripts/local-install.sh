#!/usr/bin/env bash
# Builds and packs sibling clones of the module repositories, then installs them.
# Temporary, until the packages are on npm.
#   SHIPSTACK_MODULES_DIR  folder holding the clones (default: next to this website repository)
#   SKIP_BUILD=1           pack the existing dist/ without rebuilding
set -euo pipefail

example="$(cd "$(dirname "$0")/.." && pwd)"
modules="${SHIPSTACK_MODULES_DIR:-$example/../../..}"
out="$example/.tarballs"
rm -rf "$out"
mkdir -p "$out"

# <repository folder>:<package name>
for entry in Auth:auth rbac:rbac rate-limit:rate-limit Notification-Service:notifications \
  jobs:jobs file-storage:file-storage webhooks:webhooks billing:billing; do
  repo="$modules/${entry%:*}"
  name="${entry#*:}"
  if [ ! -f "$repo/package.json" ]; then
    echo "Missing clone: $repo (set SHIPSTACK_MODULES_DIR)" >&2
    exit 1
  fi
  if [ -z "${SKIP_BUILD:-}" ]; then
    (cd "$repo" && pnpm install --frozen-lockfile && pnpm build)
  fi
  tarball="$(cd "$repo" && pnpm pack --pack-destination "$out" | tail -n 1)"
  mv "$out/$(basename "$tarball")" "$out/$name.tgz"
  echo "packed $name"
done

# --force: the tarballs keep the same name and version between runs.
cd "$example"
pnpm install --force
