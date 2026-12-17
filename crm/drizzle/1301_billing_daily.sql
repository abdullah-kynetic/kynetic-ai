-- SPEC-3-02 section 6: the billing.daily job walks past-due and grace subscriptions across clients.
-- Cross-tenant by nature, so it is one narrow SECURITY DEFINER function for the worker (role system),
-- like billing_route_customer. It returns ids only; the job then works inside each client's tenant context.
CREATE FUNCTION billing_due_subscriptions()
RETURNS TABLE (tenant_id uuid, subscription_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF app_role() <> 'system' THEN
    RAISE EXCEPTION 'system only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT s.tenant_id, s.id FROM billing_subscriptions s
    WHERE s.state IN ('past_due', 'grace') ORDER BY s.tenant_id, s.id;
END $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO kynetic_rollup;
--> statement-breakpoint
ALTER FUNCTION billing_due_subscriptions() OWNER TO kynetic_rollup;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM kynetic_rollup;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION billing_due_subscriptions() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION billing_due_subscriptions() TO kynetic_worker;
