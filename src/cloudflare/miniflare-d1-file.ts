import { createHash, createHmac } from 'node:crypto';
import path from 'node:path';

export interface MiniflareD1FileOptions {
	databaseId: string;
	persistTo: string;
}

const namespace = 'miniflare-D1DatabaseObject';

export function miniflareD1File({ databaseId, persistTo }: MiniflareD1FileOptions): string {
	return path.join(persistTo, 'v3', 'd1', namespace, `${toDurableObjectId(databaseId)}.sqlite`);
}

// workerd's `idFromName`, which names the file; no JS API exposes it
function toDurableObjectId(name: string): string {
	const key = createHash('sha256').update(namespace).digest();
	const nameHash = createHmac('sha256', key).update(name).digest().subarray(0, 16);
	const checkHash = createHmac('sha256', key).update(nameHash).digest().subarray(0, 16);

	return Buffer.concat([nameHash, checkHash]).toString('hex');
}
