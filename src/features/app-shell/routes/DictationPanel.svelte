<!-- Records or accepts one spoken sentence; the route receives the derived form fields. -->
<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { _ } from 'svelte-i18n';
  import {
    createDictationController,
    dictationRecordingIsSupported,
    MAX_DICTATION_TEXT_LENGTH,
    type DictationState,
  } from '../../dictation';
  import type { ReadyDictationConfiguration } from '../../receipt';
  import type { AddTransferFormFields } from '../../transfers/addTransferFormState';
  import type { AddTransferOptionsState } from '../../transfers/transferOptions';
  import ActionIcon from '../components/ActionIcon.svelte';

  let {
    resolveConfiguration,
    optionsState,
    isOffline,
    initialText = '',
    onFilled,
  }: {
    resolveConfiguration: () => ReadyDictationConfiguration | null;
    optionsState: AddTransferOptionsState;
    isOffline: boolean;
    /** Earlier text to correct; without it the recording starts immediately. */
    initialText?: string;
    onFilled: (fields: AddTransferFormFields, text: string) => void;
  } = $props();

  const MAX_RECORDING_SECONDS = 60;
  const LEVEL_BAR_COUNT = 27;
  const LEVEL_INTERVAL_MS = 70;

  const configuration = $derived(resolveConfiguration());
  const recordingIsSupported = dictationRecordingIsSupported();
  const canRecord = $derived(recordingIsSupported && configuration?.transcriptionModelId != null);
  const controller = createDictationController({
    resolveConfiguration: () => resolveConfiguration(),
    resolveOptions: () => optionsState,
    onFilled: (fields, text) => onFilled(fields, text),
  });
  let dictation = $state.raw<DictationState>(controller.getState());
  let levels = $state<number[]>(Array(LEVEL_BAR_COUNT).fill(0));
  let recordedMs = $state(0);
  const unsubscribe = controller.subscribe((next) => {
    dictation = next;
  });

  const isRecording = $derived(dictation.phase === 'recording');
  const isBusy = $derived(['starting', 'transcribing', 'filling'].includes(dictation.phase));
  const recordedTime = $derived(
    `${Math.floor(recordedMs / 60_000)}:${String(Math.floor(recordedMs / 1000) % 60).padStart(2, '0')}`,
  );
  const setupNotice = $derived(
    configuration === null
      ? 'configurationMissing'
      : !recordingIsSupported
        ? 'recordingUnsupported'
        : configuration.transcriptionModelId === null
          ? 'speechModelMissing'
          : null,
  );

  const toggleRecording = (): void => {
    void (isRecording ? controller.finishRecording() : controller.startRecording());
  };

  // A hidden page must not keep listening.
  const handleVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden' && (isRecording || dictation.phase === 'starting')) {
      controller.cancel();
    }
  };

  $effect(() => {
    if (!isRecording) return;
    const startedAt = performance.now();
    recordedMs = 0;
    levels = Array(LEVEL_BAR_COUNT).fill(0);
    const timer = setInterval(() => {
      recordedMs = performance.now() - startedAt;
      levels = [...levels.slice(1), controller.readLevel()];
      if (recordedMs >= MAX_RECORDING_SECONDS * 1000) void controller.finishRecording();
    }, LEVEL_INTERVAL_MS);
    return () => clearInterval(timer);
  });

  onMount(() => {
    if (initialText !== '') controller.setText(initialText);
    else if (canRecord && !isOffline) void controller.startRecording();
  });

  onDestroy(() => {
    unsubscribe();
    controller.cancel();
  });
</script>

<svelte:document onvisibilitychange={handleVisibilityChange} />

