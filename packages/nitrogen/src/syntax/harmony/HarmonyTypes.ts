import path from 'path'
import type { NitroConfig } from '../../config/NitroConfig.js'
import type { HybridObjectSpec } from '../HybridObjectSpec.js'
import type { Method } from '../Method.js'
import type { Property } from '../Property.js'
import type { StaticMethod } from '../StaticMethod.js'
import type { StaticProperty } from '../StaticProperty.js'
import { ArrayBufferType } from '../types/ArrayBufferType.js'
import { ArrayType } from '../types/ArrayType.js'
import { AnyHybridObjectType } from '../types/AnyHybridObjectType.js'
import { AnyJSONType } from '../types/AnyJSONType.js'
import { CallbackType } from '../types/CallbackType.js'
import { CustomType } from '../types/CustomType.js'
import { EnumType } from '../types/EnumType.js'
import { ErrorType } from '../types/ErrorType.js'
import { HybridObjectType } from '../types/HybridObjectType.js'
import { Int64Type } from '../types/Int64Type.js'
import { NamedWrappingType } from '../types/NamedWrappingType.js'
import { NullType } from '../types/NullType.js'
import { OptionalType } from '../types/OptionalType.js'
import { PromiseType } from '../types/PromiseType.js'
import { RecordType } from '../types/RecordType.js'
import { StructType } from '../types/StructType.js'
import { TupleType } from '../types/TupleType.js'
import { UInt64Type } from '../types/UInt64Type.js'
import { VariantType } from '../types/VariantType.js'
import { VoidType } from '../types/VoidType.js'
import type { NamedType, Type } from '../types/Type.js'
import { getAllTypes } from '../getAllTypes.js'
import { getReferencedTypes } from '../getReferencedTypes.js'
import { getHybridObjectName } from '../getHybridObjectName.js'

export type HarmonyCppContext = 'value' | 'parameter' | 'return' | 'property' | 'type-argument'

export function getHarmonyNamespace(config: NitroConfig): string {
  return config.getCxxNamespace('c++', 'harmony')
}

export function getHarmonyModuleName(config: NitroConfig): string {
  return config.getHarmonyModuleName()
}

export function getHarmonyValueHeaderName(config: NitroConfig): string {
  return `${config.getAppleModuleName()}Types.hpp`
}

export function getHarmonyConvertersHeaderName(config: NitroConfig): string {
  return `${config.getAppleModuleName()}NapiConverters.hpp`
}

export function getHarmonyEtsTypesFileName(config: NitroConfig): string {
  return `${config.getAppleModuleName()}Types.ets`
}

export function getHarmonyModuleSpecsDirectory(config: NitroConfig): string {
  const directory = config.getModuleDirectory() ?? process.cwd()
  return path.join(directory, 'nitrogen', 'generated', 'harmony', 'ets')
}

/** Relative import from the generated ets directory of one module to another generated ets file. */
export function getHarmonyEtsImportPath(fromConfig: NitroConfig, toConfig: NitroConfig, relativeFile: string): string {
  const fromDirectory = getHarmonyModuleSpecsDirectory(fromConfig)
  const toDirectory = getHarmonyModuleSpecsDirectory(toConfig)
  const target = path.join(toDirectory, relativeFile)
  let relative = path.relative(fromDirectory, target)
  if (!relative.startsWith('.')) relative = `./${relative}`
  return relative.split(path.sep).join('/')
}

export function unwrapType(type: Type): Type {
  let current = type
  while (current instanceof NamedWrappingType) {
    current = current.type
  }
  return current
}

function wrapRef(type: string, context: HarmonyCppContext, passByConstRef: boolean): string {
  if (context === 'parameter' && passByConstRef) {
    return `const ${type}&`
  }
  return type
}

