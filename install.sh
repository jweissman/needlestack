#!/bin/sh
# Installs hs from a release (NS-346, NS-347): the native front door as `hs` and the TypeScript hs beside it as
# `hs-ts`, both checked against the release's SHA256SUMS. Nothing else is downloaded, and nothing runs as root.
#
#   curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.11/install.sh | sh
#
#   HS_VERSION   the release tag (default: this script's own, below)
#   HS_DIR       where to install (default: ~/.local/bin)
#   HS_RELEASES  where releases live (default: GitHub's)
set -eu

version="${HS_VERSION:-v0.3.11}"
dir="${HS_DIR:-$HOME/.local/bin}"
base="${HS_RELEASES:-https://github.com/jweissman/needlestack/releases/download}/$version"

fail() {
  echo "hs: $*" >&2
  exit 1
}

case "$(uname -s)" in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  *) fail "no release binary for $(uname -s): bun install --global github:jweissman/needlestack#$version" ;;
esac
case "$(uname -m)" in
  x86_64 | amd64) arch=x64 ;;
  arm64 | aarch64) arch=arm64 ;;
  *) fail "no release binary for $(uname -m): bun install --global github:jweissman/needlestack#$version" ;;
esac
platform="$os-$arch"

if command -v sha256sum >/dev/null 2>&1; then
  sums="sha256sum"
elif command -v shasum >/dev/null 2>&1; then
  sums="shasum -a 256"
else
  fail "needs sha256sum or shasum to check what it downloads"
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT INT TERM
fetch() { curl -fsSL "$base/$1" -o "$tmp/$1"; }

fetch SHA256SUMS || fail "no release $version at $base"
fetch "hs-$platform" || fail "release $version has no hs-$platform"
# Releases before the front door carry no native binary: then the TypeScript hs is hs itself.
native=yes
fetch "hsr-$platform" 2>/dev/null || native=no

check() {
  line="$(grep " $1\$" "$tmp/SHA256SUMS" || true)"
  [ -n "$line" ] || fail "SHA256SUMS does not list $1"
  (cd "$tmp" && echo "$line" | $sums -c - >/dev/null 2>&1) || fail "$1 does not match SHA256SUMS: not installed"
}
check "hs-$platform"
[ "$native" = no ] || check "hsr-$platform"

mkdir -p "$dir"
chmod +x "$tmp/hs-$platform"
if [ "$native" = yes ]; then
  chmod +x "$tmp/hsr-$platform"
  mv "$tmp/hs-$platform" "$dir/hs-ts"
  mv "$tmp/hsr-$platform" "$dir/hs"
else
  mv "$tmp/hs-$platform" "$dir/hs"
fi

echo "installed $("$dir/hs" --version) in $dir$([ "$native" = yes ] && echo ", native")"
case ":$PATH:" in
  *":$dir:"*) ;;
  *) echo "add $dir to your PATH" ;;
esac
