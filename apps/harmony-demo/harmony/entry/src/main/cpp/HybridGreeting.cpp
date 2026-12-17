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

  // Push the `greeting` callback from a background thread.
  // This makes sure that the thread-safe function that forwards the callback
  // to ArkTS actually works - the callback is delivered on the ArkTS thread.
  //
  // Keeping a shared_ptr to this keeps the HybridObject alive until the
  // background thread has delivered the callback.
  auto self = std::dynamic_pointer_cast<HybridGreeting>(shared_from_this());
  std::thread([self, name]() {
    std::this_thread::sleep_for(std::chrono::milliseconds(200));
    OH_LOG_Print(LOG_APP,
                 LOG_WARN,
                 LOG_DOMAIN,
                 LOG_TAG,
                 "NITRO_HARMONY_EVENT_MARKER pushing greeting event from native tid=%{public}d",
                 gettid());
    self->_listener.callAndForget("Hello from C++, " + name + "!");
  }).detach();

  return "Hello, " + name + "!";
}

void HybridGreeting::onGreeting(const ::margelo::nitro::Callback<void(const std::string&)>& listener) {
  _listener = listener;
}

} // namespace margelo::nitro::harmonydemo::harmony
