#!/usr/bin/env bash
set -euo pipefail

project=${1:-}
case "$project" in
  frontend|backend) ;;
  *) exit 64 ;;
esac
if [[ ! ${SSH_ORIGINAL_COMMAND:-} =~ ^deploy\ ([a-f0-9]{40})$ ]]; then
  echo 'Expected deploy followed by a commit SHA' >&2
  exit 64
fi
revision=${BASH_REMATCH[1]}
base=/opt/rateandrated
cd "$base/$project"

exec 9>/run/lock/rateandrated-deploy.lock
flock -w 180 9
export GIT_TERMINAL_PROMPT=0
git fetch --no-tags origin refs/heads/main
if [[ $(git rev-parse FETCH_HEAD) != "$revision" ]]; then
  if [[ "$project" == frontend ]]; then cat >/dev/null; fi
  echo 'A newer main commit is available. Skipping this run.' >&2
  exit 0
fi
git diff --quiet
git diff --cached --quiet
previous=$(git rev-parse HEAD)
git merge-base --is-ancestor "$previous" "$revision" || {
  echo 'Production has commits outside main. Merge them before deploying.' >&2
  exit 1
}

stage=$(mktemp -d "$base/.deploy-$project.XXXXXX")
trap 'rm -rf "$stage"' EXIT
if [[ "$project" == frontend ]]; then
  tar -xzf - -C "$stage" --no-same-owner --no-same-permissions
  test -f "$stage/index.html"
  test -d "$stage/assets"
  if [[ -n $(find "$stage" ! -type d ! -type f -print -quit) ]]; then
    echo 'The frontend artifact must contain only directories and regular files' >&2
    exit 1
  fi
  git checkout --detach "$revision"
  # Install assets first so clients loading the previous index can still resolve its assets.
  mkdir -p dist
  find "$stage" -type d -exec chmod 755 {} +
  find "$stage" -type f -exec chmod 644 {} +
  find "$stage" -mindepth 1 -maxdepth 1 ! -name index.html -exec cp -R {} dist/ \;
  cp dist/index.html "$stage/previous-index.html"
  install -m 644 "$stage/index.html" dist/index.html.next
  mv -f dist/index.html.next dist/index.html
  if ! curl -fsS --max-time 10 https://rateandrated.com/ -o "$stage/public-index.html" ||
     ! cmp -s "$stage/index.html" "$stage/public-index.html"; then
    install -m 644 "$stage/previous-index.html" dist/index.html.next
    mv -f dist/index.html.next dist/index.html
    git checkout --detach "$previous"
    echo 'Frontend verification failed. Restored the previous index.' >&2
    exit 1
  fi
else
  dependencies_changed=false
  if ! git diff --quiet "$previous" "$revision" -- package.json package-lock.json; then
    dependencies_changed=true
    chmod 711 "$stage"
    mkdir "$stage/deps"
    git show "$revision:package.json" > "$stage/deps/package.json"
    git show "$revision:package-lock.json" > "$stage/deps/package-lock.json"
    chown -R rateandrated:www-data "$stage/deps"
    (cd "$stage/deps" && runuser -u rateandrated -- env PATH="$base/node/bin:/usr/bin:/bin" \
      npm ci --omit=dev --no-audit --no-fund --cache "$stage/deps/npm-cache")
  fi

  rollback_backend() {
    trap - ERR
    git checkout --detach "$previous"
    if [[ -d "$stage/previous-node-modules" ]]; then
      mv node_modules "$stage/failed-node-modules" 2>/dev/null || true
      mv "$stage/previous-node-modules" node_modules
    fi
    systemctl restart rateandrated.service
    echo 'Backend deployment failed. Restored the previous version.' >&2
    exit 1
  }
  trap rollback_backend ERR
  git checkout --detach "$revision"
  if "$dependencies_changed"; then
    mv node_modules "$stage/previous-node-modules"
    mv "$stage/deps/node_modules" node_modules
  fi
  systemctl restart rateandrated.service
  curl --retry 8 --retry-delay 2 --retry-connrefused -fsS --max-time 8 \
    https://rateandrated.com/api/health | grep -F '"status":"ok"'
  trap - ERR
fi
printf 'Deployed %s at %s\n' "$project" "$revision"
