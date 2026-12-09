import path from 'node:path';
import { styleText } from 'node:util';

import type { CommentsConfig } from '#cli/define-config.ts';
import type { ModerationTally } from '#cli/moderation-queue.ts';
import type { DecisionReport } from '#cli/moderation.ts';
import type { ModerationSession } from '#cli/session.ts';
import type { SnapshotTally } from '#snapshot/snapshot.ts';
import type { CommentDecision, StoredComment } from '#store.ts';

import { runModerationQueue } from '#cli/moderation-queue.ts';
import { decideComments, decisionColours } from '#cli/moderation.ts';
import { findOrphanedThreads, printOrphanedThreads } from '#cli/orphans.ts';
import { readThreadRegistry } from '#cli/registry-file.ts';
import { withModerationSession } from '#cli/session.ts';
import { createTerminalPrompt, isDeletionConfirmed, printComment } from '#cli/terminal.ts';

export function decideByIds(
	config: CommentsConfig,
	storeName: string,
	{ decision, ids }: { decision: CommentDecision; ids: ReadonlyArray<string> },
): Promise<DecisionReport> {
	return runStoreCommand(config, storeName, async ({ isOwnerCandidate, store }) => {
		const report = await decideComments(store, { decision, ids, isOwnerCandidate });

		for (const { id, isOwner } of report.decided) {
			console.log(
				styleText(
					decisionColours[decision],
					`✓ ${decision} ${id}${isOwner ? ' as the Owner' : ''}`,
				),
			);
		}

		for (const { id, reason } of report.refused) {
			console.error(styleText('yellow', `✗ ${id}: ${reason}`));
		}

		return report;
	});
}

export function deleteComment(
	config: CommentsConfig,
	storeName: string,
	{ id, isConfirmed }: { id: string; isConfirmed: boolean },
): Promise<StoredComment | undefined> {
	if (!isConfirmed && !process.stdin.isTTY) {
		throw new Error('delete needs --yes without an interactive terminal');
	}

	return runStoreCommand(config, storeName, async ({ store }) => {
		const comment = await store.getComment(id);

		if (!comment) throw new Error(`No comment with id ${id}`);

		if (!isConfirmed && !(await isDeletionConfirmed(comment))) {
			console.log(styleText('dim', 'Kept'));
			return;
		}

		const deleted = await store.deleteComment(id);

		console.log(styleText('green', `✓ Deleted ${id}`));

		return deleted;
	});
}

export function listPendingComments(
	config: CommentsConfig,
	storeName: string,
	{ isJson }: { isJson: boolean },
): Promise<void> {
	return runStoreCommand(config, storeName, async ({ isOwnerCandidate, store }) => {
		const pending = await store.listPending();
		const rows = [];

		for (const comment of pending) {
			rows.push({ ...comment, isOwnerCandidate: await isOwnerCandidate(comment) });
		}

		if (isJson) {
			console.log(JSON.stringify(rows));
			return;
		}

		if (rows.length === 0) console.log(styleText('green', '✓ Nothing pending'));

		for (const { isOwnerCandidate: isCandidate, ...comment } of rows) {
			printComment(
				comment,
				isCandidate ? styleText('yellow', 'Owner') : styleText('dim', 'pending'),
			);
		}
	});
}

export function moderateComments(
	config: CommentsConfig,
	storeName: string,
): Promise<ModerationTally> {
	if (!process.stdin.isTTY) {
		throw new Error(
			'moderate needs an interactive terminal; list the queue with pending, then approve, reject or spam by id',
		);
	}

	return runStoreCommand(config, storeName, async ({ isOwnerCandidate, store }) => {
		console.log(styleText('bold', `Moderation queue · ${storeName}`));

		const tally = await runModerationQueue(store, {
			isOwnerCandidate,
			prompt: createTerminalPrompt(),
		});

		console.log(
			styleText(
				'dim',
				`Approved ${String(tally.approved)} · rejected ${String(tally.rejected)} · spam ${String(tally.spam)} · skipped ${String(tally.skipped)}`,
			),
		);

		return tally;
	});
}

export async function printPull(config: CommentsConfig, storeName: string): Promise<void> {
	printPullTally(await pullComments(config, storeName));
}

export function pullComments(config: CommentsConfig, storeName: string): Promise<SnapshotTally> {
	return withModerationSession(config, storeName, (session) => session.publish());
}

// The registry is read before the store opens, so a missing build fails without credentials
export async function reportOrphans(config: CommentsConfig, storeName: string): Promise<void> {
	const registry = await readThreadRegistry(config.threadRegistry);
	const orphans = await runStoreCommand(config, storeName, ({ store }) =>
		findOrphanedThreads(store, registry, config.ignoredOrphans),
	);

	printOrphanedThreads(orphans);
}

function printPullTally({ approved, filePath, pending }: SnapshotTally): void {
	const written = approved === 1 ? 'comment' : 'comments';

	console.log(
		styleText(
			'green',
			`✓ ${String(approved)} approved ${written} written to ${path.relative(process.cwd(), filePath)}`,
		),
	);

	if (pending > 0) console.log(styleText('yellow', `${String(pending)} pending`));
}

function runStoreCommand<Result>(
	config: CommentsConfig,
	storeName: string,
	command: (session: ModerationSession) => Promise<Result>,
): Promise<Result> {
	return withModerationSession(config, storeName, command, { onPublished: printPullTally });
}
