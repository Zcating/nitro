#!/usr/bin/env bash
#
# Builds the HarmonyOS demo app (`.hap`) of the Nitro HarmonyOS demo.
#
# Requirements:
# - DevEco Studio (for `hvigorw`, `ohpm` and the OpenHarmony SDK)
# - Nitrogen has been run (`bun run generate`)
# - The generated ArkTS files have been synced (`./scripts/sync-generated.sh`)
#
# Environment variables (all optional):
# - DEVECO_DIR      - path to DevEco Studio.app
# - DEVECO_SDK_HOME - path to the OpenHarmony SDK that hvigor should use
# - NITRO_HARMONY_BUNDLE_NAME
#                   - the bundle name to build the app with.
#                     A HarmonyOS signing profile is bound to one specific bundle
#                     name, so if your profile isn't bound to the bundle name in
#                     `harmony/AppScope/app.json5` you have to pass the bundle
#                     name of your profile here. The file is restored afterwards,
#                     and a `.bak` left behind by an interrupted build is restored
#                     when the script starts.
#
# Signing:
# - The signing material is machine-specific and therefore not committed: the
#   committed `harmony/build-profile.json5` only contains placeholders. Put your
#   own material into the git-ignored `harmony/signing-config.local.json` (see
#   README.md); it is merged into `build-profile.json5` for the build and the
#   committed file is restored on exit. A `.bak` left behind by an interrupted
#   build is restored when the script starts.
#
set -euo pipefail

DEMO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# DevEco Studio is not in a fixed place: set DEVECO_DIR to your installation. The usual
# macOS locations are probed when the variable is not set.
DEVECO_DIR="${DEVECO_DIR:-}"
if [[ -z "$DEVECO_DIR" ]]; then
  for CANDIDATE in "/Applications/DevEco-Studio.app" "${HOME}/Applications/DevEco-Studio.app"; do
    if [[ -d "$CANDIDATE" ]]; then
      DEVECO_DIR="$CANDIDATE"
      break
    fi
  done
fi
if [[ -z "$DEVECO_DIR" || ! -d "$DEVECO_DIR" ]]; then
  echo "❌ Could not find DevEco Studio - set DEVECO_DIR to your installation."
  exit 1
fi
DEVECO_SDK_HOME="${DEVECO_SDK_HOME:-$DEVECO_DIR/Contents/sdk/default}"
HVIGORW="$DEVECO_DIR/Contents/tools/hvigor/bin/hvigorw.js"
OHPM="$DEVECO_DIR/Contents/tools/ohpm/bin/ohpm"
NODE_BIN="$DEVECO_DIR/Contents/tools/node/bin/node"
APP_JSON="$DEMO_DIR/harmony/AppScope/app.json5"
BUILD_PROFILE="$DEMO_DIR/harmony/build-profile.json5"
SIGNING_LOCAL="$DEMO_DIR/harmony/signing-config.local.json"

if [[ ! -f "$HVIGORW" ]]; then
  echo "❌ Could not find hvigorw at $HVIGORW - set DEVECO_DIR!"
  exit 1
fi

# `ohpm` and `hvigorw` are Node.js scripts - they need a Node.js on the PATH.
export PATH="$DEVECO_DIR/Contents/tools/node/bin:$PATH"

# ------------------------------------------------------------------------------------
# The bundle name
# ------------------------------------------------------------------------------------
# A previous build that was killed hard (SIGKILL, crash or power loss) never ran the
# EXIT trap below, so it may have left `app.json5.bak` behind while `app.json5` still
# holds the bundle name that was patched in for that build. Restore the original file
# *before* reading the name, otherwise this run would silently continue with the
# leftover name instead of the one committed to the repository.
if [[ -f "$APP_JSON.bak" ]]; then
  echo "♻️  Found a leftover $APP_JSON.bak (the previous build was interrupted) - restoring $APP_JSON."
  mv -f "$APP_JSON.bak" "$APP_JSON"
fi

# The bundle name of the app is defined in `AppScope/app.json5`. A HarmonyOS signing
# profile is bound to exactly one bundle name, so we allow overriding it for the build -
# that is the only reason `app.json5` is patched at all (an app whose name doesn't match
# the profile cannot be signed). The file is restored on exit, and by the block above if
# a previous run never got that far.
CURRENT_BUNDLE_NAME="$(sed -n 's/.*"bundleName"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$APP_JSON" | head -1)"
BUNDLE_NAME="${NITRO_HARMONY_BUNDLE_NAME:-$CURRENT_BUNDLE_NAME}"

restore_app_json() {
  if [[ -f "$APP_JSON.bak" ]]; then
    mv "$APP_JSON.bak" "$APP_JSON"
  fi
}
trap restore_app_json EXIT

