<script>
	export let notices;

	const pageSize = 10;
	let page = 0;
	let list;
	$: lastPage = Math.max(0, Math.ceil(notices.length / pageSize) - 1);
	$: if (page > lastPage) page = lastPage;
	$: start = page * pageSize;
	$: end = Math.min(start + pageSize, notices.length);

	function move(delta) {
		page += delta;
		list.scrollTop = 0;
	}
</script>

<!-- Keep the scrollable list keyboard accessible even when there is only one page. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<ul bind:this={list} aria-label="School closings and delays" tabindex="0">
	{#each notices.slice(start, end) as notice}
		<li>
			<strong>{notice.schoolName}</strong>
			<span>{notice.closureStatus}</span>
		</li>
	{/each}
</ul>
{#if lastPage > 0}
	<nav aria-label="Notice pages">
		<button on:click={() => move(-1)} disabled={!page}>Previous</button>
		<span aria-live="polite">{(start + 1).toLocaleString()}–{end.toLocaleString()} of {notices.length.toLocaleString()}</span>
		<button on:click={() => move(1)} disabled={page >= lastPage}>Next</button>
	</nav>
{/if}

<style>
	ul {
		list-style: none;
		max-height: min(52dvh, 28rem);
		overflow: auto;
		overscroll-behavior: contain;
		margin: 0.8rem 0 0;
		padding: 0;
	}
	li, nav {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.3rem 1rem;
		flex-wrap: wrap;
		padding: 0.75rem 0.4rem 0.75rem 0;
		border-top: 1px solid #31445b;
		overflow-wrap: anywhere;
	}
	li span { color: #ffda87; }
	nav {
		padding: 0.85rem 0 0;
		color: #c0ccdc;
		font-size: 0.85rem;
		font-variant-numeric: tabular-nums;
		gap: 0.25rem;
	}
	button {
		color: #b6d9ff;
		background: #213754;
		border: 1px solid #365273;
		border-radius: 8px;
		padding: 0.65rem 0.85rem;
		font-weight: 650;
		cursor: pointer;
	}
	button:hover:enabled { background: #224167; }
	button:disabled { opacity: 0.45; cursor: default; }
	:focus-visible { outline: 2px solid #90caff; outline-offset: 2px; }
</style>
