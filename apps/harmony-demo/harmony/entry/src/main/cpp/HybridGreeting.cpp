#include "HybridGreeting.hpp"

#include <hilog/log.h>

#include <chrono>
#include <string>
#include <thread>
#include <unistd.h>

#undef LOG_DOMAIN
#define LOG_DOMAIN 0x0d00
#undef LOG_TAG
#define LOG_TAG "NitroHarmonyDemo"

namespace margelo::nitro::harmonydemo::harmony {

std::string HybridGreeting::greet(const std::string& name) {
  OH_LOG_Print(LOG_APP,
               LOG_WARN,
               LOG_DOMAIN,
               LOG_TAG,
               "NITRO_HARMONY_CALL_MARKER greet(\"%{public}s\") called on native tid=%{public}d",
               name.c_str(),
               gettid());

  // Push the `greeting` event from a background thread.
  // This makes sure that the thread-safe function that forwards the event to
  // ArkTS actually works - the event is delivered on the ArkTS thread.
  //
  // Note: this captures `this` - the HybridObject has to outlive the event.
  std::thread([this, name]() {
    std::this_thread::sleep_for(std::chrono::milliseconds(200));
    OH_LOG_Print(LOG_APP,
                 LOG_WARN,
                 LOG_DOMAIN,
                 LOG_TAG,
                 "NITRO_HARMONY_EVENT_MARKER pushing greeting event from native tid=%{public}d",
                 gettid());
    this->emitGreeting("Hello from C++, " + name + "!");
  }).detach();

  return "Hello, " + name + "!";
}

} // namespace margelo::nitro::harmonydemo::harmony
