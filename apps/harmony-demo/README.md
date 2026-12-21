# Nitro HarmonyOS Demo

A minimal [OpenHarmony](https://www.openharmony.cn/) (HarmonyOS NEXT) app that shows off the `harmony` platform target of
[nitrogen](../../packages/nitrogen).

The demo covers the two things the `harmony` target has to support:

- a regular function that takes an argument and returns a value (`Greeting.greet(name)`)
- an event that is pushed from native code to ArkTS (`Greeting.onGreeting(listener)`)

The HybridObject is implemented in **C++** and exposed to **ArkTS** through **Node-API** (`libnitroharmony.so`) - the same way
`actions-bluetooth-utils` consumes Nitro on OpenHarmony.

## Layout

| Path                          | What it is                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------- |
| `src/specs/Greeting.nitro.ts` | The Nitro V1 class spec (the only source of truth)                                    |
| `nitro.json`                  | Nitrogen config - enables `harmony` via `harmonyModuleName`                           |
| `package.json`                | Maps `#nitro/*` to the generated JavaScript runtime modules                           |
| `nitrogen/generated/harmony/` | The code nitrogen generated for the `harmony` platform                                |
| `harmony/`                    | The DevEco Studio project (an `entry` app module + a `nitroharmony` har module)       |
| `harmony/entry/src/main/cpp/` | The C++ implementation of the `Greeting` HybridObject and the HarmonyOS `ThreadUtils` |
| `scripts/`                    | Helper scripts (see below)                                                            |

## Reproducible build

Everything below runs from the root of this repository.

### 0. Prerequisites

- [DevEco Studio](https://developer.huawei.com/consumer/cn/deveco-studio/) (provides `hvigorw`, `ohpm` and the OpenHarmony SDK)
- A Node.js on the `PATH` (the `hvigorw`/`ohpm` wrappers need one - DevEco ships its own)
- `bun` (this repo uses `bun` as its package manager)
- React Native's JSI sources from the repository root `node_modules` (installed by `bun install`); the demo CMake links them because the
  generated HarmonyOS bindings use nitro-core

Install the workspace dependencies from the repository root, and build the nitrogen CLI - the demo runs the compiled
`packages/nitrogen/lib`, not the TypeScript sources:

```sh
cd <repo root>
bun install          # links node_modules/.bin/nitrogen to packages/nitrogen
bun nitrogen build   # compiles packages/nitrogen/lib (the `nitrogen` binary)
```

`bun install` runs the root `postinstall` (`bun run build`), which builds every package, so the second command is only needed when
`packages/nitrogen/lib` is missing - for example after a partial install, where `node_modules/.bin/nitrogen` falls back to a stale global
copy of nitrogen.

The scripts pick up DevEco Studio from `DEVECO_DIR` (no built-in default: when the variable is not set, `/Applications/DevEco-Studio.app`
and `~/Applications/DevEco-Studio.app` are probed) and the SDK from `DEVECO_SDK_HOME` (default: `$DEVECO_DIR/Contents/sdk/default`). Set
`DEVECO_DIR` if your installation lives elsewhere.

### 1. Build nitrogen

```sh
bun nitrogen build
```

### 2. Generate the `harmony` artifacts

```sh
cd apps/harmony-demo
bun run generate
```

This runs:

```sh
nitrogen ./src --out ./nitrogen/generated --config ./nitro.json
```

and writes to `nitrogen/generated/harmony/`:

| File                                           | What it is                                                                                           |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `c++/HybridGreetingSpec.hpp`                   | The C++ spec base class in `margelo::nitro::harmonydemo::harmony`, deriving from core `HybridObject` |
| `c++/HybridGreetingSpecClass.cpp`              | JSI `HybridClass` registration for the spec's methods and constructor                                |
| `c++/HybridGreetingSpecNAPI.{hpp,cpp}`         | The Node-API glue that exposes the HybridObject to ArkTS                                             |
| `c++/NitroHarmonyTypes.hpp`                    | Includes the nitro-core value types (`ArrayBuffer`, `AnyJSON`, `Callback`, `NullType`, `Promise`)    |
| `c++/NitroHarmony.hpp`                         | The Node-API helpers and `NapiConverter<T>` converters                                               |
| `c++/HarmonyDemoTypes.hpp`                     | Shared enums and structs plus their nitro-core `JSIConverter<T>` specializations (empty here)        |
| `c++/HarmonyDemoNapiConverters.hpp`            | Node-API converters for the shared enums and structs                                                 |
| `c++/nitroharmonyHarmonyAutolinking.{hpp,cpp}` | `registerHarmonyClasses()` registers the spec's `Class::get()` with `HybridClassRegistry`            |
| `c++/NitroHarmonyModule.cpp`                   | The Node-API module registration (`createHybridGreeting`, ...)                                       |
| `ets/HybridGreeting.ets`                       | The ArkTS class that wraps the native HybridObject                                                   |
| `ets/HarmonyDemoTypes.ets`                     | Shared ArkTS enums and interfaces                                                                    |
| `ets/types/libnitroharmony/index.d.ts`         | The type declarations of the `libnitroharmony.so` native module                                      |
| `oh-package.json5`                             | The `.har` packaging metadata template                                                               |
| `nitroharmony+autolinking.cmake`               | The CMake file that adds all of the above to your native library                                     |

The V1 generator also writes `hybrid-classes.json` and the JavaScript runtime modules under `nitrogen/generated/shared/javascript/`;
`package.json` maps `#nitro/*` to those `.cjs` files so the spec can `export * from '#nitro/Greeting'`.

### 3. Sync the generated code into the DevEco project

```sh
cd apps/harmony-demo
./scripts/sync-generated.sh
```

The HarmonyOS app cannot import files from outside of its module, so the generated `.ets` files are copied into
`harmony/entry/src/main/ets/nitro/` and the type declarations into `harmony/entry/src/main/cpp/types/libnitroharmony/`. The same generated
C++ and ArkTS files are also synced into the `harmony/nitroharmony` HAR module.

### 4. Build the `.hap`

```sh
cd apps/harmony-demo
./scripts/build-hap.sh
```

This runs `ohpm install` (for the `libnitroharmony.so` type declarations) and then:

```sh
DEVECO_SDK_HOME=$DEVECO_DIR/Contents/sdk/default \
  node $DEVECO_DIR/Contents/tools/hvigor/bin/hvigorw.js \
  assembleHap --no-daemon --mode module \
  -p product=default -p module=entry@default -p buildMode=release
```

The signed `.hap` ends up at `harmony/entry/build/default/outputs/default/entry-default-signed.hap`.

#### Signing material

The repository ships no signing material: `harmony/build-profile.json5` only contains placeholders, because a signing configuration is
machine-specific - absolute paths into the local `~/.ohos/config` directory, a keystore and its passwords. Put your own material in the
git-ignored `harmony/signing-config.local.json`, next to `build-profile.json5`; its structure matches the `signingConfigs` block of
`build-profile.json5`, so copy that block and fill it in:

```json
{
  "signingConfigs": [
    {
      "name": "default",
      "type": "HarmonyOS",
      "material": {
        "certpath": "/path/to/your-certificate.cer",
        "keyAlias": "your key alias",
        "keyPassword": "your key password",
        "profile": "/path/to/your-profile.p7b",
        "signAlg": "SHA256withECDSA",
        "storeFile": "/path/to/your-keystore.p12",
        "storePassword": "your keystore password"
      }
    }
  ]
}
```

DevEco Studio stores the debug material it generates in `~/.ohos/config/` - point the paths there when you use the debug signing. The file
has to be plain JSON (no comments) and is listed in `.gitignore`, so it never enters the repository. `build-hap.sh` merges it into
`build-profile.json5` for the duration of the build and restores the committed file afterwards; it refuses to start when the file is
missing.

A HarmonyOS signing profile is bound to exactly one bundle name, so if your profile isn't bound to the bundle name in
`harmony/AppScope/app.json5` you have to build with `NITRO_HARMONY_BUNDLE_NAME=<your bundle name>` (the script temporarily patches the file
and restores it afterwards).

`harmony/build-profile.json5` and `harmony/AppScope/app.json5` are kept as strict JSON (quoted keys, double quotes, no trailing commas)
because the demo scripts read and patch them as strict JSON (`JSON.parse` and `sed`), so both are excluded from Prettier in
`config/format-ignore`. Do not reformat them to JSON5 syntax.

> **Interrupted builds**: a build that is killed hard (`SIGKILL`, power loss) never runs its `EXIT` trap. `build-hap.sh` can leave
> `AppScope/app.json5.bak` or `build-profile.json5.bak` behind - the next run restores both before reading the bundle name and before
> merging the signing material, and the backup always holds the committed file, so the repository copy never keeps a local path.
> `build-har.sh` can leave its temporary `HybridGreeting.{hpp,cpp}` / `ThreadUtils.cpp` / `CMakeLists.txt` copies in
> `harmony/nitroharmony/src/main/cpp/` and hvigor's staged `libs/` in `harmony/nitroharmony/`; the next run removes only untracked leftovers
> before assembling the module, and refuses to build if a tracked file went missing. All of these paths are git-ignored, so `git status`
> stays clean. To clean up by hand, remove `apps/harmony-demo/harmony/nitroharmony/libs` and delete the files listed by
> `git ls-files --others --ignored --exclude-standard -- apps/harmony-demo/harmony/nitroharmony/src`.

### 5. Run it on a device

Unlock the device first: HarmonyOS NEXT refuses to start an ability while the screen is locked (`aa start` fails with error `10106102`), and
the screen locks itself again after a short idle timeout. The `keep-screen-awake` helper wakes the screen and enters the lock screen PIN
(`PIN`, default `123456`):

```sh
keep-screen-awake                      # first run `keep-screen-awake install` once
keep-screen-awake 23EGL24523000052     # pass the device serial to pick a device
```

`hdc` is not on the `PATH` by default, so tell the script where it is with `HDC_BIN` - it falls back to `hdc` on the `PATH` when the
variable is unset:

```sh
# the standalone OpenHarmony SDK ...
export HDC_BIN=$HOME/Library/OpenHarmony/Sdk/23/toolchains/hdc
# ... or the one that ships with DevEco Studio
export HDC_BIN=$DEVECO_DIR/Contents/sdk/default/openharmony/toolchains/hdc
```

Then install, start and capture the logs:

```sh
cd apps/harmony-demo
./scripts/run-on-device.sh
```

If you built the app with a different bundle name (see step 4), pass it here as well:

```sh
NITRO_HARMONY_BUNDLE_NAME=<your bundle name> ./scripts/run-on-device.sh
```

The script installs the `.hap`, starts `EntryAbility`, prints the Nitro log lines and takes a screenshot. The log lines to look for are:

```
NITRO_HARMONY_CALL_MARKER greet("Nitro") called on native tid=...  <- C++ side
NITRO_HARMONY_CALL_MARKER greet() returned: Hello, Nitro!            <- ArkTS side (return value)
NITRO_HARMONY_EVENT_MARKER pushing greeting event from native tid=...  <- C++ side (background thread)
NITRO_HARMONY_EVENT_MARKER received event: Hello from C++, Nitro!    <- ArkTS side (event callback)
```

## Using the `harmony` platform in your own module

1. Write a Nitro V1 class spec and re-export the generated runtime module:

   ```ts
   import { type HybridObject } from 'nitro-core'

   export * from '#nitro/Greeting'

   export declare class Greeting extends HybridObject {
     public constructor()
     greet(name: string): string
     onGreeting(listener: (message: string) => void): void
   }
   ```

   The spec uses the class-based Nitro V1 syntax. Your package's `package.json` has to map `#nitro/*`:

   ```json
   {
     "imports": {
       "#nitro/*": "./nitrogen/generated/shared/javascript/*.cjs"
     }
   }
   ```

2. Add a `harmony` section to `nitro.json`:

   ```json
   {
     "$schema": "https://nitro.margelo.com/nitro.schema.json",
     "environment": "bare",
     "cxxNamespace": ["harmonydemo"],
     "apple": { "moduleName": "HarmonyDemo" },
     "android": { "namespace": ["harmonydemo"], "cxxLibName": "HarmonyDemo" },
     "harmony": { "harmonyModuleName": "nitroharmony" }
   }
   ```

   `harmonyModuleName` becomes the name of the CMake target **and** of the `.so` file that ArkTS imports (`nitroharmony` results in
   `libnitroharmony.so`). The section enables HarmonyOS for every HybridObject in the package, so no per-class Harmony decorator is needed,
   and their `@Apple`/`@Android` decorators stay as they are. Concrete HarmonyOS implementations default to `Hybrid<Name>` in
   `margelo::nitro::<cxxNamespace>::harmony` with include `"Hybrid<Name>.hpp"`.

3. Implement the HybridObject in C++ by inheriting from the generated `HybridXSpec` class and add the generated `+autolinking.cmake` to your
   `CMakeLists.txt`. The generated HarmonyOS sources inherit nitro-core `HybridObject` and use nitro-core JSI types, so compile with C++20
   and add nitro-core's `cpp/include` directory, its native sources, and a JSI implementation to the target:

   ```cpp
   #include "HybridGreetingSpec.hpp"

   namespace margelo::nitro::harmonydemo::harmony {
     class HybridGreeting final : public HybridGreetingSpec {
     public:
       std::string greet(const std::string& name) override;
       void onGreeting(const ::margelo::nitro::Callback<void(const std::string&)>& listener) override;
     };
   }
   ```

   ```cmake
   set(CMAKE_CXX_STANDARD 20)
   set(NITRO_CORE "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../../../packages/nitro-core/native")
   set(JSI_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../../../node_modules/react-native/ReactCommon/jsi")
   file(GLOB NITRO_CORE_SOURCES "${NITRO_CORE}/cpp/src/*.cpp")
   add_library(nitroharmony SHARED "./HybridGreeting.cpp" ${NITRO_CORE_SOURCES} "${JSI_DIR}/jsi/jsi.cpp")
   target_include_directories(nitroharmony PUBLIC
     "${CMAKE_CURRENT_SOURCE_DIR}"
     "${NITRO_CORE}/cpp/include"
     "${JSI_DIR}"
   )
   include("${NITROGEN_DIR}/harmony/nitroharmony+autolinking.cmake")
   ```

   Callbacks use nitro-core's `Callback` and can be invoked from a background thread. The generated Node-API glue wraps the ArkTS listener
   in a Node-API thread-safe function. Keep the HybridObject alive while the callback is pending (the demo casts `shared_from_this()` to
   `HybridGreeting`).

   nitro-core only ships `ThreadUtils` for Apple and Android, but its cross-platform C++ sources (`Dispatcher.cpp`, `ThreadPool.cpp`) call
   it. A HarmonyOS host that compiles those sources has to provide the four `margelo::nitro::ThreadUtils` static methods; the demo's
   implementation is `harmony/entry/src/main/cpp/ThreadUtils.cpp` (compile it next to the HybridObject implementation).

4. Package the generated ArkTS classes and native library into a `.har` if you want to consume them from other apps via `ohpm`:

   ```sh
   cd apps/harmony-demo
   ./scripts/build-har.sh
   ```

   The generated `nitrogen/generated/harmony/oh-package.json5` is the `.har` metadata template (package name, version, and the
   `libnitroharmony.so` type declarations dependency); the script copies it into the `nitroharmony` HAR module. The resulting
   `harmony/nitroharmony/build/default/outputs/default/nitroharmony.har` is self-contained: it ships the compiled
   `libs/arm64-v8a/libnitroharmony.so` next to the generated ArkTS classes, so another project only needs to declare the `.har` as a
   dependency and import from `nitroharmony` - no C++ and no generated code required on the consuming side:

   ```json5
   // entry/oh-package.json5 of the consuming project
   "dependencies": {
     "nitroharmony": "file:<absolute path to nitroharmony.har>"
   }
   ```

   ```ts
   import { HybridGreeting } from 'nitroharmony'
   ```

   The demo's `.har` builds with `hvigor assembleHar` (C++ and ArkTS compile, `libnitroharmony.so` links, and it is packed into the `.har`).
   `build-har.sh` copies `ThreadUtils.cpp` into the `.har` module as well, so the generated nitro-core sources resolve the `ThreadUtils`
   symbols. The HarmonyOS `ThreadUtils` implementation is deliberately host-side: `ThreadUtils` has no `napi_env`, so a consumer that needs
   to dispatch work back to the ArkTS thread must provide its own implementation. To verify installation and runtime behavior on a device,
   run `scripts/run-on-device.sh` with a connected HarmonyOS NEXT device.

## Known limitations

The `harmony` target emits nitro-core JSI bindings (with `HybridObject`, `HybridClass`, and `JSIConverter` metadata) alongside Node-API glue
and ArkTS wrappers for C++ HybridObjects. It does not support every Nitro feature yet:

- HybridObjects must be implemented in C++ - there is no Swift or Kotlin equivalent on OpenHarmony.
- Hybrid **Views** are not supported yet.
- `AnyHybridObject` can cross into C++ but cannot be returned to ArkTS without a concrete HybridObject type.
- `CustomType` is mapped to an opaque `Object`; recursive struct definitions are rejected.
- A struct property whose type is another `HybridObject` is not supported by the generated HarmonyOS type header yet.
- The generated code requires C++20 and nitro-core native headers. A Node-API-only host has to link nitro-core and a JSI library for the
  generated JSI metadata, even when ArkTS calls the module through Node-API only.
- nitro-core's `ThreadUtils` is not implemented for HarmonyOS upstream, so a HarmonyOS host has to provide it
  (`harmony/entry/src/main/cpp/ThreadUtils.cpp` in the demo). The demo implementation uses pthread for thread names, compares the caller
  with the thread that loaded the native library for `isUIThread()` (assumed to be the ArkTS thread, not verified on a device), and its
  `createUIThreadDispatcher()` runs tasks inline on the caller's thread instead of posting them to the ArkTS thread.
- The demo pushes the `greeting` event from a detached background thread that captures a `shared_ptr` to the HybridObject - a real
  implementation has to make sure the object outlives the event.
- There is no `PackageProvider` integration point in nitro-ui; each generated module registers itself through `napi_module_register` and is
  consumed through CMake autolinking or its `.har` package. See `docs/docs/guides/harmony.md` for the platform details and differences from
  Apple and Android.
