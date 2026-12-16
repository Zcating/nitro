import type { Autolinking } from '../Autolinking.js'
import type { HybridObjectSpec } from '../../syntax/HybridObjectSpec.js'
import type { SourceFile } from '../../syntax/SourceFile.js'
import type { Type } from '../../syntax/types/Type.js'
import { NitroConfig } from '../../config/NitroConfig.js'
import { createFileMetadataString } from '../../syntax/helpers.js'
import { createNitroHarmonyRuntime, createNitroHarmonyTypesHeader } from '../../syntax/harmony/NitroHarmonyRuntime.js'
import { getHybridObjectName } from '../../syntax/getHybridObjectName.js'
import path from 'path'
import fs from 'fs'
import {
  collectHarmonyReferencedTypes,
  getArkTsType,
  getEffectiveMembers,
  getHarmonyConvertersHeaderName,
  getHarmonyCppType,
  getHarmonyEtsTypesFileName,
  getHarmonyNamespace,
  getHarmonyNativeDtsType,
  getHarmonyValueHeaderName,
  isHarmonyCppTypeDefaultConstructible,
  sortHarmonyValueTypes,
  unwrapType,
  type ArkTsImportContext,
} from '../../syntax/harmony/HarmonyTypes.js'
import { EnumType } from '../../syntax/types/EnumType.js'
import { OptionalType } from '../../syntax/types/OptionalType.js'
import { StructType } from '../../syntax/types/StructType.js'
import { getStaticPropertyMetadata, getStaticMethodFunctionName } from '../../syntax/harmony/createHarmonyHybridObject.js'
import { indent } from '../../utils.js'

interface CMakeFile extends Omit<SourceFile, 'language'> {
  language: 'cmake'
}

function getModuleTypesHeader(config: NitroConfig): string {
  return getHarmonyValueHeaderName(config)
}

function getModuleConvertersHeader(config: NitroConfig): string {
  return getHarmonyConvertersHeaderName(config)
}

function escapeCppString(value: string): string {
  return JSON.stringify(value)
}

function createEnumJsiConverter(enumType: EnumType, config: NitroConfig): string {
  const namespace = getHarmonyNamespace(enumType.sourceConfig ?? config)
  const qualified = `::${namespace}::${enumType.enumName}`
  if (enumType.jsType === 'union') {
    const fromCases = enumType.enumMembers
      .map((member) => `      case hashString(${escapeCppString(member.stringValue)}): return ${qualified}::${member.name};`)
      .join('\n')
    const toCases = enumType.enumMembers
      .map(
        (member) =>
          `      case ${qualified}::${member.name}: return JSIConverter<std::string>::toJSI(runtime, ${escapeCppString(member.stringValue)});`
      )
      .join('\n')
    const canConvertCases = enumType.enumMembers
      .map((member) => `      case hashString(${escapeCppString(member.stringValue)}):`)
      .join('\n')
    return `template <>
struct JSIConverter<${qualified}> final {
  static inline ${qualified} fromJSI(jsi::Runtime& runtime, const jsi::Value& arg) {
    std::string unionValue = JSIConverter<std::string>::fromJSI(runtime, arg);
    switch (hashString(unionValue.c_str(), unionValue.size())) {
${fromCases}
      default: [[unlikely]]
        throw std::invalid_argument("Cannot convert \\"" + unionValue + "\\" to enum ${enumType.enumName} - invalid value!");
    }
  }
  static inline jsi::Value toJSI(jsi::Runtime& runtime, ${qualified} arg) {
    switch (arg) {
${toCases}
      default: [[unlikely]]
        throw std::invalid_argument("Cannot convert ${enumType.enumName} to JS - invalid value: " +
                                    std::to_string(static_cast<int>(arg)) + "!");
    }
  }
  static inline bool canConvert(jsi::Runtime& runtime, const jsi::Value& value) {
    if (!value.isString()) {
      return false;
    }
    std::string unionValue = JSIConverter<std::string>::fromJSI(runtime, value);
    switch (hashString(unionValue.c_str(), unionValue.size())) {
${canConvertCases}
        return true;
      default:
        return false;
    }
  }
};`
  }

  const uniqueMembers = new Map<number, (typeof enumType.enumMembers)[number]>()
  for (const member of enumType.enumMembers) {
    uniqueMembers.set(member.value, member)
  }
  const members = [...uniqueMembers.values()]
  const fromCases = members.map((member) => `      case ${member.value}: return ${qualified}::${member.name};`).join('\n')
  const canConvertCases = members.map((member) => `      case ${member.value}:`).join('\n')
  return `template <>
struct JSIConverter<${qualified}> final {
  static inline ${qualified} fromJSI(jsi::Runtime& runtime, const jsi::Value& arg) {
    int integer = doubleToInt(arg.asNumber());
    switch (integer) {
${fromCases}
      default: [[unlikely]]
        throw std::invalid_argument("Cannot convert " + arg.toString(runtime).utf8(runtime) + " to enum ${enumType.enumName} - invalid value!");
    }
  }
  static inline jsi::Value toJSI(jsi::Runtime& runtime, ${qualified} arg) {
    int enumValue = static_cast<int>(arg);
    return JSIConverter<int>::toJSI(runtime, enumValue);
  }
  static inline bool canConvert(jsi::Runtime& runtime, const jsi::Value& value) {
    if (!value.isNumber()) {
      return false;
    }
    auto integer = tryDoubleToInt(value.getNumber());
    if (!integer.has_value()) {
      return false;
    }
    switch (*integer) {
${canConvertCases}
        return true;
      default:
        return false;
    }
  }
};`
}

