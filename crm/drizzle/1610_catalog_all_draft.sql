-- S4-F2 (Abdullah 2026-12-23): no list price was ever approved. Prices are value-based from the audit; list prices
-- are only starting points. Every catalog row returns to draft, and the seed function now seeds all nine as draft.
CREATE OR REPLACE FUNCTION seed_phase1_catalog(p_tenant uuid) RETURNS void LANGUAGE sql AS $$
 INSERT INTO pricing_catalog_items(tenant_id,key,name,phase,setup_cents,monthly_cents,needs_consent,status,sort_order)
 VALUES
  (p_tenant,'quote_follow_up','Quote follow-up',1,200000,40000,false,'draft',10),
  (p_tenant,'reactivation','Reactivation',1,150000,30000,true,'draft',20),
  (p_tenant,'speed_to_lead','Speed to lead with missed-call text-back',1,300000,60000,false,'draft',30),
  (p_tenant,'review_requests','Review requests',1,100000,20000,false,'draft',40),
  (p_tenant,'full_seo','Full SEO',1,250000,100000,false,'draft',50),
  (p_tenant,'ai_receptionist','AI receptionist (inbound calls only)',1,200000,50000,false,'draft',60),
  (p_tenant,'estimate_reminders','Estimate reminders',1,50000,10000,false,'draft',70),
  (p_tenant,'referral_requests','Referral requests',1,100000,20000,false,'draft',80),
  (p_tenant,'quote_calculator','Instant quote calculator',1,250000,30000,false,'draft',90)
 ON CONFLICT (tenant_id,key) DO NOTHING
$$;
--> statement-breakpoint
UPDATE pricing_catalog_items SET status='draft', updated_at=now()
 WHERE status<>'draft' AND key IN ('quote_follow_up','reactivation','speed_to_lead','review_requests','full_seo','ai_receptionist','estimate_reminders','referral_requests','quote_calculator');
