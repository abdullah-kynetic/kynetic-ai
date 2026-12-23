-- SPEC-PR-02 (S2-01): seed the nine Phase 1 systems. DN-19 is open, so every price stays an editable setting row.
-- This function and its seed rows are the only place these numbers live; code never holds them.
CREATE FUNCTION seed_phase1_catalog(p_tenant uuid) RETURNS void LANGUAGE sql AS $$
 INSERT INTO pricing_catalog_items(tenant_id,key,name,phase,setup_cents,monthly_cents,needs_consent,status,sort_order)
 VALUES
  (p_tenant,'quote_follow_up','Quote follow-up',1,200000,40000,false,'approved',10),
  (p_tenant,'reactivation','Reactivation',1,150000,30000,true,'approved',20),
  (p_tenant,'speed_to_lead','Speed to lead with missed-call text-back',1,300000,60000,false,'draft',30),
  (p_tenant,'review_requests','Review requests',1,100000,20000,false,'approved',40),
  (p_tenant,'full_seo','Full SEO',1,250000,100000,false,'draft',50),
  (p_tenant,'ai_receptionist','AI receptionist (inbound calls only)',1,200000,50000,false,'draft',60),
  (p_tenant,'estimate_reminders','Estimate reminders',1,50000,10000,false,'draft',70),
  (p_tenant,'referral_requests','Referral requests',1,100000,20000,false,'draft',80),
  (p_tenant,'quote_calculator','Instant quote calculator',1,250000,30000,false,'draft',90)
 ON CONFLICT (tenant_id,key) DO NOTHING
$$;
--> statement-breakpoint
SELECT seed_phase1_catalog(tenant_id) FROM agency_workspaces;
