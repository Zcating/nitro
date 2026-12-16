---
title: HarmonyOS (OpenHarmony)
description:
  Generate C++ HybridObject specs, nitro-core JSI bindings, Node-API glue, ArkTS wrappers, CMake autolinking, and HAR packaging metadata for
  HarmonyOS NEXT with Nitrogen.
---

# HarmonyOS (OpenHarmony)

Nitrogen has a `harmony` platform target for HarmonyOS NEXT and OpenHarmony. ArkTS talks to native code through Node-API, so the generated
bindings include Node-API glue and an ArkTS wrapper class. Like Apple and Android, the HarmonyOS target also emits nitro-core JSI bindings:
generated specs inherit `margelo::nitro::HybridObject`, `Hybrid<Name>SpecClass.cpp` registers the `HybridClass` metadata, and generated
value types provide `JSIConverter` specializations. A JSI host such as nitro-ui's Hermes runtime can therefore consume the generated C++
specs and class metadata directly, without a separate JSI adapter. Node-API and ArkTS output remain part of the same generated package.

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

| File                                                              | Purpose                                                                                                                                        |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `c++/Hybrid<Name>Spec.hpp`                                        | The abstract C++ spec class in `margelo::nitro::<cxxNamespace>::harmony`, deriving from nitro-core `HybridObject` with nested `Class` metadata |
| `c++/Hybrid<Name>SpecClass.cpp`                                   | JSI `HybridClass` registration for instance properties, methods, constructors, and static members                                              |
| `c++/Hybrid<Name>SpecNAPI.hpp` and `c++/Hybrid<Name>SpecNAPI.cpp` | Node-API glue for the HybridObject                                                                                                             |
| `c++/NitroHarmonyTypes.hpp`                                       | Includes the shared nitro-core value types (`ArrayBuffer`, `AnyJSON`, `Callback`, `InlineCallback`, `NullType`, `Promise`)                     |
| `c++/NitroHarmony.hpp`                                            | Node-API helpers and `NapiConverter<T>` implementations                                                                                        |
| `c++/<Module>Types.hpp`                                           | Enums and structs shared by the package's specs, plus their nitro-core `JSIConverter<T>` specializations                                       |
| `c++/<Module>NapiConverters.hpp`                                  | Node-API converters for the package's enums and structs                                                                                        |
| `c++/<Module>HarmonyAutolinking.hpp` and `...Autolinking.cpp`     | `registerHarmonyClasses()` registers every spec's `Class::get()` with `HybridClassRegistry`                                                    |
| `c++/NitroHarmonyModule.cpp`                                      | Node-API module registration for `lib<harmonyModuleName>.so`                                                                                   |
| `ets/Hybrid<Name>.ets`                                            | The ArkTS wrapper class                                                                                                                        |
| `ets/<Module>Types.ets`                                           | ArkTS enum and interface declarations                                                                                                          |
| `ets/types/lib<harmonyModuleName>/index.d.ts`                     | Type declarations of the native module                                                                                                         |
| `<harmonyModuleName>+autolinking.cmake`                           | CMake entry point for the generated sources                                                                                                    |
| `oh-package.json5`                                                | `.har` packaging metadata template                                                                                                             |

The generated specs share nitro-core's `HybridObject` base class and JSI value types with Apple and Android. `Hybrid<Name>SpecClass.cpp`
builds the `HybridClass` descriptor from the spec's virtual methods and adds the concrete implementation's constructor and static members,
while `<Module>Types.hpp` supplies JSI converters for enums and structs. `<Module>HarmonyAutolinking.cpp` registers every spec with
`HybridClassRegistry`; a standalone JSI host calls `<namespace>::registerHarmonyClasses()` after creating its runtime, and the generated
Node-API module `Init` already calls it. The Node-API glue still registers constructors, static methods, and static property getters and
setters on the ArkTS side when the module loads.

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

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