/** Returns the C++ type used in generated HarmonyOS spec and converter code. */
export function getHarmonyCppType(type: Type, config: NitroConfig, context: HarmonyCppContext = 'value'): string {
  const actual = unwrapType(type)
  if (actual instanceof VoidType) return 'void'
  if (actual.kind === 'boolean') return 'bool'
  if (actual.kind === 'number') return 'double'
  if (actual instanceof Int64Type) return 'int64_t'
  if (actual instanceof UInt64Type) return 'uint64_t'
  if (actual.kind === 'string') return wrapRef('std::string', context, true)
  if (actual instanceof ArrayBufferType) return wrapRef('::margelo::nitro::ArrayBuffer', context, true)
  if (actual instanceof AnyJSONType) return wrapRef('::margelo::nitro::AnyJSON', context, true)
  if (actual instanceof NullType) return '::margelo::nitro::NullType'
  if (actual instanceof ErrorType) return wrapRef('std::exception_ptr', context, true)
  if (actual instanceof EnumType) {
    const namespace = getHarmonyNamespace(actual.sourceConfig ?? config)
    return `::${namespace}::${actual.enumName}`
  }
  if (actual instanceof StructType) {
    const namespace = getHarmonyNamespace(actual.sourceConfig ?? config)
    return wrapRef(`::${namespace}::${actual.cppName}`, context, true)
  }
  if (actual instanceof HybridObjectType) {
    const name = getHybridObjectName(actual.hybridObjectName)
    const namespace = getHarmonyNamespace(actual.sourceConfig)
    const shared = `std::shared_ptr<::${namespace}::${name.HybridTSpec}>`
    return wrapRef(shared, context, true)
  }
  if (actual instanceof AnyHybridObjectType) {
    const shared = 'std::shared_ptr<::margelo::nitro::HybridObject>'
    return wrapRef(shared, context, true)
  }
  if (actual instanceof OptionalType) {
    const wrapping = getHarmonyCppType(actual.wrappingType, config, 'type-argument')
    return wrapRef(`std::optional<${wrapping}>`, context, true)
  }
  if (actual instanceof ArrayType) {
    const item = getHarmonyCppType(actual.itemType, config, 'type-argument')
    return wrapRef(`std::vector<${item}>`, context, true)
  }
  if (actual instanceof RecordType) {
    const key = getHarmonyCppType(actual.keyType, config, 'type-argument')
    const value = getHarmonyCppType(actual.valueType, config, 'type-argument')
    return wrapRef(`std::unordered_map<${key}, ${value}>`, context, true)
  }
  if (actual instanceof TupleType) {
    const items = actual.itemTypes.map((item) => getHarmonyCppType(item, config, 'type-argument'))
    return wrapRef(`std::tuple<${items.join(', ')}>`, context, true)
  }
  if (actual instanceof VariantType) {
    const variants: string[] = []
    for (const variant of actual.variants) {
      const code = getHarmonyCppType(variant, config, 'type-argument')
      if (!variants.includes(code)) variants.push(code)
    }
    return wrapRef(`std::variant<${variants.join(', ')}>`, context, true)
  }
  if (actual instanceof CallbackType) {
    const returnType = getHarmonyCppType(actual.returnType, config, 'return')
    const parameters = actual.parameters
      .map((parameter) => `${getHarmonyCppType(parameter, config, 'parameter')} ${parameter.escapedName}`)
      .join(', ')
    const name = actual.isInline && context === 'parameter' ? '::margelo::nitro::InlineCallback' : '::margelo::nitro::Callback'
    return wrapRef(`${name}<${returnType}(${parameters})>`, context, true)
  }
  if (actual instanceof PromiseType) {
    const resulting = getHarmonyCppType(actual.resultingType, config, 'type-argument')
    return wrapRef(`::margelo::nitro::Promise<${resulting}>`, context, true)
  }
  if (actual instanceof CustomType) {
    return wrapRef(actual.typeName, context, actual.typeConfig.canBePassedByReference === true)
  }
  throw new Error(`HarmonyOS cannot represent the TypeScript type "${actual.kind}" in C++.`)
}

/** Returns the bare (value) C++ type used for local variables and template arguments. */
export function getHarmonyCppValueType(type: Type, config: NitroConfig): string {
  return getHarmonyCppType(type, config, 'value')
}

/**
 * Whether the generated C++ type for `type` can be default-constructed, matching
 * the default member initializers emitted for HarmonyOS structs.
 */
