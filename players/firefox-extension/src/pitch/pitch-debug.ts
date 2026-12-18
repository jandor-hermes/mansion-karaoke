/**
 * pitch-debug.ts — packaged debug diagnostics page for Phase 1 pitch POC.
 *
 * Opt-in tab targeting: user selects a YouTube tab, clicks Enable Pitch.
 * All commands target only the explicitly enabled tab.
 *
 * Selenium selectors:
 *   #enable-btn, #disable-btn, #tab-select, #apply-btn, #reset-btn,
 *   #refresh-btn, #semitones, #pitch-status, #pitch-state, #debug-status
 */

import { clampSemitones, SEMITONE_MIN, SEMITONE_MAX } from './pitch-messages';

declare const browser: {
  tabs: {
    sendMessage(tabId: number, message: unknown): Promise<unknown>;
    query(options: Record<string, unknown>): Promise<Array<{ id?: number; url?: string; title?: string }>>;
  };
  runtime: { sendMessage(message: unknown): Promise<unknown> };
};

type SerializedPitchStatus = Record<string, unknown>;

let enabledTabId: number | null = null;

async function listYouTubeTabs(): Promise<Array<{ id: number; url: string; title?: string }>> {
  const tabs = await browser.tabs.query({});
  return tabs
    .filter(t => t.url?.startsWith('https://www.youtube.com/watch'))
    .map(t => ({ id: t.id!, url: t.url!, title: t.title }));
}

async function sendPitchCommand(semitones: number): Promise<void> {
  if (!enabledTabId) { setStatus('Enable pitch on a tab first.', true); return; }
  try {
    const result = await browser.tabs.sendMessage(enabledTabId, {
      type: 'pitchDebug', semitones: clampSemitones(semitones),
    });
    if (result && typeof result === 'object') {
      renderStatus(result as SerializedPitchStatus);
      setStatus(`Pitch ${semitones} sent.`);
    }
  } catch (error) {
    setStatus(`Command failed: ${(error as Error).message}`, true);
  }
}

async function refreshStatus(): Promise<void> {
  if (!enabledTabId) { setStatus('Enable pitch on a tab first.', true); return; }
  try {
    const result = await browser.tabs.sendMessage(enabledTabId, { type: 'inspectPitch' });
    if (result && typeof result === 'object') {
      renderStatus(result as SerializedPitchStatus);
    }
  } catch {
    setStatus('Pitch engine not available.', true);
  }
}

async function enableOnTab(tabId: number): Promise<void> {
  try {
    // Disable previous tab first
    if (enabledTabId && enabledTabId !== tabId) {
      await browser.tabs.sendMessage(enabledTabId, { type: 'pitchDisable' }).catch(() => {});
    }
    const result = await browser.tabs.sendMessage(tabId, { type: 'pitchEnable', tabId });
    if (result && (result as any).ok) {
      enabledTabId = tabId;
      document.getElementById('pitch-state')!.textContent = 'enabled';
      document.getElementById('pitch-state')!.className = 'pitch-enabled';
      setStatus(`Pitch enabled on tab ${tabId}.`);
      await refreshStatus();
    } else {
      setStatus('Tab rejected enable.', true);
    }
  } catch (error) {
    setStatus(`Enable failed: ${(error as Error).message}`, true);
  }
}

async function disablePitch(): Promise<void> {
  if (enabledTabId) {
    await browser.tabs.sendMessage(enabledTabId, { type: 'pitchDisable' }).catch(() => {});
  }
  enabledTabId = null;
  document.getElementById('pitch-state')!.textContent = 'disabled';
  document.getElementById('pitch-state')!.className = 'pitch-disabled';
  setStatus('Pitch disabled.');
}

async function refreshTabList(): Promise<void> {
  const select = document.getElementById('tab-select') as HTMLSelectElement;
  const tabs = await listYouTubeTabs();
  select.innerHTML = '<option value="">— Select YouTube tab —</option>';
  for (const t of tabs) {
    const opt = document.createElement('option');
    opt.value = String(t.id);
    opt.textContent = `${t.id}: ${t.title ?? t.url.slice(0, 60)}`;
    select.appendChild(opt);
  }
}

function renderStatus(s: SerializedPitchStatus): void {
  const el = document.getElementById('pitch-status');
  if (!el) return;
  el.textContent = JSON.stringify(s, null, 2);
}

function setStatus(msg: string, error = false): void {
  const el = document.getElementById('debug-status');
  if (!el) return;
  el.textContent = msg;
  el.dataset.error = String(error);
}

function installDebugPage(): void {
  const semitonesInput = document.getElementById('semitones') as HTMLInputElement | null;
  const tabSelect = document.getElementById('tab-select') as HTMLSelectElement | null;
  const applyBtn = document.getElementById('apply-btn');
  const resetBtn = document.getElementById('reset-btn');
  const refreshBtn = document.getElementById('refresh-btn');
  const enableBtn = document.getElementById('enable-btn');
  const disableBtn = document.getElementById('disable-btn');
  const stepBtns = document.querySelectorAll('[data-step]');

  // Populate tab list periodically
  void refreshTabList();

  enableBtn?.addEventListener('click', () => {
    if (!tabSelect || !tabSelect.value) {
      setStatus('Select a YouTube tab first.', true);
      return;
    }
    void enableOnTab(parseInt(tabSelect.value, 10));
  });

  disableBtn?.addEventListener('click', () => { void disablePitch(); });

  applyBtn?.addEventListener('click', () => {
    if (!semitonesInput) return;
    const val = parseInt(semitonesInput.value, 10);
    void sendPitchCommand(isNaN(val) ? 0 : val);
  });

  resetBtn?.addEventListener('click', () => {
    void sendPitchCommand(0);
    if (semitonesInput) semitonesInput.value = '0';
  });

  refreshBtn?.addEventListener('click', () => { void refreshStatus(); });

  stepBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const step = parseInt((btn as HTMLElement).dataset.step ?? '0', 10);
      const current = semitonesInput ? parseInt(semitonesInput.value, 10) || 0 : 0;
      const next = clampSemitones(current + step);
      if (semitonesInput) semitonesInput.value = String(next);
      void sendPitchCommand(next);
    });
  });

  // Initial status
  setStatus('Select a YouTube tab, then click Enable Pitch.');
}

if (typeof document !== 'undefined' && typeof browser !== 'undefined') {
  document.addEventListener('DOMContentLoaded', installDebugPage);
}