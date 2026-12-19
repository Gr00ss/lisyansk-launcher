#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 || ! "$1" =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]*$ ]]; then
    printf 'Usage: bash scripts/publish-client-release.sh RELEASE_ID\n' >&2
    exit 2
fi

release=$1
root=/srv/packs/lisyansk
source="$root/incoming/source"
destination="$root/public/releases/$release"
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

exec 9>"$root/incoming/.publish.lock"
flock -n 9

if [[ -e "$destination" || -L "$destination" ]]; then
    printf 'Release %s already exists. Use a new release ID.\n' "$release" >&2
    exit 1
fi
if [[ "$(stat -c %d -- "$root/incoming")" != "$(stat -c %d -- "$root/public/releases")" ]]; then
    printf 'Incoming and releases must be on the same filesystem.\n' >&2
    exit 1
fi

work="$(mktemp -d "$root/incoming/.publish.XXXXXX")"
link="$root/public/.current-${work##*.}"
trap 'rm -f -- "$link"; rm -rf -- "$work"' EXIT

CLIENT_BASE_URL="https://packs.lisyansk.xyz/client/releases/$release/" \
    node "$script_dir/generate-neoforge-release.mjs" \
        --release "$release" --common "$source/common" --mods "$source/mods" --out "$work/release"

chmod -R u=rwX,go=rX "$work/release"
mv -T -- "$work/release" "$destination"
ln -s -- "releases/$release" "$link"
mv -Tf -- "$link" "$root/public/current"
printf 'Published %s\n' "$release"