export function isHarmonyCppTypeDefaultConstructible(
  type: Type,
  config: NitroConfig,
  structCache: Map<string, boolean> = new Map(),
  visiting: Set<string> = new Set()
): boolean {
  const actual = unwrapType(type)
  if (actual instanceof VoidType) return true
  if (actual.kind === 'boolean' || actual.kind === 'number' || actual.kind === 'string') return true
  if (actual instanceof Int64Type || actual instanceof UInt64Type) return true
  if (actual instanceof NullType || actual instanceof ErrorType) return true
  if (actual instanceof AnyJSONType) return true
  if (actual instanceof ArrayBufferType) return false
  if (actual instanceof EnumType) return true
  if (actual instanceof OptionalType) return true
  if (actual instanceof ArrayType || actual instanceof RecordType) return true
  if (actual instanceof TupleType) {
    return actual.itemTypes.every((item) => isHarmonyCppTypeDefaultConstructible(item, config, structCache, visiting))
  }
  if (actual instanceof VariantType) {
    const first = actual.variants[0]
    return first != null && isHarmonyCppTypeDefaultConstructible(first, config, structCache, visiting)
  }
  if (actual instanceof CallbackType) return true
  if (actual instanceof PromiseType) return false
  if (actual instanceof HybridObjectType || actual instanceof AnyHybridObjectType) return true
  if (actual instanceof StructType) {
    const sourceConfig = actual.sourceConfig ?? config
    if (!sourceConfig.hasHarmonyConfig()) return false
    const key = `${getHarmonyNamespace(sourceConfig)}::${actual.cppName}`
    const cached = structCache.get(key)
    if (cached != null) return cached
    if (visiting.has(key)) return false
    visiting.add(key)
    const constructible = actual.properties.every((property) =>
      isHarmonyCppTypeDefaultConstructible(property, config, structCache, visiting)
    )
    visiting.delete(key)
    structCache.set(key, constructible)
    return constructible
  }
  if (actual instanceof CustomType) return false
  return false
}

/** Returns the C++ type passed to a method parameter, stripped of its const reference qualifiers. */
export function getHarmonyCppArgumentValueType(type: Type, config: NitroConfig): string {
  const parameterType = getHarmonyCppType(type, config, 'parameter')
  return parameterType.replace(/^const /, '').replace(/&$/, '')
}

export function getHarmonyCppParameterDeclaration(parameter: NamedType, config: NitroConfig): string {
  return `${getHarmonyCppType(parameter, config, 'parameter')} ${parameter.escapedName}`
}

export interface ArkTsImportContext {
  readonly config: NitroConfig
  readonly fileKind: 'types' | 'wrapper'
  /** Name of the wrapper class currently being generated, used to avoid self-imports. */
  readonly currentClassName?: string
  addImport(specifier: string, symbol: string): void
}

export function quoteArkTsTypeIfNeeded(type: string): string {
  if (type.includes(' | ') || type.includes('=>')) {
    return `(${type})`
  }
  return type
}

