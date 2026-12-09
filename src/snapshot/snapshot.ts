import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

import type { ApprovedComment } from '#schemas.ts';
import type { CommentModerationStore } from '#store.ts';

import { approvedCommentSchema } from '#schemas.ts';

const storeNamePattern = /^[\w-]+$/;

const storeNameRule = 'A store name takes letters, digits, hyphens and underscores only';

export const storeNameSchema = z.string().regex(storeNamePattern, storeNameRule);

export interface SnapshotLocation {
	directory: string;
	store: string;
}

export interface SnapshotOptions {
	// The hash is an unsalted SHA-256, so anyone holding an address can test it against a published one
	publishEmailHash?: boolean;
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
	assertStoreName(location.store);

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

		throw new Error(
			`No usable comments snapshot at ${filePath} (${reason}); run astro-comments pull --store ${location.store}`,
			{ cause: error },
		);
	}
}

export async function writeCommentsSnapshot(
	store: Pick<CommentModerationStore, 'listApproved' | 'listPending'>,
	location: SnapshotLocation,
	{ publishEmailHash = false }: SnapshotOptions = {},
): Promise<SnapshotTally> {
	const filePath = toSnapshotFile(location);
	const [approved, pending] = await Promise.all([store.listApproved(), store.listPending()]);
	const rows = publishEmailHash ? approved : approved.map((row) => withoutEmailHash(row));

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

// Each store writes its own file, so a production build never reads local data
function toSnapshotFile({ directory, store }: SnapshotLocation): string {
	assertStoreName(store);

	return path.join(directory, `approved-${store}.json`);
}

function assertStoreName(store: string): void {
	if (!storeNamePattern.test(store)) throw new Error(`${storeNameRule}, not ${store}`);
}

function withoutEmailHash(row: ApprovedComment): ApprovedComment {
	const published = { ...row };

	delete published.emailHash;

	return published;
}
