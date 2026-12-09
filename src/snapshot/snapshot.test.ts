import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { ApprovedComment } from '#schemas.ts';
import type { CommentModerationStore } from '#store.ts';

import {
	readApprovedComments,
	readCommentsSnapshot,
	writeCommentsSnapshot,
} from '#snapshot/snapshot.ts';

let directory: string;

beforeEach(async () => {
	directory = await mkdtemp(path.join(tmpdir(), 'astro-comments-snapshot-'));
});

afterEach(async () => {
	await rm(directory, { recursive: true });
});

function approved(id: string, thread: string): ApprovedComment {
	return {
		author: 'Reader',
		body: 'A comment.',
		createdAt: '2020-01-01T00:00:00.000Z',
		id,
		isOwner: false,
		thread,
	};
}

function storeOf(rows: Array<ApprovedComment>): CommentModerationStore {
	return {
		deleteComment: () => Promise.resolve(undefined),
		getComment: () => Promise.resolve(undefined),
		listApproved: () => Promise.resolve(rows),
		listPending: () => Promise.resolve([]),
		setOwner: () => Promise.resolve(0),
		setStatus: () => Promise.resolve(0),
	};
}

test('writes what a build reads back, into a directory it creates, leaving no temporary file', async () => {
	const rows = [approved('a', 'posts/one'), approved('b', 'posts/two')];
	const location = { directory: path.join(directory, 'cache'), store: 'local' } as const;

	const tally = await writeCommentsSnapshot(storeOf(rows), location);

	expect(tally).toEqual({
		approved: 2,
		filePath: path.join(location.directory, 'approved-local.json'),
		pending: 0,
	});
	expect(await readApprovedComments(location, { isRequired: true })).toEqual(rows);
	expect(await readdir(location.directory)).toEqual(['approved-local.json']);
});

test("keeps each store's pulls apart", async () => {
	await writeCommentsSnapshot(storeOf([approved('a', 'posts/one')]), {
		directory,
		store: 'local',
	});

	await expect(readCommentsSnapshot({ directory, store: 'remote' })).rejects.toThrow(
		`${path.join(directory, 'approved-remote.json')} (ENOENT`,
	);
});

test('a missing snapshot fails a required read, and warns and reads as empty otherwise', async () => {
	const location = { directory, store: 'local' } as const;
	const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());

	await expect(readApprovedComments(location, { isRequired: true })).rejects.toThrow(
		'run astro-comments pull --store local',
	);
	expect(await readApprovedComments(location, { isRequired: false })).toEqual([]);
	expect(warn).toHaveBeenCalledOnce();

	warn.mockRestore();
});

test('writes one row per line, so an approval between pulls adds its own line and changes no other row', async () => {
	const location = { directory, store: 'remote' } as const;
	const first = approved('a', 'posts/one');
	const added = approved('b', 'posts/one');
	const last = approved('c', 'posts/two');

	async function rowLines(rows: Array<ApprovedComment>): Promise<Array<string>> {
		const { filePath } = await writeCommentsSnapshot(storeOf(rows), location);
		const contents = await readFile(filePath, 'utf8');

		return contents.split('\n').slice(1);
	}

	const linesBefore = await rowLines([first, last]);
	const linesAfter = await rowLines([first, added, last]);

	expect(linesAfter.filter((line) => !linesBefore.includes(line))).toEqual([
		`${JSON.stringify(added)},`,
	]);
	expect(linesBefore.filter((line) => !linesAfter.includes(line))).toEqual([]);
});

test('publishes the email hash only when asked', async () => {
	const location = { directory, store: 'remote' } as const;
	const hashed = { ...approved('a', 'posts/one'), emailHash: 'a-hash' };

	await writeCommentsSnapshot(storeOf([hashed]), location);
	const [withheld] = await readApprovedComments(location, { isRequired: true });

	await writeCommentsSnapshot(storeOf([hashed]), location, { publishEmailHash: true });
	const [published] = await readApprovedComments(location, { isRequired: true });

	expect(withheld).not.toHaveProperty('emailHash');
	expect(published).toEqual(hashed);
});

test('refuses a store name that would leave the snapshot directory, even on an optional read', async () => {
	await expect(
		writeCommentsSnapshot(storeOf([]), { directory, store: '../escape' }),
	).rejects.toThrow('hyphens and underscores only, not ../escape');
	await expect(
		readApprovedComments({ directory, store: 'pre/view' }, { isRequired: false }),
	).rejects.toThrow('not pre/view');
	expect(await readdir(directory)).toEqual([]);
});