/** Returns the ArkTS type for a Nitro type and registers cross-file imports. */
export function getArkTsType(type: Type, context: ArkTsImportContext): string {
  const actual = unwrapType(type)
  if (actual instanceof VoidType) return 'void'
  if (actual.kind === 'string') return 'string'
  if (actual.kind === 'number') return 'number'
  if (actual.kind === 'boolean') return 'boolean'
  if (actual instanceof Int64Type || actual instanceof UInt64Type) return 'bigint'
  if (actual instanceof ArrayBufferType) return 'ArrayBuffer'
  if (actual instanceof AnyJSONType) return 'Object'
  if (actual instanceof NullType) return 'null'
  if (actual instanceof ErrorType) return 'Error'
  if (actual instanceof EnumType) {
    return getArkTsValueTypeName(actual.enumName, actual.sourceConfig ?? context.config, context)
  }
  if (actual instanceof StructType) {
    return getArkTsValueTypeName(actual.cppName, actual.sourceConfig ?? context.config, context)
  }
  if (actual instanceof HybridObjectType) {
    const className = getHybridObjectName(actual.hybridObjectName).HybridT
    const targetConfig = actual.sourceConfig
    const isCurrentModule = targetConfig.getCxxNamespace('c++') === context.config.getCxxNamespace('c++')
    if (isCurrentModule) {
      if (context.currentClassName !== className) {
        context.addImport(`./${className}`, className)
      }
    } else {
      const specifier = getHarmonyEtsImportPath(context.config, targetConfig, className)
      context.addImport(specifier, className)
    }
    return className
  }
  if (actual instanceof AnyHybridObjectType) return 'Object'
  if (actual instanceof OptionalType) {
    return `${quoteArkTsTypeIfNeeded(getArkTsType(actual.wrappingType, context))} | undefined`
  }
  if (actual instanceof ArrayType) {
    const item = getArkTsType(actual.itemType, context)
    return `${quoteArkTsTypeIfNeeded(item)}[]`
  }
  if (actual instanceof RecordType) {
    const key = getArkTsType(actual.keyType, context)
    const value = getArkTsType(actual.valueType, context)
    return `Record<${key}, ${value}>`
  }
  if (actual instanceof TupleType) {
    return `[${actual.itemTypes.map((item) => getArkTsType(item, context)).join(', ')}]`
  }
  if (actual instanceof VariantType) {
    const variants: string[] = []
    for (const variant of actual.variants) {
      const code = getArkTsType(variant, context)
      if (!variants.includes(code)) variants.push(code)
    }
    return variants.join(' | ')
  }
  if (actual instanceof CallbackType) {
    const parameters = actual.parameters.map((parameter) => `${parameter.name}: ${getArkTsType(parameter, context)}`).join(', ')
    const returnType = getArkTsType(actual.returnType, context)
    return `(${parameters}) => ${returnType}`
  }
  if (actual instanceof PromiseType) {
    return `Promise<${getArkTsType(actual.resultingType, context)}>`
  }
  if (actual instanceof CustomType) return 'Object'
  throw new Error(`HarmonyOS ArkTS cannot represent the TypeScript type "${actual.kind}".`)
}

function getArkTsValueTypeName(name: string, targetConfig: NitroConfig, context: ArkTsImportContext): string {
  const isCurrentModule = targetConfig.getCxxNamespace('c++') === context.config.getCxxNamespace('c++')
  if (isCurrentModule) {
    if (context.fileKind === 'types') return name
    context.addImport(`./${getHarmonyEtsTypesFileName(context.config).replace(/\.ets$/, '')}`, name)
    return name
  }
  const typesFile = getHarmonyEtsTypesFileName(targetConfig).replace(/\.ets$/, '')
  const specifier = getHarmonyEtsImportPath(context.config, targetConfig, typesFile)
  context.addImport(specifier, name)
  return name
}

/** Type mapping used by the native module `.d.ts` declarations. Complex values cross as raw JS values. */
export function getHarmonyNativeDtsType(type: Type): string {
  const actual = unwrapType(type)
  if (actual instanceof VoidType) return 'void'
  if (actual.kind === 'string') return 'string'
  if (actual.kind === 'number') return 'number'
  if (actual.kind === 'boolean') return 'boolean'
  if (actual instanceof Int64Type || actual instanceof UInt64Type) return 'bigint'
  if (actual instanceof ArrayBufferType) return 'ArrayBuffer'
  if (actual instanceof AnyJSONType) return 'Object'
  if (actual instanceof NullType) return 'null'
  if (actual instanceof ErrorType) return 'Error'
  if (actual instanceof EnumType) return actual.jsType === 'union' ? 'string' : 'number'
  if (actual instanceof StructType) return 'Object'
  if (actual instanceof HybridObjectType) return 'Object'
  if (actual instanceof AnyHybridObjectType) return 'Object'
  if (actual instanceof OptionalType) {
    return `${quoteArkTsTypeIfNeeded(getHarmonyNativeDtsType(actual.wrappingType))} | undefined`
  }
  if (actual instanceof ArrayType) {
    return `${quoteArkTsTypeIfNeeded(getHarmonyNativeDtsType(actual.itemType))}[]`
  }
  if (actual instanceof RecordType) {
    return `Record<${getHarmonyNativeDtsType(actual.keyType)}, ${getHarmonyNativeDtsType(actual.valueType)}>`
  }
  if (actual instanceof TupleType) {
    return `[${actual.itemTypes.map((item) => getHarmonyNativeDtsType(item)).join(', ')}]`
  }
  if (actual instanceof VariantType) {
    const variants: string[] = []
    for (const variant of actual.variants) {
      const code = getHarmonyNativeDtsType(variant)
      if (!variants.includes(code)) variants.push(code)
    }
    return variants.join(' | ')
  }
  if (actual instanceof CallbackType) {
    const parameters = actual.parameters.map((parameter) => `${parameter.name}: ${getHarmonyNativeDtsType(parameter)}`).join(', ')
    return `(${parameters}) => ${getHarmonyNativeDtsType(actual.returnType)}`
  }
  if (actual instanceof PromiseType) {
    return `Promise<${getHarmonyNativeDtsType(actual.resultingType)}>`
  }
  if (actual instanceof CustomType) return 'Object'
  throw new Error(`HarmonyOS cannot represent the TypeScript type "${actual.kind}" in a native declaration.`)
}

