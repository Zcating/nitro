/**
 * The pure C++ runtime types used by generated HarmonyOS bindings.
 *
 * Nothing in this header uses JSI - HarmonyOS HybridObjects are C++ classes
 * exposed to ArkTS through Node-API.
 */
export function createNitroHarmonyTypesHeader(): string {
  return `#pragma once
#ifndef NITRO_HARMONY_TYPES_HPP
#define NITRO_HARMONY_TYPES_HPP

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <functional>
#include <future>
#include <memory>
#include <mutex>
#include <optional>
#include <stdexcept>
#include <string>
#include <thread>
#include <tuple>
#include <type_traits>
#include <utility>
#include <variant>
#include <vector>

namespace margelo::nitro::harmony {

class HybridObject {
public:
  virtual ~HybridObject() = default;
};

class HybridObjectHolder {
public:
  virtual ~HybridObjectHolder() = default;
  virtual std::shared_ptr<HybridObject> get() = 0;
};

template <typename T>
class HybridObjectHandle final : public HybridObjectHolder {
public:
  explicit HybridObjectHandle(std::shared_ptr<T> value) : _value(std::move(value)) {}

  std::shared_ptr<HybridObject> get() override {
    return _value;
  }

private:
  std::shared_ptr<T> _value;
};

struct AnyJSON {
  std::string stringRepresentation;

  friend bool operator==(const AnyJSON& lhs, const AnyJSON& rhs) {
    return lhs.stringRepresentation == rhs.stringRepresentation;
  }
  friend bool operator!=(const AnyJSON& lhs, const AnyJSON& rhs) {
    return lhs.stringRepresentation != rhs.stringRepresentation;
  }
};

enum class NullType : std::uint8_t { null };
inline constexpr NullType null = NullType::null;

constexpr bool operator==(NullType, NullType) noexcept {
  return true;
}
constexpr bool operator!=(NullType, NullType) noexcept {
  return false;
}

/**
 * A copyable, reference-counted byte buffer.
 */
class ArrayBuffer final {
public:
  ArrayBuffer() : _storage(std::make_shared<std::vector<uint8_t>>()) {}
  explicit ArrayBuffer(std::vector<uint8_t> bytes) : _storage(std::make_shared<std::vector<uint8_t>>(std::move(bytes))) {}

  static ArrayBuffer empty() {
    return ArrayBuffer();
  }

  static ArrayBuffer allocate(size_t size) {
    return ArrayBuffer(std::vector<uint8_t>(size, 0));
  }

  static ArrayBuffer copy(const uint8_t* data, size_t size) {
    std::vector<uint8_t> bytes;
    if (size > 0 && data != nullptr) {
      bytes.assign(data, data + size);
    }
    return ArrayBuffer(std::move(bytes));
  }

  static ArrayBuffer copy(const std::vector<uint8_t>& data) {
    return copy(data.data(), data.size());
  }

  static ArrayBuffer copy(const ArrayBuffer& buffer) {
    return copy(buffer.data(), buffer.size());
  }

  static ArrayBuffer move(std::vector<uint8_t>&& data) {
    return ArrayBuffer(std::move(data));
  }

  uint8_t* data() {
    if (_storage->empty()) {
      return nullptr;
    }
    return _storage->data();
  }

  const uint8_t* data() const {
    if (_storage->empty()) {
      return nullptr;
    }
    return _storage->data();
  }

  size_t size() const {
    return _storage->size();
  }

  bool isOwner() const {
    return true;
  }

  std::shared_ptr<std::vector<uint8_t>> backingStorage() const {
    return _storage;
  }

private:
  std::shared_ptr<std::vector<uint8_t>> _storage;
};

inline std::exception_ptr makeException(const std::string& message) {
  return std::make_exception_ptr(std::runtime_error(message));
}

template <typename TResult>
class Promise;

template <typename TResult>
class Promise final {
public:
  using T = TResult;
  using TError = std::exception_ptr;
  using OnResolvedFunc = std::function<void(const TResult&)>;
  using OnRejectedFunc = std::function<void(const TError&)>;

private:
  struct State {
    std::mutex mutex;
    std::variant<std::monostate, TResult, TError> result;
    std::vector<OnResolvedFunc> onResolvedListeners;
    std::vector<OnRejectedFunc> onRejectedListeners;

    State() : mutex(), result(std::monostate()), onResolvedListeners(), onRejectedListeners() {}
  };

  explicit Promise() : _state(std::make_shared<State>()) {}

public:
  static Promise pending() {
    return Promise();
  }

  static Promise resolved(TResult result) {
    Promise promise = pending();
    promise.resolve(std::move(result));
    return promise;
  }

  static Promise rejected(TError error) {
    Promise promise = pending();
    promise.reject(std::move(error));
    return promise;
  }

  static Promise async(std::function<TResult()> run) {
    Promise promise = pending();
    std::thread([promise, run = std::move(run)]() mutable {
      try {
        promise.resolve(run());
      } catch (...) {
        promise.reject(std::current_exception());
      }
    }).detach();
    return promise;
  }

  void resolve(TResult result) const {
    const auto state = _state;
    std::unique_lock<std::mutex> lock(state->mutex);
    if (!std::holds_alternative<std::monostate>(state->result)) {
      throw std::runtime_error("Promise<T> cannot be resolved or rejected twice!");
    }
    state->result = std::move(result);
    auto listeners = std::move(state->onResolvedListeners);
    state->onResolvedListeners.clear();
    state->onRejectedListeners.clear();
    const TResult& resolved = std::get<TResult>(state->result);
    lock.unlock();
    for (const auto& listener : listeners) {
      listener(resolved);
    }
  }

  void reject(TError error) const {
    if (error == nullptr) {
      throw std::runtime_error("Cannot reject Promise<T> with a null exception_ptr!");
    }
    const auto state = _state;
    std::unique_lock<std::mutex> lock(state->mutex);
    if (!std::holds_alternative<std::monostate>(state->result)) {
      throw std::runtime_error("Promise<T> cannot be resolved or rejected twice!");
    }
    state->result = error;
    auto listeners = std::move(state->onRejectedListeners);
    state->onResolvedListeners.clear();
    state->onRejectedListeners.clear();
    const TError& rejected = std::get<TError>(state->result);
    lock.unlock();
    for (const auto& listener : listeners) {
      listener(rejected);
    }
  }

  void addOnResolvedListener(OnResolvedFunc onResolved) const {
    std::unique_lock<std::mutex> lock(_state->mutex);
    if (std::holds_alternative<std::monostate>(_state->result)) {
      _state->onResolvedListeners.push_back(std::move(onResolved));
      return;
    }
    if (std::holds_alternative<TResult>(_state->result)) {
      const auto state = _state;
      const TResult& result = std::get<TResult>(state->result);
      lock.unlock();
      onResolved(result);
    }
  }

  void addOnRejectedListener(OnRejectedFunc onRejected) const {
    std::unique_lock<std::mutex> lock(_state->mutex);
    if (std::holds_alternative<std::monostate>(_state->result)) {
      _state->onRejectedListeners.push_back(std::move(onRejected));
      return;
    }
    if (std::holds_alternative<TError>(_state->result)) {
      const auto state = _state;
      const TError& error = std::get<TError>(state->result);
      lock.unlock();
      onRejected(error);
    }
  }

  bool isPending() const {
    std::unique_lock<std::mutex> lock(_state->mutex);
    return std::holds_alternative<std::monostate>(_state->result);
  }

  const TResult* getResultOrNull() const {
    std::unique_lock<std::mutex> lock(_state->mutex);
    return std::get_if<TResult>(&_state->result);
  }

  const TError* getErrorOrNull() const {
    std::unique_lock<std::mutex> lock(_state->mutex);
    return std::get_if<TError>(&_state->result);
  }

  std::future<TResult> await() const {
    auto shared = std::make_shared<std::promise<TResult>>();
    std::future<TResult> future = shared->get_future();
    addOnResolvedListener([shared](const TResult& result) { shared->set_value(result); });
    addOnRejectedListener([shared](const TError& error) { shared->set_exception(error); });
    return future;
  }

private:
  std::shared_ptr<State> _state;
};

template <>
class Promise<void> final {
public:
  using T = void;
  using TError = std::exception_ptr;
  using OnResolvedFunc = std::function<void()>;
  using OnRejectedFunc = std::function<void(const TError&)>;

private:
  struct State {
    std::mutex mutex;
    bool resolved = false;
    TError error;
    std::vector<OnResolvedFunc> onResolvedListeners;
    std::vector<OnRejectedFunc> onRejectedListeners;

    State() : mutex(), resolved(false), error(), onResolvedListeners(), onRejectedListeners() {}
  };

  Promise() : _state(std::make_shared<State>()) {}

public:
  static Promise pending() {
    return Promise();
  }

  static Promise resolved() {
    Promise promise = pending();
    promise.resolve();
    return promise;
  }

  static Promise rejected(TError error) {
    Promise promise = pending();
    promise.reject(std::move(error));
    return promise;
  }

  static Promise async(std::function<void()> run) {
    Promise promise = pending();
    std::thread([promise, run = std::move(run)]() mutable {
      try {
        run();
        promise.resolve();
      } catch (...) {
        promise.reject(std::current_exception());
      }
    }).detach();
    return promise;
  }

  void resolve() const {
    const auto state = _state;
    std::unique_lock<std::mutex> lock(state->mutex);
    if (state->resolved || state->error != nullptr) {
      throw std::runtime_error("Promise<void> cannot be resolved or rejected twice!");
    }
    state->resolved = true;
    auto listeners = std::move(state->onResolvedListeners);
    state->onResolvedListeners.clear();
    state->onRejectedListeners.clear();
    lock.unlock();
    for (const auto& listener : listeners) {
      listener();
    }
  }

  void reject(TError error) const {
    if (error == nullptr) {
      throw std::runtime_error("Cannot reject Promise<void> with a null exception_ptr!");
    }
    const auto state = _state;
    std::unique_lock<std::mutex> lock(state->mutex);
    if (state->resolved || state->error != nullptr) {
      throw std::runtime_error("Promise<void> cannot be resolved or rejected twice!");
    }
    state->error = error;
    auto listeners = std::move(state->onRejectedListeners);
    state->onResolvedListeners.clear();
    state->onRejectedListeners.clear();
    const TError& rejected = state->error;
    lock.unlock();
    for (const auto& listener : listeners) {
      listener(rejected);
    }
  }

  void addOnResolvedListener(OnResolvedFunc onResolved) const {
    std::unique_lock<std::mutex> lock(_state->mutex);
    if (_state->resolved) {
      lock.unlock();
      onResolved();
    } else if (_state->error == nullptr) {
      _state->onResolvedListeners.push_back(std::move(onResolved));
    }
  }

  void addOnRejectedListener(OnRejectedFunc onRejected) const {
    std::unique_lock<std::mutex> lock(_state->mutex);
    if (_state->error != nullptr) {
      const auto state = _state;
      TError error = state->error;
      lock.unlock();
      onRejected(error);
    } else if (!_state->resolved) {
      _state->onRejectedListeners.push_back(std::move(onRejected));
    }
  }

  bool isPending() const {
    std::unique_lock<std::mutex> lock(_state->mutex);
    return !_state->resolved && _state->error == nullptr;
  }

  bool isResolved() const {
    std::unique_lock<std::mutex> lock(_state->mutex);
    return _state->resolved;
  }

  const TError* getErrorOrNull() const {
    std::unique_lock<std::mutex> lock(_state->mutex);
    if (_state->error != nullptr) {
      return &_state->error;
    }
    return nullptr;
  }

  std::future<void> await() const {
    auto shared = std::make_shared<std::promise<void>>();
    std::future<void> future = shared->get_future();
    addOnResolvedListener([shared]() { shared->set_value(); });
    addOnRejectedListener([shared](const TError& error) { shared->set_exception(error); });
    return future;
  }

private:
  std::shared_ptr<State> _state;
};

template <typename Signature>
class Callback;

template <typename R, typename... Args>
class Callback<R(Args...)> final {
public:
  using AsyncResult = std::conditional_t<std::is_void_v<R>, void, R>;
  using CallResult = std::conditional_t<std::is_void_v<R>, void, Promise<R>>;

  Callback() : _function() {}
  explicit Callback(std::function<R(Args...)> function) : _function(std::move(function)) {}

  static Callback make(std::function<R(Args...)> function) {
    return Callback(std::move(function));
  }

  bool isValid() const {
    return static_cast<bool>(_function);
  }

  R callSync(Args... args) const {
    if (!_function) {
      throw std::runtime_error("Cannot call an empty Callback.");
    }
    if constexpr (std::is_void_v<R>) {
      _function(std::forward<Args>(args)...);
    } else {
      return _function(std::forward<Args>(args)...);
    }
  }

  void callAndForget(Args... args) const {
    if (!_function) {
      return;
    }
    try {
      callSync(std::forward<Args>(args)...);
    } catch (...) {
    }
  }

  Promise<AsyncResult> callAsync(Args... args) const {
    if constexpr (std::is_void_v<R>) {
      try {
        callSync(std::forward<Args>(args)...);
        return Promise<void>::resolved();
      } catch (...) {
        return Promise<void>::rejected(std::current_exception());
      }
    } else {
      try {
        return Promise<AsyncResult>::resolved(callSync(std::forward<Args>(args)...));
      } catch (...) {
        return Promise<AsyncResult>::rejected(std::current_exception());
      }
    }
  }

  CallResult operator()(Args... args) const {
    if constexpr (std::is_void_v<R>) {
      callAndForget(std::forward<Args>(args)...);
    } else {
      return callAsync(std::forward<Args>(args)...);
    }
  }

private:
  std::function<R(Args...)> _function;
};

template <typename Signature>
using InlineCallback = Callback<Signature>;

} // namespace margelo::nitro::harmony
#endif // NITRO_HARMONY_TYPES_HPP
`
}

