#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")/.."
test "$(uname -sm)" = "Darwin arm64" || { echo "This installer targets Apple Silicon macOS."; exit 1; }
root="$PWD/.local/terraform"
mkdir -p "$root/bin" "$root/cache" "$root/providers"
chmod 700 "$root"
file=terraform_1.13.5_darwin_arm64.zip
if ! test -f "$root/$file"; then
 curl --fail --location --retry 2 "https://releases.hashicorp.com/terraform/1.13.5/$file" -o "$root/$file"
fi
(cd "$root" && echo "1bf942231235e7e1a4c38c6d7b820e54f526ac487f87d19f0c4a425c6ddb62cb  $file" | shasum -a 256 -c -)
unzip -oq "$root/$file" -d "$root/bin"
cp terraform/main.tf terraform/.terraform.lock.hcl "$root/providers/"
CHECKPOINT_DISABLE=1 TF_PLUGIN_CACHE_DIR="$root/cache" "$root/bin/terraform" -chdir="$root/providers" init -backend=false -lockfile=readonly -input=false -no-color
