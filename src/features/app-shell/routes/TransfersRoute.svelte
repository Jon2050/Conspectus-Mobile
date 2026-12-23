<!-- Implements month navigation controls and swipe handling for transfer-month browsing scaffolding. -->
<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { get } from 'svelte/store';
  import {
    appSyncStateStore,
    type SyncState,
    type SyncStateStore,
    formatEpochDayToDate,
    formatAmountDisplay,
    appToastStore,
  } from '@shared';
  import { _, locale } from 'svelte-i18n';
  import {
    appAccountQueryService,
    appCategoryGroupQueryService,
    appCategoryQueryService,
    appTransferMonthQueryService,
  } from '@db';
  import { presentOperationFailure } from '../failurePresentation';
  import SemanticDirectionBadge from '../components/SemanticDirectionBadge.svelte';
  import SkeletonCard from '../components/SkeletonCard.svelte';
  import {
    createTransfersRouteController,
    type TransfersRouteController,
    type TransfersRouteState,
  } from './transfersRouteController';
  import {
    formatMonthLabel,
    getCurrentMonthAnchorEpochDay,
    resolveSwipeIntent,
    shiftMonthAnchorEpochDay,
    toMonthKey,
  } from './transfersMonthNavigation';
  import {
    readTransfersSortOrder,
    saveTransfersSortOrder,
    sortTransfers,
  } from './transfersSortOrder';
  import {
    readTransfersSummaryPreferences,
    type TransfersSummaryPreferences,
  } from './transfersSummaryPreferences';
  import { filterTransfersByCategoryGroup } from './transfersSummary';

  const SWIPE_DRAG_LOCK_THRESHOLD_PX = 10;
  const SWIPE_DRAG_MAX_OFFSET_PX = 56;

  export let onEditTransfer: (transferId: number, bookingDateEpochDay: number) => void = () => {};
  export let summaryPreferences: TransfersSummaryPreferences = readTransfersSummaryPreferences();
  let suppressTransferClick = false;
  let sortOrder = readTransfersSortOrder();
  let sortToastId: string | null = null;
  let selectedCategoryGroupId: number | null = null;
  let categoryGroupsOpen = false;

  export let syncStateStore: SyncStateStore = appSyncStateStore;
  export let controller: TransfersRouteController = createTransfersRouteController(
    appTransferMonthQueryService,
    appAccountQueryService,
    appCategoryQueryService,
    appCategoryGroupQueryService,
  );

  let monthAnchorEpochDay = getCurrentMonthAnchorEpochDay();
  let swipeStartX: number | null = null;
  let swipeStartY: number | null = null;
  let swipeDragOffsetX = 0;
  let swipeLockedHorizontally = false;
  let state: TransfersRouteState = controller.getState();
  let lastObservedSyncState: SyncState = get(syncStateStore).state;

  $: monthKey = toMonthKey(monthAnchorEpochDay);
  $: monthLabel = formatMonthLabel(monthAnchorEpochDay, $locale);
  $: sortOrderLabel = $_(
    sortOrder === 'newest-first' ? 'transfers.newestFirst' : 'transfers.oldestFirst',
  );
  $: if (
    (state.operation === 'ready' || state.operation === 'empty') &&
    selectedCategoryGroupId !== null &&
    !state.categoryGroups.some((group) => group.categoryGroupId === selectedCategoryGroupId)
  ) {
    selectedCategoryGroupId = null;
  }
  $: selectedCategoryGroup =
    state.categoryGroups.find((group) => group.categoryGroupId === selectedCategoryGroupId) ?? null;
  $: filteredTransfers = filterTransfersByCategoryGroup(
    state.transfers,
    state.categoryGroups,
    selectedCategoryGroupId,
  );
  $: displayedTransfers = sortTransfers(filteredTransfers, sortOrder);
  $: visibleSummaryMetrics =
    state.summary === null
      ? []
      : [
          ...(summaryPreferences.showIncome
            ? [
                {
                  key: 'income',
                  labelKey: 'transfers.summary.income',
                  testId: 'transfers-summary-income',
                  metric: state.summary.income,
                },
              ]
            : []),
          ...(summaryPreferences.showExpenses
            ? [
                {
                  key: 'expenses',
                  labelKey: 'transfers.summary.expenses',
                  testId: 'transfers-summary-expenses',
                  metric: state.summary.expenses,
                },
              ]
            : []),
          ...(summaryPreferences.showBalance
            ? [
                {
                  key: 'balance',
                  labelKey: 'transfers.summary.balance',
                  testId: 'transfers-summary-balance',
                  metric: state.summary.balance,
                },
              ]
            : []),
        ];

  const toggleCategoryGroupFilter = (categoryGroupId: number): void => {
    selectedCategoryGroupId = selectedCategoryGroupId === categoryGroupId ? null : categoryGroupId;
  };

  const toggleSortOrder = (): void => {
    sortOrder = sortOrder === 'oldest-first' ? 'newest-first' : 'oldest-first';
    saveTransfersSortOrder(sortOrder);
    if (sortToastId !== null) appToastStore.remove(sortToastId);
    sortToastId = appToastStore.show(
      get(_)(sortOrder === 'newest-first' ? 'transfers.newestFirst' : 'transfers.oldestFirst'),
      'info',
      2000,
    );
  };

  const loadTransfersForCurrentMonth = (): void => {
    const syncSnapshot = get(syncStateStore);
    void controller.load(
      monthAnchorEpochDay,
      syncSnapshot.state === 'error' ? syncSnapshot.message : null,
    );
  };

  const unsubscribeController = controller.subscribe((nextState) => {
    state = nextState;
  });

  const unsubscribeSyncState = syncStateStore.subscribe((syncSnapshot) => {
    if (syncSnapshot.state === lastObservedSyncState) {
      return;
    }
    lastObservedSyncState = syncSnapshot.state;
    if (syncSnapshot.state === 'synced' || syncSnapshot.state === 'error') {
      loadTransfersForCurrentMonth();
    }
  });

  onMount(() => {
    loadTransfersForCurrentMonth();
  });

  onDestroy(() => {
    unsubscribeController();
    unsubscribeSyncState();
    if (sortToastId !== null) appToastStore.remove(sortToastId);
  });

  const clearSwipeStart = (): void => {
    swipeStartX = null;
    swipeStartY = null;
    swipeDragOffsetX = 0;
    swipeLockedHorizontally = false;
  };
  const shiftMonth = (deltaMonths: number): void => {
    if (deltaMonths === 0) return;
    monthAnchorEpochDay = shiftMonthAnchorEpochDay(monthAnchorEpochDay, deltaMonths);
    loadTransfersForCurrentMonth();
  };
  const handlePreviousMonthClick = (): void => shiftMonth(-1);
  const handleNextMonthClick = (): void => shiftMonth(1);

  const handleTouchStart = (event: TouchEvent): void => {
    if (
      event.target instanceof Element &&
      event.target.closest('button:not(.transfer-card__edit)') !== null
    ) {
      clearSwipeStart();
      return;
    }
    suppressTransferClick = false;
    const touch = event.touches.item(0) ?? event.touches[0];
    if (touch == null) {
      clearSwipeStart();
      return;
    }
    swipeStartX = touch.clientX;
    swipeStartY = touch.clientY;
    swipeDragOffsetX = 0;
    swipeLockedHorizontally = false;
  };

  const handleTouchMove = (event: TouchEvent): void => {
    if (swipeStartX === null || swipeStartY === null) {
      return;
    }
    const touch = event.touches.item(0) ?? event.touches[0];
    if (touch == null) {
      clearSwipeStart();
      return;
    }

    const deltaX = touch.clientX - swipeStartX;
    const deltaY = touch.clientY - swipeStartY;
    const absDeltaX = Math.abs(deltaX);
    const absDeltaY = Math.abs(deltaY);
    if (
      swipeLockedHorizontally ||
      (absDeltaX >= SWIPE_DRAG_LOCK_THRESHOLD_PX && absDeltaX > absDeltaY)
    ) {
      swipeLockedHorizontally = true;
      event.preventDefault();
      swipeDragOffsetX = Math.sign(deltaX) * Math.min(absDeltaX * 0.35, SWIPE_DRAG_MAX_OFFSET_PX);
    }
  };

  const handleTouchEnd = (event: TouchEvent): void => {
    if (swipeStartX === null || swipeStartY === null) {
      clearSwipeStart();
      return;
    }
    const touch = event.changedTouches.item(0) ?? event.changedTouches[0];
    if (touch == null) {
      clearSwipeStart();
      return;
    }
    const swipeIntent = resolveSwipeIntent({
      startX: swipeStartX,
      startY: swipeStartY,
      endX: touch.clientX,
      endY: touch.clientY,
    });
    suppressTransferClick = swipeLockedHorizontally || swipeIntent !== null;
    if (swipeIntent === 'previous') shiftMonth(-1);
    else if (swipeIntent === 'next') shiftMonth(1);
    clearSwipeStart();
  };
