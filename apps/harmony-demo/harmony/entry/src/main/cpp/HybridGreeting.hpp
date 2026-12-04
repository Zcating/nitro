#pragma once

#include "HybridGreetingSpec.hpp"

#include <string>

namespace margelo::nitro::harmonydemo::harmony {

  /**
   * The native implementation of the `Greeting` HybridObject.
   *
   * The name of this class has to match the `implementationClassName` of the
   * `Greeting` HybridObject in `nitro.json`.
   */
  class HybridGreeting : public HybridGreetingSpec {
  public:
    std::string greet(const std::string& name) override;
  };

} // namespace margelo::nitro::harmonydemo::harmony
