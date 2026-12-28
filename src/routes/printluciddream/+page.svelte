<script lang="ts">
	import GamePage from '../../lib/components/GamePage.svelte';

	let { data } = $props();
</script>

<GamePage game="printluciddream" title="print('lucid dream') - Violetproject" data={data} />
