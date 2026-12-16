import type { SourceFile, SourceImport } from '../SourceFile.js'
import type { HybridObjectSpec } from '../HybridObjectSpec.js'
import type { Method } from '../Method.js'
import type { Parameter } from '../Parameter.js'
import type { Property } from '../Property.js'
import type { StaticMethod } from '../StaticMethod.js'
import type { StaticProperty } from '../StaticProperty.js'
import { createFileMetadataString } from '../helpers.js'
import { getHybridObjectName } from '../getHybridObjectName.js'
import { getImportCode } from '../getImportCode.js'
import {
  collectHarmonyReferencedTypes,
  getArkTsType,
  getEffectiveMembers,
  getHarmonyConvertersHeaderName,
  getHarmonyNamespace,
  getHarmonyNativeDtsType,
  getHarmonyValueHeaderName,
  getHarmonyCppArgumentValueType,
  getHarmonyCppParameterDeclaration,
  getHarmonyCppType,
  getHarmonyCppValueType,
  unwrapType,
  type ArkTsImportContext,
} from './HarmonyTypes.js'
import { OptionalType } from '../types/OptionalType.js'
import { HybridObjectType } from '../types/HybridObjectType.js'
import { ArrayType } from '../types/ArrayType.js'
import { CallbackType } from '../types/CallbackType.js'
import { PromiseType } from '../types/PromiseType.js'
import { VariantType } from '../types/VariantType.js'
import { StructType } from '../types/StructType.js'
import { EnumType } from '../types/EnumType.js'
import { RecordType } from '../types/RecordType.js'
import { ArrayBufferType } from '../types/ArrayBufferType.js'
import { ErrorType } from '../types/ErrorType.js'
import { TupleType } from '../types/TupleType.js'
import { quoteArkTsTypeIfNeeded } from './HarmonyTypes.js'
import type { Type } from '../types/Type.js'
import type { NitroConfig } from '../../config/NitroConfig.js'

function indentBlock(block: string, indentation: string): string {
  return block
    .split('\n')
    .map((line) => (line.length > 0 ? `${indentation}${line}` : line))
    .join('\n')
}

function getSpecClassName(spec: HybridObjectSpec): string {
  return getHybridObjectName(spec.name).HybridTSpec
}

function getFullyQualifiedSpecClassName(spec: HybridObjectSpec): string {
  return `::${getHarmonyNamespace(spec.config)}::${getSpecClassName(spec)}`
}

interface CppImplementation {
  className: string
  namespace: string[]
  include: SourceImport
}

function getCppImplementation(spec: HybridObjectSpec): CppImplementation | undefined {
  const implementation = spec.implementation
  if (implementation == null) return undefined
  if (!('include' in implementation) || !('namespace' in implementation)) {
    throw new Error(`${spec.name}: A HarmonyOS implementation must be implemented in C++.`)
  }
  return implementation
}

function getImplementationClassName(spec: HybridObjectSpec): string | undefined {
  const implementation = getCppImplementation(spec)
  if (implementation == null) return undefined
  return `::${[...implementation.namespace, implementation.className].join('::')}`
}

function createHarmonySpecHeader(spec: HybridObjectSpec): SourceFile {
  if (spec.baseTypes.length > 1) {
    throw new Error(`${spec.name} cannot extend multiple HybridObjects. Use a single base class.`)
  }
  const name = getHybridObjectName(spec.name)
  const namespace = getHarmonyNamespace(spec.config)
  const referenced = collectHarmonyReferencedTypes([spec], spec.config, 'own')

  const includes = [
    '#include "NitroHarmonyTypes.hpp"',
    `#include "${getHarmonyValueHeaderName(spec.config)}"`,
    '#include <NitroModules/HybridClass.hpp>',
    '#include <NitroModules/HybridObject.hpp>',
    ...spec.baseTypes.map((base) => `#include "${getHybridObjectName(base.name).HybridTSpec}.hpp"`),
    ...referenced.externalConfigs.map((config) => `#include "${getHarmonyValueHeaderName(config)}"`),
  ]
  const uniqueIncludes = [...new Set(includes)]

  const forwardDeclarations = [
    ...new Set(
      referenced.hybridObjects.map(
        (type) => `${getHarmonyNamespace(type.sourceConfig)}::${getHybridObjectName(type.hybridObjectName).HybridTSpec}`
      )
    ),
  ].map((qualifiedName) => {
    const lastSeparator = qualifiedName.lastIndexOf('::')
    const container = qualifiedName.slice(0, lastSeparator)
    const className = qualifiedName.slice(lastSeparator + 2)
    return `namespace ${container} { class ${className}; }`
  })

  const properties = spec.properties.map((property) => {
    const returnType = getHarmonyCppType(property.type, spec.config, 'return')
    const lines = [`virtual ${returnType} ${property.getGetterName('other')}() = 0;`]
    if (!property.isReadonly) {
      const parameterType = getHarmonyCppType(property.type, spec.config, 'parameter')
      lines.push(`virtual void ${property.getSetterName('other')}(${parameterType} ${property.name}) = 0;`)
    }
    return lines.join('\n')
  })
  const methods = spec.methods.map((method) => {
    const returnType = getHarmonyCppType(method.returnType, spec.config, 'return')
    const parameters = method.parameters.map((parameter) => getHarmonyCppParameterDeclaration(parameter.type, spec.config))
    return `virtual ${returnType} ${method.name}(${parameters.join(', ')}) = 0;`
  })

  const baseSpec = spec.baseTypes[0]
  const baseClass =
    baseSpec == null
      ? '::margelo::nitro::HybridObject::Class'
      : `::${getHarmonyNamespace(baseSpec.config)}::${getHybridObjectName(baseSpec.name).HybridTSpec}::Class`
  const baseClasses = [
    'public virtual ::margelo::nitro::HybridObject',
    ...spec.baseTypes.map((base) => `public virtual ::${getHarmonyNamespace(base.config)}::${getHybridObjectName(base.name).HybridTSpec}`),
  ]

  const content = `
${createFileMetadataString(`${name.HybridTSpec}.hpp`)}

#pragma once

${uniqueIncludes.join('\n')}

#include <cstdint>
#include <exception>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <tuple>
#include <unordered_map>
#include <variant>
#include <vector>

${forwardDeclarations.join('\n')}

namespace ${namespace} {

  /**
   * An abstract base class for \`${spec.name}\` on HarmonyOS.
   *
   * Inherit this class in C++ to implement \`${name.HybridT}\`. The spec derives from
   * Nitro core's \`HybridObject\`, and the generated Node-API glue exposes it to ArkTS.
   */
  class ${name.HybridTSpec} : ${baseClasses.join(', ')} {
  public:
    struct Class {
      using Base = ${baseClass};
      static constexpr const char* name = "${spec.name}";
      static const std::shared_ptr<const ::margelo::nitro::HybridClass>& get();
    };

  public:
    ${name.HybridTSpec}() = default;
    virtual ~${name.HybridTSpec}() = default;

    // Properties
${indentBlock(properties.join('\n'), '    ')}

    // Methods
${indentBlock(methods.join('\n'), '    ')}

  protected:
    const std::shared_ptr<const ::margelo::nitro::HybridClass>& getHybridClass() override {
      return Class::get();
    }
  };

} // namespace ${namespace}
`.trim()

  return {
    content,
    name: `${name.HybridTSpec}.hpp`,
    language: 'c++',
    platform: 'harmony',
    subdirectory: [],
  }
}

