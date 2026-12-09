#!/usr/bin/env node
import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseArgs, styleText } from 'node:util';

import type { CommentsConfig } from '#cli/define-config.ts';
import type { CommentDecision } from '#store.ts';

import {
	decideByIds,
	deleteComment,
	listPendingComments,
	moderateComments,
	printPull,
	reportOrphans,
} from '#cli/commands.ts';
import { loadCommentsConfig } from '#cli/config.ts';
import { writeSchemaMigration } from '#cli/schema.ts';

type Command = (loadConfig: () => Promise<CommentsConfig>) => Promise<void>;

const usage = `Usage: astro-comments <command> [options]

Commands:
  moderate             Work through the pending queue in a terminal; pulls if anything was approved
  pending              List the pending queue; --json prints it for a script
  approve <id...>      Approve pending comments, an owner candidate as the Owner; pulls afterwards
  reject <id...>       Reject pending comments
  spam <id...>         Mark pending comments as spam
  delete <id>          Erase one comment after a prompt, or at once with --yes; pulls if it was approved
  pull                 Write the approved comments snapshot
  orphans              List threads the built registry does not hold
  schema               Write the comments table as the next migration in --dir

Options:
  --store <name>       The config's store to work on; every command but schema needs one
  --dir <path>         The migrations directory schema writes into
  --env-file <path>    Load environment variables before the config; repeatable, the last file wins
  --json               Print pending as JSON
  -y, --yes            Delete without the prompt
  -h, --help           Show this help`;

const decisionCommands = {
	approve: 'approved',
	reject: 'rejected',
	spam: 'spam',
} as const satisfies Record<string, CommentDecision>;

try {
	await run();
} catch (error) {
	const cause: unknown = error instanceof SuppressedError ? error.suppressed : error;

	console.error(styleText('red', cause instanceof Error ? cause.message : String(cause)));
	process.exitCode = 1;
}

async function run(): Promise<void> {
	const { positionals, values } = readArguments();
	const [command, ...operands] = positionals;

	if (command === undefined || values.help) {
		console.log(usage);
		return;
	}

	const execute = toCommand(command, operands, values);

	// Before the config, which reads credentials from the environment; reversed so the last file wins, as with Node's flag
	const envFiles = (values['env-file'] ?? []).toReversed();

	for (const file of envFiles) {
		if (existsSync(file)) process.loadEnvFile(file);
	}

	await execute(() => loadCommentsConfig(process.cwd()));
}

function toCommand(
	command: string,
	operands: Array<string>,
	{ dir, json, store, yes }: { dir?: string; json: boolean; store?: string; yes: boolean },
): Command {
	if (command === 'schema') return toSchemaCommand(operands, dir);

	const run = toStoreCommand(command, operands, { isConfirmed: yes, isJson: json });

	if (store === undefined) throw new Error(`${command} needs --store <name>`);

	return async (loadConfig) => {
		await run(await loadConfig(), store);
	};
}

function toSchemaCommand(operands: Array<string>, dir: string | undefined): Command {
	if (operands.length > 0)
		throw new Error('schema takes no operands; name the directory with --dir');

	if (dir === undefined) throw new Error('schema needs --dir <path>');

	return async () => {
		const written = await writeSchemaMigration(path.resolve(dir));

		console.log(`Wrote ${path.relative(process.cwd(), written)}`);
	};
}

function toStoreCommand(
	command: string,
	operands: Array<string>,
	{ isConfirmed, isJson }: { isConfirmed: boolean; isJson: boolean },
): (config: CommentsConfig, storeName: string) => Promise<void> {
	if (Object.hasOwn(decisionCommands, command)) {
		if (operands.length === 0) throw new Error(`${command} needs at least one comment id`);

		const decision = decisionCommands[command as keyof typeof decisionCommands];

		return async (config, storeName) => {
			const { refused } = await decideByIds(config, storeName, { decision, ids: operands });

			if (refused.length > 0) process.exitCode = 1;
		};
	}

	switch (command) {
		case 'delete': {
			const [id] = operands;

			if (id === undefined) throw new Error('delete needs a comment id');

			return async (config, storeName) => {
				await deleteComment(config, storeName, { id, isConfirmed });
			};
		}
		case 'moderate': {
			return async (config, storeName) => {
				await moderateComments(config, storeName);
			};
		}
		case 'orphans': {
			return (config, storeName) => reportOrphans(config, storeName);
		}
		case 'pending': {
			return (config, storeName) => listPendingComments(config, storeName, { isJson });
		}
		case 'pull': {
			return (config, storeName) => printPull(config, storeName);
		}
		default: {
			throw new Error(`Unknown command ${command}; run astro-comments --help`);
		}
	}
}

function readArguments() {
	try {
		return parseArgs({
			allowPositionals: true,
			options: {
				dir: { type: 'string' },
				'env-file': { multiple: true, type: 'string' },
				help: { default: false, short: 'h', type: 'boolean' },
				json: { default: false, type: 'boolean' },
				store: { type: 'string' },
				yes: { default: false, short: 'y', type: 'boolean' },
			},
		});
	} catch (error) {
		throw new Error(
			`${error instanceof Error ? error.message : String(error)}; run astro-comments --help`,
			{ cause: error },
		);
	}
}
