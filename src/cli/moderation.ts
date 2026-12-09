import type { ThreadResolver } from '#registry.ts';
import type { CommentDecision, CommentModerationStore, StoredComment } from '#store.ts';

import { normalizeEmail } from '#comment-text.ts';

export const decisionColours = {
	approved: 'green',
	rejected: 'red',
	spam: 'magenta',
} as const satisfies Record<CommentDecision, string>;

export interface DecisionReport {
	decided: Array<{ id: string; isOwner: boolean }>;
	refused: Array<{ id: string; reason: string }>;
}

export type OwnerCheck = (comment: StoredComment) => Promise<boolean>;

// The form has no login, so a matching email only marks a candidate; approving it is what vouches
// The registry is read only for an email some owner holds, so most queues never need a build
export function createOwnerCheck(
	owners: Readonly<Record<string, ReadonlyArray<string>>>,
	resolveThread: ThreadResolver,
): OwnerCheck {
	const ownerIdsByEmail = new Map<string, Set<string>>();

	for (const [ownerId, emails] of Object.entries(owners)) {
		for (const email of emails) {
			const normalized = normalizeEmail(email);
			const ownerIds = ownerIdsByEmail.get(normalized) ?? new Set<string>();

			ownerIds.add(ownerId);
			ownerIdsByEmail.set(normalized, ownerIds);
		}
	}

	return async (comment) => {
		if (comment.authorEmail === undefined) return false;

		const ownerIds = ownerIdsByEmail.get(normalizeEmail(comment.authorEmail));

		if (ownerIds === undefined) return false;

		const page = await resolveThread(comment.thread);

		if (page === undefined) return false;

		if (page.owners === undefined) return true;

		return page.owners.some((ownerId) => ownerIds.has(ownerId));
	};
}

// Naming an id is an explicit decision, so an owner candidate approved here becomes the Owner
export async function decideComments(
	store: CommentModerationStore,
	{
		decision,
		ids,
		isOwnerCandidate,
	}: { decision: CommentDecision; ids: ReadonlyArray<string>; isOwnerCandidate: OwnerCheck },
): Promise<DecisionReport> {
	const report: DecisionReport = { decided: [], refused: [] };
	const uniqueIds = new Set(ids);

	for (const id of uniqueIds) {
		const comment = await store.getComment(id);

		if (!comment) {
			report.refused.push({ id, reason: 'no such comment' });
			continue;
		}

		if (comment.status !== 'pending') {
			report.refused.push({ id, reason: `already ${comment.status}` });
			continue;
		}

		const isOwner = decision === 'approved' && (await isOwnerCandidate(comment));
		const [decided] = await store.decide([id], decision, { isOwner });

		if (decided === undefined) {
			report.refused.push({ id, reason: 'decided elsewhere meanwhile' });
			continue;
		}

		report.decided.push({ id, isOwner });
	}

	return report;
}