function createStructJsiConverter(structType: StructType, config: NitroConfig): string {
  const namespace = getHarmonyNamespace(structType.sourceConfig ?? config)
  const qualified = `::${namespace}::${structType.cppName}`
  const fromFields = structType.properties
    .map((property) => {
      const type = getHarmonyCppType(property, config, 'value')
      return `JSIConverter<${type}>::fromJSI(runtime, obj.getProperty(runtime, PropNameIDCache::get(runtime, ${escapeCppString(property.name)})))`
    })
    .join(',\n')
  const toFields = structType.properties
    .map((property) => {
      const type = getHarmonyCppType(property, config, 'value')
      return `obj.setProperty(runtime, PropNameIDCache::get(runtime, ${escapeCppString(property.name)}), JSIConverter<${type}>::toJSI(runtime, arg.${property.escapedName}));`
    })
    .join('\n')
  const canConvertChecks = structType.properties
    .map((property) => {
      const type = getHarmonyCppType(property, config, 'value')
      return `if (!JSIConverter<${type}>::canConvert(runtime, obj.getProperty(runtime, PropNameIDCache::get(runtime, ${escapeCppString(property.name)})))) return false;`
    })
    .join('\n')
  return `template <>
struct JSIConverter<${qualified}> final {
  static ${qualified} fromJSI(jsi::Runtime& runtime, const jsi::Value& arg) {
    jsi::Object obj = arg.asObject(runtime);
    return ${qualified}(
      ${indent(fromFields, '      ')}
    );
  }

  static jsi::Value toJSI(jsi::Runtime& runtime, const ${qualified}& arg) {
    jsi::Object obj(runtime);
    ${indent(toFields, '    ')}
    return obj;
  }

  static bool canConvert(jsi::Runtime& runtime, const jsi::Value& value) {
    if (!value.isObject()) {
      return false;
    }
    jsi::Object obj = value.getObject(runtime);
    if (!nitro::isPlainObject(runtime, obj)) {
      return false;
    }
    ${indent(canConvertChecks, '    ')}
    return true;
  }
};`
}

