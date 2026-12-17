<script lang="ts">
 import '@fontsource-variable/literata/opsz.css';
 import '@fontsource-variable/literata/opsz-italic.css';
 import '@fontsource-variable/figtree/wght.css';
 import '../lib/styles.css';
 import { onMount } from 'svelte';
 import { initAppearance } from '$lib/appearance';
 onMount(initAppearance);
</script>
<slot />
