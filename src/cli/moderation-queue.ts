import type { OwnerCheck } from '#cli/moderation.ts';
import type { CommentDecision, CommentModerationStore, StoredComment } from '#store.ts';

export interface ModerationTally {
	approved: number;
	rejected: number;
	skipped: number;
	spam: number;
}

type ModerationChoice = (typeof choices)[number];

export type ModerationKey = ModerationChoice['key'];

export type ModerationOutcome =
	| { count: number; kind: 'approvedAll' }
	| { decision: CommentDecision; kind: 'decided' }
	| { kind: 'empty' }
	| { kind: 'missed' };

export interface ModerationPrompt {
	choose: (
		comment: StoredComment,
		context: {
			choices: ReadonlyArray<ModerationChoice>;
			isCandidate: boolean;
			position: number;
			total: number;
		},
	) => Promise<ModerationKey | undefined>;
	report: (outcome: ModerationOutcome) => void;
}

const choices = [
	{ key: 'a', label: 'approve', status: 'approved' },
	{ key: 'r', label: 'reject', status: 'rejected' },
	{ key: 's', label: 'spam', status: 'spam' },
	{ key: 'n', label: 'skip' },
	{ key: 'A', label: 'approve all' },
	{ key: 'q', label: 'quit' },
] as const satisfies ReadonlyArray<{ key: string; label: string; status?: CommentDecision }>;

export async function runModerationQueue(
	store: CommentModerationStore,
	{ isOwnerCandidate, prompt }: { isOwnerCandidate: OwnerCheck; prompt: ModerationPrompt },
): Promise<ModerationTally> {
	const pending = await store.listPending();
	const candidateIds = new Set<string>();

	for (const comment of pending) {
		if (await isOwnerCandidate(comment)) candidateIds.add(comment.id);
	}

	const tally: ModerationTally = { approved: 0, rejected: 0, skipped: 0, spam: 0 };

	if (pending.length === 0) prompt.report({ kind: 'empty' });

	for (const [index, comment] of pending.entries()) {
		const isCandidate = candidateIds.has(comment.id);
		// `A` decides the same row as `a` once this is the last one left
		const available =
			index === pending.length - 1 ? choices.filter((choice) => choice.key !== 'A') : choices;
		const key = await prompt.choose(comment, {
			choices: available,
			isCandidate,
			position: index + 1,
			total: pending.length,
		});
		const choice = available.find((candidate) => candidate.key === key);

		if (!choice || choice.key === 'q') break;

		if (choice.key === 'A') {
			const remaining = pending.slice(index);
			const approvable = remaining.filter((candidate) => !candidateIds.has(candidate.id));

			const decided = await store.decide(
				approvable.map((candidate) => candidate.id),
				'approved',
			);

			tally.approved += decided.length;
			tally.skipped += remaining.length - decided.length;
			prompt.report({ count: decided.length, kind: 'approvedAll' });
			break;
		}

		if (!('status' in choice)) {
			tally.skipped += 1;
			continue;
		}

		const [decided] = await store.decide([comment.id], choice.status, {
			isOwner: isCandidate && choice.status === 'approved',
		});

		if (decided === undefined) {
			tally.skipped += 1;
			prompt.report({ kind: 'missed' });
			continue;
		}

		tally[choice.status] += 1;
		prompt.report({ decision: choice.status, kind: 'decided' });
	}

	return tally;
}
