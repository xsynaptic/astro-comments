import { z } from 'zod';

import type { ApprovedComment } from '#schemas.ts';

import { approvedCommentSchema } from '#schemas.ts';

export const commentStatuses = ['approved', 'pending', 'rejected', 'spam'] as const;

export type CommentStatus = (typeof commentStatuses)[number];

export type CommentDecision = Exclude<CommentStatus, 'pending'>;

export interface CommentStore {
	// Every status counts
	countRecentComments: (ipHash: string, since: string) => Promise<number>;
	findApprovedParent: (parentId: string) => Promise<string | undefined>;
	insert: (comment: NewComment) => Promise<void>;
}

export interface CommentModerationStore {
	// Pending comments only, so a decision is one-way; a comment's status and Owner mark land in the same write
	decide: (
		ids: ReadonlyArray<string>,
		decision: CommentDecision,
		options?: { isOwner?: boolean },
	) => Promise<Array<string>>;
	deleteComment: (id: string) => Promise<StoredComment | undefined>;
	getComment: (id: string) => Promise<StoredComment | undefined>;
	listApproved: () => Promise<Array<ApprovedComment>>;
	listPending: () => Promise<Array<StoredComment>>;
}

export interface CommentStoreContext {
	configDirectory: string;
}

export interface CommentStoreAdapter {
	open: (context: CommentStoreContext) => Promise<AsyncDisposable & CommentModerationStore>;
}

// Stored as `pending` from the `web` source; the store supplies both
export interface NewComment {
	author: string;
	authorEmail?: string;
	authorUrl?: string;
	body: string;
	createdAt: string;
	emailHash?: string;
	id: string;
	ipHash?: string;
	parentId?: string;
	thread: string;
}

export const storedCommentSchema = approvedCommentSchema.omit({ emailHash: true }).extend({
	authorEmail: z.string().optional(),
	source: z.string(),
	status: z.enum(commentStatuses),
});

export type StoredComment = z.infer<typeof storedCommentSchema>;
