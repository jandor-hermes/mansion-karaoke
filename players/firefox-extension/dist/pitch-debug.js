"use strict";
(() => {
  // src/pitch/pitch-messages.ts
  var SEMITONE_MIN = -6;
  var SEMITONE_MAX = 6;
  function clampSemitones(value) {
    if (!Number.isFinite(value) || !Number.isInteger(value)) return 0;
    if (value < SEMITONE_MIN) return SEMITONE_MIN;
    if (value > SEMITONE_MAX) return SEMITONE_MAX;
    return value;
  }

  // src/pitch/pitch-debug.ts
  var enabledTabId = null;
  async function listYouTubeTabs() {
    const tabs = await browser.tabs.query({});
    return tabs.filter((t) => t.url?.startsWith("https://www.youtube.com/watch")).map((t) => ({ id: t.id, url: t.url, title: t.title }));
  }
  async function sendPitchCommand(semitones) {
    if (!enabledTabId) {
      setStatus("Enable pitch on a tab first.", true);
      return;
    }
    try {
      const result = await browser.tabs.sendMessage(enabledTabId, {
        type: "pitchDebug",
        semitones: clampSemitones(semitones)
      });
      if (result && typeof result === "object") {
        renderStatus(result);
        setStatus(`Pitch ${semitones} sent.`);
      }
    } catch (error) {
      setStatus(`Command failed: ${error.message}`, true);
    }
  }
  async function refreshStatus() {
    if (!enabledTabId) {
      setStatus("Enable pitch on a tab first.", true);
      return;
    }
    try {
      const result = await browser.tabs.sendMessage(enabledTabId, { type: "inspectPitch" });
      if (result && typeof result === "object") {
        renderStatus(result);
      }
    } catch {
      setStatus("Pitch engine not available.", true);
    }
  }
  async function enableOnTab(tabId) {
    try {
      if (enabledTabId && enabledTabId !== tabId) {
        await browser.tabs.sendMessage(enabledTabId, { type: "pitchDisable" }).catch(() => {
        });
      }
      const result = await browser.tabs.sendMessage(tabId, { type: "pitchEnable", tabId });
      if (result && result.ok) {
        enabledTabId = tabId;
        document.getElementById("pitch-state").textContent = "enabled";
        document.getElementById("pitch-state").className = "pitch-enabled";
        setStatus(`Pitch enabled on tab ${tabId}.`);
        await refreshStatus();
      } else {
        setStatus("Tab rejected enable.", true);
      }
    } catch (error) {
      setStatus(`Enable failed: ${error.message}`, true);
    }
  }
  async function disablePitch() {
    if (enabledTabId) {
      await browser.tabs.sendMessage(enabledTabId, { type: "pitchDisable" }).catch(() => {
      });
    }
    enabledTabId = null;
    document.getElementById("pitch-state").textContent = "disabled";
    document.getElementById("pitch-state").className = "pitch-disabled";
    setStatus("Pitch disabled.");
  }
  async function refreshTabList() {
    const select = document.getElementById("tab-select");
    const tabs = await listYouTubeTabs();
    select.innerHTML = '<option value="">\u2014 Select YouTube tab \u2014</option>';
    for (const t of tabs) {
      const opt = document.createElement("option");
      opt.value = String(t.id);
      opt.textContent = `${t.id}: ${t.title ?? t.url.slice(0, 60)}`;
      select.appendChild(opt);
    }
  }
  function renderStatus(s) {
    const el = document.getElementById("pitch-status");
    if (!el) return;
    el.textContent = JSON.stringify(s, null, 2);
  }
  function setStatus(msg, error = false) {
    const el = document.getElementById("debug-status");
    if (!el) return;
    el.textContent = msg;
    el.dataset.error = String(error);
  }
  function installDebugPage() {
    const semitonesInput = document.getElementById("semitones");
    const tabSelect = document.getElementById("tab-select");
    const applyBtn = document.getElementById("apply-btn");
    const resetBtn = document.getElementById("reset-btn");
    const refreshBtn = document.getElementById("refresh-btn");
    const enableBtn = document.getElementById("enable-btn");
    const disableBtn = document.getElementById("disable-btn");
    const stepBtns = document.querySelectorAll("[data-step]");
    void refreshTabList();
    enableBtn?.addEventListener("click", () => {
      if (!tabSelect || !tabSelect.value) {
        setStatus("Select a YouTube tab first.", true);
        return;
      }
      void enableOnTab(parseInt(tabSelect.value, 10));
    });
    disableBtn?.addEventListener("click", () => {
      void disablePitch();
    });
    applyBtn?.addEventListener("click", () => {
      if (!semitonesInput) return;
      const val = parseInt(semitonesInput.value, 10);
      void sendPitchCommand(isNaN(val) ? 0 : val);
    });
    resetBtn?.addEventListener("click", () => {
      void sendPitchCommand(0);
      if (semitonesInput) semitonesInput.value = "0";
    });
    refreshBtn?.addEventListener("click", () => {
      void refreshStatus();
    });
    stepBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const step = parseInt(btn.dataset.step ?? "0", 10);
        const current = semitonesInput ? parseInt(semitonesInput.value, 10) || 0 : 0;
        const next = clampSemitones(current + step);
        if (semitonesInput) semitonesInput.value = String(next);
        void sendPitchCommand(next);
      });
    });
    setStatus("Select a YouTube tab, then click Enable Pitch.");
  }
  if (typeof document !== "undefined" && typeof browser !== "undefined") {
    document.addEventListener("DOMContentLoaded", installDebugPage);
  }
})();
