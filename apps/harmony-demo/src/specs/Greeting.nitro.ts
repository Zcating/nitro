import type { HybridObject } from 'react-native-nitro-modules'

/**
 * A minimal `HybridObject` that is implemented in C++ and exposed to ArkTS
 * through Node-API.
 *
 * It covers the two things the HarmonyOS target has to support:
 * - a regular function that takes an argument and returns a value
 * - an event that is pushed from native code to ArkTS
 */
export interface Greeting
  extends HybridObject<{
    harmony: 'c++'
  }> {
  /**
   * Greets the given name.
   */
  greet(name: string): string
  /**
   * Registers a listener that receives `greeting` events that are pushed from
   * native code.
   */
  onGreeting(listener: (message: string) => void): void
}
