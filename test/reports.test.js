import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportLabel, reportWarning, searchReports, validSnapshot } from '../src/lib/reports.js';

const notices = [
	{ schoolName: 'Springfield Plains Elem', closureStatus: 'Closed Mon, Due To Building Problem' }
];
const closures = {
	Oakland: { County: { 'Clarkston Community Schools': { closed: false } } },
	Wayne: {
		County: {
			'Detroit Public Schools Community District': { closed: false, aliases: ['DPSCD'] }
		}
	}
};

test('individual school reports are searchable without marking the district closed', () => {
	const results = searchReports(closures, notices, 'Springfield Plains Elementary');
	assert.deepEqual(results.notices, notices);
	assert.deepEqual(results.results, []);
	assert.equal(reportLabel(searchReports(closures, notices, 'Clarkston').results[0]), 'No report');
});

test('a refreshed snapshot also updates the status in an existing search', () => {
	const updated = structuredClone(closures);
	const school = updated.Wayne.County['Detroit Public Schools Community District'];
	school.originalStatus = 'Delayed 2 hours';
	assert.equal(reportLabel(searchReports(updated, [], 'DPSCD').results[0]), 'Delayed 2 hours');
	school.originalStatus = 'Closed Tuesday';
	school.closed = true;
	assert.equal(reportLabel(searchReports(updated, [], 'DPSCD').results[0]), 'Closed Tuesday');
});

test('missing, stale, failed and incomplete reports never indicate a successful current check', () => {
	const metadata = { lastUpdated: '2026-12-14T16:00:00Z' };
	const now = Date.parse(metadata.lastUpdated);
	assert.equal(validSnapshot({ closures, metadata }), true);
	assert.equal(validSnapshot({ closures, metadata: { lastUpdated: null } }), false);
	assert.equal(validSnapshot({ closures: {}, metadata }), false);
	assert.equal(reportWarning(metadata, now), '');
	assert.match(reportWarning(metadata, now + 601000), /out of date/);
	assert.match(reportWarning({ ...metadata, fetchError: 'failed' }, now), /out of date/);
	assert.match(
		reportWarning({ ...metadata, malformedSourceEntries: [{}] }, now),
		/could not be read/
	);
});
