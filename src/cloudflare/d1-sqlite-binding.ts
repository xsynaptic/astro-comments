/* eslint-disable unicorn/no-null -- D1 answers and takes `null`, so the binding over SQLite must too */
import type { DatabaseSync } from 'node:sqlite';

import type { D1Binding, D1Statement } from '#cloudflare/d1-store.ts';

export function createSqliteD1Binding(database: DatabaseSync): D1Binding {
	function statement(sql: string, values: Array<null | number | string> = []): D1Statement {
		const prepared = database.prepare(sql);

		return {
			all: () => Promise.resolve({ results: prepared.all(...values) }),
			bind: (...bound) => statement(sql, bound),
			first: () => Promise.resolve(prepared.get(...values) ?? null),
			run: () => Promise.resolve({ meta: { changes: Number(prepared.run(...values).changes) } }),
		};
	}

	return { prepare: (sql) => statement(sql) };
}
