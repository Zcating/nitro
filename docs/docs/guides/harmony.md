---
title: HarmonyOS (OpenHarmony)
description:
  Generate JSI-free C++ specs, Node-API glue, ArkTS wrappers, CMake autolinking, and HAR packaging metadata for HarmonyOS NEXT with
  Nitrogen.
---

# HarmonyOS (OpenHarmony)

Nitrogen has a `harmony` platform target for HarmonyOS NEXT and OpenHarmony. HarmonyOS ArkTS has no JSI, so ArkTS talks to native code only
through Node-API. The generated bindings therefore contain a C++ spec, Node-API glue, an ArkTS wrapper class, and CMake autolinking. There
is no JSI layer anywhere in the HarmonyOS output.

## Enable the target

Add a `harmony` section to `nitro.json`:

```json title="nitro.json"
{
  "$schema": "https://nitro.margelo.com/nitro.schema.json",
  "environment": "bare",
  "cxxNamespace": ["math"],
  "apple": { "moduleName": "NitroMath" },
  "android": { "namespace": ["math"], "cxxLibName": "NitroMath" },
  "harmony": { "harmonyModuleName": "NitroMath" }
}
```

The `harmony` section enables HarmonyOS binding generation for every HybridObject in that package. Specs do not need an extra Harmony
decorator, and their existing `@Apple` and `@Android` decorators stay unchanged. An optional `@Harmony({ language: 'c++', ... })` decorator
can override the defaults for a single class.

`harmonyModuleName` is both the CMake target name and the library name ArkTS imports: `NitroMath` produces `libNitroMath.so`. The C++
namespace is `margelo::nitro::<cxxNamespace>::harmony`.

Specs use the Nitro V1 class syntax:

```ts title="Math.nitro.ts"
import { type HybridObject } from 'nitro-core'

export * from '#nitro/Math'

export declare class Math extends HybridObject {
  public constructor()

  add(a: number, b: number): number
}
```

As on the other platforms, the package's `package.json` has to map the `#nitro/*` runtime imports, for example:

```json title="package.json"
{
  "imports": {
    "#nitro/*": "./nitrogen/generated/shared/javascript/*.cjs"
  }
}
```

C++ is the only implementation language on HarmonyOS. For a spec with a concrete implementation, Nitrogen assumes the class is named
`Hybrid<Name>` and is declared in `"Hybrid<Name>.hpp"` in the `harmony` sub-namespace of the package. For example, `Math` uses
`margelo::nitro::math::harmony::HybridMath`. Specs with `allowMultipleImplementations: true` stay abstract, and derived specs keep their
inheritance.

## Generated files

Nitrogen writes the HarmonyOS output under `nitrogen/generated/harmony/`:

| File                                                              | Purpose                                                                                                                                   |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `c++/Hybrid<Name>Spec.hpp`                                        | The abstract C++ spec class in `margelo::nitro::<cxxNamespace>::harmony`                                                                  |
| `c++/Hybrid<Name>SpecNAPI.hpp` and `c++/Hybrid<Name>SpecNAPI.cpp` | Node-API glue for the HybridObject                                                                                                        |
| `c++/NitroHarmonyTypes.hpp`                                       | Pure C++ runtime types (`HybridObject`, `HybridObjectHandle`, `ArrayBuffer`, `AnyJSON`, `NullType`, `Promise<T>`, `Callback<R(Args...)>`) |
| `c++/NitroHarmony.hpp`                                            | Node-API helpers and `NapiConverter<T>` implementations                                                                                   |
| `c++/<Module>Types.hpp`                                           | Enums and structs shared by the package's specs                                                                                           |
| `c++/<Module>NapiConverters.hpp`                                  | Node-API converters for the package's enums and structs                                                                                   |
| `c++/NitroHarmonyModule.cpp`                                      | Node-API module registration for `lib<harmonyModuleName>.so`                                                                              |
| `ets/Hybrid<Name>.ets`                                            | The ArkTS wrapper class                                                                                                                   |
| `ets/<Module>Types.ets`                                           | ArkTS enum and interface declarations                                                                                                     |
| `ets/types/lib<harmonyModuleName>/index.d.ts`                     | Type declarations of the native module                                                                                                    |
| `<harmonyModuleName>+autolinking.cmake`                           | CMake entry point for the generated sources                                                                                               |
| `oh-package.json5`                                                | `.har` packaging metadata template                                                                                                        |