export interface EffectiveSpecMembers {
  properties: Property[]
  methods: Method[]
  staticMethods: StaticMethod[]
  staticProperties: StaticProperty[]
}

/** Collects inherited instance members before the spec's own members. */
export function getEffectiveMembers(spec: HybridObjectSpec): EffectiveSpecMembers {
  const properties: Property[] = []
  const methods: Method[] = []
  for (const base of spec.baseTypes) {
    const baseMembers = getEffectiveMembers(base)
    properties.push(...baseMembers.properties)
    methods.push(...baseMembers.methods)
  }
  properties.push(...spec.properties)
  methods.push(...spec.methods)
  return {
    properties,
    methods,
    staticMethods: spec.staticMethods,
    staticProperties: spec.staticProperties,
  }
}

/** All types used by a spec's own API, including its constructor and static members. */
export function getSpecOwnTypes(spec: HybridObjectSpec): Type[] {
  const types = getAllTypes(spec)
  if (spec.constructor != null) {
    types.push(...spec.constructor.parameters.map((parameter) => parameter.type))
  }
  return types
}

/** All types used by a spec's effective API, including inherited instance members. */
export function getSpecEffectiveTypes(spec: HybridObjectSpec): Type[] {
  const members = getEffectiveMembers(spec)
  const types: Type[] = [
    ...members.properties.map((property) => property.type),
    ...members.staticProperties.map((property) => property.type),
    ...members.methods.map((method) => method.returnType),
    ...members.methods.flatMap((method) => method.parameters.map((parameter) => parameter.type)),
    ...members.staticMethods.map((method) => method.returnType),
    ...members.staticMethods.flatMap((method) => method.parameters.map((parameter) => parameter.type)),
  ]
  if (spec.constructor != null) {
    types.push(...spec.constructor.parameters.map((parameter) => parameter.type))
  }
  return types
}

export interface HarmonyReferencedTypes {
  structs: SelectableValueType[]
  enums: EnumType[]
  externalConfigs: NitroConfig[]
  hybridObjects: HybridObjectType[]
}

interface SelectableValueType {
  type: StructType
  config: NitroConfig
}