<section class="dictation" data-testid="dictation-panel" data-phase={dictation.phase}>
  {#if setupNotice !== null}
    <p class="add-transfer-form__notice" data-testid="dictation-setup-notice">
      {$_(`addTransfer.dictation.setup.${setupNotice}`)}
      {#if setupNotice !== 'recordingUnsupported'}
        <a href="#/settings">{$_('addTransfer.dictation.setup.openSettings')}</a>
      {/if}
    </p>
  {/if}

  {#if canRecord}
    <div class="dictation__recorder">
      <button
        type="button"
        class="dictation__microphone"
        class:dictation__microphone--recording={isRecording}
        class:dictation__microphone--busy={isBusy}
        style:--level={isRecording ? levels.at(-1) : 0}
        data-testid="dictation-microphone"
        aria-label={$_(`addTransfer.dictation.${isRecording ? 'stop' : 'start'}`)}
        disabled={isBusy || isOffline}
        onclick={toggleRecording}
      >
        <ActionIcon name={isRecording ? 'stop' : 'microphone'} size={36} />
      </button>
      <div class="dictation__status">
        <p role="status" data-testid="dictation-status">
          {$_(`addTransfer.dictation.phase.${dictation.phase}`)}
        </p>
        {#if isRecording}
          <div class="dictation__levels" aria-hidden="true">
            {#each levels as level, index (index)}
              <span style:--level={level}></span>
            {/each}
            <time>{recordedTime}</time>
          </div>
        {:else}
          <p class="dictation__example">{$_('addTransfer.dictation.example')}</p>
        {/if}
      </div>
    </div>
  {/if}

  {#if isOffline}
    <p class="add-transfer-form__error" role="alert">{$_('addTransfer.dictation.offline')}</p>
  {:else if dictation.errorCode !== null}
    <p class="add-transfer-form__error" role="alert" data-testid="dictation-error">
      {$_(`addTransfer.dictation.errors.${dictation.errorCode}`)}
    </p>
  {/if}

  <div class="add-transfer-form__field">
    <label class="add-transfer-form__label" for="dictation-text">
      {$_(`addTransfer.dictation.${canRecord ? 'typeInstead' : 'type'}`)}
    </label>
    <textarea
      id="dictation-text"
      class="app-input dictation__text"
      data-testid="dictation-text"
      rows="3"
      maxlength={MAX_DICTATION_TEXT_LENGTH}
      placeholder={$_('addTransfer.dictation.placeholder')}
      value={dictation.text}
      disabled={isBusy || isRecording || configuration === null}
      oninput={(event) => controller.setText(event.currentTarget.value)}
    ></textarea>
  </div>
  <button
    type="button"
    class="app-button"
    class:app-button--primary={!isRecording}
    class:app-button--secondary={isRecording}
    data-testid="dictation-fill"
    disabled={isBusy ||
      isRecording ||
      isOffline ||
      configuration === null ||
      dictation.text.trim() === ''}
    onclick={() => void controller.fill()}
  >
    {$_('addTransfer.dictation.fill')}
  </button>
</section>

<style>
  .dictation {
    display: grid;
    gap: 0.9rem;
  }

  .dictation__recorder {
    display: grid;
    justify-items: center;
    gap: 1.35rem;
    padding: 1.25rem 0 0.4rem;
  }

  .dictation__microphone {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 5.5rem;
    height: 5.5rem;
    padding: 0;
    border: none;
    border-radius: var(--radius-pill);
    color: #ffffff;
    background: var(--accent);
    box-shadow:
      0 0 0 calc(0.4rem + var(--level) * 0.75rem) color-mix(in srgb, var(--accent) 16%, transparent),
      var(--shadow-sm);
    cursor: pointer;
    touch-action: manipulation;
    transition:
      box-shadow 0.12s ease-out,
      background-color 0.2s ease;
    -webkit-tap-highlight-color: transparent;
  }

  .dictation__microphone--recording :global(svg) {
    fill: currentColor;
  }

  .dictation__microphone--recording {
    background: var(--error);
    box-shadow:
      0 0 0 calc(0.4rem + var(--level) * 0.75rem) color-mix(in srgb, var(--error) 18%, transparent),
      var(--shadow-sm);
  }

  .dictation__microphone:focus-visible {
    outline: 3px solid var(--text-primary);
    outline-offset: 3px;
  }

  .dictation__microphone:disabled {
    cursor: default;
  }

  .dictation__microphone:disabled:not(.dictation__microphone--busy) {
    opacity: 0.45;
  }

  .dictation__microphone--busy::after {
    content: '';
    position: absolute;
    inset: -0.45rem;
    border: 3px solid transparent;
    border-top-color: var(--accent);
    border-radius: inherit;
    animation: dictation-spin 0.9s linear infinite;
  }

  @keyframes dictation-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .dictation__status {
    display: grid;
    justify-items: center;
    align-content: start;
    gap: 0.35rem;
    min-height: 3.6rem;
    text-align: center;
  }

  .dictation__status p {
    margin: 0;
    font-weight: 650;
  }

  .dictation__status .dictation__example {
    max-width: 19rem;
    color: var(--text-secondary);
    font-size: 0.88rem;
    font-weight: 400;
    line-height: 1.4;
  }

  .dictation__levels {
    display: flex;
    align-items: center;
    gap: 3px;
    height: 2rem;
  }

  .dictation__levels span {
    width: 3px;
    height: calc(4px + var(--level) * 1.75rem);
    border-radius: var(--radius-pill);
    background: var(--error);
  }

  .dictation__levels time {
    margin-left: 0.6rem;
    color: var(--text-secondary);
    font-size: 0.88rem;
    font-variant-numeric: tabular-nums;
  }

  .dictation__text {
    min-height: 5.25rem;
    line-height: 1.45;
    resize: none;
  }

  .add-transfer-form__notice a {
    color: var(--accent);
    font-weight: 650;
  }

  @media (prefers-reduced-motion: reduce) {
    .dictation__microphone {
      transition: none;
    }

    .dictation__microphone--busy::after {
      animation-duration: 2.4s;
    }
  }
</style>
