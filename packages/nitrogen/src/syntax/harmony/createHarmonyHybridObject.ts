import type { SourceFile } from '../SourceFile.js'
import type { HybridObjectSpec } from '../HybridObjectSpec.js'
import { createFileMetadataString } from '../helpers.js'
import { getHybridObjectName } from '../getHybridObjectName.js'
import type { Method } from '../Method.js'
import { NitroConfig } from '../../config/NitroConfig.js'
import {
  assertHarmonySupported,
  getEtsType,
  getHarmonyEvent,
  getNapiConversion,
  HARMONY_NAMESPACE,
  type HarmonyEvent,
} from './HarmonyTypes.js'

/**
 * Indents every single line of the given block (including the first one).
 */
function indentBlock(block: string, indentation: string): string {
  return block
    .split('\n')
    .map((line) => indentation + line)
    .join('\n')
}

/**
 * The C++ type of an event payload.
 */
function getPayloadCppType(event: HarmonyEvent): string {
  return getNapiConversion(event.payloadType).cppType
}

/**
 * Creates the C++ spec class of a HybridObject for the HarmonyOS platform.
 *
 * This class is JSI-free - it only describes the API of the HybridObject and
 * is exposed to ArkTS through Node-API.
 */
function createHarmonySpecHeader(spec: HybridObjectSpec): SourceFile {
  const name = getHybridObjectName(spec.name)
  const namespace = spec.config.getCxxNamespace('c++', 'harmony')

  const methods: string[] = []
  const events: string[] = []
  const members: string[] = []

  for (const method of spec.methods) {
    const event = getHarmonyEvent(method)
    if (event != null) {
      const payloadType = getPayloadCppType(event)
      events.push(
        `
/**
 * Registers the listener that receives \`${event.name}\` events.
 * This is called by the generated Node-API glue - don't call this yourself.
 */
void ${event.listenerSetterName}(std::function<void(${payloadType})> listener) {
  _${event.name}Listener = std::move(listener);
}

/**
 * Emits a \`${event.name}\` event to the registered listener (if there is one).
 * Call this from your implementation to push an event to ArkTS.
 */
void ${event.emitterName}(${payloadType} payload) {
  if (_${event.name}Listener) {
    _${event.name}Listener(std::move(payload));
  }
}
      `.trim()
      )
      members.push(
        `std::function<void(${payloadType})> _${event.name}Listener;`
      )
      continue
    }

    assertHarmonySupported(
      method.returnType,
      `Method "${spec.name}.${method.name}"`
    )
    for (const parameter of method.parameters) {
      assertHarmonySupported(
        parameter.type,
        `Parameter "${spec.name}.${method.name}.${parameter.name}"`
      )
    }
    methods.push(
      `
/**
 * \`${method.jsSignature}\`
 */
${method.getCode('c++', { virtual: true })}
    `.trim()
    )
  }

  const includes = [
    '#include <functional>',
    '#include <memory>',
    '#include <string>',
    '#include <utility>',
    '#include <vector>',
  ]

  return {
    content: `
${createFileMetadataString(`${name.HybridTSpec}.hpp`)}

#pragma once

${includes.join('\n')}

namespace ${namespace} {

  /**
   * An abstract base class for \`${spec.name}\`
   * Inherit this class to create instances of \`${name.HybridT}\` in C++.
   *
   * Unlike the C++ HybridObjects of iOS and Android, this class does not use JSI -
   * it is exposed to ArkTS through Node-API.
   */
  class ${name.HybridTSpec} {
  public:
    virtual ~${name.HybridTSpec}() = default;

    // Methods
${indentBlock(methods.join('\n\n'), '    ')}

    // Events
${indentBlock(events.join('\n\n'), '    ')}

  private:
${indentBlock(members.join('\n'), '    ')}
  };

} // namespace ${namespace}
    `,
    language: 'c++',
    name: `${name.HybridTSpec}.hpp`,
    platform: 'harmony',
    subdirectory: [],
  }
}

/**
 * Creates the Node-API glue that exposes a HybridObject to ArkTS.
 */
