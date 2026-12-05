BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS choicemee_shiprocket_operations (
  account_key text NOT NULL, reference text NOT NULL, step text NOT NULL,
  payload_hash text NOT NULL, state text NOT NULL CHECK(state IN ('pending','confirmed','uncertain')),
  result jsonb, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(account_key, reference, step)
);
CREATE TABLE IF NOT EXISTS choicemee_shiprocket_callbacks (
  event_key text PRIMARY KEY, order_id uuid NOT NULL, received_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz
);
COMMIT;
