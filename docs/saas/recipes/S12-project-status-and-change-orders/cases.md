# S12 test cases

Each case names what happens and what must follow. None has a test yet; each becomes a flow test when the workflow is built.

## Cases
- S12-C1: Given a job moved to In progress, a stage the client chose, expect one dry run, then one update allowed by the gate.
- S12-C2: Given a job moved to a stage the client did not choose, expect nothing sent and the run reported as skipped.
- S12-C3: Given the same hook delivered twice, expect one message, the second answer marked replayed.
- S12-C4: Given a hook with a bad signature or a timestamp older than 300 seconds, expect it rejected and nothing sent.
- S12-C5: Given the recipe is off for this client, expect the run to stop after the settings read.
- S12-C6: Given a contact who texted STOP, expect a denied decision with `opted_out` and nothing sent.
- S12-C7: Given a change order the owner has not approved, expect no notice to the customer.
- S12-C8: Given the n8n workflow holds no provider keys, expect every send attempt to go through the portal endpoint or not at all.
