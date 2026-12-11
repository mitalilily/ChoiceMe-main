# Public carrier branding

- Shiprocket remains the private integration key. Credentials, courier IDs, journals, tracking, wallet pricing and account ownership are unchanged.
- Courier 15143 displays as **INDIAPOST BUSINESS**. Other India Post services keep their own service names; they are not merged or assigned 15143.
- Repeated provider suffixes are removed by the client/admin/server presentation helpers. The administrator connection is labelled **Carrier Network**.
- India Post uses the supplied-reference icon. The backend build packages it alongside compiled PDF code via `scripts/copy-brand-assets.cjs`.
- New labels use the existing ChoiceMee renderer with the real carrier name/icon, existing AWB/barcode, saved sender/contact details and seller label preferences. Document failure must not retry a carrier booking.
- Manifest generation still requires a confirmed carrier manifest response. The portal publishes a ChoiceMee handover copy containing the confirmed shipment AWBs; it does not create replacement shipments or change their status.
- `node scripts/ops/check-carrier-branding.cjs` verifies naming across all three applications, provider-ID collisions, immutability, PDF text/page count and the mocked carrier-confirmation/upload sequence. No live carrier writes occur.
- `node scripts/ops/refresh-carrier-label-branding.cjs` is a dry run by default. Applying requires `--apply` and an absolute `CHOICEMEE_LABEL_BACKUP` path. It saves the original order snapshots, retains old storage objects, verifies newly uploaded PDFs and updates only the label key with an optimistic row fingerprint.

Presentation names must never be substituted for internal API provider keys, used to alter seller rate cards, or used to rewrite shipment identifiers.
