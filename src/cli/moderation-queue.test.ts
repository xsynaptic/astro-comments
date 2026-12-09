import { beforeEach, describe, expect, test } from 'vitest';

import type { ModerationKey, ModerationOutcome, ModerationPrompt } from '#cli/moderation-queue.ts';
import type { SeedComment } from '#testing/memory-store.ts';

import { runModerationQueue } from '#cli/moderation-queue.ts';
import { createOwnerCheck } from '#cli/moderation.ts';
import { createThreadResolver } from '#registry.ts';
import { createMemoryStore } from '#testing/memory-store.ts';

const owner = 'owner@example.test';

const isOwnerCandidate = createOwnerCheck(
	{ basilisk: [owner] },
	createThreadResolver(() => Promise.resolve({ 'mixes/voyager': { path: '/mixes/voyager/' } })),
);

let store = createMemoryStore();

beforeEach(() => {
	store = createMemoryStore();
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
	return runModerationQueue(store, { isOwnerCandidate, prompt });
}

function seed(rows: Array<SeedComment>): void {
	store = createMemoryStore(rows);
}

async function stateOf(id: string) {
	const comment = await store.getComment(id);

	return { isOwner: comment?.isOwner, status: comment?.status };
}

describe('the moderation queue', () => {
	test("marks an approved comment as the Owner's only when its email is an owner's", async () => {
		seed([
			{ authorEmail: ' Owner@Example.test ', id: 'mine' },
			{ authorEmail: 'reader@example.test', id: 'theirs' },
		]);
		await moderate(scripted(['a', 'a']));

		expect(await stateOf('mine')).toEqual({ isOwner: true, status: 'approved' });
		expect(await stateOf('theirs')).toEqual({ isOwner: false, status: 'approved' });
	});

	test("never marks a rejected owner-email comment as the Owner's", async () => {
		seed([{ authorEmail: owner, id: 'impostor' }]);
		await moderate(scripted(['r']));

		expect(await stateOf('impostor')).toEqual({ isOwner: false, status: 'rejected' });
	});

	test('leaves owner candidates pending when approving all', async () => {
		seed([{ id: 'first' }, { authorEmail: owner, id: 'candidate' }, { id: 'last' }]);
		const prompt = scripted(['A']);
		const tally = await moderate(prompt);

		expect(await stateOf('first')).toMatchObject({ status: 'approved' });
		expect(await stateOf('last')).toMatchObject({ status: 'approved' });
		expect(await stateOf('candidate')).toEqual({ isOwner: false, status: 'pending' });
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

		expect(await stateOf('first')).toMatchObject({ status: 'spam' });
		expect(await stateOf('second')).toMatchObject({ status: 'pending' });
		expect(tally).toEqual({ approved: 0, rejected: 0, skipped: 0, spam: 1 });
	});

	test('counts a comment decided elsewhere while on screen as skipped, and says so', async () => {
		seed([{ id: 'contested' }]);

		const prompt = scripted(['a']);
		const { choose } = prompt;

		prompt.choose = async (comment, context) => {
			await store.decide([comment.id], 'spam');

			return choose(comment, context);
		};

		expect(await moderate(prompt)).toEqual({ approved: 0, rejected: 0, skipped: 1, spam: 0 });
		expect(prompt.outcomes).toEqual([{ kind: 'missed' }]);
		expect(await stateOf('contested')).toMatchObject({ status: 'spam' });
	});

	test('reports an empty queue', async () => {
		const prompt = scripted([]);

		await moderate(prompt);

		expect(prompt.outcomes).toEqual([{ kind: 'empty' }]);
	});
});
