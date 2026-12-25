-- Playbook alignment (2026-12-25, draft, nothing approved). Seven catalog systems instead of nine:
--  * AI receptionist (inbound calls) is bundled into Speed to Lead, so it is no longer a standalone Phase 1 row.
--  * Estimate reminders are grouped under Quote follow-up, so they are no longer a standalone row.
--  * Full SEO moves to add-ons.
--  * The instant quote calculator is a custom-project wedge, not a core Phase 1 system.
-- Prices are unchanged and stay editable draft settings. The modules for the bundled systems still exist.
ALTER TABLE pricing_catalog_items ADD COLUMN placement text NOT NULL DEFAULT 'core';
--> statement-breakpoint
ALTER TABLE pricing_catalog_items ADD CONSTRAINT pricing_catalog_items_placement_check
  CHECK (placement IN ('core','add_on','custom_project'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION seed_phase1_catalog(p_tenant uuid) RETURNS void LANGUAGE sql AS $$
 INSERT INTO pricing_catalog_items(tenant_id,key,name,phase,setup_cents,monthly_cents,needs_consent,status,sort_order,placement)
 VALUES
  (p_tenant,'quote_follow_up','Quote follow-up (includes estimate reminders)',1,200000,40000,false,'draft',10,'core'),
  (p_tenant,'reactivation','Reactivation',1,150000,30000,true,'draft',20,'core'),
  (p_tenant,'speed_to_lead','Speed to Lead (includes missed-call text-back and inbound call answering)',1,300000,60000,false,'draft',30,'core'),
  (p_tenant,'review_requests','Review requests',1,100000,20000,false,'draft',40,'core'),
  (p_tenant,'referral_requests','Referral requests',1,100000,20000,false,'draft',80,'core'),
  (p_tenant,'full_seo','Full SEO (add-on)',1,250000,100000,false,'draft',50,'add_on'),
  (p_tenant,'quote_calculator','Instant quote calculator (custom-project wedge)',1,250000,30000,false,'draft',90,'custom_project')
 ON CONFLICT (tenant_id,key) DO NOTHING
$$;
--> statement-breakpoint
-- Existing workspaces: drop the two folded-in drafts, relabel the rest. A name is only changed while it still
-- holds the old seed name, so a hand edit survives.
DELETE FROM pricing_catalog_items WHERE status='draft' AND key IN ('ai_receptionist','estimate_reminders');
--> statement-breakpoint
UPDATE pricing_catalog_items SET placement='add_on', name='Full SEO (add-on)', updated_at=now()
 WHERE key='full_seo' AND name='Full SEO';
--> statement-breakpoint
UPDATE pricing_catalog_items SET placement='custom_project', name='Instant quote calculator (custom-project wedge)', updated_at=now()
 WHERE key='quote_calculator' AND name='Instant quote calculator';
--> statement-breakpoint
UPDATE pricing_catalog_items SET name='Quote follow-up (includes estimate reminders)', updated_at=now()
 WHERE key='quote_follow_up' AND name='Quote follow-up';
--> statement-breakpoint
UPDATE pricing_catalog_items SET name='Speed to Lead (includes missed-call text-back and inbound call answering)', updated_at=now()
 WHERE key='speed_to_lead' AND name='Speed to lead with missed-call text-back';
