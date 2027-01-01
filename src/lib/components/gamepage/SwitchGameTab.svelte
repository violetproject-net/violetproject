<script lang="ts">
	import { flip } from 'svelte/animate';
	import { cubicOut } from 'svelte/easing';
	import { t } from '../../i18n.svelte';
	import { gameDetails, getGameReleaseDate, getGameUpdateDate } from '../../gameDetails';
	import { homeGames, sortMethods } from '../../games';
	import { getGameContext } from '../../gamepage/context';

	let {
		counts,
		countsLive,
		onPick
	}: {
		counts: Record<string, number>;
		countsLive: boolean;
		onPick: (slug: string) => void;
	} = $props();

	const { settings } = getGameContext();
	const gameCardSizes = {
		tinier: { width: 90, name: 16, online: 10 },
		tiny: { width: 120, name: 19, online: 12 },
		smaller: { width: 150, name: 23, online: 14 },
		small: { width: 180, name: 27, online: 16 },
		medium: { width: 220, name: 32, online: 19 },
		large: { width: 270, name: 38, online: 23 },
		larger: { width: 330, name: 45, online: 27 },
		largest: { width: 400, name: 56, online: 32 }
	};
	let draggedGameSlug: string | null = $state(null);
	let suppressGameClickUntil = 0;

	function moveGame(sourceSlug: string, targetSlug: string, insertAfter: boolean) {
		if (settings.homeSortMethod !== 'custom' || settings.homeGameOrderLocked || sourceSlug === targetSlug) return;
		const fromIndex = settings.homeGameOrder.indexOf(sourceSlug);
		if (fromIndex < 0 || !settings.homeGameOrder.includes(targetSlug)) return;

		const nextOrder = [...settings.homeGameOrder];
		nextOrder.splice(fromIndex, 1);
		const targetIndex = nextOrder.indexOf(targetSlug) + Number(insertAfter);
		if (targetIndex === fromIndex) return;
		nextOrder.splice(targetIndex, 0, sourceSlug);
		settings.homeGameOrder = nextOrder;
	}

	function handleGameClick(slug: string) {
		if (draggedGameSlug || performance.now() < suppressGameClickUntil) return;
		onPick(slug);
	}

	function handleGameDragStart(event: DragEvent, slug: string) {
		if (settings.homeSortMethod !== 'custom' || settings.homeGameOrderLocked) {
			event.preventDefault();
			return;
		}
		draggedGameSlug = slug;
		suppressGameClickUntil = performance.now() + 500;
		if (event.dataTransfer) {
			event.dataTransfer.effectAllowed = 'move';
			event.dataTransfer.setData('text/plain', slug);
		}
	}

	function handleGameDragOver(event: DragEvent, targetSlug: string) {
		if (settings.homeSortMethod !== 'custom' || settings.homeGameOrderLocked) return;
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
		if (!draggedGameSlug || draggedGameSlug === targetSlug) return;
		const card = event.currentTarget;
		if (!(card instanceof HTMLElement)) return;
		moveGame(draggedGameSlug, targetSlug, event.clientX >= card.getBoundingClientRect().left + card.offsetWidth / 2);
	}

	function handleGameDrop(event: DragEvent, targetSlug: string) {
		if (settings.homeSortMethod !== 'custom' || settings.homeGameOrderLocked) return;
		event.preventDefault();
		const sourceSlug = draggedGameSlug ?? event.dataTransfer?.getData('text/plain');
		const card = event.currentTarget;
		if (sourceSlug && card instanceof HTMLElement) {
			moveGame(sourceSlug, targetSlug, event.clientX >= card.getBoundingClientRect().left + card.offsetWidth / 2);
		}
	}

	function handleGameDragEnd() {
		draggedGameSlug = null;
		suppressGameClickUntil = performance.now() + 500;
	}

	let sortedGames = $derived.by(() => {
		let list = (() => {
			switch (settings.homeSortMethod) {
				case 'dateAdded':
					return homeGames.slice();
				case 'lastUpdate':
					return homeGames.toSorted((a, b) => {
						const dateA = getGameUpdateDate(gameDetails[a.slug]) || getGameReleaseDate(gameDetails[a.slug]);
						const dateB = getGameUpdateDate(gameDetails[b.slug]) || getGameReleaseDate(gameDetails[b.slug]);
						return dateB.getTime() - dateA.getTime();
					});
				case 'releaseDate':
					return homeGames.toSorted(
						(a, b) =>
							getGameReleaseDate(gameDetails[b.slug]).getTime() -
							getGameReleaseDate(gameDetails[a.slug]).getTime()
					);
				case 'name':
					return homeGames.toSorted((a, b) => a.name.localeCompare(b.name));
				case 'authors':
					return homeGames.toSorted((a, b) => {
						const authorA = gameDetails[a.slug].madeBy;
						const authorB = gameDetails[b.slug].madeBy;
						if (!authorA || !authorB) return -99999999999;
						return authorA.localeCompare(authorB);
					});
				case 'playerCount':
					return homeGames.toSorted((a, b) => (counts[b.slug] || 0) - (counts[a.slug] || 0));
				case 'custom': {
					const order = new Map(settings.homeGameOrder.map((slug, index) => [slug, index]));
					return homeGames.toSorted(
						(a, b) =>
							(order.get(a.slug) ?? homeGames.length) -
							(order.get(b.slug) ?? homeGames.length)
					);
				}
				default:
					console.error(`[violetproject] invalid sort method ${settings.homeSortMethod}`);
					return homeGames;
			}
		})();

		if (settings.homeSortMethod !== 'custom' && !settings.homeSortDescending) list.reverse();
		return list;
	});

	let gameCardSize = $derived(gameCardSizes[settings.switchGameCardSize]);