/** Flattens the types of all specs and returns the value types and references they use. */
export function collectHarmonyReferencedTypes(
  specs: readonly HybridObjectSpec[],
  currentConfig: NitroConfig,
  mode: 'own' | 'effective' = 'own'
): HarmonyReferencedTypes {
  const structs = new Map<string, StructType>()
  const enums = new Map<string, EnumType>()
  const externalConfigs = new Map<string, NitroConfig>()
  const hybridObjects = new Map<string, HybridObjectType>()
  const queue: Type[] = []
  const collectBaseConfigs = (spec: HybridObjectSpec): void => {
    for (const base of spec.baseTypes) {
      const config = base.config
      if (config.getCxxNamespace('c++') !== currentConfig.getCxxNamespace('c++')) {
        externalConfigs.set(config.getCxxNamespace('c++'), config)
      }
      collectBaseConfigs(base)
    }
  }
  for (const spec of specs) {
    collectBaseConfigs(spec)
    const baseTypes = mode === 'effective' ? getSpecEffectiveTypes(spec) : getSpecOwnTypes(spec)
    for (const baseType of baseTypes) {
      queue.push(...getReferencedTypes(baseType))
    }
  }
  const visited = new Set<Type>()
  while (queue.length > 0) {
    const type = queue.pop()!
    if (visited.has(type)) continue
    visited.add(type)
    const actual = unwrapType(type)
    if (actual instanceof StructType && actual.sourceConfig != null) {
      const config = actual.sourceConfig
      const key = `${config.getCxxNamespace('c++')}:${actual.cppName}`
      if (!structs.has(key)) {
        structs.set(key, actual)
        queue.push(...actual.properties.flatMap((property) => getReferencedTypes(property)))
      }
      if (config.getCxxNamespace('c++') !== currentConfig.getCxxNamespace('c++')) {
        externalConfigs.set(config.getCxxNamespace('c++'), config)
      }
    } else if (actual instanceof EnumType) {
      const config = actual.sourceConfig ?? currentConfig
      const key = `${config.getCxxNamespace('c++')}:${actual.enumName}`
      enums.set(key, actual)
      if (config.getCxxNamespace('c++') !== currentConfig.getCxxNamespace('c++')) {
        externalConfigs.set(config.getCxxNamespace('c++'), config)
      }
    } else if (actual instanceof HybridObjectType) {
      const key = `${actual.sourceConfig.getCxxNamespace('c++')}:${actual.hybridObjectName}`
      if (!hybridObjects.has(key)) {
        hybridObjects.set(key, actual)
      }
      if (actual.sourceConfig.getCxxNamespace('c++') !== currentConfig.getCxxNamespace('c++')) {
        externalConfigs.set(actual.sourceConfig.getCxxNamespace('c++'), actual.sourceConfig)
      }
    }
  }
  return {
    structs: [...structs.values()].map((type) => ({ type, config: type.sourceConfig ?? currentConfig })),
    enums: [...enums.values()],
    externalConfigs: [...externalConfigs.values()],
    hybridObjects: [...hybridObjects.values()],
  }
}

/** Computes a dependency order for local value types so C++ headers compile without forward declarations. */
export function sortHarmonyValueTypes(
  structs: readonly SelectableValueType[],
  enums: readonly EnumType[],
  currentConfig: NitroConfig
): { structs: StructType[]; enums: EnumType[] } {
  const localEnums = enums.filter(
    (type) => (type.sourceConfig ?? currentConfig).getCxxNamespace('c++') === currentConfig.getCxxNamespace('c++')
  )
  const localStructs = structs.filter(({ type }) => type.sourceConfig?.getCxxNamespace('c++') === currentConfig.getCxxNamespace('c++'))
  const enumNames = new Map(localEnums.map((type) => [type.enumName, type]))
  const structByName = new Map(localStructs.map(({ type }) => [type.structName, type]))
  const orderedStructs: StructType[] = []
  const visited = new Set<string>()
  const visiting = new Set<string>()
  const visit = (struct: StructType): void => {
    if (visited.has(struct.structName)) return
    if (visiting.has(struct.structName)) {
      throw new Error(`Recursive HarmonyOS struct definition is not supported: ${struct.structName}`)
    }
    visiting.add(struct.structName)
    for (const property of struct.properties) {
      for (const referenced of getReferencedTypes(property)) {
        const actual = unwrapType(referenced)
        if (actual instanceof StructType) {
          const dependency = structByName.get(actual.structName)
          if (dependency != null) visit(dependency)
        }
      }
    }
    visiting.delete(struct.structName)
    visited.add(struct.structName)
    orderedStructs.push(struct)
  }
  for (const struct of structByName.values()) visit(struct)
  return {
    structs: orderedStructs,
    enums: [...enumNames.values()].filter((type) => enumNames.has(type.enumName)),
  }
}
