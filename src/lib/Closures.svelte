<script>
	import { onDestroy, onMount, tick } from 'svelte';
	import { backendSource, lastUpdated, locationContext } from './store.js';
	import { searchReports, reportWarning, reportLabel, summarizeNotices, validSnapshot } from './reports.js';
	import { getClosuresUrl } from './config.js';
	import NoticeList from './NoticeList.svelte';

	export let isdFilter = 'all';
	const priorityISDs = ['Oakland Schools', 'Wayne County Regional Educational Service Agency']; // Define your priority ISDs

	let closures = {};
	let metadata = null;
	let isdStatus = {};
	let loading = true;

	let error = null;
	let refreshError = null;
	let retrying = false;
	let searchQuery = '';
	let now = Date.now();
	let noticeDialog;
	$: reports = searchReports(closures, metadata?.sourceNotices ?? [], searchQuery);
	$: noticeSummary = summarizeNotices(reports.notices);
	$: warning = refreshError || reportWarning(metadata, now);
	let expandedISDs = new Set();
	let expandedCounties = new Set();
	let filteredISDEntries = [];
	let hasManualISDSelection = false;
	let lastLocationCounty = '';
	let locationMessage = '';
	let dataVersion = 0;
	let closuresController;
	let refreshInterval;
	const countyEntriesCache = new Map();
	const schoolEntriesCache = new Map();

	async function fetchClosures(isRetry = false) {
		const hasExistingData = Object.keys(closures).length > 0;
		if (closuresController) return;
		closuresController = new AbortController();
		const timeout = setTimeout(() => closuresController?.abort(), 15000);
		retrying = isRetry;
		try {
			const res = await fetch(getClosuresUrl(), {
				signal: closuresController.signal
			});
			const connectedBackend = res.headers.get('x-closures-upstream');
			if (connectedBackend === 'local' || connectedBackend === 'production') {
				backendSource.set(connectedBackend);
			}
			if (!res.ok) {
				throw new Error(`Failed to fetch closures data (${res.status})`);
			}
			const data = await res.json();
			if (!validSnapshot(data)) throw new Error('No verified closure data');
			countyEntriesCache.clear();
			schoolEntriesCache.clear();
			closures = data.closures;
			metadata = data.metadata;
			isdStatus = data.isdStatus || {};
			now = Date.now();
			lastUpdated.set(new Date(metadata.lastUpdated).toLocaleString());
			dataVersion += 1;

			error = null; // Clear error on success
			refreshError = null;
		} catch (err) {
			backendSource.set('unavailable');
			now = Date.now();
			console.error(err);
			if (hasExistingData) {
				refreshError = 'Could not refresh. Showing the most recent data available.';
			} else {
				error = 'Closure data is temporarily unavailable. Please try again.';
			}
		} finally {
			clearTimeout(timeout);
			closuresController = null;
			loading = false;
			retrying = false;
		}
	}

	async function handleRetry(event) {
		if (event) {
			event.preventDefault();
			event.stopPropagation();
		}
		await fetchClosures(true);
	}

	function getISDs() {
		const allISDs = Object.keys(closures);
		const priority = allISDs.filter((isd) => priorityISDs.includes(isd));
		const nonPriority = allISDs
			.filter((isd) => !priorityISDs.includes(isd))
			.sort((a, b) => a.localeCompare(b));
		return [...priority, ...nonPriority];
	}

	function getFilteredISDEntries(filter, closureData) {
		if (filter === 'all') {
			return getISDs().map((isd) => [isd, closureData[isd]]);
		}
		return closureData[filter] ? [[filter, closureData[filter]]] : [];
	}

	// Pass the dependencies explicitly so Svelte recomputes the rendered list
	// whenever either the selected ISD or closure payload changes.
	$: filteredISDEntries = getFilteredISDEntries(isdFilter, closures);

	function formatDateTimeString(dateStr) {
		if (!dateStr) return null;
		const date = new Date(dateStr);
		return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
	}

	function latestChecked(schools) {
		let latest = null;
		for (const school of Object.values(schools || {})) {
			const checked = Date.parse(school.lastChecked || '');
			if (Number.isFinite(checked) && (latest === null || checked > latest)) latest = checked;
		}
		return latest === null ? null : new Date(latest).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
	}

	function latestISDChecked(counties) {
		return latestChecked(Object.values(counties || {}).flatMap((schools) => Object.values(schools)));
	}

	function getSchoolTooltip(schoolData) {
		// Prefer lastStatusChange when available (when the status actually flipped)
		const statusChangeTs = formatDateTimeString(schoolData?.lastStatusChange);
		if (statusChangeTs) {
			return `Last status change: ${statusChangeTs}`;
		}

		// Fall back to lastChecked (when we last verified)
		const lastCheckedTs = formatDateTimeString(schoolData?.lastChecked);
		if (lastCheckedTs) {
			return `Last checked: ${lastCheckedTs}`;
		}

		// Fallback to overall metadata timestamp
		const metaTimestamp = formatDateTimeString(metadata?.lastUpdated);
		if (metaTimestamp) {
			return `Last updated: ${metaTimestamp}`;
		}

		return 'Last updated: not available';
	}

	// Memoize county stats to avoid recalculating
	const countyStatsCache = new WeakMap();
	function getCountyStats(schools) {
		if (countyStatsCache.has(schools)) {
			return countyStatsCache.get(schools);
		}
		const schoolEntries = Object.entries(schools);
		const closedCount = schoolEntries.filter(([_, data]) => data.closed).length;
		const stats = {
			total: schoolEntries.length,
			closed: closedCount,
			other: schoolEntries.filter(([, data]) => !data.closed && data.originalStatus).length,
			lastChecked: latestChecked(Object.fromEntries(schoolEntries))
		};
		countyStatsCache.set(schools, stats);
		return stats;
	}

	function getCountyEntries(isd, counties) {
		const cacheKey = `${dataVersion}|${isd}`;
		if (countyEntriesCache.has(cacheKey)) return countyEntriesCache.get(cacheKey);
		const entries = Object.entries(counties).sort(([a], [b]) => a.localeCompare(b));
		countyEntriesCache.set(cacheKey, entries);
		return entries;
	}

	function getSchoolEntries(isd, county, schools) {
		const cacheKey = `${dataVersion}|${isd}|${county}`;
		if (schoolEntriesCache.has(cacheKey)) return schoolEntriesCache.get(cacheKey);
		const entries = Object.entries(schools).sort(([a], [b]) => a.localeCompare(b));
		schoolEntriesCache.set(cacheKey, entries);
		return entries;
	}

	function toggleISD(isdName, event) {
		if (event) {
			event.preventDefault();
			event.stopPropagation();
		}
		// Create a completely new Set to ensure Svelte reactivity
		const newSet = new Set(expandedISDs);
		if (newSet.has(isdName)) {
			newSet.delete(isdName);
		} else {
			newSet.add(isdName);
		}
		// Force reactivity by reassigning
		expandedISDs = newSet;
	}

	function toggleCounty(isdName, countyName, event) {
		if (event) {
			event.preventDefault();
			event.stopPropagation();
		}
		const key = `${isdName}|${countyName}`;
		// Create a completely new Set to ensure Svelte reactivity
		const wasExpanded = expandedCounties.has(key);
		const newSet = new Set(expandedCounties);
		if (wasExpanded) {
			newSet.delete(key);
		} else {
			newSet.add(key);
		}
		// Force reactivity by reassigning - this is critical for Svelte
		expandedCounties = new Set(newSet);
	}

	// Reactive derived value for county expansion state - convert Set to Array for reactivity
	$: expandedCountiesArray = Array.from(expandedCounties);

	function clearSearch() {
		searchQuery = '';
	}

	async function applyISDFilter(nextFilter, { persist = false, manual = false } = {}) {
		isdFilter = nextFilter === 'all' || closures[nextFilter] ? nextFilter : 'all';
		expandedISDs = new Set();
		expandedCounties = new Set();

		if (isdFilter !== 'all') {
			expandedISDs = new Set([isdFilter]);
			await expandAllCountiesForISD(isdFilter);
		}

		if (persist) {
			try {
				sessionStorage.setItem('selectedISD', isdFilter);
			} catch {
				// A browser may block storage. Keep the selection in memory.
			}
		}
		if (manual) {
			hasManualISDSelection = true;
			locationMessage = '';
		}
	}

	function handleISDChange(event) {
		applyISDFilter(event.currentTarget.value, { persist: true, manual: true });
	}

	function loadISDFromSession() {
		try {
			isdFilter = sessionStorage.getItem('selectedISD') || 'all';
		} catch {
			isdFilter = 'all';
		}
	}

	function normalizeCountyName(county) {
		return (
			county
				?.replace(/\s+County$/i, '')
				.trim()
				.toLocaleLowerCase() || ''
		);
	}

	function findISDsForCounty(county) {
		const target = normalizeCountyName(county);
		return getISDs().filter((isd) =>
			Object.keys(closures[isd]).some((name) => normalizeCountyName(name) === target)
		);
	}

	async function focusSearchResult(result) {
		if (!result?.isd || !closures[result.isd]) return;
		clearSearch();
		await applyISDFilter(result.isd, { persist: true, manual: true });
		await tick();
		requestAnimationFrame(() => {
			document
				.getElementById(`isd-${encodeURIComponent(result.isd)}`)
				?.scrollIntoView({ behavior: 'smooth', block: 'start' });
		});
	}

	async function expandAllCountiesForISD(isdName) {
		if (!closures[isdName]) return;
		const newSet = new Set(expandedCounties);
		// Iterate through counties properly - closures[isdName] is an object with county keys
		Object.keys(closures[isdName]).forEach((county) => {
			const key = `${isdName}|${county}`;
			newSet.add(key);
		});
		// Force reactivity by creating a completely new Set
		expandedCounties = new Set(newSet);
		// Wait for DOM to update to ensure template reactivity
		await tick();
	}

	onMount(() => {
		loadISDFromSession();
		fetchClosures().then(() => applyISDFilter(isdFilter));
		refreshInterval = setInterval(fetchClosures, 60000);
	});

	onDestroy(() => {
		clearInterval(refreshInterval);

		closuresController?.abort();
	});

	$: if (
		$locationContext.status === 'ready' &&
		$locationContext.county &&
		Object.keys(closures).length > 0 &&
		$locationContext.county !== lastLocationCounty
	) {
		lastLocationCounty = $locationContext.county;
		const matches = findISDsForCounty($locationContext.county);
		if (!hasManualISDSelection && isdFilter === 'all') {
			if (matches.length === 1) {
				locationMessage = `Showing ${matches[0]} for ${$locationContext.county}`;
				applyISDFilter(matches[0]);
			} else if (matches.length > 1) {
				locationMessage = `Several ISDs serve ${$locationContext.county}. Search by name or select an ISD.`;
			} else {
				locationMessage = `No Michigan ISD match was found for ${$locationContext.county}`;
			}
		}
	}
