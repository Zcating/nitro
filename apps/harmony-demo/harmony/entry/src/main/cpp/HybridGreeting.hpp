#pragma once

#include "HybridGreetingSpec.hpp"

#include <memory>
#include <string>

namespace margelo::nitro::harmonydemo::harmony {

  /**
   * The native implementation of the `Greeting` HybridObject.
   *
   * The name of this class has to match the implementation class name of the
   * `Greeting` HybridObject in `nitro.json` (`HybridGreeting`).
   */
  class HybridGreeting final : public HybridGreetingSpec,
                               public std::enable_shared_from_this<HybridGreeting> {
  public:
    std::string greet(const std::string& name) override;
    void onGreeting(const ::margelo::nitro::harmony::Callback<void(const std::string&)>& listener) override;

  private:
    ::margelo::nitro::harmony::Callback<void(const std::string&)> _listener;
  };

} // namespace margelo::nitro::harmonydemo::harmony