</script>

<div class="chat-log">
	<button class="save-settings" onclick={() => (window.location.href = '/')}>{t('switch.mainpage', 'Main Page')}</button>
	<div class="sys">{t('switch.title', 'Switch game')}</div>
	<div class="switch-toolbar">
		<div class="switch-controls">
			<select bind:value={settings.homeSortMethod} aria-label={t('home.sortGames', 'Sort games')}>
				{#each sortMethods as method (method.value)}
					<option value={method.value}>{t(method.key, method.fallback)}</option>
				{/each}
			</select>
			<button
				class="switch-sort-btn"
				onclick={() => {
					if (settings.homeSortMethod === 'custom') settings.homeGameOrderLocked = !settings.homeGameOrderLocked;
					else settings.homeSortDescending = !settings.homeSortDescending;
				}}
				aria-label={settings.homeSortMethod === 'custom'
					? t(settings.homeGameOrderLocked ? 'home.unlockGameOrder' : 'home.lockGameOrder', settings.homeGameOrderLocked ? 'Unlock custom order' : 'Lock custom order')
					: t('home.sortOrder', 'Sort order')}
				aria-pressed={settings.homeSortMethod === 'custom' ? settings.homeGameOrderLocked : undefined}
			>
				{#if settings.homeSortMethod === 'custom'}
					{#if settings.homeGameOrderLocked}
						<img src="/img/home/lock.svg" alt="" />
					{:else}
						<img src="/img/home/unlock.svg" alt="" />
					{/if}
				{:else}
					<img src={settings.homeSortDescending ? '/img/home/descend.svg' : '/img/home/ascend.svg'} alt="" />
				{/if}
			</button>
		</div>
		<div class="switch-size-controls">
			<select bind:value={settings.switchGameCardSize} aria-label={t('home.gameCardSize', 'Game card size')}>
				<option value="tinier">{t('home.gameCardSizeTinier', 'Tinier')}</option>
				<option value="tiny">{t('home.gameCardSizeTiny', 'Tiny')}</option>
				<option value="smaller">{t('home.gameCardSizeSmaller', 'Smaller')}</option>
				<option value="small">{t('home.gameCardSizeSmall', 'Small')}</option>
				<option value="medium">{t('home.gameCardSizeMedium', 'Medium')}</option>
				<option value="large">{t('home.gameCardSizeLarge', 'Large')}</option>
				<option value="larger">{t('home.gameCardSizeLarger', 'Extra Large')}</option>
				<option value="largest">{t('home.gameCardSizeLargest', 'Largest')}</option>
			</select>
		</div>
	</div>
	<div
		class="switchgrid"
		class:drag-active={draggedGameSlug !== null}
		style={`--switch-card-width: ${gameCardSize.width}px; --switch-name-size: ${gameCardSize.name}px; --switch-online-size: ${gameCardSize.online}px`}
	>
		{#each sortedGames as g (g.slug)}
			<button
				class="switchcell"
				animate:flip={{ duration: 180, easing: cubicOut }}
				class:dragging={draggedGameSlug === g.slug}
				draggable={settings.homeSortMethod === 'custom' && !settings.homeGameOrderLocked}
				onclick={() => handleGameClick(g.slug)}
				ondragstart={(event) => handleGameDragStart(event, g.slug)}
				ondragover={(event) => handleGameDragOver(event, g.slug)}
				ondrop={(event) => handleGameDrop(event, g.slug)}
				ondragend={handleGameDragEnd}
				aria-label={g.name}
			>
				<img src={`/img/game/${g.slug}.png`} alt="" draggable="false" />
				<span class="switch-card-info">
					<span class="switch-name">{g.name}</span>
					<span class="switch-online">{!countsLive ? t('switch.onlineUnknown', 'online: …') : t('switch.online', 'online: {n}', { n: counts[g.slug] ?? 0 })}</span>
				</span>
			</button>
		{/each}
	</div>
</div>
