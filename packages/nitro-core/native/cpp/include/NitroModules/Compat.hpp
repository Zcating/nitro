//
//  Compat.hpp
//  NitroModules
//
//  Compatibility shims for C++20 standard library features that are missing
//  from some toolchains, such as the OpenHarmony libc++ 15 SDK.
//
//  TODO: Remove these shims once the supported OpenHarmony SDK ships libc++ 16
//  or otherwise provides these features. Tracking issue:
//  https://github.com/Zcating/nitro/issues/2
//

#pragma once

#include <cstddef>
#include <memory>
#include <new>
#include <type_traits>

// `std::make_unique_for_overwrite` is missing from OpenHarmony's libc++ 15
// even in C++20 mode.
#if __cplusplus >= 202002L && !defined(__cpp_lib_smart_ptr_for_overwrite)
namespace std {

template <typename T>
unique_ptr<T> make_unique_for_overwrite() {
  return unique_ptr<T>(new T);
}

template <typename T>
unique_ptr<T> make_unique_for_overwrite(size_t size) {
  return unique_ptr<T>(new remove_extent_t<T>[size]);
}

} // namespace std
#define __cpp_lib_smart_ptr_for_overwrite 202002L
#endif

// libc++ 15 ships the `<ranges>` vocabulary without these range algorithms.
#if __cplusplus >= 202002L && defined(_LIBCPP_VERSION) && _LIBCPP_VERSION < 160000
#include <algorithm>
#include <functional>
#include <iterator>
#include <ranges>
#include <utility>

namespace std::ranges {

template <typename Range, typename Predicate>
auto find_if(Range&& range, Predicate&& predicate) {
  using std::begin;
  using std::end;
  return std::find_if(begin(range), end(range), std::forward<Predicate>(predicate));
}

template <typename Range, typename Predicate>
bool any_of(Range&& range, Predicate&& predicate) {
  using std::begin;
  using std::end;
  return std::any_of(begin(range), end(range), std::forward<Predicate>(predicate));
}

template <typename Range, typename Predicate>
bool all_of(Range&& range, Predicate&& predicate) {
  using std::begin;
  using std::end;
  return std::all_of(begin(range), end(range), std::forward<Predicate>(predicate));
}

template <typename Range, typename Predicate>
auto find_if_not(Range&& range, Predicate&& predicate) {
  using std::begin;
  using std::end;
  return std::find_if_not(begin(range), end(range), std::forward<Predicate>(predicate));
}

template <typename Range, typename Value, typename Compare = std::less<>, typename Projection = std::identity>
auto lower_bound(Range&& range, const Value& value, Compare compare = {}, Projection projection = {}) {
  using std::begin;
  using std::end;
  auto first = begin(range);
  auto last = end(range);
  while (first != last) {
    auto middle = first + (last - first) / 2;
    if (compare(projection(*middle), value)) {
      first = middle + 1;
    } else {
      last = middle;
    }
  }
  return first;
}

template <typename Range, typename T>
void replace(Range&& range, const T& oldValue, const T& newValue) {
  using std::begin;
  using std::end;
  std::replace(begin(range), end(range), oldValue, newValue);
}

template <typename Range, typename Compare>
void stable_sort(Range&& range, Compare&& compare) {
  using std::begin;
  using std::end;
  std::stable_sort(begin(range), end(range), std::forward<Compare>(compare));
}

} // namespace std::ranges
#endif
