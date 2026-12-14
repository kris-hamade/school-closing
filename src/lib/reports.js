// Search the same snapshot shown in the ISD list, including after a refresh.
function normalize(value) {
	return value
		.toLowerCase()
		.replace(/\belem\.?\b/g, 'elementary')
		.replace(/[^a-z0-9]+/g, '');
}

export function searchReports(closures, notices, query) {
	const term = normalize(query);
	if (!term) return { results: [], notices: query.trim() ? [] : notices };
	const matches = (name) => name && normalize(name).includes(term);
	const results = [];
	for (const [isd, counties] of Object.entries(closures)) {
		for (const [county, schools] of Object.entries(counties)) {
			for (const [school, status] of Object.entries(schools)) {
				if ([school, status.matchedSourceName, ...(status.aliases || [])].some(matches)) {
					results.push({ isd, county, school, ...status });
				}
			}
		}
	}
	return { results, notices: notices.filter((entry) => matches(entry.schoolName)) };
}

export function reportWarning(metadata, now) {
	if (!metadata) return '';
	if (metadata.fetchError || now - Date.parse(metadata.lastUpdated) > 10 * 60 * 1000) {
		return 'Reports may be out of date. Check with your school before traveling.';
	}
	if (metadata.malformedSourceEntries?.length) {
		return 'Some reports could not be read. Check the source for the full list.';
	}
	return '';
}

export function reportLabel(status) {
	return status.originalStatus || (status.closed ? 'Closed' : 'No report');
}

export function validSnapshot(data) {
	return Boolean(
		data?.closures &&
		Object.keys(data.closures).length &&
		Number.isFinite(Date.parse(data.metadata?.lastUpdated))
	);
}
