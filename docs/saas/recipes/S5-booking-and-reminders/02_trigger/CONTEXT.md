# Trigger

## Inputs
`appointment.booked`, `appointment.updated` or `appointment.cancelled` with `appointmentId`.

## Process
Booked plans the confirmation and reminders. Updated cancels the old pending rows and plans new ones. Cancelled cancels pending rows and sends one cancelled message.

## Outputs
`appointment_reminders` rows, one per message, unique per appointment, kind and due time.

## Human check
None per run.
