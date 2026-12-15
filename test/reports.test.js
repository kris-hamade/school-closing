import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportLabel, reportWarning, searchReports, summarizeNotices, validSnapshot } from '../src/lib/reports.js';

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
	assert.equal(reportLabel(searchReports(closures, notices, 'Clarkston').results[0]), 'Open');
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

test('summarizes large notice lists without losing delay counts', () => {
	const many = Array.from({ length: 1000 }, (_, index) => ({
		schoolName: `Fictional School ${index}`,
		closureStatus: index < 700 ? 'Closed' : index < 900 ? '2 hour delay' : 'Closed for activities only'
	}));
	assert.deepEqual(summarizeNotices(many), { total: 1000, closed: 700, other: 300 });
});
