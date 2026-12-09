import { once } from 'node:events';
import { styleText } from 'node:util';

import type { ModerationPrompt } from '#cli/moderation-queue.ts';
import type { StoredComment } from '#store.ts';

import { decisionColours } from '#cli/moderation.ts';

// Raw mode swallows SIGINT, so ctrl-c arrives as a keystroke
const interrupt = '\u{3}';

const bodyWidth = 76;

const unprintable = /(?![\t\n])\p{Cc}/gu;

const bidiControl = /\p{Bidi_Control}/gu;

// Escapes could rewrite the screen; a bidi control is named rather than dropped, since the page renders it
export function toPrintable(text: string): string {
	return text
		.replaceAll(unprintable, '')
		.replaceAll(bidiControl, (control) => `⟨U+${toCodePoint(control)}⟩`);
}

function toCodePoint(character: string): string {
	return (character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0');
}

export function createTerminalPrompt(): ModerationPrompt {
	return {
		choose(comment, { choices, isCandidate, position, total }) {
			const owner = isCandidate ? styleText('yellow', ' Owner') : '';

			printComment(comment, styleText('dim', `${String(position)}/${String(total)}${owner}`));
			printLegend(choices);

			return readKey(choices.map((choice) => choice.key));
		},
		report(outcome) {
			switch (outcome.kind) {
				case 'approvedAll': {
					console.log(styleText('green', `  ✓ approved ${String(outcome.count)} remaining`));
					break;
				}
				case 'decided': {
					console.log(styleText(decisionColours[outcome.decision], `  ✓ ${outcome.decision}`));
					break;
				}
				case 'empty': {
					console.log(styleText('green', '✓ Nothing pending'));
					break;
				}
				case 'missed': {
					console.log(styleText('yellow', '  ✗ decided elsewhere meanwhile'));
					break;
				}
			}
		},
	};
}

export async function isDeletionConfirmed(comment: StoredComment): Promise<boolean> {
	printComment(comment, styleText('dim', comment.status));
	console.log(
		`  ${styleText(['red', 'bold'], 'Delete permanently?')}  ${styleText('dim', 'y / n')}`,
	);

	return (await readKey(['y', 'n'])) === 'y';
}

export function printComment(stored: StoredComment, marker: string): void {
	const comment = toPrintableComment(stored);
	const identity = [
		styleText('bold', comment.author),
		comment.authorEmail === undefined ? undefined : styleText('dim', `<${comment.authorEmail}>`),
		comment.authorUrl === undefined
			? undefined
			: styleText(['blue', 'underline'], comment.authorUrl),
	].filter((part) => part !== undefined);
	const meta = [
		`${comment.createdAt.slice(0, 16).replace('T', ' ')} UTC`,
		comment.id,
		comment.parentId === undefined ? undefined : `reply to ${comment.parentId}`,
	].filter((part) => part !== undefined);

	console.log(
		[
			'',
			`  ${marker}  ${styleText('cyan', comment.thread)}`,
			styleText('dim', `  ${'─'.repeat(bodyWidth)}`),
			`  ${identity.join('  ')}`,
			styleText('dim', `  ${meta.join(' · ')}`),
			'',
			...wrapBody(comment.body).map((line) => (line === '' ? '' : `  ${line}`)),
			'',
		].join('\n'),
	);
}

function printLegend(choices: ReadonlyArray<{ key: string; label: string }>): void {
	const legend = choices.map(
		(choice) => `${styleText('bold', choice.key)} ${styleText('dim', choice.label)}`,
	);

	console.log(`  ${legend.join(' '.repeat(3))}`);
}

// Resolves undefined on ctrl-c, which every caller reads as quit
async function readKey<Key extends string>(keys: ReadonlyArray<Key>): Promise<Key | undefined> {
	const { stdin } = process;

	if (!stdin.isTTY) throw new Error('This prompt needs an interactive terminal');

	stdin.setRawMode(true);
	stdin.resume();
	stdin.setEncoding('utf8');

	try {
		for (;;) {
			const [key] = (await once(stdin, 'data')) as [string];

			if (key === interrupt) return undefined;

			const match = keys.find((candidate) => candidate === key);

			if (match !== undefined) return match;
		}
	} finally {
		stdin.setRawMode(false);
		stdin.pause();
	}
}

function toPrintableComment(comment: StoredComment): StoredComment {
	const printable = { ...comment };

	for (const key of [
		'author',
		'authorEmail',
		'authorUrl',
		'body',
		'id',
		'parentId',
		'thread',
	] as const) {
		const value = printable[key];

		if (value !== undefined) printable[key] = toPrintable(value);
	}

	return printable;
}

function wrapBody(body: string): Array<string> {
	const lines: Array<string> = [];

	for (const paragraph of body.split('\n')) {
		if (paragraph.trim() === '') {
			lines.push('');
			continue;
		}

		let current = '';

		for (const word of paragraph.split(/\s+/)) {
			if (current === '') current = word;
			else if (current.length + word.length + 1 <= bodyWidth) current += ` ${word}`;
			else {
				lines.push(current);
				current = word;
			}
		}

		lines.push(current);
	}

	return lines;
}