function createTypesHeader(config: NitroConfig, referenced: ReturnType<typeof collectHarmonyReferencedTypes>): SourceFile {
  const namespace = getHarmonyNamespace(config)
  const { structs, enums } = sortHarmonyValueTypes(referenced.structs, referenced.enums, config)
  const externalIncludes = referenced.externalConfigs
    .filter((externalConfig) => externalConfig.getCxxNamespace('c++') !== config.getCxxNamespace('c++'))
    .map((externalConfig) => `#include "${getModuleTypesHeader(externalConfig)}"`)

  const forwardDeclarations = [
    ...new Set(
      referenced.hybridObjects
        .filter((type) => type.sourceConfig.getCxxNamespace('c++') !== config.getCxxNamespace('c++'))
        .map((type) => `${getHarmonyNamespace(type.sourceConfig)}::${getHybridObjectName(type.hybridObjectName).HybridTSpec}`)
    ),
  ].map((qualifiedName) => {
    const lastSeparator = qualifiedName.lastIndexOf('::')
    const container = qualifiedName.slice(0, lastSeparator)
    const className = qualifiedName.slice(lastSeparator + 2)
    return `namespace ${container} { class ${className}; }`
  })

  const enumDefinitions = enums.map((enumType) => {
    const members = enumType.enumMembers.map((member) => `    ${member.name} = ${member.value},`).join('\n')
    const definition = `  enum class ${enumType.enumName} {\n${members}\n  };`
    if (enumType.jsType !== 'union') return definition
    const fromStringCases = enumType.enumMembers
      .map((member) => `    if (value == ${escapeCppString(member.stringValue)}) return ${enumType.enumName}::${member.name};`)
      .join('\n')
    return `${definition}\n\n  inline ${enumType.enumName} ${enumType.enumName}FromString(const std::string& value) {\n${fromStringCases}\n    throw std::invalid_argument("Cannot convert a string to enum ${enumType.enumName}: " + value);\n  }`
  })

  const structDefaultCache = new Map<string, boolean>()
  const isDefaultConstructible = (type: Type) => isHarmonyCppTypeDefaultConstructible(type, config, structDefaultCache)
  const structDefinitions = structs.map((structType) => {
    const fields = structType.properties
      .map((property) => {
        const initializer = isDefaultConstructible(property) ? '{}' : ''
        return `    ${getHarmonyCppType(property, config, 'value')} ${property.escapedName}${initializer};`
      })
      .join('\n')
    const parameters = structType.properties
      .map((property) => `${getHarmonyCppType(property, config, 'value')} ${property.escapedName}`)
      .join(', ')
    const initializers = structType.properties
      .map((property) => {
        const parameterType = getHarmonyCppType(property, config, 'parameter')
        const valueType = getHarmonyCppType(property, config, 'value')
        return parameterType !== valueType
          ? `${property.escapedName}(std::move(${property.escapedName}))`
          : `${property.escapedName}(${property.escapedName})`
      })
      .join(', ')
    const constructorInitializer = initializers.length > 0 ? `: ${initializers} ` : ''
    const explicitConstructor =
      structType.properties.length > 0 ? `\n    explicit ${structType.cppName}(${parameters}) ${constructorInitializer}{}` : ''
    const defaultConstructor = isDefaultConstructible(structType) ? `\n    ${structType.cppName}() = default;` : ''
    const memberInitializer = explicitConstructor + defaultConstructor
    return `  struct ${structType.cppName} final {
  public:
${fields}

  public:${memberInitializer}
  };`
  })

  const jsiConverters = [
    ...enums.map((enumType) => createEnumJsiConverter(enumType, config)),
    ...structs.map((structType) => createStructJsiConverter(structType, config)),
  ]

  const content = `
${createFileMetadataString(getModuleTypesHeader(config))}

#pragma once

#include "NitroHarmonyTypes.hpp"
#include <NitroModules/JSIConverter.hpp>
#include <NitroModules/JSIHelpers.hpp>
#include <NitroModules/NitroDefines.hpp>
#include <NitroModules/NitroHash.hpp>
#include <NitroModules/NumberUtils.hpp>
#include <NitroModules/PropNameIDCache.hpp>
${externalIncludes.join('\n')}

#include <cstdint>
#include <exception>
#include <functional>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <tuple>
#include <unordered_map>
#include <utility>
#include <variant>
#include <vector>

${forwardDeclarations.join('\n')}

namespace ${namespace} {

${enumDefinitions.join('\n\n')}

${structDefinitions.join('\n\n')}

} // namespace ${namespace}

namespace margelo::nitro {

${jsiConverters.join('\n\n')}

} // namespace margelo::nitro
`.trim()

  return {
    content,
    name: getModuleTypesHeader(config),
    language: 'c++',
    platform: 'harmony',
    subdirectory: ['c++'],
  }
}

