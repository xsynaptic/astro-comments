import type { ThreadEntry } from '#registry.ts';
import type { ApprovedComment } from '#schemas.ts';

export interface CommentCatalog {
	forEntry: (entry: Pick<ThreadEntry, 'formerKeys' | 'key'>) => Array<ApprovedComment>;
}

export function createCommentCatalog(rows: Iterable<ApprovedComment>): CommentCatalog {
	const commentsByThread = new Map<string, Array<ApprovedComment>>();

	for (const row of rows) {
		const existing = commentsByThread.get(row.thread);

		if (existing) existing.push(row);
		else commentsByThread.set(row.thread, [row]);
	}

	return {
		forEntry({ formerKeys = [], key }) {
			return [...new Set([key, ...formerKeys])]
				.flatMap((thread) => commentsByThread.get(thread) ?? [])
				.toSorted((left, right) => left.createdAt.localeCompare(right.createdAt));
		},
	};
}
