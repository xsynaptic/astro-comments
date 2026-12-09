#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { styleText } from 'node:util';

interface Run {
	status: null | number;
	stderr: string;
	stdout: string;
}

interface Site {
	createDatabase: (directory: string) => Run;
	files: Record<string, string>;
	name: string;
	persistTo?: string;
	readStatuses?: (directory: string) => Run;
}

const repository = path.resolve(import.meta.dirname, '../..');
const manifest = JSON.parse(readFileSync(path.join(repository, 'package.json'), 'utf8')) as {
	exports: Record<string, unknown>;
	name: string;
};
const browserEntries = new Set(['./cloudflare/widget', './element']);
const entries = Object.keys(manifest.exports).filter((entry) => !entry.includes('*'));
const owner = 'owner@example.test';
// Real, since the bin reports paths from its working directory and macOS links its temporary one
const project = realpathSync(mkdtempSync(path.join(tmpdir(), 'astro-comments-consumer-')));

function run(
	command: string,
	args: Array<string>,
	cwd = project,
	environment: NodeJS.ProcessEnv = process.env,
): Run {
	const result = spawnSync(command, args, {
		cwd,
		encoding: 'utf8',
		env: environment,
		stdio: ['ignore', 'pipe', 'pipe'],
	});

	return { status: result.status, stderr: result.stderr, stdout: result.stdout };
}

function check(label: string, result: Run, isPassing: (result: Run) => boolean): void {
	if (isPassingSafely(result, isPassing)) {
		console.log(`${styleText('green', '✓')} ${label}`);
		return;
	}

	console.error(`${styleText('red', '✗')} ${label}\n${result.stdout}${result.stderr}`);
	console.error(styleText('dim', `Kept ${project} for a look`));
	process.exit(1);
}

// Output a check cannot parse is a failure to report, not a crash
function isPassingSafely(result: Run, isPassing: (result: Run) => boolean): boolean {
	try {
		return isPassing(result);
	} catch {
		return false;
	}
}

// Go-to-definition follows these into the shipped source
function findUnshippedDeclarationSources(): Run {
	const dist = path.join(project, 'node_modules', manifest.name, 'dist');
	const maps = readdirSync(dist).filter((file) => file.endsWith('.d.mts.map'));
	const missing = maps.flatMap((file) => {
		const { sources } = JSON.parse(readFileSync(path.join(dist, file), 'utf8')) as {
			sources: Array<string>;
		};

		return sources.filter((source) => !existsSync(path.resolve(dist, source)));
	});

	return {
		status: maps.length > 0 && missing.length === 0 ? 0 : 1,
		stderr: '',
		stdout: missing.join('\n'),
	};
}

function isSuccessful(result: Run): boolean {
	return result.status === 0;
}

function bin(site: Site, ...args: Array<string>): Run {
	return run(path.join(project, 'node_modules/.bin/astro-comments'), args, siteDirectory(site));
}

function siteDirectory({ name }: Site): string {
	return path.join(project, 'sites', name);
}

function tool(name: string, args: Array<string>, directory: string): Run {
	return run(path.join(project, 'node_modules/.bin', name), args, directory, {
		...process.env,
		CF_SEND_TELEMETRY: 'false',
		WRANGLER_SEND_METRICS: 'false',
	});
}

// Pinned to what this repository installed, so the pnpm store answers without the network
function installedVersion(name: string): string {
	const require = createRequire(path.join(repository, 'package.json'));

	return (
		JSON.parse(readFileSync(require.resolve(`${name}/package.json`), 'utf8')) as { version: string }
	).version;
}

function write(file: string, contents: string): void {
	mkdirSync(path.dirname(path.join(project, file)), { recursive: true });
	writeFileSync(path.join(project, file), contents);
}

function readSnapshot(site: Site): Array<{ id: string; isOwner: boolean }> {
	const file = path.join(siteDirectory(site), 'snapshots/approved-local.json');

	return (
		JSON.parse(readFileSync(file, 'utf8')) as { rows: Array<{ id: string; isOwner: boolean }> }
	).rows;
}

function writeTypeCheck(name: string, entryNames: Array<string>, lib: Array<string>): void {
	write(
		`${name}.ts`,
		entryNames
			.map(
				(entry, index) =>
					`export * as entry${String(index)} from '${manifest.name}${entry.slice(1)}';`,
			)
			.join('\n'),
	);
	write(
		`tsconfig.${name}.json`,
		JSON.stringify({
			compilerOptions: {
				exactOptionalPropertyTypes: true,
				lib,
				module: 'nodenext',
				noEmit: true,
				skipLibCheck: false,
				strict: true,
				target: 'es2024',
				types: lib.includes('dom') ? [] : ['node'],
			},
			files: [`${name}.ts`],
		}),
	);
}

