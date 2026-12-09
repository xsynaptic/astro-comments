import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';

import type { CommentsConfig } from '#cli/define-config.ts';

import { commentsConfigSchema } from '#cli/define-config.ts';

export const configFileName = 'astro-comments.config.ts';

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
