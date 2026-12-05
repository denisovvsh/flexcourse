export const schemaSql = `
CREATE TABLE IF NOT EXISTS accounts (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  timezone text NOT NULL DEFAULT 'Asia/Novosibirsk',
  login_token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS sellers (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name text NOT NULL,
  tone text NOT NULL DEFAULT '',
  bot_token_enc text,
  bot_username text,
  webhook_secret text,
  mcp_token_enc text,
  mcp_capabilities jsonb NOT NULL DEFAULT '{}',
  openrouter_key_enc text,
  charge_mode text NOT NULL DEFAULT 'auto',
  is_demo boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS courses (
  id uuid PRIMARY KEY,
  seller_id uuid NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
  code text NOT NULL,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  story text NOT NULL DEFAULT '',
  cover_url text,
  price_kop bigint NOT NULL,
  is_demo boolean NOT NULL DEFAULT false,
  UNIQUE (seller_id, code)
);
CREATE TABLE IF NOT EXISTS modules (
  id uuid PRIMARY KEY,
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  position int NOT NULL,
  title text NOT NULL,
  price_kop bigint NOT NULL,
  UNIQUE (course_id, position)
);
CREATE TABLE IF NOT EXISTS lessons (
  id uuid PRIMARY KEY,
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  position int NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  material_url text,
  UNIQUE (course_id, position)
);
CREATE TABLE IF NOT EXISTS policies (
  id uuid PRIMARY KEY,
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  source_text text NOT NULL,
  rules jsonb NOT NULL,
  status text NOT NULL DEFAULT 'approved'
);
CREATE TABLE IF NOT EXISTS course_chats (
  course_id uuid PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE,
  tg_chat_id bigint NOT NULL,
  bot_can_invite boolean NOT NULL DEFAULT false,
  bot_can_restrict boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS clients (
  id uuid PRIMARY KEY,
  seller_id uuid NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
  tg_user_id bigint NOT NULL,
  name text NOT NULL DEFAULT '',
  UNIQUE (seller_id, tg_user_id)
);
CREATE TABLE IF NOT EXISTS enrollments (
  id uuid PRIMARY KEY,
  seller_id uuid NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  status text NOT NULL,
  paid_kop bigint NOT NULL DEFAULT 0,
  opened jsonb NOT NULL DEFAULT '[]',
  payment_method_id text,
  next_due date,
  pauses_used int NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY,
  enrollment_id uuid NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  module_key text NOT NULL,
  amount_kop bigint NOT NULL,
  status text NOT NULL,
  our_key text NOT NULL UNIQUE,
  yk_id text,
  confirmation_url text
);
CREATE TABLE IF NOT EXISTS messages (
  id uuid PRIMARY KEY,
  seller_id uuid NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
  client_id uuid REFERENCES clients(id) ON DELETE CASCADE,
  direction text NOT NULL,
  author text NOT NULL,
  body text NOT NULL,
  tg_update_id bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS messages_update_uq ON messages (seller_id, tg_update_id) WHERE tg_update_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS llm_calls (
  id uuid PRIMARY KEY,
  seller_id uuid NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
  client_id uuid REFERENCES clients(id) ON DELETE CASCADE,
  tokens_in int NOT NULL DEFAULT 0,
  tokens_out int NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS mcp_logs (
  id uuid PRIMARY KEY,
  seller_id uuid NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
  client_id uuid,
  tool text NOT NULL,
  actor text NOT NULL,
  status text NOT NULL,
  summary text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS guard_events (
  id uuid PRIMARY KEY,
  seller_id uuid NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
  client_id uuid,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS approvals (
  id uuid PRIMARY KEY,
  seller_id uuid NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
  enrollment_id uuid NOT NULL,
  kind text NOT NULL,
  summary text NOT NULL,
  amount_kop bigint,
  status text NOT NULL DEFAULT 'pending'
);
`;
