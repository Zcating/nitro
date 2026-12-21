#!/usr/bin/env bash
#
# Packages the HarmonyOS code that Nitrogen generated into a `.har` (HarmonyOS
# Archive) package, so that it can be consumed by other HarmonyOS apps via
# `ohpm` - just like the `.har` packages in `node_modules/*/harmony/*.har`.
#
# The resulting `.har` contains:
# - `src/main/ets/*.ets`      - the ArkTS classes of the generated HybridObjects
# - `src/main/cpp/types/*`    - the type declarations of the native module
# - `libs/arm64-v8a/*.so`     - the compiled native library (and `libc++_shared.so`),
#                               so consuming apps only use the ArkTS API
#
# The C++ sources are only copied into the module while it builds; hvigor compiles
# them into `libnitroharmony.so` and packs that into `libs/`, then they are removed
# again so the repository doesn't accumulate build inputs.
#
set -euo pipefail

DEMO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GENERATED_DIR="$DEMO_DIR/nitrogen/generated"
HAR_MODULE_DIR="$DEMO_DIR/harmony/nitroharmony"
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
MODULE_NAME="nitroharmony"

if [[ ! -d "$GENERATED_DIR/harmony/ets" ]]; then
  echo "❌ No generated HarmonyOS code found at $GENERATED_DIR/harmony/ets - run 'bun run generate' first!"
  exit 1
fi

# The module configuration is committed and maintained by hand. It is the single
# source of truth for the build: validate it instead of rewriting it, so running a
# build never leaves tracked files with different contents.
CONFIG_FILES=(
  "build-profile.json5"
  "hvigorfile.ts"
  "hvigor/hvigor-config.json5"
  "src/main/module.json5"
)
for CONFIG_FILE in "${CONFIG_FILES[@]}"; do
  if [[ ! -f "$HAR_MODULE_DIR/$CONFIG_FILE" ]]; then
    echo "❌ Missing $HAR_MODULE_DIR/$CONFIG_FILE - restore it with 'git restore apps/harmony-demo/harmony/nitroharmony/$CONFIG_FILE'." >&2
    exit 1
  fi
done

MODULE_NAME_IN_CONFIG="$(sed -nE "s/^[[:space:]]*\"?name\"?[[:space:]]*:[[:space:]]*['\"]?([^'\",[:space:]]+).*/\1/p" "$HAR_MODULE_DIR/src/main/module.json5" | head -n 1)"
if [[ "$MODULE_NAME_IN_CONFIG" != "$MODULE_NAME" ]]; then
  echo "❌ src/main/module.json5 declares module name '$MODULE_NAME_IN_CONFIG', expected '$MODULE_NAME' - update module.json5 or MODULE_NAME in build-har.sh." >&2
  exit 1
fi

echo "📦 Assembling the .har module in $HAR_MODULE_DIR..."

# Remove a temporary path that only exists while the `.har` is being built, but never
# delete anything that is tracked by git. A hard-killed build (SIGKILL, power loss)
# never runs the EXIT trap below, so leftovers of a previous run are cleaned up here;
# the same helpers are used by the trap, and the assembly is followed by a check that
# every tracked file still exists (this repository once lost tracked files to `rm -rf`).
remove_untracked_file() {
  local ABSOLUTE="$1"
  [[ -e "$ABSOLUTE" ]] || return 0
  local RELATIVE="${ABSOLUTE#"$DEMO_DIR"/}"
  if git -C "$DEMO_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1 \
      && git -C "$DEMO_DIR" ls-files --error-unmatch -- "$RELATIVE" >/dev/null 2>&1; then
    echo "❌ Refusing to delete the tracked file $RELATIVE" >&2
    return 1
  fi
  rm -f "$ABSOLUTE"
}

remove_untracked_dir() {
  local ABSOLUTE="$1"
  [[ -d "$ABSOLUTE" ]] || return 0
  if git -C "$DEMO_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1 \
      && [[ -n "$(git -C "$DEMO_DIR" ls-files -- "$ABSOLUTE")" ]]; then
    echo "❌ Refusing to delete $ABSOLUTE - it contains tracked files" >&2
    return 1
  fi
  rm -rf "$ABSOLUTE"
}

