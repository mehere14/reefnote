<script lang="ts">
 export let name:'sections'|'back'|'overview'|'read'|'history'|'add'|'archive'|'export'|'settings'|'chevron'|'check'|'scene'|'theme';
 export let size=16;
 const paths={
  sections:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  back:'m10 5-7 7 7 7M3 12h18',
  overview:'M4 4h16v16H4zM4 9h16M9 9v11',
  read:'M12 5c-3-2-6-2-10-1v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-4-1-7-1-10 1Zm0 0v15',
  history:'M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v5l3 2',
  add:'M12 5v14M5 12h14',
  archive:'M4 8h16v13H4zM3 3h18v5H3zM9 12h6',
  export:'M12 16V3m-5 5 5-5 5 5M4 14v7h16v-7',
  settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1Z',
  chevron:'m6 9 6 6 6-6',
  check:'m5 12 4 4L19 6',
  scene:'M5 3h14v18H5zM9 8h6M9 12h6M9 16h4',
  theme:'M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z'
 };
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>