function createHarmonyClassAdapters(spec: HybridObjectSpec, helper: string): { definitions: string; registrations: string[] } {
  const namespace = getHarmonyNamespace(spec.config)
  const implementation = getImplementationClassName(spec)
  if (spec.implementation == null || implementation == null) {
    throw new Error(`${spec.name}: Constructors and static members require a concrete HarmonyOS implementation.`)
  }
  const adapters: string[] = []
  const registrations: string[] = []

  if (spec.constructor != null) {
    const parameters = spec.constructor.parameters
    const parameterDeclarations = parameters.map((parameter) => getHarmonyCppParameterDeclaration(parameter.type, spec.config))
    const names = parameters.map((parameter) => parameter.type.escapedName)
    const argumentTypes = names.map((name) => `decltype(${name})`)
    const constructibleArguments = [implementation, ...argumentTypes].join(', ')
    const forwardedArguments = names.map((name) => `std::forward<decltype(${name})>(${name})`).join(', ')
    const body = `
static_assert(std::is_constructible_v<${constructibleArguments}>,
              "${spec.name}: ${implementation} must implement the declared public constructor.");
return std::make_shared<${implementation}>(${forwardedArguments});
`.trim()
    adapters.push(
      `static std::shared_ptr<::${namespace}::${getHybridObjectName(spec.name).HybridTSpec}> constructor(${parameterDeclarations.join(', ')}) {
${indentBlock(body, '  ')}
}`
    )
    registrations.push(`clazz.registerHybridConstructor(&${helper}::constructor);`)
  }

  for (const method of spec.staticMethods) {
    const parameterDeclarations = method.parameters.map((parameter) => getHarmonyCppParameterDeclaration(parameter.type, spec.config))
    const names = method.parameters.map((parameter) => parameter.type.escapedName)
    const forwardedArguments = names.map((name) => `std::forward<decltype(${name})>(${name})`).join(', ')
    const returnType = getHarmonyCppType(method.returnType, spec.config, 'return')
    const call = `${implementation}::${method.name}(${forwardedArguments})`
    const body = unwrapType(method.returnType).kind === 'void' ? `${call};` : `return ${call};`
    adapters.push(`static ${returnType} ${method.name}(${parameterDeclarations.join(', ')}) {
${indentBlock(body, '  ')}
}`)
    registrations.push(`clazz.registerStaticHybridMethod("${method.name}", &${helper}::${method.name});`)
  }

  for (const property of spec.staticProperties) {
    const accessors = property.getStaticMethods()
    const accessorRefs: string[] = []
    for (const accessor of accessors) {
      const parameterDeclarations = accessor.parameters.map((parameter) => getHarmonyCppParameterDeclaration(parameter.type, spec.config))
      const names = accessor.parameters.map((parameter) => parameter.type.escapedName)
      const forwardedArguments = names.map((name) => `std::forward<decltype(${name})>(${name})`).join(', ')
      const returnType = getHarmonyCppType(accessor.returnType, spec.config, 'return')
      const call = `${implementation}::${accessor.name}(${forwardedArguments})`
      const body = unwrapType(accessor.returnType).kind === 'void' ? `${call};` : `return ${call};`
      adapters.push(`static ${returnType} ${accessor.name}(${parameterDeclarations.join(', ')}) {
${indentBlock(body, '  ')}
}`)
      accessorRefs.push(`&${helper}::${accessor.name}`)
    }
    registrations.push(`clazz.registerStaticHybridProperty("${property.name}", ${accessorRefs.join(', ')});`)
  }

  const definitions = `
namespace {
  struct ${helper} final {
${indentBlock(adapters.join('\n\n'), '    ')}
  };
}
`.trim()
  return { definitions, registrations }
}

function createHarmonySpecClassCpp(spec: HybridObjectSpec): SourceFile {
  const name = getHybridObjectName(spec.name)
  const namespace = getHarmonyNamespace(spec.config)
  const referenced = collectHarmonyReferencedTypes([spec], spec.config, 'effective')
  const ownNamespaceKey = spec.config.getCxxNamespace('c++')
  const referencedHybridIncludes = [
    ...new Set(
      referenced.hybridObjects
        .filter((type) => !(type.hybridObjectName === spec.name && type.sourceConfig.getCxxNamespace('c++') === ownNamespaceKey))
        .map((type) => `#include "${getHybridObjectName(type.hybridObjectName).HybridTSpec}.hpp"`)
    ),
  ]
  const registrations: string[] = []

  for (const property of spec.properties) {
    const getter = `&${name.HybridTSpec}::${property.getGetterName('other')}`
    if (property.isReadonly) {
      registrations.push(`clazz.registerHybridProperty("${property.name}", ${getter});`)
    } else {
      registrations.push(
        `clazz.registerHybridProperty("${property.name}", ${getter}, &${name.HybridTSpec}::${property.getSetterName('other')});`
      )
    }
  }
  for (const method of spec.methods) {
    registrations.push(`clazz.registerHybridMethod("${method.name}", &${name.HybridTSpec}::${method.name});`)
  }

  let bindingsDefinitions = ''
  let implementationInclude = ''
  if (spec.constructor != null || spec.staticMethods.length > 0 || spec.staticProperties.length > 0) {
    const implementation = getCppImplementation(spec)
    if (implementation == null) {
      throw new Error(`${spec.name}: Constructors and static members require a concrete HarmonyOS implementation.`)
    }
    implementationInclude = getImportCode(implementation.include, 'implementation')
    const helper = `${name.HybridTSpec}Bindings`
    const adapters = createHarmonyClassAdapters(spec, helper)
    bindingsDefinitions = adapters.definitions
    registrations.push(...adapters.registrations)
  }

  const content = `
${createFileMetadataString(`${name.HybridTSpec}Class.cpp`)}

#include "${name.HybridTSpec}.hpp"
${referencedHybridIncludes.join('\n')}
#include <NitroModules/HybridClass.hpp>
#include <NitroModules/HybridObject.hpp>
${implementationInclude}
#include <memory>
#include <type_traits>
#include <utility>

${bindingsDefinitions}

namespace ${namespace} {

  const std::shared_ptr<const ::margelo::nitro::HybridClass>& ${name.HybridTSpec}::Class::get() {
    static const auto hybridClass = ::margelo::nitro::HybridClass::create<Class>([](::margelo::nitro::HybridClass& clazz) {
${indentBlock(registrations.join('\n'), '      ')}
    });
    return hybridClass;
  }

} // namespace ${namespace}
`.trim()

  return {
    content,
    name: `${name.HybridTSpec}Class.cpp`,
    language: 'c++',
    platform: 'harmony',
    subdirectory: [],
  }
}

export interface StaticPropertyMetadata {
  property: StaticProperty
  index: number
  getterName: string
  setterName: string | undefined
  getterFunction: string
  setterFunction: string | undefined
}

export function getStaticPropertyMetadata(spec: HybridObjectSpec): StaticPropertyMetadata[] {
  return spec.staticProperties.map((property, index) => {
    const getterName = property.getGetterName('other')
    const setterName = property.isReadonly ? undefined : property.getSetterName('other')
    return {
      property,
      index,
      getterName,
      setterName,
      getterFunction: `static_${spec.name}_get_${property.name}`,
      setterFunction: setterName == null ? undefined : `static_${spec.name}_set_${property.name}`,
    }
  })
}

export function getStaticMethodFunctionName(spec: HybridObjectSpec, method: StaticMethod): string {
  return `static_${spec.name}_${method.name}`
}