function createHarmonyNapiFiles(
  spec: HybridObjectSpec,
  implementationClassName: string
): SourceFile[] {
  const name = getHybridObjectName(spec.name)
  const namespace = spec.config.getCxxNamespace('c++', 'harmony')

  const methods: Method[] = []
  const events: HarmonyEvent[] = []
  for (const method of spec.methods) {
    const event = getHarmonyEvent(method)
    if (event != null) {
      events.push(event)
    } else {
      methods.push(method)
    }
  }

  // The state that is attached to the JavaScript object.
  const listenerMembers = events.map(
    (event) =>
      `std::shared_ptr<${HARMONY_NAMESPACE}::ThreadSafeFunction<${getPayloadCppType(
        event
      )}>> _${event.name}Listener;`
  )

  // The NAPI callbacks for all regular methods.
  const methodCallbacks: string[] = []
  const propertyDescriptors: string[] = []
  for (const method of methods) {
    const returnConversion =
      method.returnType.kind === 'void'
        ? null
        : getNapiConversion(method.returnType)

    const parameterConversions = method.parameters.map((parameter) =>
      getNapiConversion(parameter.type)
    )

    // Note: `napi_get_cb_info` does not include `this` in the argument list -
    // it is passed separately via `thisArg`.
    const argumentCount = method.parameters.length
    const argumentNames = method.parameters.map((_, index) => `args[${index}]`)
    const parameterNames = method.parameters.map((p) => p.name)

    const callbackName = `${method.name[0]!.toUpperCase()}${method.name.slice(1)}`

    methodCallbacks.push(
      `
napi_value ${callbackName}(napi_env env, napi_callback_info info) {
  size_t argc = ${argumentCount};
  napi_value args[${Math.max(argumentCount, 1)}] = { ${method.parameters
    .map(() => 'nullptr')
    .join(', ')} };
  napi_value thisArg = nullptr;
  napi_get_cb_info(env, info, &argc, args, &thisArg, nullptr);

  ${name.HybridTSpec}State* state = getState(env, thisArg);
  if (state == nullptr) {
    return nullptr;
  }
  if (argc < ${argumentCount}) {
    ${HARMONY_NAMESPACE}::throwNapiError(env, "${method.name}() expects ${method.parameters.length} argument(s)!");
    return nullptr;
  }

${indentBlock(
  method.parameters
    .map(
      (_parameter, index) =>
        `${parameterConversions[index]!.cppType} ${parameterNames[index]} = ${parameterConversions[
          index
        ]!.fromNapi(argumentNames[index]!)};`
    )
    .join('\n'),
  '  '
)}
  ${returnConversion == null ? '' : `${returnConversion.cppType} result = `}state->hybrid->${method.name}(${parameterNames.join(', ')});
  ${returnConversion == null ? `return ${HARMONY_NAMESPACE}::undefinedToNapi(env);` : `return ${returnConversion.toNapi('result')};`}
}
    `.trim()
    )

    propertyDescriptors.push(
      `    { "${method.name}", nullptr, ${callbackName}, nullptr, nullptr, nullptr, napi_default_method, nullptr },`
    )
  }

  // The NAPI callbacks for all events.
  const eventCallbacks: string[] = []
  for (const event of events) {
    const callbackName = `${event.name[0]!.toUpperCase()}${event.name.slice(1)}Listener`
    const payloadType = getPayloadCppType(event)

    eventCallbacks.push(
      `
napi_value ${callbackName}(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1] = { nullptr };
  napi_value thisArg = nullptr;
  napi_get_cb_info(env, info, &argc, args, &thisArg, nullptr);

  ${name.HybridTSpec}State* state = getState(env, thisArg);
  if (state == nullptr) {
    return nullptr;
  }
  if (argc < 1) {
    ${HARMONY_NAMESPACE}::throwNapiError(env, "${event.methodName}() expects 1 argument (the listener)!");
    return nullptr;
  }
  napi_valuetype listenerType = napi_undefined;
  napi_typeof(env, args[0], &listenerType);
  if (listenerType != napi_function) {
    ${HARMONY_NAMESPACE}::throwNapiError(env, "${event.methodName}() expects a function as its first argument!");
    return nullptr;
  }

  auto listener = ${HARMONY_NAMESPACE}::ThreadSafeFunction<${payloadType}>::create(env, args[0], "${spec.name}.${event.name}");
  if (listener == nullptr) {
    return nullptr;
  }
  state->_${event.name}Listener = listener;
  state->hybrid->${event.listenerSetterName}([listener](${payloadType} payload) {
    listener->call(std::move(payload));
  });

  return ${HARMONY_NAMESPACE}::undefinedToNapi(env);
}
    `.trim()
    )

    propertyDescriptors.push(
      `    { "${event.methodName}", nullptr, ${callbackName}, nullptr, nullptr, nullptr, napi_default_method, nullptr },`
    )
  }

  const headerCode = `
${createFileMetadataString(`${name.HybridTSpec}NAPI.hpp`)}

#pragma once

#include "napi/native_api.h"

namespace ${namespace} {

  /**
   * Creates a new \`${spec.name}\` HybridObject and exposes it to ArkTS.
   * This is called by the generated Node-API module.
   */
  napi_value create${name.HybridT}(napi_env env, napi_callback_info info);

} // namespace ${namespace}
  `

  const cppCode = `
${createFileMetadataString(`${name.HybridTSpec}NAPI.cpp`)}

#include "${name.HybridTSpec}NAPI.hpp"
#include "${name.HybridTSpec}.hpp"
#include "NitroHarmony.hpp"
#include "${implementationClassName}.hpp"

#include <memory>
#include <string>
#include <utility>

namespace ${namespace} {

namespace {

/**
 * The JavaScript-facing state of a \`${spec.name}\` HybridObject.
 */
struct ${name.HybridTSpec}State {
  /** The native implementation of the HybridObject. */
  std::shared_ptr<${name.HybridTSpec}> hybrid;
${indentBlock(listenerMembers.join('\n'), '  ')}
};

/**
 * Reads the state that is attached to the given JavaScript object.
 */
${name.HybridTSpec}State* getState(napi_env env, napi_value thisArg) {
  void* data = nullptr;
  if (napi_unwrap(env, thisArg, &data) != napi_ok || data == nullptr) {
    ${HARMONY_NAMESPACE}::throwNapiError(env, "This ${spec.name} HybridObject is not initialized!");
    return nullptr;
  }
  return static_cast<${name.HybridTSpec}State*>(data);
}

${indentBlock(methodCallbacks.join('\n\n'), '  ')}

${indentBlock(eventCallbacks.join('\n\n'), '  ')}

} // namespace

napi_value create${name.HybridT}(napi_env env, napi_callback_info info) {
  auto state = std::make_unique<${name.HybridTSpec}State>();
  state->hybrid = std::make_shared<${implementationClassName}>();

  napi_value result = nullptr;
  napi_create_object(env, &result);

  napi_property_descriptor properties[] = {
${propertyDescriptors.join('\n')}
  };
  napi_define_properties(env, result, sizeof(properties) / sizeof(properties[0]), properties);

  napi_status status = napi_wrap(env, result, state.get(), [](napi_env, void* data, void*) {
    delete static_cast<${name.HybridTSpec}State*>(data);
  }, nullptr, nullptr);
  if (status != napi_ok) {
    ${HARMONY_NAMESPACE}::throwNapiError(env, "Failed to create the ${spec.name} HybridObject!");
    return nullptr;
  }
  state.release();

  return result;
}

} // namespace ${namespace}
  `

  return [
    {
      content: headerCode,
      language: 'c++',
      name: `${name.HybridTSpec}NAPI.hpp`,
      platform: 'harmony',
      subdirectory: [],
    },
    {
      content: cppCode,
      language: 'c++',
      name: `${name.HybridTSpec}NAPI.cpp`,
      platform: 'harmony',
      subdirectory: [],
    },
  ]
}

