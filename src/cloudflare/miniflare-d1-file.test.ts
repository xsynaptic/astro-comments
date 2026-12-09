import path from 'node:path';
import { expect, test } from 'vitest';

import { miniflareD1File } from '#cloudflare/miniflare-d1-file.ts';

// File names wrangler 4.171.1 and cf 1.0.0 wrote for these ids with `d1 migrations apply --local`
test.each([
	[
		'wrangler',
		'00000000-0000-4000-8000-000000000001',
		'37202af4a48e51a6f9bf1676145f85cdbaaf76a4a51b95f5120b328bf5460e72',
	],
	[
		'cf',
		'00000000-0000-4000-8000-000000000002',
		'e008b887739dc346252b088c36b2f730fe39b9f5ee833a61f1235030e0df6b5d',
	],
])('names the file %s writes for a database id', (_tool, databaseId, fileName) => {
	expect(miniflareD1File({ databaseId, persistTo: '.state' })).toBe(
		path.join('.state', 'v3', 'd1', 'miniflare-D1DatabaseObject', `${fileName}.sqlite`),
	);
});
