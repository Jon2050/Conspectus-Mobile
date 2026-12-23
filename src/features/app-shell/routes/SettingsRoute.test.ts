// Guards the SettingsRoute theme contract for destructive/error surfaces in light and dark mode.
import { describe, expect, it } from 'vitest';
import routeSource from './SettingsRoute.svelte?raw';
import safetySource from './SettingsSafetySection.svelte?raw';
import buildSource from './SettingsBuildInformation.svelte?raw';
import { readFileSync } from 'node:fs';
const styles = readFileSync(new URL('./settings.css', import.meta.url), 'utf8');

const settingsRouteSource =
  routeSource
    .replace('<SettingsSafetySection />', safetySource)
    .replace('<SettingsBuildInformation {buildInfo} />', buildSource) + styles;
import openRouterSectionSource from './SettingsOpenRouterSection.svelte?raw';

describe('SettingsRoute styling', () => {
  it('renders dedicated metadata and risk-grouped action sections', () => {
    expect(settingsRouteSource).toContain('data-testid="settings-safety-recovery"');
    expect(settingsRouteSource).toContain("$_('settings.safety.warning')");
    expect(settingsRouteSource).toContain("$_('settings.safety.recoveryDescription')");
    expect(settingsRouteSource).toContain(
      'https://support.microsoft.com/en-us/onedrive/restore-a-previous-version-of-a-file-stored-in-onedrive',
    );
    expect(settingsRouteSource).toContain('target="_blank"');
    expect(settingsRouteSource).toContain('rel="noopener noreferrer"');
    expect(settingsRouteSource).toContain('data-testid="settings-last-sync"');
    expect(settingsRouteSource).toContain('data-testid="standard-settings-actions"');
    expect(settingsRouteSource).toContain('data-testid="destructive-settings-actions"');
    expect(settingsRouteSource).toContain('data-testid="settings-build-information"');
    expect(settingsRouteSource).toContain('data-testid="settings-build-version"');
    expect(settingsRouteSource).toContain('data-testid="settings-build-time"');
    expect(settingsRouteSource).toContain('data-testid="force-refresh-button"');
    expect(settingsRouteSource).toContain('data-testid="force-refresh-status"');
    expect(settingsRouteSource).toContain('onForceRefresh');
    expect(settingsRouteSource.indexOf('settings-build-information')).toBeGreaterThan(
      settingsRouteSource.indexOf('destructive-settings-actions'),
    );
  });

  it('uses theme-aware custom properties for destructive settings surfaces', () => {
    expect(settingsRouteSource).toContain('--settings-error-color:');
    expect(settingsRouteSource).toContain('--settings-error-surface:');
    expect(settingsRouteSource).toContain('--settings-dialog-border:');
    expect(settingsRouteSource).toContain('color: var(--settings-error-color);');
    expect(settingsRouteSource).toContain('background: var(--settings-error-surface);');
    expect(settingsRouteSource).toContain('background: var(--surface-strong);');
    expect(settingsRouteSource).toContain('border: 1px solid var(--settings-dialog-border);');
    expect(settingsRouteSource).not.toContain('color: #991b1b;');
    expect(settingsRouteSource).not.toContain('background: #fef2f2;');
    expect(settingsRouteSource).not.toContain('color: #7d1111;');
  });

  it('uses theme tokens for the safety notice', () => {
    expect(settingsRouteSource).toContain('border-left: 0.3rem solid var(--negative);');
    expect(settingsRouteSource).toContain(
      'background: color-mix(in srgb, var(--negative) 8%, var(--surface-strong));',
    );
    expect(settingsRouteSource).toContain('min-height: 2.75rem;');
    expect(settingsRouteSource).toContain('color: var(--text-primary);');
    expect(settingsRouteSource).toContain('text-decoration-color: var(--accent);');
  });

  it('renders key-safe live OpenRouter controls without exposing the extraction prompt', () => {
    expect(settingsRouteSource).toContain('<SettingsOpenRouterSection');
    expect(openRouterSectionSource).toContain('type="password"');
    expect(openRouterSectionSource).toContain('autocomplete="new-password"');
    expect(openRouterSectionSource).toContain('data-testid="openrouter-vision-model"');
    expect(openRouterSectionSource).toContain('data-testid="openrouter-transfer-model"');
    expect(openRouterSectionSource).toContain('data-testid="openrouter-transfer-prompt"');
    expect(openRouterSectionSource.match(/<textarea/gu)).toHaveLength(1);
    expect(openRouterSectionSource).not.toContain('RECEIPT_EXTRACTION_SYSTEM_PROMPT');
    expect(openRouterSectionSource).not.toContain('manual model');
    expect(openRouterSectionSource).toContain('data-testid="openrouter-privacy-disclosure"');
    expect(openRouterSectionSource).toContain("aria-busy={state.catalogStatus === 'loading'}");
  });

  it('renders startup tab selector and monthly summary visibility checkboxes', () => {
    expect(settingsRouteSource).toContain('testId="settings-display-section"');
    expect(settingsRouteSource).toContain('data-testid="settings-startup-tab"');
    expect(settingsRouteSource).toContain('data-testid="settings-summary-income-checkbox"');
    expect(settingsRouteSource).toContain('data-testid="settings-summary-expenses-checkbox"');
    expect(settingsRouteSource).toContain('data-testid="settings-summary-balance-checkbox"');
  });
});
