import { UIAbility } from '@kit.AbilityKit'
import { window } from '@kit.ArkUI'

/**
 * The entry ability of the Nitro HarmonyOS demo app.
 *
 * It only loads the demo page - all the Nitro magic happens in `pages/Index.ets`.
 */
export default class EntryAbility extends UIAbility {
  onWindowStageCreate(windowStage: window.WindowStage): void {
    windowStage.loadContent('pages/Index')
  }
}
