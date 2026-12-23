<!-- Renders visible non-primary account balances from the local SQLite database. -->
<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { appAccountQueryService } from '@db';
  import {
    appSyncStateStore,
    type SyncState,
    type SyncStateStore,
    formatAmountDisplay,
  } from '@shared';
  import { _, locale } from 'svelte-i18n';

  import { presentOperationFailure } from '../failurePresentation';
  import SkeletonCard from '../components/SkeletonCard.svelte';
  import {
    createAccountsRouteController,
    type AccountsRouteController,
    type AccountsRouteState,
  } from './accountsRouteController';

  export let syncStateStore: SyncStateStore = appSyncStateStore;
  export let controller: AccountsRouteController =
    createAccountsRouteController(appAccountQueryService);

  let state: AccountsRouteState = controller.getState();
  let lastObservedSyncState: SyncState = get(syncStateStore).state;

  const loadForSyncState = (): void => {
    const syncSnapshot = get(syncStateStore);
    void controller.load(syncSnapshot.state === 'error' ? syncSnapshot.message : null);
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
      loadForSyncState();
    }
  });

  onMount(() => {
    loadForSyncState();
  });

  onDestroy(() => {
    unsubscribeController();
    unsubscribeSyncState();
  });
</script>

<section
  class="accounts-route"
  data-testid="route-accounts"
  aria-busy={state.operation === 'loading'}
>
  <h2>{$_('accounts.title')}</h2>

  {#if state.operation === 'loading' || state.operation === 'error'}
    <p
      class="accounts-route__status"
      class:accounts-route__status--error={state.operation === 'error'}
      data-testid="accounts-route-status"
      aria-live="polite"
      role={state.operation === 'error' ? 'alert' : undefined}
    >
      {#if state.operation === 'loading'}
        {$_('accounts.loading')}
      {:else if state.operation === 'error'}
        {state.error?.messageKey
          ? $_(state.error.messageKey)
          : state.error?.cause
            ? $_(presentOperationFailure(state.error.cause).messageKey)
            : (state.error?.message ?? $_('accounts.errorDefault'))}
      {/if}
    </p>
  {/if}

  {#if state.operation === 'loading'}
    <div class="accounts-route__loading" data-testid="accounts-route-loading">
      <SkeletonCard />
      <SkeletonCard />
    </div>
  {:else if state.operation === 'empty'}
    <div class="accounts-route__empty" data-testid="accounts-route-empty">
      <p>
        {$_('accounts.emptyState')}
      </p>
    </div>
  {:else if state.operation === 'ready'}
    {#if state.totalBalance !== null}
      <article
        class={`accounts-total-hero accounts-total-hero--${state.totalBalance.amountSemantic}`}
        data-testid="accounts-total-balance"
        data-amount-semantic={state.totalBalance.amountSemantic}
        data-amount-cents={state.totalBalance.amountCents}
      >
        <span class="accounts-total-hero__label">{$_('accounts.totalBalance')}</span>
        <span class="accounts-total-hero__amount" data-testid="accounts-total-balance-amount">
          {formatAmountDisplay(
            state.totalBalance.amountCents,
            state.totalBalance.amountSemantic,
            $locale,
          )}
        </span>
      </article>
    {/if}
    <ul class="accounts-route__cards" data-testid="accounts-route-cards">
      {#each state.accounts as account (account.accountId)}
        <li class="accounts-route__card-item">
          <article
            class={`account-card account-card--${account.amountSemantic}`}
            data-testid={`account-card-${account.accountId}`}
            data-account-id={account.accountId}
            data-account-semantic={account.amountSemantic}
          >
            <div class="account-card__header">
              <h3 class="account-card__name">{account.name}</h3>
              <span
                class="account-card__amount"
                data-testid={`account-amount-${account.amountSemantic}-${account.accountId}`}
                data-amount-semantic={account.amountSemantic}
                data-account-id={account.accountId}
                data-amount-cents={account.amountCents}
              >
                {formatAmountDisplay(account.amountCents, account.amountSemantic, $locale)}
              </span>
            </div>
          </article>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .accounts-route {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
  }

  .accounts-route__status,
  .accounts-route__empty p {
    margin: 0;
    color: var(--text-secondary);
  }

  .accounts-route__status {
    min-height: 1.5rem;
  }

  .accounts-route__status--error {
    padding: 1rem;
    border-radius: var(--radius-md);
    color: color-mix(in srgb, var(--negative) 72%, var(--text-primary));
    background: color-mix(in srgb, var(--negative) 14%, var(--surface-strong));
  }

  .accounts-route__loading,
  .accounts-route__empty {
    display: grid;
    gap: 0.75rem;
  }

  .accounts-route__empty {
    padding: 1rem;
    border-radius: var(--radius-lg);
    background: var(--surface-strong);
    box-shadow: var(--shadow-sm);
  }

  .accounts-route__cards {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 0.45rem;
  }

  .accounts-route__card-item {
    margin: 0;
  }

  .account-card {
    display: grid;
    gap: 0.25rem;
    padding: 0.65rem 0.8rem;
    border-radius: 0.9rem;
    border: 1px solid var(--border);
    background: var(--surface-strong);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
  }

  .account-card__header {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.75rem;
    align-items: center;
    min-width: 0;
  }

  .account-card__name {
    margin: 0;
    font-size: 1rem;
    line-height: 1.2;
    overflow-wrap: anywhere;
    min-width: 0;
  }

  .account-card__amount {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    text-align: right;
    color: var(--text-primary);
    justify-self: end;
  }

  .account-card--positive .account-card__amount {
    color: var(--amount-positive);
  }

  .account-card--negative .account-card__amount {
    color: var(--amount-negative);
  }

  .account-card--neutral .account-card__amount {
    color: var(--text-secondary);
  }

  @media (max-width: 380px) {
    .account-card__header {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.35rem;
    }

    .account-card__amount {
      justify-self: start;
      text-align: left;
    }
  }
</style>
