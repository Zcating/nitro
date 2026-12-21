//
//  ThreadUtils.cpp
//  Nitro HarmonyOS demo
//
//  The demo's HarmonyOS implementation of nitro-core's `ThreadUtils`, plus the
//  minimal `Dispatcher` returned by `createUIThreadDispatcher()`.
//
//  nitro-core's cross-platform C++ sources (`Dispatcher.cpp`, `ThreadPool.cpp`)
//  call these four static functions, but nitro-core only ships implementations
//  for Apple and Android. The HarmonyOS one lives in the host package instead
//  of nitro-core because a real ArkTS-thread dispatcher needs a `napi_env` (to
//  create a Node-API thread-safe function or to read the ArkTS thread's libuv
//  loop), and `ThreadUtils` does not receive one.
//
//  Precision of this implementation:
//  - `getThreadName` / `setThreadName` are exact: they call the OHOS (musl)
//    pthread APIs.
//  - `isUIThread` compares the caller with the thread that loaded
//    `libnitroharmony.so`, assuming the module load thread is the ArkTS/UI
//    thread. The assumption has not been verified on a device; if the loader
//    thread differs from the ArkTS thread, this is only an approximation.
//  - `createUIThreadDispatcher` is a fallback: without a `napi_env` it cannot
//    post work back to the ArkTS thread, so the returned `Dispatcher` executes
//    tasks inline on the caller's thread.
//

#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif

#include <NitroModules/Dispatcher.hpp>
#include <NitroModules/ThreadUtils.hpp>

#include <pthread.h>

#include <sstream>
#include <string>
#include <thread>

namespace margelo::nitro {

namespace {

  // musl's `pthread_setname_np` rejects names of 16 bytes or more because the
  // kernel thread name is limited to 15 bytes plus the NUL terminator.
  constexpr size_t MAX_THREAD_NAME_LENGTH = 15;

  // Captured when `libnitroharmony.so` is loaded. ArkTS imports the native module
  // from the ArkTS/UI thread, so the loading thread is the closest thing to a UI
  // thread this layer can observe without a `napi_env`.
  const std::thread::id MODULE_LOAD_THREAD = std::this_thread::get_id();

  // TODO: Replace this inline fallback with a `Dispatcher` that posts to the
  // ArkTS thread through a Node-API thread-safe function (or the ArkTS thread's
  // libuv loop), once nitro-core ships a HarmonyOS platform directory with a
  // `ThreadUtils` implementation that receives a `napi_env`. Upstream currently
  // only implements ThreadUtils for Apple and Android:
  // https://github.com/margelo/nitro/tree/main/packages/nitro-core/native
  class FallbackUIThreadDispatcher final : public Dispatcher {
  public:
    void runSync(std::function<void()>&& function) override {
      // Not a UI-thread hop: this runs the task inline on the caller's thread.
      function();
    }

    void runAsync(std::function<void()>&& function) override {
      // Not a UI-thread hop: this runs the task inline on the caller's thread.
      function();
    }

    bool isOnDispatcher() override {
      return ThreadUtils::isUIThread();
    }
  };

} // namespace

std::string ThreadUtils::getThreadName() {
  char threadName[64] = {};
  if (pthread_getname_np(pthread_self(), threadName, sizeof(threadName)) == 0 && threadName[0] != '\0') {
    return std::string(threadName);
  }

  // The thread has no pthread name set yet.
  std::ostringstream stream;
  stream << "Thread #" << std::this_thread::get_id();
  return stream.str();
}

void ThreadUtils::setThreadName(const std::string& name) {
  // pthread_setname_np rejects names that do not fit in the kernel's 15-byte
  // task name, so truncate instead of failing silently.
  std::string truncatedName = name.substr(0, MAX_THREAD_NAME_LENGTH);
  pthread_setname_np(pthread_self(), truncatedName.c_str());
}

bool ThreadUtils::isUIThread() {
  return std::this_thread::get_id() == MODULE_LOAD_THREAD;
}

std::shared_ptr<Dispatcher> ThreadUtils::createUIThreadDispatcher() {
  return std::make_shared<FallbackUIThreadDispatcher>();
}

} // namespace margelo::nitro
