import type { CommentStoreAdapter } from '#store.ts';

import { createD1HttpBinding } from '#cloudflare/d1-http-binding.ts';
import { createD1CommentStore } from '#cloudflare/d1-store.ts';

// Each may be unset until a command opens this store, so local work needs no remote credentials
export interface D1HttpStoreOptions {
	accountId: string | undefined;
	apiToken: string | undefined;
	databaseId: string | undefined;
}

const requiredOptions = ['accountId', 'apiToken', 'databaseId'] as const;

export function d1HttpStore(options: D1HttpStoreOptions): CommentStoreAdapter {
	return {
		open() {
			const { accountId, apiToken, databaseId } = options;

			if (!accountId || !apiToken || !databaseId) {
				const missing = requiredOptions.filter((name) => (options[name] ?? '') === '');

				return Promise.reject(new Error(`D1 over HTTP needs ${missing.join(', ')}`));
			}

			const store = createD1CommentStore(createD1HttpBinding({ accountId, apiToken, databaseId }));

			return Promise.resolve({ ...store, [Symbol.asyncDispose]: () => Promise.resolve() });
		},
	};
}
