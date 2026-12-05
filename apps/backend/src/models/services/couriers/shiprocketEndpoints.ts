// Official published collection: 93 request variants, including shared endpoints.
// Snapshot: 2026-12-05. Omitted path IDs are supplied as documented in descriptions.
export const SHIPROCKET_ENDPOINTS = [
  {
    "id": "authentication-api-generate-token",
    "name": "Generate Token",
    "group": "Authentication API",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/auth/login",
    "multipart": false
  },
  {
    "id": "authentication-api-token-logout",
    "name": "Token Logout",
    "group": "Authentication API",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/auth/logout",
    "multipart": false
  },
  {
    "id": "create-or-update-order-create-custom-order",
    "name": "Create Custom Order",
    "group": "Create Or Update Order",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/create/adhoc",
    "multipart": false
  },
  {
    "id": "create-or-update-order-create-channel-specific-order",
    "name": "Create Channel Specific Order",
    "group": "Create Or Update Order",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/create",
    "multipart": false
  },
  {
    "id": "create-or-update-order-change-update-pickup-location-of-created-orders",
    "name": "Change/Update Pickup Location of Created Orders",
    "group": "Create Or Update Order",
    "method": "PATCH",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/address/pickup",
    "multipart": false
  },
  {
    "id": "create-or-update-order-update-customer-delivery-address",
    "name": "Update Customer Delivery Address",
    "group": "Create Or Update Order",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/address/update",
    "multipart": false
  },
  {
    "id": "create-or-update-order-update-order",
    "name": "Update Order",
    "group": "Create Or Update Order",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/update/adhoc",
    "multipart": false
  },
  {
    "id": "create-or-update-order-cancel-an-order",
    "name": "Cancel an Order",
    "group": "Create Or Update Order",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/cancel",
    "multipart": false
  },
  {
    "id": "create-or-update-order-add-inventory-for-ordered-product",
    "name": "Add Inventory for Ordered Product",
    "group": "Create Or Update Order",
    "method": "PATCH",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/fulfill",
    "multipart": false
  },
  {
    "id": "create-or-update-order-map-unmapped-products",
    "name": "Map Unmapped Products",
    "group": "Create Or Update Order",
    "method": "PATCH",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/mapping",
    "multipart": false
  },
  {
    "id": "create-or-update-order-import-orders-in-bulk",
    "name": "Import Orders in Bulk",
    "group": "Create Or Update Order",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/import",
    "multipart": true
  },
  {
    "id": "couriers-generate-awb-for-shipment",
    "name": "Generate AWB for Shipment",
    "group": "Couriers",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/assign/awb",
    "multipart": false
  },
  {
    "id": "couriers-list-of-couriers",
    "name": "List of Couriers",
    "group": "Couriers",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/courierListWithCounts",
    "multipart": false
  },
  {
    "id": "couriers-check-courier-serviceability",
    "name": "Check Courier Serviceability",
    "group": "Couriers",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/serviceability/",
    "multipart": false
  },
  {
    "id": "couriers-request-for-shipment-pickup",
    "name": "Request for Shipment Pickup",
    "group": "Couriers",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/generate/pickup",
    "multipart": false
  },
  {
    "id": "couriers-upload-blocked-pincodes",
    "name": "Upload Blocked Pincodes",
    "group": "Couriers",
    "method": "POST",
    "origin": "https://serviceability.shiprocket.in",
    "path": "/v1/external/blocked-pincodes/upload",
    "multipart": false
  },
  {
    "id": "couriers-get-blocked-pincodes",
    "name": "Get Blocked Pincodes",
    "group": "Couriers",
    "method": "GET",
    "origin": "https://serviceability.shiprocket.in",
    "path": "/v1/external/block-pincodes/get",
    "multipart": false
  },
  {
    "id": "orders-get-all-orders",
    "name": "Get all Orders",
    "group": "Orders",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders",
    "multipart": false
  },
  {
    "id": "orders-get-specific-order-details",
    "name": "Get Specific Order Details",
    "group": "Orders",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/show/{order_id}",
    "multipart": false
  },
  {
    "id": "orders-export-your-orders",
    "name": "Export your orders",
    "group": "Orders",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/export",
    "multipart": false
  },
  {
    "id": "return-exchange-orders-create-a-return-order",
    "name": "Create a Return Order",
    "group": "Return & Exchange Orders",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/create/return",
    "multipart": false
  },
  {
    "id": "return-exchange-orders-create-exchange-order",
    "name": "Create Exchange Order",
    "group": "Return & Exchange Orders",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/create/exchange",
    "multipart": false
  },
  {
    "id": "return-exchange-orders-update-return-order",
    "name": "Update Return Order",
    "group": "Return & Exchange Orders",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/edit",
    "multipart": false
  },
  {
    "id": "return-exchange-orders-get-all-return-orders",
    "name": "Get All Return Orders",
    "group": "Return & Exchange Orders",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/processing/return",
    "multipart": false
  },
  {
    "id": "return-exchange-orders-check-courier-serviceability",
    "name": "Check Courier Serviceability",
    "group": "Return & Exchange Orders",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/serviceability/",
    "multipart": false
  },
  {
    "id": "return-exchange-orders-generate-awb-for-return-shipment",
    "name": "Generate AWB for Return Shipment",
    "group": "Return & Exchange Orders",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/assign/awb",
    "multipart": false
  },
  {
    "id": "shipments-get-all-shipment-details",
    "name": "Get All Shipment Details",
    "group": "Shipments",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/shipments",
    "multipart": false
  },
  {
    "id": "shipments-get-details-of-specific-shipment",
    "name": "Get Details of Specific Shipment",
    "group": "Shipments",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/shipments/{shipment_id}",
    "multipart": false
  },
  {
    "id": "shipments-cancel-a-shipment",
    "name": "Cancel a Shipment",
    "group": "Shipments",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/cancel/shipment/awbs",
    "multipart": false
  },
  {
    "id": "labels-manifests-invoice-generate-manifest",
    "name": "Generate Manifest",
    "group": "Labels | Manifests | Invoice",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/manifests/generate",
    "multipart": false
  },
  {
    "id": "labels-manifests-invoice-print-manifest",
    "name": "Print Manifest",
    "group": "Labels | Manifests | Invoice",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/manifests/print",
    "multipart": false
  },
  {
    "id": "labels-manifests-invoice-generate-label",
    "name": "Generate Label",
    "group": "Labels | Manifests | Invoice",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/generate/label",
    "multipart": false
  },
  {
    "id": "labels-manifests-invoice-generate-invoice",
    "name": "Generate Invoice",
    "group": "Labels | Manifests | Invoice",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/print/invoice",
    "multipart": false
  },
  {
    "id": "labels-manifests-invoice-generate-label-invoice-combined",
    "name": "Generate Label + Invoice (Combined)",
    "group": "Labels | Manifests | Invoice",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/generate/label-invoice",
    "multipart": false
  },
  {
    "id": "wrapper-api-forward",
    "name": "Forward",
    "group": "Wrapper API",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/shipments/create/forward-shipment",
    "multipart": false
  },
  {
    "id": "wrapper-api-return",
    "name": "Return",
    "group": "Wrapper API",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/shipments/create/return-shipment",
    "multipart": false
  },
  {
    "id": "ndr-get-all-ndr-shipments",
    "name": "Get All NDR Shipments",
    "group": "NDR",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/ndr/all",
    "multipart": false
  },
  {
    "id": "ndr-get-specific-ndr-shipment-details",
    "name": "Get Specific NDR Shipment Details",
    "group": "NDR",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/ndr/{AWB}",
    "multipart": false
  },
  {
    "id": "ndr-action-ndr",
    "name": "Action NDR",
    "group": "NDR",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/ndr/{awb}/action",
    "multipart": false
  },
  {
    "id": "tracking-get-tracking-through-awb",
    "name": "Get Tracking through AWB",
    "group": "Tracking",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/track/awb/{awb_code}",
    "multipart": false
  },
  {
    "id": "tracking-get-tracking-data-for-multiple-awbs",
    "name": "Get Tracking Data for Multiple AWBS",
    "group": "Tracking",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/track/awbs",
    "multipart": false
  },
  {
    "id": "tracking-get-tracking-through-shipment-id",
    "name": "Get Tracking through Shipment ID",
    "group": "Tracking",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/track/shipment/{shipment_id}",
    "multipart": false
  },
  {
    "id": "tracking-get-tracking-data-through-order-id",
    "name": "Get Tracking Data through Order ID",
    "group": "Tracking",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/track",
    "multipart": false
  },
  {
    "id": "pickup-addresses-get-all-pickup-locations",
    "name": "Get All Pickup  Locations",
    "group": "Pickup Addresses",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/settings/company/pickup",
    "multipart": false
  },
  {
    "id": "pickup-addresses-add-a-new-pickup-location",
    "name": "Add a New Pickup Location",
    "group": "Pickup Addresses",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/settings/company/addpickup",
    "multipart": false
  },
  {
    "id": "hyperlocal-orders-create-custom-order",
    "name": "Create Custom Order",
    "group": "Hyperlocal/Orders",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/create/adhoc",
    "multipart": false
  },
  {
    "id": "hyperlocal-orders-get-all-orders",
    "name": "Get all Orders",
    "group": "Hyperlocal/Orders",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders",
    "multipart": false
  },
  {
    "id": "hyperlocal-orders-get-specific-order-details",
    "name": "Get Specific Order Details",
    "group": "Hyperlocal/Orders",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/show/{order_id}",
    "multipart": false
  },
  {
    "id": "hyperlocal-orders-export-your-orders",
    "name": "Export your orders",
    "group": "Hyperlocal/Orders",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/orders/export",
    "multipart": false
  },
  {
    "id": "hyperlocal-couriers-generate-awb-for-shipment",
    "name": "Generate AWB for Shipment",
    "group": "Hyperlocal/Couriers",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/assign/awb",
    "multipart": false
  },
  {
    "id": "hyperlocal-couriers-check-courier-serviceability",
    "name": "Check Courier Serviceability",
    "group": "Hyperlocal/Couriers",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/serviceability/",
    "multipart": false
  },
  {
    "id": "hyperlocal-tracking-get-tracking-through-awb",
    "name": "Get Tracking through AWB",
    "group": "Hyperlocal/Tracking",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/track/awb/{awb_code}",
    "multipart": false
  },
  {
    "id": "hyperlocal-tracking-get-tracking-data-for-multiple-awbs",
    "name": "Get Tracking Data for Multiple AWBS",
    "group": "Hyperlocal/Tracking",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/track/awbs",
    "multipart": false
  },
  {
    "id": "hyperlocal-tracking-get-tracking-through-shipment-id",
    "name": "Get Tracking through Shipment ID",
    "group": "Hyperlocal/Tracking",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/track/shipment/{shipment_id}",
    "multipart": false
  },
  {
    "id": "hyperlocal-tracking-get-tracking-data-through-order-id",
    "name": "Get Tracking Data through Order ID",
    "group": "Hyperlocal/Tracking",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/track",
    "multipart": false
  },
  {
    "id": "hyperlocal-pickup-addresses-get-all-pickup-locations",
    "name": "Get All Pickup  Locations",
    "group": "Hyperlocal/Pickup Addresses",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/settings/company/pickup",
    "multipart": false
  },
  {
    "id": "hyperlocal-pickup-addresses-add-a-new-pickup-location",
    "name": "Add a New Pickup Location",
    "group": "Hyperlocal/Pickup Addresses",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/settings/company/addpickup",
    "multipart": false
  },
  {
    "id": "international-tracking-get-tracking-through-awb",
    "name": "Get Tracking through AWB",
    "group": "International/Tracking",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/track/awb/{awb_code}",
    "multipart": false
  },
  {
    "id": "international-tracking-get-tracking-through-shipment-id",
    "name": "Get Tracking through Shipment ID",
    "group": "International/Tracking",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/track/shipment/{shipment_id}",
    "multipart": false
  },
  {
    "id": "international-tracking-get-tracking-data-through-order-id",
    "name": "Get Tracking Data through Order iD",
    "group": "International/Tracking",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/track",
    "multipart": false
  },
  {
    "id": "international-tracking-tracking",
    "name": "Tracking",
    "group": "International/Tracking",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/international/orders/track",
    "multipart": false
  },
  {
    "id": "international-international-kyc",
    "name": "International KYC",
    "group": "International",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/international/settings/international_kyc",
    "multipart": false
  },
  {
    "id": "international-add-bank-details",
    "name": "Add Bank Details",
    "group": "International",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/international/settings/add-bank-details",
    "multipart": false
  },
  {
    "id": "international-create-order",
    "name": "Create order",
    "group": "International",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/international/orders/create/adhoc",
    "multipart": false
  },
  {
    "id": "international-update-order",
    "name": "Update order",
    "group": "International",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/international/orders/update/adhoc",
    "multipart": false
  },
  {
    "id": "international-international-wrapper-api",
    "name": "International Wrapper API",
    "group": "International",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/international/shipments/create/forward-shipment",
    "multipart": false
  },
  {
    "id": "international-serviceability",
    "name": "Serviceability",
    "group": "International",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/international/courier/serviceability",
    "multipart": false
  },
  {
    "id": "international-awb-assignment",
    "name": "AWB Assignment",
    "group": "International",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/international/courier/assign/awb",
    "multipart": false
  },
  {
    "id": "international-manifest-generation",
    "name": "Manifest Generation",
    "group": "International",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/international/manifests/generate",
    "multipart": false
  },
  {
    "id": "international-generate-pickup",
    "name": "Generate Pickup",
    "group": "International",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/courier/generate/pickup",
    "multipart": false
  },
  {
    "id": "account-get-wallet-balance",
    "name": "Get Wallet Balance",
    "group": "Account",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/account/details/wallet-balance",
    "multipart": false
  },
  {
    "id": "products-get-all-products",
    "name": "Get All Products",
    "group": "Products",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/products",
    "multipart": false
  },
  {
    "id": "products-get-specific-product-details",
    "name": "Get Specific Product Details",
    "group": "Products",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/products/show/{product_id}",
    "multipart": false
  },
  {
    "id": "products-add-new-products",
    "name": "Add New Products",
    "group": "Products",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/products",
    "multipart": false
  },
  {
    "id": "products-convert-to-qc-product",
    "name": "Convert to QC Product",
    "group": "Products",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/products/qc-product-update/{productID}",
    "multipart": false
  },
  {
    "id": "products-bulk-import-products",
    "name": "Bulk Import Products",
    "group": "Products",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/products/import",
    "multipart": true
  },
  {
    "id": "products-get-sample-csv-format",
    "name": "Get Sample .csv Format",
    "group": "Products",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/products/sample",
    "multipart": false
  },
  {
    "id": "listings-get-all-listings",
    "name": "Get All  Listings",
    "group": "Listings",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/listings",
    "multipart": false
  },
  {
    "id": "listings-map-channel-product",
    "name": "Map Channel Product",
    "group": "Listings",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/listings/link",
    "multipart": false
  },
  {
    "id": "listings-import-catalog-mappings",
    "name": "Import Catalog Mappings",
    "group": "Listings",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/listings/import",
    "multipart": true
  },
  {
    "id": "listings-export-mapped-products",
    "name": "Export Mapped Products",
    "group": "Listings",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/listings/export/mapped",
    "multipart": false
  },
  {
    "id": "listings-export-unmapped-products",
    "name": "Export Unmapped Products",
    "group": "Listings",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/listings/export/unmapped",
    "multipart": false
  },
  {
    "id": "listings-export-catalog-sample",
    "name": "Export Catalog Sample",
    "group": "Listings",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/listings/sample",
    "multipart": false
  },
  {
    "id": "channels-get-integrated-channel-details",
    "name": "Get Integrated Channel Details",
    "group": "Channels",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/channels",
    "multipart": false
  },
  {
    "id": "channels-create-custom-channel",
    "name": "Create Custom Channel",
    "group": "Channels",
    "method": "POST",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/channels",
    "multipart": false
  },
  {
    "id": "inventory-get-inventory-details",
    "name": "Get Inventory Details",
    "group": "Inventory",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/inventory",
    "multipart": false
  },
  {
    "id": "inventory-update-your-inventory",
    "name": "Update Your Inventory",
    "group": "Inventory",
    "method": "PUT",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/inventory/{product_id}/update",
    "multipart": false
  },
  {
    "id": "countries-get-country-codes",
    "name": "Get Country Codes",
    "group": "Countries",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/countries",
    "multipart": false
  },
  {
    "id": "countries-get-all-zones",
    "name": "Get All Zones",
    "group": "Countries",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/countries/show/{country_id}",
    "multipart": false
  },
  {
    "id": "countries-get-locality-details",
    "name": "Get Locality Details",
    "group": "Countries",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/open/postcode/details",
    "multipart": false
  },
  {
    "id": "statement-details-get-statement-details",
    "name": "Get Statement Details",
    "group": "Statement Details",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/account/details/statement",
    "multipart": false
  },
  {
    "id": "discrepancy-details-get-dicrepancy-data",
    "name": "Get Dicrepancy Data",
    "group": "Discrepancy Details",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/billing/discrepancy",
    "multipart": false
  },
  {
    "id": "file-imports-get-file-import-results",
    "name": "Get File import Results",
    "group": "File Imports",
    "method": "GET",
    "origin": "https://apiv2.shiprocket.in",
    "path": "/v1/external/errors/{import_id}/check",
    "multipart": false
  }
] as const

export type ShiprocketOperation = typeof SHIPROCKET_ENDPOINTS[number]['id']
