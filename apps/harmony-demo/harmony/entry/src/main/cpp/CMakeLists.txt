# the minimum version of CMake.
cmake_minimum_required(VERSION 3.5.0)
project(nitroharmony)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# The directory that Nitrogen generated the HarmonyOS code into.
set(NITROGEN_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../nitrogen/generated")

# The native implementation of the `Greeting` HybridObject.
# The name has to match the `implementationClassName` in `nitro.json`.
add_library(nitroharmony SHARED
  "./HybridGreeting.cpp"
)

target_include_directories(nitroharmony PUBLIC
  "${CMAKE_CURRENT_SOURCE_DIR}"
)

# This adds the C++ spec, the Node-API glue and links
# `libace_napi.z.so` and `libhilog_ndk.z.so` to the native library.
include("${NITROGEN_DIR}/harmony/nitroharmony+autolinking.cmake")
