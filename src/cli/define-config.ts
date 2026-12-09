import { z } from 'zod';

import type { CommentStoreAdapter } from '#store.ts';

import { storeNameSchema } from '#snapshot/snapshot.ts';

const commentStoreAdapterSchema = z.custom<CommentStoreAdapter>(
	(value) =>
		typeof value === 'object' &&
		value !== null &&
		'open' in value &&
		typeof value.open === 'function',
	'A store must be an adapter with an open() method',
);

export const commentsConfigSchema = z.object({
	ignoredOrphans: z.array(z.string()).default([]),
	owners: z
		.record(
			z.string(),
			z
				.array(z.string().optional())
				.transform((emails) =>
					emails.filter((email): email is string => email !== undefined && email !== ''),
				),
		)
		.default({}),
	publishEmailHash: z.boolean().default(false),
	snapshotDirectory: z.string(),
	stores: z.record(storeNameSchema, commentStoreAdapterSchema),
	threadRegistry: z.string(),
});

export type CommentsConfig = z.output<typeof commentsConfigSchema> & { directory: string };

type CommentsConfigInput = z.input<typeof commentsConfigSchema>;

export function defineCommentsConfig(config: CommentsConfigInput): CommentsConfigInput {
	return config;
}