function createEnumConverter(enumType: EnumType, config: NitroConfig): string {
  const namespace = getHarmonyNamespace(enumType.sourceConfig ?? config)
  const qualified = `::${namespace}::${enumType.enumName}`
  if (enumType.jsType === 'union') {
    const fromCases = enumType.enumMembers
      .map((member) => `      if (raw == ${escapeCppString(member.stringValue)}) return T::${member.name};`)
      .join('\n')
    const seen = new Set<number>()
    const toCases: string[] = []
    for (const member of enumType.enumMembers) {
      if (seen.has(member.value)) continue
      seen.add(member.value)
      toCases.push(`      case T::${member.name}: return stringToNapi(env, ${escapeCppString(member.stringValue)});`)
    }
    return `template <>
struct NapiConverter<${qualified}> {
  using T = ${qualified};

  static T fromNapi(napi_env env, napi_value value) {
    std::string raw = stringFromNapi(env, value);
${fromCases}
    throw conversionError("Cannot convert a string to enum ${enumType.enumName}: " + raw);
  }

  static napi_value toNapi(napi_env env, T value) {
    switch (value) {
${toCases.join('\n')}
      default:
        throw conversionError("Cannot convert enum ${enumType.enumName} to a string.");
    }
  }
};`
  }

  const seenFrom = new Set<number>()
  const fromCases: string[] = []
  for (const member of enumType.enumMembers) {
    if (seenFrom.has(member.value)) continue
    seenFrom.add(member.value)
    fromCases.push(`      case ${member.value}: return T::${member.name};`)
  }
  const seenTo = new Set<number>()
  const toCases: string[] = []
  for (const member of enumType.enumMembers) {
    if (seenTo.has(member.value)) continue
    seenTo.add(member.value)
    toCases.push(`      case T::${member.name}: return numberToNapi(env, ${member.value});`)
  }
  return `template <>
struct NapiConverter<${qualified}> {
  using T = ${qualified};

  static T fromNapi(napi_env env, napi_value value) {
    double raw = numberFromNapi(env, value);
    switch (static_cast<int>(raw)) {
${fromCases.join('\n')}
      default:
        throw conversionError("Cannot convert a number to enum ${enumType.enumName}.");
    }
  }

  static napi_value toNapi(napi_env env, T value) {
    switch (value) {
${toCases.join('\n')}
      default:
        throw conversionError("Cannot convert enum ${enumType.enumName} to a number.");
    }
  }
};`
}

function createStructConverter(structType: StructType, config: NitroConfig): string {
  const namespace = getHarmonyNamespace(structType.sourceConfig ?? config)
  const qualified = `::${namespace}::${structType.cppName}`
  const fromFields = structType.properties
    .map((property) => {
      const type = getHarmonyCppType(property, config, 'value')
      return `NapiConverter<${type}>::fromNapi(env, getNapiProperty(env, value, ${escapeCppString(property.name)}))`
    })
    .join(',\n')
  const toFields = structType.properties
    .map((property) => {
      const type = getHarmonyCppType(property, config, 'value')
      return `    setNapiProperty(env, result, ${escapeCppString(property.name)}, NapiConverter<${type}>::toNapi(env, value.${property.escapedName}));`
    })
    .join('\n')
  return `template <>
struct NapiConverter<${qualified}> {
  using T = ${qualified};

  static T fromNapi(napi_env env, napi_value value) {
    ensureObject(env, value, ${escapeCppString(structType.cppName)});
    return T(
      ${indent(fromFields, '      ')}
    );
  }

  static napi_value toNapi(napi_env env, const T& value) {
    napi_value result = nullptr;
    if (napi_create_object(env, &result) != napi_ok) {
      throw conversionError("Failed to create ${structType.cppName} object.");
    }
${toFields}
    return result;
  }
};`
}