The generated module registers constructors, static methods, and static property getters and setters when the Node-API module loads.
`Hybrid<Name>Spec.hpp` and its Node-API glue never call JSI.

## Implement a HybridObject in C++

Include the generated spec header and implement its virtual members in the `harmony` sub-namespace:

```cpp title="HybridMath.hpp"
#pragma once

#include "HybridMathSpec.hpp"

namespace margelo::nitro::math::harmony {

  class HybridMath final : public HybridMathSpec {
  public:
    double add(double a, double b) override;
  };

} // namespace margelo::nitro::math::harmony
```

```cpp title="HybridMath.cpp"
#include "HybridMath.hpp"

namespace margelo::nitro::math::harmony {

double HybridMath::add(double a, double b) {
  return a + b;
}

} // namespace margelo::nitro::math::harmony
```

The CMake target must use the same name as `harmony.harmonyModuleName`, and include the generated autolinking file:

```cmake title="CMakeLists.txt"
cmake_minimum_required(VERSION 3.5.0)
project(NitroMath)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

set(NITROGEN_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../nitrogen/generated")

add_library(NitroMath SHARED
  "./src/main/cpp/HybridMath.cpp"
)

target_include_directories(NitroMath PUBLIC
  "${CMAKE_CURRENT_SOURCE_DIR}/src/main/cpp"
)

include("${NITROGEN_DIR}/harmony/NitroMath+autolinking.cmake")
```

The autolinking file adds the generated `.cpp` files and include directories to the `NitroMath` target, adds include directories for
referenced packages' generated harmony headers, and links `libace_napi.z.so` and `libhilog_ndk.z.so`.

Callbacks use `::margelo::nitro::harmony::Callback<R(Args...)>`. The generated implementation wraps ArkTS callbacks in a Node-API
thread-safe function, so native code can invoke a callback from a background thread. Keep the HybridObject alive until the callback has been
delivered, for example by capturing a `std::shared_ptr` to its implementation. The callback exposes `callAndForget(...)`, `callSync(...)`,
and `callAsync(...)`. `callAndForget(...)` is safe to use from background threads; `callAsync(...)` returns a `Promise` for callbacks with a
return value. The demo in `apps/harmony-demo` shows both a synchronous call and a callback pushed from a background thread.

## Call the bindings from ArkTS

Each generated `Hybrid<Name>.ets` file exports a class with the same methods, properties, static members, and constructor as the spec.
Include the generated `.ets` files in the ArkTS module and import them from there:

```ts
import { HybridMath } from './nitrogen/generated/harmony/ets/HybridMath'

const math = new HybridMath()
const result = math.add(1, 2)
```

The wrapper imports `lib<harmonyModuleName>.so`, so the native library has to be built and packaged with the app or with a `.har` package.

## Package as a `.har`

Nitrogen writes a ready-to-use `oh-package.json5` template at `nitrogen/generated/harmony/oh-package.json5`:

```json5 title="nitrogen/generated/harmony/oh-package.json5"
{
  modelVersion: '5.0.0',
  name: 'nitro-math',
  version: '1.0.0',
  description: 'The HarmonyOS (OpenHarmony) bindings that Nitrogen generated.',
  main: 'index.ets',
  author: '',
  license: 'MIT',
  devDependencies: {
    'libNitroMath.so': 'file:./src/main/cpp/types/libNitroMath',
  },
}
```

The `name` is derived from `harmonyModuleName` (`NitroMath` becomes `nitro-math`), `version` comes from the package's `package.json` when
present, and the dev dependency points at the generated type declarations. Adjust `name` or `version` if your ohpm package uses a different
identity.

To build a self-contained `.har`, create a HAR module with:

- `oh-package.json5` copied from the generated template
- `src/main/ets/` containing the generated `ets/*.ets` wrappers and an `index.ets` that re-exports them
- `src/main/cpp/` containing the generated `c++/*`, the HybridObject implementation, and a `CMakeLists.txt` that builds
  `<harmonyModuleName>` and includes `<harmonyModuleName>+autolinking.cmake`
- `src/main/cpp/types/lib<harmonyModuleName>/Index.d.ts` copied from `ets/types/lib<harmonyModuleName>/index.d.ts`, with an
  `oh-package.json5` (`name: "lib<harmonyModuleName>.so"`, `types: "./Index.d.ts"`) and a matching `package.json` so ohpm resolves the
  native module declarations
