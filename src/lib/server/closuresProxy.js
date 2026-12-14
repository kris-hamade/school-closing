import { dev } from '$app/environment';
import { LOCAL_CLOSURES_API_URL } from '$app/env/private';

const PRODUCTION_CLOSURES_URL = 'https://snowday.hamy.app/api/closures';

async function fetchUpstream(url, timeoutMs) {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), timeoutMs);

	try {
		const upstream = await globalThis.fetch(url, {
			headers: { accept: 'application/json' },
			signal: controller.signal
		});
		return { upstream, body: await upstream.text() };
	} finally {
		clearTimeout(timeout);
	}
}

function createProxyResponse(upstream, body, source) {
	const simulated = upstream.headers.get('x-school-simulation') === 'true';
	return new Response(body, {
		status: upstream.status,
		headers: {
			'content-type': upstream.headers.get('content-type') || 'application/json',
			'cache-control':
				simulated || source === 'local'
					? 'no-store'
					: upstream.ok
						? 'public, max-age=30, s-maxage=30, must-revalidate'
						: 'no-store',
			'x-closures-upstream': source,
			...(simulated ? { 'x-school-simulation': 'true', 'x-robots-tag': 'noindex, nofollow' } : {})
		}
	});
}

export async function proxyClosures(path = '') {
	const normalizedPath = path ? `/${path.replace(/^\/+/, '')}` : '';
	const upstreams = [];

	// In development, use the local backend whenever it is reachable. A short
	// timeout keeps the app fast when the backend has not been started yet.
	if (dev) {
		upstreams.push({
			name: 'local',
			baseUrl: LOCAL_CLOSURES_API_URL,
			timeoutMs: 1200
		});
	}
	upstreams.push({ name: 'production', baseUrl: PRODUCTION_CLOSURES_URL, timeoutMs: 12000 });

	for (const upstreamConfig of upstreams) {
		try {
			const { upstream, body } = await fetchUpstream(
				`${upstreamConfig.baseUrl}${normalizedPath}`,
				upstreamConfig.timeoutMs
			);
			return createProxyResponse(upstream, body, upstreamConfig.name);
		} catch (error) {
			if (upstreamConfig.name === 'production') {
				console.error('Production closure API request failed:', error);
			}
		}
	}

	return Response.json(
		{ error: 'The closure service is temporarily unavailable.' },
		{ status: 503, headers: { 'cache-control': 'no-store' } }
	);
}