function createHarmonyNapiHeader(spec: HybridObjectSpec): SourceFile {
  const name = getHybridObjectName(spec.name)
  const namespace = getHarmonyNamespace(spec.config)
  const staticMethods = spec.staticMethods.map(
    (method) => `  napi_value ${getStaticMethodFunctionName(spec, method)}(napi_env env, napi_callback_info info);`
  )
  const staticPropertyGetters = getStaticPropertyMetadata(spec).flatMap((metadata) => {
    const lines = [`  napi_value ${metadata.getterFunction}(napi_env env, napi_callback_info info);`]
    if (metadata.setterFunction != null) {
      lines.push(`  napi_value ${metadata.setterFunction}(napi_env env, napi_callback_info info);`)
    }
    return lines
  })

  const declarations = [
    `  napi_value wrap${name.HybridT}(napi_env env, const std::shared_ptr<${name.HybridTSpec}>& value);`,
    spec.constructor != null ? `  napi_value create${name.HybridT}(napi_env env, napi_callback_info info);` : undefined,
    ...staticMethods,
    ...staticPropertyGetters,
  ].filter((line): line is string => line != null)

  const content = `
${createFileMetadataString(`${name.HybridTSpec}NAPI.hpp`)}

#pragma once

#include "napi/native_api.h"
#include "${name.HybridTSpec}.hpp"
#include "NitroHarmony.hpp"

namespace ${namespace} {

${declarations.join('\n')}

} // namespace ${namespace}

namespace margelo::nitro::harmony {

  template <>
  struct NapiConverter<std::shared_ptr<::${namespace}::${name.HybridTSpec}>> {
    using T = std::shared_ptr<::${namespace}::${name.HybridTSpec}>;

    static T fromNapi(napi_env env, napi_value value) {
      return unwrapHybrid<::${namespace}::${name.HybridTSpec}>(env, value);
    }

    static napi_value toNapi(napi_env env, const T& value) {
      return ::${namespace}::wrap${name.HybridT}(env, value);
    }
  };

} // namespace margelo::nitro::harmony
`.trim()

  return {
    content,
    name: `${name.HybridTSpec}NAPI.hpp`,
    language: 'c++',
    platform: 'harmony',
    subdirectory: [],
  }
}

function createArgumentPreamble(parameters: Parameter[], config: NitroConfig): { lines: string; names: string[] } {
  const names: string[] = []
  const lines: string[] = []
  const count = parameters.length
  lines.push('napi_value undefined = undefinedToNapi(env);')
  lines.push(`size_t argc = ${count};`)
  lines.push(`napi_value args[${Math.max(count, 1)}] = { ${Array.from({ length: Math.max(count, 1) }, () => 'undefined').join(', ')} };`)
  lines.push('napi_value thisArg = nullptr;')
  lines.push('if (napi_get_cb_info(env, info, &argc, args, &thisArg, nullptr) != napi_ok) {')
  lines.push('  throw conversionError("Failed to read arguments.");')
  lines.push('}')
  parameters.forEach((parameter, index) => {
    const variable = `arg${index}`
    const type = getHarmonyCppArgumentValueType(parameter.type, config)
    lines.push(`napi_value value${index} = ${index} < argc ? args[${index}] : undefined;`)
    lines.push(`${type} ${variable} = NapiConverter<${type}>::fromNapi(env, value${index});`)
    names.push(variable)
  })
  return { lines: lines.join('\n'), names }
}

function callConversion(type: Type, config: NitroConfig, expression: string): string {
  const bare = getHarmonyCppValueType(type, config)
  return `NapiConverter<${bare}>::toNapi(env, ${expression})`
}

function createInstanceMethodCallback(spec: HybridObjectSpec, method: Method, index: number, specClass: string): string {
  const { lines: preamble, names } = createArgumentPreamble(method.parameters, spec.config)
  const call = `self->${method.name}(${names.join(', ')})`
  let callLines: string
  if (unwrapType(method.returnType).kind === 'void') {
    callLines = `${call};\nreturn undefinedToNapi(env);`
  } else {
    const returnType = getHarmonyCppValueType(method.returnType, spec.config)
    callLines = `${returnType} result = ${call};\nreturn ${callConversion(method.returnType, spec.config, 'result')};`
  }
  return `
napi_value callMethod_${index}(napi_env env, napi_callback_info info) {
  try {
    ${indentBlock(preamble, '    ')}
    auto self = unwrapHybrid<${specClass}>(env, thisArg);
    ${indentBlock(callLines, '    ')}
  } catch (const std::exception& exception) {
    throwNapiError(env, exception.what());
    return nullptr;
  } catch (...) {
    throwNapiError(env, "Unknown native error in ${spec.name}.${method.name}.");
    return nullptr;
  }
}
`.trim()
}

function createInstancePropertyCallbacks(
  spec: HybridObjectSpec,
  property: Property,
  index: number,
  specClass: string
): { getter: string; setter: string | undefined } {
  const getterName = property.getGetterName('other')
  const getterType = getHarmonyCppValueType(property.type, spec.config)
  const getter = `
napi_value getProperty_${index}(napi_env env, napi_callback_info info) {
  try {
    napi_value undefined = undefinedToNapi(env);
    size_t argc = 0;
    napi_value args[1] = { undefined };
    napi_value thisArg = nullptr;
    if (napi_get_cb_info(env, info, &argc, args, &thisArg, nullptr) != napi_ok) {
      throw conversionError("Failed to read arguments.");
    }
    auto self = unwrapHybrid<${specClass}>(env, thisArg);
    ${getterType} result = self->${getterName}();
    return ${callConversion(property.type, spec.config, 'result')};
  } catch (const std::exception& exception) {
    throwNapiError(env, exception.what());
    return nullptr;
  } catch (...) {
    throwNapiError(env, "Unknown native error reading ${spec.name}.${property.name}.");
    return nullptr;
  }
}
`.trim()

  if (property.isReadonly) {
    return { getter, setter: undefined }
  }
  const setterName = property.getSetterName('other')
  const parameterType = getHarmonyCppArgumentValueType(property.type, spec.config)
  const setter = `
napi_value setProperty_${index}(napi_env env, napi_callback_info info) {
  try {
    napi_value undefined = undefinedToNapi(env);
    size_t argc = 1;
    napi_value args[1] = { undefined };
    napi_value thisArg = nullptr;
    if (napi_get_cb_info(env, info, &argc, args, &thisArg, nullptr) != napi_ok) {
      throw conversionError("Failed to read arguments.");
    }
    auto self = unwrapHybrid<${specClass}>(env, thisArg);
    ${parameterType} value = NapiConverter<${parameterType}>::fromNapi(env, argc > 0 ? args[0] : undefined);
    self->${setterName}(value);
    return undefinedToNapi(env);
  } catch (const std::exception& exception) {
    throwNapiError(env, exception.what());
    return nullptr;
  } catch (...) {
    throwNapiError(env, "Unknown native error writing ${spec.name}.${property.name}.");
    return nullptr;
  }
}
`.trim()
  return { getter, setter }
}

function createStaticMethodCallback(spec: HybridObjectSpec, method: StaticMethod): string {
  const implementation = getImplementationClassName(spec)
  if (implementation == null) {
    throw new Error(`${spec.name}: Static methods require a concrete HarmonyOS implementation.`)
  }
  const { lines: preamble, names } = createArgumentPreamble(method.parameters, spec.config)
  const call = `${implementation}::${method.name}(${names.join(', ')})`
  let callLines: string
  if (unwrapType(method.returnType).kind === 'void') {
    callLines = `${call};\nreturn undefinedToNapi(env);`
  } else {
    const returnType = getHarmonyCppValueType(method.returnType, spec.config)
    callLines = `${returnType} result = ${call};\nreturn ${callConversion(method.returnType, spec.config, 'result')};`
  }
  return `
napi_value ${getStaticMethodFunctionName(spec, method)}(napi_env env, napi_callback_info info) {
  try {
    ${indentBlock(preamble, '    ')}
    ${indentBlock(callLines, '    ')}
  } catch (const std::exception& exception) {
    throwNapiError(env, exception.what());
    return nullptr;
  } catch (...) {
    throwNapiError(env, "Unknown native error in ${spec.name}.${method.name}.");
    return nullptr;
  }
}
`.trim()
}

