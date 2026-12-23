<!-- Renders a compact semantic direction badge (inflow, outflow, or internal transfer). -->
<script lang="ts">
  import type { AmountSemantic } from '@shared';

  export let semantic: AmountSemantic;
  export let className = '';
</script>

<span class={`semantic-badge semantic-badge--${semantic} ${className}`.trim()} aria-hidden="true">
  {#if semantic === 'positive'}
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path
        d="M11.5 4.5L4.5 11.5M4.5 11.5H10M4.5 11.5V6"
        stroke="currentColor"
        stroke-width="1.9"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  {:else if semantic === 'negative'}
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path
        d="M4.5 11.5L11.5 4.5M11.5 4.5H6M11.5 4.5V10"
        stroke="currentColor"
        stroke-width="1.9"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  {:else}
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path
        d="M3 6H12M12 6L9.5 3.5M13 10H4M4 10L6.5 12.5"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  {/if}
</span>
