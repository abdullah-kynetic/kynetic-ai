// Playbook alignment (2026-12-25). Pure labels for where a catalog system sits. No price lives here.
export type Placement = 'core' | 'add_on' | 'custom_project';

export const PLACEMENT_LABEL: Record<Placement, string> = {
  core: 'Core Phase 1 system',
  add_on: 'Add-on',
  custom_project: 'Custom-project wedge'
};

export const PLACEMENT_ORDER: Placement[] = ['core', 'add_on', 'custom_project'];

/** The monthly fee is a Managed AI Team fee: Kynetic runs the systems, the client does not log into software. */
export const MANAGED_AI_TEAM_LABEL = 'Managed AI Team';
export const MANAGED_AI_TEAM_NOTE =
  'The monthly fee is the Managed AI Team: Kynetic runs these systems for the client.';

/** Systems whose module still exists but is sold inside another catalog system. */
export const BUNDLED_INTO: Record<string, string> = {
  ai_receptionist: 'speed_to_lead',
  estimate_reminders: 'quote_follow_up'
};
