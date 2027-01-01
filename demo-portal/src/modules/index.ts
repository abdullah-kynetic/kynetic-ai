import type { ModuleId } from '../schema'
import { quoteFollowUp, reactivation, referralRequests, reviewRequests, speedToLead } from './lead'
import { fullSeo, managedAiTeam, morningDashboard } from './team'
import { competitorAds, instantQuote, roomRemodelPreview } from './tools'
import type { DemoModule } from './types'

export const REGISTRY: Record<ModuleId, DemoModule> = {
  speed_to_lead: speedToLead,
  quote_follow_up: quoteFollowUp,
  reactivation,
  review_requests: reviewRequests,
  referral_requests: referralRequests,
  instant_quote: instantQuote,
  room_remodel_preview: roomRemodelPreview,
  competitor_ads: competitorAds,
  managed_ai_team: managedAiTeam,
  morning_dashboard: morningDashboard,
  full_seo: fullSeo,
}
export type { DemoModule, ModuleCtx } from './types'
