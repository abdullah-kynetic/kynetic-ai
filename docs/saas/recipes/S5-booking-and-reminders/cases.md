# S5 test cases

Each case names what happens and what must follow. Flow tests in `crm/tests/flow/` prove the portal side; a case with no test yet says so.

## Cases
- S5-C1: Given a site visit booked from the public page with the text box ticked, expect a confirmation and two planned reminders.
- S5-C2: Given the visit is moved by the manage link, expect old reminders cancelled, new ones planned and one rescheduled message.
- S5-C3: Given the visit is cancelled, expect pending reminders cancelled and one cancelled message.
- S5-C4: Given a reminder becomes due after the visit was completed, expect it skipped and nothing sent.
- S5-C5: Given `BOOKING_REMINDERS_ENABLED=false`, expect reminder rows planned, each skipped with `disabled` when due, and nothing sent.
- S5-C6: Given the customer texted STOP, expect no further text reminder sent to that contact.
- S5-C7: Given the same `appointment.booked` delivered twice, expect one set of reminder rows.