function createConvertersHeader(config: NitroConfig, referenced: ReturnType<typeof collectHarmonyReferencedTypes>): SourceFile {
  const { structs, enums } = sortHarmonyValueTypes(referenced.structs, referenced.enums, config)
  const externalConverters = referenced.externalConfigs
    .filter((externalConfig) => externalConfig.getCxxNamespace('c++') !== config.getCxxNamespace('c++'))
    .map((externalConfig) => `#include "${getModuleConvertersHeader(externalConfig)}"`)

  const converters = [
    ...enums.map((enumType) => createEnumConverter(enumType, config)),
    ...structs.map((structType) => createStructConverter(structType, config)),
  ]

  const content = `
${createFileMetadataString(getModuleConvertersHeader(config))}

#pragma once

#include "NitroHarmony.hpp"
#include "${getModuleTypesHeader(config)}"
${externalConverters.join('\n')}

namespace margelo::nitro::harmony {

${converters.join('\n\n')}

} // namespace margelo::nitro::harmony
`.trim()

  return {
    content,
    name: getModuleConvertersHeader(config),
    language: 'c++',
    platform: 'harmony',
    subdirectory: ['c++'],
  }
}

class ArkTsTypesImportContext implements ArkTsImportContext {
  readonly config: NitroConfig
  readonly fileKind: 'types' | 'wrapper'
  readonly imports = new Map<string, Set<string>>()

  constructor(config: NitroConfig, fileKind: 'types' | 'wrapper') {
    this.config = config
    this.fileKind = fileKind
  }

  readonly currentClassName = undefined

  addImport(specifier: string, symbol: string): void {
    let symbols = this.imports.get(specifier)
    if (symbols == null) {
      symbols = new Set<string>()
      this.imports.set(specifier, symbols)
    }
    symbols.add(symbol)
  }

  getImportLines(): string[] {
    return [...this.imports.entries()].map(([specifier, symbols]) => `import { ${[...symbols].join(', ')} } from '${specifier}'`)
  }
}

function createEtsTypesFile(config: NitroConfig, referenced: ReturnType<typeof collectHarmonyReferencedTypes>): SourceFile {
  const context = new ArkTsTypesImportContext(config, 'types')
  const { structs, enums } = sortHarmonyValueTypes(referenced.structs, referenced.enums, config)
  const enumDefinitions = enums.map((enumType) => {
    if (enumType.jsType === 'union') {
      const values = enumType.enumMembers.map((member) => JSON.stringify(member.stringValue)).join(' | ')
      return `export type ${enumType.enumName} = ${values};`
    }
    const members = enumType.enumMembers.map((member) => `  ${member.name} = ${member.value},`).join('\n')
    return `export enum ${enumType.enumName} {\n${members}\n}`
  })
  const structDefinitions = structs.map((structType) => {
    const lines = structType.properties.map((property) => {
      const actual = unwrapType(property)
      if (actual instanceof OptionalType) {
        const type = getArkTsType(actual.wrappingType, context)
        return `  ${property.name}?: ${type};`
      }
      return `  ${property.name}: ${getArkTsType(property, context)};`
    })
    return `export interface ${structType.cppName} {\n${lines.join('\n')}\n}`
  })
  const importLines = context.getImportLines()
  const definitions = [...enumDefinitions, ...structDefinitions]
  // Keep the file a module even when the package has no shared value types,
  // so an index that re-exports it still compiles.
  const body = definitions.length > 0 ? definitions.join('\n\n') : 'export {}'
  const content = `
${createFileMetadataString(`${config.getAppleModuleName()}Types.ets`, '//')}

${importLines.join('\n')}

${body}
`.trim()

  return {
    content,
    name: getHarmonyEtsTypesFileName(config),
    language: 'ets',
    platform: 'harmony',
    subdirectory: ['ets'],
  }
}

