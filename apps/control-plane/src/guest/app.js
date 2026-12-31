(() => {
    'use strict';
    const $ = (id) => document.getElementById(id);
    const esc = (value) =>
        String(value || '').replace(
            /[&<>"']/g,
            (char) =>
                ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
        );
    const tokenKey = 'karaoke-token-{{room}}';
    const nameKey = 'karaoke-name-{{room}}';
    const legacyTokenKey = 'karaoke-token';
    const recentKey = 'karaoke-recent-searches';
    let token = null,
        guestName = '',
        selectedSong = null,
        selectedQueueItem = null,
        allResults = [],
        queuedItems = [],
        visibleResults = 0,
        queueLength = 0,
        volume = 0.75,
        currentItemId = null,
        currentItem = null,
        observedPlayback = 'unavailable',
        toastTimer,
        suggestSequence = 0,
        searchSequence = 0;
    try {
        token = localStorage.getItem(tokenKey) || localStorage.getItem(legacyTokenKey);
        guestName = localStorage.getItem(nameKey) || '';
    } catch {}
    const scannedToken = new URLSearchParams(location.hash.slice(1)).get('token');
    if (scannedToken) {
        token = scannedToken;
        history.replaceState(null, '', location.pathname + location.search);
    }
    const api = (path, init) =>
        fetch(path, {
            ...init,
            headers: {
                Authorization: 'Bearer ' + token,
                'Content-Type': 'application/json',
                ...((init && init.headers) || {}),
            },
        });
    const setStatus = (id, message, error) => {
        const node = $(id);
        node.textContent = message || '';
        node.classList.toggle('error', !!error);
    };
    let undoState = null;
    const hideUndo = () => {
        undoState = null;
        $('toast-undo').hidden = true;
    };
    const showToast = (message, error) => {
        clearTimeout(toastTimer);
        hideUndo();
        const node = $('toast');
        $('toast-text').textContent = message;
        node.classList.toggle('error', !!error);
        node.hidden = false;
        toastTimer = setTimeout(() => {
            node.hidden = true;
        }, 2600);
    };
    const showUndoToast = (message, undo) => {
        clearTimeout(toastTimer);
        const node = $('toast');
        $('toast-text').textContent = message;
        node.classList.remove('error');
        node.hidden = false;
        undoState = undo;
        $('toast-undo').hidden = false;
        toastTimer = setTimeout(() => {
            node.hidden = true;
            hideUndo();
        }, 6000);
    };
    const showGate = (message, error) => {
        $('controller-shell').hidden = true;
        $('auth-gate').hidden = false;
        $('name-input').value = guestName;
        $('token-input').value = token || '';
        setStatus('token-status', message || '', !!error);
        setTimeout(() => $(guestName ? 'token-input' : 'name-input').focus(), 0);
    };
    const forgetToken = (message) => {
        token = null;
        stopWorker();
        try {
            localStorage.removeItem(tokenKey);
            localStorage.removeItem(legacyTokenKey);
        } catch {}
        showGate(message, true);
    };
    const playerOffline = 'The TV player is disconnected. Ask the host to check it.';
    const showDisconnected = () => {
        if (token && guestName) {
            $('auth-gate').hidden = true;
            $('controller-shell').hidden = false;
            $('guest-name').textContent = guestName;
        }
        setStatus(
            'control-status',
            'Can’t reach the party — retrying. Check that your phone is on the party Wi-Fi.',
            true,
        );
    };
    const validateToken = async () => {
        try {
            const response = await api('/status');
            if (response.status === 401) {
                forgetToken('That party token was not accepted.');
                return false;
            }
            if (!response.ok) throw new Error('Could not connect.');
            $('auth-gate').hidden = true;
            $('controller-shell').hidden = false;
            $('guest-name').textContent = guestName;
            try {
                localStorage.setItem(tokenKey, token);
                localStorage.setItem(nameKey, guestName);
                localStorage.removeItem(legacyTokenKey);
            } catch {}
            lastStatus = '';
            lastQueue = '';
            handleStatus(await response.json());
            if (startWorker()) stopFallbackPolling();
            else startFallbackPolling();
            return true;
        } catch {
            showDisconnected();
            return false;
        }
    };
    $('token-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        const enteredName = $('name-input').value.trim();
        const value = $('token-input').value.trim();
        if (!enteredName) {
            setStatus('token-status', 'Enter your name.', true);
            return;
        }
        if (!value) {
            setStatus('token-status', 'Enter a party token.', true);
            return;
        }
        guestName = enteredName;
        token = value;
        setStatus('token-status', 'Joining…');
        $('token-save').disabled = true;
        await validateToken();
        $('token-save').disabled = false;
    });
    $('change-token').addEventListener('click', () => {
        $('profile-guest').textContent = guestName
            ? 'Singing as ' + guestName
            : 'Not signed in yet.';
        $('profile-dialog').showModal();
    });
    $('profile-cancel').addEventListener('click', () => $('profile-dialog').close());
    $('profile-switch').addEventListener('click', () => {
        $('profile-dialog').close();
        showGate('Update your name or party token.', false);
    });

    const showPanel = (name) => {
        for (const panel of document.querySelectorAll('.panel'))
            panel.classList.toggle('active', panel.id === name + '-panel');
        for (const button of document.querySelectorAll('.bottom-nav button'))
            button.classList.toggle('active', button.dataset.panel === name);
        if (name === 'search') setTimeout(() => $('karaoke-search').focus(), 0);
    };
    $('bottom-nav').addEventListener('click', (event) => {
        const button = event.target.closest('[data-panel]');
        if (button) showPanel(button.dataset.panel);
    });

    const recent = () => {
        try {
            return JSON.parse(localStorage.getItem(recentKey) || '[]');
        } catch {
            return [];
        }
    };
    $('search-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        const query = $('karaoke-search').value.trim();
        if (!query) return;
        clearTimeout(suggestTimer);
        suggestSequence++;
        const generation = ++searchSequence;
        $('search-spinner').hidden = false;
        $('results').classList.add('searching');
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const timeout = controller ? setTimeout(() => controller.abort(), 12000) : null;
        $('search-suggestions').textContent = '';
        setStatus('search-status', 'Searching…');
        try {
            const response = await api('/search', {
                method: 'POST',
                body: JSON.stringify({ query }),
                ...(controller ? { signal: controller.signal } : {}),
            });
            if (generation !== searchSequence) return;
            if (response.status === 401) return forgetToken('Your party token expired.');
            if (!response.ok) throw new Error('Search failed');
            const page = await response.json();
            if (generation !== searchSequence) return;
            allResults = page.items || [];
            $('results').textContent = '';
            resultRows = [];
            visibleResults = 0;
            renderMore();
            const history = recent().filter((value) => value.toLowerCase() !== query.toLowerCase());
            try {
                localStorage.setItem(recentKey, JSON.stringify([query, ...history].slice(0, 8)));
            } catch {}
            setStatus(
                'search-status',
                allResults.length
                    ? allResults.length + ' results — ordered by YouTube relevance'
                    : 'No results found',
            );
        } catch (error) {
            if (generation !== searchSequence) return;
            setStatus(
                'search-status',
                error && error.name === 'AbortError'
                    ? 'Search timed out — keeping prior results.'
                    : (error && error.message) || 'Search failed',
                true,
            );
        } finally {
            if (timeout) clearTimeout(timeout);
            if (generation === searchSequence) {
                $('search-spinner').hidden = true;
                $('results').classList.remove('searching');
            }
        }
    });
    // Shown before adding, so a repeat is a choice rather than a surprise.
    const duplicateNote = (item) => {
        const queuedBy = (entry) =>
            'already queued' +
            (isMine(entry) ? ' by you' : entry.requestedBy ? ' by ' + entry.requestedBy : '');
        const sameVideo = (entry) => entry.videoId === item.id;
        const otherVersion = (entry) => isSameSong(entry.title || '', item.title || '');
        if (currentItem && sameVideo(currentItem)) return 'Playing now';
        const queued = queuedItems.find(sameVideo);
        if (queued) return 'A' + queuedBy(queued).slice(1);
        if (currentItem && otherVersion(currentItem)) return 'Another version is playing now';
        const similar = queuedItems.find(otherVersion);
        return similar ? 'Another version ' + queuedBy(similar) : '';
    };
    let resultRows = [];
    const resultHtml = (item, note) =>
        (item.thumbnail
            ? '<img src="' + esc(item.thumbnail) + '" alt="" loading="lazy">'
            : '<img alt="">') +
        '<span class="meta"><span class="title">' +
        esc(item.title || item.id) +
        '</span><span class="sub">' +
        esc(item.channel || '') +
        (item.duration ? ' · ' + esc(item.duration) : '') +
        '</span>' +
        (note ? '<span class="sub already">' + esc(note) + '</span>' : '') +
        '</span>';
    const refreshDuplicates = () => {
        for (const row of resultRows) {
            const note = duplicateNote(row.item);
            if (note !== row.note) {
                row.note = note;
                row.main.innerHTML = resultHtml(row.item, note);
            }
        }
    };
    const resultRow = (item) => {
        const row = document.createElement('div');
        row.className = 'result';
        row.dataset.videoId = item.id;
        const main = document.createElement('button');
        main.type = 'button';
        main.className = 'result-main';
        main.setAttribute('aria-label', 'More actions for ' + (item.title || item.id));
        const note = duplicateNote(item);
        main.innerHTML = resultHtml(item, note);
        resultRows.push({ item, main, note });
        main.addEventListener('click', () => openSongActions(item));
        const add = document.createElement('button');
        add.type = 'button';
        add.className = 'primary quick-add';
        add.textContent = '＋';
        add.setAttribute('aria-label', 'Add ' + (item.title || item.id) + ' to queue');
        add.addEventListener('click', () => queueSong(item, '/queue', 'Added', row));
        row.append(main, add);
        return row;
    };
    const renderMore = () => {
        const container = $('results');
        const end = Math.min(allResults.length, visibleResults + 10);
        for (const item of allResults.slice(visibleResults, end))
            container.appendChild(resultRow(item));
        visibleResults = end;
        $('result-count').textContent = visibleResults + ' of ' + allResults.length;
        $('load-more').hidden = visibleResults >= allResults.length;
    };
    $('load-more').addEventListener('click', renderMore);

    let suggestTimer;
    const suggestHtml = (values) =>
        values.length
            ? '<div class="suggest-label">Suggestions</div>' +
              values
                  .map(
                      (value) =>
                          '<button type="button" class="suggestion" data-value="' +
                          esc(value) +
                          '">' +
                          esc(value) +
                          '</button>',
                  )
                  .join('')
            : '';
    const showRecent = () => {
        $('search-suggestions').innerHTML = suggestHtml(recent().slice(0, 8));
    };
    const syncClear = () => {
        $('search-clear').hidden = !$('karaoke-search').value;
    };
    $('karaoke-search').addEventListener('focus', () => {
        if ($('karaoke-search').value.trim()) return;
        showRecent();
    });
    $('karaoke-search').addEventListener('input', syncClear);
    $('search-clear').addEventListener('click', () => {
        clearTimeout(suggestTimer);
        suggestSequence++;
        $('karaoke-search').value = '';
        syncClear();
        showRecent();
        $('karaoke-search').focus();
    });
    syncClear();
    $('karaoke-search').addEventListener('input', () => {
        clearTimeout(suggestTimer);
        const query = $('karaoke-search').value.trim();
        const sequence = ++suggestSequence;
        if (!query) {
            $('search-suggestions').textContent = '';
            return;
        }
        suggestTimer = setTimeout(async () => {
            try {
                const response = await api('/suggest?q=' + encodeURIComponent(query));
                if (!response.ok) throw new Error();
                const remote = (await response.json()).suggestions || [];
                if (sequence !== suggestSequence || $('karaoke-search').value.trim() !== query)
                    return;
                const seen = new Set();
                const values = [
                    ...recent().filter((value) =>
                        value.toLowerCase().startsWith(query.toLowerCase()),
                    ),
                    ...remote,
                ]
                    .filter((value) => {
                        const key = value.toLowerCase();
                        if (seen.has(key)) return false;
                        seen.add(key);
                        return true;
                    })
                    .slice(0, 8);
                $('search-suggestions').innerHTML = suggestHtml(values);
            } catch {
                if (sequence === suggestSequence) $('search-suggestions').textContent = '';
            }
        }, 250);
    });
    $('search-suggestions').addEventListener('click', (event) => {
        const button = event.target.closest('.suggestion');
        if (!button) return;
        $('karaoke-search').value = button.dataset.value || '';
        syncClear();
        $('search-suggestions').textContent = '';
        $('search-form').requestSubmit();
    });
    document.addEventListener('click', (event) => {
        if (!event.target.closest('.search-wrap')) $('search-suggestions').textContent = '';
    });

    const itemPayload = (item) => ({
        itemId:
            (globalThis.crypto &&
                typeof globalThis.crypto.randomUUID === 'function' &&
                globalThis.crypto.randomUUID()) ||
            Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10),
        videoId: item.id,
        title: item.title || item.id,
        requestedBy: guestName,
        ...(item.channel ? { channel: item.channel } : {}),
        ...(item.duration ? { duration: item.duration } : {}),
        ...(item.thumbnail ? { thumbnail: item.thumbnail } : {}),
    });
    const queueSheet = (item) => {
        const index = queuedItems.findIndex((entry) => entry.itemId === item.itemId);
        const total = queuedItems.length;
        const pitch = Number(item.pitchSemitones) || 0;
        const up = $('queue-item-up'),
            down = $('queue-item-down');
        up.disabled = index <= 0;
        down.disabled = index < 0 || index >= total - 1;
        up.setAttribute(
            'aria-label',
            index <= 0
                ? 'Already at the top of the queue'
                : 'Move ' + (item.title || item.videoId) + ' up',
        );
        down.setAttribute(
            'aria-label',
            index >= total - 1
                ? 'Already at the bottom of the queue'
                : 'Move ' + (item.title || item.videoId) + ' down',
        );
        const downBtn = $('queue-item-pitch-down'),
            upBtn = $('queue-item-pitch-up');
        downBtn.disabled = pitch <= -6;
        upBtn.disabled = pitch >= 6;
        downBtn.setAttribute(
            'aria-label',
            pitch <= -6 ? 'Already at the lowest key (−6)' : 'Lower key one semitone',
        );
        upBtn.setAttribute(
            'aria-label',
            pitch >= 6 ? 'Already at the highest key (+6)' : 'Raise key one semitone',
        );
        $('queue-item-pitch-value').textContent = pitchLabel(pitch);
        const note = $('queue-item-status');
        note.hidden = false;
        if (index <= 0) note.textContent = 'Already at the top of the queue';
        else if (index >= total - 1) note.textContent = 'Already at the bottom of the queue';
        else note.textContent = '';
        const pitchNote =
            pitch <= -6
                ? 'Already at the lowest key (−6).'
                : pitch >= 6
                  ? 'Already at the highest key (+6).'
                  : '';
        if (pitchNote)
            note.textContent = (note.textContent ? note.textContent + ' ' : '') + pitchNote;
        note.hidden = !note.textContent;
    };
    const openSongActions = (item) => {
        selectedSong = item;
        $('song-actions-title').textContent = item.title || item.id || item.videoId;
        const isQueueItem = !!item.itemId;
        ['action-add', 'action-next', 'action-now'].forEach((id) => ($(id).hidden = isQueueItem));
        [
            'queue-item-play',
            'queue-item-up',
            'queue-item-down',
            'queue-item-remove',
            'queue-item-pitch',
            'queue-item-status',
        ].forEach((id) => ($(id).hidden = !isQueueItem));
        const note = isQueueItem ? '' : duplicateNote(item);
        $('action-duplicate').textContent = note;
        $('action-duplicate').hidden = !note;
        if (isQueueItem) queueSheet(item);
        $('action-preview').setAttribute(
            'href',
            'https://youtu.be/' + esc(item.id || item.videoId),
        );
        $('song-actions').showModal();
    };
    const undoAdd = async (itemId, add, buttons) => {
        try {
            const response = await api('/queue/remove', {
                method: 'POST',
                body: JSON.stringify({ itemId }),
            });
            if (response.status === 401) return forgetToken('Your party token expired.');
            if (!response.ok) throw new Error('Request failed');
            if (add) {
                add.textContent = '＋';
                add.classList.remove('done');
            }
            buttons.forEach((button) => (button.disabled = false));
            lastStatus = '';
            await refresh();
            showToast('Removed from queue');
        } catch {
            showToast('Could not update queue', true);
        }
    };
    const queueSong = async (item, path, label, sourceRow, sourceButton) => {
        const row =
            sourceRow ||
            [...document.querySelectorAll('.result')].find(
                (candidate) => candidate.dataset.videoId === item.id,
            );
        const buttons = [
            ...(row ? [...row.querySelectorAll('button')] : []),
            ...(sourceButton ? [sourceButton] : []),
        ];
        const add = row && row.querySelector('.quick-add'),
            payload = itemPayload(item),
            note = duplicateNote(item);
        let succeeded = false;
        buttons.forEach((button) => (button.disabled = true));
        try {
            const response = await api(path, { method: 'POST', body: JSON.stringify(payload) });
            if (response.status === 401) return forgetToken('Your party token expired.');
            if (response.status === 409) {
                showToast('The queue is full. Try again after a few songs.', true);
                return;
            }
            if (!response.ok) throw new Error('Request failed');
            succeeded = true;
            const verb =
                label === 'Added'
                    ? 'Added “' + (item.title || item.id) + '” to queue'
                    : label + ' “' + (item.title || item.id) + '”';
            if (note)
                showUndoToast(
                    (note.startsWith('Another') ? 'Added — ' : 'Added again — ') +
                        (note === 'Playing now'
                            ? 'this song is playing now.'
                            : note.charAt(0).toLowerCase() + note.slice(1) + '.'),
                    () => undoAdd(payload.itemId, add, buttons),
                );
            else if (label === 'Added') {
                const data = await response.json().catch(() => null);
                if (data && data.playing) showToast('Added — playing now.');
                else if (data && typeof data.position === 'number')
                    showToast('Added — currently #' + (data.position + 1) + ' in queue.');
                else showToast(verb);
            } else showToast(verb);
            if (add) {
                add.textContent = label;
                add.classList.add('done');
            }
            lastStatus = '';
            await refresh();
        } catch {
            showToast('Could not update queue', true);
        } finally {
            if (!succeeded) buttons.forEach((button) => (button.disabled = false));
            if (sourceButton) sourceButton.disabled = false;
        }
    };
    $('action-add').addEventListener('click', (event) => {
        $('song-actions').close();
        if (selectedSong)
            queueSong(selectedSong, '/queue', 'Added', undefined, event.currentTarget);
    });
    $('action-next').addEventListener('click', (event) => {
        $('song-actions').close();
        if (selectedSong)
            queueSong(selectedSong, '/queue/next', 'Playing next:', undefined, event.currentTarget);
    });
    // Undo restores someone else's song, so it keeps their name and key.
    const requeueInterrupted = async (item) => {
        try {
            const response = await api('/queue/next', {
                method: 'POST',
                body: JSON.stringify({
                    ...itemPayload({ ...item, id: item.videoId }),
                    requestedBy: item.requestedBy,
                    pitchSemitones: Number(item.pitchSemitones) || 0,
                }),
            });
            if (response.status === 401) return forgetToken('Your party token expired.');
            if (!response.ok) throw new Error('Request failed');
            lastStatus = '';
            await refresh();
            showToast('Back at the front of the queue');
        } catch {
            showToast('Could not update queue', true);
        }
    };
    const playNow = async (path, body, title, statusId, source) => {
        const interrupted = currentItem;
        if (source) source.disabled = true;
        try {
            const response = await api(path, { method: 'POST', body: JSON.stringify(body) });
            if (response.status === 401) return forgetToken('Your party token expired.');
            if (!response.ok) throw new Error('Request failed');
            lastStatus = '';
            await refresh();
            if (interrupted)
                showUndoToast('Now playing “' + (title || '') + '”', () =>
                    requeueInterrupted(interrupted),
                );
            else showToast('Playing now.');
            setStatus(statusId, 'Playing now.');
        } catch {
            showToast('Could not update queue', true);
            setStatus(statusId, 'Command failed — playback state unchanged.', true);
        } finally {
            if (source) source.disabled = false;
        }
    };
    $('action-now').addEventListener('click', (event) => {
        $('song-actions').close();
        if (selectedSong)
            playNow(
                '/queue/play-now',
                itemPayload(selectedSong),
                selectedSong.title || selectedSong.id,
                'search-status',
                event.currentTarget,
            );
    });
    $('action-cancel').addEventListener('click', () => $('song-actions').close());
    $('toast-undo').addEventListener('click', () => {
        const undo = undoState;
        hideUndo();
        clearTimeout(toastTimer);
        $('toast').hidden = true;
        if (undo) void undo();
    });
    $('clear-queue').addEventListener('click', () => {
        $('clear-queue-confirm-title').textContent =
            'Clear all ' + queueLength + ' waiting ' + (queueLength === 1 ? 'song' : 'songs') + '?';
        $('clear-queue-confirm').showModal();
    });
    $('clear-queue-cancel').addEventListener('click', () => $('clear-queue-confirm').close());
    $('clear-queue-confirm-button').addEventListener('click', (event) => {
        $('clear-queue-confirm').close();
        control('/queue/clear', null, 'Queue cleared', 'queue-status', event.currentTarget);
    });

    /** Plain text: escape it before putting it in HTML. */
    const itemDetails = (item) =>
        [item.channel, item.duration, item.requestedBy ? 'Requested by ' + item.requestedBy : '']
            .filter(Boolean)
            .join(' · ');
    const queueSource = (item) =>
        [item.channel, item.duration].filter(Boolean).map(esc).join(' · ');
    // Same rule the controller uses to tell singers apart.
    const singerKey = (name) =>
        String(name || '')
            .trim()
            .replace(/\s+/g, ' ')
            .toLowerCase();
    const isMine = (item) =>
        !!item && !!singerKey(guestName) && singerKey(item.requestedBy) === singerKey(guestName);
    const queueRequester = (item) =>
        isMine(item) ? 'Your song' : item.requestedBy ? 'Requested by ' + item.requestedBy : '';
    const waitText = (seconds) =>
        seconds < 60 ? 'less than a minute' : 'about ' + Math.round(seconds / 60) + ' min';
    const pageTitle = document.title;
    let alertedItemId = null;
    const renderTurn = (status) => {
        const upcoming = status.upcoming || [];
        const index = upcoming.findIndex((entry) =>
            isMine((status.queue || []).find((item) => item.itemId === entry.itemId)),
        );
        const singing = isMine(status.current),
            next = !singing && index === 0;
        const text = singing
            ? '🎤 You’re up — sing!'
            : index < 0
              ? ''
              : next
                ? '🎤 You’re next — ' + waitText(upcoming[0].startsInSeconds)
                : 'You’re up in ' +
                  (index + 1) +
                  ' songs, ' +
                  waitText(upcoming[index].startsInSeconds);
        const node = $('turn');
        node.hidden = !text;
        if (node.textContent !== text) node.textContent = text;
        node.classList.toggle('soon', singing || next);
        $('controller-shell').classList.toggle('has-turn', !!text);
        document.title = singing ? '🎤 You’re up!' : next ? '🎤 You’re next!' : pageTitle;
        if (!next) {
            if (!singing) alertedItemId = null;
            return;
        }
        if (alertedItemId === upcoming[0].itemId) return;
        alertedItemId = upcoming[0].itemId;
        if (typeof navigator === 'object' && navigator && typeof navigator.vibrate === 'function')
            navigator.vibrate([200, 100, 200]);
        if ($('toast').hidden) showToast('You’re next! Get ready to sing.');
    };
    $('turn').addEventListener('click', () => showPanel('queue'));
    const signedPitch = (value) => {
        const n = Number(value) || 0;
        return n < 0 ? '−' + Math.abs(n) : String(n);
    };
    const pitchLabel = (value) => 'Key: ' + signedPitch(value);
    const queueCard = (item, index) =>
        '<div class="queued' +
        (isMine(item) ? ' mine' : '') +
        '"><span class="position">' +
        (index + 1) +
        '</span><button class="queue-main" type="button" data-item-id="' +
        esc(item.itemId) +
        '" aria-label="More actions for ' +
        esc(item.title || item.videoId) +
        '"><span class="title">' +
        esc(item.title || item.videoId) +
        '</span><span class="sub queue-source">' +
        queueSource(item) +
        '</span><span class="sub queue-requester">' +
        esc(queueRequester(item)) +
        '</span>' +
        (Number(item.pitchSemitones || 0) === 0
            ? ''
            : '<span class="queue-key">Key ' + signedPitch(item.pitchSemitones) + '</span>') +
        '</button><button class="secondary queue-more" type="button" data-item-id="' +
        esc(item.itemId) +
        '" aria-label="More actions for ' +
        esc(item.title || item.videoId) +
        '">⋯</button></div>';
    const historyCard = (item) =>
        '<div class="history-item"><span class="meta"><span class="title">' +
        esc(item.title || item.videoId) +
        '</span><span class="sub">' +
        esc(itemDetails(item)) +
        '</span></span><span class="sub">' +
        (item.reason === 'ended'
            ? 'finished'
            : item.reason === 'failed'
              ? 'couldn’t play'
              : item.reason) +
        '</span></div>';
    let lastStatus = '',
        lastQueue = '',
        lastHistory = '',
        pitchEpoch = 0;
    const pendingPitchWrites = new Map();
    const renderPitch = (value, available) => {
        const n = Number(value) || 0;
        const stepDown = $('pitch-down'),
            stepUp = $('pitch-up'),
            valueBtn = $('pitch-value');
        valueBtn.textContent = available ? pitchLabel(n) : 'Key controls unavailable — no song';
        for (const node of [stepDown, stepUp, valueBtn]) node.disabled = !available;
        stepDown.disabled = stepDown.disabled || n <= -6;
        stepUp.disabled = stepUp.disabled || n >= 6;
        valueBtn.disabled = valueBtn.disabled || n === 0;
        stepDown.setAttribute(
            'aria-label',
            n <= -6 ? 'Already at the lowest key (−6 semitones)' : 'Lower key one semitone',
        );
        stepUp.setAttribute(
            'aria-label',
            n >= 6 ? 'Already at the highest key (+6 semitones)' : 'Raise key one semitone',
        );
        valueBtn.setAttribute(
            'aria-label',
            !available
                ? 'Key controls unavailable — no song'
                : n === 0
                  ? 'Key is at the original pitch — tap to reset'
                  : 'Key: ' + signedPitch(n) + ' semitones — tap to reset to 0',
        );
    };
    const renderStatus = (status) => {
        const current = status.current;
        const playback = status.playback || {};
        const fresh = playback.connected === true;
        const state = playback.state || 'idle';
        currentItemId = (current && current.itemId) || null;
        currentItem = current || null;
        volume = typeof playback.volume === 'number' ? playback.volume : volume;
        observedPlayback = fresh ? state : 'unavailable';
        let nowDetail = 'Search for a song',
            nowState = 'Search for a song';
        if (current) {
            if (!fresh) {
                nowDetail = playerOffline;
                nowState = nowDetail;
            } else if (state === 'loading') {
                nowDetail = 'Loading…';
                nowState = 'Loading…';
            } else if (state === 'playing') {
                nowDetail = 'Now playing · ' + itemDetails(current);
                nowState = 'Playing';
            } else if (state === 'paused') {
                nowDetail = 'Paused · ' + itemDetails(current);
                nowState = 'Paused';
            } else if (state === 'ended') {
                nowDetail = 'Song ended — waiting for the next song.';
                nowState = 'Song ended — waiting for the next song.';
            } else if (state === 'error' && playback.offline) {
                nowDetail = 'No internet — waiting for it to come back.';
                nowState = nowDetail;
            } else if (state === 'error' && playback.skipping) {
                nowDetail = 'Couldn’t play this one — skipping to the next song…';
                nowState = nowDetail;
            } else if (state === 'error') {
                nowDetail = 'Something went wrong on the TV. Try Skip.';
                nowState = nowDetail;
            } else {
                nowDetail = 'Waiting for the player…';
                nowState = nowDetail;
            }
        }
        $('now-playing').innerHTML = current
            ? '<b>' +
              esc(current.title || current.videoId) +
              '</b><span>' +
              esc(nowDetail) +
              '</span>'
            : '<b>Nothing playing</b><span>' + esc(nowDetail) + '</span>';
        $('hero-title').textContent = current
            ? current.title || current.videoId
            : 'Nothing playing';
        $('hero-state').textContent = nowState;
        const toggle = $('control-toggle');
        if (fresh && state === 'playing') {
            toggle.disabled = false;
            toggle.textContent = '⏸';
            toggle.setAttribute('aria-label', 'Pause playback');
        } else if (fresh && state === 'paused') {
            toggle.disabled = false;
            toggle.textContent = '▶';
            toggle.setAttribute('aria-label', 'Resume playback');
        } else {
            toggle.disabled = true;
            toggle.textContent = '…';
            toggle.setAttribute('aria-label', 'Playback state unavailable');
        }
        if (!fresh) setStatus('control-status', playerOffline, true);
        else if (state === 'error' && playback.offline)
            setStatus(
                'control-status',
                'The host computer can’t reach YouTube. The song will play once it can.',
                true,
            );
        else if (state === 'error' && playback.skipping)
            setStatus(
                'control-status',
                'Couldn’t play this one: ' + (playback.error || 'unknown error'),
                true,
            );
        else if (state === 'error')
            setStatus(
                'control-status',
                (playback.error || 'Something went wrong on the TV.') + ' Try Skip to continue.',
                true,
            );
        else setStatus('control-status', '', false);
        const queue = status.queue || [];
        const history = status.history || [];
        queuedItems = queue;
        queueLength = queue.length;
        const queueKey = JSON.stringify(queue);
        if (queueKey !== lastQueue) {
            lastQueue = queueKey;
            $('queue-list').innerHTML = queue.length
                ? queue.map((item, index) => queueCard(item, index)).join('')
                : '<div class="queue-empty">The queue is empty. Add a song from Search.</div>';
        }
        $('clear-queue').hidden = !queue.length;
        const historyKey = JSON.stringify(history);
        if (historyKey !== lastHistory) {
            lastHistory = historyKey;
            $('history-list').innerHTML = history.length
                ? history.map(historyCard).join('')
                : '<div class="queue-empty">Songs you finish or skip will appear here.</div>';
        }
        $('history-count').textContent =
            history.length + (history.length === 1 ? ' song' : ' songs');
        $('queue-count').textContent = queue.length + (queue.length === 1 ? ' song' : ' songs');
        $('queue-badge').textContent = String(queue.length);
        $('queue-badge').hidden = !queue.length;
        const autoKj = !(status.autoKj && status.autoKj.enabled === false);
        const kjToggle = $('auto-kj-toggle');
        if (kjToggle.checked !== autoKj) kjToggle.checked = autoKj;
        $('queue-note').textContent = autoKj
            ? 'Auto-KJ gives everyone a turn — tap ⋯ on a song to reorder.'
            : 'Auto-KJ is off. New songs are added to the end.';
        const itemPending = current ? pendingPitchWrites.get(current.itemId) : undefined;
        if (current) {
            const canonicalPitch = Number(current.pitchSemitones) || 0; // An in-flight pitch write for this exact item is newer than canonical status:
            // keep the pending value until its own response lands (never roll back display).
            const displayed = itemPending !== undefined ? itemPending.value : canonicalPitch;
            currentPitchValue = displayed;
            renderPitch(displayed, fresh);
        } else {
            currentPitchValue = 0;
            renderPitch(0, false);
        }
    };
    const pitchWrite = async (itemId, value, myEpoch) => {
        pendingPitchWrites.set(itemId, { value, epoch: myEpoch });
        try {
            const response = await api('/control/pitch', {
                method: 'POST',
                body: JSON.stringify({ itemId, pitchSemitones: value }),
            });
            if (response.status === 401) return forgetToken('Your party token expired.');
            if (!response.ok) {
                if (pitchEpoch === myEpoch) showToast('Could not change the key', true);
                return;
            }
            lastStatus = '';
            await refresh().catch(() => {});
        } catch {
            if (pitchEpoch === myEpoch) showToast('Could not change the key', true);
        } finally {
            const entry = pendingPitchWrites.get(itemId);
            if (entry && entry.epoch === myEpoch) {
                pendingPitchWrites.delete(itemId);
                lastStatus = '';
                refresh().catch(() => {});
            }
        }
    };
    async function refresh() {
        if (!token || refreshInFlight) return;
        refreshInFlight = true;
        try {
            const response = await api('/status');
            if (response.status === 401) return forgetToken('Your party token expired.');
            if (!response.ok) throw new Error('Status unavailable');
            handleStatus(await response.json());
        } catch {
            showDisconnected();
        } finally {
            refreshInFlight = false;
        }
    }
    const handleStatus = (status) => {
        const next = JSON.stringify({
            c: status.current,
            q: status.queue,
            u: status.upcoming,
            h: status.history,
            p: status.playback,
            k: status.autoKj && status.autoKj.enabled,
        });
        if (next === lastStatus) return;
        lastStatus = next;
        renderStatus(status);
        renderTurn(status);
        refreshDuplicates();
    };
    let refreshInFlight = false;
    $('queue-list').addEventListener('click', (event) => {
        const button = event.target.closest('button');
        if (!button || button.disabled) return;
        const itemId = button.dataset.itemId;
        if (!itemId) return;
        selectedQueueItem = queuedItems.find((item) => item.itemId === itemId) || null;
        if (!selectedQueueItem) return;
        openSongActions(selectedQueueItem);
    });
    const queueItemAction = (path, body, message, button) => {
        $('song-actions').close();
        const item = selectedQueueItem;
        selectedQueueItem = null;
        if (item) return control(path, body, message, 'queue-status', button);
    };
    $('queue-item-play').addEventListener('click', (event) => {
        const item = selectedQueueItem;
        if (!item) return;
        selectedQueueItem = null;
        $('song-actions').close();
        playNow(
            '/queue/play',
            { itemId: item.itemId },
            item.title || item.videoId,
            'queue-status',
            event.currentTarget,
        );
    });
    $('queue-item-up').addEventListener('click', (event) => {
        const item = selectedQueueItem;
        if (!item) return;
        const index = queuedItems.findIndex((entry) => entry.itemId === item.itemId);
        if (index <= 0) return;
        queueItemAction(
            '/queue/move',
            { itemId: item.itemId, position: index - 1 },
            'Order changed manually',
            event.currentTarget,
        );
    });
    $('queue-item-down').addEventListener('click', (event) => {
        const item = selectedQueueItem;
        if (!item) return;
        const index = queuedItems.findIndex((entry) => entry.itemId === item.itemId);
        if (index < 0 || index >= queuedItems.length - 1) return;
        queueItemAction(
            '/queue/move',
            { itemId: item.itemId, position: index + 1 },
            'Order changed manually',
            event.currentTarget,
        );
    });
    $('queue-item-remove').addEventListener('click', (event) => {
        const item = selectedQueueItem;
        if (!item) return;
        queueItemAction(
            '/queue/remove',
            { itemId: item.itemId },
            'Removed from queue',
            event.currentTarget,
        );
    });
    const queueItemPitchStep = (delta) => {
        const item = selectedQueueItem;
        if (!item) return;
        const pending = Math.max(-6, Math.min(6, (Number(item.pitchSemitones) || 0) + delta));
        if (pending === (Number(item.pitchSemitones) || 0)) return;
        const epoch = ++pitchEpoch;
        item.pitchSemitones = pending;
        lastQueue = '';
        $('queue-item-pitch-value').textContent = pitchLabel(pending);
        $('queue-item-pitch-down').disabled = pending <= -6;
        $('queue-item-pitch-up').disabled = pending >= 6;
        void pitchWrite(item.itemId, pending, epoch);
    };
    $('queue-item-pitch-down').addEventListener('click', () => queueItemPitchStep(-1));
    $('queue-item-pitch-up').addEventListener('click', () => queueItemPitchStep(1));
    $('queue-item-pitch-value').addEventListener('click', () => {
        const item = selectedQueueItem;
        if (!item || (Number(item.pitchSemitones) || 0) === 0) return;
        const epoch = ++pitchEpoch;
        item.pitchSemitones = 0;
        lastQueue = '';
        $('queue-item-pitch-value').textContent = pitchLabel(0);
        $('queue-item-pitch-down').disabled = false;
        $('queue-item-pitch-up').disabled = false;
        void pitchWrite(item.itemId, 0, epoch);
    });
    const control = async (
        path,
        body,
        message = 'Command requested',
        statusId = 'control-status',
        source,
    ) => {
        if (source) source.disabled = true;
        try {
            const response = await api(path, {
                method: 'POST',
                body: body ? JSON.stringify(body) : undefined,
            });
            if (response.status === 401) return forgetToken('Your party token expired.');
            if (response.status === 409 && path === '/control/skip') {
                showToast('Song changed — refreshed current song', true);
                lastStatus = '';
                await refresh();
                setStatus(statusId, 'Song changed — refreshed the current song.', true);
                return;
            }
            if (!response.ok) throw new Error();
            setStatus(statusId, message + ' — waiting for player confirmation.');
            showToast(message + ' — waiting for TV');
            lastStatus = '';
            await refresh();
        } catch {
            setStatus(statusId, 'Command failed — playback state unchanged.', true);
            showToast('Command failed', true);
        } finally {
            if (source) source.disabled = false;
        }
    };
    $('control-toggle').addEventListener('click', (event) => {
        const button = event.currentTarget;
        if (observedPlayback === 'playing')
            control('/control/pause', null, 'Pause requested', 'control-status', button);
        else if (observedPlayback === 'paused')
            control('/control/resume', null, 'Resume requested', 'control-status', button);
        else setStatus('control-status', playerOffline, true);
    });
    $('control-skip').addEventListener('click', (event) => {
        if (!currentItemId) {
            setStatus('control-status', 'No displayed song to skip. Refreshing status.', true);
            refresh();
            return;
        }
        control(
            '/control/skip',
            { expectedItemId: currentItemId },
            'Skip requested',
            'control-status',
            event.currentTarget,
        );
    });
    $('volume-down').addEventListener('click', (event) => {
        const next = Math.max(0, Number((volume - 0.25).toFixed(2)));
        control(
            '/control/volume',
            { volume: next },
            'Volume requested: ' + Math.round(next * 100) + '%',
            'control-status',
            event.currentTarget,
        );
    });
    $('volume-up').addEventListener('click', (event) => {
        const next = Math.min(1, Number((volume + 0.25).toFixed(2)));
        control(
            '/control/volume',
            { volume: next },
            'Volume requested: ' + Math.round(next * 100) + '%',
            'control-status',
            event.currentTarget,
        );
    });
    $('control-fullscreen').addEventListener('click', (event) =>
        control(
            '/control/fullscreen',
            null,
            'Fullscreen requested',
            'control-status',
            event.currentTarget,
        ),
    );
    let currentPitchValue = 0;
    const stepCurrentPitch = (delta) => {
        if (!currentItemId) {
            setStatus('control-status', 'No displayed song to retune. Refreshing status.', true);
            refresh();
            return;
        }
        const epoch = ++pitchEpoch;
        const pending = Math.max(-6, Math.min(6, (currentPitchValue || 0) + delta));
        currentPitchValue = pending;
        renderPitch(pending, true);
        void pitchWrite(currentItemId, pending, epoch);
    };
    const resetCurrentPitch = () => {
        if (!currentItemId) return;
        const epoch = ++pitchEpoch;
        currentPitchValue = 0;
        renderPitch(0, true);
        void pitchWrite(currentItemId, 0, epoch);
    };
    $('pitch-down').addEventListener('click', () => stepCurrentPitch(-1));
    $('pitch-up').addEventListener('click', () => stepCurrentPitch(1));
    $('pitch-value').addEventListener('click', () => {
        if ((currentPitchValue || 0) !== 0) resetCurrentPitch();
    });
    $('auto-kj-toggle').addEventListener('change', async (event) => {
        const input = event.currentTarget;
        const enabled = input.checked;
        input.disabled = true;
        try {
            const response = await api('/control/auto-kj', {
                method: 'POST',
                body: JSON.stringify({ enabled }),
            });
            if (response.status === 401) return forgetToken('Your party token expired.');
            if (!response.ok) throw new Error();
            lastStatus = '';
            await refresh();
            showToast(
                enabled
                    ? 'Auto-KJ on — everyone gets a turn'
                    : 'Auto-KJ off — new songs go to the end',
            );
        } catch {
            input.checked = !enabled;
            showToast('Could not change the setting', true);
        } finally {
            input.disabled = false;
        }
    });
    let statusWorker = null,
        fallbackTimer = 0;
    const startWorker = () => {
        if (typeof Worker !== 'function' || !token) return false;
        try {
            if (!statusWorker) {
                statusWorker = new Worker('/guest-worker.js');
                statusWorker.onmessage = (event) => {
                    const data = (event && event.data) || {};
                    if (data.type === 'status') handleStatus(data.status);
                    else if (data.type === 'unauthorized') forgetToken('Your party token expired.');
                    else if (data.type === 'offline') showDisconnected();
                    else if (data.type === 'resync')
                        setStatus('control-status', 'Reconnecting — updating the queue…', false);
                };
            }
            statusWorker.postMessage({ type: 'start', token: token });
            return true;
        } catch {
            statusWorker = null;
            return false;
        }
    };
    const stopWorker = () => {
        if (statusWorker) {
            try {
                statusWorker.terminate();
            } catch {}
            statusWorker = null;
        }
    };
    const startFallbackPolling = () => {
        if (!fallbackTimer) fallbackTimer = setInterval(refresh, 2500);
    };
    const stopFallbackPolling = () => {
        if (fallbackTimer) {
            clearTimeout(fallbackTimer);
            fallbackTimer = 0;
        }
    };
    const resyncNow = () => {
        if (!token) return;
        if (statusWorker) {
            try {
                statusWorker.postMessage({ type: 'resync' });
            } catch {}
        }
        refresh();
    };
    const wakeTarget =
        typeof window === 'object' && window && typeof window.addEventListener === 'function'
            ? window
            : document;
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') resyncNow();
    });
    wakeTarget.addEventListener('online', resyncNow);
    wakeTarget.addEventListener('pageshow', (event) => {
        if (event && event.persisted) resyncNow();
    });
    if (token && guestName) validateToken();
    else showGate('', false);
    startFallbackPolling();
})();