function createStaticPropertyHelpers(
  spec: HybridObjectSpec,
  metadata: StaticPropertyMetadata
): { helperStructs: string; getter: string; setter: string | undefined } {
  const implementation = getImplementationClassName(spec)
  if (implementation == null) {
    throw new Error(`${spec.name}: Static properties require a concrete HarmonyOS implementation.`)
  }
  const propertyType = getHarmonyCppValueType(metadata.property.type, spec.config)
  const valueType = unwrapType(metadata.property.type)
  const getterBase = `StaticProperty${metadata.index}Getter`
  const setterBase = `StaticProperty${metadata.index}Setter`
  const helperLines: string[] = [
    'template <typename Impl, typename = void>',
    `struct ${getterBase} {`,
    `  static auto get() { return Impl::${metadata.property.name}; }`,
    '};',
    'template <typename Impl>',
    `struct ${getterBase}<Impl, std::void_t<decltype(Impl::${metadata.getterName}())>> {`,
    `  static auto get() { return Impl::${metadata.getterName}(); }`,
    '};',
  ]
  if (valueType instanceof EnumType && valueType.jsType === 'union') {
    helperLines.push(
      'template <typename RawType>',
      `${propertyType} staticProperty${metadata.index}FromRaw(const RawType& raw) {`,
      '  if constexpr (std::is_enum_v<RawType> || std::is_arithmetic_v<RawType>) {',
      `    return static_cast<${propertyType}>(raw);`,
      '  } else {',
      `    return ${valueType.enumName}FromString(std::string(raw));`,
      '  }',
      '}'
    )
  }
  if (metadata.setterName != null) {
    helperLines.push(
      'template <typename Impl, typename = void>',
      `struct ${setterBase} {`,
      `  static void set(const ${propertyType}& value) { Impl::${metadata.property.name} = value; }`,
      '};',
      'template <typename Impl>',
      `struct ${setterBase}<Impl, std::void_t<decltype(Impl::${metadata.setterName}(std::declval<${propertyType}>()))>> {`,
      `  static void set(const ${propertyType}& value) { Impl::${metadata.setterName}(value); }`,
      '};'
    )
  }
  let resultCode: string
  if (valueType instanceof EnumType) {
    if (valueType.jsType === 'union') {
      resultCode = `auto raw = ${getterBase}<${implementation}>::get();
    ${propertyType} result = staticProperty${metadata.index}FromRaw(raw);`
    } else {
      resultCode = `auto raw = ${getterBase}<${implementation}>::get();
    ${propertyType} result = static_cast<${propertyType}>(raw);`
    }
  } else {
    resultCode = `auto raw = ${getterBase}<${implementation}>::get();
    ${propertyType} result(raw);`
  }
  const getter = `
napi_value ${metadata.getterFunction}(napi_env env, napi_callback_info info) {
  try {
    ${indentBlock(resultCode, '    ')}
    return ${callConversion(metadata.property.type, spec.config, 'result')};
  } catch (const std::exception& exception) {
    throwNapiError(env, exception.what());
    return nullptr;
  } catch (...) {
    throwNapiError(env, "Unknown native error reading static property ${spec.name}.${metadata.property.name}.");
    return nullptr;
  }
}
`.trim()
  let setter: string | undefined
  if (metadata.setterName != null && metadata.setterFunction != null) {
    setter = `
napi_value ${metadata.setterFunction}(napi_env env, napi_callback_info info) {
  try {
    napi_value undefined = undefinedToNapi(env);
    size_t argc = 1;
    napi_value args[1] = { undefined };
    napi_value thisArg = nullptr;
    if (napi_get_cb_info(env, info, &argc, args, &thisArg, nullptr) != napi_ok) {
      throw conversionError("Failed to read arguments.");
    }
    ${propertyType} value = NapiConverter<${propertyType}>::fromNapi(env, argc > 0 ? args[0] : undefined);
    ${setterBase}<${implementation}>::set(value);
    return undefinedToNapi(env);
  } catch (const std::exception& exception) {
    throwNapiError(env, exception.what());
    return nullptr;
  } catch (...) {
    throwNapiError(env, "Unknown native error writing static property ${spec.name}.${metadata.property.name}.");
    return nullptr;
  }
}
`.trim()
  }
  return { helperStructs: helperLines.join('\n'), getter, setter }
}

function createHarmonyNapiCpp(spec: HybridObjectSpec): SourceFile {
  const name = getHybridObjectName(spec.name)
  const namespace = getHarmonyNamespace(spec.config)
  const specClass = getFullyQualifiedSpecClassName(spec)
  const members = getEffectiveMembers(spec)
  const referenced = collectHarmonyReferencedTypes([spec], spec.config, 'effective')

  const ownModuleKey = spec.config.getCxxNamespace('c++')
  const externalConverters = referenced.externalConfigs
    .filter((config) => config.getCxxNamespace('c++') !== ownModuleKey)
    .map((config) => `#include "${getHarmonyConvertersHeaderName(config)}"`)
  const hybridIncludes = referenced.hybridObjects
    .filter((type) => !(type.hybridObjectName === spec.name && type.sourceConfig.getCxxNamespace('c++') === ownModuleKey))
    .map((type) => `#include "${getHybridObjectName(type.hybridObjectName).HybridTSpec}NAPI.hpp"`)
  const implementation = getCppImplementation(spec)
  const implementationInclude = implementation == null ? undefined : getImportCode(implementation.include, 'implementation')

  const methodCallbacks = members.methods.map((method, index) => createInstanceMethodCallback(spec, method, index, specClass))
  const propertyCallbacks = members.properties.map((property, index) => createInstancePropertyCallbacks(spec, property, index, specClass))
  const descriptors: string[] = []
  members.methods.forEach((method, index) => {
    descriptors.push(`    { "${method.name}", nullptr, callMethod_${index}, nullptr, nullptr, nullptr, napi_default_method, nullptr },`)
  })
  members.properties.forEach((property, index) => {
    const setter = property.isReadonly ? 'nullptr' : `setProperty_${index}`
    descriptors.push(
      `    { "${property.name}", nullptr, nullptr, getProperty_${index}, ${setter}, nullptr, napi_default_jsproperty, nullptr },`
    )
  })

  const staticMetadata = getStaticPropertyMetadata(spec)
  const staticPropertyHelpers = staticMetadata.map((metadata) => createStaticPropertyHelpers(spec, metadata))
  const staticMethodCallbacks = spec.staticMethods.map((method) => createStaticMethodCallback(spec, method))

  let createFunction = ''
  if (spec.constructor != null) {
    const implementationClassName = getImplementationClassName(spec)
    if (implementationClassName == null) {
      throw new Error(`${spec.name}: A public constructor requires a concrete HarmonyOS implementation.`)
    }
    const { lines: preamble, names } = createArgumentPreamble(spec.constructor.parameters, spec.config)
    createFunction = `
napi_value create${name.HybridT}(napi_env env, napi_callback_info info) {
  try {
    ${indentBlock(preamble, '    ')}
    auto instance = std::make_shared<${implementationClassName}>(${names.join(', ')});
    return wrap${name.HybridT}(env, instance);
  } catch (const std::exception& exception) {
    throwNapiError(env, exception.what());
    return nullptr;
  } catch (...) {
    throwNapiError(env, "Unknown native error constructing ${spec.name}.");
    return nullptr;
  }
}
`.trim()
  }

  const definePropertiesCode =
    descriptors.length === 0
      ? ''
      : `  napi_property_descriptor properties[] = {
${descriptors.join('\n')}
  };
  if (napi_define_properties(env, result, sizeof(properties) / sizeof(properties[0]), properties) != napi_ok) {
    throw conversionError("Failed to define ${spec.name} properties.");
  }`

  const content = `
${createFileMetadataString(`${name.HybridTSpec}NAPI.cpp`)}

#include "${name.HybridTSpec}NAPI.hpp"
#include "NitroHarmony.hpp"
#include "${getHarmonyConvertersHeaderName(spec.config)}"
${externalConverters.join('\n')}
${hybridIncludes.join('\n')}
${implementationInclude ?? ''}

#include <memory>
#include <stdexcept>
#include <string_view>
#include <type_traits>
#include <utility>

namespace ${namespace} {

using namespace ::margelo::nitro::harmony;

namespace {

${propertyCallbacks.flatMap((pair) => [pair.getter, pair.setter].filter((code): code is string => code != null)).join('\n\n')}

${methodCallbacks.join('\n\n')}

${staticPropertyHelpers.map((helper) => helper.helperStructs).join('\n\n')}

} // namespace

napi_value wrap${name.HybridT}(napi_env env, const std::shared_ptr<${name.HybridTSpec}>& value) {
  if (value == nullptr) {
    throw conversionError("Cannot wrap a null ${spec.name} HybridObject.");
  }
  napi_value result = nullptr;
  if (napi_create_object(env, &result) != napi_ok) {
    throw conversionError("Failed to create ${spec.name} object.");
  }
${definePropertiesCode}
  setNapiProperty(env, result, "__nitroType", stringToNapi(env, "${spec.name}"));
  auto* holder = new HybridObjectHandle<${name.HybridTSpec}>(value);
  napi_status status = napi_wrap(env, result, holder, [](napi_env, void* data, void*) {
    delete static_cast<HybridObjectHandle<${name.HybridTSpec}>*>(data);
  }, nullptr, nullptr);
  if (status != napi_ok) {
    delete holder;
    throw conversionError("Failed to wrap ${spec.name} object.");
  }
  return result;
}

${createFunction}

${staticPropertyHelpers.map((helper) => helper.getter).join('\n\n')}

${staticPropertyHelpers
  .map((helper) => helper.setter)
  .filter((code): code is string => code != null)
  .join('\n\n')}

${staticMethodCallbacks.join('\n\n')}

} // namespace ${namespace}
`.trim()

  return {
    content,
    name: `${name.HybridTSpec}NAPI.cpp`,
    language: 'c++',
    platform: 'harmony',
    subdirectory: [],
  }
}

