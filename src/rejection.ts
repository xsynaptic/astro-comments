export function toRejection(
	status: number,
	message: string,
	headers: Record<string, string> = {},
): Response {
	return Response.json({ message }, { headers, status });
}

export function readRejectionMessage(payload: unknown): string | undefined {
	if (typeof payload !== 'object' || payload === null) return undefined;

	if (!('message' in payload) || typeof payload.message !== 'string') return undefined;

	return payload.message;
}
