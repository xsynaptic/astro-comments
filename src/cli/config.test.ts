import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { loadCommentsConfig } from '#cli/config.ts';

let directory: string;

beforeEach(async () => {
	directory = await mkdtemp(path.join(tmpdir(), 'astro-comments-config-'));
});

afterEach(async () => {
	await rm(directory, { recursive: true });
});

async function writeConfig(stores: string, configDirectory = directory): Promise<void> {
	await mkdir(configDirectory, { recursive: true });
	await writeFile(
		path.join(configDirectory, 'astro-comments.config.ts'),
		`export default {
			snapshotDirectory: 'node_modules/.cache/comments',
			stores: ${stores},
			threadRegistry: '../shared/comment-threads.json',
		};`,
	);
}

test("resolves the config's paths against its own directory, not the working one", async () => {
	await writeConfig(`{ local: { open() {} } }`);

	const config = await loadCommentsConfig(directory);

	expect(config.directory).toBe(directory);
	expect(config.snapshotDirectory).toBe(path.join(directory, 'node_modules/.cache/comments'));
	expect(config.threadRegistry).toBe(path.resolve(directory, '../shared/comment-threads.json'));
});

test('refuses a store that is not an adapter, and a store name no snapshot file could take', async () => {
	await writeConfig(`{ local: { path: 'comments.sqlite' } }`);
	await expect(loadCommentsConfig(directory)).rejects.toThrow('an adapter with an open() method');

	const badName = path.join(directory, 'bad-name');

	await writeConfig(`{ 'pre/view': { open() {} } }`, badName);
	await expect(loadCommentsConfig(badName)).rejects.toThrow('letters, digits, hyphens');
});
