import path from 'node:path';
import { styleText } from 'node:util';

import type { CommentsConfig } from '#cli/define-config.ts';
import type { ModerationTally } from '#cli/moderation-queue.ts';
import type { Decision, DecisionReport, OwnerCheck } from '#cli/moderation.ts';
import type { SnapshotTally } from '#snapshot/snapshot.ts';
import type { CommentModerationStore, StoredComment } from '#store.ts';

import { withCommentStore } from '#cli/config.ts';
import { runModerationQueue } from '#cli/moderation-queue.ts';
import { createOwnerCheck, decideComments, decisionColours } from '#cli/moderation.ts';
import { findOrphanedThreads, printOrphanedThreads } from '#cli/orphans.ts';
import { readThreadRegistry } from '#cli/registry-file.ts';
import { createTerminalPrompt, printComment, readKey } from '#cli/terminal.ts';
import { createThreadResolver } from '#registry.ts';
import { writeCommentsSnapshot } from '#snapshot/snapshot.ts';

interface CommandOutcome<Result> {
	isPublished: boolean;
	result: Result;
}

export function decideByIds(
	config: CommentsConfig,
	storeName: string,
	{ decision, ids }: { decision: Decision; ids: ReadonlyArray<string> },
): Promise<DecisionReport> {
	return runPublishingCommand(config, storeName, async (store) => {
		const report = await decideComments(store, {
			decision,
			ids,
			isOwnerCandidate: createConfigOwnerCheck(config),
		});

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

		return { isPublished: decision === 'approved' && report.decided.length > 0, result: report };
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

	return runPublishingCommand(config, storeName, async (store) => {
		const comment = await store.getComment(id);

		if (!comment) throw new Error(`No comment with id ${id}`);

		if (!isConfirmed && !(await isDeleteConfirmed(comment))) {
			console.log(styleText('dim', 'Kept'));
			return { isPublished: false, result: undefined };
		}

		const deleted = await store.deleteComment(id);

		console.log(styleText('green', `✓ Deleted ${id}`));

		return { isPublished: deleted?.status === 'approved', result: deleted };
	});
}

export async function listPendingComments(
	config: CommentsConfig,
	storeName: string,
	{ isJson }: { isJson: boolean },
): Promise<void> {
	const isOwnerCandidate = createConfigOwnerCheck(config);
	const pending = await withCommentStore(config, storeName, (store) => store.listPending());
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
		printComment(comment, isCandidate ? styleText('yellow', 'Owner') : styleText('dim', 'pending'));
	}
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

	return runPublishingCommand(config, storeName, async (store) => {
		console.log(styleText('bold', `Moderation queue · ${storeName}`));

		const tally = await runModerationQueue(store, {
			isOwnerCandidate: createConfigOwnerCheck(config),
			prompt: createTerminalPrompt(),
		});

		console.log(
			styleText(
				'dim',
				`Approved ${String(tally.approved)} · rejected ${String(tally.rejected)} · spam ${String(tally.spam)} · skipped ${String(tally.skipped)}`,
			),
		);

		return { isPublished: tally.approved > 0, result: tally };
	});
}

export async function printPull(config: CommentsConfig, storeName: string): Promise<void> {
	printPullTally(await pullComments(config, storeName));
}

export function pullComments(config: CommentsConfig, storeName: string): Promise<SnapshotTally> {
	return withCommentStore(config, storeName, (store) =>
		writeConfigSnapshot(config, storeName, store),
	);
}

export async function reportOrphans(config: CommentsConfig, storeName: string): Promise<void> {
	const orphans = await withCommentStore(config, storeName, (store) =>
		findOrphanedThreads(store, config.threadRegistry, config.ignoredOrphans),
	);

	printOrphanedThreads(orphans);
}

function createConfigOwnerCheck(config: CommentsConfig): OwnerCheck {
	return createOwnerCheck(
		config.owners,
		createThreadResolver(() => readThreadRegistry(config.threadRegistry)),
	);
}

async function isDeleteConfirmed(comment: StoredComment): Promise<boolean> {
	printComment(comment, styleText('dim', comment.status));
	console.log(
		`  ${styleText(['red', 'bold'], 'Delete permanently?')}  ${styleText('dim', 'y / n')}`,
	);

	return (await readKey(['y', 'n'])) === 'y';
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

function runPublishingCommand<Result>(
	config: CommentsConfig,
	storeName: string,
	command: (store: CommentModerationStore) => Promise<CommandOutcome<Result>>,
): Promise<Result> {
	return withCommentStore(config, storeName, async (store) => {
		const { isPublished, result } = await command(store);

		if (isPublished) printPullTally(await writeConfigSnapshot(config, storeName, store));

		return result;
	});
}

function writeConfigSnapshot(
	config: CommentsConfig,
	storeName: string,
	store: CommentModerationStore,
): Promise<SnapshotTally> {
	return writeCommentsSnapshot(
		store,
		{ directory: config.snapshotDirectory, store: storeName },
		{ publishEmailHash: config.publishEmailHash },
	);
}
