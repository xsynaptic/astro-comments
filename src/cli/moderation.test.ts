import { expect, test } from 'vitest';

import type { CommentModerationStore, StoredComment } from '#store.ts';

import { createOwnerCheck, decideComments } from '#cli/moderation.ts';
import { createThreadResolver } from '#registry.ts';
import { createMemoryStore } from '#testing/memory-store.ts';

const owner = 'owner@example.test';

const isSiteOwnerCandidate = createOwnerCheck(
	{ basilisk: [owner] },
	createThreadResolver(() => Promise.resolve({ 'mixes/voyager': { path: '/mixes/voyager/' } })),
);

const isNoOwnerCandidate = createOwnerCheck(
	{},
	createThreadResolver(() => Promise.resolve({})),
);

function pendingOn(thread: string, authorEmail?: string): StoredComment {
	return {
		author: 'Reader',
		body: 'A comment.',
		createdAt: '2020-01-01T00:00:00.000Z',
		id: 'pending',
		isOwner: false,
		source: 'web',
		status: 'pending',
		thread,
		...(authorEmail === undefined ? undefined : { authorEmail }),
	};
}

async function statesOf(store: CommentModerationStore, ids: Array<string>) {
	const states = [];

	for (const id of ids) {
		const comment = await store.getComment(id);

		states.push({ id, isOwner: comment?.isOwner, status: comment?.status });
	}

	return states;
}

test('approving an owner candidate by id makes it the Owner, and only on approval', async () => {
	const store = createMemoryStore([
		{ authorEmail: ' Owner@Example.test ', id: 'mine' },
		{ authorEmail: owner, id: 'rejected-mine' },
		{ id: 'theirs' },
	]);

	await decideComments(store, {
		decision: 'approved',
		ids: ['mine', 'theirs'],
		isOwnerCandidate: isSiteOwnerCandidate,
	});
	await decideComments(store, {
		decision: 'rejected',
		ids: ['rejected-mine'],
		isOwnerCandidate: isSiteOwnerCandidate,
	});

	expect(await statesOf(store, ['mine', 'rejected-mine', 'theirs'])).toEqual([
		{ id: 'mine', isOwner: true, status: 'approved' },
		{ id: 'rejected-mine', isOwner: false, status: 'rejected' },
		{ id: 'theirs', isOwner: false, status: 'approved' },
	]);
});

test('refuses an unknown id and an already decided comment, deciding the rest', async () => {
	const store = createMemoryStore([{ id: 'waiting' }, { id: 'done', status: 'spam' }]);

	const report = await decideComments(store, {
		decision: 'approved',
		ids: ['missing', 'done', 'waiting', 'waiting'],
		isOwnerCandidate: isNoOwnerCandidate,
	});

	expect(report).toEqual({
		decided: [{ id: 'waiting', isOwner: false }],
		refused: [
			{ id: 'missing', reason: 'no such comment' },
			{ id: 'done', reason: 'already spam' },
		],
	});
	await expect(store.getComment('done')).resolves.toMatchObject({ status: 'spam' });
});

test('refuses a comment decided elsewhere between its read and its decision', async () => {
	const store = createMemoryStore([{ id: 'contested' }]);

	const report = await decideComments(store, {
		decision: 'approved',
		ids: ['contested'],
		async isOwnerCandidate(comment) {
			await store.decide([comment.id], 'spam');

			return false;
		},
	});

	expect(report.refused).toEqual([{ id: 'contested', reason: 'decided elsewhere meanwhile' }]);
	await expect(store.getComment('contested')).resolves.toMatchObject({ status: 'spam' });
});

test("marks a candidate only on a page that lists the comment's owner, or lists no owners", async () => {
	const isOwnerCandidate = createOwnerCheck(
		{ basilisk: [owner], soren: ['soren@example.test', 'old@example.test'] },
		createThreadResolver(() =>
			Promise.resolve({
				'labels/y': { path: '/labels/y/' },
				'posts/closed-off': { owners: [], path: '/posts/closed-off/' },
				'releases/soren': { owners: ['soren'], path: '/releases/soren/' },
			}),
		),
	);

	expect(await isOwnerCandidate(pendingOn('releases/soren', 'Old@Example.test'))).toBe(true);
	expect(await isOwnerCandidate(pendingOn('releases/soren', owner))).toBe(false);
	expect(await isOwnerCandidate(pendingOn('labels/y', owner))).toBe(true);
	expect(await isOwnerCandidate(pendingOn('labels/y', 'soren@example.test'))).toBe(true);
	expect(await isOwnerCandidate(pendingOn('posts/closed-off', owner))).toBe(false);
	expect(await isOwnerCandidate(pendingOn('posts/unregistered', owner))).toBe(false);
});

test("reads the registry only for an owner's email, so a queue without one needs no build", async () => {
	const isOwnerCandidate = createOwnerCheck(
		{ basilisk: [owner] },
		createThreadResolver(() =>
			Promise.reject(new Error('No thread registry; build the site first')),
		),
	);

	expect(await isOwnerCandidate(pendingOn('labels/y', 'reader@example.test'))).toBe(false);
	expect(await isOwnerCandidate(pendingOn('labels/y'))).toBe(false);
	await expect(isOwnerCandidate(pendingOn('labels/y', owner))).rejects.toThrow('build the site');
});
