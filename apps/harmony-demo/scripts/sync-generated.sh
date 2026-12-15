#!/usr/bin/env bash
#
# Copies the generated HarmonyOS files into the DevEco project.
#
# The HarmonyOS app can't import files from outside of its module, so the
# generated `.ets` files have to live in `entry/src/main/ets/nitro/`.
# The type declarations of the native module (`libnitroharmony.so`) have to live
# in `entry/src/main/cpp/types/libnitroharmony/` - that's where the ArkTS
# compiler looks for the declarations of native modules.
#
# The `nitroharmony` module has the same generated files committed, so they are
# synced there as well.
#
set -euo pipefail

DEMO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GENERATED_DIR="$DEMO_DIR/nitrogen/generated"
APP_DIR="$DEMO_DIR/harmony/entry/src/main"
HAR_DIR="$DEMO_DIR/harmony/nitroharmony/src/main"

if [[ ! -d "$GENERATED_DIR/harmony/ets" ]]; then
  echo "❌ No generated HarmonyOS code found at $GENERATED_DIR/harmony/ets - run 'bun run generate' first!"
  exit 1
fi

echo "📦 Copying generated ArkTS files into the HarmonyOS app..."
mkdir -p "$APP_DIR/ets/nitro" "$HAR_DIR/ets" "$HAR_DIR/cpp"
cp "$GENERATED_DIR"/harmony/ets/*.ets "$APP_DIR/ets/nitro/"
cp "$GENERATED_DIR"/harmony/ets/*.ets "$HAR_DIR/ets/"
cp "$GENERATED_DIR"/harmony/c++/* "$HAR_DIR/cpp/"

for TYPES_DIR in "$GENERATED_DIR"/harmony/ets/types/*/; do
  NAME="$(basename "$TYPES_DIR")"
  mkdir -p "$APP_DIR/cpp/types/$NAME" "$HAR_DIR/cpp/types/$NAME"
  cp "$TYPES_DIR"/index.d.ts "$APP_DIR/cpp/types/$NAME/Index.d.ts"
  cp "$TYPES_DIR"/index.d.ts "$HAR_DIR/cpp/types/$NAME/Index.d.ts"
  # ohpm needs a package.json5 (and package.json) to know that this folder
  # contains the type declarations of `libnitroharmony.so`.
  cat > "$APP_DIR/cpp/types/$NAME/oh-package.json5" <<EOF
{
  "name": "$NAME.so",
  "types": "./Index.d.ts",
  "version": "1.0.0",
  "description": "Type declarations for the Nitro HarmonyOS native module."
}
EOF
  cat > "$APP_DIR/cpp/types/$NAME/package.json" <<EOF
{
  "name": "$NAME.so",
  "types": "./Index.d.ts"
}
EOF
done

echo "✅ Done!"
