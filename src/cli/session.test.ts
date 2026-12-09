import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { CommentsConfig } from '#cli/define-config.ts';
import type { CommentModerationStore, CommentStoreAdapter } from '#store.ts';

import { withModerationSession } from '#cli/session.ts';
import { readCommentsSnapshot } from '#snapshot/snapshot.ts';
import { createMemoryStore } from '#testing/memory-store.ts';

let directory: string;

beforeEach(async () => {
	directory = await mkdtemp(path.join(tmpdir(), 'astro-comments-session-'));
});

afterEach(async () => {
	await rm(directory, { recursive: true });
});

// One store across opens, its methods inherited rather than own, as a class-based adapter's would be
function memoryAdapter({
	overrides = {},
	store,
}: {
	overrides?: Partial<AsyncDisposable & CommentModerationStore>;
	store: ReturnType<typeof createMemoryStore>;
}): CommentStoreAdapter {
	return {
		open: () =>
			Promise.resolve(
				Object.assign(Object.create(store) as typeof store, {
					[Symbol.asyncDispose]: () => Promise.resolve(),
					...overrides,
				}),
			),
	};
}

function configWith(stores: Record<string, CommentStoreAdapter>): CommentsConfig {
	return {
		directory,
		ignoredOrphans: [],
		owners: {},
		publishEmailHash: false,
		snapshotDirectory: path.join(directory, 'snapshots'),
		stores,
		threadRegistry: path.join(directory, 'comment-threads.json'),
	};
}

async function snapshotIds(): Promise<Array<string>> {
	const { rows } = await readCommentsSnapshot({
		directory: path.join(directory, 'snapshots'),
		store: 'local',
	});

	return rows.map((row) => row.id);
}

test('opens the named store with the config directory, and names the stores it has for any other', async () => {
	const open = vi.fn(memoryAdapter({ store: createMemoryStore() }).open);
	const config = configWith({ local: { open }, remote: { open } });

	await withModerationSession(config, 'local', ({ store }) => store.listPending());

	expect(open).toHaveBeenCalledWith({ configDirectory: directory });
	await expect(withModerationSession(config, 'preview', () => Promise.resolve())).rejects.toThrow(
		'No store named preview; astro-comments.config.ts names local, remote',
	);
	await expect(withModerationSession(config, 'toString', () => Promise.resolve())).rejects.toThrow(
		'No store named toString',
	);
});

test('disposes the store when the command throws', async () => {
	const dispose = vi.fn(() => Promise.resolve());
	const config = configWith({
		local: memoryAdapter({
			overrides: { [Symbol.asyncDispose]: dispose },
			store: createMemoryStore(),
		}),
	});

	await expect(
		withModerationSession(config, 'local', () => Promise.reject(new Error('mid-command'))),
	).rejects.toThrow('mid-command');
	expect(dispose).toHaveBeenCalledOnce();
});

test('publishes as it ends, and only when an approval or the deletion of an approved comment changed the snapshot', async () => {
	const onPublished = vi.fn();
	const config = configWith({
		local: memoryAdapter({
			store: createMemoryStore([
				{ id: 'shown', status: 'approved' },
				{ id: 'held' },
				{ id: 'junk' },
				{ id: 'welcome' },
			]),
		}),
	});

	await withModerationSession(
		config,
		'local',
		async ({ store }) => {
			await store.decide(['junk'], 'spam');
			await store.deleteComment('held');
			await store.decide(['shown'], 'approved');
		},
		{ onPublished },
	);
	expect(onPublished).not.toHaveBeenCalled();

	await withModerationSession(
		config,
		'local',
		({ store }) => store.decide(['welcome'], 'approved'),
		{
			onPublished,
		},
	);
	expect(onPublished).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ approved: 2 }));
	expect(await snapshotIds()).toEqual(['shown', 'welcome']);

	await withModerationSession(config, 'local', ({ store }) => store.deleteComment('shown'), {
		onPublished,
	});
	expect(await snapshotIds()).toEqual(['welcome']);
});

test('publishes a pull once, without calling back', async () => {
	const onPublished = vi.fn();
	const config = configWith({
		local: memoryAdapter({ store: createMemoryStore([{ id: 'shown', status: 'approved' }]) }),
	});

	await withModerationSession(config, 'local', ({ publish }) => publish(), { onPublished });

	expect(onPublished).not.toHaveBeenCalled();
	expect(await snapshotIds()).toEqual(['shown']);
});

test('publishes an approval that landed before the command failed, and throws the command error', async () => {
	const config = configWith({
		local: memoryAdapter({ store: createMemoryStore([{ id: 'early' }, { id: 'late' }]) }),
	});

	await expect(
		withModerationSession(config, 'local', async ({ store }) => {
			await store.decide(['early'], 'approved');

			throw new Error('No thread registry; build the site first');
		}),
	).rejects.toThrow('build the site first');
	expect(await snapshotIds()).toEqual(['early']);
});

test('counts a failed approval as a change, since an earlier batch may have landed', async () => {
	const store = createMemoryStore([{ id: 'landed' }]);
	const config = configWith({
		local: memoryAdapter({
			overrides: {
				async decide(...decision) {
					await store.decide(...decision);

					throw new Error('D1 answered 503');
				},
			},
			store,
		}),
	});

	await expect(
		withModerationSession(config, 'local', ({ store: session }) =>
			session.decide(['landed'], 'approved'),
		),
	).rejects.toThrow('D1 answered 503');
	expect(await snapshotIds()).toEqual(['landed']);
});

test('lets the command error win when publishing after it fails too', async () => {
	const config = {
		...configWith({ local: memoryAdapter({ store: createMemoryStore([{ id: 'early' }]) }) }),
		snapshotDirectory: path.join(import.meta.filename, 'not-a-directory'),
	};

	const failure = withModerationSession(config, 'local', async ({ store }) => {
		await store.decide(['early'], 'approved');

		throw new Error('mid-command');
	});

	await expect(failure).rejects.toBeInstanceOf(SuppressedError);
	await expect(failure).rejects.toMatchObject({ suppressed: new Error('mid-command') });
});
