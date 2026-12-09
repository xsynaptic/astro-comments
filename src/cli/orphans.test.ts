import { expect, test } from 'vitest';

import { findOrphanedThreads } from '#cli/orphans.ts';
import { createMemoryStore } from '#testing/memory-store.ts';

test('reports threads the registry does not hold, leaving out closed pages and ignored keys', async () => {
	const approvedThreads = [
		'posts/open',
		'posts/closed',
		'posts/unpublished',
		'posts/lost',
		'posts/lost',
	];
	const store = createMemoryStore([
		...approvedThreads.map((thread, index) => ({
			id: `approved-${String(index)}`,
			status: 'approved' as const,
			thread,
		})),
		{ id: 'pending', thread: 'posts/lost' },
		{ id: 'rejected', status: 'rejected', thread: 'posts/gone' },
	]);
	const registry = {
		'posts/closed': { closesAt: '1970-01-01T00:00:00.000Z', path: '/closed/' },
		'posts/open': { path: '/open/' },
	};

	await expect(findOrphanedThreads(store, registry, ['posts/unpublished'])).resolves.toEqual([
		{ approved: 2, pending: 1, thread: 'posts/lost' },
	]);
});