check('builds the package', run('pnpm', ['build'], repository), isSuccessful);
check(
	'packs the tarball',
	run('pnpm', ['pack', '--pack-destination', project], repository),
	isSuccessful,
);

const tarball = readdirSync(project).find((file) => file.endsWith('.tgz'));

write(
	'package.json',
	JSON.stringify({
		dependencies: {
			'@types/node': installedVersion('@types/node'),
			cf: installedVersion('cf'),
			[manifest.name]: `file:./${String(tarball)}`,
			typescript: installedVersion('typescript'),
			wrangler: installedVersion('wrangler'),
		},
		private: true,
		type: 'module',
	}),
);
write('pnpm-workspace.yaml', 'allowBuilds:\n  esbuild: true\n  workerd: true\n');
check('installs the tarball', run('pnpm', ['install', '--prefer-offline']), isSuccessful);
check('maps every declaration to shipped source', findUnshippedDeclarationSources(), isSuccessful);

writeTypeCheck(
	'server',
	entries.filter((entry) => !browserEntries.has(entry)),
	['es2024'],
);
writeTypeCheck('browser', [...browserEntries], ['es2024', 'dom']);
check(
	'type-checks the server entries without DOM types',
	run('pnpm', ['exec', 'tsc', '-p', 'tsconfig.server.json']),
	isSuccessful,
);
check(
	'type-checks the browser entries',
	run('pnpm', ['exec', 'tsc', '-p', 'tsconfig.browser.json']),
	isSuccessful,
);

write(
	'import-all.mjs',
	entries.map((entry) => `await import('${manifest.name}${entry.slice(1)}');`).join('\n'),
);
check('imports every entry in Node', run('node', ['import-all.mjs']), isSuccessful);

check(
	'prints the usage for --help',
	run(path.join(project, 'node_modules/.bin/astro-comments'), ['--help']),
	(result) => isSuccessful(result) && result.stdout.includes('approve <id...>'),
);

const seed = `INSERT INTO comments (id, thread, author, author_email, body, created_at) VALUES ('mine', 'posts/hello', 'Owner', '${owner}', 'From the site.', '2020-01-01T00:00:01.000Z'), ('theirs', 'posts/gone', 'Reader', NULL, 'From a reader.', '2020-01-01T00:00:02.000Z'), ('junk', 'posts/hello', 'Bot', NULL, 'Buy now.', '2020-01-01T00:00:03.000Z');\n`;

function miniflareConfig(databaseIdSource: string, persistTo: string): string {
	return `import { miniflareD1File } from '${manifest.name}/cloudflare/node';
import { defineCommentsConfig } from '${manifest.name}/config';
import { sqliteFileStore } from '${manifest.name}/sqlite';
${databaseIdSource}
export default defineCommentsConfig({
	owners: { site: ['${owner}'] },
	snapshotDirectory: 'snapshots',
	stores: {
		local: sqliteFileStore(miniflareD1File({ databaseId, persistTo: '${persistTo}' })),
		stale: sqliteFileStore(miniflareD1File({ databaseId: 'not-the-database', persistTo: '${persistTo}' })),
	},
	threadRegistry: 'dist/comment-threads.json',
});
`;
}

const databaseId = '00000000-0000-4000-8000-00000000c0de';

const sites: Array<Site> = [
	{
		createDatabase: (directory) =>
			tool('wrangler', ['d1', 'migrations', 'apply', 'DB', '--local'], directory),
		files: {
			'astro-comments.config.ts': miniflareConfig(
				`\nconst databaseId = '${databaseId}';\n`,
				'.wrangler/state',
			),
			'wrangler.jsonc': JSON.stringify({
				compatibility_date: '2026-11-01',
				d1_databases: [{ binding: 'DB', database_id: databaseId, database_name: 'comments' }],
				name: 'consumer',
			}),
		},
		name: 'wrangler',
		persistTo: '.wrangler/state',
		readStatuses: (directory) =>
			tool(
				'wrangler',
				[
					'd1',
					'execute',
					'DB',
					'--local',
					'--json',
					'--command',
					'SELECT id, status FROM comments ORDER BY id',
				],
				directory,
			),
	},
	{
		createDatabase: (directory) =>
			tool(
				'cf',
				['d1', 'migrations', 'apply', databaseId, '--local', '--dir', 'migrations'],
				directory,
			),
		files: {
			'astro-comments.config.ts': miniflareConfig(
				`import cloudflare from './cloudflare.config.ts';

const databaseId = cloudflare.bindings.DB.id;

if (!databaseId) throw new Error('cloudflare.config.ts gives DB no id');
`,
				'.cloudflare/state',
			),
			'cloudflare.config.ts': `import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
	bindings: { DB: bindings.d1({ id: '${databaseId}', name: 'comments' }) },
	compatibilityDate: '2026-11-01',
	main: 'worker.ts',
	name: 'consumer',
});
`,
			'worker.ts': 'export default { fetch: () => new Response() };\n',
		},
		name: 'cf',
		persistTo: '.cloudflare/state',
	},
	{
		createDatabase: (directory) => {
			const database = new DatabaseSync(path.join(directory, 'comments.sqlite'));
			const migrations = path.join(directory, 'migrations');
			const files = readdirSync(migrations).toSorted((first, second) =>
				first.localeCompare(second),
			);

			for (const file of files) database.exec(readFileSync(path.join(migrations, file), 'utf8'));

			database.close();

			return { status: 0, stderr: '', stdout: '' };
		},
		files: {
			'astro-comments.config.ts': `import { defineCommentsConfig } from '${manifest.name}/config';
import { sqliteFileStore } from '${manifest.name}/sqlite';

export default defineCommentsConfig({
	owners: { site: ['${owner}'] },
	snapshotDirectory: 'snapshots',
	stores: { local: sqliteFileStore('comments.sqlite') },
	threadRegistry: 'dist/comment-threads.json',
});
`,
		},
		name: 'plain',
	},
];

