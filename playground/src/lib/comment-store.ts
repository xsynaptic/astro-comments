import { createD1CommentStore } from '@xsynaptic/astro-comments/cloudflare';
import { createSqliteD1Binding } from '@xsynaptic/astro-comments/cloudflare/node';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

export const playgroundThread = 'posts/hello';

export const approvedParentId = 'seeded';

export const pendingParentId = 'waiting';

const database = new DatabaseSync(':memory:');

database.exec(
	readFileSync(
		createRequire(import.meta.url).resolve('@xsynaptic/astro-comments/migrations/0000-initial.sql'),
		'utf8',
	),
);

for (const [id, status] of [
	[approvedParentId, 'approved'],
	[pendingParentId, 'pending'],
] as const) {
	database
		.prepare(
			`INSERT INTO comments (id, thread, author, body, status, created_at) VALUES (?, ?, 'Seeded reader', ?, ?, '2020-01-01T00:00:00.000Z')`,
		)
		.run(id, playgroundThread, `A seeded ${status} comment.`, status);
}

database
	.prepare(
		`INSERT INTO comments (id, thread, parent_id, author, author_url, body, status, created_at) VALUES ('seeded-reply', ?, ?, 'Seeded replier', 'https://example.com/', 'A seeded reply.', 'approved', '2020-01-01T01:00:00.000Z')`,
	)
	.run(playgroundThread, approvedParentId);

export const commentStore = createD1CommentStore(createSqliteD1Binding(database));
