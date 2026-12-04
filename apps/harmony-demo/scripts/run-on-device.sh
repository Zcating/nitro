#!/usr/bin/env bash
#
# Installs the HarmonyOS demo app on a connected device, launches it and prints
# the logs that prove that the Nitro HybridObject works.
#
# Environment variables (all optional):
# - HDC_BIN - path to the `hdc` binary
# - SERIAL  - serial of the device to use (defaults to the only connected one)
#
set -euo pipefail

DEMO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HAP_FILE="$DEMO_DIR/harmony/entry/build/default/outputs/default/entry-default-signed.hap"
ABILITY_NAME="EntryAbility"
LOG_TAG="NitroHarmonyDemo"

# The bundle name is defined by the DevEco project - read it from there so that
# this script doesn't have to hardcode it. `NITRO_HARMONY_BUNDLE_NAME` overrides it
# (the app may have been built with a different bundle name, see build-hap.sh).
CURRENT_BUNDLE_NAME="$(sed -n 's/.*"bundleName"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' \
  "$DEMO_DIR/harmony/AppScope/app.json5" | head -1)"
BUNDLE_NAME="${NITRO_HARMONY_BUNDLE_NAME:-$CURRENT_BUNDLE_NAME}"
if [[ -z "$BUNDLE_NAME" ]]; then
  echo "❌ Could not read the bundle name from harmony/AppScope/app.json5!"
  exit 1
fi

# `hdc` is not on the PATH by default: point HDC_BIN at the one from your OpenHarmony
# SDK or DevEco Studio. Without it, fall back to whatever is on the PATH.
HDC="${HDC_BIN:-}"
if [[ -n "$HDC" && ! -x "$HDC" ]]; then
  echo "❌ HDC_BIN=$HDC is not an executable file!"
  exit 1
fi
if [[ -z "$HDC" ]]; then
  HDC="$(command -v hdc || true)"
fi
if [[ -z "$HDC" ]]; then
  echo "❌ Could not find hdc - set HDC_BIN to the hdc of your OpenHarmony SDK or DevEco Studio."
  exit 1
fi

# `hdc` wrapper - macOS' bash 3.2 doesn't like expanding empty arrays under `set -u`.
run_hdc() {
  if [[ -n "${SERIAL:-}" ]]; then
    "$HDC" -t "$SERIAL" "$@"
  else
    "$HDC" "$@"
  fi
}

if [[ ! -f "$HAP_FILE" ]]; then
  echo "❌ Could not find $HAP_FILE - run ./scripts/build-hap.sh first!"
  exit 1
fi

# Other apps in this dev setup may use the same bundle name - uninstall first
# so that we don't end up with a mix of two different apps.
echo "🧹 Uninstalling $BUNDLE_NAME (if it was installed)..."
run_hdc uninstall "$BUNDLE_NAME" >/dev/null 2>&1 || true

echo "📲 Installing $HAP_FILE..."
run_hdc install -r "$HAP_FILE"

echo "🧹 Clearing the log buffer..."
run_hdc shell "hilog -r" >/dev/null 2>&1 || true

echo "🛑 Force-stopping the app (so that the page is created again)..."
run_hdc shell aa force-stop "$BUNDLE_NAME" >/dev/null 2>&1 || true
sleep 1

echo "🚀 Starting $BUNDLE_NAME/$ABILITY_NAME..."
run_hdc shell aa start -a "$ABILITY_NAME" -b "$BUNDLE_NAME"

sleep 5

echo ""
echo "=================== NITRO LOGS ==================="
# Only look at the logs of this app - filter by the tag that the demo uses.
run_hdc shell "hilog -T $LOG_TAG -x" 2>&1 \
  | grep -E "NITRO_HARMONY" || echo "(no Nitro logs found!)"
echo "=================================================="

echo ""
echo "📸 Taking a screenshot..."
run_hdc shell snapshot_display -f /data/local/tmp/nitro_harmony_demo.jpeg
run_hdc file recv /data/local/tmp/nitro_harmony_demo.jpeg "$DEMO_DIR/harmony/nitro_harmony_demo.jpeg"
echo "✅ Screenshot saved to $DEMO_DIR/harmony/nitro_harmony_demo.jpeg"
