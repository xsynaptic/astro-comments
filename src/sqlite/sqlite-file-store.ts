import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

import type { CommentStoreAdapter } from '#store.ts';

import { createSqliteD1Binding } from '#cloudflare/d1-sqlite-binding.ts';
import { createD1CommentStore } from '#cloudflare/d1-store.ts';

// A dev server running on the same file can hold its write lock for a moment
const busyTimeoutMilliseconds = 5000;

export function sqliteFileStore(file: string): CommentStoreAdapter {
	return {
		open: ({ configDirectory }) =>
			Promise.try(() => {
				const filePath = path.resolve(configDirectory, file);
				const database = openExistingDatabase(filePath);

				if (!hasCommentsTable(database)) {
					database.close();

					throw new Error(`${filePath} has no comments table; apply the migrations first`);
				}

				return {
					...createD1CommentStore(createSqliteD1Binding(database)),
					[Symbol.asyncDispose]: () => {
						database.close();

						return Promise.resolve();
					},
				};
			}),
	};
}

function hasCommentsTable(database: DatabaseSync): boolean {
	const table = database
		.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'comments'`)
		.get();

	return table !== undefined;
}

function openExistingDatabase(filePath: string): DatabaseSync {
	const url = pathToFileURL(filePath);

	url.searchParams.set('mode', 'rw');

	try {
		return new DatabaseSync(url, { timeout: busyTimeoutMilliseconds });
	} catch (error) {
		throw new Error(`No SQLite database at ${filePath}`, { cause: error });
	}
}
