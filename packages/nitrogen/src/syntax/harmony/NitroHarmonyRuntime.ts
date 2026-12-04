/**
 * The contents of the `NitroHarmony.hpp` file that Nitrogen generates for the
 * HarmonyOS platform.
 *
 * These are the Node-API helpers that the generated glue code relies on.
 * They are intentionally JSI-free - the HarmonyOS target talks to ArkTS
 * through Node-API only.
 */
export function createNitroHarmonyRuntime(): string {
  return `
#pragma once

#include "napi/native_api.h"

#include <cstdint>
#include <memory>
#include <string>
#include <utility>
#include <vector>

namespace margelo::nitro::harmony {

  /**
   * Throws a JavaScript error with the given message.
   */
  inline void throwNapiError(napi_env env, const std::string& message) {
    napi_throw_error(env, nullptr, message.c_str());
  }

  /**
   * Returns the JavaScript \`undefined\` value.
   */
  inline napi_value undefinedToNapi(napi_env env) {
    napi_value result = nullptr;
    napi_get_undefined(env, &result);
    return result;
  }

  /**
   * Reads a \`string\` from the given JavaScript value.
   */
  inline std::string stringFromNapi(napi_env env, napi_value value) {
    size_t length = 0;
    if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) {
      throwNapiError(env, "Expected a string, but got a different type!");
      return std::string();
    }
    std::vector<char> buffer(length + 1, '\\0');
    napi_get_value_string_utf8(env, value, buffer.data(), buffer.size(), &length);
    return std::string(buffer.data(), length);
  }

  /**
   * Converts the given C++ string to a JavaScript \`string\`.
   */
  inline napi_value stringToNapi(napi_env env, const std::string& value) {
    napi_value result = nullptr;
    napi_create_string_utf8(env, value.c_str(), value.size(), &result);
    return result;
  }

  /**
   * Reads a \`number\` from the given JavaScript value.
   */
  inline double numberFromNapi(napi_env env, napi_value value) {
    double result = 0;
    if (napi_get_value_double(env, value, &result) != napi_ok) {
      throwNapiError(env, "Expected a number, but got a different type!");
    }
    return result;
  }

  /**
   * Converts the given C++ number to a JavaScript \`number\`.
   */
  inline napi_value numberToNapi(napi_env env, double value) {
    napi_value result = nullptr;
    napi_create_double(env, value, &result);
    return result;
  }

  /**
   * Reads a \`boolean\` from the given JavaScript value.
   */
  inline bool booleanFromNapi(napi_env env, napi_value value) {
    bool result = false;
    if (napi_get_value_bool(env, value, &result) != napi_ok) {
      throwNapiError(env, "Expected a boolean, but got a different type!");
    }
    return result;
  }

  /**
   * Converts the given C++ boolean to a JavaScript \`boolean\`.
   */
  inline napi_value booleanToNapi(napi_env env, bool value) {
    napi_value result = nullptr;
    napi_get_boolean(env, value, &result);
    return result;
  }

  /**
   * Reads an array from the given JavaScript value.
   * The given converter is used to convert every single element.
   */
  template <typename T, typename Converter>
  std::vector<T> arrayFromNapi(napi_env env, napi_value value, Converter converter) {
    bool isArray = false;
    napi_is_array(env, value, &isArray);
    if (!isArray) {
      throwNapiError(env, "Expected an array, but got a different type!");
      return std::vector<T>();
    }
    uint32_t length = 0;
    napi_get_array_length(env, value, &length);
    std::vector<T> result;
    result.reserve(length);
    for (uint32_t index = 0; index < length; index++) {
      napi_value item = nullptr;
      napi_get_element(env, value, index, &item);
      result.push_back(converter(env, item));
    }
    return result;
  }

  /**
   * Converts the given C++ array to a JavaScript \`Array\`.
   * The given converter is used to convert every single element.
   */
  template <typename T, typename Converter>
  napi_value arrayToNapi(napi_env env, const std::vector<T>& values, Converter converter) {
    napi_value result = nullptr;
    napi_create_array_with_length(env, values.size(), &result);
    for (size_t index = 0; index < values.size(); index++) {
      napi_set_element(env, result, static_cast<uint32_t>(index), converter(env, values[index]));
    }
    return result;
  }

  /**
   * Converts an event payload to a JavaScript value.
   */
  inline napi_value payloadToNapi(napi_env env, const std::string& value) {
    return stringToNapi(env, value);
  }
  inline napi_value payloadToNapi(napi_env env, double value) {
    return numberToNapi(env, value);
  }
  inline napi_value payloadToNapi(napi_env env, bool value) {
    return booleanToNapi(env, value);
  }

  /**
   * A JavaScript function that can be called from any thread.
   *
   * The call is forwarded to the JavaScript thread by the Node-API event loop,
   * which makes it safe to call \`call(...)\` from a background thread.
   */
  template <typename Payload>
  class ThreadSafeFunction {
  public:
    /**
     * Creates a thread-safe function from the given JavaScript function.
     * Returns \`nullptr\` if the function could not be created.
     */
    static std::shared_ptr<ThreadSafeFunction> create(napi_env env, napi_value function, const char* name) {
      auto result = std::shared_ptr<ThreadSafeFunction>(new ThreadSafeFunction());
      napi_value resourceName = nullptr;
      napi_create_string_utf8(env, name, NAPI_AUTO_LENGTH, &resourceName);
      napi_status status = napi_create_threadsafe_function(env,
                                                          function,
                                                          nullptr,
                                                          resourceName,
                                                          0,
                                                          1,
                                                          nullptr,
                                                          nullptr,
                                                          nullptr,
                                                          &ThreadSafeFunction::callJs,
                                                          &result->_function);
      if (status != napi_ok) {
        throwNapiError(env, "Failed to create a thread-safe function!");
        return nullptr;
      }
      return result;
    }

    ~ThreadSafeFunction() {
      if (_function != nullptr) {
        napi_release_threadsafe_function(_function, napi_tsfn_release);
        _function = nullptr;
      }
    }

    ThreadSafeFunction(const ThreadSafeFunction&) = delete;
    ThreadSafeFunction& operator=(const ThreadSafeFunction&) = delete;

    /**
     * Calls the JavaScript function with the given payload.
     * This can be called from any thread.
     */
    void call(Payload payload) {
      if (_function == nullptr) {
        return;
      }
      auto* copy = new Payload(std::move(payload));
      napi_status status = napi_call_threadsafe_function(_function, copy, napi_tsfn_blocking);
      if (status != napi_ok) {
        delete copy;
      }
    }

  private:
    ThreadSafeFunction() = default;

    static void callJs(napi_env env, napi_value jsCallback, void* context, void* data) {
      std::unique_ptr<Payload> payload(static_cast<Payload*>(data));
      if (env == nullptr || jsCallback == nullptr) {
        // The JavaScript environment is shutting down - we can't call it anymore.
        return;
      }
      napi_value argument = payloadToNapi(env, *payload);
      napi_value result = nullptr;
      napi_call_function(env, nullptr, jsCallback, 1, &argument, &result);
    }

  private:
    napi_threadsafe_function _function = nullptr;
  };

} // namespace margelo::nitro::harmony
  `
}