</script>

<section
  class="transfers-route"
  data-testid="route-transfers"
  aria-busy={state.operation === 'loading'}
>
  <h2 class="transfers-route__heading">{$_('transfers.title')}</h2>
  <div class="transfers-route__month-navigation" data-testid="transfers-month-navigation">
    <button
      type="button"
      class="app-button app-button--secondary transfers-route__month-button"
      data-testid="transfers-month-previous-button"
      aria-label={$_('transfers.previousMonth')}
      title={$_('transfers.previousMonth')}
      on:click={handlePreviousMonthClick}
      ><span class="transfers-route__month-button-content" aria-hidden="true"
        >{$_('transfers.previousMonthButton')}</span
      ></button
    >
    <p
      class="transfers-route__month-label"
      data-testid="transfers-month-label"
      data-month-key={monthKey}
    >
      <span>{monthLabel}</span>
    </p>
    <button
      type="button"
      class="app-button app-button--secondary transfers-route__month-button"
      data-testid="transfers-month-next-button"
      aria-label={$_('transfers.nextMonth')}
      title={$_('transfers.nextMonth')}
      on:click={handleNextMonthClick}
      ><span class="transfers-route__month-button-content" aria-hidden="true"
        >{$_('transfers.nextMonthButton')}</span
      ></button
    >
  </div>

  {#if state.summary !== null && visibleSummaryMetrics.length > 0}
    <div class="summary-strip" data-testid="transfers-monthly-summary">
      {#each visibleSummaryMetrics as item (item.key)}
        <article
          class={`summary-row summary-row--${item.metric.amountSemantic} ${item.key === 'balance' ? 'summary-row--balance' : ''}`.trim()}
          data-testid={item.testId}
          data-amount-semantic={item.metric.amountSemantic}
          data-amount-cents={item.metric.amountCents}
        >
          <span class="summary-row__label">{$_(item.labelKey)}</span>
          <span class="summary-row__amount" data-testid={`${item.testId}-amount`}>
            {formatAmountDisplay(item.metric.amountCents, item.metric.amountSemantic, $locale)}
          </span>
        </article>
      {/each}
    </div>
  {/if}

  {#if state.categoryGroups.length > 0}
    <details
      class="transfers-category-groups"
      bind:open={categoryGroupsOpen}
      data-testid="transfers-category-groups"
    >
      <summary class="transfers-category-groups__summary">
        <span class="transfers-category-groups__summary-label">
          <svg
            class="transfers-category-groups__chevron"
            viewBox="0 0 12 12"
            width="12"
            height="12"
            aria-hidden="true"
          >
            <path
              d="M4.25 2.5L7.75 6L4.25 9.5"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          <span>{$_('transfers.categoryGroups.heading')}</span>
        </span>
        {#if selectedCategoryGroup !== null}
          <span
            class="transfers-category-groups__active-badge"
            data-testid="transfers-category-groups-active-badge"
          >
            <span class="transfers-category-groups__active-dot" aria-hidden="true"></span>
            {$_('transfers.categoryGroups.filterActive')}
          </span>
        {/if}
      </summary>
      <div
        class="transfers-category-groups__list"
        role="group"
        aria-label={$_('transfers.categoryGroups.heading')}
      >
        {#each state.categoryGroups as group (group.categoryGroupId)}
          <button
            type="button"
            class="transfers-category-groups__item"
            class:is-active={selectedCategoryGroupId === group.categoryGroupId}
            aria-pressed={selectedCategoryGroupId === group.categoryGroupId}
            data-testid={`transfers-category-group-${group.categoryGroupId}`}
            data-amount-semantic={group.amountSemantic}
            data-amount-cents={group.amountCents}
            on:click={() => toggleCategoryGroupFilter(group.categoryGroupId)}
          >
            <span class="transfers-category-groups__name">{group.name}</span>
            <span
              class={`transfers-category-groups__amount transfers-category-groups__amount--${group.amountSemantic}`}
            >
              {formatAmountDisplay(group.amountCents, group.amountSemantic, $locale)}
            </span>
          </button>
        {/each}
      </div>
    </details>
  {/if}

  <div
    class="transfers-route__swipe-surface"
    data-testid="transfers-month-swipe-surface"
    role="group"
    aria-label={$_('transfers.swipeArea')}
    on:touchstart={handleTouchStart}
    on:touchmove|nonpassive={handleTouchMove}
    on:touchend={handleTouchEnd}
    on:touchcancel={clearSwipeStart}
  >
    {#if state.operation !== 'empty'}
      <div class:transfers-route__list-header={state.operation === 'ready'}>
        <p
          class="transfers-route__status"
          class:transfers-route__status--error={state.operation === 'error'}
          data-testid="transfers-route-status"
          aria-live="polite"
          role={state.operation === 'error' ? 'alert' : undefined}
        >
          {#if state.operation === 'loading'}
            {$_('transfers.loading')}
          {:else if state.operation === 'error'}
            {state.error?.messageKey
              ? $_(state.error.messageKey)
              : state.error?.cause
                ? $_(presentOperationFailure(state.error.cause).messageKey)
                : (state.error?.message ?? $_('transfers.errorDefault'))}
          {:else if state.operation === 'ready'}
            {$_('transfers.countFound', { values: { count: displayedTransfers.length } })}
          {/if}
        </p>
        {#if state.operation === 'ready'}
          <button
            type="button"
            class="app-button app-button--secondary transfers-route__sort-button"
            data-testid="transfers-sort-button"
            aria-label={$_('transfers.toggleSortOrder', { values: { order: sortOrderLabel } })}
            title={$_('transfers.toggleSortOrder', { values: { order: sortOrderLabel } })}
            on:click={toggleSortOrder}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M8 20V4m-4 4 4-4 4 4" opacity={sortOrder === 'newest-first' ? 1 : 0.35} />
              <path d="M16 4v16m-4-4 4 4 4-4" opacity={sortOrder === 'oldest-first' ? 1 : 0.35} />
            </svg>
          </button>
        {/if}
      </div>
    {/if}

    <div
      class="transfers-route__drag-track"
      style={`transform: translateX(${swipeDragOffsetX.toFixed(1)}px);`}
    >
      {#if state.operation === 'loading'}
        <div class="transfers-route__loading" data-testid="transfers-route-loading">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      {:else if state.operation === 'empty'}
        <div class="transfers-route__empty" data-testid="transfers-route-empty">
          <p>{$_('transfers.emptyBox')}</p>
        </div>
      {:else if state.operation === 'ready'}
        {#if displayedTransfers.length === 0 && selectedCategoryGroup !== null}
          <div class="transfers-route__empty" data-testid="transfers-group-filter-empty">
            <p>
              {$_('transfers.categoryGroups.emptyForGroup', {
                values: { name: selectedCategoryGroup.name },
              })}
            </p>
            <button
              type="button"
              class="app-button app-button--secondary transfers-category-groups__clear"
              data-testid="transfers-group-filter-clear"
              on:click={() => {
                selectedCategoryGroupId = null;
              }}
            >
              {$_('transfers.categoryGroups.clearFilter')}
            </button>
          </div>
        {:else}
          <ul class="transfers-route__cards" data-testid="transfers-route-cards">
            {#each displayedTransfers as transfer (transfer.transferId)}
              <li class="transfers-route__card-item">
                <article
                  class={`transfer-card transfer-card--${transfer.amountSemantic}`}
                  data-testid={`transfer-card-${transfer.transferId}`}
                  data-transfer-id={transfer.transferId}
                >
                  <button
                    type="button"
                    class="transfer-card__edit"
                    aria-label={$_('editTransfer.open', { values: { name: transfer.name } })}
                    on:click={() => {
                      if (!suppressTransferClick)
                        onEditTransfer(transfer.transferId, transfer.bookingDateEpochDay);
                      suppressTransferClick = false;
                    }}
                  ></button>
                  <SemanticDirectionBadge
                    semantic={transfer.amountSemantic}
                    className="transfer-card__semantic-icon"
                  />
                  <div class="transfer-card__body">
                    <div class="transfer-card__header">
                      <div class="transfer-card__heading">
                        <p class="transfer-card__date">
                          {formatEpochDayToDate(transfer.bookingDateEpochDay, $locale)}
                        </p>
                        <h3 class="transfer-card__name">
                          {#if transfer.buyplace}<span class="transfer-card__buyplace-prefix"
                              >({transfer.buyplace})
                            </span>&nbsp;
                          {/if}{transfer.name}
                        </h3>
                      </div>
                      <span
                        class="transfer-card__amount"
                        data-testid={`transfer-amount-${transfer.transferId}`}
                        >{formatAmountDisplay(
                          transfer.amountCents,
                          transfer.amountSemantic,
                          $locale,
                        )}</span
                      >
                    </div>
                    <div class="transfer-card__details">
                      <div class="transfer-card__accounts">
                        {#if transfer.amountSemantic !== 'positive'}
                          <span class="transfer-card__account transfer-card__account--from">
                            {transfer.fromAccountName}
                          </span>
                        {/if}
                        {#if transfer.amountSemantic === 'neutral'}
                          <span class="transfer-card__account-arrow">→</span>
                        {/if}
                        {#if transfer.amountSemantic !== 'negative'}
                          <span class="transfer-card__account transfer-card__account--to">
                            {transfer.toAccountName}
                          </span>
                        {/if}
                      </div>
                      {#if transfer.categoryNames.length > 0}
                        <ul class="transfer-card__categories">
                          {#each transfer.categoryNames as category, index (index)}
                            <li class="transfer-card__category">
                              <span class="app-badge">{category}</span>
                            </li>
                          {/each}
                        </ul>
                      {/if}
                    </div>
                  </div>
                </article>
              </li>
            {/each}
          </ul>
        {/if}
      {/if}
    </div>
  </div>
</section>

<style>
  .transfer-card__edit {
    position: absolute;
    inset: 0;
    width: 100%;
    border: none;
    border-radius: inherit;
    background: transparent;
    cursor: pointer;
  }
  .transfer-card__edit:focus-visible {
    outline: 2px solid var(--text-primary);
    outline-offset: 2px;
  }

  .transfers-route {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .transfers-route__month-navigation {
    display: grid;
    grid-template-columns: 2.5rem minmax(0, 1fr) 2.5rem;
    gap: 0.5rem;
    align-items: center;
  }

  .transfers-route__heading {
    margin: 0;
  }

  .transfers-route__list-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    min-width: 0;
  }

  .transfers-route__sort-button {
    flex: none;
    width: 2.5rem;
    min-width: 2.5rem;
    min-height: 2.5rem;
    padding: 0;
  }

  .transfers-route__month-button {
    width: 2.5rem;
    min-width: 2.5rem;
    min-height: 2.5rem;
    padding: 0;
    font-size: 1.35rem;
    line-height: 1;
  }

  .transfers-route__month-button-content {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1em;
    height: 1em;
    line-height: 1;
    transform: translateY(-0.04em);
  }

  .transfers-route__month-label {
    margin: 0;
    text-align: center;
    font-size: 1rem;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
  }

  .transfers-route__month-label span {
    display: inline-block;
    min-width: 9rem;
  }

  .transfers-category-groups {
    min-width: 0;
    border-radius: 0.9rem;
    border: 1px solid var(--border);
    background: var(--surface-strong);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
  }

  .transfers-category-groups__summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    min-height: 2.55rem;
    padding: 0.5rem 0.8rem;
    font-size: 0.9rem;
    font-weight: 650;
    list-style: none;
    cursor: pointer;
    overflow-wrap: anywhere;
  }

  .transfers-category-groups__summary::-webkit-details-marker {
    display: none;
  }

  .transfers-category-groups__summary-label {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    min-width: 0;
  }

  .transfers-category-groups__chevron {
    flex: none;
    color: var(--text-secondary);
    transition: transform 0.15s ease;
  }

  .transfers-category-groups[open] .transfers-category-groups__chevron {
    transform: rotate(90deg);
  }

  @media (prefers-reduced-motion: reduce) {
    .transfers-category-groups__chevron {
      transition: none;
    }
  }

  .transfers-category-groups__active-badge {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.15rem 0.5rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--selection-bg) 12%, transparent);
    color: var(--text-primary);
    font-size: 0.75rem;
    font-weight: 650;
    white-space: nowrap;
  }

  .transfers-category-groups__active-dot {
    width: 0.45rem;
    height: 0.45rem;
    border-radius: 999px;
    background: var(--selection-bg);
    flex: none;
  }

  .transfers-category-groups__list {
    display: grid;
    gap: 0.35rem;
    padding: 0 0.65rem 0.65rem;
    min-width: 0;
  }

  .transfers-category-groups__item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    width: 100%;
    min-width: 0;
    min-height: 2.45rem;
    padding: 0.45rem 0.7rem;
    border: 1px solid var(--border);
    border-radius: 0.65rem;
    background: var(--surface);
    color: var(--text-primary);
    font: inherit;
    font-size: 0.9rem;
    text-align: left;
    cursor: pointer;
    transition:
      border-color 0.15s ease,
      background-color 0.15s ease,
      color 0.15s ease;
  }

  .transfers-category-groups__item.is-active {
    border-color: var(--selection-bg);
    background: var(--selection-bg);
    color: var(--selection-fg);
  }

  .transfers-category-groups__item:focus-visible {
    outline: 2px solid var(--selection-bg);
    outline-offset: 2px;
  }

  .transfers-category-groups__name {
    font-weight: 550;
    overflow-wrap: anywhere;
    min-width: 0;
  }

  .transfers-category-groups__item.is-active .transfers-category-groups__name {
    font-weight: 700;
  }

  .transfers-category-groups__amount {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    flex: none;
  }

  .transfers-category-groups__amount--positive {
    color: var(--amount-positive);
  }

  .transfers-category-groups__amount--negative {
    color: var(--amount-negative);
  }

  .transfers-category-groups__amount--neutral {
    color: var(--text-secondary);
  }

  .transfers-category-groups__item.is-active .transfers-category-groups__amount--positive {
    color: var(--selection-positive);
  }

  .transfers-category-groups__item.is-active .transfers-category-groups__amount--negative {
    color: var(--selection-negative);
  }

  .transfers-category-groups__item.is-active .transfers-category-groups__amount--neutral {
    color: var(--selection-neutral);
  }

  .transfers-category-groups__clear {
    justify-self: start;
  }

  .transfers-route__swipe-surface {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    touch-action: pan-y;
  }

  .transfers-route__status {
    margin: 0;
    color: var(--text-secondary);
    min-height: 1.5rem;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .transfers-route__list-header .transfers-route__status {
    min-height: 0;
  }

  .transfers-route__status--error {
    padding: 1rem;
    border-radius: var(--radius-md);
    color: color-mix(in srgb, var(--negative) 72%, var(--text-primary));
    background: color-mix(in srgb, var(--negative) 14%, var(--surface-strong));
  }

  .transfers-route__drag-track {
    will-change: transform;
  }

  .transfers-route__loading,
  .transfers-route__empty {
    display: grid;
    gap: 0.75rem;
  }

  .transfers-route__empty {
    padding: 1rem;
    border-radius: var(--radius-lg);
    background: var(--surface-strong);
    box-shadow: var(--shadow-sm);
  }

  .transfers-route__empty p {
    margin: 0;
    color: var(--text-secondary);
  }

  .transfers-route__cards {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 0.35rem;
  }

  .transfers-route__card-item {
    margin: 0;
  }

  .transfer-card {
    position: relative;
    --transfer-card-row-gap: 0.25rem;
    display: flex;
    align-items: flex-start;
    gap: 0.65rem;
    padding: 0.4rem 0.75rem;
    border-radius: 0.9rem;
    border: 1px solid var(--border);
    background: var(--surface-strong);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
  }

  .transfer-card :global(.transfer-card__semantic-icon) {
    margin-top: 0.1rem;
  }

  .transfer-card__body {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--transfer-card-row-gap);
  }

  .transfer-card__header {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.8rem;
    align-items: start;
    min-width: 0;
  }

  .transfer-card__date {
    margin: 0;
    font-size: 0.7rem;
    line-height: 1.25;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.02em;
  }

  .transfer-card__heading {
    display: flex;
    flex-direction: column;
    gap: var(--transfer-card-row-gap);
    min-width: 0;
  }

  .transfer-card__name {
    margin: 0;
    font-size: 1rem;
    line-height: 1.25;
    overflow-wrap: anywhere;
    min-width: 0;
  }

  .transfer-card__buyplace-prefix {
    font-weight: 600;
  }

  .transfer-card__amount {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    text-align: right;
    color: var(--text-primary);
    justify-self: end;
    line-height: 1.15;
  }

  .transfer-card--positive .transfer-card__amount {
    color: var(--amount-positive);
  }
  .transfer-card--negative .transfer-card__amount {
    color: var(--amount-negative);
  }
  .transfer-card--neutral .transfer-card__amount {
    color: var(--text-secondary);
  }

  .transfer-card__details {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--transfer-card-row-gap) 0.35rem;
    flex-wrap: wrap;
    min-width: 0;
  }

  .transfer-card__accounts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--transfer-card-row-gap) 0.4rem;
    font-size: 0.85rem;
    line-height: 1.25;
    color: var(--text-secondary);
    min-width: 0;
    flex: 0 1 auto;
  }

  .transfer-card__account {
    font-weight: 500;
    overflow-wrap: anywhere;
    min-width: 0;
  }

  .transfer-card__account-arrow {
    opacity: 0.8;
  }

  .transfer-card__categories {
    list-style: none;
    padding: 0;
    margin: 0;
    margin-left: auto;
    display: flex;
    flex-wrap: wrap;
    gap: var(--transfer-card-row-gap) 0.3rem;
    justify-content: flex-end;
    min-width: 0;
  }

  .transfer-card__category {
    display: flex;
    margin: 0;
  }

  .app-badge {
    display: inline-block;
    padding: 0.06rem 0.45rem;
    font-size: 0.75rem;
    line-height: 1.2;
    border-radius: 999px;
    background: color-mix(in srgb, var(--text-secondary) 15%, transparent);
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }

  @media (max-width: 380px) {
    .transfer-card__header {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--transfer-card-row-gap);
    }

    .transfer-card__amount {
      justify-self: start;
      text-align: left;
    }
  }
</style>