# `src/` is committed: it holds the ArkTS wrapper class, the C++ specs/glue and the
# type declarations that nitrogen generated. Do not `rm -rf` it - a clean checkout
# would lose tracked files. Instead, delete only the files a previous run left
# behind that are *not* tracked by git; the tracked ones are overwritten by the
# `cp` calls below with the same generated content. The check further down then
# asserts that no tracked file went missing.
if git -C "$DEMO_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  while IFS= read -r -d '' LEFTOVER; do
    rm -f "$DEMO_DIR/$LEFTOVER"
  done < <(git -C "$DEMO_DIR" ls-files --others --exclude-standard -z \
    -- "$HAR_MODULE_DIR/src")
  find "$HAR_MODULE_DIR/src" -type d -empty -delete 2>/dev/null || true

  # These files are git-ignored (see .gitignore), so the loop above does not see
  # them - remove them explicitly after the tracked-file check.
  remove_untracked_file "$HAR_MODULE_DIR/src/main/cpp/HybridGreeting.hpp" || exit 1
  remove_untracked_file "$HAR_MODULE_DIR/src/main/cpp/HybridGreeting.cpp" || exit 1
  remove_untracked_file "$HAR_MODULE_DIR/src/main/cpp/ThreadUtils.cpp" || exit 1
  remove_untracked_file "$HAR_MODULE_DIR/src/main/cpp/CMakeLists.txt" || exit 1
  remove_untracked_dir "$HAR_MODULE_DIR/libs" || exit 1
fi
mkdir -p "$HAR_MODULE_DIR/src/main/ets" "$HAR_MODULE_DIR/src/main/cpp" "$HAR_MODULE_DIR/hvigor"

# The ArkTS classes
cp "$GENERATED_DIR"/harmony/ets/*.ets "$HAR_MODULE_DIR/src/main/ets/"

# The C++ specs, the Node-API glue and the runtime
cp "$GENERATED_DIR"/harmony/c++/* "$HAR_MODULE_DIR/src/main/cpp/"

# The C++ implementation of the HybridObjects, and the HarmonyOS-specific
# nitro-core pieces (`ThreadUtils`), live in the demo app
# (`harmony/entry/src/main/cpp`), but they are part of the *module* - without
# them the .har would only contain the generated glue and would not have a
# native library that a consuming app can actually call. They are copied in for
# the duration of the build and removed again below, so they do not get
# duplicated in the repository.
cp "$DEMO_DIR"/harmony/entry/src/main/cpp/HybridGreeting.hpp "$HAR_MODULE_DIR/src/main/cpp/"
cp "$DEMO_DIR"/harmony/entry/src/main/cpp/HybridGreeting.cpp "$HAR_MODULE_DIR/src/main/cpp/"
cp "$DEMO_DIR"/harmony/entry/src/main/cpp/ThreadUtils.cpp "$HAR_MODULE_DIR/src/main/cpp/"

# The CMake project of the .har module. It compiles the C++ sources that were
# copied into this module (the generated specs/glue/runtime and the HybridObject
# implementation) into `libnitroharmony.so`; hvigor packs that `.so` into the `.har`.
cat > "$HAR_MODULE_DIR/src/main/cpp/CMakeLists.txt" <<'EOF'
# The CMake project of the nitroharmony .har module.
cmake_minimum_required(VERSION 3.5.0)
project(nitroharmony)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# The generated HarmonyOS glue uses Nitro core's HybridObject and JSI types.
set(NITRO_REPO_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../../..")
set(NITRO_CORE "${NITRO_REPO_ROOT}/packages/nitro-core/native")
set(JSI_DIR "${NITRO_REPO_ROOT}/node_modules/react-native/ReactCommon/jsi")
file(GLOB NITRO_CORE_SOURCES CONFIGURE_DEPENDS "${NITRO_CORE}/cpp/src/*.cpp")

# The generated Node-API module registration, the generated JSI/Node-API glue and the
# implementation of the HybridObjects - all copied into this module by build-har.sh.
file(GLOB NITROHARMONY_SOURCES
  "${CMAKE_CURRENT_SOURCE_DIR}/NitroHarmonyModule.cpp"
  "${CMAKE_CURRENT_SOURCE_DIR}/nitroharmonyHarmonyAutolinking.cpp"
  "${CMAKE_CURRENT_SOURCE_DIR}/HybridGreetingSpecClass.cpp"
  "${CMAKE_CURRENT_SOURCE_DIR}/HybridGreetingSpecNAPI.cpp"
  "${CMAKE_CURRENT_SOURCE_DIR}/HybridGreeting.cpp"
  "${CMAKE_CURRENT_SOURCE_DIR}/ThreadUtils.cpp"
)

add_library(nitroharmony SHARED ${NITROHARMONY_SOURCES} ${NITRO_CORE_SOURCES} "${JSI_DIR}/jsi/jsi.cpp")

target_include_directories(nitroharmony PUBLIC
  "${CMAKE_CURRENT_SOURCE_DIR}"
  "${NITRO_CORE}/cpp/include"
  "${JSI_DIR}"
)

target_link_libraries(nitroharmony PUBLIC
  libace_napi.z.so   # <-- Node-API (ArkTS <-> C++)
  libhilog_ndk.z.so  # <-- Logging
)
EOF

# The implementation and the CMakeLists only exist in this module while it is
# being built - they are not committed, so remove them (and the native library
# that hvigor stages in `libs/`) when the script exits, keeping the working tree
# clean. hvigor packs the `.so` into the `.har` before this runs.
cleanup_har_module_sources() {
  remove_untracked_file "$HAR_MODULE_DIR/src/main/cpp/HybridGreeting.hpp" || true
  remove_untracked_file "$HAR_MODULE_DIR/src/main/cpp/HybridGreeting.cpp" || true
  remove_untracked_file "$HAR_MODULE_DIR/src/main/cpp/ThreadUtils.cpp" || true
  remove_untracked_file "$HAR_MODULE_DIR/src/main/cpp/CMakeLists.txt" || true
  remove_untracked_dir "$HAR_MODULE_DIR/libs" || true
}
trap cleanup_har_module_sources EXIT

# The type declarations of the native module
if [[ -d "$GENERATED_DIR/harmony/ets/types" ]]; then
  cp -R "$GENERATED_DIR/harmony/ets/types" "$HAR_MODULE_DIR/src/main/cpp/"
  for TYPES_DIR in "$HAR_MODULE_DIR"/src/main/cpp/types/*/; do
    NAME="$(basename "$TYPES_DIR")"
    mv "$TYPES_DIR/index.d.ts" "$TYPES_DIR/Index.d.ts"
    cat > "$TYPES_DIR/oh-package.json5" <<EOF
{
  "name": "$NAME.so",
  "types": "./Index.d.ts",
  "version": "1.0.0",
  "description": "Type declarations for the Nitro HarmonyOS native module."
}
EOF
    cat > "$TYPES_DIR/package.json" <<EOF
{
  "name": "$NAME.so",
  "types": "./Index.d.ts"
}
EOF
  done
