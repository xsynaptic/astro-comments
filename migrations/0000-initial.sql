CREATE TABLE comments (
	id           TEXT PRIMARY KEY,
	thread       TEXT NOT NULL,
	parent_id    TEXT,
	author       TEXT NOT NULL,
	author_email TEXT,
	author_url   TEXT,
	email_hash   TEXT,
	is_owner     INTEGER NOT NULL DEFAULT 0 CHECK (is_owner IN (0, 1)),
	body         TEXT NOT NULL,
	status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('approved', 'pending', 'rejected', 'spam')),
	source       TEXT NOT NULL DEFAULT 'web',
	created_at   TEXT NOT NULL CHECK (strftime('%Y-%m-%dT%H:%M:%fZ', created_at) IS created_at),
	ip_hash      TEXT
) STRICT;
CREATE INDEX comments_status ON comments (status, created_at);
CREATE INDEX comments_thread ON comments (thread, created_at);
