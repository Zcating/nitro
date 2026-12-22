import { hilog } from '@kit.PerformanceAnalysisKit'
import { HybridGreeting } from '../nitro/HybridGreeting'

const DOMAIN: number = 0x0d00
const TAG: string = 'NitroHarmonyDemo'

/**
 * The demo page of the Nitro HarmonyOS app.
 *
 * It calls a function on the `HybridGreeting` HybridObject (which is implemented
 * in C++ and exposed through Node-API) and registers a listener that receives
 * the `greeting` event that is pushed from native code.
 */
@Entry
@Component
struct Index {
  @State greeting: string = 'Waiting for the native greeting...'
  @State event: string = 'Waiting for the native event...'

  aboutToAppear(): void {
    const greeting = new HybridGreeting()

    // 1. Register a listener for the `greeting` event that native code pushes.
    greeting.onGreeting((message: string) => {
      hilog.warn(DOMAIN, TAG, 'NITRO_HARMONY_EVENT_MARKER received event: %{public}s', message)
      this.event = message
    })

    // 2. Call the hybrid function - the return value comes from C++.
    const result = greeting.greet('Nitro')
    hilog.warn(DOMAIN, TAG, 'NITRO_HARMONY_CALL_MARKER greet() returned: %{public}s', result)
    this.greeting = result
  }

  build() {
    Column({ space: 12 }) {
      Text('Nitro HarmonyOS demo')
        .fontSize(24)
        .fontWeight(FontWeight.Bold)
      Text(this.greeting)
        .fontSize(18)
      Text(this.event)
        .fontSize(18)
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center)
    .alignItems(HorizontalAlign.Center)
  }
}
