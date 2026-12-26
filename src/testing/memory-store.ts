import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

import type { ApprovedComment } from '#schemas.ts';
import type { CommentModerationStore, CommentStore, StoredComment } from '#store.ts';

import { createSqliteCommentStore } from '#sqlite/sqlite-comment-store.ts';

export type SeedComment = Partial<Pick<ApprovedComment, 'emailHash'> & StoredComment> & {
	id: string;
	ipHash?: string;
};

const schema = readFileSync(
	createRequire(import.meta.url).resolve('@xsynaptic/astro-comments/migrations/0000-initial.sql'),
	'utf8',
);

const insertRow = `INSERT INTO comments (id, thread, parent_id, author, author_email, author_url, email_hash, is_owner, body, status, source, created_at, ip_hash)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

// The real store over in-memory SQLite, so a test exercises the SQL a site runs rather than a fake of it
export function createMemoryStore(
	rows: ReadonlyArray<SeedComment> = [],
): CommentModerationStore & CommentStore & { database: DatabaseSync } {
	const database = new DatabaseSync(':memory:');

	database.exec(schema);

	const insert = database.prepare(insertRow);

	for (const [index, row] of rows.entries()) {
		const {
			author = 'Reader',
			authorEmail = null,
			authorUrl = null,
			body = 'A comment.',
			createdAt = new Date(index * 1000).toISOString(),
			emailHash = null,
			id,
			ipHash = null,
			isOwner = false,
			parentId = null,
			source = 'web',
			status = 'pending',
			thread = 'mixes/voyager',
		} = row;

		insert.run(
			id,
			thread,
			parentId,
			author,
			authorEmail,
			authorUrl,
			emailHash,
			Number(isOwner),
			body,
			status,
			source,
			createdAt,
			ipHash,
		);
	}

	return { ...createSqliteCommentStore(database), database };
}
