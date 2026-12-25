import type { Raw } from '../html'
import type { ModuleId, Prospect } from '../schema'

export interface ModuleCtx {
  p: Prospect
  loom: boolean
}
export interface DemoModule {
  id: ModuleId
  label: string
  /** One line shown under the title and in the builder. */
  blurb: string
  addon?: boolean
  render(ctx: ModuleCtx): Raw
  /** Wire up interactivity after the HTML is in the page. */
  mount?(root: HTMLElement, ctx: ModuleCtx): void
}
