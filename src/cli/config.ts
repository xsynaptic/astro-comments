import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';

import type { CommentsConfig } from '#cli/define-config.ts';
import type { CommentModerationStore, CommentStoreAdapter } from '#store.ts';

import { commentsConfigSchema } from '#cli/define-config.ts';

const configFileName = 'astro-comments.config.ts';

// Paths resolve against the config's directory, wherever the command runs
export async function loadCommentsConfig(directory: string): Promise<CommentsConfig> {
	const configModule: unknown = await import(
		pathToFileURL(path.join(directory, configFileName)).href
	);
	const config = z.object({ default: commentsConfigSchema }).parse(configModule).default;

	return {
		...config,
		directory,
		snapshotDirectory: path.resolve(directory, config.snapshotDirectory),
		threadRegistry: path.resolve(directory, config.threadRegistry),
	};
}

export async function withCommentStore<Result>(
	config: CommentsConfig,
	storeName: string,
	run: (store: CommentModerationStore) => Promise<Result>,
): Promise<Result> {
	await using store = await findStoreAdapter(config, storeName).open({
		configDirectory: config.directory,
	});

	return await run(store);
}

function findStoreAdapter(config: CommentsConfig, storeName: string): CommentStoreAdapter {
	const adapter = Object.hasOwn(config.stores, storeName) ? config.stores[storeName] : undefined;

	if (!adapter) {
		const names = Object.keys(config.stores);

		throw new Error(
			`No store named ${storeName}; ${configFileName} names ${names.length > 0 ? names.join(', ') : 'none'}`,
		);
	}

	return adapter;
}
