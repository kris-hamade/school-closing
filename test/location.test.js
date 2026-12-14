import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GET } from '../src/routes/api/location/+server.js';

test('invalid coordinates never trigger a remote lookup', async (t) => {
	const lookup = t.mock.method(globalThis, 'fetch', () => {
		throw new Error('Unexpected request');
	});
	for (const params of ['', 'lat=&lon=-84', 'lat=91&lon=-84', 'lat=42&lon=-181']) {
		const response = await GET({ url: new URL('https://example.test/api/location?' + params) });
		assert.equal(response.status, 400);
	}
	assert.equal(lookup.mock.callCount(), 0);
});

test('a location lookup supplies the state needed to distinguish Michigan counties', async (t) => {
	t.mock.method(globalThis, 'fetch', () =>
		Response.json({ address: { county: 'Ingham County', city: 'Lansing', state: 'Michigan' } })
	);
	const url = new URL('https://example.test/api/location?lat=42.73&lon=-84.55');
	const response = await GET({ url });
	assert.equal(response.status, 200);
	assert.deepEqual(await response.json(), {
		county: 'Ingham County',
		city: 'Lansing',
		state: 'Michigan'
	});
});
