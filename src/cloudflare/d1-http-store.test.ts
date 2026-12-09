import { expect, test } from 'vitest';

import { d1HttpStore } from '#cloudflare/d1-http-store.ts';

test('waits until opened to name the credentials it lacks', async () => {
	const adapter = d1HttpStore({
		accountId: 'account',
		apiToken: undefined,
		databaseId: '',
	});

	await expect(adapter.open({ configDirectory: '.' })).rejects.toThrow(
		'D1 over HTTP needs apiToken, databaseId',
	);
});
