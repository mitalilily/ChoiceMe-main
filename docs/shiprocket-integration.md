# Shiprocket integration

Snapshot: 5 December 2026. Source: [official API collection](https://apidocs.shiprocket.in/).

## Workflow and activation

Admin → Courier Credentials → Shiprocket accepts API-user email/password, verifies before saving and never returns passwords/tokens. Refresh Couriers loads services with provider identity preserved. New catalog services are enabled; subsequent refreshes preserve admin toggles. **Seller-plan rate cards must be configured by the administrator**; carrier cost never becomes the seller price automatically. Live serviceability is required before showing or booking a carrier.

Domestic forward and reverse shipments use existing seller ownership, warehouse, package, wallet debit, invoice and label flows. Warehouse contact is used, grams are converted to kilograms, and COD/prepaid mapping is explicit. Carrier steps have a durable operation journal and per-seller/order lock. Ambiguous writes block retries until reconciled, rather than risking duplicate paid shipments. Pickup failures after AWB creation must be reconciled using that same shipment, not rebooked. Manifest and pickup actions use Shiprocket IDs. Confirmed cancellations use the existing once-only original-debit refund; accepted-but-pending cancellation does not refund. Confirmed delivery feeds existing COD-remittance reconciliation; a carrier wallet is not the seller wallet.

Tracking polls authenticated Shiprocket data every three minutes and records local tracking/NDR events. Unknown statuses do not imply delivery. The secure callback route is /api/webhooks/carrier-events with x-api-key authentication; callbacks trigger authenticated reconciliation rather than trusting supplied status. A generated secret is stored privately. **Shiprocket portal webhook registration is a separate operator step, not asserted to be complete. Polling does not require it.**

All 93 published request variants below are addressable through the administrator-only API Operations console and POST /api/admin/couriers/shiprocket/operations/:operation. Request envelope: {path,query,body}; use the path parameter names below. Mutations additionally require confirm equal to the operation ID. CSV operations accept multipart file plus JSON input envelope. Hosts, methods and paths are fixed; caller URLs and headers are not accepted. Tokens stay server-side. Errors are sanitized; mutations never automatically retry. Safe GETs may refresh expired authentication once.

International, hyperlocal, exchange, KYC/bank, catalog/channel/inventory, financial reports and account maintenance operations are available in this admin console with documented fields. They are **not** a claim that the domestic seller form supports international/customs or hyperlocal fields. Direct account operations do not create local seller orders or debit/credit ChoiceMee wallets; use normal booking for those actions. Account-wide writes affect real production data and require explicit action-time acknowledgement.

## Automatic warehouse registration and edits

### 11 December: seller-isolated pickup versions

Same-name warehouses no longer block each other. Verified current mappings remain
usable without the bulk-sync lock. A collision or an edited physical/contact/GPS
version uses a deterministic 35-character carrier reference scoped to the seller,
warehouse and full payload. The real nickname/address stays unchanged in ChoiceMee;
the technical reference may be visible in Shiprocket. No existing carrier pickup
or booked shipment is edited/deleted. Bookings resolve the verified mapping rather
than assuming that the carrier pickup name equals the local nickname. A matching
legacy origin remains usable only while all its saved physical/contact fields match.

Pending/uncertain operation journals still block blind POST retries, including if a
name collision appeared after a timeout. Every successful registration requires a
carrier ID plus exact read-back. Carrier references are versioned on edits; this is
not an unsupported in-place warehouse-edit API. Local save responses include pending
carrierSync state; seller-scoped address lists separately report registration state
and sanitized errors. A failure to read sync status never hides saved addresses.

An explicitly supplied premise identifier beyond the first 80 characters moves to
line 1 without inventing data. Phone numbers are not treated as premise identifiers;
legacy hashes retain the original line split. For unnumbered streets/localities the
carrier receives the complete genuine postal address (saved street, city, state and
actual PIN), with the PIN retained in line 1 on long addresses. This is not a fake
house number: structured city/state/PIN and the local address remain unchanged. A
live previously-rejected warehouse was accepted with exact read-back using this
format. Existing exact street-only registrations continue working. Short but real
localities can meet the carrier's address-length requirement through the complete
postal form; blank or fewer-than-three-character streets still fail validation.
Nonblank secondary lines contain at least ten real address characters; near-limit
addresses are split earlier (without padding). Previously accepted postal splits
remain valid for read-back and bookings, preventing unnecessary re-registration.
Unchanged invalid versions are not hammered every cycle;
an operator can run the backed-up `reconcile-shiprocket-warehouses.cjs --apply` once
with CHOICEMEE_WAREHOUSE_BACKUP set to a new private absolute file path to revalidate
all remaining records. It reports partial completion honestly. The earlier
real-name-only collision-blocking policy described below is superseded by this
seller-isolated mapping policy.

All saved seller pickup warehouses (not just the first page) reconcile every three minutes, up to 20 pending versions per cycle. Create/edit service hooks also attempt sync **after commit**. Shiprocket downtime does not roll back a saved local warehouse. Account-wide synchronization is serialized with a separate bounded PostgreSQL connection; it does not consume the order-lock pool. Seller ownership is verified when resolving a booking's saved warehouse. Phone numbers are normalized to Indian ten-digit mobiles, warehouse contact/email wins, owner email is used only when the warehouse email is absent, and real street/second-line/landmark data is preserved across the 80-character primary street limit.

The documented public pickup-address APIs are GET `/settings/company/pickup` and POST `/settings/company/addpickup`. There is **no documented endpoint for editing an existing warehouse record** in the official collection. PATCH `/orders/address/pickup` changes the pickup selected by existing orders, not a warehouse address; it is not used for this migration. Visible carrier pickup names now use only the real saved warehouse nickname, with no generated prefix, suffix, punctuation stripping or silent truncation (maximum 36 characters). Seller/warehouse/content identities remain private journal references. Duplicate real names, remote locations with different details and cross-warehouse mappings are blocked, not guessed or merged.

Previously registered hashed names and booked shipments remain untouched. Where possible a new real-name pickup is verified and used for future bookings. During a name-only migration, a previously working legacy pickup can remain a booking fallback **only if its exact saved address/contact data still matches**; changed addresses never fall back to an old origin. With real-name-only mode, an address edit cannot silently create a generated version name. If its real name already exists with different details, the version stays blocked until the carrier record is reconciled through a supported operator workflow or the seller selects a genuinely different real warehouse name. Create/edit hooks and periodic reconciliation still run automatically; successful in-place updates through an undocumented endpoint are not claimed.

Registrations require explicit success plus a carrier pickup ID/code, followed by matching read-back. The durable `pickup-address-real-name-v1` journal uses a private content reference and prevents duplicate POSTs, including after a timeout or process restart; historic `pickup-address-v2` reservations are retained. A matching GET can reconcile a lost success response. An uncertain write with no matching carrier location remains blocked for administrator review; it is never blindly retried. Carrier-side edits/removals require reconciliation. No carrier locations are deleted. Saved nonzero latitude/longitude pairs are sent unchanged and verified when available; city/pincode centroids are never fabricated. A numeric contact-name placeholder can use the actual saved warehouse/business name as the shipper name without modifying local data. Invalid data is reported with sanitized guidance, never raw upstream values or credentials.

On 5 December a production attempt using the documented vendor-address fields and a saved GPS pair still received Shiprocket's premise-number rejection. Vendor/GPS support is not asserted to waive that validation. Read-only audits use `--allow-blocked` to explicitly report accepted and rejected/collision cases; a partial backfill is never labelled complete.

Earlier street-only payloads received `Address line 1 should have House no / Flat no / Road no.` The API sometimes encodes this field error as JSON inside `message`. The current complete-postal formatting described above uses real saved fields and has been live-verified; it never fabricates a premise. Any remaining carrier rejection stays invalid with sanitized guidance, not a false success. A complete backfill is claimed only after every saved warehouse passes authenticated carrier read-back.

Administrator-only GET `/api/admin/couriers/shiprocket/warehouses/status` reports IDs, states and sanitized errors; POST `/warehouses/sync` processes up to ten pending versions (repeat as needed). The server CLI `node scripts/ops/sync-shiprocket-warehouses.cjs --apply` performs an explicit resumable full backfill, while omitting `--apply` reports local status only. The periodic sweep provides recovery if a post-commit hook is interrupted. It preserves rate cards, wallets, orders, other couriers and the database connection configuration.

### Verification boundaries

Seller NDR reattempt, address-line correction and phone correction use the Shiprocket action API and retain local action history. Destination-pincode or recipient-name changes are rejected because the documented NDR action does not support them. Bulk Shiprocket actions support reattempt/correction/return, derive the provider from merchant-owned orders, and never automatically retry carrier writes.

Contract tests exercise every endpoint variant, payload conversion, authentication, validation, journal replay and ambiguous retry prevention without creating carrier shipments. Release checks cover authorization, credential redaction, database-backed seller/admin reads and authenticated read-only carrier operations. Live booking, cancellation, pickup, KYC and financial mutations are not run merely as deployment tests. A real authorized shipment lifecycle remains necessary to validate account-specific operational permissions.

Deployment uses staged builds, a candidate API, additive journal/callback tables, backups and rollback checks. The backend environment file and database connection must remain unchanged. Existing seller rate cards, balances and other courier credentials must not be overwritten.

## Complete API inventory

| Operation ID | Group / API | Method | Path |
| --- | --- | --- | --- |
| authentication-api-generate-token | Authentication API / Generate Token | POST | /v1/external/auth/login |
| authentication-api-token-logout | Authentication API / Token Logout | POST | /v1/external/auth/logout |
| create-or-update-order-create-custom-order | Create Or Update Order / Create Custom Order | POST | /v1/external/orders/create/adhoc |
| create-or-update-order-create-channel-specific-order | Create Or Update Order / Create Channel Specific Order | POST | /v1/external/orders/create |
| create-or-update-order-change-update-pickup-location-of-created-orders | Create Or Update Order / Change/Update Pickup Location of Created Orders | PATCH | /v1/external/orders/address/pickup |
| create-or-update-order-update-customer-delivery-address | Create Or Update Order / Update Customer Delivery Address | POST | /v1/external/orders/address/update |
| create-or-update-order-update-order | Create Or Update Order / Update Order | POST | /v1/external/orders/update/adhoc |
| create-or-update-order-cancel-an-order | Create Or Update Order / Cancel an Order | POST | /v1/external/orders/cancel |
| create-or-update-order-add-inventory-for-ordered-product | Create Or Update Order / Add Inventory for Ordered Product | PATCH | /v1/external/orders/fulfill |
| create-or-update-order-map-unmapped-products | Create Or Update Order / Map Unmapped Products | PATCH | /v1/external/orders/mapping |
| create-or-update-order-import-orders-in-bulk | Create Or Update Order / Import Orders in Bulk | POST | /v1/external/orders/import (CSV upload) |
| couriers-generate-awb-for-shipment | Couriers / Generate AWB for Shipment | POST | /v1/external/courier/assign/awb |
| couriers-list-of-couriers | Couriers / List of Couriers | GET | /v1/external/courier/courierListWithCounts |
| couriers-check-courier-serviceability | Couriers / Check Courier Serviceability | GET | /v1/external/courier/serviceability/ |
| couriers-request-for-shipment-pickup | Couriers / Request for Shipment Pickup | POST | /v1/external/courier/generate/pickup |
| couriers-upload-blocked-pincodes | Couriers / Upload Blocked Pincodes | POST | /v1/external/blocked-pincodes/upload |
| couriers-get-blocked-pincodes | Couriers / Get Blocked Pincodes | GET | /v1/external/block-pincodes/get |
| orders-get-all-orders | Orders / Get all Orders | GET | /v1/external/orders |
| orders-get-specific-order-details | Orders / Get Specific Order Details | GET | /v1/external/orders/show/{order_id} |
| orders-export-your-orders | Orders / Export your orders | POST | /v1/external/orders/export |
| return-exchange-orders-create-a-return-order | Return & Exchange Orders / Create a Return Order | POST | /v1/external/orders/create/return |
| return-exchange-orders-create-exchange-order | Return & Exchange Orders / Create Exchange Order | POST | /v1/external/orders/create/exchange |
| return-exchange-orders-update-return-order | Return & Exchange Orders / Update Return Order | POST | /v1/external/orders/edit |
| return-exchange-orders-get-all-return-orders | Return & Exchange Orders / Get All Return Orders | GET | /v1/external/orders/processing/return |
| return-exchange-orders-check-courier-serviceability | Return & Exchange Orders / Check Courier Serviceability | GET | /v1/external/courier/serviceability/ |
| return-exchange-orders-generate-awb-for-return-shipment | Return & Exchange Orders / Generate AWB for Return Shipment | POST | /v1/external/courier/assign/awb |
| shipments-get-all-shipment-details | Shipments / Get All Shipment Details | GET | /v1/external/shipments |
| shipments-get-details-of-specific-shipment | Shipments / Get Details of Specific Shipment | GET | /v1/external/shipments/{shipment_id} |
| shipments-cancel-a-shipment | Shipments / Cancel a Shipment | POST | /v1/external/orders/cancel/shipment/awbs |
| labels-manifests-invoice-generate-manifest | Labels | Manifests | Invoice / Generate Manifest | POST | /v1/external/manifests/generate |
| labels-manifests-invoice-print-manifest | Labels | Manifests | Invoice / Print Manifest | POST | /v1/external/manifests/print |
| labels-manifests-invoice-generate-label | Labels | Manifests | Invoice / Generate Label | POST | /v1/external/courier/generate/label |
| labels-manifests-invoice-generate-invoice | Labels | Manifests | Invoice / Generate Invoice | POST | /v1/external/orders/print/invoice |
| labels-manifests-invoice-generate-label-invoice-combined | Labels | Manifests | Invoice / Generate Label + Invoice (Combined) | POST | /v1/external/courier/generate/label-invoice |
| wrapper-api-forward | Wrapper API / Forward | POST | /v1/external/shipments/create/forward-shipment |
| wrapper-api-return | Wrapper API / Return | POST | /v1/external/shipments/create/return-shipment |
| ndr-get-all-ndr-shipments | NDR / Get All NDR Shipments | GET | /v1/external/ndr/all |
| ndr-get-specific-ndr-shipment-details | NDR / Get Specific NDR Shipment Details | GET | /v1/external/ndr/{AWB} |
| ndr-action-ndr | NDR / Action NDR | POST | /v1/external/ndr/{awb}/action |
| tracking-get-tracking-through-awb | Tracking / Get Tracking through AWB | GET | /v1/external/courier/track/awb/{awb_code} |
| tracking-get-tracking-data-for-multiple-awbs | Tracking / Get Tracking Data for Multiple AWBS | POST | /v1/external/courier/track/awbs |
| tracking-get-tracking-through-shipment-id | Tracking / Get Tracking through Shipment ID | GET | /v1/external/courier/track/shipment/{shipment_id} |
| tracking-get-tracking-data-through-order-id | Tracking / Get Tracking Data through Order ID | GET | /v1/external/courier/track |
| pickup-addresses-get-all-pickup-locations | Pickup Addresses / Get All Pickup  Locations | GET | /v1/external/settings/company/pickup |
| pickup-addresses-add-a-new-pickup-location | Pickup Addresses / Add a New Pickup Location | POST | /v1/external/settings/company/addpickup |
| hyperlocal-orders-create-custom-order | Hyperlocal/Orders / Create Custom Order | POST | /v1/external/orders/create/adhoc |
| hyperlocal-orders-get-all-orders | Hyperlocal/Orders / Get all Orders | GET | /v1/external/orders |
| hyperlocal-orders-get-specific-order-details | Hyperlocal/Orders / Get Specific Order Details | GET | /v1/external/orders/show/{order_id} |
| hyperlocal-orders-export-your-orders | Hyperlocal/Orders / Export your orders | POST | /v1/external/orders/export |
| hyperlocal-couriers-generate-awb-for-shipment | Hyperlocal/Couriers / Generate AWB for Shipment | POST | /v1/external/courier/assign/awb |
| hyperlocal-couriers-check-courier-serviceability | Hyperlocal/Couriers / Check Courier Serviceability | GET | /v1/external/courier/serviceability/ |
| hyperlocal-tracking-get-tracking-through-awb | Hyperlocal/Tracking / Get Tracking through AWB | GET | /v1/external/courier/track/awb/{awb_code} |
| hyperlocal-tracking-get-tracking-data-for-multiple-awbs | Hyperlocal/Tracking / Get Tracking Data for Multiple AWBS | POST | /v1/external/courier/track/awbs |
| hyperlocal-tracking-get-tracking-through-shipment-id | Hyperlocal/Tracking / Get Tracking through Shipment ID | GET | /v1/external/courier/track/shipment/{shipment_id} |
| hyperlocal-tracking-get-tracking-data-through-order-id | Hyperlocal/Tracking / Get Tracking Data through Order ID | GET | /v1/external/courier/track |
| hyperlocal-pickup-addresses-get-all-pickup-locations | Hyperlocal/Pickup Addresses / Get All Pickup  Locations | GET | /v1/external/settings/company/pickup |
| hyperlocal-pickup-addresses-add-a-new-pickup-location | Hyperlocal/Pickup Addresses / Add a New Pickup Location | POST | /v1/external/settings/company/addpickup |
| international-tracking-get-tracking-through-awb | International/Tracking / Get Tracking through AWB | GET | /v1/external/courier/track/awb/{awb_code} |
| international-tracking-get-tracking-through-shipment-id | International/Tracking / Get Tracking through Shipment ID | GET | /v1/external/courier/track/shipment/{shipment_id} |
| international-tracking-get-tracking-data-through-order-id | International/Tracking / Get Tracking Data through Order iD | GET | /v1/external/courier/track |
| international-tracking-tracking | International/Tracking / Tracking | GET | /v1/external/international/orders/track |
| international-international-kyc | International / International KYC | POST | /v1/external/international/settings/international_kyc |
| international-add-bank-details | International / Add Bank Details | POST | /v1/external/international/settings/add-bank-details |
| international-create-order | International / Create order | POST | /v1/external/international/orders/create/adhoc |
| international-update-order | International / Update order | POST | /v1/external/international/orders/update/adhoc |
| international-international-wrapper-api | International / International Wrapper API | POST | /v1/external/international/shipments/create/forward-shipment |
| international-serviceability | International / Serviceability | GET | /v1/external/international/courier/serviceability |
| international-awb-assignment | International / AWB Assignment | POST | /v1/external/international/courier/assign/awb |
| international-manifest-generation | International / Manifest Generation | POST | /v1/external/international/manifests/generate |
| international-generate-pickup | International / Generate Pickup | POST | /v1/external/courier/generate/pickup |
| account-get-wallet-balance | Account / Get Wallet Balance | GET | /v1/external/account/details/wallet-balance |
| products-get-all-products | Products / Get All Products | GET | /v1/external/products |
| products-get-specific-product-details | Products / Get Specific Product Details | GET | /v1/external/products/show/{product_id} |
| products-add-new-products | Products / Add New Products | POST | /v1/external/products |
| products-convert-to-qc-product | Products / Convert to QC Product | POST | /v1/external/products/qc-product-update/{productID} |
| products-bulk-import-products | Products / Bulk Import Products | POST | /v1/external/products/import (CSV upload) |
| products-get-sample-csv-format | Products / Get Sample .csv Format | GET | /v1/external/products/sample |
| listings-get-all-listings | Listings / Get All  Listings | GET | /v1/external/listings |
| listings-map-channel-product | Listings / Map Channel Product | POST | /v1/external/listings/link |
| listings-import-catalog-mappings | Listings / Import Catalog Mappings | POST | /v1/external/listings/import (CSV upload) |
| listings-export-mapped-products | Listings / Export Mapped Products | GET | /v1/external/listings/export/mapped |
| listings-export-unmapped-products | Listings / Export Unmapped Products | GET | /v1/external/listings/export/unmapped |
| listings-export-catalog-sample | Listings / Export Catalog Sample | GET | /v1/external/listings/sample |
| channels-get-integrated-channel-details | Channels / Get Integrated Channel Details | GET | /v1/external/channels |
| channels-create-custom-channel | Channels / Create Custom Channel | POST | /v1/external/channels |
| inventory-get-inventory-details | Inventory / Get Inventory Details | GET | /v1/external/inventory |
| inventory-update-your-inventory | Inventory / Update Your Inventory | PUT | /v1/external/inventory/{product_id}/update |
| countries-get-country-codes | Countries / Get Country Codes | GET | /v1/external/countries |
| countries-get-all-zones | Countries / Get All Zones | GET | /v1/external/countries/show/{country_id} |
| countries-get-locality-details | Countries / Get Locality Details | GET | /v1/external/open/postcode/details |
| statement-details-get-statement-details | Statement Details / Get Statement Details | GET | /v1/external/account/details/statement |
| discrepancy-details-get-dicrepancy-data | Discrepancy Details / Get Dicrepancy Data | GET | /v1/external/billing/discrepancy |
| file-imports-get-file-import-results | File Imports / Get File import Results | GET | /v1/external/errors/{import_id}/check |
