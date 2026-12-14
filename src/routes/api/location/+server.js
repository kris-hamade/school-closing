export async function GET({ url }) {
	const latitude = Number(url.searchParams.get('lat'));
	const longitude = Number(url.searchParams.get('lon'));

	if (
		!url.searchParams.get('lat')?.trim() ||
		!url.searchParams.get('lon')?.trim() ||
		!Number.isFinite(latitude) ||
		!Number.isFinite(longitude) ||
		Math.abs(latitude) > 90 ||
		Math.abs(longitude) > 180
	) {
		return Response.json({ error: 'Valid latitude and longitude are required.' }, { status: 400 });
	}

	try {
		const params = new URLSearchParams({
			lat: latitude.toFixed(3),
			lon: longitude.toFixed(3),
			format: 'jsonv2',
			addressdetails: '1',
			zoom: '14'
		});
		const response = await globalThis.fetch(
			`https://nominatim.openstreetmap.org/reverse?${params}`,
			{
				signal: AbortSignal.timeout(5000),
				headers: {
					accept: 'application/json',
					'user-agent': 'MichiganSchoolClosures/1.0 (https://misnowday.com)'
				}
			}
		);

		if (!response.ok) throw new Error(`Reverse geocoder returned ${response.status}`);
		const data = await response.json();
		const address = data.address || {};

		return Response.json(
			{
				county: address.county || null,
				city:
					address.city ||
					address.town ||
					address.village ||
					address.municipality ||
					address.hamlet ||
					address.suburb ||
					null,
				state: address.state || null
			},
			{ headers: { 'cache-control': 'private, max-age=3600' } }
		);
	} catch (error) {
		console.error('Location lookup failed:', error);
		return Response.json({ error: 'Location lookup is temporarily unavailable.' }, { status: 503 });
	}
}