interface ArkTsImportCollector extends ArkTsImportContext {
  readonly imports: Map<string, Set<string>>
}

function createArkTsImports(spec: HybridObjectSpec, fileKind: 'types' | 'wrapper'): ArkTsImportCollector {
  const imports = new Map<string, Set<string>>()
  const currentClassName = fileKind === 'wrapper' ? getHybridObjectName(spec.name).HybridT : undefined
  return {
    config: spec.config,
    fileKind,
    currentClassName,
    imports,
    addImport(specifier: string, symbol: string): void {
      let symbols = imports.get(specifier)
      if (symbols == null) {
        symbols = new Set<string>()
        imports.set(specifier, symbols)
      }
      symbols.add(symbol)
    },
  }
}

function getWrapperClassForHybridType(type: HybridObjectType): string {
  return getHybridObjectName(type.hybridObjectName).HybridT
}

function getTypeKey(type: Type, config: NitroConfig): string {
  return getHarmonyCppValueType(type, config).replace(/[^A-Za-z0-9_]/g, '_')
}

function castToArkTs(expression: string, type: string): string {
  return `${expression} as ${quoteArkTsTypeIfNeeded(type)}`
}

class ArkTsConversionRegistry {
  readonly className: string
  readonly config: NitroConfig
  readonly imports: ArkTsImportCollector
  private readonly fromHelpers = new Map<string, string>()
  private readonly toHelpers = new Map<string, string>()
  private readonly helperBodies: string[] = []
  needsHybridTag = false

  constructor(className: string, config: NitroConfig, imports: ArkTsImportCollector) {
    this.className = className
    this.config = config
    this.imports = imports
  }

  private isNativeSame(type: Type): boolean {
    return getHarmonyNativeDtsType(type) === getArkTsType(type, this.imports)
  }

  private needsFromNative(type: Type): boolean {
    return !this.isNativeSame(type)
  }

  private needsToNative(type: Type): boolean {
    const actual = unwrapType(type)
    if (actual instanceof HybridObjectType) return true
    if (actual instanceof OptionalType) return this.needsToNative(actual.wrappingType)
    if (actual instanceof ArrayType) return this.needsToNative(actual.itemType)
    if (actual instanceof PromiseType) return this.needsToNative(actual.resultingType)
    if (actual instanceof VariantType) {
      const actuals = actual.variants.map((variant) => unwrapType(variant))
      if (actuals.some((variant) => variant instanceof HybridObjectType)) return true
      return actuals.some((variant) => this.needsToNative(variant))
    }
    if (actual instanceof CallbackType) {
      if (!this.isNativeSame(actual)) return true
      if (this.needsToNative(actual.returnType)) return true
      return actual.parameters.some((parameter) => this.needsToNative(parameter))
    }
    if (actual instanceof StructType) {
      return false
    }
    if (actual instanceof TupleType) {
      return actual.itemTypes.some((item) => this.needsToNative(item))
    }
    if (actual instanceof RecordType) {
      return this.needsToNative(actual.valueType)
    }
    return false
  }

  fromNative(type: Type, expression: string): string {
    if (!this.needsFromNative(type)) return expression
    const helper = this.ensureFromHelper(type)
    return `${this.className}.${helper}(${expression})`
  }

  toNative(type: Type, expression: string): string {
    if (!this.needsToNative(type)) return expression
    const helper = this.ensureToHelper(type)
    return `${this.className}.${helper}(${expression})`
  }

  private ensureFromHelper(type: Type): string {
    const key = getTypeKey(type, this.config)
    const existing = this.fromHelpers.get(key)
    if (existing != null) return existing
    const name = `__fromNative_${key}`
    this.fromHelpers.set(key, name)
    const dtsType = getHarmonyNativeDtsType(type)
    const arkTsType = getArkTsType(type, this.imports)
    const body = this.createFromBody(type, arkTsType)
    this.helperBodies.push(
      `private static ${name}(value: ${dtsType}): ${quoteArkTsTypeIfNeeded(arkTsType)} {\n${indentBlock(body, '  ')}\n}`
    )
    return name
  }

  private ensureToHelper(type: Type): string {
    const key = getTypeKey(type, this.config)
    const existing = this.toHelpers.get(key)
    if (existing != null) return existing
    const name = `__toNative_${key}`
    this.toHelpers.set(key, name)
    const dtsType = getHarmonyNativeDtsType(type)
    const arkTsType = getArkTsType(type, this.imports)
    const body = this.createToBody(type)
    this.helperBodies.push(
      `private static ${name}(value: ${quoteArkTsTypeIfNeeded(arkTsType)}): ${dtsType} {\n${indentBlock(body, '  ')}\n}`
    )
    return name
  }

