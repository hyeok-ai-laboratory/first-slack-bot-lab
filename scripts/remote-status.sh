#!/bin/sh
# Run inside the VM as the authenticated operator. Never source team.env.
set -eu
home=/srv/toast/private
sha=$(sudo -n cat "$home/release")
case "$sha" in
  *[!0-9a-f]*|'') echo "Invalid release" >&2; exit 1 ;;
esac
test "${#sha}" -eq 40
cd "/srv/toast/releases/$sha"
test "$(sudo -n git rev-parse HEAD)" = "$sha"
sudo -n env TOAST_HOME="$home" node scripts/cloud.mjs status
