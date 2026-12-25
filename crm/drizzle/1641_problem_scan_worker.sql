-- The worker runs queued problem scans (queue problemscan.run) under the system role.
CREATE POLICY system_all ON problem_scans FOR ALL TO kynetic_worker
  USING (app_role() = 'system') WITH CHECK (app_role() = 'system');