  private createFromBody(type: Type, arkTsType: string): string {
    const actual = unwrapType(type)
    if (actual instanceof HybridObjectType) {
      return `return ${getWrapperClassForHybridType(actual)}.__wrap(value);`
    }
    if (actual instanceof OptionalType) {
      if (!this.needsFromNative(actual.wrappingType)) {
        return `return ${castToArkTs('value', arkTsType)};`
      }
      return `if (value === undefined) {\n  return undefined;\n}\nreturn ${this.fromNative(actual.wrappingType, 'value')};`
    }
    if (actual instanceof ArrayType) {
      const inner = actual.itemType
      if (!this.needsFromNative(inner)) {
        return `return ${castToArkTs('value', arkTsType)};`
      }
      const dtsInner = getHarmonyNativeDtsType(inner)
      const arkTsInner = getArkTsType(inner, this.imports)
      return `return value.map((item: ${quoteArkTsTypeIfNeeded(dtsInner)}): ${quoteArkTsTypeIfNeeded(arkTsInner)} => ${this.fromNative(inner, 'item')});`
    }
    if (actual instanceof PromiseType) {
      const inner = actual.resultingType
      if (!this.needsFromNative(inner)) {
        return `return ${castToArkTs('value', arkTsType)};`
      }
      const dtsInner = getHarmonyNativeDtsType(inner)
      const arkTsInner = getArkTsType(inner, this.imports)
      return `return value.then((result: ${quoteArkTsTypeIfNeeded(dtsInner)}): ${quoteArkTsTypeIfNeeded(arkTsInner)} => ${this.fromNative(inner, 'result')});`
    }
    if (actual instanceof CallbackType) {
      return this.createFromCallbackBody(actual)
    }
    if (actual instanceof VariantType) {
      return this.createFromVariantBody(actual)
    }
    if (actual instanceof RecordType) {
      if (!this.needsFromNative(actual.valueType)) {
        return `return ${castToArkTs('value', arkTsType)};`
      }
      const keyType = getArkTsType(actual.keyType, this.imports)
      const nativeKeyType = getHarmonyNativeDtsType(actual.keyType)
      const valueExpression = `value[key as ${quoteArkTsTypeIfNeeded(nativeKeyType)}]`
      return [
        `const result: ${arkTsType} = {};`,
        'for (const key of Object.keys(value)) {',
        `  result[key as ${quoteArkTsTypeIfNeeded(keyType)}] = ${this.fromNative(actual.valueType, valueExpression)};`,
        '}',
        'return result;',
      ].join('\n')
    }
    if (actual instanceof TupleType) {
      const items = actual.itemTypes.map((item, index) => this.fromNative(item, `value[${index}]`)).join(', ')
      return `return [${items}] as ${quoteArkTsTypeIfNeeded(arkTsType)};`
    }
    return `return ${castToArkTs('value', arkTsType)};`
  }

  private createToBody(type: Type): string {
    const actual = unwrapType(type)
    if (actual instanceof HybridObjectType) {
      return 'return value.__nitroNative();'
    }
    if (actual instanceof OptionalType) {
      if (!this.needsToNative(actual.wrappingType)) {
        return 'return value;'
      }
      return `if (value === undefined) {\n  return undefined;\n}\nreturn ${this.toNative(actual.wrappingType, 'value')};`
    }
    if (actual instanceof ArrayType) {
      const inner = actual.itemType
      if (!this.needsToNative(inner)) {
        return 'return value;'
      }
      const dtsInner = getHarmonyNativeDtsType(inner)
      const arkTsInner = getArkTsType(inner, this.imports)
      return `return value.map((item: ${quoteArkTsTypeIfNeeded(arkTsInner)}): ${quoteArkTsTypeIfNeeded(dtsInner)} => ${this.toNative(inner, 'item')});`
    }
    if (actual instanceof PromiseType) {
      const inner = actual.resultingType
      if (!this.needsToNative(inner)) {
        return 'return value;'
      }
      const dtsInner = getHarmonyNativeDtsType(inner)
      const arkTsInner = getArkTsType(inner, this.imports)
      return `return value.then((result: ${quoteArkTsTypeIfNeeded(arkTsInner)}): ${quoteArkTsTypeIfNeeded(dtsInner)} => ${this.toNative(inner, 'result')});`
    }
    if (actual instanceof CallbackType) {
      return this.createToCallbackBody(actual)
    }
    if (actual instanceof VariantType) {
      return this.createToVariantBody(actual)
    }
    if (actual instanceof RecordType) {
      if (!this.needsToNative(actual.valueType)) {
        return 'return value;'
      }
      const dtsType = getHarmonyNativeDtsType(actual)
      const keyType = getArkTsType(actual.keyType, this.imports)
      const nativeKeyType = getHarmonyNativeDtsType(actual.keyType)
      const valueExpression = `value[key as ${quoteArkTsTypeIfNeeded(keyType)}]`
      return [
        `const result: ${dtsType} = {};`,
        'for (const key of Object.keys(value)) {',
        `  result[key as ${quoteArkTsTypeIfNeeded(nativeKeyType)}] = ${this.toNative(actual.valueType, valueExpression)};`,
        '}',
        'return result;',
      ].join('\n')
    }
    if (actual instanceof TupleType) {
      const items = actual.itemTypes.map((item, index) => this.toNative(item, `value[${index}]`)).join(', ')
      return `return [${items}] as ${getHarmonyNativeDtsType(actual)};`
    }
    if (actual instanceof StructType) {
      return 'return value as Object;'
    }
    return 'return value;'
  }

  private createFromCallbackBody(callback: CallbackType): string {
    const parameters = callback.parameters.map((parameter) => `${parameter.name}: ${getArkTsType(parameter, this.imports)}`).join(', ')
    const nativeArguments = callback.parameters.map((parameter) => this.toNative(parameter, parameter.name)).join(', ')
    if (unwrapType(callback.returnType).kind === 'void') {
      return `return (${parameters}): void => {\n  value(${nativeArguments});\n};`
    }
    const dtsReturn = getHarmonyNativeDtsType(callback.returnType)
    const arkTsReturn = getArkTsType(callback.returnType, this.imports)
    return `return (${parameters}): ${quoteArkTsTypeIfNeeded(arkTsReturn)} => {\n  const result: ${dtsReturn} = value(${nativeArguments});\n  return ${this.fromNative(callback.returnType, 'result')};\n};`
  }

  private createToCallbackBody(callback: CallbackType): string {
    const parameters = callback.parameters.map((parameter) => `${parameter.name}: ${getHarmonyNativeDtsType(parameter)}`).join(', ')
    const arkTsArguments = callback.parameters.map((parameter) => this.fromNative(parameter, parameter.name)).join(', ')
    if (unwrapType(callback.returnType).kind === 'void') {
      return `return (${parameters}): void => {\n  value(${arkTsArguments});\n};`
    }
    const dtsReturn = getHarmonyNativeDtsType(callback.returnType)
    const arkTsReturn = getArkTsType(callback.returnType, this.imports)
    return `return (${parameters}): ${dtsReturn} => {\n  const result: ${quoteArkTsTypeIfNeeded(arkTsReturn)} = value(${arkTsArguments});\n  return ${this.toNative(callback.returnType, 'result')};\n};`
  }