/**
 * The Node-API helper header that is included by the generated Node-API glue
 * and by generated value-type converters.
 */
export function createNitroHarmonyRuntime(): string {
  return `#pragma once
#ifndef NITRO_HARMONY_RUNTIME_HPP
#define NITRO_HARMONY_RUNTIME_HPP

#include "napi/native_api.h"
#include "NitroHarmonyTypes.hpp"

#include <array>
#include <cstring>
#include <exception>
#include <functional>
#include <memory>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <string>
#include <tuple>
#include <unordered_map>
#include <utility>
#include <variant>
#include <vector>

namespace margelo::nitro::harmony {

inline void throwNapiError(napi_env env, const std::string& message) {
  napi_throw_error(env, nullptr, message.c_str());
}

inline std::runtime_error conversionError(const std::string& message) {
  return std::runtime_error(message);
}

inline napi_value undefinedToNapi(napi_env env) {
  napi_value result = nullptr;
  napi_get_undefined(env, &result);
  return result;
}

inline napi_value nullToNapi(napi_env env) {
  napi_value result = nullptr;
  napi_get_null(env, &result);
  return result;
}

inline bool isUndefinedOrNull(napi_env env, napi_value value) {
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, value, &type) != napi_ok) {
    return false;
  }
  return type == napi_undefined || type == napi_null;
}

inline void ensureObject(napi_env env, napi_value value, const char* name) {
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, value, &type) != napi_ok || type != napi_object) {
    throw conversionError(std::string("Expected ") + name + " to be an object.");
  }
}

inline napi_value getNapiProperty(napi_env env, napi_value object, const char* name) {
  napi_value result = nullptr;
  if (napi_get_named_property(env, object, name, &result) != napi_ok) {
    throw conversionError(std::string("Failed to read property ") + name + ".");
  }
  return result;
}

inline void setNapiProperty(napi_env env, napi_value object, const char* name, napi_value value) {
  if (napi_set_named_property(env, object, name, value) != napi_ok) {
    throw conversionError(std::string("Failed to write property ") + name + ".");
  }
}

inline std::string stringFromNapi(napi_env env, napi_value value) {
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, value, &type) != napi_ok || type != napi_string) {
    throw conversionError("Expected a string.");
  }
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) {
    throw conversionError("Expected a string.");
  }
  std::string buffer(length, '\\0');
  if (length > 0) {
    size_t copied = 0;
    if (napi_get_value_string_utf8(env, value, buffer.data(), buffer.size() + 1, &copied) != napi_ok) {
      throw conversionError("Failed to read string.");
    }
    buffer.resize(copied);
  }
  return buffer;
}

inline napi_value stringToNapi(napi_env env, const std::string& value) {
  napi_value result = nullptr;
  if (napi_create_string_utf8(env, value.c_str(), value.size(), &result) != napi_ok) {
    throw conversionError("Failed to create string.");
  }
  return result;
}

inline double numberFromNapi(napi_env env, napi_value value) {
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, value, &type) != napi_ok || type != napi_number) {
    throw conversionError("Expected a number.");
  }
  double result = 0;
  if (napi_get_value_double(env, value, &result) != napi_ok) {
    throw conversionError("Expected a number.");
  }
  return result;
}

inline napi_value numberToNapi(napi_env env, double value) {
  napi_value result = nullptr;
  if (napi_create_double(env, value, &result) != napi_ok) {
    throw conversionError("Failed to create number.");
  }
  return result;
}

inline bool booleanFromNapi(napi_env env, napi_value value) {
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, value, &type) != napi_ok || type != napi_boolean) {
    throw conversionError("Expected a boolean.");
  }
  bool result = false;
  if (napi_get_value_bool(env, value, &result) != napi_ok) {
    throw conversionError("Expected a boolean.");
  }
  return result;
}

inline napi_value booleanToNapi(napi_env env, bool value) {
  napi_value result = nullptr;
  if (napi_get_boolean(env, value, &result) != napi_ok) {
    throw conversionError("Failed to create boolean.");
  }
  return result;
}

inline int64_t int64FromNapi(napi_env env, napi_value value) {
  int64_t result = 0;
  bool lossless = false;
  if (napi_get_value_bigint_int64(env, value, &result, &lossless) == napi_ok) {
    return result;
  }
  return static_cast<int64_t>(numberFromNapi(env, value));
}

inline napi_value int64ToNapi(napi_env env, int64_t value) {
  napi_value result = nullptr;
  if (napi_create_bigint_int64(env, value, &result) != napi_ok) {
    return numberToNapi(env, static_cast<double>(value));
  }
  return result;
}

inline uint64_t uint64FromNapi(napi_env env, napi_value value) {
  uint64_t result = 0;
  bool lossless = false;
  if (napi_get_value_bigint_uint64(env, value, &result, &lossless) == napi_ok) {
    return result;
  }
  return static_cast<uint64_t>(numberFromNapi(env, value));
}

inline napi_value uint64ToNapi(napi_env env, uint64_t value) {
  napi_value result = nullptr;
  if (napi_create_bigint_uint64(env, value, &result) != napi_ok) {
    return numberToNapi(env, static_cast<double>(value));
  }
  return result;
}

inline napi_value jsonCall(napi_env env, const char* method, napi_value argument) {
  napi_value global = nullptr;
  napi_get_global(env, &global);
  napi_value json = getNapiProperty(env, global, "JSON");
  napi_value function = getNapiProperty(env, json, method);
  napi_value result = nullptr;
  if (napi_call_function(env, json, function, 1, &argument, &result) != napi_ok) {
    throw conversionError(std::string("JSON.") + method + " failed.");
  }
  return result;
}

inline std::string anyJsonFromNapi(napi_env env, napi_value value) {
  napi_value result = jsonCall(env, "stringify", value);
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, result, &type) != napi_ok || type != napi_string) {
    throw conversionError("Expected a JSON-serializable value.");
  }
  return stringFromNapi(env, result);
}

inline napi_value anyJsonToNapi(napi_env env, const std::string& value) {
  return jsonCall(env, "parse", stringToNapi(env, value));
}

inline ArrayBuffer arrayBufferFromNapi(napi_env env, napi_value value) {
  bool isArrayBuffer = false;
  napi_is_arraybuffer(env, value, &isArrayBuffer);
  if (!isArrayBuffer) {
    throw conversionError("Expected an ArrayBuffer.");
  }
  void* data = nullptr;
  size_t size = 0;
  if (napi_get_arraybuffer_info(env, value, &data, &size) != napi_ok) {
    throw conversionError("Expected an ArrayBuffer.");
  }
  return ArrayBuffer::copy(static_cast<const uint8_t*>(data), size);
}

inline napi_value arrayBufferToNapi(napi_env env, const ArrayBuffer& value) {
  void* data = nullptr;
  napi_value result = nullptr;
  if (napi_create_arraybuffer(env, value.size(), &data, &result) != napi_ok) {
    throw conversionError("Failed to create ArrayBuffer.");
  }
  if (value.size() > 0 && value.data() != nullptr) {
    std::memcpy(data, value.data(), value.size());
  }
  return result;
}

inline std::exception_ptr errorFromNapi(napi_env env, napi_value value) {
  std::string message;
  napi_valuetype type = napi_undefined;
  if (napi_typeof(env, value, &type) == napi_ok && type == napi_string) {
    message = stringFromNapi(env, value);
  } else if (type == napi_object) {
    napi_value messageValue = getNapiProperty(env, value, "message");
    napi_valuetype messageType = napi_undefined;
    if (napi_typeof(env, messageValue, &messageType) == napi_ok && messageType == napi_string) {
      message = stringFromNapi(env, messageValue);
    } else {
      message = anyJsonFromNapi(env, value);
    }
  } else {
    message = "Unknown transport error.";
  }
  return makeException(message);
}

inline napi_value errorToNapi(napi_env env, const std::exception_ptr& error) {
  std::string message = "Unknown error.";
  if (error != nullptr) {
    try {
      std::rethrow_exception(error);
    } catch (const std::exception& exception) {
      message = exception.what();
    } catch (...) {
      message = "Unknown native error.";
    }
  }
  napi_value messageValue = stringToNapi(env, message);
  napi_value errorObject = nullptr;
  if (napi_create_error(env, nullptr, messageValue, &errorObject) != napi_ok) {
    return messageValue;
  }
  return errorObject;
}

inline std::shared_ptr<HybridObject> unwrapHybridObject(napi_env env, napi_value value) {
  void* data = nullptr;
  napi_status status = napi_unwrap(env, value, &data);
  if (status != napi_ok || data == nullptr) {
    throw conversionError("Expected a Nitro HybridObject.");
  }
  auto* holder = static_cast<HybridObjectHolder*>(data);
  if (holder == nullptr) {
    throw conversionError("Expected a Nitro HybridObject.");
  }
  auto object = holder->get();
  if (object == nullptr) {
    throw conversionError("The Nitro HybridObject is null.");
  }
  return object;
}

template <typename T>
inline std::shared_ptr<T> unwrapHybrid(napi_env env, napi_value value) {
  auto object = unwrapHybridObject(env, value);
  auto typed = std::dynamic_pointer_cast<T>(object);
  if (typed == nullptr) {
    throw conversionError("The Nitro HybridObject has an unexpected type.");
  }
  return typed;
}

class JsThreadDispatcher final {
public:
  static std::shared_ptr<JsThreadDispatcher> create(napi_env env, const char* name) {
    auto dispatcher = std::shared_ptr<JsThreadDispatcher>(new JsThreadDispatcher());
    napi_value resourceName = nullptr;
    napi_create_string_utf8(env, name, NAPI_AUTO_LENGTH, &resourceName);
    napi_value noop = nullptr;
    napi_create_function(env, "nitroHarmonyTask", NAPI_AUTO_LENGTH, [](napi_env, napi_callback_info) -> napi_value {
      return nullptr;
    }, nullptr, &noop);
    napi_status status = napi_create_threadsafe_function(
        env, noop, nullptr, resourceName, 0, 1, nullptr, nullptr, nullptr, &JsThreadDispatcher::callJs, &dispatcher->_function);
    if (status != napi_ok) {
      return nullptr;
    }
    return dispatcher;
  }

  ~JsThreadDispatcher() {
    if (_function != nullptr) {
      napi_release_threadsafe_function(_function, napi_tsfn_release);
      _function = nullptr;
    }
  }

  JsThreadDispatcher(const JsThreadDispatcher&) = delete;
  JsThreadDispatcher& operator=(const JsThreadDispatcher&) = delete;

  void post(std::function<void(napi_env)> task) {
    if (_function == nullptr) {
      return;
    }
    auto* payload = new std::function<void(napi_env)>(std::move(task));
    if (napi_call_threadsafe_function(_function, payload, napi_tsfn_blocking) != napi_ok) {
      delete payload;
    }
  }

private:
  JsThreadDispatcher() : _function(nullptr) {}

  static void callJs(napi_env env, napi_value, void*, void* data) {
    std::unique_ptr<std::function<void(napi_env)>> task(static_cast<std::function<void(napi_env)>*>(data));
    if (env == nullptr || !task || !(*task)) {
      return;
    }
    try {
      (*task)(env);
    } catch (...) {
    }
  }

  napi_threadsafe_function _function;
};

class JsCallbackState final {
public:
  JsCallbackState(napi_env env, napi_value function) : _env(env), _reference(nullptr), _dispatcher(nullptr) {
    if (napi_create_reference(env, function, 1, &_reference) != napi_ok) {
      throw conversionError("Failed to retain callback function.");
    }
    _dispatcher = JsThreadDispatcher::create(env, "NitroHarmonyCallback");
  }

  napi_env env() const {
    return _env;
  }

  napi_value function(napi_env env) const {
    if (_reference == nullptr) {
      return nullptr;
    }
    napi_value result = nullptr;
    if (napi_get_reference_value(env, _reference, &result) != napi_ok) {
      return nullptr;
    }
    return result;
  }

  void post(std::function<void(napi_env)> task) {
    if (_dispatcher == nullptr) {
      throw conversionError("The ArkTS runtime is no longer available.");
    }
    _dispatcher->post(std::move(task));
  }

private:
  napi_env _env;
  napi_ref _reference;
  std::shared_ptr<JsThreadDispatcher> _dispatcher;
};

template <typename T>
struct NapiConverter;

template <>
struct NapiConverter<bool> {
  static bool fromNapi(napi_env env, napi_value value) {
    return booleanFromNapi(env, value);
  }
  static napi_value toNapi(napi_env env, bool value) {
    return booleanToNapi(env, value);
  }
};

template <>
struct NapiConverter<double> {
  static double fromNapi(napi_env env, napi_value value) {
    return numberFromNapi(env, value);
  }
  static napi_value toNapi(napi_env env, double value) {
    return numberToNapi(env, value);
  }
};

template <>
struct NapiConverter<int64_t> {
  static int64_t fromNapi(napi_env env, napi_value value) {
    return int64FromNapi(env, value);
  }
  static napi_value toNapi(napi_env env, int64_t value) {
    return int64ToNapi(env, value);
  }
};

template <>
struct NapiConverter<uint64_t> {
  static uint64_t fromNapi(napi_env env, napi_value value) {
    return uint64FromNapi(env, value);
  }
  static napi_value toNapi(napi_env env, uint64_t value) {
    return uint64ToNapi(env, value);
  }
};

template <>
struct NapiConverter<std::string> {
  static std::string fromNapi(napi_env env, napi_value value) {
    return stringFromNapi(env, value);
  }
  static napi_value toNapi(napi_env env, const std::string& value) {
    return stringToNapi(env, value);
  }
};

template <>
struct NapiConverter<NullType> {
  static NullType fromNapi(napi_env env, napi_value value) {
    napi_valuetype type = napi_undefined;
    if (napi_typeof(env, value, &type) != napi_ok || type != napi_null) {
      throw conversionError("Expected null.");
    }
    return NullType::null;
  }
  static napi_value toNapi(napi_env env, NullType) {
    return nullToNapi(env);
  }
};

template <>
struct NapiConverter<AnyJSON> {
  static AnyJSON fromNapi(napi_env env, napi_value value) {
    return AnyJSON{anyJsonFromNapi(env, value)};
  }
  static napi_value toNapi(napi_env env, const AnyJSON& value) {
    return anyJsonToNapi(env, value.stringRepresentation);
  }
};

template <>
struct NapiConverter<ArrayBuffer> {
  static ArrayBuffer fromNapi(napi_env env, napi_value value) {
    return arrayBufferFromNapi(env, value);
  }
  static napi_value toNapi(napi_env env, const ArrayBuffer& value) {
    return arrayBufferToNapi(env, value);
  }
};

template <>
struct NapiConverter<std::exception_ptr> {
  static std::exception_ptr fromNapi(napi_env env, napi_value value) {
    return errorFromNapi(env, value);
  }
  static napi_value toNapi(napi_env env, const std::exception_ptr& value) {
    return errorToNapi(env, value);
  }
};

template <typename T>
struct NapiConverter<std::optional<T>> {
  static std::optional<T> fromNapi(napi_env env, napi_value value) {
    if (isUndefinedOrNull(env, value)) {
      return std::nullopt;
    }
    return std::optional<T>(NapiConverter<T>::fromNapi(env, value));
  }
  static napi_value toNapi(napi_env env, const std::optional<T>& value) {
    if (!value.has_value()) {
      return undefinedToNapi(env);
    }
    return NapiConverter<T>::toNapi(env, *value);
  }
};

template <typename T>
struct NapiConverter<std::vector<T>> {
  static std::vector<T> fromNapi(napi_env env, napi_value value) {
    bool isArray = false;
    napi_is_array(env, value, &isArray);
    if (!isArray) {
      throw conversionError("Expected an array.");
    }
    uint32_t length = 0;
    napi_get_array_length(env, value, &length);
    std::vector<T> result;
    result.reserve(length);
    for (uint32_t i = 0; i < length; i++) {
      napi_value item = nullptr;
      napi_get_element(env, value, i, &item);
      result.push_back(NapiConverter<T>::fromNapi(env, item));
    }
    return result;
  }
  static napi_value toNapi(napi_env env, const std::vector<T>& values) {
    napi_value result = nullptr;
    napi_create_array_with_length(env, values.size(), &result);
    for (size_t i = 0; i < values.size(); i++) {
      napi_set_element(env, result, static_cast<uint32_t>(i), NapiConverter<T>::toNapi(env, values[i]));
    }
    return result;
  }
};

template <typename K, typename V>
struct NapiConverter<std::unordered_map<K, V>> {
  static std::unordered_map<K, V> fromNapi(napi_env env, napi_value value) {
    ensureObject(env, value, "a record");
    napi_value names = nullptr;
    if (napi_get_property_names(env, value, &names) != napi_ok) {
      throw conversionError("Failed to read record keys.");
    }
    uint32_t length = 0;
    napi_get_array_length(env, names, &length);
    std::unordered_map<K, V> result;
    for (uint32_t i = 0; i < length; i++) {
      napi_value keyValue = nullptr;
      napi_get_element(env, names, i, &keyValue);
      napi_value propValue = nullptr;
      if (napi_get_property(env, value, keyValue, &propValue) != napi_ok) {
        throw conversionError("Failed to read record entry.");
      }
      K key = NapiConverter<K>::fromNapi(env, keyValue);
      V entry = NapiConverter<V>::fromNapi(env, propValue);
      result.emplace(std::move(key), std::move(entry));
    }
    return result;
  }
  static napi_value toNapi(napi_env env, const std::unordered_map<K, V>& values) {
    napi_value result = nullptr;
    napi_create_object(env, &result);
    for (const auto& entry : values) {
      napi_value key = NapiConverter<K>::toNapi(env, entry.first);
      napi_value coercedKey = nullptr;
      if (napi_coerce_to_string(env, key, &coercedKey) != napi_ok) {
        throw conversionError("Failed to convert record key.");
      }
      napi_value propValue = NapiConverter<V>::toNapi(env, entry.second);
      if (napi_set_property(env, result, coercedKey, propValue) != napi_ok) {
        throw conversionError("Failed to write record entry.");
      }
    }
    return result;
  }
};

template <typename... Ts>
struct NapiConverter<std::tuple<Ts...>> {
private:
  template <size_t... Is>
  static std::tuple<Ts...> fromNapiImpl(napi_env env, napi_value value, std::index_sequence<Is...>) {
    return std::tuple<Ts...>{NapiConverter<Ts>::fromNapi(env, [&]() {
      napi_value item = nullptr;
      napi_get_element(env, value, static_cast<uint32_t>(Is), &item);
      return item;
    }())...};
  }

  template <size_t... Is>
  static napi_value toNapiImpl(napi_env env, const std::tuple<Ts...>& value, std::index_sequence<Is...>) {
    napi_value result = nullptr;
    napi_create_array_with_length(env, sizeof...(Ts), &result);
    (napi_set_element(env, result, static_cast<uint32_t>(Is), NapiConverter<Ts>::toNapi(env, std::get<Is>(value))), ...);
    return result;
  }

public:
  static std::tuple<Ts...> fromNapi(napi_env env, napi_value value) {
    bool isArray = false;
    napi_is_array(env, value, &isArray);
    if (!isArray) {
      throw conversionError("Expected a tuple (array).");
    }
    return fromNapiImpl(env, value, std::index_sequence_for<Ts...>{});
  }
  static napi_value toNapi(napi_env env, const std::tuple<Ts...>& value) {
    return toNapiImpl(env, value, std::index_sequence_for<Ts...>{});
  }
};

template <typename... Ts>
struct NapiConverter<std::variant<Ts...>> {
private:
  template <size_t Index = 0>
  static std::variant<Ts...> fromNapiImpl(napi_env env, napi_value value) {
    using T = std::variant_alternative_t<Index, std::variant<Ts...>>;
    if constexpr (Index + 1 == sizeof...(Ts)) {
      return std::variant<Ts...>(std::in_place_index<Index>, NapiConverter<T>::fromNapi(env, value));
    } else {
      try {
        return std::variant<Ts...>(std::in_place_index<Index>, NapiConverter<T>::fromNapi(env, value));
      } catch (...) {
        return fromNapiImpl<Index + 1>(env, value);
      }
    }
  }

public:
  static std::variant<Ts...> fromNapi(napi_env env, napi_value value) {
    return fromNapiImpl<0>(env, value);
  }
  static napi_value toNapi(napi_env env, const std::variant<Ts...>& value) {
    return std::visit(
        [env](const auto& item) -> napi_value {
          using T = std::decay_t<decltype(item)>;
          return NapiConverter<T>::toNapi(env, item);
        },
        value);
  }
};

template <typename T>
struct NapiConverter<std::shared_ptr<T>> {
  static std::shared_ptr<T> fromNapi(napi_env env, napi_value value) {
    return unwrapHybrid<T>(env, value);
  }
};

template <>
struct NapiConverter<std::shared_ptr<HybridObject>> {
  static std::shared_ptr<HybridObject> fromNapi(napi_env env, napi_value value) {
    return unwrapHybridObject(env, value);
  }
  static napi_value toNapi(napi_env env, const std::shared_ptr<HybridObject>&) {
    throw conversionError("AnyHybridObject cannot be passed back to ArkTS without a concrete HybridObject type.");
  }
};

template <typename R, typename... Args>
struct NapiConverter<Callback<R(Args...)>> {
private:
  template <typename... Types, size_t... Is>
  static std::tuple<Types...> convertCallbackArgs(napi_env env, napi_value* jsArgs, size_t argc, std::index_sequence<Is...>) {
    return std::tuple<Types...>(NapiConverter<Types>::fromNapi(
        env, static_cast<size_t>(Is) < argc ? jsArgs[Is] : undefinedToNapi(env))...);
  }

public:
  static Callback<R(Args...)> fromNapi(napi_env env, napi_value value) {
    napi_valuetype type = napi_undefined;
    if (napi_typeof(env, value, &type) != napi_ok || type != napi_function) {
      throw conversionError("Expected a function.");
    }
    auto state = std::make_shared<JsCallbackState>(env, value);
    return Callback<R(Args...)>::make([state](Args... args) -> R {
      if constexpr (std::is_void_v<R>) {
        auto captured = std::make_shared<std::tuple<std::decay_t<Args>...>>(std::forward<Args>(args)...);
        state->post([state, captured](napi_env jsEnv) {
          napi_value function = state->function(jsEnv);
          if (function == nullptr) {
            return;
          }
          napi_value jsArgs[(sizeof...(Args) == 0 ? 1 : sizeof...(Args))] = {};
          size_t index = 0;
          std::apply(
              [&](const auto&... values) {
                ((jsArgs[index++] = NapiConverter<std::decay_t<decltype(values)>>::toNapi(jsEnv, values)), ...);
              },
              *captured);
          napi_value result = nullptr;
          napi_call_function(jsEnv, nullptr, function, sizeof...(Args), sizeof...(Args) == 0 ? nullptr : jsArgs, &result);
        });
      } else {
        napi_env jsEnv = state->env();
        napi_value function = state->function(jsEnv);
        if (function == nullptr) {
          throw conversionError("The JavaScript callback is no longer available.");
        }
        std::tuple<std::decay_t<Args>...> captured(std::forward<Args>(args)...);
        napi_value jsArgs[(sizeof...(Args) == 0 ? 1 : sizeof...(Args))] = {};
        size_t index = 0;
        std::apply(
            [&](const auto&... values) {
              ((jsArgs[index++] = NapiConverter<std::decay_t<decltype(values)>>::toNapi(jsEnv, values)), ...);
            },
            captured);
        napi_value result = nullptr;
        napi_status status = napi_call_function(jsEnv, nullptr, function, sizeof...(Args), sizeof...(Args) == 0 ? nullptr : jsArgs, &result);
        if (status != napi_ok) {
          throw conversionError("Calling the JavaScript callback failed.");
        }
        return NapiConverter<R>::fromNapi(jsEnv, result);
      }
    });
  }

  static napi_value toNapi(napi_env env, const Callback<R(Args...)>& callback) {
    auto* holder = new Callback<R(Args...)>(callback);
    napi_value function = nullptr;
    napi_status status = napi_create_function(
        env,
        "nitroHarmonyCallback",
        NAPI_AUTO_LENGTH,
        [](napi_env jsEnv, napi_callback_info info) -> napi_value {
          size_t argc = sizeof...(Args);
          napi_value jsArgs[(sizeof...(Args) == 0 ? 1 : sizeof...(Args))] = {};
          void* data = nullptr;
          if (napi_get_cb_info(jsEnv, info, &argc, jsArgs, nullptr, &data) != napi_ok || data == nullptr) {
            throwNapiError(jsEnv, "Failed to read callback arguments.");
            return nullptr;
          }
          auto* target = static_cast<Callback<R(Args...)>*>(data);
          try {
            auto converted = convertCallbackArgs<std::decay_t<Args>...>(
                jsEnv, jsArgs, argc, std::index_sequence_for<Args...>{});
            if constexpr (std::is_void_v<R>) {
              std::apply([target](auto&&... values) { target->callSync(std::forward<decltype(values)>(values)...); }, std::move(converted));
              return undefinedToNapi(jsEnv);
            } else {
              auto result = std::apply(
                  [target](auto&&... values) { return target->callSync(std::forward<decltype(values)>(values)...); },
                  std::move(converted));
              return NapiConverter<R>::toNapi(jsEnv, result);
            }
          } catch (const std::exception& exception) {
            throwNapiError(jsEnv, exception.what());
            return nullptr;
          }
        },
        holder,
        &function);
    if (status != napi_ok) {
      delete holder;
      throw conversionError("Failed to create callback function.");
    }
    napi_add_finalizer(env, function, holder, [](napi_env, void* data, void*) {
      delete static_cast<Callback<R(Args...)>*>(data);
    }, nullptr, nullptr);
    return function;
  }
};

template <>
struct NapiConverter<Promise<void>> {
  static Promise<void> fromNapi(napi_env env, napi_value value) {
    auto promise = Promise<void>::pending();
    napi_value thenFunction = nullptr;
    if (napi_get_named_property(env, value, "then", &thenFunction) != napi_ok) {
      throw conversionError("Expected a Promise.");
    }
    struct Bridge {
      explicit Bridge(Promise<void> value) : promise(std::move(value)) {}
      Promise<void> promise;
    };
    struct Box {
      std::shared_ptr<Bridge> bridge;
      bool reject;
    };
    auto bridge = std::make_shared<Bridge>(promise);
    auto makeCallback = [&](bool reject) -> napi_value {
      auto* box = new Box{bridge, reject};
      napi_value callback = nullptr;
      napi_status status = napi_create_function(
          env,
          reject ? "catch" : "then",
          NAPI_AUTO_LENGTH,
          [](napi_env jsEnv, napi_callback_info info) -> napi_value {
            void* data = nullptr;
            size_t argc = 1;
            napi_value args[1] = {};
            napi_get_cb_info(jsEnv, info, &argc, args, nullptr, &data);
            if (data == nullptr) {
              return nullptr;
            }
            auto* box = static_cast<Box*>(data);
            napi_value arg = argc > 0 ? args[0] : undefinedToNapi(jsEnv);
            if (box->reject) {
              try {
                box->bridge->promise.reject(errorFromNapi(jsEnv, arg));
              } catch (...) {
              }
            } else {
              try {
                box->bridge->promise.resolve();
              } catch (...) {
              }
            }
            return undefinedToNapi(jsEnv);
          },
          box,
          &callback);
      if (status != napi_ok) {
        delete box;
        throw conversionError("Failed to create Promise callback.");
      }
      napi_add_finalizer(env, callback, box, [](napi_env, void* data, void*) {
        delete static_cast<Box*>(data);
      }, nullptr, nullptr);
      return callback;
    };
    napi_value callbacks[2] = {makeCallback(false), makeCallback(true)};
    napi_value result = nullptr;
    if (napi_call_function(env, value, thenFunction, 2, callbacks, &result) != napi_ok) {
      throw conversionError("Failed to attach Promise listeners.");
    }
    return promise;
  }

  static napi_value toNapi(napi_env env, const Promise<void>& promise) {
    napi_deferred deferred = nullptr;
    napi_value result = nullptr;
    if (napi_create_promise(env, &deferred, &result) != napi_ok) {
      throw conversionError("Failed to create Promise.");
    }
    struct State {
      napi_deferred deferred;
      std::shared_ptr<JsThreadDispatcher> dispatcher;
    };
    auto state = std::make_shared<State>();
    state->deferred = deferred;
    state->dispatcher = JsThreadDispatcher::create(env, "NitroHarmonyPromise");
    promise.addOnResolvedListener([state]() {
      state->dispatcher->post([state](napi_env jsEnv) {
        napi_resolve_deferred(jsEnv, state->deferred, undefinedToNapi(jsEnv));
      });
    });
    promise.addOnRejectedListener([state](const std::exception_ptr& error) {
      state->dispatcher->post([state, error](napi_env jsEnv) {
        napi_reject_deferred(jsEnv, state->deferred, errorToNapi(jsEnv, error));
      });
    });
    return result;
  }
};

template <typename T>
struct NapiConverter<Promise<T>> {
  static Promise<T> fromNapi(napi_env env, napi_value value) {
    auto promise = Promise<T>::pending();
    napi_value thenFunction = nullptr;
    if (napi_get_named_property(env, value, "then", &thenFunction) != napi_ok) {
      throw conversionError("Expected a Promise.");
    }
    struct Bridge {
      explicit Bridge(Promise<T> value) : promise(std::move(value)) {}
      Promise<T> promise;
    };
    struct Box {
      std::shared_ptr<Bridge> bridge;
      bool reject;
    };
    auto bridge = std::make_shared<Bridge>(promise);
    auto makeCallback = [&](bool reject) -> napi_value {
      auto* box = new Box{bridge, reject};
      napi_value callback = nullptr;
      napi_status status = napi_create_function(
          env,
          reject ? "catch" : "then",
          NAPI_AUTO_LENGTH,
          [](napi_env jsEnv, napi_callback_info info) -> napi_value {
            void* data = nullptr;
            size_t argc = 1;
            napi_value args[1] = {};
            napi_get_cb_info(jsEnv, info, &argc, args, nullptr, &data);
            if (data == nullptr) {
              return nullptr;
            }
            auto* box = static_cast<Box*>(data);
            napi_value arg = argc > 0 ? args[0] : undefinedToNapi(jsEnv);
            if (box->reject) {
              try {
                box->bridge->promise.reject(errorFromNapi(jsEnv, arg));
              } catch (...) {
              }
            } else {
              try {
                box->bridge->promise.resolve(NapiConverter<T>::fromNapi(jsEnv, arg));
              } catch (...) {
                try {
                  box->bridge->promise.reject(std::current_exception());
                } catch (...) {
                }
              }
            }
            return undefinedToNapi(jsEnv);
          },
          box,
          &callback);
      if (status != napi_ok) {
        delete box;
        throw conversionError("Failed to create Promise callback.");
      }
      napi_add_finalizer(env, callback, box, [](napi_env, void* data, void*) {
        delete static_cast<Box*>(data);
      }, nullptr, nullptr);
      return callback;
    };
    napi_value callbacks[2] = {makeCallback(false), makeCallback(true)};
    napi_value result = nullptr;
    if (napi_call_function(env, value, thenFunction, 2, callbacks, &result) != napi_ok) {
      throw conversionError("Failed to attach Promise listeners.");
    }
    return promise;
  }

  static napi_value toNapi(napi_env env, const Promise<T>& promise) {
    napi_deferred deferred = nullptr;
    napi_value result = nullptr;
    if (napi_create_promise(env, &deferred, &result) != napi_ok) {
      throw conversionError("Failed to create Promise.");
    }
    struct State {
      napi_deferred deferred;
      std::shared_ptr<JsThreadDispatcher> dispatcher;
    };
    auto state = std::make_shared<State>();
    state->deferred = deferred;
    state->dispatcher = JsThreadDispatcher::create(env, "NitroHarmonyPromise");
    promise.addOnResolvedListener([state](const T& value) {
      T copy = value;
      state->dispatcher->post([state, copy = std::move(copy)](napi_env jsEnv) mutable {
        try {
          napi_resolve_deferred(jsEnv, state->deferred, NapiConverter<T>::toNapi(jsEnv, copy));
        } catch (...) {
          napi_reject_deferred(jsEnv, state->deferred, errorToNapi(jsEnv, std::current_exception()));
        }
      });
    });
    promise.addOnRejectedListener([state](const std::exception_ptr& error) {
      state->dispatcher->post([state, error](napi_env jsEnv) {
        napi_reject_deferred(jsEnv, state->deferred, errorToNapi(jsEnv, error));
      });
    });
    return result;
  }
};

} // namespace margelo::nitro::harmony
#endif // NITRO_HARMONY_RUNTIME_HPP
`
}
