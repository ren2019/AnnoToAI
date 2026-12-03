#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
source=$(mktemp -d)
trap 'rm -rf "$source"' EXIT
commit=02c21dc9da34f299dd16b757a93a5e9d7932e770
curl -fLsS "https://codeload.github.com/ren2019/magpie-ui/tar.gz/$commit" -o "$source/source.tgz"
tar -xzf "$source/source.tgz" --strip-components=1 -C "$source"
cd "$source"
pnpm install --frozen-lockfile
pnpm build:library
pnpm pack --pack-destination "$root/vendor"