  private createFromVariantBody(variant: VariantType): string {
    const actuals = variant.variants.map((item) => unwrapType(item))
    const hybrids = actuals.filter((item): item is HybridObjectType => item instanceof HybridObjectType)
    const lines: string[] = []
    if (hybrids.length > 0) {
      this.needsHybridTag = true
      if (hybrids.length === actuals.length) {
        lines.push('const tag = (value as NitroHybridTag).__nitroType;')
        for (const hybrid of hybrids) {
          lines.push(
            `if (tag === ${JSON.stringify(hybrid.hybridObjectName)}) {`,
            `  return ${getWrapperClassForHybridType(hybrid)}.__wrap(value);`,
            '}'
          )
        }
        lines.push('throw new Error("Unexpected native HybridObject type: " + tag);')
        return lines.join('\n')
      }
      lines.push('if (typeof value === "object" && value !== null) {', '  const tag = (value as NitroHybridTag).__nitroType;')
      for (const hybrid of hybrids) {
        lines.push(
          `  if (tag === ${JSON.stringify(hybrid.hybridObjectName)}) {`,
          `    return ${getWrapperClassForHybridType(hybrid)}.__wrap(value);`,
          '  }'
        )
      }
      lines.push('}')
    }
    let fallback: string | undefined
    for (const alternative of actuals) {
      if (alternative instanceof HybridObjectType) continue
      const arkTsAlternative = getArkTsType(alternative, this.imports)
      if (alternative instanceof EnumType) {
        const typeofCheck = alternative.jsType === 'union' ? 'string' : 'number'
        lines.push(`if (typeof value === "${typeofCheck}") {`, `  return ${castToArkTs('value', arkTsAlternative)};`, '}')
        if (fallback === undefined) {
          fallback = castToArkTs('value', arkTsAlternative)
        }
      } else if (alternative.kind === 'string') {
        lines.push(`if (typeof value === "string") {`, `  return ${castToArkTs('value', arkTsAlternative)};`, '}')
        if (fallback === undefined) {
          fallback = castToArkTs('value', arkTsAlternative)
        }
      } else if (alternative.kind === 'number' || alternative.kind === 'int64' || alternative.kind === 'uint64') {
        const nativeType = getHarmonyNativeDtsType(alternative)
        const typeofCheck = nativeType === 'bigint' ? 'bigint' : 'number'
        lines.push(`if (typeof value === "${typeofCheck}") {`, `  return ${castToArkTs('value', arkTsAlternative)};`, '}')
        if (fallback === undefined) {
          fallback = castToArkTs('value', arkTsAlternative)
        }
      } else if (alternative.kind === 'boolean') {
        lines.push('if (typeof value === "boolean") {', `  return ${castToArkTs('value', arkTsAlternative)};`, '}')
        if (fallback === undefined) {
          fallback = castToArkTs('value', arkTsAlternative)
        }
      } else if (alternative.kind === 'null') {
        lines.push('if (value === null) {', '  return null;', '}')
        if (fallback === undefined) {
          fallback = 'null'
        }
      } else if (alternative instanceof ArrayBufferType) {
        lines.push('if (value instanceof ArrayBuffer) {', '  return value;', '}')
        if (fallback === undefined) {
          fallback = 'value'
        }
      } else if (alternative instanceof ErrorType) {
        lines.push('if (value instanceof Error) {', '  return value;', '}')
        if (fallback === undefined) {
          fallback = 'value'
        }
      } else if (alternative instanceof ArrayType) {
        lines.push('if (Array.isArray(value)) {', `  return ${this.fromNative(alternative, 'value')};`, '}')
        if (fallback === undefined) {
          fallback = this.fromNative(alternative, 'value')
        }
      } else {
        if (fallback === undefined) {
          fallback = castToArkTs('value', arkTsAlternative)
        }
      }
    }
    if (fallback !== undefined) {
      lines.push(`return ${fallback};`)
    } else {
      lines.push('throw new Error("Unexpected native variant value.");')
    }
    return lines.join('\n')
  }

  private createToVariantBody(variant: VariantType): string {
    const actuals = variant.variants.map((item) => unwrapType(item))
    const lines: string[] = []
    let fallback: string | undefined
    for (const alternative of actuals) {
      if (alternative instanceof HybridObjectType) {
        const wrapper = getWrapperClassForHybridType(alternative)
        lines.push(`if (value instanceof ${wrapper}) {`, '  return value.__nitroNative();', '}')
        continue
      }
      if (alternative instanceof EnumType) {
        const typeofCheck = alternative.jsType === 'union' ? 'string' : 'number'
        lines.push(`if (typeof value === "${typeofCheck}") {`, '  return value;', '}')
        if (fallback === undefined) {
          fallback = 'value'
        }
      } else if (alternative.kind === 'string') {
        lines.push('if (typeof value === "string") {', '  return value;', '}')
        if (fallback === undefined) {
          fallback = 'value'
        }
      } else if (alternative.kind === 'number' || alternative.kind === 'int64' || alternative.kind === 'uint64') {
        const nativeType = getHarmonyNativeDtsType(alternative)
        const typeofCheck = nativeType === 'bigint' ? 'bigint' : 'number'
        lines.push(`if (typeof value === "${typeofCheck}") {`, '  return value;', '}')
        if (fallback === undefined) {
          fallback = 'value'
        }
      } else if (alternative.kind === 'boolean') {
        lines.push('if (typeof value === "boolean") {', '  return value;', '}')
        if (fallback === undefined) {
          fallback = 'value'
        }
      } else if (alternative.kind === 'null') {
        lines.push('if (value === null) {', '  return null;', '}')
        if (fallback === undefined) {
          fallback = 'null'
        }
      } else if (alternative instanceof ArrayBufferType) {
        lines.push('if (value instanceof ArrayBuffer) {', '  return value;', '}')
        if (fallback === undefined) {
          fallback = 'value'
        }
      } else if (alternative instanceof ErrorType) {
        lines.push('if (value instanceof Error) {', '  return value;', '}')
        if (fallback === undefined) {
          fallback = 'value'
        }
      } else if (alternative instanceof ArrayType) {
        lines.push('if (Array.isArray(value)) {', `  return ${this.toNative(alternative, 'value')};`, '}')
        if (fallback === undefined) {
          fallback = this.toNative(alternative, 'value')
        }
      } else {
        if (fallback === undefined) {
          fallback = alternative instanceof StructType || alternative instanceof EnumType ? castToArkTs('value', 'Object') : 'value'
        }
      }
    }
    if (fallback !== undefined) {
      lines.push(`return ${fallback};`)
    } else {
      lines.push('throw new Error("Unexpected ArkTS value for variant.");')
    }
    return lines.join('\n')
  }

  get helpers(): string {
    return this.helperBodies.join('\n\n')
  }
}

function getArkTsParamSignature(parameter: Parameter, context: ArkTsImportContext): string {
  const actual = unwrapType(parameter.type)
  if (actual instanceof OptionalType) {
    const inner = getArkTsType(actual.wrappingType, context)
    return `${parameter.name}?: ${inner}`
  }
  const type = getArkTsType(actual, context)
  return `${parameter.name}: ${type}`
}