- `src/main/module.json5` with `"type": "har"`, plus `build-profile.json5`, `hvigorfile.ts`, and `hvigor/hvigor-config.json5`

Then run `ohpm install` and `hvigor assembleHar`. The resulting `.har` ships `libs/arm64-v8a/lib<harmonyModuleName>.so` next to the
generated ArkTS wrappers, so a consuming project only needs to depend on the `.har` and import from its package name.
`apps/harmony-demo/scripts/build-har.sh` assembles this module from the demo's generated output and uses the generated `oh-package.json5`
template.

### PackageProvider and host integration

Nitrogen and nitro-ui do not currently expose a `PackageProvider` integration point. The C++ `PackageProvider` seen in RNOH applications
belongs to React Native OpenHarmony, while the nitro-ui host is a standalone HAP that talks to native modules through Node-API directly.

Each generated module registers itself with `napi_module_register` and uses `<harmonyModuleName>` as its module name. An app host integrates
a module by building its CMake target (including the generated autolinking file) or by consuming its `.har` package and importing the
generated ArkTS class. If a host later adds a `PackageProvider`, the generated module does not need to change: the host only has to include
the module in its package list or builder and link the generated target. There is no `PackageProvider` class or hook in the nitro-ui
repository to wire up today, so no adapter code is generated for it.

## Differences from Apple and Android

| Area                       | Apple                                                      | Android                                                            | HarmonyOS                                                                                                                                                                                                      |
| -------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Native binding layer       | JSI with Swift/C++ bridge                                  | JNI with Kotlin/C++ bridge                                         | Node-API (NAPI) for ArkTS, no JSI                                                                                                                                                                              |
| Implementation languages   | Swift, C++                                                 | Kotlin, C++                                                        | C++ only                                                                                                                                                                                                       |
| Enabling a spec            | `@Apple` / `@iOS` decorator                                | `@Android` decorator                                               | `nitro.json` `harmony.harmonyModuleName` for all HybridObjects in the package                                                                                                                                  |
| Generated output           | Shared C++ specs, Apple Swift/C++ bridge, SwiftPM metadata | Shared C++ specs, Android Kotlin/JNI, Gradle and CMake autolinking | Self-contained `nitrogen/generated/harmony/{c++,ets}`, Node-API module registration, CMake autolinking, `oh-package.json5` template                                                                            |
| ArkTS / Swift / Kotlin API | Swift protocol and generated runtime                       | Kotlin abstract class and generated runtime                        | ArkTS wrapper class with `__wrap` and `__nitroNative` helpers                                                                                                                                                  |
| Build and packaging        | SwiftPM / CocoaPods                                        | Gradle + CMake / AAR                                               | hvigor + ohpm `.har` + CMake                                                                                                                                                                                   |
| Callbacks                  | JSI callbacks                                              | JNI callbacks                                                      | Node-API thread-safe functions                                                                                                                                                                                 |
| Value conversion           | Shared C++ converters                                      | Shared C++ converters                                              | Generated `NapiConverter<T>` templates plus ArkTS conversion helpers for optionals, arrays, records, tuples, variants, enums, structs, `ArrayBuffer`, `AnyJSON`, promises, callbacks, and HybridObject handles |

## Limitations and known gaps

- HarmonyOS HybridObjects are implemented in C++ only. Swift and Kotlin implementations are not supported.
- Hybrid Views are not supported by the HarmonyOS target yet.
- `AnyHybridObject` can cross into C++ but cannot be returned to ArkTS without a concrete HybridObject type. Use concrete HybridObject types
  in APIs that return objects to ArkTS.
- `CustomType` is represented as an opaque `Object` and needs a custom native conversion. Recursive struct definitions raise an error.
- Generated HarmonyOS modules compile independently and cross-package headers are included through the generated CMake include directories.
  The generated code has been syntax-checked across all nitro-ui packages and compiled against the core `Platform` stub and the demo
  implementation, but the full nitro-ui native implementations and cross-library runtime linking have not been built or run on a HarmonyOS
  device yet.
- Device runtime behavior of every conversion type is not verified. The demo exercises a synchronous string call and a callback invoked from
  a background thread.
- No `PackageProvider` integration exists in nitro-ui; see [PackageProvider and host integration](#packageprovider-and-host-integration).