/**
 * Creates the ArkTS class that wraps a HybridObject.
 */
function createHarmonyEtsFile(spec: HybridObjectSpec): SourceFile {
  const name = getHybridObjectName(spec.name)
  const moduleName = NitroConfig.current.getHarmonyModuleName()

  const methods: string[] = []
  const eventListeners: string[] = []
  const eventMethods: string[] = []

  for (const method of spec.methods) {
    const event = getHarmonyEvent(method)
    if (event != null) {
      const payloadType = getEtsType(event.payloadType)
      const listenerTypeName = `${event.name[0]!.toUpperCase()}${event.name.slice(1)}Listener`
      eventListeners.push(
        `
/**
 * The listener that receives \`${event.name}\` events pushed from native code.
 */
export type ${listenerTypeName} = (payload: ${payloadType}) => void
      `.trim()
      )
      eventMethods.push(
        `
/**
 * Registers a listener that receives \`${event.name}\` events pushed from native code.
 */
${method.name}(listener: ${listenerTypeName}): void {
  this.native.${method.name}(listener);
}
      `.trim()
      )
      continue
    }

    const parameters = method.parameters
      .map((parameter) => `${parameter.name}: ${getEtsType(parameter.type)}`)
      .join(', ')
    const returnType = getEtsType(method.returnType)
    methods.push(
      `
/**
 * \`${method.jsSignature}\`
 */
${method.name}(${parameters}): ${returnType} {
  return this.native.${method.name}(${method.parameters.map((p) => p.name).join(', ')});
}
    `.trim()
    )
  }

  const code = `
${createFileMetadataString(`${name.HybridT}.ets`, '//')}

import { create${name.HybridT} } from 'lib${moduleName}.so'

${eventListeners.join('\n\n')}

/**
 * \`${spec.name}\` - a HybridObject that is implemented in C++ and exposed to
 * ArkTS through Node-API.
 */
export class ${name.HybridT} {
  private readonly native = create${name.HybridT}()

${indentBlock(methods.join('\n\n'), '  ')}

${indentBlock(eventMethods.join('\n\n'), '  ')}
}
  `

  return {
    content: code,
    language: 'ets',
    name: `${name.HybridT}.ets`,
    platform: 'harmony',
    subdirectory: [],
  }
}

