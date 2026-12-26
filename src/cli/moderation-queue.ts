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
	const candidateIds = await findCandidateIds(pending, isOwnerCandidate);
	const tally: ModerationTally = { approved: 0, rejected: 0, skipped: 0, spam: 0 };

	if (pending.length === 0) prompt.report({ kind: 'empty' });

	for (const [index, comment] of pending.entries()) {
		const isCandidate = candidateIds.has(comment.id);
		const available = getAvailableChoices(pending.length - index);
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

		const outcome = await decideComment(store, comment.id, choice.status, isCandidate);

		tally[outcome.kind === 'decided' ? outcome.decision : 'skipped'] += 1;
		prompt.report(outcome);
	}

	return tally;
}

function getAvailableChoices(remainingCount: number): ReadonlyArray<ModerationChoice> {
	// `A` decides the same row as `a` once this is the last one left
	return remainingCount === 1 ? choices.filter((choice) => choice.key !== 'A') : choices;
}

async function findCandidateIds(
	pending: ReadonlyArray<StoredComment>,
	isOwnerCandidate: OwnerCheck,
): Promise<Set<string>> {
	const candidateIds = new Set<string>();

	for (const comment of pending) {
		if (await isOwnerCandidate(comment)) candidateIds.add(comment.id);
	}

	return candidateIds;
}

async function decideComment(
	store: CommentModerationStore,
	id: string,
	decision: CommentDecision,
	isCandidate: boolean,
): Promise<Extract<ModerationOutcome, { kind: 'decided' | 'missed' }>> {
	const [decided] = await store.decide([id], decision, {
		isOwner: isCandidate && decision === 'approved',
	});

	if (decided === undefined) return { kind: 'missed' };

	return { decision, kind: 'decided' };
}