function createNativeDtsTypeDeclarations(specs: readonly HybridObjectSpec[], config: NitroConfig): SourceFile {
  const declarations: string[] = []
  for (const spec of specs) {
    const name = getHybridObjectName(spec.name)
    const members = getEffectiveMembers(spec)
    const lines: string[] = []
    for (const property of members.properties) {
      const type = getHarmonyNativeDtsType(property.type)
      const readonly = property.isReadonly ? 'readonly ' : ''
      lines.push(`  ${readonly}${property.name}: ${type};`)
    }
    for (const method of members.methods) {
      const parameters = method.parameters
        .map((parameter) => {
          const actual = unwrapType(parameter.type)
          const type = getHarmonyNativeDtsType(parameter.type)
          return actual instanceof OptionalType
            ? `${parameter.name}?: ${getHarmonyNativeDtsType(actual.wrappingType)}`
            : `${parameter.name}: ${type}`
        })
        .join(', ')
      lines.push(`  ${method.name}(${parameters}): ${getHarmonyNativeDtsType(method.returnType)};`)
    }
    declarations.push(`export interface Native${name.HybridT} {\n${lines.join('\n')}\n}`)
  }

  for (const spec of specs) {
    const name = getHybridObjectName(spec.name)
    if (spec.constructor != null) {
      const parameters = spec.constructor.parameters
        .map((parameter) => {
          const actual = unwrapType(parameter.type)
          return actual instanceof OptionalType
            ? `${parameter.name}?: ${getHarmonyNativeDtsType(actual.wrappingType)}`
            : `${parameter.name}: ${getHarmonyNativeDtsType(parameter.type)}`
        })
        .join(', ')
      declarations.push(`export function create${name.HybridT}(${parameters}): Native${name.HybridT};`)
    }
    for (const method of spec.staticMethods) {
      const parameters = method.parameters
        .map((parameter) => {
          const actual = unwrapType(parameter.type)
          return actual instanceof OptionalType
            ? `${parameter.name}?: ${getHarmonyNativeDtsType(actual.wrappingType)}`
            : `${parameter.name}: ${getHarmonyNativeDtsType(parameter.type)}`
        })
        .join(', ')
      declarations.push(
        `export function ${getStaticMethodFunctionName(spec, method)}(${parameters}): ${getHarmonyNativeDtsType(method.returnType)};`
      )
    }
    for (const metadata of getStaticPropertyMetadata(spec)) {
      declarations.push(`export function ${metadata.getterFunction}(): ${getHarmonyNativeDtsType(metadata.property.type)};`)
      if (metadata.setterFunction != null) {
        declarations.push(`export function ${metadata.setterFunction}(value: ${getHarmonyNativeDtsType(metadata.property.type)}): void;`)
      }
    }
  }

  const content = `
${createFileMetadataString('index.d.ts', '//')}

${declarations.join('\n\n')}
`.trim()

  return {
    content,
    name: 'index.d.ts',
    language: 'ets',
    platform: 'harmony',
    subdirectory: ['ets', 'types', `lib${config.getHarmonyModuleName()}`],
  }
}

function getOhPackageName(moduleName: string): string {
  return moduleName
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
}

function getPackageVersion(config: NitroConfig): string {
  const moduleDirectory = config.getModuleDirectory()
  if (moduleDirectory == null) return '1.0.0'
  const manifestPath = path.join(moduleDirectory, 'package.json')
  if (!fs.existsSync(manifestPath)) return '1.0.0'
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { version?: unknown }
  return typeof manifest.version === 'string' && manifest.version.length > 0 ? manifest.version : '1.0.0'
}

function createOhPackageTemplate(config: NitroConfig): Autolinking['sourceFiles'][number] {
  const moduleName = config.getHarmonyModuleName()
  const name = getOhPackageName(moduleName)
  const version = getPackageVersion(config)
  return {
    content: JSON.stringify(
      {
        modelVersion: '5.0.0',
        name: name,
        version: version,
        description: 'The HarmonyOS (OpenHarmony) bindings that Nitrogen generated.',
        main: 'index.ets',
        author: '',
        license: 'MIT',
        devDependencies: {
          [`lib${moduleName}.so`]: `file:./src/main/cpp/types/lib${moduleName}`,
        },
      },
      null,
      2
    ),
    name: 'oh-package.json5',
    platform: 'harmony',
    subdirectory: [],
  }
}

