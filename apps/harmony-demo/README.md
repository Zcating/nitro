# Nitro HarmonyOS Demo

A minimal [OpenHarmony](https://www.openharmony.cn/) (HarmonyOS NEXT) app that shows off the
`harmony` platform target of [nitrogen](../../packages/nitrogen).

The demo covers the two things the `harmony` target has to support:

- a regular function that takes an argument and returns a value (`Greeting.greet(name)`)
- an event that is pushed from native code to ArkTS (`Greeting.onGreeting(listener)`)

The HybridObject is implemented in **C++** and exposed to **ArkTS** through **Node-API**
(`libnitroharmony.so`) - the same way `actions-bluetooth-utils` consumes Nitro on OpenHarmony.

## Layout

| Path                                     | What it is                                                          |
| ---------------------------------------- | ------------------------------------------------------------------- |
| `src/specs/Greeting.nitro.ts`            | The Nitro spec (the only source of truth)                           |
| `nitro.json`                             | Nitrogen config - declares the `harmony` platform + autolinking     |
| `nitrogen/generated/harmony/`            | The code nitrogen generated for the `harmony` platform              |
| `harmony/`                               | The DevEco Studio project (an `entry` app module + a `nitroharmony` har module) |
| `harmony/entry/src/main/cpp/`            | The C++ implementation of the `Greeting` HybridObject                |
| `scripts/`                               | Helper scripts (see below)                                          |

## Reproducible build

Everything below runs from the root of this repository.

### 0. Prerequisites

- [DevEco Studio](https://developer.huawei.com/consumer/cn/deveco-studio/) (provides `hvigorw`, `ohpm`
  and the OpenHarmony SDK)
- A Node.js on the `PATH` (the `hvigorw`/`ohpm` wrappers need one - DevEco ships its own)
- `bun` (this repo uses `bun` as its package manager)

Install the workspace dependencies from the repository root, and build the nitrogen CLI -
the demo runs the compiled `packages/nitrogen/lib`, not the TypeScript sources:

```sh
cd <repo root>
bun install          # links node_modules/.bin/nitrogen to packages/nitrogen
bun nitrogen build   # compiles packages/nitrogen/lib (the `nitrogen` binary)
```

`bun install` runs the root `postinstall` (`bun run build`), which builds every package, so
the second command is only needed when `packages/nitrogen/lib` is missing - for example
after a partial install, where `node_modules/.bin/nitrogen` falls back to a stale global
copy of nitrogen.

The scripts pick up DevEco Studio from `DEVECO_DIR` (no built-in default: when the
variable is not set, `/Applications/DevEco-Studio.app` and
`~/Applications/DevEco-Studio.app` are probed) and the SDK from `DEVECO_SDK_HOME`
(default: `$DEVECO_DIR/Contents/sdk/default`). Set `DEVECO_DIR` if your installation
lives elsewhere.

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

| File                                    | What it is                                                        |
| --------------------------------------- | ----------------------------------------------------------------- |
| `c++/HybridGreetingSpec.hpp`           | The C++ base class (the JSI-free equivalent of `HybridXSpec.hpp`)  |
| `c++/HybridGreetingSpecNAPI.{hpp,cpp}` | The Node-API glue that exposes the HybridObject to ArkTS           |
| `c++/NitroHarmony.hpp`                  | The Node-API runtime helpers (type conversion, thread-safe functions) |
| `c++/NitroHarmonyModule.cpp`            | The Node-API module registration (`createHybridGreeting`, ...)     |
| `ets/HybridGreeting.ets`                | The ArkTS class that wraps the native HybridObject                 |
| `ets/types/libnitroharmony/index.d.ts`  | The type declarations of the `libnitroharmony.so` native module   |
| `nitroharmony+autolinking.cmake`        | The CMake file that adds all of the above to your native library  |

### 3. Sync the generated code into the DevEco project

```sh
cd apps/harmony-demo
./scripts/sync-generated.sh
```

The HarmonyOS app cannot import files from outside of its module, so the generated `.ets` files are
copied into `harmony/entry/src/main/ets/nitro/` and the type declarations into
`harmony/entry/src/main/cpp/types/libnitroharmony/`.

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

The repository ships no signing material: `harmony/build-profile.json5` only contains
placeholders, because a signing configuration is machine-specific - absolute paths into the local
`~/.ohos/config` directory, a keystore and its passwords. Put your own material in the git-ignored
`harmony/signing-config.local.json`, next to `build-profile.json5`; its structure matches the
`signingConfigs` block of `build-profile.json5`, so copy that block and fill it in:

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

DevEco Studio stores the debug material it generates in `~/.ohos/config/` - point the paths there
when you use the debug signing. The file has to be plain JSON (no comments) and is listed in
`.gitignore`, so it never enters the repository. `build-hap.sh` merges it into
`build-profile.json5` for the duration of the build and restores the committed file afterwards; it
refuses to start when the file is missing.

A HarmonyOS signing profile is bound to exactly one bundle name, so if your profile isn't bound to
the bundle name in `harmony/AppScope/app.json5` you have to build with
`NITRO_HARMONY_BUNDLE_NAME=<your bundle name>` (the script temporarily patches the file and
restores it afterwards).

> **Interrupted builds**: a build that is killed hard (`SIGKILL`, power loss) never runs its
> `EXIT` trap. `build-hap.sh` can leave `AppScope/app.json5.bak` or `build-profile.json5.bak`
> behind - the next run restores both before reading the bundle name and before merging the
> signing material, and the backup always holds the committed file, so the repository copy never
> keeps a local path. `build-har.sh` can leave its temporary
> `HybridGreeting.{hpp,cpp}` / `CMakeLists.txt` copies in `harmony/nitroharmony/src/main/cpp/`
> and hvigor's staged `libs/` in `harmony/nitroharmony/`; the next run removes only untracked
> leftovers before assembling the module, and refuses to build if a tracked file went missing.
> All of these paths are git-ignored, so `git status` stays clean. To clean up by hand, remove
> `apps/harmony-demo/harmony/nitroharmony/libs` and delete the files listed by
> `git ls-files --others --ignored --exclude-standard -- apps/harmony-demo/harmony/nitroharmony/src`.


### 5. Run it on a device

Unlock the device first: HarmonyOS NEXT refuses to start an ability while the screen is
locked (`aa start` fails with error `10106102`), and the screen locks itself again after a
short idle timeout. The `keep-screen-awake` helper wakes the screen and enters the lock
screen PIN (`PIN`, default `123456`):

```sh
keep-screen-awake                      # first run `keep-screen-awake install` once
keep-screen-awake 23EGL24523000052     # pass the device serial to pick a device
```

`hdc` is not on the `PATH` by default, so tell the script where it is with `HDC_BIN` - it
falls back to `hdc` on the `PATH` when the variable is unset:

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

The script installs the `.hap`, starts `EntryAbility`, prints the Nitro log lines and takes a
screenshot. The log lines to look for are:

```
NITRO_HARMONY_CALL_MARKER greet("Nitro") called          <- C++ side
NITRO_HARMONY_CALL_MARKER greet() returned: Hello, Nitro!  <- ArkTS side (return value)
NITRO_HARMONY_EVENT_MARKER pushing greeting event        <- C++ side (background thread)
NITRO_HARMONY_EVENT_MARKER received event: Hello from C++, Nitro!  <- ArkTS side (event callback)
```

## Using the `harmony` platform in your own module

1. Declare the platform on your HybridObject:

   ```ts
   export interface Greeting extends HybridObject<{ harmony: 'c++' }> {
     greet(name: string): string
   }
   ```

2. Add a `harmony` section to your `nitro.json` and autolink the HybridObject:

   ```json
   {
     "harmony": {
       "harmonyModuleName": "nitroharmony"
     },
     "autolinking": {
       "Greeting": {
         "harmony": {
           "language": "c++",
           "implementationClassName": "HybridGreeting"
         }
       }
     }
   }
   ```

   `harmonyModuleName` becomes the name of the CMake target **and** of the `.so` file that ArkTS
   imports (`nitroharmony` results in `libnitroharmony.so`).

3. Implement the HybridObject in C++ by inheriting from the generated `HybridXSpec` class and add the
   generated `+autolinking.cmake` to your `CMakeLists.txt`:

   ```cmake
   include("${NITROGEN_DIR}/harmony/nitroharmony+autolinking.cmake")
   ```

4. Package the generated ArkTS classes into a `.har` if you want to consume them from other apps via
   `ohpm`:

   ```sh
   cd apps/harmony-demo
   ./scripts/build-har.sh
   ```

   The resulting `harmony/nitroharmony/build/default/outputs/default/nitroharmony.har` is
   self-contained: it ships the compiled `libs/arm64-v8a/libnitroharmony.so` next to the generated
   ArkTS classes, so another project only needs to declare the `.har` as a dependency and import
   from `nitroharmony` - no C++ and no generated code required on the consuming side:

   ```json5
   // entry/oh-package.json5 of the consuming project
   "dependencies": {
     "nitroharmony": "file:<absolute path to nitroharmony.har>"
   }
   ```

   ```ts
   import { HybridGreeting } from 'nitroharmony'
   ```

   This is verified end-to-end: a separate DevEco project that depends on the `.har` through `ohpm`
   builds, installs and runs on a HarmonyOS NEXT device, `greet()` returns its value and the
   background-thread event arrives in the ArkTS listener.

## Known limitations

The `harmony` target is a **minimal viable spike** - it deliberately supports a subset of Nitro:

- HybridObjects must be implemented in C++ (`language: 'c++'`) - there is no Swift/Kotlin equivalent
  on OpenHarmony yet.
- Hybrid **Views** are not supported yet (`nitrogen` throws a helpful error).
- External Nitro modules (a HybridObject that lives in a different Nitro module) are not supported yet.
- Only `string`, `number`, `boolean` and arrays of those are supported as parameter/return types.
- Events have to take exactly one payload and return `void`.
- The demo pushes the `greeting` event from a detached background thread that captures `this` - a real
  implementation has to make sure that the HybridObject outlives the event.
