import { beforeEach, describe, expect, test } from 'vitest';

import type { ModerationKey, ModerationOutcome, ModerationPrompt } from '#cli/moderation-queue.ts';
import type { CommentModerationStore, StoredComment } from '#store.ts';

import { runModerationQueue } from '#cli/moderation-queue.ts';
import { createOwnerCheck } from '#cli/moderation.ts';
import { createThreadResolver } from '#registry.ts';

const owner = 'owner@example.test';

const isOwnerCandidate = createOwnerCheck(
	{ basilisk: [owner] },
	createThreadResolver(() => Promise.resolve({ 'mixes/voyager': { path: '/mixes/voyager/' } })),
);

let comments: Array<StoredComment>;

beforeEach(() => {
	comments = [];
});

function scripted(keys: Array<ModerationKey>): ModerationPrompt & {
	offered: Array<Array<string>>;
	outcomes: Array<ModerationOutcome>;
} {
	const offered: Array<Array<string>> = [];
	const outcomes: Array<ModerationOutcome> = [];

	return {
		choose(_comment, { choices }) {
			offered.push(choices.map((choice) => choice.key));

			return Promise.resolve(keys.shift());
		},
		offered,
		outcomes,
		report(outcome) {
			outcomes.push(outcome);
		},
	};
}

function moderate(prompt: ModerationPrompt) {
	return runModerationQueue(createStore(), { isOwnerCandidate, prompt });
}

function seed(rows: Array<{ email?: string; id: string }>): void {
	comments = rows.map(({ email, id }, index) => ({
		author: 'Reader',
		body: 'A comment.',
		createdAt: new Date(index * 1000).toISOString(),
		id,
		isOwner: false,
		source: 'web',
		status: 'pending',
		thread: 'mixes/voyager',
		...(email === undefined ? undefined : { authorEmail: email }),
	}));
}

function update(ids: Array<string>, change: Partial<StoredComment>): Promise<number> {
	const matched = comments.filter((comment) => ids.includes(comment.id));

	for (const comment of matched) Object.assign(comment, change);

	return Promise.resolve(matched.length);
}

function createStore(): CommentModerationStore {
	return {
		deleteComment: () => Promise.resolve(undefined),
		getComment: () => Promise.resolve(undefined),
		listApproved: () => Promise.resolve([]),
		listPending: () => Promise.resolve(comments.filter((comment) => comment.status === 'pending')),
		setOwner: (ids, isOwner) => update(ids, { isOwner }),
		setStatus: (ids, status) => update(ids, { status }),
	};
}

function stateOf(id: string) {
	const comment = comments.find((candidate) => candidate.id === id);

	return { isOwner: comment?.isOwner, status: comment?.status };
}

describe('the moderation queue', () => {
	test("marks an approved comment as the Owner's only when its email is an owner's", async () => {
		seed([
			{ email: ' Owner@Example.test ', id: 'mine' },
			{ email: 'reader@example.test', id: 'theirs' },
		]);
		await moderate(scripted(['a', 'a']));

		expect(stateOf('mine')).toEqual({ isOwner: true, status: 'approved' });
		expect(stateOf('theirs')).toEqual({ isOwner: false, status: 'approved' });
	});

	test("never marks a rejected owner-email comment as the Owner's", async () => {
		seed([{ email: owner, id: 'impostor' }]);
		await moderate(scripted(['r']));

		expect(stateOf('impostor')).toEqual({ isOwner: false, status: 'rejected' });
	});

	test('leaves owner candidates pending when approving all', async () => {
		seed([{ id: 'first' }, { email: owner, id: 'candidate' }, { id: 'last' }]);
		const prompt = scripted(['A']);
		const tally = await moderate(prompt);

		expect(stateOf('first').status).toBe('approved');
		expect(stateOf('last').status).toBe('approved');
		expect(stateOf('candidate')).toEqual({ isOwner: false, status: 'pending' });
		expect(tally).toEqual({ approved: 2, rejected: 0, skipped: 1, spam: 0 });
		expect(prompt.outcomes).toEqual([{ count: 2, kind: 'approvedAll' }]);
	});

	test('offers approve all on every row but the last', async () => {
		seed([{ id: 'first' }, { id: 'last' }]);

		const prompt = scripted(['n', 'n']);

		expect(await moderate(prompt)).toEqual({ approved: 0, rejected: 0, skipped: 2, spam: 0 });
		expect(prompt.offered.map((keys) => keys.includes('A'))).toEqual([true, false]);
	});

	test('stops on quit, leaving the rest pending and uncounted', async () => {
		seed([{ id: 'first' }, { id: 'second' }, { id: 'third' }]);

		const tally = await moderate(scripted(['s', 'q']));

		expect(stateOf('first').status).toBe('spam');
		expect(stateOf('second').status).toBe('pending');
		expect(tally).toEqual({ approved: 0, rejected: 0, skipped: 0, spam: 1 });
	});

	test('reports an empty queue', async () => {
		const prompt = scripted([]);

		await moderate(prompt);

		expect(prompt.outcomes).toEqual([{ kind: 'empty' }]);
	});
});
