import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { CommentsConfig } from '#cli/define-config.ts';
import type { CommentModerationStore, CommentStoreAdapter } from '#store.ts';

import { loadCommentsConfig, withCommentStore } from '#cli/config.ts';

let directory: string;

beforeEach(async () => {
	directory = await mkdtemp(path.join(tmpdir(), 'astro-comments-config-'));
});

afterEach(async () => {
	await rm(directory, { recursive: true });
});

const emptyStore: CommentModerationStore = {
	deleteComment: () => Promise.resolve(undefined),
	getComment: () => Promise.resolve(undefined),
	listApproved: () => Promise.resolve([]),
	listPending: () => Promise.resolve([]),
	setOwner: () => Promise.resolve(0),
	setStatus: () => Promise.resolve(0),
};

async function writeConfig(stores: string, configDirectory = directory): Promise<void> {
	await mkdir(configDirectory, { recursive: true });
	await writeFile(
		path.join(configDirectory, 'astro-comments.config.ts'),
		`export default {
			snapshotDirectory: 'node_modules/.cache/comments',
			stores: ${stores},
			threadRegistry: '../shared/comment-threads.json',
		};`,
	);
}

function configWith(stores: Record<string, CommentStoreAdapter>): CommentsConfig {
	return {
		directory,
		ignoredOrphans: [],
		owners: {},
		publishEmailHash: false,
		snapshotDirectory: directory,
		stores,
		threadRegistry: path.join(directory, 'comment-threads.json'),
	};
}

test("resolves the config's paths against its own directory, not the working one", async () => {
	await writeConfig(`{ local: { open() {} } }`);

	const config = await loadCommentsConfig(directory);

	expect(config.directory).toBe(directory);
	expect(config.snapshotDirectory).toBe(path.join(directory, 'node_modules/.cache/comments'));
	expect(config.threadRegistry).toBe(path.resolve(directory, '../shared/comment-threads.json'));
});

test('refuses a store that is not an adapter, and a store name no snapshot file could take', async () => {
	await writeConfig(`{ local: { path: 'comments.sqlite' } }`);
	await expect(loadCommentsConfig(directory)).rejects.toThrow('an adapter with an open() method');

	const badName = path.join(directory, 'bad-name');

	await writeConfig(`{ 'pre/view': { open() {} } }`, badName);
	await expect(loadCommentsConfig(badName)).rejects.toThrow('letters, digits, hyphens');
});

test('opens the named store with the config directory, and names the stores it has for any other', async () => {
	const open = vi.fn(() => Promise.resolve({ ...emptyStore, [Symbol.asyncDispose]: vi.fn() }));
	const config = configWith({ local: { open }, remote: { open } });

	await withCommentStore(config, 'local', (store) => store.listPending());

	expect(open).toHaveBeenCalledWith({ configDirectory: directory });
	await expect(withCommentStore(config, 'preview', () => Promise.resolve())).rejects.toThrow(
		'No store named preview; astro-comments.config.ts names local, remote',
	);
	await expect(withCommentStore(config, 'toString', () => Promise.resolve())).rejects.toThrow(
		'No store named toString',
	);
});

test('disposes the store when the command throws', async () => {
	const dispose = vi.fn(() => Promise.resolve());
	const config = configWith({
		local: { open: () => Promise.resolve({ ...emptyStore, [Symbol.asyncDispose]: dispose }) },
	});

	await expect(
		withCommentStore(config, 'local', () => Promise.reject(new Error('mid-command'))),
	).rejects.toThrow('mid-command');
	expect(dispose).toHaveBeenCalledOnce();
});
