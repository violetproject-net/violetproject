<script lang="ts">
	import GamePage from '../../lib/components/GamePage.svelte';

	let { data } = $props();
</script>

<GamePage game="mikanmuzou" title="Mikan Muzou - Violetproject" data={data} />
