import { expect, test } from 'vitest';

import type { ApprovedComment } from '#schemas.ts';

import { createCommentCatalog } from '#render/comment-catalog.ts';

function approved(id: string, thread: string, minute: number): ApprovedComment {
	return {
		author: 'Reader',
		body: 'A comment.',
		createdAt: new Date(Date.UTC(2020, 0, 1, 0, minute)).toISOString(),
		id,
		isOwner: false,
		thread,
	};
}

test("gathers a page's current and former threads in date order, and nothing from another page", () => {
	const first = approved('first', 'posts/old', 1);
	const second = approved('second', 'posts/new', 2);
	const third = approved('third', 'posts/old', 3);
	const catalog = createCommentCatalog([third, approved('other', 'posts/other', 0), second, first]);

	expect(catalog.forEntry({ formerKeys: ['posts/old', 'posts/older'], key: 'posts/new' })).toEqual([
		first,
		second,
		third,
	]);
});

test('reads a key listed twice once', () => {
	const comment = approved('only', 'posts/one', 1);

	expect(
		createCommentCatalog([comment]).forEntry({ formerKeys: ['posts/one'], key: 'posts/one' }),
	).toEqual([comment]);
});
