#!/usr/bin/env bash
# Sends the browser source maps of a production build to FlightDeck, so that errors show the real
# file and line, then removes them from the build. FlightDeck applies maps when an error arrives:
# run this before the deploy. A failed upload never blocks a release, it only leaves a warning.
#
# sentry-cli cannot upload to FlightDeck, hence the plain request (issue #359).
set -euo pipefail

assets=${1:-.cloudflare/output/v1/workers/default/assets}
base=${FLIGHTDECK_URL:-https://flightdeck.iuma.dev}
# The same value the client sends as its release (src/client/version.ts).
release=$(sed -nE 's/^ *"\.": *"([^"]+)".*/\1/p' .release-please-manifest.json)
url="$base/api/0/projects/odograph/7/releases/$release/files/"

trap 'find "$assets" -name "*.map" -delete' EXIT

if [[ -z ${FLIGHTDECK_AUTH_TOKEN:-} ]]; then
  echo "::warning::FLIGHTDECK_AUTH_TOKEN is not set, browser errors of $release will stay minified"
  exit 0
fi

sent=0 failed=0
while IFS= read -r map; do
  # FlightDeck finds a map by the name of its script, so the name goes without ".map".
  name="~/${map#"$assets"/}"
  name=${name%.map}
  # The token goes through stdin: arguments are visible to other processes on the runner.
  status=$(printf 'Authorization: Bearer %s\n' "$FLIGHTDECK_AUTH_TOKEN" |
    curl -sS -o /dev/null -w '%{http_code}' --connect-timeout 10 --max-time 60 --retry 2 -H @- \
      -F "file=@$map" --form-string "name=$name" "$url") || true
  if [[ $status == 201 ]]; then
    sent=$((sent + 1))
  else
    failed=$((failed + 1))
    echo "::warning::Source map for $name was not uploaded (HTTP ${status:-none})"
  fi
done < <(find "$assets" -name "*.map" | sort)

echo "Source maps for $release: $sent uploaded, $failed failed"
if (( sent + failed == 0 )); then
  echo "::warning::The build has no source maps, browser errors of $release will stay minified"
fi
