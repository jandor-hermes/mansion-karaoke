import { isSameSong } from './same-song.js';

/** Static, no-build phone controller served by the control plane. */
function escapeHtml(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function guestPage(roomId: string): string {
    const room = escapeHtml(roomId);
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Karaoke — ${room}</title>
<style>
  :root { color-scheme: dark; --bg:#101010; --surface:#191919; --raised:#242424; --text:#fff; --muted:#b3b3b3; --accent:#ff5c8a; --danger:#c83f5d; }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  html { background:var(--bg); scroll-behavior:smooth; }
  body { margin:0; background:var(--bg); color:var(--text); font-family:-apple-system,system-ui,sans-serif; padding-bottom:calc(5.25rem + env(safe-area-inset-bottom)); }
  button,input { font:inherit; }
  button { border:0; cursor:pointer; min-height:44px; }
  button:focus-visible,input:focus-visible { outline:3px solid #fff; outline-offset:2px; }
  .auth-gate { min-height:100dvh; display:grid; place-items:center; padding:1.25rem; }
  .token-row { width:min(100%,28rem); display:grid; gap:.8rem; padding:1.25rem; background:var(--surface); border-radius:1rem; box-shadow:0 16px 48px #0008; }
  .token-row h1 { margin:0; font-size:1.4rem; }
  .token-row p { margin:0; color:var(--muted); }
  .identity-note { font-size:.78rem; }
  .token-row input,.search-wrap input { width:100%; border:1px solid #4d4d4d; background:var(--raised); color:var(--text); padding:.9rem 1rem; border-radius:999px; font-size:1rem; }
  .primary { background:var(--accent); color:#16080d; border-radius:999px; padding:.75rem 1rem; font-weight:800; }
  .secondary { background:var(--raised); color:var(--text); border-radius:999px; padding:.65rem .9rem; font-weight:700; }
  .danger { background:#76243a; color:#fff; border-radius:999px; padding:.75rem 1rem; font-weight:800; }
  header { position:sticky; top:0; z-index:5; padding:calc(.55rem + env(safe-area-inset-top)) .85rem .55rem; background:#101010f2; backdrop-filter:blur(14px); border-bottom:1px solid #292929; }
  .topline { display:flex; align-items:center; gap:.55rem; }
  .topline strong { flex:1; font-size:1rem; }
  .room { color:var(--accent); font-size:.8rem; }
  .change-token { min-height:36px; padding:.35rem .7rem; font-size:.78rem; }
  .now-strip { margin-top:.55rem; display:flex; align-items:center; gap:.65rem; min-width:0; background:var(--surface); border-radius:.6rem; padding:.55rem .65rem; }
  .now-strip .pulse { width:.55rem; height:.55rem; flex:0 0 auto; border-radius:50%; background:var(--accent); box-shadow:0 0 12px var(--accent); }
  .now-copy { min-width:0; display:grid; gap:.08rem; }
  .now-copy b,.now-copy span { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  .now-copy b { font-size:.88rem; }
  .now-copy span { color:var(--muted); font-size:.74rem; }
  .turn { display:block; width:100%; height:44px; margin-top:.45rem; padding:0 .8rem; border-radius:.6rem; background:var(--raised); color:var(--text); text-align:left; font-size:.9rem; font-weight:700; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  .turn.soon { background:var(--accent); color:#16080d; font-weight:800; }
  .has-turn .search-wrap { top:calc(10.2rem + env(safe-area-inset-top)); }
  main { max-width:720px; margin:auto; padding:.85rem; }
  .panel { display:none; }
  .panel.active { display:block; }
  .section-head { display:flex; align-items:baseline; gap:.6rem; margin:.25rem 0 .65rem; }
  .section-head h2 { margin:0; font-size:1.35rem; }
  .spinner { width:1.1rem; height:1.1rem; border:2px solid #3f3f3f; border-top-color:var(--accent); border-radius:50%; animation:spin .8s linear infinite; display:inline-block; align-self:center; flex:0 0 auto; }
  @keyframes spin { to { transform:rotate(360deg); } }
  .count { color:var(--muted); font-size:.8rem; }
  .search-wrap { position:sticky; top:calc(6.8rem + env(safe-area-inset-top)); z-index:4; background:var(--bg); padding:.2rem 0 .65rem; }
  .search-wrap form { position:relative; }
  .search-wrap input { padding-right:3.25rem; }
  .search-wrap input::-webkit-search-cancel-button { -webkit-appearance:none; }
  .search-clear { position:absolute; right:.3rem; top:50%; transform:translateY(-50%); width:44px; height:44px; padding:0; border-radius:50%; background:transparent; color:var(--muted); font-size:1.5rem; line-height:1; }
  .search-suggestions { position:absolute; left:.5rem; right:.5rem; top:3.65rem; display:grid; background:var(--raised); border:1px solid #3f3f3f; border-radius:.75rem; box-shadow:0 12px 30px #000b; overflow:hidden; }
  .search-suggestions:empty { display:none; }
  .suggestion { text-align:left; color:var(--text); background:var(--raised); padding:.75rem 1rem; border-bottom:1px solid #383838; }
  .suggest-label { padding:.6rem .9rem .15rem; color:var(--muted); font-size:.68rem; font-weight:700; text-transform:uppercase; letter-spacing:.08em; }
  .status { color:var(--muted); font-size:.82rem; min-height:1.1rem; margin:.3rem 0; }
  .status.error { color:#ff91a7; }
  .results,.queue-list { display:grid; gap:.55rem; }
  .result { display:grid; grid-template-columns:88px minmax(0,1fr) auto; gap:.7rem; align-items:center; padding:.5rem; background:var(--surface); border-radius:.7rem; }
  .result-main { display:contents; color:var(--text); background:transparent; text-align:left; padding:0; }
  .result img { width:88px; height:50px; object-fit:cover; border-radius:.35rem; background:#333; }
  .meta { min-width:0; display:grid; gap:.18rem; }
  .title { font-weight:700; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  .sub { color:var(--muted); font-size:.78rem; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  .result .title { white-space:normal; overflow:visible; text-overflow:clip; overflow-wrap:anywhere; }
  .result .sub { white-space:normal; overflow:visible; text-overflow:clip; overflow-wrap:anywhere; line-height:1.35; }
  .sub.already { color:#ffc45c; font-weight:700; }
  .quick-add { width:44px; padding:0; font-size:1.45rem; border-radius:50%; }
  .results.searching .quick-add { opacity:.4; pointer-events:none; }
  .quick-add.done { background:#285b3a; color:#fff; font-size:.72rem; width:auto; min-width:54px; padding:0 .55rem; border-radius:999px; }
  .load-more { width:100%; margin-top:.75rem; }
  .queue-empty { color:var(--muted); background:var(--surface); padding:1rem; border-radius:.7rem; }
  .history-head { margin-top:1.3rem; }
  .history-list { display:grid; gap:.4rem; }
  .history-item { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:.6rem; padding:.65rem; border-radius:.65rem; background:#151515; color:var(--muted); }
  .queued { display:grid; grid-template-columns:2rem minmax(0,1fr) 44px; gap:.45rem .55rem; align-items:start; background:var(--surface); padding:.65rem .55rem; border-radius:.7rem; }
  .queued.mine { box-shadow:inset 3px 0 0 var(--accent); }
  .queued.mine .queue-requester { color:var(--accent); font-weight:700; }
  .position { color:var(--muted); text-align:center; font-weight:700; line-height:1.35; }
  .queued .title { white-space:normal; overflow:visible; text-overflow:clip; overflow-wrap:anywhere; }
  .queued .sub { white-space:normal; overflow:visible; text-overflow:clip; overflow-wrap:anywhere; line-height:1.35; }
  .queue-requester { color:#d2d2d2; }
  .queue-main { display:grid; gap:.18rem; min-width:0; background:transparent; text-align:left; padding:0; color:var(--text); }
  .queue-more { width:44px; min-width:44px; padding:0; font-size:1.25rem; border-radius:.55rem; }
  .queue-key { justify-self:start; display:inline-flex; align-items:center; min-height:24px; padding:.1rem .55rem; border:1px solid #3f3f3f; border-radius:999px; color:var(--muted); font-size:.72rem; font-weight:700; }
  .now-hero { margin-top:.2rem; display:grid; gap:.15rem; padding:.85rem .9rem; background:var(--surface); border-radius:.8rem; }
  .now-hero b { font-size:1.05rem; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  .now-hero span { color:var(--muted); font-size:.8rem; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  .controls-primary { display:grid; grid-template-columns:1fr 1fr; gap:.55rem; margin-top:.8rem; }
  .controls-primary button { font-size:1.15rem; padding:.8rem 0; border-radius:999px; }
  .controls-secondary { display:grid; grid-template-columns:1fr 1fr 1fr 1.7fr; gap:.4rem; margin-top:.55rem; }
  .controls-secondary button { font-size:1rem; padding:.6rem 0; border-radius:.6rem; color:var(--muted); }
  .controls-secondary .pitch-value { font-size:.78rem; font-weight:700; }
  .pitch-cluster { display:flex; align-items:center; gap:.25rem; padding:.15rem; background:var(--surface); border:1px solid #3f3f3f; border-radius:.6rem; }
  .pitch-cluster .pitch-step { min-width:44px; min-height:44px; padding:0; font-size:1.05rem; flex:0 0 auto; border-radius:.45rem; }
  .pitch-cluster .pitch-value { flex:1; min-width:0; text-align:center; color:var(--muted); font-size:.78rem; font-weight:700; padding:0; white-space:nowrap; }
  .pitch-group { margin-top:.8rem; display:flex; align-items:center; gap:.45rem; }
  .pitch-group .pitch-step { min-height:44px; padding:.55rem .8rem; }
  .pitch-group .pitch-value { flex:1; min-width:0; text-align:center; color:var(--muted); font-size:.85rem; font-weight:700; }
  .sheet-actions .status { margin:0; }
  .sheet-actions .pitch-group { margin-top:0; }
  .host-setting { margin-top:1.1rem; padding:.8rem; background:var(--surface); border-radius:.7rem; display:grid; gap:.35rem; }
  .host-setting label { display:flex; align-items:center; gap:.6rem; font-weight:700; font-size:.95rem; min-height:44px; }
  .host-setting input[type=checkbox] { width:1.35rem; height:1.35rem; accent-color:var(--accent); flex:0 0 auto; }
  .host-setting .hint { color:var(--muted); font-size:.78rem; line-height:1.45; }
  .queue-note { color:var(--muted); font-size:.78rem; margin:.1rem 0 .55rem; }
  .bottom-nav { position:fixed; z-index:9; bottom:0; left:0; right:0; display:grid; grid-template-columns:repeat(3,1fr); padding:.45rem .6rem calc(.45rem + env(safe-area-inset-bottom)); background:#171717f7; border-top:1px solid #343434; backdrop-filter:blur(16px); }
  .bottom-nav button { color:var(--muted); background:transparent; border-radius:.65rem; display:grid; place-items:center; gap:.08rem; font-size:.74rem; font-weight:700; }
  .bottom-nav button span { font-size:1.2rem; }
  .bottom-nav button.active { color:var(--text); background:var(--raised); }
  .badge { min-width:1.15rem; padding:.05rem .32rem; border-radius:999px; background:var(--accent); color:#16080d; font-size:.68rem; }
  .toast { position:fixed; z-index:20; left:50%; bottom:calc(5.5rem + env(safe-area-inset-bottom)); transform:translateX(-50%); width:max-content; max-width:calc(100vw - 2rem); padding:.5rem .75rem; border-radius:1.4rem; background:#fff; color:#111; font-size:.88rem; font-weight:750; box-shadow:0 8px 30px #000b; display:flex; align-items:center; gap:.6rem; }
  .toast.error { background:#ff91a7; }
  .toast #toast-text { min-width:0; overflow-wrap:anywhere; }
  .toast .toast-undo { flex:0 0 auto; background:#111; color:#fff; border-radius:999px; padding:.2rem .9rem; font-weight:800; }
  dialog { width:min(92vw,28rem); margin:auto; border:1px solid #444; border-radius:1rem; background:var(--surface); color:var(--text); padding:1rem; box-shadow:0 16px 50px #000b; }
  dialog::backdrop { background:#000b; }
  .sheet { display:grid; gap:.8rem; }
  .sheet h3 { margin:0; line-height:1.3; }
  .sheet-actions { display:grid; gap:.55rem; }
  .sheet-actions a { display:block; text-align:center; text-decoration:none; }
  .sheet-actions .accent { background:var(--raised); color:var(--accent); border:2px solid var(--accent); border-radius:999px; padding:.6rem .9rem; font-weight:800; }
  .sheet-actions .ghost { background:transparent; color:var(--muted); border-radius:999px; padding:.6rem .9rem; font-weight:600; min-height:44px; }
  @media(max-width:380px) { .result { grid-template-columns:72px minmax(0,1fr) auto; } .result img{width:72px;height:41px;} }
</style>
</head>
<body>
<div class="auth-gate" id="auth-gate">
  <form class="token-row" id="token-form">
    <h1>🎤 Join ${room}</h1><p>Enter your name and the party token from the host.</p>
    <p class="identity-note">Guests with the same name (case and spacing don’t matter) share a singer turn.</p>
    <input id="name-input" type="text" autocomplete="name" maxlength="40" placeholder="Your name" required>
    <input id="token-input" type="text" autocomplete="off" placeholder="Party token" required>
    <button id="token-save" class="primary" type="submit">Join party</button>
    <div class="status" id="token-status" role="alert"></div>
  </form>
</div>
<div id="controller-shell" hidden>
<header>
  <div class="topline"><strong>🎤 Karaoke</strong><span class="room" id="guest-name"></span><span class="room">${room}</span><button id="change-token" class="secondary change-token" type="button">Profile</button></div>
  <div class="now-strip"><span class="pulse"></span><div class="now-copy" id="now-playing"><b>Nothing playing</b><span>Search for a song</span></div></div>
  <button class="turn" id="turn" type="button" hidden></button>
</header>
<main>
  <section class="panel active" id="search-panel">
    <div class="section-head"><h2>Find a song</h2><span class="spinner" id="search-spinner" hidden aria-hidden="true"></span><span class="count" id="result-count"></span></div>
    <div class="search-wrap">
      <form id="search-form"><input id="karaoke-search" type="search" placeholder="Song or artist…" autocomplete="off" aria-label="Search YouTube karaoke"><button class="search-clear" id="search-clear" type="button" aria-label="Clear search" hidden>×</button></form>
      <div class="search-suggestions" id="search-suggestions"></div>
    </div>
    <div class="status" id="search-status" aria-live="polite"></div>
    <div class="results" id="results"></div>
    <button class="secondary load-more" id="load-more" type="button" hidden>Show more results</button>
  </section>
  <section class="panel" id="queue-panel">
    <div class="section-head"><h2>Up next</h2><span class="count" id="queue-count"></span><button id="clear-queue" class="danger" type="button" hidden>Clear queue</button></div>
    <div class="queue-note" id="queue-note" aria-live="polite"></div>
    <div class="queue-list" id="queue-list"></div>
    <div class="status" id="queue-status" aria-live="polite"></div>
    <div class="section-head history-head"><h2>History</h2><span class="count" id="history-count"></span></div>
    <div class="history-list" id="history-list"></div>
  </section>
  <section class="panel" id="controls-panel">
    <div class="section-head"><h2>Playback</h2></div>
    <div class="now-hero" id="now-hero"><b id="hero-title">Nothing playing</b><span id="hero-state">Search for a song</span></div>
    <div class="controls-primary">
      <button id="control-toggle" class="primary" type="button" aria-label="Pause playback">⏸</button>
      <button id="control-skip" class="primary" type="button" aria-label="Skip song">⏭</button>
    </div>
    <div class="controls-secondary">
      <button id="volume-down" class="secondary" type="button" aria-label="Volume down">🔉</button>
      <button id="volume-up" class="secondary" type="button" aria-label="Volume up">🔊</button>
      <button id="control-fullscreen" class="secondary" type="button" aria-label="Fullscreen">⛶</button>
      <div class="pitch-cluster" role="group" aria-label="Key shift"><button id="pitch-down" class="secondary pitch-step" type="button" aria-label="Lower key one semitone">−</button><button id="pitch-value" class="secondary pitch-value" type="button" aria-label="Key is at the original pitch">Key: 0</button><button id="pitch-up" class="secondary pitch-step" type="button" aria-label="Raise key one semitone">＋</button></div>
    </div>
    <div class="status" id="control-status" aria-live="polite"></div>
  </section>
</main>
<nav class="bottom-nav" id="bottom-nav" aria-label="Controller sections">
  <button id="nav-search" class="active" type="button" data-panel="search"><span>⌕</span>Search</button>
  <button id="nav-queue" type="button" data-panel="queue"><span>☷</span>Queue <b class="badge" id="queue-badge" hidden>0</b></button>
  <button id="nav-controls" type="button" data-panel="controls"><span>◉</span>Controls</button>
</nav>
</div>
<div class="toast" id="toast" hidden><span id="toast-text" aria-live="polite"></span><button class="toast-undo" id="toast-undo" type="button" hidden>Undo</button></div>
<dialog id="song-actions" aria-labelledby="song-actions-title"><div class="sheet"><h3 id="song-actions-title">Choose an action</h3><div class="sheet-actions">
  <div class="sub already" id="action-duplicate" hidden></div><a id="action-preview" class="ghost" href="https://youtu.be/" target="_blank" rel="noopener">▶ Preview on YouTube</a><button id="action-add" class="primary" type="button">Add to queue</button><button id="action-next" class="accent" type="button">Play next</button><button id="action-now" class="accent" type="button">Play now</button><button id="queue-item-play" class="accent" type="button" hidden>Play now</button><button id="queue-item-up" class="secondary" type="button" hidden>Move up</button><button id="queue-item-down" class="secondary" type="button" hidden>Move down</button><button id="queue-item-remove" class="danger" type="button" hidden>Remove</button><div class="pitch-group" id="queue-item-pitch" role="group" aria-label="Key shift for this song" hidden><button id="queue-item-pitch-down" class="secondary pitch-step" type="button">−</button><span id="queue-item-pitch-value" class="pitch-value" role="button" tabindex="0">Key: 0</span><button id="queue-item-pitch-up" class="secondary pitch-step" type="button">＋</button></div><div class="status" id="queue-item-status" aria-live="polite" hidden></div><button id="action-cancel" class="ghost" type="button">Cancel</button>
</div></div></dialog>
<dialog id="profile-dialog" aria-labelledby="profile-title"><div class="sheet"><h3 id="profile-title">Profile</h3><div class="sheet-actions">
  <span class="sub" id="profile-guest"></span><button id="profile-switch" class="secondary" type="button">Switch name or token</button><div class="host-setting" id="auto-kj-setting">
    <label for="auto-kj-toggle"><input id="auto-kj-toggle" type="checkbox"> Automatically rotate singers</label>
    <div class="hint">Auto-KJ orders new songs so everyone gets a turn before repeats. When off, new songs are added to the end. Reorder from ⋯, Play next, and Play now always work.</div>
  </div><button id="profile-cancel" class="secondary" type="button">Cancel</button>
</div></div></dialog>
<dialog id="clear-queue-confirm" aria-labelledby="clear-queue-confirm-title"><div class="sheet"><h3 id="clear-queue-confirm-title">Clear every waiting song?</h3><div class="sheet-actions">
  <button id="clear-queue-confirm-button" class="danger" type="button">Yes, clear queue</button><button id="clear-queue-cancel" class="secondary" type="button">Cancel</button>
</div></div></dialog>
<script>
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value || '').replace(/[&<>"']/g, (char) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const tokenKey = 'karaoke-token-${room}';
  const nameKey = 'karaoke-name-${room}';
  const legacyTokenKey = 'karaoke-token';
  const recentKey = 'karaoke-recent-searches';
  let token = null, guestName = '', selectedSong = null, selectedQueueItem = null, allResults = [], queuedItems = [], visibleResults = 0, queueLength = 0, volume = .75, currentItemId = null, currentItem = null, observedPlayback = 'unavailable', toastTimer, suggestSequence = 0, searchSequence = 0;
  try { token = localStorage.getItem(tokenKey) || localStorage.getItem(legacyTokenKey); guestName=localStorage.getItem(nameKey)||''; } catch {}
  const scannedToken = new URLSearchParams(location.hash.slice(1)).get('token');
  if(scannedToken){token=scannedToken;history.replaceState(null,'',location.pathname+location.search);}
  const api = (path, init) => fetch(path, {...init, headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(init && init.headers || {})}});
  const setStatus = (id,message,error) => { const node=$(id); node.textContent=message||''; node.classList.toggle('error',!!error); };
  let undoState = null;
  const hideUndo = () => { undoState=null; $('toast-undo').hidden=true; };
  const showToast = (message,error) => { clearTimeout(toastTimer); hideUndo(); const node=$('toast'); $('toast-text').textContent=message; node.classList.toggle('error',!!error); node.hidden=false; toastTimer=setTimeout(()=>{node.hidden=true;},2600); };
  const showUndoToast = (message,undo) => { clearTimeout(toastTimer); const node=$('toast'); $('toast-text').textContent=message; node.classList.remove('error'); node.hidden=false; undoState=undo; $('toast-undo').hidden=false; toastTimer=setTimeout(()=>{node.hidden=true;hideUndo();},6000); };
  const showGate = (message,error) => {$('controller-shell').hidden=true;$('auth-gate').hidden=false;$('name-input').value=guestName;$('token-input').value=token||'';setStatus('token-status',message||'',!!error);setTimeout(()=>$(guestName?'token-input':'name-input').focus(),0);};
  const forgetToken = (message) => { token=null; stopWorker(); try{localStorage.removeItem(tokenKey);localStorage.removeItem(legacyTokenKey);}catch{} showGate(message,true); };
  const playerOffline = 'The TV player is disconnected. Ask the host to check it.';
  const showDisconnected = () => { if(token&&guestName){$('auth-gate').hidden=true;$('controller-shell').hidden=false;$('guest-name').textContent=guestName;} setStatus('control-status','Can’t reach the party — retrying. Check that your phone is on the party Wi-Fi.',true); };
  const validateToken = async () => { try { const response=await api('/status'); if(response.status===401){forgetToken('That party token was not accepted.');return false;} if(!response.ok)throw new Error('Could not connect.'); $('auth-gate').hidden=true; $('controller-shell').hidden=false;$('guest-name').textContent=guestName;try{localStorage.setItem(tokenKey,token);localStorage.setItem(nameKey,guestName);localStorage.removeItem(legacyTokenKey);}catch{} lastStatus='';lastQueue=''; handleStatus(await response.json()); if(startWorker())stopFallbackPolling();else startFallbackPolling(); return true; } catch(error){ showDisconnected(); return false; } };
  $('token-form').addEventListener('submit',async(event)=>{event.preventDefault();const enteredName=$('name-input').value.trim();const value=$('token-input').value.trim();if(!enteredName){setStatus('token-status','Enter your name.',true);return;}if(!value){setStatus('token-status','Enter a party token.',true);return;}guestName=enteredName;token=value;setStatus('token-status','Joining…');$('token-save').disabled=true;await validateToken();$('token-save').disabled=false;});
  $('change-token').addEventListener('click',()=>{ $('profile-guest').textContent=guestName?('Singing as '+guestName):'Not signed in yet.'; $('profile-dialog').showModal(); });
  $('profile-cancel').addEventListener('click',()=>$('profile-dialog').close());
  $('profile-switch').addEventListener('click',()=>{ $('profile-dialog').close(); showGate('Update your name or party token.',false); });

  const showPanel = (name) => { for(const panel of document.querySelectorAll('.panel')) panel.classList.toggle('active',panel.id===name+'-panel'); for(const button of document.querySelectorAll('.bottom-nav button')) button.classList.toggle('active',button.dataset.panel===name); if(name==='search') setTimeout(()=>$('karaoke-search').focus(),0); };
  $('bottom-nav').addEventListener('click',(event)=>{const button=event.target.closest('[data-panel]');if(button)showPanel(button.dataset.panel);});

  const recent = () => { try{return JSON.parse(localStorage.getItem(recentKey)||'[]');}catch{return [];} };
  $('search-form').addEventListener('submit',async(event)=>{event.preventDefault();const query=$('karaoke-search').value.trim();if(!query)return;clearTimeout(suggestTimer);suggestSequence++;const generation=++searchSequence;$('search-spinner').hidden=false;$('results').classList.add('searching');const controller=typeof AbortController==='function'?new AbortController():null;const timeout=controller?setTimeout(()=>controller.abort(),12000):null;$('search-suggestions').textContent='';setStatus('search-status','Searching…');try{const response=await api('/search',{method:'POST',body:JSON.stringify({query}),...(controller?{signal:controller.signal}:{})});if(generation!==searchSequence)return;if(response.status===401)return forgetToken('Your party token expired.');if(!response.ok)throw new Error('Search failed');const page=await response.json();if(generation!==searchSequence)return;allResults=page.items||[];$('results').textContent='';resultRows=[];visibleResults=0;renderMore();const history=recent().filter(value=>value.toLowerCase()!==query.toLowerCase());try{localStorage.setItem(recentKey,JSON.stringify([query,...history].slice(0,8)));}catch{}setStatus('search-status',allResults.length?allResults.length+' results — ordered by YouTube relevance':'No results found');}catch(error){if(generation!==searchSequence)return;setStatus('search-status',error&&error.name==='AbortError'?'Search timed out — keeping prior results.':(error&&error.message)||'Search failed',true);}finally{if(timeout)clearTimeout(timeout);if(generation===searchSequence){$('search-spinner').hidden=true;$('results').classList.remove('searching');}}});
  // Shown before adding, so a repeat is a choice rather than a surprise.
  const isSameSong = ${isSameSong.toString()};
  const duplicateNote = (item) => {
    const queuedBy = (entry) => 'already queued'+(isMine(entry)?' by you':entry.requestedBy?' by '+entry.requestedBy:'');
    const sameVideo = (entry) => entry.videoId===item.id;
    const otherVersion = (entry) => isSameSong(entry.title||'',item.title||'');
    if(currentItem&&sameVideo(currentItem))return 'Playing now';
    const queued=queuedItems.find(sameVideo);
    if(queued)return 'A'+queuedBy(queued).slice(1);
    if(currentItem&&otherVersion(currentItem))return 'Another version is playing now';
    const similar=queuedItems.find(otherVersion);
    return similar?'Another version '+queuedBy(similar):'';
  };
  let resultRows = [];
  const resultHtml = (item,note) => (item.thumbnail?'<img src="'+esc(item.thumbnail)+'" alt="" loading="lazy">':'<img alt="">')+'<span class="meta"><span class="title">'+esc(item.title||item.id)+'</span><span class="sub">'+esc(item.channel||'')+(item.duration?' · '+esc(item.duration):'')+'</span>'+(note?'<span class="sub already">'+esc(note)+'</span>':'')+'</span>';
  const refreshDuplicates = () => {for(const row of resultRows){const note=duplicateNote(row.item);if(note!==row.note){row.note=note;row.main.innerHTML=resultHtml(row.item,note);}}};
  const resultRow = (item) => { const row=document.createElement('div');row.className='result';row.dataset.videoId=item.id;const main=document.createElement('button');main.type='button';main.className='result-main';main.setAttribute('aria-label','More actions for '+(item.title||item.id));const note=duplicateNote(item);main.innerHTML=resultHtml(item,note);resultRows.push({item,main,note});main.addEventListener('click',()=>openSongActions(item));const add=document.createElement('button');add.type='button';add.className='primary quick-add';add.textContent='＋';add.setAttribute('aria-label','Add '+(item.title||item.id)+' to queue');add.addEventListener('click',()=>queueSong(item,'/queue','Added',row));row.append(main,add);return row; };
  const renderMore = () => { const container=$('results'); const end=Math.min(allResults.length,visibleResults+10); for(const item of allResults.slice(visibleResults,end)) container.appendChild(resultRow(item)); visibleResults=end; $('result-count').textContent=visibleResults+' of '+allResults.length; $('load-more').hidden=visibleResults>=allResults.length; };
  $('load-more').addEventListener('click',renderMore);

  let suggestTimer;
  const suggestHtml = (values) => values.length?'<div class="suggest-label">Suggestions</div>'+values.map(value=>'<button type="button" class="suggestion" data-value="'+esc(value)+'">'+esc(value)+'</button>').join(''):'';
  const showRecent = () => { $('search-suggestions').innerHTML=suggestHtml(recent().slice(0,8)); };
  const syncClear = () => { $('search-clear').hidden=!$('karaoke-search').value; };
  $('karaoke-search').addEventListener('focus',()=>{if($('karaoke-search').value.trim())return;showRecent();});
  $('karaoke-search').addEventListener('input',syncClear);
  $('search-clear').addEventListener('click',()=>{clearTimeout(suggestTimer);suggestSequence++;$('karaoke-search').value='';syncClear();showRecent();$('karaoke-search').focus();});
  syncClear();
  $('karaoke-search').addEventListener('input',()=>{clearTimeout(suggestTimer);const query=$('karaoke-search').value.trim();const sequence=++suggestSequence;if(!query){$('search-suggestions').textContent='';return;}suggestTimer=setTimeout(async()=>{try{const response=await api('/suggest?q='+encodeURIComponent(query));if(!response.ok)throw new Error();const remote=(await response.json()).suggestions||[];if(sequence!==suggestSequence||$('karaoke-search').value.trim()!==query)return;const seen=new Set();const values=[...recent().filter(value=>value.toLowerCase().startsWith(query.toLowerCase())),...remote].filter(value=>{const key=value.toLowerCase();if(seen.has(key))return false;seen.add(key);return true;}).slice(0,8);$('search-suggestions').innerHTML=suggestHtml(values);}catch{if(sequence===suggestSequence)$('search-suggestions').textContent='';}},250);});
  $('search-suggestions').addEventListener('click',(event)=>{const button=event.target.closest('.suggestion');if(!button)return;$('karaoke-search').value=button.dataset.value||'';syncClear();$('search-suggestions').textContent='';$('search-form').requestSubmit();});
  document.addEventListener('click',(event)=>{if(!event.target.closest('.search-wrap'))$('search-suggestions').textContent='';});

  const itemPayload = (item) => ({itemId:(((globalThis.crypto&&typeof globalThis.crypto.randomUUID==='function')&&globalThis.crypto.randomUUID())||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10)),videoId:item.id,title:item.title||item.id,requestedBy:guestName,...(item.channel?{channel:item.channel}:{}),...(item.duration?{duration:item.duration}:{}),...(item.thumbnail?{thumbnail:item.thumbnail}:{})});
  const queueSheet = (item) => {const index=queuedItems.findIndex(entry=>entry.itemId===item.itemId);const total=queuedItems.length;const pitch=Number(item.pitchSemitones)||0;const play=$('queue-item-play'),up=$('queue-item-up'),down=$('queue-item-down');up.disabled=index<=0;down.disabled=index<0||index>=total-1;up.setAttribute('aria-label',index<=0?'Already at the top of the queue':'Move '+esc(item.title||item.videoId)+' up');down.setAttribute('aria-label',index>=total-1?'Already at the bottom of the queue':'Move '+esc(item.title||item.videoId)+' down');const downBtn=$('queue-item-pitch-down'),upBtn=$('queue-item-pitch-up');downBtn.disabled=pitch<=-6;upBtn.disabled=pitch>=6;downBtn.setAttribute('aria-label',pitch<=-6?'Already at the lowest key (−6)':'Lower key one semitone');upBtn.setAttribute('aria-label',pitch>=6?'Already at the highest key (+6)':'Raise key one semitone');$('queue-item-pitch-value').textContent=pitchLabel(pitch);const note=$('queue-item-status');note.hidden=false;if(index<=0)note.textContent='Already at the top of the queue';else if(index>=total-1)note.textContent='Already at the bottom of the queue';else note.textContent='';const pitchNote=pitch<=-6?'Already at the lowest key (−6).':pitch>=6?'Already at the highest key (+6).':'';if(pitchNote)note.textContent=(note.textContent?note.textContent+' ':'')+pitchNote;note.hidden=!note.textContent;};
  const openSongActions = (item) => {selectedSong=item;$('song-actions-title').textContent=item.title||item.id||item.videoId;const isQueueItem=!!item.itemId;['action-add','action-next','action-now'].forEach(id=>$(id).hidden=isQueueItem);['queue-item-play','queue-item-up','queue-item-down','queue-item-remove','queue-item-pitch','queue-item-status'].forEach(id=>$(id).hidden=!isQueueItem);const note=isQueueItem?'':duplicateNote(item);$('action-duplicate').textContent=note;$('action-duplicate').hidden=!note;if(isQueueItem)queueSheet(item);$('action-preview').setAttribute('href','https://youtu.be/'+esc(item.id||item.videoId));$('song-actions').showModal();};
  const undoAdd = async (itemId,add,buttons) => {try{const response=await api('/queue/remove',{method:'POST',body:JSON.stringify({itemId})});if(response.status===401)return forgetToken('Your party token expired.');if(!response.ok)throw new Error('Request failed');if(add){add.textContent='＋';add.classList.remove('done');}buttons.forEach(button=>button.disabled=false);lastStatus='';await refresh();showToast('Removed from queue');}catch{showToast('Could not update queue',true);}};
  const queueSong = async (item,path,label,sourceRow,sourceButton) => {const row=sourceRow||[...document.querySelectorAll('.result')].find(candidate=>candidate.dataset.videoId===item.id);const buttons=[...(row?[...row.querySelectorAll('button')]:[]),...(sourceButton?[sourceButton]:[])];const add=row&&row.querySelector('.quick-add'),payload=itemPayload(item),note=duplicateNote(item);let succeeded=false;buttons.forEach(button=>button.disabled=true);try{const response=await api(path,{method:'POST',body:JSON.stringify(payload)});if(response.status===401)return forgetToken('Your party token expired.');if(!response.ok)throw new Error('Request failed');succeeded=true;const verb=label==='Added'?'Added “'+(item.title||item.id)+'” to queue':label+' “'+(item.title||item.id)+'”';if(note)showUndoToast((note.startsWith('Another')?'Added — ':'Added again — ')+(note==='Playing now'?'this song is playing now.':note.charAt(0).toLowerCase()+note.slice(1)+'.'),()=>undoAdd(payload.itemId,add,buttons));else if(label==='Added'){const data=await response.json().catch(()=>null);if(data&&data.playing)showToast('Added — playing now.');else if(data&&typeof data.position==='number')showToast('Added — currently #'+(data.position+1)+' in queue.');else showToast(verb);}else showToast(verb);if(add){add.textContent=label;add.classList.add('done');}lastStatus='';await refresh();}catch(error){showToast('Could not update queue',true);}finally{if(!succeeded)buttons.forEach(button=>button.disabled=false);if(sourceButton)sourceButton.disabled=false;}};
  $('action-add').addEventListener('click',(event)=>{$('song-actions').close();if(selectedSong)queueSong(selectedSong,'/queue','Added',undefined,event.currentTarget);});
  $('action-next').addEventListener('click',(event)=>{$('song-actions').close();if(selectedSong)queueSong(selectedSong,'/queue/next','Playing next:',undefined,event.currentTarget);});
  // Undo restores someone else's song, so it keeps their name and key.
  const requeueInterrupted = async (item) => {try{const response=await api('/queue/next',{method:'POST',body:JSON.stringify({...itemPayload({...item,id:item.videoId}),requestedBy:item.requestedBy,pitchSemitones:Number(item.pitchSemitones)||0})});if(response.status===401)return forgetToken('Your party token expired.');if(!response.ok)throw new Error('Request failed');lastStatus='';await refresh();showToast('Back at the front of the queue');}catch{showToast('Could not update queue',true);}};
  const playNow = async(path,body,title,statusId,source) => { const interrupted=currentItem; if(source)source.disabled=true; try{const response=await api(path,{method:'POST',body:JSON.stringify(body)});if(response.status===401)return forgetToken('Your party token expired.');if(!response.ok)throw new Error('Request failed');lastStatus='';await refresh();if(interrupted)showUndoToast('Now playing “'+(title||'')+'”',()=>requeueInterrupted(interrupted));else showToast('Playing now.');setStatus(statusId,'Playing now.')}catch{showToast('Could not update queue',true);setStatus(statusId,'Command failed — playback state unchanged.',true)}finally{if(source)source.disabled=false;} };
  $('action-now').addEventListener('click',(event)=>{$('song-actions').close();if(selectedSong)playNow('/queue/play-now',itemPayload(selectedSong),(selectedSong.title||selectedSong.id),'search-status',event.currentTarget);});
  $('action-cancel').addEventListener('click',()=>$('song-actions').close());
  $('toast-undo').addEventListener('click',()=>{const undo=undoState;hideUndo();clearTimeout(toastTimer);$('toast').hidden=true;if(undo)void undo();});
  $('clear-queue').addEventListener('click',()=>{$('clear-queue-confirm-title').textContent='Clear all '+queueLength+' waiting '+(queueLength===1?'song':'songs')+'?';$('clear-queue-confirm').showModal();});
  $('clear-queue-cancel').addEventListener('click',()=>$('clear-queue-confirm').close());
  $('clear-queue-confirm-button').addEventListener('click',(event)=>{$('clear-queue-confirm').close();control('/queue/clear',null,'Queue cleared','queue-status',event.currentTarget);});

  const itemDetails = (item) => [item.channel,item.duration,item.requestedBy?'Requested by '+item.requestedBy:''].filter(Boolean).map(esc).join(' · ');
  const queueSource = (item) => [item.channel,item.duration].filter(Boolean).map(esc).join(' · ');
  // Same rule the controller uses to tell singers apart.
  const singerKey = (name) => String(name||'').trim().replace(/\\s+/g,' ').toLowerCase();
  const isMine = (item) => !!item&&!!singerKey(guestName)&&singerKey(item.requestedBy)===singerKey(guestName);
  const queueRequester = (item) => isMine(item)?'Your song':item.requestedBy?'Requested by '+item.requestedBy:'';
  const waitText = (seconds) => seconds<60?'less than a minute':'about '+Math.round(seconds/60)+' min';
  const pageTitle = document.title;
  let alertedItemId = null;
  const renderTurn = (status) => {
    const upcoming=status.upcoming||[];
    const index=upcoming.findIndex(entry=>isMine((status.queue||[]).find(item=>item.itemId===entry.itemId)));
    const singing=isMine(status.current),next=!singing&&index===0;
    const text=singing?'🎤 You’re up — sing!':index<0?'':next?'🎤 You’re next — '+waitText(upcoming[0].startsInSeconds):'You’re up in '+(index+1)+' songs, '+waitText(upcoming[index].startsInSeconds);
    const node=$('turn');
    node.hidden=!text;
    if(node.textContent!==text)node.textContent=text;
    node.classList.toggle('soon',singing||next);
    $('controller-shell').classList.toggle('has-turn',!!text);
    document.title=singing?'🎤 You’re up!':next?'🎤 You’re next!':pageTitle;
    if(!next){if(!singing)alertedItemId=null;return;}
    if(alertedItemId===upcoming[0].itemId)return;
    alertedItemId=upcoming[0].itemId;
    if(typeof navigator==='object'&&navigator&&typeof navigator.vibrate==='function')navigator.vibrate([200,100,200]);
    if($('toast').hidden)showToast('You’re next! Get ready to sing.');
  };
  $('turn').addEventListener('click',()=>showPanel('queue'));
  const signedPitch = (value) => { const n=Number(value)||0; return n<0?'−'+Math.abs(n):String(n); };
  const pitchLabel = (value) => 'Key: '+signedPitch(value);
  const queueCard = (item,index,total) => '<div class="queued'+(isMine(item)?' mine':'')+'"><span class="position">'+(index+1)+'</span><button class="queue-main" type="button" data-item-id="'+esc(item.itemId)+'" aria-label="More actions for '+esc(item.title||item.videoId)+'"><span class="title">'+esc(item.title||item.videoId)+'</span><span class="sub queue-source">'+queueSource(item)+'</span><span class="sub queue-requester">'+esc(queueRequester(item))+'</span>'+(Number(item.pitchSemitones||0)===0?'':'<span class="queue-key">Key '+signedPitch(item.pitchSemitones)+'</span>')+'</button><button class="secondary queue-more" type="button" data-item-id="'+esc(item.itemId)+'" aria-label="More actions for '+esc(item.title||item.videoId)+'">⋯</button></div>';
  const historyCard = (item) => '<div class="history-item"><span class="meta"><span class="title">'+esc(item.title||item.videoId)+'</span><span class="sub">'+itemDetails(item)+'</span></span><span class="sub">'+(item.reason==='ended'?'finished':item.reason==='failed'?'couldn’t play':item.reason)+'</span></div>';
  let lastStatus='', lastQueue='', lastHistory='', pitchEpoch=0;const pendingPitchWrites=new Map();
  const renderPitch = (value,available) => {const n=Number(value)||0;const stepDown=$('pitch-down'),stepUp=$('pitch-up'),valueBtn=$('pitch-value');valueBtn.textContent=available?pitchLabel(n):'Key controls unavailable — no song';for(const node of [stepDown,stepUp,valueBtn])node.disabled=!available;stepDown.disabled=stepDown.disabled||n<=-6;stepUp.disabled=stepUp.disabled||n>=6;valueBtn.disabled=valueBtn.disabled||n===0;stepDown.setAttribute('aria-label',n<=-6?'Already at the lowest key (−6 semitones)':'Lower key one semitone');stepUp.setAttribute('aria-label',n>=6?'Already at the highest key (+6 semitones)':'Raise key one semitone');valueBtn.setAttribute('aria-label',!available?'Key controls unavailable — no song':n===0?'Key is at the original pitch — tap to reset':'Key: '+signedPitch(n)+' semitones — tap to reset to 0');};
  const renderStatus = (status) => {const current=status.current;const playback=status.playback||{};const fresh=playback.connected===true;const state=playback.state||'idle';currentItemId=current&&current.itemId||null;currentItem=current||null;volume=typeof playback.volume==='number'?playback.volume:volume;observedPlayback=fresh?state:'unavailable';let nowDetail='Search for a song',nowState='Search for a song';if(current){if(!fresh){nowDetail=playerOffline;nowState=nowDetail;}else if(state==='loading'){nowDetail='Loading…';nowState='Loading…';}else if(state==='playing'){nowDetail='Now playing · '+itemDetails(current);nowState='Playing';}else if(state==='paused'){nowDetail='Paused · '+itemDetails(current);nowState='Paused';}else if(state==='ended'){nowDetail='Song ended — waiting for the next song.';nowState='Song ended — waiting for the next song.';}else if(state==='error'&&playback.offline){nowDetail='No internet — waiting for it to come back.';nowState=nowDetail;}else if(state==='error'&&playback.skipping){nowDetail='Couldn’t play this one — skipping to the next song…';nowState=nowDetail;}else if(state==='error'){nowDetail='Something went wrong on the TV. Try Skip.';nowState=nowDetail;}else{nowDetail='Waiting for the player…';nowState=nowDetail;}}$('now-playing').innerHTML=current?'<b>'+esc(current.title||current.videoId)+'</b><span>'+esc(nowDetail)+'</span>':'<b>Nothing playing</b><span>'+esc(nowDetail)+'</span>';$('hero-title').textContent=current?(current.title||current.videoId):'Nothing playing';$('hero-state').textContent=nowState;const toggle=$('control-toggle');if(fresh&&state==='playing'){toggle.disabled=false;toggle.textContent='⏸';toggle.setAttribute('aria-label','Pause playback');}else if(fresh&&state==='paused'){toggle.disabled=false;toggle.textContent='▶';toggle.setAttribute('aria-label','Resume playback');}else{toggle.disabled=true;toggle.textContent='…';toggle.setAttribute('aria-label','Playback state unavailable');}if(!fresh)setStatus('control-status',playerOffline,true);else if(state==='error'&&playback.offline)setStatus('control-status','The host computer can’t reach YouTube. The song will play once it can.',true);else if(state==='error'&&playback.skipping)setStatus('control-status','Couldn’t play this one: '+(playback.error||'unknown error'),true);else if(state==='error')setStatus('control-status',(playback.error||'Something went wrong on the TV.')+' Try Skip to continue.',true);else setStatus('control-status','',false);const queue=status.queue||[];const history=status.history||[];queuedItems=queue;queueLength=queue.length;const queueKey=JSON.stringify(queue);if(queueKey!==lastQueue){lastQueue=queueKey;$('queue-list').innerHTML=queue.length?queue.map((item,index)=>queueCard(item,index,queue.length)).join(''):'<div class="queue-empty">The queue is empty. Add a song from Search.</div>';}$('clear-queue').hidden=!queue.length;const historyKey=JSON.stringify(history);if(historyKey!==lastHistory){lastHistory=historyKey;$('history-list').innerHTML=history.length?history.map(historyCard).join(''):'<div class="queue-empty">Songs you finish or skip will appear here.</div>';}$('history-count').textContent=history.length+(history.length===1?' song':' songs');$('queue-count').textContent=queue.length+(queue.length===1?' song':' songs');$('queue-badge').textContent=String(queue.length);$('queue-badge').hidden=!queue.length;const autoKj=!(status.autoKj&&status.autoKj.enabled===false);const kjToggle=$('auto-kj-toggle');if(kjToggle.checked!==autoKj)kjToggle.checked=autoKj;$('queue-note').textContent=autoKj?'Auto-KJ gives everyone a turn — tap ⋯ on a song to reorder.':'Auto-KJ is off. New songs are added to the end.';const itemPending=current?pendingPitchWrites.get(current.itemId):undefined;if(current){const canonicalPitch=Number(current.pitchSemitones)||0;// An in-flight pitch write for this exact item is newer than canonical status:
// keep the pending value until its own response lands (never roll back display).
const displayed=itemPending!==undefined?itemPending.value:canonicalPitch;currentPitchValue=displayed;renderPitch(displayed,fresh)}else {currentPitchValue=0;renderPitch(0,false);}};
  const pitchWrite = async(itemId,value,myEpoch) => {pendingPitchWrites.set(itemId,{value,epoch:myEpoch});try{const response=await api('/control/pitch',{method:'POST',body:JSON.stringify({itemId,pitchSemitones:value})});if(response.status===401)return forgetToken('Your party token expired.');if(!response.ok){if(pitchEpoch===myEpoch)showToast('Could not change the key',true);return;}lastStatus='';await refresh().catch(()=>{});}catch{if(pitchEpoch===myEpoch)showToast('Could not change the key',true);}finally{const entry=pendingPitchWrites.get(itemId);if(entry&&entry.epoch===myEpoch){pendingPitchWrites.delete(itemId);lastStatus='';refresh().catch(()=>{});}}};
  async function refresh(){if(!token||refreshInFlight)return;refreshInFlight=true;try{const response=await api('/status');if(response.status===401)return forgetToken('Your party token expired.');if(!response.ok)throw new Error('Status unavailable');handleStatus(await response.json());}catch{showDisconnected();}finally{refreshInFlight=false;}}
  const handleStatus=(status)=>{const next=JSON.stringify({c:status.current,q:status.queue,u:status.upcoming,h:status.history,p:status.playback,k:status.autoKj&&status.autoKj.enabled});if(next===lastStatus)return;lastStatus=next;renderStatus(status);renderTurn(status);refreshDuplicates();};
  let refreshInFlight=false;
  $('queue-list').addEventListener('click',(event)=>{const button=event.target.closest('button');if(!button||button.disabled)return;const itemId=button.dataset.itemId;if(!itemId)return;selectedQueueItem=queuedItems.find(item=>item.itemId===itemId)||null;if(!selectedQueueItem)return;openSongActions(selectedQueueItem);});
  const queueItemAction=(path,body,message,button)=>{$('song-actions').close();const item=selectedQueueItem;selectedQueueItem=null;if(item)return control(path,body,message,'queue-status',button);};
  $('queue-item-play').addEventListener('click',(event)=>{const item=selectedQueueItem;if(!item)return;selectedQueueItem=null;$('song-actions').close();playNow('/queue/play',{itemId:item.itemId},(item.title||item.videoId),'queue-status',event.currentTarget);});
  $('queue-item-up').addEventListener('click',(event)=>{const item=selectedQueueItem;if(!item)return;const index=queuedItems.findIndex(entry=>entry.itemId===item.itemId);if(index<=0)return;queueItemAction('/queue/move',{itemId:item.itemId,position:index-1},'Order changed manually',event.currentTarget);});
  $('queue-item-down').addEventListener('click',(event)=>{const item=selectedQueueItem;if(!item)return;const index=queuedItems.findIndex(entry=>entry.itemId===item.itemId);if(index<0||index>=queuedItems.length-1)return;queueItemAction('/queue/move',{itemId:item.itemId,position:index+1},'Order changed manually',event.currentTarget);});
  $('queue-item-remove').addEventListener('click',(event)=>{const item=selectedQueueItem;if(!item)return;queueItemAction('/queue/remove',{itemId:item.itemId},'Removed from queue',event.currentTarget);});
  const queueItemPitchStep=(delta)=>{const item=selectedQueueItem;if(!item)return;const pending=Math.max(-6,Math.min(6,(Number(item.pitchSemitones)||0)+delta));if(pending===(Number(item.pitchSemitones)||0))return;const epoch=++pitchEpoch;item.pitchSemitones=pending;lastQueue='';$('queue-item-pitch-value').textContent=pitchLabel(pending);$('queue-item-pitch-down').disabled=pending<=-6;$('queue-item-pitch-up').disabled=pending>=6;void pitchWrite(item.itemId,pending,epoch);};
  $('queue-item-pitch-down').addEventListener('click',()=>queueItemPitchStep(-1));
  $('queue-item-pitch-up').addEventListener('click',()=>queueItemPitchStep(1));
  $('queue-item-pitch-value').addEventListener('click',()=>{const item=selectedQueueItem;if(!item||(Number(item.pitchSemitones)||0)===0)return;const epoch=++pitchEpoch;item.pitchSemitones=0;lastQueue='';$('queue-item-pitch-value').textContent=pitchLabel(0);$('queue-item-pitch-down').disabled=false;$('queue-item-pitch-up').disabled=false;void pitchWrite(item.itemId,0,epoch);});
  const control = async(path,body,message='Command requested',statusId='control-status',source)=>{if(source)source.disabled=true;try{const response=await api(path,{method:'POST',body:body?JSON.stringify(body):undefined});if(response.status===401)return forgetToken('Your party token expired.');if(response.status===409&&path==='/control/skip'){showToast('Song changed — refreshed current song',true);lastStatus='';await refresh();setStatus(statusId,'Song changed — refreshed the current song.',true);return;}if(!response.ok)throw new Error();setStatus(statusId,message+' — waiting for player confirmation.');showToast(message+' — waiting for TV');lastStatus='';await refresh();}catch{setStatus(statusId,'Command failed — playback state unchanged.',true);showToast('Command failed',true);}finally{if(source)source.disabled=false;}};
  $('control-toggle').addEventListener('click',(event)=>{const button=event.currentTarget;if(observedPlayback==='playing')control('/control/pause',null,'Pause requested','control-status',button);else if(observedPlayback==='paused')control('/control/resume',null,'Resume requested','control-status',button);else setStatus('control-status',playerOffline,true);});
  $('control-skip').addEventListener('click',(event)=>{if(!currentItemId){setStatus('control-status','No displayed song to skip. Refreshing status.',true);refresh();return;}control('/control/skip',{expectedItemId:currentItemId},'Skip requested','control-status',event.currentTarget);});$('volume-down').addEventListener('click',(event)=>{const next=Math.max(0,Number((volume-.25).toFixed(2)));control('/control/volume',{volume:next},'Volume requested: '+Math.round(next*100)+'%','control-status',event.currentTarget);});$('volume-up').addEventListener('click',(event)=>{const next=Math.min(1,Number((volume+.25).toFixed(2)));control('/control/volume',{volume:next},'Volume requested: '+Math.round(next*100)+'%','control-status',event.currentTarget);});$('control-fullscreen').addEventListener('click',(event)=>control('/control/fullscreen',null,'Fullscreen requested','control-status',event.currentTarget));
  let currentPitchValue = 0;
  const stepCurrentPitch = (delta) => { if(!currentItemId){setStatus('control-status','No displayed song to retune. Refreshing status.',true);refresh();return;} const epoch=++pitchEpoch; const pending=Math.max(-6,Math.min(6,(currentPitchValue||0)+delta)); currentPitchValue=pending; renderPitch(pending,true); void pitchWrite(currentItemId,pending,epoch); };
  const resetCurrentPitch = () => { if(!currentItemId)return;const epoch=++pitchEpoch;currentPitchValue=0;renderPitch(0,true);void pitchWrite(currentItemId,0,epoch); };
  $('pitch-down').addEventListener('click',()=>stepCurrentPitch(-1));
  $('pitch-up').addEventListener('click',()=>stepCurrentPitch(1));
  $('pitch-value').addEventListener('click',()=>{if((currentPitchValue||0)!==0)resetCurrentPitch();});
$('auto-kj-toggle').addEventListener('change',async(event)=>{const input=event.currentTarget;const enabled=input.checked;input.disabled=true;try{const response=await api('/control/auto-kj',{method:'POST',body:JSON.stringify({enabled})});if(response.status===401)return forgetToken('Your party token expired.');if(!response.ok)throw new Error();lastStatus='';await refresh();showToast(enabled?'Auto-KJ on — everyone gets a turn':'Auto-KJ off — new songs go to the end');}catch{input.checked=!enabled;showToast('Could not change the setting',true);}finally{input.disabled=false;}});
  let statusWorker=null, fallbackTimer=0;
  const startWorker = () => { if(typeof Worker!=='function'||!token)return false; try{ if(!statusWorker){ statusWorker=new Worker('/guest-worker.js'); statusWorker.onmessage=(event)=>{const data=(event&&event.data)||{};if(data.type==='status')handleStatus(data.status);else if(data.type==='unauthorized')forgetToken('Your party token expired.');else if(data.type==='offline')showDisconnected();else if(data.type==='resync')setStatus('control-status','Reconnecting — updating the queue…',false);}; } statusWorker.postMessage({type:'start',token:token}); return true; }catch{ statusWorker=null; return false; } };
  const stopWorker = () => { if(statusWorker){try{statusWorker.terminate();}catch{} statusWorker=null; } };
  const startFallbackPolling = () => { if(!fallbackTimer)fallbackTimer=setInterval(refresh,2500); };
  const stopFallbackPolling = () => { if(fallbackTimer){clearTimeout(fallbackTimer);fallbackTimer=0;} };
  const resyncNow = () => { if(!token)return; if(statusWorker){try{statusWorker.postMessage({type:'resync'});}catch{}} refresh(); };
  const wakeTarget = (typeof window==='object'&&window&&typeof window.addEventListener==='function')?window:document;
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')resyncNow();});
  wakeTarget.addEventListener('online',resyncNow);
  wakeTarget.addEventListener('pageshow',(event)=>{if(event&&event.persisted)resyncNow();});
  if(token&&guestName)validateToken(); else showGate('',false);
  startFallbackPolling();
})();
</script>
</body></html>`;
}

/**
 * Dedicated Web Worker for the guest page. Phones throttle page timers to
 * roughly once a minute while backgrounded, but worker timers keep running,
 * so this worker keeps polling /status and pushes fresh queue and connection
 * state to the page. It also detects long timer gaps (phone slept) and tells
 * the page to show a reconnecting notice before the next poll lands.
 * Service Workers are not an option here: guests join over plain LAN HTTP,
 * which browsers refuse to register service workers on.
 */
export function guestWorker(): string {
    return `(() => {
  'use strict';
  let token = null, running = false, stopped = false, timer = 0, lastTick = 0, delay = 2500;
  const post = (message) => self.postMessage(message);
  async function poll() {
    if (!token) return;
    try {
      const response = await fetch('/status', { headers: { Authorization: 'Bearer ' + token } });
      if (response.status === 401) { post({ type: 'unauthorized' }); return; }
      if (!response.ok) throw new Error('status unavailable');
      post({ type: 'status', status: await response.json() });
      delay = 2500;
    } catch { post({ type: 'offline' }); delay = Math.min(delay * 2, 15000); }
  }
  async function loop() {
    while (!stopped) {
      const now = Date.now();
      if (lastTick && now - lastTick > 15000) post({ type: 'resync' });
      lastTick = now;
      await poll();
      await new Promise((resolve) => { timer = setTimeout(resolve, delay); });
    }
  }
  self.onmessage = (event) => {
    const data = (event && event.data) || {};
    if (data.type === 'start' && data.token) {
      token = data.token;
      if (stopped) { stopped = false; running = false; }
      if (!running) { running = true; void loop(); }
    } else if (data.type === 'resync') { void poll(); }
    else if (data.type === 'stop') { stopped = true; clearTimeout(timer); token = null; running = false; }
  };
})();
`;
}
