CREATE TABLE IF NOT EXISTS users (
 id text PRIMARY KEY, username text NOT NULL UNIQUE, password text NOT NULL
);
CREATE TABLE IF NOT EXISTS channels (
 id text PRIMARY KEY, name text NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS messages (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 channel_id text NOT NULL REFERENCES channels(id),
 user_id text NOT NULL REFERENCES users(id),
 text text NOT NULL CHECK (length(text) BETWEEN 1 AND 4000),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_channel_id ON messages(channel_id, id DESC);
INSERT INTO channels VALUES ('general','general'), ('projects','projects'), ('off-topic','off-topic') ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS chat_contacts (
 first_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 second_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 requested_by text NOT NULL,
 accepted boolean NOT NULL DEFAULT false,
 first_blocked boolean NOT NULL DEFAULT false,
 second_blocked boolean NOT NULL DEFAULT false,
 CHECK (first_id < second_id AND requested_by IN (first_id, second_id)),
 PRIMARY KEY (first_id,second_id)
);
CREATE INDEX IF NOT EXISTS chat_contacts_second ON chat_contacts(second_id);
CREATE TABLE IF NOT EXISTS direct_messages (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 first_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 second_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE, sender text NOT NULL,
 text text NOT NULL CHECK (length(text) BETWEEN 1 AND 4000),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK (first_id < second_id AND sender IN (first_id,second_id))
);
CREATE INDEX IF NOT EXISTS direct_history ON direct_messages(first_id,second_id,id DESC);
