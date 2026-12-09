import { z } from 'zod';

import type { CommentModerationStore, CommentStore, NewComment, StoredComment } from '#store.ts';

import { approvedCommentSchema } from '#schemas.ts';
import { commentStatuses, storedCommentSchema } from '#store.ts';

// Structural, so no Cloudflare types are needed and a test can drive SQLite through it
export interface D1Binding {
	prepare: (sql: string) => D1Statement;
}

export interface D1Statement {
	all: () => Promise<{ results: Array<unknown> }>;
	bind: (...values: Array<null | number | string>) => D1Statement;
	first: () => Promise<unknown>;
	run: () => Promise<{ meta: { changes: number } }>;
}

// D1 caps a statement at 100 bound parameters, and the decision takes one
const maximumIdsPerUpdate = 99;

const storedColumns =
	'id, thread, parent_id, author, author_email, author_url, body, created_at, is_owner, source, status';

const insertComment = `INSERT INTO comments (id, thread, parent_id, author, author_email, author_url, email_hash, body, status, source, created_at, ip_hash)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'web', ?, ?)`;

// Naming every status lets the `(status, created_at)` index serve the count, so it reads the window's rows rather than the table
const countRecent = `SELECT count(*) AS total FROM comments
WHERE status IN (${commentStatuses.map((status) => `'${status}'`).join(', ')}) AND created_at > ? AND ip_hash = ?`;

const selectApprovedParent = `SELECT thread FROM comments WHERE id = ? AND status = 'approved'`;

const approvedColumns = 'id, thread, parent_id, author, author_url, is_owner, body, created_at';

// `id` breaks ties so a row keeps its line in the snapshot from one pull to the next
const selectApproved = `SELECT ${approvedColumns}, email_hash FROM comments WHERE status = 'approved' ORDER BY thread, created_at, id`;

const selectPending = `SELECT ${storedColumns} FROM comments WHERE status = 'pending' ORDER BY created_at`;

const selectComment = `SELECT ${storedColumns} FROM comments WHERE id = ?`;

// Only the rate limit reads the IP hash, and only within its window, so a decided comment drops it
const decideOnly = 'status = ?, ip_hash = NULL';

const decideAsOwner = `${decideOnly}, is_owner = 1`;

const deletionStatement = `DELETE FROM comments WHERE id = ? RETURNING ${storedColumns}`;

const fieldsByColumn: Record<string, string> = {
	author_email: 'authorEmail',
	author_url: 'authorUrl',
	created_at: 'createdAt',
	email_hash: 'emailHash',
	is_owner: 'isOwner',
	parent_id: 'parentId',
};

const countRowSchema = z.object({ total: z.number() });

const idRowSchema = z.object({ id: z.string() });

const parentRowSchema = z.object({ thread: z.string() });

export function createD1CommentStore(database: D1Binding): CommentModerationStore & CommentStore {
	return {
		async countRecentComments(ipHash, since) {
			const row = await database.prepare(countRecent).bind(since, ipHash).first();

			return countRowSchema.parse(row).total;
		},
		async decide(ids, decision, { isOwner = false } = {}) {
			const assignment = isOwner ? decideAsOwner : decideOnly;
			const decided: Array<string> = [];

			for (let start = 0; start < ids.length; start += maximumIdsPerUpdate) {
				const batch = ids.slice(start, start + maximumIdsPerUpdate);
				const placeholders = batch.map(() => '?').join(', ');
				const { results } = await database
					.prepare(
						`UPDATE comments SET ${assignment} WHERE status = 'pending' AND id IN (${placeholders}) RETURNING id`,
					)
					.bind(decision, ...batch)
					.all();

				for (const row of results) decided.push(idRowSchema.parse(row).id);
			}

			return decided;
		},
		async deleteComment(id) {
			return toStoredComment(await database.prepare(deletionStatement).bind(id).first());
		},
		async findApprovedParent(parentId) {
			const row = await database.prepare(selectApprovedParent).bind(parentId).first();

			return row === null ? undefined : parentRowSchema.parse(row).thread;
		},
		async getComment(id) {
			return toStoredComment(await database.prepare(selectComment).bind(id).first());
		},
		async insert(comment) {
			await database
				.prepare(insertComment)
				.bind(...toInsertValues(comment))
				.run();
		},
		async listApproved() {
			const { results } = await database.prepare(selectApproved).all();

			return results.map((row) => approvedCommentSchema.parse(toFields(row)));
		},
		async listPending() {
			const { results } = await database.prepare(selectPending).all();

			return results.map((row) => toStoredComment(row)).filter((row) => row !== undefined);
		},
	};
}

function toInsertValues(comment: NewComment): Array<null | number | string> {
	return [
		comment.id,
		comment.thread,
		toNullable(comment.parentId),
		comment.author,
		toNullable(comment.authorEmail),
		toNullable(comment.authorUrl),
		toNullable(comment.emailHash),
		comment.body,
		comment.createdAt,
		toNullable(comment.ipHash),
	];
}

function toNullable(value: string | undefined): null | string {
	// eslint-disable-next-line unicorn/no-null -- D1 takes `null` for a SQL NULL; `undefined` is not a valid bound parameter
	return value ?? null;
}

function toFields(row: unknown): Record<string, unknown> {
	const fields: Record<string, unknown> = {};

	if (typeof row !== 'object' || row === null) return fields;

	for (const [column, value] of Object.entries(row)) {
		if (value === null) continue;

		fields[fieldsByColumn[column] ?? column] = column === 'is_owner' ? value === 1 : value;
	}

	return fields;
}

function toStoredComment(row: unknown): StoredComment | undefined {
	if (row === null) return undefined;

	return storedCommentSchema.parse(toFields(row));
}
