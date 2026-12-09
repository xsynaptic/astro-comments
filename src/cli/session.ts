import type { CommentsConfig } from '#cli/define-config.ts';
import type { OwnerCheck } from '#cli/moderation.ts';
import type { SnapshotTally } from '#snapshot/snapshot.ts';
import type { CommentModerationStore, CommentStoreAdapter } from '#store.ts';

import { configFileName } from '#cli/config.ts';
import { createOwnerCheck } from '#cli/moderation.ts';
import { readThreadRegistry } from '#cli/registry-file.ts';
import { createThreadResolver } from '#registry.ts';
import { writeCommentsSnapshot } from '#snapshot/snapshot.ts';

export interface ModerationSession {
	isOwnerCandidate: OwnerCheck;
	publish: () => Promise<SnapshotTally>;
	store: CommentModerationStore;
}

export interface ModerationSessionOptions {
	onPublished?: (tally: SnapshotTally) => void;
}

// Publishes as it ends, even after a failure, when an approval or the deletion of an approved comment may have changed the snapshot
export async function withModerationSession<Result>(
	config: CommentsConfig,
	storeName: string,
	run: (session: ModerationSession) => Promise<Result>,
	{ onPublished }: ModerationSessionOptions = {},
): Promise<Result> {
	await using opened = await findStoreAdapter(config, storeName).open({
		configDirectory: config.directory,
	});
	let isChanged = false;

	// A failed write may have landed in part, such as an earlier batch, so it counts as a change
	async function tracking<Answer>(
		write: Promise<Answer>,
		isChange: (answer: Answer) => boolean,
	): Promise<Answer> {
		try {
			const answer = await write;

			if (isChange(answer)) isChanged = true;

			return answer;
		} catch (error) {
			isChanged = true;
			throw error;
		}
	}

	// Delegates method by method, since an adapter's store may keep its methods on a prototype
	const store: CommentModerationStore = {
		decide: (ids, decision, options) => {
			const write = opened.decide(ids, decision, options);

			return decision === 'approved' ? tracking(write, (decided) => decided.length > 0) : write;
		},
		deleteComment: (id) =>
			tracking(opened.deleteComment(id), (deleted) => deleted?.status === 'approved'),
		getComment: (id) => opened.getComment(id),
		listApproved: () => opened.listApproved(),
		listPending: () => opened.listPending(),
	};

	function publish(): Promise<SnapshotTally> {
		isChanged = false;

		return writeCommentsSnapshot(
			opened,
			{ directory: config.snapshotDirectory, store: storeName },
			{ publishEmailHash: config.publishEmailHash },
		);
	}

	async function publishIfChanged(): Promise<void> {
		if (!isChanged) return;

		const tally = await publish();

		onPublished?.(tally);
	}

	let result: Result;

	try {
		result = await run({
			isOwnerCandidate: createOwnerCheck(
				config.owners,
				createThreadResolver(() => readThreadRegistry(config.threadRegistry)),
			),
			publish,
			store,
		});
	} catch (error) {
		// The command's error wins, as with a failed dispose
		try {
			await publishIfChanged();
		} catch (publishError) {
			throw new SuppressedError(publishError, error, 'The snapshot was not re-written');
		}

		throw error;
	}

	await publishIfChanged();

	return result;
}

function findStoreAdapter(config: CommentsConfig, storeName: string): CommentStoreAdapter {
	const adapter = Object.hasOwn(config.stores, storeName) ? config.stores[storeName] : undefined;

	if (!adapter) {
		const names = Object.keys(config.stores);

		throw new Error(
			`No store named ${storeName}; ${configFileName} names ${names.length > 0 ? names.join(', ') : 'none'}`,
		);
	}

	return adapter;
}