for (const site of sites) {
	const label = (text: string) => `${site.name}: ${text}`;
	const directory = `sites/${site.name}`;

	for (const [file, contents] of Object.entries(site.files))
		write(`${directory}/${file}`, contents);
	write(
		`${directory}/dist/comment-threads.json`,
		JSON.stringify({ 'posts/hello': { path: '/hello/' } }),
	);

	check(
		label('writes the schema migration into the --dir it creates'),
		bin(site, 'schema', '--dir', 'migrations'),
		(result) => isSuccessful(result) && existsSync(path.join(siteDirectory(site), 'migrations')),
	);
	write(`${directory}/migrations/0002_seed.sql`, seed);
	check(
		label('creates the database the site owns'),
		site.createDatabase(siteDirectory(site)),
		isSuccessful,
	);
	check(
		label('lists the queue as JSON on stdout alone, flagging the owner candidate'),
		bin(site, 'pending', '--json', '--store', 'local'),
		(result) => {
			const rows = JSON.parse(result.stdout) as Array<{ id: string; isOwnerCandidate: boolean }>;

			return (
				isSuccessful(result) &&
				rows.map((row) => `${row.id}:${String(row.isOwnerCandidate)}`).join(',') ===
					'mine:true,theirs:false,junk:false'
			);
		},
	);
	check(
		label('approves by id, the candidate as the Owner, and pulls'),
		bin(site, 'approve', 'mine', 'theirs', '--store', 'local'),
		(result) => {
			const snapshot = readSnapshot(site);

			return (
				isSuccessful(result) &&
				snapshot.length === 2 &&
				snapshot.find((row) => row.id === 'mine')?.isOwner === true
			);
		},
	);
	check(label('marks spam by id'), bin(site, 'spam', 'junk', '--store', 'local'), isSuccessful);
	check(
		label('refuses to decide a comment twice'),
		bin(site, 'reject', 'junk', '--store', 'local'),
		(result) => result.status === 1 && result.stderr.includes('already spam'),
	);
	check(
		label('reports the orphaned thread'),
		bin(site, 'orphans', '--store', 'local'),
		(result) => isSuccessful(result) && result.stdout.includes('posts/gone'),
	);
	check(
		label('refuses delete without --yes and a terminal'),
		bin(site, 'delete', 'theirs', '--store', 'local'),
		(result) => result.status === 1 && result.stderr.includes('--yes'),
	);
	check(
		label('deletes with --yes and pulls'),
		bin(site, 'delete', 'theirs', '--yes', '--store', 'local'),
		(result) => isSuccessful(result) && readSnapshot(site).length === 1,
	);
	check(
		label('pulls'),
		bin(site, 'pull', '--store', 'local'),
		(result) => isSuccessful(result) && result.stdout.includes('1 approved comment'),
	);

	if (site.readStatuses) {
		check(
			label('leaves its decisions where the tool reads them'),
			site.readStatuses(siteDirectory(site)),
			(result) => {
				const [{ results }] = JSON.parse(result.stdout) as [
					{ results: Array<{ id: string; status: string }> },
				];

				return (
					isSuccessful(result) &&
					results.map((row) => `${row.id}:${row.status}`).join(',') === 'junk:spam,mine:approved'
				);
			},
		);
	}

	const { persistTo } = site;

	if (persistTo === undefined) continue;

	check(
		label('fails on a database id the tool never wrote, naming the path it looked for'),
		bin(site, 'pending', '--store', 'stale'),
		(result) =>
			result.status === 1 &&
			result.stderr.includes(
				`No SQLite database at ${path.join(siteDirectory(site), persistTo, 'v3', 'd1')}`,
			),
	);
}

rmSync(project, { recursive: true });
