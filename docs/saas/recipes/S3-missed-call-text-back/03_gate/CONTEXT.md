# Gate

## Inputs
The caller's contact, consent and DNC rows, quiet hours, tenant pauses and caps.

## Process
The job calls the send path, which runs `checkOutbound` with module `missed_call_textback` at send time.

## Outputs
Allowed, or denied with a reason code on the contact.

## Human check
Check `sms_not_approved` denials in the first week: it means the client's number is not approved for texting yet.