fi

# The entry point of the .har - it re-exports all generated ArkTS classes.
{
  echo "/*"
  echo " * $MODULE_NAME - the HarmonyOS (OpenHarmony) bindings that Nitrogen generated."
  echo " * This file was generated by nitrogen. DO NOT MODIFY THIS FILE."
  echo " */"
  echo ""
  for FILE in "$HAR_MODULE_DIR"/src/main/ets/*.ets; do
    NAME="$(basename "$FILE" .ets)"
    echo "export * from './src/main/ets/$NAME';"
  done
} > "$HAR_MODULE_DIR/index.ets"

# The `.har` packaging metadata template that Nitrogen generated for this module.
if [[ ! -f "$GENERATED_DIR/harmony/oh-package.json5" ]]; then
  echo "❌ Nitrogen did not generate $GENERATED_DIR/harmony/oh-package.json5 - run 'bun run generate' first!" >&2
  exit 1
fi
cp "$GENERATED_DIR/harmony/oh-package.json5" "$HAR_MODULE_DIR/oh-package.json5"

echo "🔨 Building the .har package..."
if git -C "$DEMO_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  MISSING_TRACKED_FILES=0
  while IFS= read -r TRACKED_FILE; do
    if [[ ! -e "$DEMO_DIR/$TRACKED_FILE" ]]; then
      echo "❌ A tracked file is missing after assembling the module: $TRACKED_FILE" >&2
      MISSING_TRACKED_FILES=1
    fi
  done < <(git -C "$DEMO_DIR" ls-files -- "$HAR_MODULE_DIR")
  if [[ "$MISSING_TRACKED_FILES" -ne 0 ]]; then
    echo "❌ Refusing to build - the assembly step deleted files that are tracked by git." >&2
    exit 1
  fi
fi
cd "$DEMO_DIR/harmony"
# The har module compiles the generated `HybridGreeting.ets`, which imports the
# `libnitroharmony.so` type declarations that are bundled in
# `src/main/cpp/types/libnitroharmony`. Without installing that (local) dependency,
# ArkTS cannot resolve the native module and `createHybridGreeting()` degrades to
# `any` - which fails the HAR's strict ArkTS compile (`arkts-no-any-unknown`).
echo "📦 Installing the .har module's ohpm dependencies..."
export PATH="$DEVECO_DIR/Contents/tools/node/bin:$PATH"
(cd "$HAR_MODULE_DIR" && "$OHPM" install)

export DEVECO_SDK_HOME
"$NODE_BIN" "$HVIGORW" assembleHar \
  --no-daemon \
  --mode module \
  -p product=default \
  -p module="$MODULE_NAME@default" \
  -p buildMode=release

HAR_FILE="$HAR_MODULE_DIR/build/default/outputs/default/$MODULE_NAME.har"
if [[ -f "$HAR_FILE" ]]; then
  # A `.har` is only useful to another project if it ships the native library -
  # otherwise the consuming app has nothing to load `libnitroharmony.so` from.
  if ! tar -tzf "$HAR_FILE" | grep -qx "package/libs/arm64-v8a/lib$MODULE_NAME.so"; then
    echo "❌ The built .har does not contain the native library lib$MODULE_NAME.so!" >&2
    tar -tzf "$HAR_FILE" >&2
    exit 1
  fi
  echo "✅ Built $HAR_FILE"
else
  echo "❌ Could not find the built .har file at $HAR_FILE"
  exit 1
fi
