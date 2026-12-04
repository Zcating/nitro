import type { Method } from '../Method.js'
import type { Type } from '../types/Type.js'
import { getTypeAs } from '../types/getTypeAs.js'
import { ArrayType } from '../types/ArrayType.js'
import { FunctionType } from '../types/FunctionType.js'
import { NamedWrappingType } from '../types/NamedWrappingType.js'
import { capitalizeName } from '../../utils.js'

/**
 * The C++ namespace that contains all Node-API helpers of the HarmonyOS target.
 */
export const HARMONY_NAMESPACE = 'margelo::nitro::harmony'

/**
 * The primitive types that can be passed between ArkTS and C++ via Node-API.
 */
export type HarmonyPrimitive = 'string' | 'number' | 'boolean'

/**
 * Checks whether the given type is a primitive that can be passed between
 * ArkTS and C++ via Node-API.
 */
export function isHarmonyPrimitive(
  type: Type
): type is Type & { kind: HarmonyPrimitive } {
  return (
    type.kind === 'string' || type.kind === 'number' || type.kind === 'boolean'
  )
}

/**
 * Throws an error if the given type cannot be represented on the HarmonyOS platform.
 */
export function assertHarmonySupported(type: Type, context: string): void {
  switch (type.kind) {
    case 'string':
    case 'number':
    case 'boolean':
    case 'void':
      return
    case 'array': {
      const array = getTypeAs(type, ArrayType)
      assertHarmonySupported(array.itemType, context)
      return
    }
    default:
      throw new Error(
        `Type "${type.kind}" is not supported on the HarmonyOS platform yet! (${context})`
      )
  }
}

/**
 * Returns the ArkTS type of the given Nitro type.
 */
export function getEtsType(type: Type): string {
  switch (type.kind) {
    case 'string':
      return 'string'
    case 'number':
      return 'number'
    case 'boolean':
      return 'boolean'
    case 'void':
      return 'void'
    case 'array': {
      const array = getTypeAs(type, ArrayType)
      return `${getEtsType(array.itemType)}[]`
    }
    default:
      throw new Error(`Type "${type.kind}" cannot be represented in ArkTS yet!`)
  }
}

/**
 * Describes how a Nitro type is converted between ArkTS and C++.
 */
export interface NapiConversion {
  /**
   * The C++ type of the value.
   */
  cppType: string
  /**
   * Converts the given `napi_value` expression into the C++ type.
   */
  fromNapi: (value: string) => string
  /**
   * Converts the given C++ expression into a `napi_value`.
   */
  toNapi: (value: string) => string
}

/**
 * Returns the Node-API conversion of the given Nitro type.
 */
export function getNapiConversion(type: Type): NapiConversion {
  switch (type.kind) {
    case 'string':
      return {
        cppType: 'std::string',
        fromNapi: (value) =>
          `${HARMONY_NAMESPACE}::stringFromNapi(env, ${value})`,
        toNapi: (value) => `${HARMONY_NAMESPACE}::stringToNapi(env, ${value})`,
      }
    case 'number':
      return {
        cppType: 'double',
        fromNapi: (value) =>
          `${HARMONY_NAMESPACE}::numberFromNapi(env, ${value})`,
        toNapi: (value) => `${HARMONY_NAMESPACE}::numberToNapi(env, ${value})`,
      }
    case 'boolean':
      return {
        cppType: 'bool',
        fromNapi: (value) =>
          `${HARMONY_NAMESPACE}::booleanFromNapi(env, ${value})`,
        toNapi: (value) => `${HARMONY_NAMESPACE}::booleanToNapi(env, ${value})`,
      }
    case 'array': {
      const array = getTypeAs(type, ArrayType)
      const item = getNapiConversion(array.itemType)
      return {
        cppType: `std::vector<${item.cppType}>`,
        fromNapi: (value) =>
          `${HARMONY_NAMESPACE}::arrayFromNapi<${item.cppType}>(env, ${value}, ` +
          `[](napi_env env, napi_value value) { return ${item.fromNapi('value')}; })`,
        toNapi: (value) =>
          `${HARMONY_NAMESPACE}::arrayToNapi(env, ${value}, ` +
          `[](napi_env env, const ${item.cppType}& value) { return ${item.toNapi('value')}; })`,
      }
    }
    default:
      throw new Error(
        `Type "${type.kind}" cannot be converted between ArkTS and C++ yet!`
      )
  }
}

/**
 * Describes an event that can be pushed from native code to ArkTS.
 */
export interface HarmonyEvent {
  /**
   * The name of the event, e.g. `greeting`.
   */
  name: string
  /**
   * The name of the method that registers the listener, e.g. `onGreeting`.
   */
  methodName: string
  /**
   * The name of the C++ method that registers a listener, e.g. `setGreetingListener`.
   */
  listenerSetterName: string
  /**
   * The name of the C++ method that emits the event, e.g. `emitGreeting`.
   */
  emitterName: string
  /**
   * The type of the payload that is passed to the listener.
   */
  payloadType: Type
}

/**
 * If the given method is an event (a method that only takes a callback),
 * this returns information about the event. Otherwise, this returns `undefined`.
 */
export function getHarmonyEvent(method: Method): HarmonyEvent | undefined {
  if (method.parameters.length !== 1) {
    return undefined
  }
  const parameter = method.parameters[0]!
  if (parameter.type.kind !== 'function') {
    return undefined
  }

  const callback = getTypeAs(parameter.type, FunctionType)
  if (callback.returnType.kind !== 'void') {
    throw new Error(
      `Event listener "${method.name}" must return void! ` +
        `Event listeners on the HarmonyOS platform cannot return a value.`
    )
  }
  if (callback.parameters.length !== 1) {
    throw new Error(
      `Event listener "${method.name}" must take exactly one parameter (the event payload) ` +
        `on the HarmonyOS platform!`
    )
  }

  const payloadType = getTypeAs(callback.parameters[0]!, NamedWrappingType).type
  assertHarmonySupported(payloadType, `Event listener "${method.name}"`)

  const rawName =
    method.name.startsWith('on') && method.name.length > 2
      ? method.name.slice(2)
      : method.name
  const name = rawName.charAt(0).toLowerCase() + rawName.slice(1)
  const capitalized = capitalizeName(name)

  return {
    name,
    methodName: method.name,
    listenerSetterName: `set${capitalized}Listener`,
    emitterName: `emit${capitalized}`,
    payloadType,
  }
}