set(NITROGEN_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../nitrogen/generated")
# Nitro core's native sources and a JSI implementation are required by the generated metadata.
set(NITRO_CORE "/path/to/nitro-core/native")
set(JSI_DIR "/path/to/react-native/ReactCommon/jsi")
file(GLOB NITRO_CORE_SOURCES "${NITRO_CORE}/cpp/src/*.cpp")

add_library(NitroMath SHARED
  "./src/main/cpp/HybridMath.cpp"
  ${NITRO_CORE_SOURCES}
  "${JSI_DIR}/jsi/jsi.cpp"
)

target_include_directories(NitroMath PUBLIC
  "${CMAKE_CURRENT_SOURCE_DIR}/src/main/cpp"
  "${NITRO_CORE}/cpp/include"
  "${JSI_DIR}"
)

include("${NITROGEN_DIR}/harmony/NitroMath+autolinking.cmake")
```

The autolinking file adds the generated `.cpp` files (including `Hybrid<Name>SpecClass.cpp` and `<Module>HarmonyAutolinking.cpp`) and
include directories to the `NitroMath` target, adds include directories for referenced packages' generated harmony headers, and links
`libace_napi.z.so` and `libhilog_ndk.z.so`. The generated C++ also includes nitro-core headers and uses nitro-core's `HybridObject` and JSI
value types, so the target has to compile with C++20 and have nitro-core's `cpp/include` directory on its include path. Link the nitro-core
native sources, or reuse the nitro-core runtime already present in the app, and link a JSI implementation. `apps/harmony-demo` shows a
Node-API-only host that links nitro-core and JSI sources for a self-contained `.so`.

Callbacks and promises use nitro-core's `::margelo::nitro::Callback<R(Args...)>`, `::margelo::nitro::InlineCallback<R(Args...)>`, and
`::margelo::nitro::Promise<T>`. The generated Node-API glue wraps ArkTS callbacks in a Node-API thread-safe function, so native code can
invoke a callback from a background thread; JSI hosts use nitro-core's dispatcher-backed JS callbacks. Keep the HybridObject alive until the
callback has been delivered, for example by capturing a `std::shared_ptr` to its implementation. `Callback` exposes `isValid()`,
`callAndForget(...)`, `callSync(...)`, and `callAsync(...)`. `callAndForget(...)` is safe to use from background threads; `callAsync(...)`
returns a `Promise` for callbacks with a return value. The demo in `apps/harmony-demo` shows both a synchronous call and a callback pushed
from a background thread.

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
belongs to React Native OpenHarmony, while the nitro-ui host is a standalone HAP: its Hermes runtime installs nitro-core JSI and calls the
generated `registerHarmonyClasses()` functions, and its Node-API host talks to ArkTS through the generated module glue.

Each generated module registers itself with `napi_module_register` and uses `<harmonyModuleName>` as its module name. An app host integrates
a module by building its CMake target (including the generated autolinking file) or by consuming its `.har` package and importing the
generated ArkTS class. If a host later adds a `PackageProvider`, the generated module does not need to change: the host only has to include
the module in its package list or builder and link the generated target. There is no `PackageProvider` class or hook in the nitro-ui
repository to wire up today, so no adapter code is generated for it.

## Differences from Apple and Android

| Area                       | Apple                                                      | Android                                                            | HarmonyOS                                                                                                                                                                |
| -------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Native binding layer       | JSI with Swift/C++ bridge                                  | JNI with Kotlin/C++ bridge                                         | nitro-core JSI bindings with Node-API (NAPI) glue for ArkTS                                                                                                              |
| Implementation languages   | Swift, C++                                                 | Kotlin, C++                                                        | C++ only                                                                                                                                                                 |
| Enabling a spec            | `@Apple` / `@iOS` decorator                                | `@Android` decorator                                               | `nitro.json` `harmony.harmonyModuleName` for all HybridObjects in the package                                                                                            |
| Generated output           | Shared C++ specs, Apple Swift/C++ bridge, SwiftPM metadata | Shared C++ specs, Android Kotlin/JNI, Gradle and CMake autolinking | Self-contained `nitrogen/generated/harmony/{c++,ets}`, nitro-core JSI specs and converters, Node-API module registration, CMake autolinking, `oh-package.json5` template |
| ArkTS / Swift / Kotlin API | Swift protocol and generated runtime                       | Kotlin abstract class and generated runtime                        | ArkTS wrapper class with `__wrap` and `__nitroNative` helpers                                                                                                            |
| Build and packaging        | SwiftPM / CocoaPods                                        | Gradle + CMake / AAR                                               | hvigor + ohpm `.har` + CMake                                                                                                                                             |
| Callbacks                  | JSI callbacks                                              | JNI callbacks                                                      | nitro-core `Callback` with JSI or Node-API thread-safe function glue                                                                                                     |
| Value conversion           | Shared C++ converters                                      | Shared C++ converters                                              | Shared nitro-core `JSIConverter<T>` for enums and structs, plus generated `NapiConverter<T>` templates and ArkTS conversion helpers                                      |

## Limitations and known gaps

- HarmonyOS HybridObjects are implemented in C++ only. Swift and Kotlin implementations are not supported.
- Hybrid Views are not supported by the HarmonyOS target yet.
- `AnyHybridObject` can cross into C++ but cannot be returned to ArkTS through the Node-API bindings without a concrete HybridObject type.
  Use concrete HybridObject types in APIs that return objects to ArkTS.
- `CustomType` is represented as an opaque `Object` and needs a custom native conversion. Recursive struct definitions raise an error.
- A struct property whose type is another `HybridObject` is not supported by the generated HarmonyOS type header yet. Return or accept the
  `HybridObject` directly instead.
- Generated HarmonyOS modules compile independently and cross-package headers are included through the generated CMake include directories.
  They require C++20 and nitro-core's native headers. A Node-API-only host still has to link nitro-core and a JSI library for the generated
  JSI metadata.
- Device runtime behavior of every conversion type is not verified. The demo exercises a synchronous string call and a callback invoked from
  a background thread.
- No `PackageProvider` integration exists in nitro-ui; see [PackageProvider and host integration](#packageprovider-and-host-integration).
