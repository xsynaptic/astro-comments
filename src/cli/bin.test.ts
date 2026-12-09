import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const bin = fileURLToPath(import.meta.resolve('#cli/bin.ts'));

function runBin(...args: Array<string>) {
	return spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8' });
}

test('prints the usage for --help and -h', () => {
	for (const flag of ['--help', '-h']) {
		const { status, stdout } = runBin(flag);

		expect(status).toBe(0);
		expect(stdout).toContain('approve <id...>');
	}
});

test('answers a bad invocation in one line, with no stack trace and before reading any config', () => {
	for (const args of [
		['--bogus'],
		['frob'],
		['pending'],
		['approve', 'a-id'],
		['delete', '--store', 'local'],
		['schema'],
		['schema', 'migrations'],
	]) {
		const { status, stderr } = runBin(...args);

		expect(status).toBe(1);
		expect(stderr.trim().split('\n')).toHaveLength(1);
		expect(stderr).not.toContain('config');
	}
});

test("reports the command's own error when disposing the store fails too", () => {
	const directory = mkdtempSync(path.join(tmpdir(), 'astro-comments-bin-'));

	writeFileSync(
		path.join(directory, 'astro-comments.config.ts'),
		`export default {
			snapshotDirectory: 'snapshots',
			stores: {
				local: {
					open: () => Promise.resolve({
						listPending: () => Promise.reject(new Error('The query failed')),
						[Symbol.asyncDispose]: () => Promise.reject(new Error('The close failed')),
					}),
				},
			},
			threadRegistry: 'comment-threads.json',
		};`,
	);

	const { status, stderr } = spawnSync(process.execPath, [bin, 'pending', '--store', 'local'], {
		cwd: directory,
		encoding: 'utf8',
	});

	rmSync(directory, { recursive: true });

	expect(status).toBe(1);
	expect(stderr).toContain('The query failed');
});
