<!-- New navigation item: tap navigates; long press, context menu or its small button open quick entry. -->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import { _ } from 'svelte-i18n';
  import {
    DICTATE_TRANSFER_HASH,
    NEW_TRANSFER_HASH,
    RECEIPT_SCAN_HASH,
  } from '../../pwaEntryPoints';
  import { toTemplateHash } from '../addRouteRequest';
  import type { ManualTransferTemplate } from '../manualTransferTemplateStore';
  import ActionIcon from './ActionIcon.svelte';
  import NewEntryMenu from './NewEntryMenu.svelte';

  let {
    isActive,
    iconUrl,
    templates,
    canOpenCamera,
    onCameraOpened,
    onReceiptCaptured,
  }: {
    isActive: boolean;
    iconUrl: string;
    templates: readonly ManualTransferTemplate[];
    canOpenCamera: () => boolean;
    onCameraOpened: () => void;
    onReceiptCaptured: (file: File) => void;
  } = $props();

  const LONG_PRESS_MS = 500;
  const LONG_PRESS_MOVE_TOLERANCE_PX = 10;
  let itemElement = $state<HTMLDivElement | null>(null);
  let cameraInputElement = $state<HTMLInputElement | null>(null);
  let menuIsOpen = $state(false);
  let menuFocusesFirstItem = $state(false);
  let longPress: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;
  let releaseClickIsPending = false;

  const openMenu = (focusesFirstItem = false): void => {
    menuFocusesFirstItem = focusesFirstItem;
    menuIsOpen = true;
  };

  const cancelLongPress = (): void => {
    if (longPress !== null) clearTimeout(longPress.timer);
    longPress = null;
  };

  const startLongPress = (event: PointerEvent): void => {
    cancelLongPress();
    releaseClickIsPending = false;
    if (!event.isPrimary || event.button !== 0) return;
    longPress = {
      x: event.clientX,
      y: event.clientY,
      timer: setTimeout(() => {
        longPress = null;
        releaseClickIsPending = true;
        openMenu();
      }, LONG_PRESS_MS),
    };
  };

  const trackLongPress = (event: PointerEvent): void => {
    if (
      longPress !== null &&
      Math.hypot(event.clientX - longPress.x, event.clientY - longPress.y) >
        LONG_PRESS_MOVE_TOLERANCE_PX
    ) {
      cancelLongPress();
    }
  };

  const handleContextMenu = (event: Event): void => {
    // Android reports its own long press here; iOS relies on the pointer timer instead.
    event.preventDefault();
    cancelLongPress();
    openMenu();
  };

  const handleLinkClick = (event: MouseEvent): void => {
    if (!releaseClickIsPending) return;
    releaseClickIsPending = false;
    event.preventDefault();
  };

  const navigate = (hash: string): void => {
    window.location.hash = hash;
  };

  const scanReceipt = (): void => {
    if (canOpenCamera()) {
      onCameraOpened();
      cameraInputElement?.click();
    }
    navigate(RECEIPT_SCAN_HASH);
  };

  const handleCapture = (event: Event): void => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.item(0) ?? null;
    input.value = '';
    if (file !== null) onReceiptCaptured(file);
  };

  onDestroy(cancelLongPress);
</script>

<div class="new-entry-nav" bind:this={itemElement}>
  <a
    class="app-nav__item new-entry-nav__link"
    class:is-active={isActive}
    href="#/add"
    draggable="false"
    aria-current={isActive ? 'page' : undefined}
    onpointerdown={startLongPress}
    onpointermove={trackLongPress}
    onpointerup={cancelLongPress}
    onpointercancel={cancelLongPress}
    onpointerleave={cancelLongPress}
    oncontextmenu={handleContextMenu}
    onclick={handleLinkClick}
  >
    <img
      class="app-nav__icon"
      src={iconUrl}
      alt=""
      aria-hidden="true"
      draggable="false"
      width="28"
      height="28"
      data-testid="app-nav-icon-add"
    />
    <span class="app-nav__label">{$_('nav.add')}</span>
  </a>
  <button
    type="button"
    class="new-entry-nav__menu-button"
    data-testid="new-entry-menu-button"
    aria-label={$_('newEntryMenu.open')}
    aria-haspopup="menu"
    aria-expanded={menuIsOpen}
    aria-controls="new-entry-menu"
    onclick={(event) => openMenu(event.detail === 0)}
  >
    <span class="new-entry-nav__menu-badge"><ActionIcon name="chevron-up" size={14} /></span>
  </button>
  <input
    bind:this={cameraInputElement}
    data-testid="new-entry-camera-input"
    type="file"
    accept="image/*"
    capture="environment"
    hidden
    onchange={handleCapture}
  />
</div>

<NewEntryMenu
  bind:isOpen={menuIsOpen}
  focusesFirstItem={menuFocusesFirstItem}
  anchorElement={itemElement}
  {templates}
  onNewTransfer={() => navigate(NEW_TRANSFER_HASH)}
  onDictate={() => navigate(DICTATE_TRANSFER_HASH)}
  onScanReceipt={scanReceipt}
  onSelectTemplate={(templateId) => navigate(toTemplateHash(templateId))}
/>

<style>
  .new-entry-nav {
    position: relative;
    display: grid;
    min-width: 0;
  }

  .new-entry-nav__link {
    /* Keep the long press for quick entry instead of the native link preview. */
    -webkit-touch-callout: none;
    user-select: none;
    -webkit-user-select: none;
    touch-action: manipulation;
  }

  .new-entry-nav__menu-button {
    position: absolute;
    /* Attached to the icon's corner; the item's center must keep opening New on 320px screens. */
    top: -0.5rem;
    left: calc(50% + 0.4rem);
    display: inline-flex;
    align-items: flex-start;
    width: min(2.25rem, 50% - 0.15rem);
    height: 2.25rem;
    padding: 0.6rem 0 0;
    border: none;
    background: transparent;
    cursor: pointer;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
  }

  .new-entry-nav__menu-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.25rem;
    height: 1.25rem;
    border: 1px solid color-mix(in srgb, var(--accent) 35%, var(--border));
    border-radius: var(--radius-pill);
    color: var(--accent);
    background: var(--surface-strong);
    box-shadow: var(--shadow-sm);
    transition: transform 0.2s cubic-bezier(0.4, 0, 0.2, 1);
  }

  .new-entry-nav__menu-button:active .new-entry-nav__menu-badge {
    transform: scale(0.9);
  }

  .new-entry-nav__menu-button:focus-visible {
    outline: none;
  }

  .new-entry-nav__menu-button:focus-visible .new-entry-nav__menu-badge {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
</style>
