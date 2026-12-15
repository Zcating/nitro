import { type HybridObject } from 'nitro-core'

export * from '#nitro/Greeting'

/**
 * A minimal `HybridObject` that is implemented in C++ and exposed to ArkTS
 * through Node-API.
 *
 * It covers the two things the HarmonyOS target has to support:
 * - a regular function that takes an argument and returns a value
 * - a callback that is pushed from native code to ArkTS
 */
export declare class Greeting extends HybridObject {
  public constructor()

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
