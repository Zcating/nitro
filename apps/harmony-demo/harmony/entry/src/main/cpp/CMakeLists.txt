# the minimum version of CMake.
cmake_minimum_required(VERSION 3.5.0)
project(nitroharmony)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# The directory that Nitrogen generated the HarmonyOS code into.
set(NITROGEN_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../nitrogen/generated")

# The generated HarmonyOS glue uses Nitro core's HybridObject and JSI types.
set(NITRO_REPO_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../../..")
set(NITRO_CORE "${NITRO_REPO_ROOT}/packages/nitro-core/native")
set(JSI_DIR "${NITRO_REPO_ROOT}/node_modules/react-native/ReactCommon/jsi")
file(GLOB NITRO_CORE_SOURCES CONFIGURE_DEPENDS "${NITRO_CORE}/cpp/src/*.cpp")

# The native implementation of the `Greeting` HybridObject.
# The name has to match the `implementationClassName` in `nitro.json`.
add_library(nitroharmony SHARED
  "./HybridGreeting.cpp"
  ${NITRO_CORE_SOURCES}
  "${JSI_DIR}/jsi/jsi.cpp"
)

target_include_directories(nitroharmony PUBLIC
  "${CMAKE_CURRENT_SOURCE_DIR}"
  "${NITRO_CORE}/cpp/include"
  "${JSI_DIR}"
)

target_compile_options(nitroharmony PRIVATE
  $<$<COMPILE_LANGUAGE:CXX>:-include${NITRO_CORE}/cpp/include/NitroModules/Compat.hpp>
)

# This adds the C++ spec, the JSI class metadata, the Node-API glue and links
# `libace_napi.z.so` and `libhilog_ndk.z.so` to the native library.
include("${NITROGEN_DIR}/harmony/nitroharmony+autolinking.cmake")
