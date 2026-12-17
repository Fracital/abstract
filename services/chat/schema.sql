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
