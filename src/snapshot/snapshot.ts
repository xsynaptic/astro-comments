import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

import type { ApprovedComment } from '#schemas.ts';
import type { CommentModerationStore } from '#store.ts';

import { approvedCommentSchema } from '#schemas.ts';

export type CommentsTarget = 'local' | 'remote';

export interface SnapshotLocation {
	directory: string;
	target: CommentsTarget;
}

export const commentsSnapshotSchema = z.object({
	pulledAt: z.iso.datetime(),
	rows: approvedCommentSchema.array(),
});

export type CommentsSnapshot = z.infer<typeof commentsSnapshotSchema>;

export interface SnapshotTally {
	approved: number;
	filePath: string;
	pending: number;
}

export async function readApprovedComments(
	location: SnapshotLocation,
	{ isRequired }: { isRequired: boolean },
): Promise<Array<ApprovedComment>> {
	try {
		const { rows } = await readCommentsSnapshot(location);

		return rows;
	} catch (error) {
		if (isRequired) throw error;

		console.warn(error instanceof Error ? error.message : String(error));

		return [];
	}
}

export async function readCommentsSnapshot(location: SnapshotLocation): Promise<CommentsSnapshot> {
	const filePath = toSnapshotFile(location);

	try {
		return commentsSnapshotSchema.parse(JSON.parse(await readFile(filePath, 'utf8')));
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		const pull =
			location.target === 'local' ? 'astro-comments pull --local' : 'astro-comments pull';

		throw new Error(`No usable comments snapshot at ${filePath} (${reason}); run ${pull}`, {
			cause: error,
		});
	}
}

export async function writeCommentsSnapshot(
	store: CommentModerationStore,
	location: SnapshotLocation,
): Promise<SnapshotTally> {
	const filePath = toSnapshotFile(location);
	const [rows, pending] = await Promise.all([store.listApproved(), store.listPending()]);

	await mkdir(path.dirname(filePath), { recursive: true });
	await writeFile(`${filePath}.tmp`, serializeSnapshot(new Date().toISOString(), rows));
	await rename(`${filePath}.tmp`, filePath);

	return { approved: rows.length, filePath, pending: pending.length };
}

// One row per line, so a site committing the file sees an approval as a one-line diff
function serializeSnapshot(pulledAt: string, rows: Array<ApprovedComment>): string {
	const lines = rows.map((row) => JSON.stringify(row)).join(',\n');

	return `{"pulledAt":${JSON.stringify(pulledAt)},"rows":[\n${lines}\n]}\n`;
}

// Local and remote pulls write separate files, so a production build never reads local data
function toSnapshotFile({ directory, target }: SnapshotLocation): string {
	return path.join(directory, `approved-${target}.json`);
}