/**
 * Creates the TypeScript declarations for the native module that hosts the
 * generated Node-API glue.
 */
function createHarmonyNativeModuleTypes(spec: HybridObjectSpec): SourceFile {
  const name = getHybridObjectName(spec.name)
  const moduleName = NitroConfig.current.getHarmonyModuleName()

  const methods: string[] = []
  for (const method of spec.methods) {
    const event = getHarmonyEvent(method)
    if (event != null) {
      const payloadType = getEtsType(event.payloadType)
      methods.push(
        `  ${method.name}(listener: (payload: ${payloadType}) => void): void;`
      )
      continue
    }
    const parameters = method.parameters
      .map((parameter) => `${parameter.name}: ${getEtsType(parameter.type)}`)
      .join(', ')
    const returnType = getEtsType(method.returnType)
    methods.push(`  ${method.name}(${parameters}): ${returnType};`)
  }

  const code = `
${createFileMetadataString('index.d.ts', '//')}

/**
 * The native (Node-API) representation of the \`${spec.name}\` HybridObject.
 */
export interface Native${name.HybridT} {
${methods.join('\n')}
}

/**
 * Creates a new native \`${spec.name}\` HybridObject.
 */
export function create${name.HybridT}(): Native${name.HybridT};
  `

  return {
    content: code,
    language: 'ets',
    name: 'index.d.ts',
    platform: 'harmony',
    subdirectory: ['types', `lib${moduleName}`],
  }
}

/**
 * Creates all files that Nitrogen generates for a HybridObject on the
 * HarmonyOS platform.
 *
 * If the HybridObject is not registered in the \`autolinking\` section of the
 * \`nitro.json\` config, only the C++ spec class is generated - without an
 * implementation, there is nothing to expose to ArkTS.
 */
export function createHarmonyHybridObject(
  spec: HybridObjectSpec,
  implementationClassName: string | undefined
): SourceFile[] {
  const files: SourceFile[] = [createHarmonySpecHeader(spec)]
  if (implementationClassName == null) {
    return files
  }
  files.push(...createHarmonyNapiFiles(spec, implementationClassName))
  files.push(createHarmonyEtsFile(spec))
  files.push(createHarmonyNativeModuleTypes(spec))
  return files
}