function createHarmonyEtsFile(spec: HybridObjectSpec): SourceFile {
  const name = getHybridObjectName(spec.name)
  const moduleName = spec.config.getHarmonyModuleName()
  const members = getEffectiveMembers(spec)
  const imports = createArkTsImports(spec, 'wrapper')

  const propertySignatures = members.properties.map((property) => ({
    property,
    returnType: getArkTsType(property.type, imports),
    parameterType: getArkTsType(property.type, imports),
  }))
  const methodSignatures = members.methods.map((method) => ({
    method,
    parameters: method.parameters.map((parameter) => getArkTsParamSignature(parameter, imports)),
    returnType: getArkTsType(method.returnType, imports),
  }))
  const staticMethodSignatures = spec.staticMethods.map((method) => ({
    method,
    parameters: method.parameters.map((parameter) => getArkTsParamSignature(parameter, imports)),
    returnType: getArkTsType(method.returnType, imports),
  }))
  const staticPropertySignatures = spec.staticProperties.map((property) => ({
    property,
    type: getArkTsType(property.type, imports),
    parameterType: getArkTsType(property.type, imports),
  }))
  const constructorParameters =
    spec.constructor == null ? [] : spec.constructor.parameters.map((parameter) => getArkTsParamSignature(parameter, imports))

  const nativeImports = new Set<string>()
  nativeImports.add(`Native${name.HybridT}`)
  if (spec.constructor != null) {
    nativeImports.add(`create${name.HybridT}`)
  }
  for (const method of spec.staticMethods) {
    nativeImports.add(getStaticMethodFunctionName(spec, method))
  }
  for (const metadata of getStaticPropertyMetadata(spec)) {
    nativeImports.add(metadata.getterFunction)
    if (metadata.setterFunction != null) nativeImports.add(metadata.setterFunction)
  }

  const conversions = new ArkTsConversionRegistry(name.HybridT, spec.config, imports)

  const propertyCode = propertySignatures
    .map(({ property, returnType, parameterType }) => {
      const lines = [
        `get ${property.name}(): ${returnType} {`,
        `  const raw = this.native.${property.name};`,
        `  return ${conversions.fromNative(property.type, 'raw')};`,
        '}',
      ]
      if (!property.isReadonly) {
        lines.push(
          `set ${property.name}(value: ${parameterType}) {`,
          `  this.native.${property.name} = ${conversions.toNative(property.type, 'value')};`,
          '}'
        )
      }
      return lines.join('\n')
    })
    .join('\n\n')

  const methodCode = methodSignatures
    .map(({ method, parameters, returnType }) => {
      const args = method.parameters.map((parameter) => conversions.toNative(parameter.type, parameter.name))
      const call = `this.native.${method.name}(${args.join(', ')})`
      const returnActual = unwrapType(method.returnType)
      const body: string[] = []
      if (returnActual.kind === 'void') {
        body.push(`${call};`)
      } else {
        body.push(`const raw = ${call};`)
        body.push(`return ${conversions.fromNative(method.returnType, 'raw')};`)
      }
      return `\n/** \`${method.jsSignature}\` */\n${method.name}(${parameters.join(', ')}): ${returnType} {\n${indentBlock(body.join('\n'), '  ')}\n}`.trim()
    })
    .join('\n\n')

  const staticMethodCode = staticMethodSignatures
    .map(({ method, parameters, returnType }) => {
      const args = method.parameters.map((parameter) => conversions.toNative(parameter.type, parameter.name))
      const call = `${getStaticMethodFunctionName(spec, method)}(${args.join(', ')})`
      const returnActual = unwrapType(method.returnType)
      const body: string[] = []
      if (returnActual.kind === 'void') {
        body.push(`${call};`)
      } else {
        body.push(`const raw = ${call};`)
        body.push(`return ${conversions.fromNative(method.returnType, 'raw')};`)
      }
      return `\nstatic ${method.name}(${parameters.join(', ')}): ${returnType} {\n${indentBlock(body.join('\n'), '  ')}\n}`.trim()
    })
    .join('\n\n')

  const staticPropertyCode = staticPropertySignatures
    .map(({ property, type, parameterType }) => {
      const metadata = getStaticPropertyMetadata(spec).find((item) => item.property === property)!
      const lines = [
        `static get ${property.name}(): ${type} {`,
        `  const raw = ${metadata.getterFunction}();`,
        `  return ${conversions.fromNative(property.type, 'raw')};`,
        '}',
      ]
      if (!property.isReadonly && metadata.setterFunction != null) {
        lines.push(
          `static set ${property.name}(value: ${parameterType}) {`,
          `  ${metadata.setterFunction}(${conversions.toNative(property.type, 'value')});`,
          '}'
        )
      }
      return lines.join('\n')
    })
    .join('\n\n')

  let constructorCode: string
  let wrapMethod: string
  let nativeHolderClass: string | undefined
  if (spec.constructor != null) {
    const parameters = spec.constructor.parameters
    const implementationParameters: string[] = []
    const callArguments: string[] = []
    let holderCheckName = 'holder'
    if (parameters.length === 0) {
      implementationParameters.push('holder?: NitroHarmonyNativeHolder')
    } else {
      parameters.forEach((parameter, index) => {
        const actual = unwrapType(parameter.type)
        const optional = actual instanceof OptionalType
        const rawType = optional ? getArkTsType(actual.wrappingType, imports) : getArkTsType(parameter.type, imports)
        const quotedRawType = quoteArkTsTypeIfNeeded(rawType)
        if (index === 0) {
          // The first parameter doubles as the private holder that `__wrap` passes in.
          holderCheckName = parameter.name
          implementationParameters.push(`${parameter.name}${optional ? '?' : ''}: ${quotedRawType} | NitroHarmonyNativeHolder`)
          callArguments.push(conversions.toNative(parameter.type, parameter.name))
        } else {
          // Trailing parameters are optional so the holder overload stays compatible.
          implementationParameters.push(`${parameter.name}?: ${getArkTsType(parameter.type, imports)}`)
          const value = optional ? parameter.name : `(${parameter.name} as ${quotedRawType})`
          callArguments.push(conversions.toNative(parameter.type, value))
        }
      })
    }
    const createCall = `create${name.HybridT}(${callArguments.join(', ')})`
    constructorCode = [
      `constructor(${constructorParameters.join(', ')})`,
      'constructor(holder: NitroHarmonyNativeHolder)',
      `constructor(${implementationParameters.join(', ')}) {`,
      `  if (${holderCheckName} instanceof NitroHarmonyNativeHolder) {`,
      `    this.native = ${holderCheckName}.native as Native${name.HybridT};`,
      '  } else {',
      `    this.native = ${createCall};`,
      '  }',
      '}',
    ].join('\n')
    wrapMethod = [
      '/** @internal */',
      `static __wrap(native: Object): ${name.HybridT} {`,
      `  return new ${name.HybridT}(new NitroHarmonyNativeHolder(native));`,
      '}',
    ].join('\n')
    nativeHolderClass = [
      'class NitroHarmonyNativeHolder {',
      '  readonly native: Object;',
      '',
      '  constructor(native: Object) {',
      '    this.native = native;',
      '  }',
      '}',
    ].join('\n')
  } else {
    constructorCode = ['/** @internal */', `constructor(native: Native${name.HybridT}) {`, '  this.native = native;', '}'].join('\n')
    wrapMethod = [
      '/** @internal */',
      `static __wrap(native: Object): ${name.HybridT} {`,
      `  return new ${name.HybridT}(native as Native${name.HybridT});`,
      '}',
    ].join('\n')
  }

  const sections = [propertyCode, methodCode, staticPropertyCode, staticMethodCode].filter((section) => section.trim().length > 0)
  if (conversions.helpers.trim().length > 0) {
    sections.push(conversions.helpers)
  }

  const nativeImportStatement =
    nativeImports.size > 0 ? `import { ${[...nativeImports].join(', ')} } from 'lib${moduleName}.so'` : undefined
  const typeImportStatements = [...imports.imports.entries()].map(
    ([specifier, symbols]) => `import { ${[...symbols].join(', ')} } from '${specifier}'`
  )
  const importLines = [nativeImportStatement, ...typeImportStatements].filter((line): line is string => line != null)
  const helperInterfaces: string[] = []
  if (nativeHolderClass != null) helperInterfaces.push(nativeHolderClass)
  if (conversions.needsHybridTag) helperInterfaces.push('interface NitroHybridTag {\n  readonly __nitroType: string;\n}')
  const helperInterface = helperInterfaces.length > 0 ? `${helperInterfaces.join('\n\n')}\n` : ''

  const content = `
${createFileMetadataString(`${name.HybridT}.ets`, '//')}

${importLines.join('\n')}

${helperInterface}
/**
 * \`${spec.name}\` - a HybridObject implemented in C++ and exposed to ArkTS
 * through Node-API.
 */
export class ${name.HybridT} {
  private native: Native${name.HybridT};

${indentBlock(constructorCode, '  ')}

${indentBlock(wrapMethod, '  ')}

  /** @internal */
  __nitroNative(): Object {
    return this.native;
  }

${sections.map((section) => indentBlock(section, '  ')).join('\n\n')}
}
`.trim()

  return {
    content,
    name: `${name.HybridT}.ets`,
    language: 'ets',
    platform: 'harmony',
    subdirectory: [],
  }
}

/**
 * Creates all per-HybridObject files that Nitrogen generates for the HarmonyOS
 * platform: the C++ spec, its Node-API glue, and the ArkTS wrapper.
 */
export function createHarmonyHybridObject(spec: HybridObjectSpec): SourceFile[] {
  return [
    createHarmonySpecHeader(spec),
    createHarmonySpecClassCpp(spec),
    createHarmonyNapiHeader(spec),
    createHarmonyNapiCpp(spec),
    createHarmonyEtsFile(spec),
  ]
}