function createHarmonyAutolinkingHeader(config: NitroConfig): SourceFile {
  const moduleName = config.getHarmonyModuleName()
  const namespace = getHarmonyNamespace(config)
  const content = `
${createFileMetadataString(`${moduleName}HarmonyAutolinking.hpp`)}

#pragma once

namespace ${namespace} {

  void registerHarmonyClasses();

} // namespace ${namespace}
`.trim()
  return {
    content,
    name: `${moduleName}HarmonyAutolinking.hpp`,
    language: 'c++',
    platform: 'harmony',
    subdirectory: ['c++'],
  }
}

function createHarmonyAutolinkingCpp(specs: readonly HybridObjectSpec[], config: NitroConfig): SourceFile {
  const moduleName = config.getHarmonyModuleName()
  const namespace = getHarmonyNamespace(config)
  const includes = specs.map((spec) => `#include "${getHybridObjectName(spec.name).HybridTSpec}.hpp"`)
  const registrations = specs.map((spec) => {
    const { HybridTSpec } = getHybridObjectName(spec.name)
    const registryName = spec.config.getHybridClassRegistryName(spec.name)
    return `    ::margelo::nitro::HybridClassRegistry::registerHybridClass("${registryName}", ${HybridTSpec}::Class::get());`
  })
  const content = `
${createFileMetadataString(`${moduleName}HarmonyAutolinking.cpp`)}

#include "${moduleName}HarmonyAutolinking.hpp"
#include <NitroModules/HybridClassRegistry.hpp>
${includes.join('\n')}

namespace ${namespace} {

  void registerHarmonyClasses() {
${registrations.join('\n')}
  }

} // namespace ${namespace}
`.trim()
  return {
    content,
    name: `${moduleName}HarmonyAutolinking.cpp`,
    language: 'c++',
    platform: 'harmony',
    subdirectory: ['c++'],
  }
}

function createModuleRegistration(specs: readonly HybridObjectSpec[], config: NitroConfig): SourceFile {
  const moduleName = config.getHarmonyModuleName()
  const namespace = getHarmonyNamespace(config)
  const includes = specs.map((spec) => `#include "${getHybridObjectName(spec.name).HybridTSpec}NAPI.hpp"`)

  const properties: string[] = []
  for (const spec of specs) {
    const name = getHybridObjectName(spec.name)
    if (spec.constructor != null) {
      properties.push(
        `    { "create${name.HybridT}", nullptr, ${namespace}::create${name.HybridT}, nullptr, nullptr, nullptr, napi_default_method, nullptr },`
      )
    }
    for (const method of spec.staticMethods) {
      const functionName = getStaticMethodFunctionName(spec, method)
      properties.push(
        `    { "${functionName}", nullptr, ${namespace}::${functionName}, nullptr, nullptr, nullptr, napi_default_method, nullptr },`
      )
    }
    for (const metadata of getStaticPropertyMetadata(spec)) {
      properties.push(
        `    { "${metadata.getterFunction}", nullptr, ${namespace}::${metadata.getterFunction}, nullptr, nullptr, nullptr, napi_default_method, nullptr },`
      )
      if (metadata.setterFunction != null) {
        properties.push(
          `    { "${metadata.setterFunction}", nullptr, ${namespace}::${metadata.setterFunction}, nullptr, nullptr, nullptr, napi_default_method, nullptr },`
        )
      }
    }
  }

  const content = `
${createFileMetadataString('NitroHarmonyModule.cpp')}

#include "napi/native_api.h"
#include "${moduleName}HarmonyAutolinking.hpp"

${includes.join('\n')}

static napi_value Init(napi_env env, napi_value exports) {
  ${namespace}::registerHarmonyClasses();
  napi_property_descriptor properties[] = {
${properties.join('\n')}
  };
  if (sizeof(properties) / sizeof(properties[0]) > 0) {
    napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties);
  }
  return exports;
}

static napi_module nitroHarmonyModule = {
  .nm_version = 1,
  .nm_flags = 0,
  .nm_filename = nullptr,
  .nm_register_func = Init,
  .nm_modname = "${moduleName}",
  .nm_priv = ((void*)0),
  .reserved = { 0 },
};

extern "C" __attribute__((constructor)) void RegisterNitroHarmonyModule(void) {
  napi_module_register(&nitroHarmonyModule);
}
`.trim()

  return {
    content,
    name: 'NitroHarmonyModule.cpp',
    language: 'c++',
    platform: 'harmony',
    subdirectory: ['c++'],
  }
}

