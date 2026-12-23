# SPEC-S3-07: MMS viewing in the inbox (stub media store)

Step S3-07 in `docs/BUILD-CHECKLIST.md`. No migration. Real media storage and virus scanning wait for OQ-1-07-1.

## Behaviour

- Flag `MMS_VIEW_ENABLED` (default off). Off: a message with pictures shows the existing line "Picture received. Viewing pictures is not available yet."
- On: each picture shows as a labelled tile ("Picture 1 of 2") with its type. The tile is a stub: the portal never loads or links the provider's media address, so no unscanned file reaches a browser.
- Messages without media are unchanged. Unknown or missing types show as "Attachment".
- Only an `image/*` type is called a picture; audio, video and other types are named by kind.

## Acceptance

- SPEC-S3-07-A1: media rows without a type or with bad shapes yield "Attachment" tiles and never throw.
- SPEC-S3-07-A2: image, video, audio types are labelled by kind; "Picture 1 of 2" numbering counts only pictures.
- SPEC-S3-07-A3: the described items never contain the provider address.
- SPEC-S3-07-A4: empty or null media yields no tiles.
- SPEC-S3-07-A5: `MMS_VIEW_ENABLED` defaults to false in the env schema.
