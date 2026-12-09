import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { sqliteFileStore } from '#sqlite/sqlite-file-store.ts';

let directory: string;

beforeEach(async () => {
	directory = await mkdtemp(path.join(tmpdir(), 'astro-comments-sqlite-'));
});

afterEach(async () => {
	await rm(directory, { recursive: true });
});

test('refuses a missing file rather than creating an empty database', async () => {
	await expect(
		sqliteFileStore('state/comments.sqlite').open({ configDirectory: directory }),
	).rejects.toThrow(`No SQLite database at ${path.join(directory, 'state/comments.sqlite')}`);
	expect(existsSync(path.join(directory, 'state'))).toBe(false);
});

test('names a database that has no comments table', async () => {
	new DatabaseSync(path.join(directory, 'stats.sqlite')).close();

	await expect(
		sqliteFileStore('stats.sqlite').open({ configDirectory: directory }),
	).rejects.toThrow(`${path.join(directory, 'stats.sqlite')} has no comments table`);
});

test('opens a relative file against the config directory and writes through to it', async () => {
	const file = path.join(directory, 'comments.sqlite');
	const setup = new DatabaseSync(file);

	setup.exec(
		readFileSync(
			createRequire(import.meta.url).resolve(
				'@xsynaptic/astro-comments/migrations/0000-initial.sql',
			),
			'utf8',
		),
	);
	setup.exec(
		`INSERT INTO comments (id, thread, author, body, created_at) VALUES ('waiting', 'posts/hello', 'Reader', 'Hello.', '2020-01-01T00:00:00.000Z')`,
	);
	setup.close();

	{
		await using store = await sqliteFileStore('comments.sqlite').open({
			configDirectory: directory,
		});

		await store.setStatus(['waiting'], 'approved');
	}

	const check = new DatabaseSync(file);

	expect(check.prepare(`SELECT status FROM comments WHERE id = 'waiting'`).get()).toEqual({
		status: 'approved',
	});
	check.close();
});