# ------------------------------------------------------------------------------------
# The signing material
# ------------------------------------------------------------------------------------
# The signing material is machine-specific (absolute paths into `~/.ohos/config`, a
# keystore and its passwords), so the committed `build-profile.json5` only carries
# placeholders and the real material lives in the git-ignored `signing-config.local.json`
# next to it. It is merged into `build-profile.json5` for the build and the committed
# file is restored on exit. A build that was killed hard (SIGKILL, power loss) never ran
# the EXIT trap and left a `build-profile.json5.bak` behind; that backup is always the
# committed file, so restoring it here also removes the material the interrupted run had
# merged in - the repository copy must never keep a local path.
if [[ -f "$BUILD_PROFILE.bak" ]]; then
  echo "♻️  Found a leftover $BUILD_PROFILE.bak (the previous build was interrupted) - restoring $BUILD_PROFILE."
  mv -f "$BUILD_PROFILE.bak" "$BUILD_PROFILE"
fi

restore_build_profile() {
  if [[ -f "$BUILD_PROFILE.bak" ]]; then
    mv -f "$BUILD_PROFILE.bak" "$BUILD_PROFILE"
  fi
}

restore_on_exit() {
  restore_build_profile
  restore_app_json
}
trap restore_on_exit EXIT

# The committed file only holds placeholders, so it cannot produce the signed `.hap`
# this script is for - fail with instructions instead of half-way through the build.
if [[ ! -f "$SIGNING_LOCAL" ]]; then
  echo "❌ No signing material found at $SIGNING_LOCAL."
  echo "   The repository only contains placeholders - copy your signing configuration"
  echo "   into that (git-ignored) file, see apps/harmony-demo/README.md."
  exit 1
fi

echo "🔧 Merging the local signing material from signing-config.local.json..."
"$NODE_BIN" -e '
const fs = require("fs")
const [profilePath, backupPath, localPath] = process.argv.slice(1)
// Plain JSON on purpose: both files are parsed with JSON.parse, so neither may
// contain comments.
const profile = JSON.parse(fs.readFileSync(profilePath, "utf8"))
const local = JSON.parse(fs.readFileSync(localPath, "utf8"))
if (!Array.isArray(local.signingConfigs) || local.signingConfigs.length === 0) {
  console.error(`${localPath} must define a non-empty "signingConfigs" array.`)
  process.exit(1)
}
const names = new Set(local.signingConfigs.map((config) => config.name))
for (const product of profile.app.products || []) {
  const name = product.signingConfig ? product.signingConfig.split(".").pop() : undefined
  if (name && !names.has(name)) {
    console.error(`Product "${product.name}" signs with "${product.signingConfig}", but ${localPath} does not define it.`)
    process.exit(1)
  }
}
// A `.bak` from an interrupted build was restored above - never clobber it, the
// committed file it holds would be lost.
if (fs.existsSync(backupPath)) {
  console.error(`Refusing to overwrite the existing ${backupPath}.`)
  process.exit(1)
}
fs.copyFileSync(profilePath, backupPath)
profile.app.signingConfigs = local.signingConfigs
fs.writeFileSync(profilePath, JSON.stringify(profile, null, 2) + "\n")
' "$BUILD_PROFILE" "$BUILD_PROFILE.bak" "$SIGNING_LOCAL"

if [[ "$BUNDLE_NAME" != "$CURRENT_BUNDLE_NAME" ]]; then
  echo "🔧 Building with the bundle name '$BUNDLE_NAME' (instead of '$CURRENT_BUNDLE_NAME')..."
  sed -i.bak "s/\"bundleName\"[[:space:]]*:[[:space:]]*\"$CURRENT_BUNDLE_NAME\"/\"bundleName\": \"$BUNDLE_NAME\"/" "$APP_JSON"
fi

# ------------------------------------------------------------------------------------
# Build
# ------------------------------------------------------------------------------------
echo "📦 Installing ohpm dependencies..."
cd "$DEMO_DIR/harmony"
"$OHPM" install
cd "$DEMO_DIR/harmony/entry"
"$OHPM" install

echo "🔨 Building the HarmonyOS demo app..."
cd "$DEMO_DIR/harmony"

export DEVECO_SDK_HOME
"$NODE_BIN" "$HVIGORW" assembleHap \
  --no-daemon \
  --mode module \
  -p product=default \
  -p module=entry@default \
  -p buildMode=release

HAP_FILE="$DEMO_DIR/harmony/entry/build/default/outputs/default/entry-default-signed.hap"
if [[ -f "$HAP_FILE" ]]; then
  echo "✅ Built $HAP_FILE"
else
  echo "❌ Could not find the built .hap file at $HAP_FILE"
  exit 1
fi
