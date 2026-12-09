# @xsynaptic/astro-comments

Static, moderated comments for Astro sites. A visitor posts to an endpoint, the comment waits as `pending`, a moderator approves it, and the next build renders it into the page. The package is headless: it ships data, behaviour and a markup contract, and the site owns every template and style. The handler takes any `CommentStore` and `CommentChallenge`; `./cloudflare` ships D1 and Turnstile ones.

```sh
pnpm add @xsynaptic/astro-comments
```

## Entry points

| Export | Holds | Runs on |
| --- | --- | --- |
| `.` | Handler, schemas, messages, store interfaces | Server |
| `./cloudflare` | D1 store, Turnstile siteverify | Server |
| `./cloudflare/node` | `d1HttpStore`, `miniflareD1File`, `D1UnavailableError` | Node |
| `./sqlite` | `createSqliteCommentStore` over a `node:sqlite` database, for a handler or a test; `sqliteFileStore`, the CLI's store for a SQLite file | Node |
| `./snapshot`, `./cli`, `./config` | Snapshot read and write, `pullComments` and the moderation queue, `defineCommentsConfig` and the store adapter types | Node |
| `./render` | `createCommentCatalog`, `buildThread`, `renderCommentBody`, `toAuthorHref` | Build |
| `./import` | WordPress body and row conversion | Node |
| `./migrations/*` | The table's SQL, for a test database | Node |
| `./element`, `./cloudflare/widget` | `<comments-section>`, `TurnstileWidget` | Browser |

`./render` stays separate so a server bundle never pulls in markdown-it.

## Usage

The [playground](playground/) is the reference implementation: an endpoint mounting the handler, a template rendering the markup the element expects, and the element registered with a challenge widget. Run `astro-comments` for the CLI's commands.

## CLI

`astro-comments` works on the store a command names with `--store`; `astro-comments.config.ts` maps names to adapters:

```ts
import { d1HttpStore, miniflareD1File } from '@xsynaptic/astro-comments/cloudflare/node';
import { defineCommentsConfig } from '@xsynaptic/astro-comments/config';
import { sqliteFileStore } from '@xsynaptic/astro-comments/sqlite';

const databaseId = '00000000-0000-4000-8000-000000000000';

export default defineCommentsConfig({
	snapshotDirectory: 'node_modules/.cache/comments',
	stores: {
		local: sqliteFileStore(miniflareD1File({ databaseId, persistTo: '.wrangler/state' })),
		remote: d1HttpStore({
			accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
			apiToken: process.env.CLOUDFLARE_API_TOKEN,
			databaseId,
		}),
	},
	threadRegistry: 'dist/comment-threads.json',
});
```

A store opens only when a command names it, and each writes its own snapshot, `approved-<name>.json`. Any object whose `open()` resolves to an `AsyncDisposable` `CommentModerationStore` can be a store. Its `decide` must touch pending comments only and answer the ids it decided, since moderation relies on a decision being one-way.

`miniflareD1File` locates the SQLite file that wrangler, cf and Cloudflare's Vite plugin keep for a local D1. `persistTo` is the tool's persist root, relative to the config; `databaseId` is the id wrangler keys it by, `preview_database_id` when set. A cf site can pass `cloudflare.bindings.DB.id` from its own `cloudflare.config.ts`. The layout is miniflare's, not a published API, and is verified against wrangler 4.171 and cf 1.0.0.

| Tool                                                               | Default persist root |
| ------------------------------------------------------------------ | -------------------- |
| wrangler 4, `@cloudflare/vite-plugin` 1 (`@astrojs/cloudflare` 14) | `.wrangler/state`    |
| cf 1, `@cloudflare/vite-plugin` 2                                  | `.cloudflare/state`  |
