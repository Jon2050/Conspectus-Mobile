<!-- Quick-entry menu anchored to the New navigation item; the shell decides what each choice does. -->
<script lang="ts">
  import { _ } from 'svelte-i18n';
  import { formatAmountInputDigits } from '../../transfers/addTransferAmountInput';
  import type { ManualTransferTemplate } from '../manualTransferTemplateStore';
  import ActionIcon from './ActionIcon.svelte';

  let {
    isOpen = $bindable(false),
    focusesFirstItem,
    anchorElement,
    templates,
    onNewTransfer,
    onDictate,
    onScanReceipt,
    onSelectTemplate,
  }: {
    isOpen?: boolean;
    /** Keyboard opening starts on the first item; touch opening shows no focus ring. */
    focusesFirstItem: boolean;
    anchorElement: HTMLElement | null;
    templates: readonly ManualTransferTemplate[];
    onNewTransfer: () => void;
    onDictate: () => void;
    onScanReceipt: () => void;
    onSelectTemplate: (templateId: string) => void;
  } = $props();

  const ANCHOR_GAP_PX = 10;
  let dialogElement = $state<HTMLDialogElement | null>(null);
  let listElement = $state<HTMLDivElement | null>(null);
  let bottomOffset = $state(0);
  let anchorCenter = $state(0);

  const listItems = (): HTMLElement[] =>
    Array.from(dialogElement?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

  const updatePosition = (): void => {
    if (anchorElement === null) return;
    const anchor = anchorElement.getBoundingClientRect();
    bottomOffset = document.documentElement.clientHeight - anchor.top + ANCHOR_GAP_PX;
    anchorCenter = anchor.left + anchor.width / 2;
  };

  const close = (): void => {
    isOpen = false;
  };

  const select = (action: () => void): void => {
    // The action runs inside the tap: iOS opens the camera only synchronously from a user gesture.
    action();
    close();
  };

  const handleKeydown = (event: KeyboardEvent): void => {
    const items = listItems();
    const current = items.indexOf(document.activeElement as HTMLElement);
    const targets: Record<string, number> = {
      ArrowDown: (current + 1) % items.length,
      ArrowUp: (Math.max(current, 0) - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    };
    const target = targets[event.key];
    if (event.key === 'Tab') {
      event.preventDefault();
      close();
    } else if (target !== undefined) {
      event.preventDefault();
      items[target]?.focus();
    }
  };

  const describe = (template: ManualTransferTemplate): string =>
    [
      template.buyplace,
      template.amountCents === null ? '' : formatAmountInputDigits(`${template.amountCents}`),
    ]
      .filter((detail) => detail.length > 0)
      .join(' · ');

  $effect(() => {
    if (dialogElement === null) return;
    if (isOpen && !dialogElement.open) {
      updatePosition();
      dialogElement.showModal();
      (focusesFirstItem ? listItems()[0] : listElement)?.focus({ preventScroll: true });
    } else if (!isOpen && dialogElement.open) {
      dialogElement.close();
    }
  });
</script>

<svelte:window onresize={isOpen ? updatePosition : undefined} />

<dialog
  bind:this={dialogElement}
  id="new-entry-menu"
  class="new-entry-menu"
  data-testid="new-entry-menu"
  aria-label={$_('newEntryMenu.label')}
  style:--menu-bottom={`${bottomOffset}px`}
  style:--menu-anchor={`${anchorCenter}px`}
  oncancel={(event) => {
    event.preventDefault();
    close();
  }}
  onclose={() => {
    // The event arrives late; ignore it when the menu has already been reopened.
    if (!dialogElement?.open) close();
  }}
  onclick={(event) => {
    if (event.target === dialogElement) close();
  }}
>
  <div
    bind:this={listElement}
    class="new-entry-menu__list"
    role="menu"
    tabindex="-1"
    aria-label={$_('newEntryMenu.label')}
    onkeydown={handleKeydown}
  >
    <button
      type="button"
      role="menuitem"
      class="new-entry-menu__item"
      data-testid="new-entry-transfer"
      onclick={() => select(onNewTransfer)}
    >
      <span class="new-entry-menu__icon"><ActionIcon name="plus" /></span>
      <span class="new-entry-menu__name">{$_('newEntryMenu.newTransfer')}</span>
    </button>
    <button
      type="button"
      role="menuitem"
      class="new-entry-menu__item"
      data-testid="new-entry-dictate"
      onclick={() => select(onDictate)}
    >
      <span class="new-entry-menu__icon"><ActionIcon name="microphone" /></span>
      <span class="new-entry-menu__name">{$_('newEntryMenu.dictate')}</span>
    </button>
    <button
      type="button"
      role="menuitem"
      class="new-entry-menu__item"
      data-testid="new-entry-receipt"
      onclick={() => select(onScanReceipt)}
    >
      <span class="new-entry-menu__icon"><ActionIcon name="camera" /></span>
      <span class="new-entry-menu__name">{$_('newEntryMenu.scanReceipt')}</span>
    </button>
    {#if templates.length > 0}
      <div role="group" class="new-entry-menu__group" aria-labelledby="new-entry-templates">
        <p id="new-entry-templates" class="new-entry-menu__heading">
          {$_('newEntryMenu.templates')}
        </p>
        {#each templates as template (template.id)}
          {@const detail = describe(template)}
          <button
            type="button"
            role="menuitem"
            class="new-entry-menu__item"
            data-testid="new-entry-template"
            onclick={() => select(() => onSelectTemplate(template.id))}
          >
            <span class="new-entry-menu__icon new-entry-menu__icon--template">
              <ActionIcon name="template" />
            </span>
            <span class="new-entry-menu__text">
              <span class="new-entry-menu__name">{template.name}</span>
              {#if detail.length > 0}<span class="new-entry-menu__detail">{detail}</span>{/if}
            </span>
          </button>
        {/each}
      </div>
    {/if}
  </div>
</dialog>

<style>
  .new-entry-menu {
    --menu-width: min(18rem, calc(100vw - 2rem));
    position: fixed;
    inset: auto auto var(--menu-bottom) auto;
    left: clamp(
      1rem,
      calc(var(--menu-anchor) - var(--menu-width) / 2),
      calc(100vw - 1rem - var(--menu-width))
    );
    width: var(--menu-width);
    max-width: none;
    max-height: min(28rem, calc(100dvh - var(--menu-bottom) - 2rem));
    margin: 0;
    padding: 0;
    border: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
    border-radius: var(--radius-lg);
    color: var(--text-primary);
    background: var(--surface-strong);
    box-shadow: var(--shadow-lg);
    overflow-y: auto;
    overscroll-behavior: contain;
    transform-origin: bottom center;
  }

  .new-entry-menu[open] {
    animation: new-entry-menu-in 0.16s cubic-bezier(0.2, 0.8, 0.2, 1);
  }

  .new-entry-menu::backdrop {
    background: color-mix(in srgb, black 40%, transparent);
    backdrop-filter: blur(2px);
    -webkit-backdrop-filter: blur(2px);
  }

  @keyframes new-entry-menu-in {
    from {
      opacity: 0;
      transform: translateY(0.5rem) scale(0.96);
    }
  }

  .new-entry-menu__list {
    padding: 0.5rem;
    outline: none;
  }

  .new-entry-menu__item {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
    min-height: 3.25rem;
    padding: 0.45rem 0.6rem;
    border: none;
    border-radius: var(--radius-md);
    color: inherit;
    background: transparent;
    font: inherit;
    text-align: left;
    cursor: pointer;
    touch-action: manipulation;
    -webkit-touch-callout: none;
    user-select: none;
    -webkit-user-select: none;
  }

  .new-entry-menu__item:active,
  .new-entry-menu__item:focus-visible {
    background: color-mix(in srgb, var(--accent-soft) 45%, transparent);
  }

  .new-entry-menu__item:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }

  @media (hover: hover) and (pointer: fine) {
    .new-entry-menu__item:hover {
      background: color-mix(in srgb, var(--accent-soft) 45%, transparent);
    }
  }

  .new-entry-menu__icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.25rem;
    height: 2.25rem;
    flex: none;
    border-radius: 0.7rem;
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }

  .new-entry-menu__icon--template {
    color: var(--text-secondary);
    background: color-mix(in srgb, var(--text-secondary) 14%, transparent);
  }

  .new-entry-menu__text {
    display: grid;
    min-width: 0;
  }

  .new-entry-menu__name {
    font-weight: 600;
    line-height: 1.3;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .new-entry-menu__detail {
    font-size: 0.8rem;
    line-height: 1.3;
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .new-entry-menu__group {
    margin-top: 0.4rem;
    padding-top: 0.4rem;
    border-top: 1px solid var(--border);
  }

  .new-entry-menu__heading {
    margin: 0;
    padding: 0.2rem 0.6rem;
    font-size: 0.75rem;
    font-weight: 650;
    color: var(--text-secondary);
  }
</style>