function createCMakeExtension(
  specs: readonly HybridObjectSpec[],
  config: NitroConfig,
  referenced: ReturnType<typeof collectHarmonyReferencedTypes>
): CMakeFile {
  const moduleName = config.getHarmonyModuleName()
  const moduleDirectory = config.getModuleDirectory() ?? process.cwd()
  const harmonyDirectory = path.join(moduleDirectory, 'nitrogen', 'generated', 'harmony')
  const externalIncludeDirectories = referenced.externalConfigs
    .map((externalConfig) => externalConfig.getCxxNamespace('c++'))
    .filter((namespace) => namespace !== config.getCxxNamespace('c++'))
    .map((namespace) => {
      const externalConfig = referenced.externalConfigs.find((item) => item.getCxxNamespace('c++') === namespace)!
      const externalDirectory = path.join(externalConfig.getModuleDirectory() ?? process.cwd(), 'nitrogen', 'generated', 'harmony', 'c++')
      const relative = path.relative(harmonyDirectory, externalDirectory).split(path.sep).join('/')
      return `  "\${CMAKE_CURRENT_LIST_DIR}/${relative}"`
    })
  const sources = [
    '  "${CMAKE_CURRENT_LIST_DIR}/c++/NitroHarmonyModule.cpp"',
    `  "\${CMAKE_CURRENT_LIST_DIR}/c++/${moduleName}HarmonyAutolinking.cpp"`,
    ...specs.flatMap((spec) => {
      const { HybridTSpec } = getHybridObjectName(spec.name)
      return [`  "\${CMAKE_CURRENT_LIST_DIR}/c++/${HybridTSpec}Class.cpp"`, `  "\${CMAKE_CURRENT_LIST_DIR}/c++/${HybridTSpec}NAPI.cpp"`]
    }),
  ]
  const includeDirectories = ['  "${CMAKE_CURRENT_LIST_DIR}/c++"', ...externalIncludeDirectories].join('\n')

  const content = `
${createFileMetadataString(`${moduleName}+autolinking.cmake`, '#')}

# This is a CMake file that adds all files generated by Nitrogen
# to the current CMake project.
#
# To use it, add this to your CMakeLists.txt:
# \`\`\`cmake
# include(\${CMAKE_CURRENT_LIST_DIR}/nitrogen/generated/harmony/${moduleName}+autolinking.cmake)
# \`\`\`

include_directories(
${includeDirectories}
)

target_sources(
  ${moduleName} PRIVATE
${sources.join('\n')}
)

target_link_libraries(
  ${moduleName} PUBLIC
  libace_napi.z.so
  libhilog_ndk.z.so
)
`.trim()

  return {
    content,
    name: `${moduleName}+autolinking.cmake`,
    language: 'cmake',
    platform: 'harmony',
    subdirectory: [],
  }
}

/**
 * Creates all build setup files for the HarmonyOS platform.
 */
export function createHarmonyAutolinking(specs: HybridObjectSpec[]): Autolinking {
  const config = NitroConfig.current
  const referenced = collectHarmonyReferencedTypes(specs, config, 'effective')

  return {
    platform: 'harmony',
    sourceFiles: [
      {
        content: createNitroHarmonyTypesHeader(),
        name: 'NitroHarmonyTypes.hpp',
        platform: 'harmony',
        subdirectory: ['c++'],
      },
      {
        content: createNitroHarmonyRuntime(),
        name: 'NitroHarmony.hpp',
        platform: 'harmony',
        subdirectory: ['c++'],
      },
      createTypesHeader(config, referenced),
      createConvertersHeader(config, referenced),
      createEtsTypesFile(config, referenced),
      createNativeDtsTypeDeclarations(specs, config),
      createHarmonyAutolinkingHeader(config),
      createHarmonyAutolinkingCpp(specs, config),
      createModuleRegistration(specs, config),
      createCMakeExtension(specs, config, referenced),
      createOhPackageTemplate(config),
    ],
  }
}