</script>

<!-- Search and Filter Section -->
<section class="controls-section" aria-label="Closure filters">
	<div class="filter-container">
		<label for="isd-selector">Select ISD</label>
		<select
			id="isd-selector"
			bind:value={isdFilter}
			on:change={handleISDChange}
			class="p-2 rounded border bg-gray-800 text-white"
		>
			<option value="all">All ISDs</option>
			{#if closures && Object.keys(closures).length > 0}
				{#each getISDs() as isd}
					<option value={isd}>{isd}</option>
				{/each}
			{/if}
		</select>
		{#if locationMessage}<p class="location-context" role="status">{locationMessage}</p>{/if}
	</div>

	<div class="search-container">
		<label for="school-search">Find your school</label>
		<div class="search-input-wrapper">
			<input
				id="school-search"
				type="search"
				bind:value={searchQuery}
				placeholder="Search districts and school notices"
				autocomplete="off"
				class="p-2 rounded border bg-gray-800 text-white flex-1"
			/>
			{#if searchQuery}
				<button on:click={clearSearch} class="clear-search-btn" aria-label="Clear search">
					×
				</button>
			{/if}
		</div>
	</div>
</section>

{#if metadata?.simulated}
	<div class="simulation-notice" role="alert">
		<strong>Test mode · fictional school notices</strong>
		<span>These random closures and delays are simulated. They are not real school alerts.</span>
	</div>
{/if}

{#if warning}
	<div class="refresh-notice" role="status">
		<span aria-hidden="true">!</span>
		{warning}
		<button on:click={handleRetry} disabled={retrying}
			>{retrying ? 'Refreshing…' : 'Refresh now'}</button
		>
	</div>
{/if}

<p class="coverage">
	{#if metadata?.simulated}
		ChatGPT School Closings test feed · Round {metadata.round} · Generated every five seconds.
	{:else}
	School closure reports
	{#if metadata?.lastUpdated}
		· Last checked {formatDateTimeString(metadata.lastUpdated)}{/if}
	<br />Coverage varies across Michigan. A missing report does not confirm that a school is open.
	Check your district’s alerts for final decisions.
	{/if}
</p>

{#if metadata && !Array.isArray(metadata.sourceNotices)}
	<p class="coverage">
		Only district matches are available here. Check local school announcements for individual buildings and delays.
	</p>
{:else if metadata && !searchQuery.trim() && !warning && !noticeSummary.total}
	<p class="coverage">{metadata.simulated ? 'No fictional notices in this test round.' : 'No active closings or delays were listed at the last check.'}</p>
{/if}

{#if metadata && !searchQuery.trim() && (isdFilter === 'all' || noticeSummary.total)}
	<div class="stats-dashboard" class:filtered={isdFilter !== 'all'}>
		{#if isdFilter === 'all'}
			<div class="stat-card">
				<strong>{metadata.totalSchools}</strong> Directory listings
			</div>
			<div class="stat-card stat-closed">
				<strong>{metadata.closedSchools}</strong> Reported closed
			</div>
		{/if}
		{#if noticeSummary.total}
			<button class="notice-trigger" aria-haspopup="dialog" on:click={() => noticeDialog.showModal()}>
				<span>
					<strong>View {noticeSummary.total.toLocaleString()} school {noticeSummary.total === 1 ? 'notice' : 'notices'}</strong>
					<small>{noticeSummary.closed.toLocaleString()} closed · {noticeSummary.other.toLocaleString()} delays or other notices</small>
				</span>
				<svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none">
					<path d="m6 3 6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
				</svg>
			</button>
		{/if}
	</div>
	<dialog bind:this={noticeDialog} aria-labelledby="notice-title">
		<div class="dialog-header">
			<h2 id="notice-title">{metadata.simulated ? 'Test notices' : 'School notices'}</h2>
			<button on:click={() => noticeDialog.close()}>Close</button>
		</div>
		{#if noticeSummary.total}
			<NoticeList notices={reports.notices} />
		{:else}
			<p>There are no current notices.</p>
		{/if}
	</dialog>
{/if}

<!-- Loading State -->
{#if loading}
	<div class="loading-container">
		<div class="spinner"></div>
		<p class="mt-4 text-yellow-400">Loading data...</p>
	</div>
	<!-- Error State -->
{:else if error}
	<div class="error-container">
		{#if retrying}
			<div class="loading-container">
				<div class="spinner"></div>
				<p class="mt-4 text-yellow-400">Retrying...</p>
			</div>
		{:else}
			<p class="text-red-500">⚠️ {error}</p>
			<button on:click={handleRetry} class="retry-btn">Retry</button>
		{/if}
	</div>
	<!-- Search Results -->
{:else if searchQuery.trim()}
	{#if reports.results.length}
		<div class="search-results-container">
			<h2 class="text-2xl font-bold mb-4">Search Results for "{searchQuery}"</h2>
			<div class="search-results-list">
				{#each reports.results as result}
					<button class="search-result-item" on:click={() => focusSearchResult(result)}>
						<div class="result-header">
							<span class="result-school-name">{result.school}</span>
							<span
								class="status-badge"
								class:badge-closed={result.closed}
								class:badge-partial={!result.closed && !!result.originalStatus}
								class:badge-unknown={!result.closed && !result.originalStatus}
								title={getSchoolTooltip(result)}
							>
								{reportLabel(result)}
							</span>
						</div>
						<div class="result-details">
							<span class="result-isd">{result.isd}</span>
							<span class="result-separator">•</span>
							<span class="result-county">{result.county}</span>
						</div>
						<span class="view-district">View district</span>
					</button>
				{/each}
			</div>
		</div>
	{:else if !reports.notices.length}
		<div class="empty-state">
			<p>No directory listings or notices matching "{searchQuery}"</p>
			<button on:click={clearSearch} class="clear-search-link">Clear search</button>
		</div>
	{/if}
	{#if reports.notices.length}
		<section class="matching-notices" aria-label="Matching school notices">
			<h2>Matching notices ({reports.notices.length.toLocaleString()})</h2>
			{#key searchQuery}
				<NoticeList notices={reports.notices} />
			{/key}
		</section>
	{/if}
	<!-- Main Closures Display -->
{:else}
	<div id="closure-container" class="mt-4">
		{#if filteredISDEntries.length === 0}
			<div class="empty-state">
				<p>No closure data available</p>
			</div>
		{:else}
			{#each filteredISDEntries as [isd, counties] (isd)}
				{@const status = isdStatus[isd]}
				{@const other = Object.values(counties).reduce(
					(sum, schools) => sum + getCountyStats(schools).other,
					0
				)}
				{@const isExpanded = expandedISDs.has(isd)}
				<div class="isd-block" id={`isd-${encodeURIComponent(isd)}`}>
					<div
						class="isd-header"
						on:click={(e) => toggleISD(isd, e)}
						role="button"
						tabindex="0"
						aria-expanded={isExpanded}
						on:keydown={(e) => {
							if (e.key === 'Enter' || e.key === ' ') {
								e.preventDefault();
								toggleISD(isd, e);
							}
						}}
					>
						<div class="isd-header-content">
							<span class="expand-icon">{isExpanded ? '▼' : '▶'}</span>
							<h2 class="text-2xl font-bold">{isd}</h2>
							{#if status}
								<div class="isd-status-badges">
									{#if status.allClosed}
										<span class="badge badge-all-closed">All reported closed</span>
									{:else if !status.closedCount && !other}
										<span class="badge badge-open"><span aria-hidden="true">●</span> Open</span>
									{/if}
									<span class="badge" class:badge-count={!status.closedCount || status.allClosed} class:badge-partial={status.closedCount && !status.allClosed}>{status.closedCount} of {status.totalCount} closed</span>
									{#if other}
										<span class="badge badge-partial">{other} other notices</span>
									{/if}
									{#if latestISDChecked(counties)}
										<span class="update-time">Updated {latestISDChecked(counties)}</span>
									{/if}
								</div>
							{/if}
						</div>
					</div>
					{#if isExpanded}
						<div class="isd-content">
							{#each getCountyEntries(isd, counties) as [county, schools] (county)}
								{@const countyStats = getCountyStats(schools)}
								{@const countyKey = `${isd}|${county}`}
								{@const countyExpanded = expandedCountiesArray.includes(countyKey)}
								<div class="county-block">
									<div
										class="county-header"
										on:click={(e) => toggleCounty(isd, county, e)}
										role="button"
										tabindex="0"
										aria-expanded={countyExpanded}
										on:keydown={(e) => {
											if (e.key === 'Enter' || e.key === ' ') {
												e.preventDefault();
												toggleCounty(isd, county, e);
											}
										}}
									>
										<span class="expand-icon small">{countyExpanded ? '▼' : '▶'}</span>
										<h3 class="text-xl font-semibold">{county}</h3>
										{#if countyStats.closed}
											<span class="badge badge-partial county-badge"
												>{countyStats.closed} of {countyStats.total} closed</span
											>
						{:else if !countyStats.other}
							<span class="badge badge-open county-badge"><span aria-hidden="true">●</span> Open</span>
							<span class="badge badge-count county-badge">0 of {countyStats.total} closed</span>
										{/if}
										{#if countyStats.other}
											<span class="badge badge-partial county-badge"
												>{countyStats.other} other notices</span
											>
										{/if}
						{#if countyStats.lastChecked}
							<span class="update-time">Updated {countyStats.lastChecked}</span>
						{/if}
									</div>
									{#if countyExpanded}
										<div class="schools-list">
											{#each getSchoolEntries(isd, county, schools) as [schoolName, data] (schoolName)}
												<div class="school-item">
													<span class="school-name">{schoolName}</span>
													<span
														class="status-badge"
														class:badge-closed={data.closed}
														class:badge-partial={!data.closed && !!data.originalStatus}
														class:badge-unknown={!data.closed && !data.originalStatus}
														title={getSchoolTooltip(data)}
													>
														{reportLabel(data)}
													</span>
												</div>
											{/each}
										</div>
									{/if}
								</div>
							{/each}
						</div>
					{/if}
				</div>
			{/each}
		{/if}
	</div>
{/if}

<style>
	.text-yellow-400 {
		color: #fbbf24;
	}
	.text-red-500 {
		color: #ff9898;
	}

	/* Controls Section */
	.controls-section {
		display: grid;
		grid-template-columns: minmax(240px, 0.9fr) minmax(280px, 1.1fr);
		gap: 1.1rem;
		width: 100%;
		padding: 1rem;
		margin-bottom: 1.2rem;
		background: rgba(20, 29, 41, 0.9);
		border: 1px solid rgba(255, 255, 255, 0.09);
		border-radius: 16px;
		box-shadow: 0 14px 40px rgba(0, 0, 0, 0.16);
	}

	.filter-container,
	.search-container {
		width: 100%;
		max-width: none;
	}

	.filter-container label,
	.search-container label {
		display: block;
		color: #aebbd0;
		margin-bottom: 0.5rem;
		font-size: 0.72rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
	}

	.search-input-wrapper {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		position: relative;
	}

	#school-search {
		width: 100%;
		background-color: #0b111a;
		border: 1px solid #344155;
		color: white;
		padding: 0.75rem 2.8rem 0.75rem 0.9rem;
		border-radius: 10px;
		box-sizing: border-box;
	}

	#school-search::-webkit-search-cancel-button {
		display: none;
	}

	#school-search:focus {
		outline: none;
		border-color: #69adf8;
		box-shadow: 0 0 0 3px rgba(74, 158, 255, 0.13);
	}

	.clear-search-btn {
		position: absolute;
		right: 0.45rem;
		background: #273448;
		border: none;
		color: white;
		font-size: 1.2rem;
		width: 28px;
		height: 28px;
		min-width: 32px;
		min-height: 32px;
		aspect-ratio: 1 / 1;
		border-radius: 50%;
		cursor: pointer;
		display: flex;
		align-items: center;
		justify-content: center;
		line-height: 1;
		padding: 0;
	}

	.clear-search-btn:hover {
		background: #4a4a4a;
	}

	#isd-selector {
		width: 100%;
		max-width: none;
		background-color: #0b111a;
		border: 1px solid #344155;
		color: white;
		padding: 0.75rem 0.9rem;
		border-radius: 10px;
		box-sizing: border-box;
	}

	#isd-selector:focus {
		outline: none;
		border-color: #69adf8;
		box-shadow: 0 0 0 3px rgba(74, 158, 255, 0.13);
	}

	#isd-selector option {
		background-color: #0b111a;
		color: white;
	}

	.location-context {
		margin: 0.5rem 0 0;
		color: #75b7ff;
		font-size: 0.75rem;
		font-weight: 600;
		text-transform: none;
		letter-spacing: 0;
	}

	.refresh-notice {
		display: flex;
		align-items: center;
		gap: 0.7rem;
		margin: 0 0 1.2rem;
		padding: 0.75rem 0.9rem;
		color: #f7d58b;
		background: rgba(251, 191, 36, 0.08);
		border: 1px solid rgba(251, 191, 36, 0.3);
		border-radius: 10px;
		font-size: 0.84rem;
	}

	.refresh-notice > span {
		display: grid;
		flex-shrink: 0;
		place-items: center;
		width: 20px;
		height: 20px;
		border: 1px solid #f3c75b;
		border-radius: 50%;
		font-weight: 800;
	}

	.refresh-notice button {
		margin-left: auto;
		border: 0;
		color: #ffdf8a;
		background: transparent;
		font-weight: 700;
		cursor: pointer;
	}

	.refresh-notice button:disabled {
		opacity: 0.6;
		cursor: wait;
	}

	.stats-dashboard {
		display: flex;
		gap: 0.75rem;
		margin-bottom: 1.25rem;
	}
	.stat-card, .notice-trigger {
		flex: 1;
		background: #141d29;
		border: 1px solid #2a3749;
		border-radius: 12px;
		padding: 0.8rem 1rem;
		display: flex;
		align-items: center;
		gap: 0.7rem;
		color: #c0ccdc;
		font-size: 0.88rem;
	}
	.stat-card strong {
		font-size: 1.55rem;
		color: white;
	}
	.stat-closed strong { color: #ffaaaa; }
	.notice-trigger {
		flex: 1.35;
		justify-content: space-between;
		background: #192d45;
		border-color: #365a80;
		text-align: left;
		color: #a9d4ff;
		font: inherit;
	}
	.notice-trigger small {
		display: block;
		margin-top: 0.15rem;
		color: #c0ccdc;
	}
	.notice-trigger, .dialog-header button { cursor: pointer; }
	.notice-trigger:hover, .dialog-header button:hover { background: #224167; }
	.notice-trigger:focus-visible, .dialog-header button:focus-visible {
		outline: 2px solid #90caff;
		outline-offset: 2px;
	}
	.filtered .notice-trigger small { display: inline; margin-left: 0.65rem; }
	dialog, .matching-notices {
		box-sizing: border-box;
		padding: 1.1rem;
		background: #141f2f;
		color: white;
		border: 1px solid #365273;
		border-radius: 16px;
	}
	dialog {
		width: min(38rem, 94vw);
		max-height: 85dvh;
		box-shadow: 0 20px 60px #0006;
	}
	dialog::backdrop { background: #050b15ba; }
	:global(body:has(dialog[open])) { overflow: hidden; }
	.matching-notices { max-width: 900px; margin: 1rem auto; }
	.dialog-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 1rem;
	}
	.dialog-header h2, .matching-notices h2 { font-size: 1.14rem; margin: 0; }
	.dialog-header button {
		background: #213754;
		color: #b6d9ff;
		border: 1px solid #365273;
		border-radius: 8px;
		padding: 0.65rem 0.9rem;
		font-weight: 650;
	}

	.coverage {
		color: #b4c4d9;
		font-size: 0.9rem;
		line-height: 1.6;
		margin: 0 0 1.25rem;
	}
	.simulation-notice {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem 0.8rem;
		align-items: baseline;
		margin: 0.8rem 0;
		padding: 0.9rem 1rem;
		color: #552300;
		background: #ffefbf;
		border: 2px solid #dfa318;
		border-radius: 0.65rem;
	}
	/* Loading State */
	.loading-container {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		padding: 3rem;
	}

	.spinner {
		border: 4px solid #383838;
		border-top: 4px solid #4a9eff;
		border-radius: 50%;
		width: 50px;
		height: 50px;
		animation: spin 1s linear infinite;
	}

	@keyframes spin {
		0% {
			transform: rotate(0deg);
		}
		100% {
			transform: rotate(360deg);
		}
	}

	/* Error State */
	.error-container {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 1rem;
		padding: 2rem;
		background-color: rgba(239, 68, 68, 0.1);
		border: 1px solid #ef4444;
		border-radius: 8px;
	}

	.retry-btn {
		background-color: #ff9898;
		color: white;
		border: none;
		padding: 0.5rem 1.5rem;
		border-radius: 5px;
		cursor: pointer;
		font-weight: 500;
	}

	.retry-btn:hover {
		background-color: #dc2626;
	}

	/* Search Results */
	.search-results-container {
		max-width: 900px;
		margin: 0 auto;
	}

	.search-results-list {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.search-result-item {
		display: block;
		width: 100%;
		background-color: #1e1e1e;
		border: 1px solid #383838;
		border-radius: 8px;
		padding: 1rem;
		color: inherit;
		text-align: left;
		cursor: pointer;
		transition:
			border-color 0.2s,
			transform 0.2s;
	}

	.search-result-item:hover {
		border-color: #69adf8;
		transform: translateY(-1px);
	}

	.search-result-item:focus-visible {
		outline: 2px solid #75b7ff;
		outline-offset: 2px;
	}

	.result-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		margin-bottom: 0.5rem;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.result-school-name {
		font-size: 1.125rem;
		font-weight: 600;
		color: white;
	}

	.result-details {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-size: 0.875rem;
		color: #a0a0a0;
		margin-top: 0.5rem;
	}

	.result-separator {
		color: #383838;
	}

	.view-district {
		margin-left: auto;
		color: #75b7ff;
		font-weight: 650;
	}

	/* Empty State */
	.empty-state {
		text-align: center;
		padding: 3rem;
		color: #a0a0a0;
	}

	.clear-search-link {
		background: none;
		border: none;
		color: #4a9eff;
		cursor: pointer;
		text-decoration: underline;
		margin-top: 0.5rem;
	}

	.clear-search-link:hover {
		color: #6bb3ff;
	}

	/* Closure Container */
	#closure-container {
		max-width: 1000px;
		margin: 0 auto;
	}

	/* ISD Block */
	.isd-block {
		scroll-margin-top: 1.25rem;
		background-color: #131c28;
		border: 1px solid #2a3749;
		border-radius: 14px;
		margin-bottom: 1.5rem;
		overflow: hidden;
		box-shadow: 0 14px 35px rgba(0, 0, 0, 0.14);
	}

	.isd-header {
		background-color: #182332;
		padding: 1.25rem 1.5rem;
		cursor: pointer;
		user-select: none;
		transition: background-color 0.2s;
	}

	.isd-header:hover {
		background-color: #1d2b3d;
	}

	.isd-header:focus-visible,
	.county-header:focus-visible {
		outline: 2px solid #75b7ff;
		outline-offset: -3px;
	}

	.isd-header-content {
		display: flex;
		align-items: center;
		gap: 1rem;
		flex-wrap: wrap;
	}

	.expand-icon {
		color: #4a9eff;
		font-size: 0.875rem;
		width: 20px;
		text-align: center;
	}

	.expand-icon.small {
		font-size: 0.75rem;
		width: 16px;
	}

	.isd-header h2 {
		font-size: 1.5rem;
		color: white;
		margin: 0;
		flex: 1;
	}

	.isd-status-badges {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
	}

	.isd-content {
		padding: 1rem 1.5rem;
	}

	/* County Block */
	.county-block {
		margin-bottom: 1rem;
		border-left: 3px solid #383838;
		padding-left: 1rem;
	}

	.county-header {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		cursor: pointer;
		user-select: none;
		padding: 0.75rem 0;
		transition: padding-left 0.2s;
		position: relative;
		z-index: 1;
	}

	.county-header:hover {
		padding-left: 0.5rem;
	}

	.county-header h3 {
		font-size: 1.25rem;
		color: #dcdcdc;
		margin: 0;
		flex: 1;
	}

	.county-badge {
		font-size: 0.75rem;
	}

	.schools-list {
		margin-left: 1.5rem;
		margin-top: 0.5rem;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	/* School Item */
	.school-item {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.5rem 0;
		flex-wrap: wrap;
	}

	.school-name {
		flex: 1;
		min-width: min(200px, 100%);
		color: white;
	}

	/* Badges */
	.badge {
		padding: 0.25rem 0.75rem;
		border-radius: 12px;
		font-size: 0.75rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.5px;
	}

	.badge-all-closed {
		background-color: rgba(239, 68, 68, 0.2);
		color: #ff9898;
		border: 1px solid #ef4444;
	}

	.badge-partial {
		background-color: rgba(251, 191, 36, 0.2);
		color: #fbbf24;
		border: 1px solid #fbbf24;
	}

	.badge-open {
		background: rgba(34, 197, 94, 0.14);
		color: #7ce5a1;
		border: 1px solid #29a85a;
		white-space: nowrap;
	}
	.badge-open span { color: #38d878; font-size: 0.65em; margin-right: 0.3rem; }
	.badge-count {
		background: rgba(59, 130, 246, 0.12);
		color: #b6d5ff;
		border: 1px solid rgba(96, 165, 250, 0.42);
		white-space: nowrap;
	}
	.update-time {
		color: #a9bad0;
		font-size: 0.75rem;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}

	.badge-unknown {
		background: #223044;
		color: #bccce0;
		border: 1px solid #42526a;
	}

	.status-badge {
		padding: 0.25rem 0.75rem;
		border-radius: 12px;
		font-size: 0.75rem;
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.status-badge.badge-closed {
		background-color: rgba(239, 68, 68, 0.2);
		color: #ff9898;
		border: 1px solid #ef4444;
	}
	.status-badge.badge-unknown {
		background: rgba(34, 197, 94, 0.14);
		color: #7ce5a1;
		border: 1px solid #29a85a;
	}
	.status-badge.badge-unknown::before {
		content: '●';
		color: #38d878;
		font-size: 0.7em;
		margin-right: 0.4rem;
	}

	/* Responsive Design */
	@media (max-width: 768px) {
		.controls-section {
			grid-template-columns: 1fr;
		}
		.stats-dashboard {
			display: grid;
			grid-template-columns: repeat(2, 1fr);
			gap: 0.5rem;
		}
		.notice-trigger { grid-column: 1 / -1; }
		.filtered .notice-trigger small { display: block; margin-left: 0; }

		.isd-header-content {
			flex-direction: column;
			align-items: flex-start;
		}

		.school-item {
			flex-direction: column;
			align-items: flex-start;
		}

		.county-header {
			flex-wrap: wrap;
		}

		.schools-list {
			margin-left: 0.5rem;
		}
	}

	@media (max-width: 480px) {
		.stat-card {
			flex-direction: column;
			gap: 0.15rem;
			padding: 0.6rem 0.25rem;
			font-size: 0.8rem;
			text-align: center;
		}
	}
</style>
