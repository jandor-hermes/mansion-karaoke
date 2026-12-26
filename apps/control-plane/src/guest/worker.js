(() => {
    'use strict';
    let token = null,
        running = false,
        stopped = false,
        timer = 0,
        lastTick = 0,
        delay = 2500;
    const post = (message) => self.postMessage(message);
    async function poll() {
        if (!token) return;
        try {
            const response = await fetch('/status', {
                headers: { Authorization: 'Bearer ' + token },
            });
            if (response.status === 401) {
                post({ type: 'unauthorized' });
                return;
            }
            if (!response.ok) throw new Error('status unavailable');
            post({ type: 'status', status: await response.json() });
            delay = 2500;
        } catch {
            post({ type: 'offline' });
            delay = Math.min(delay * 2, 15000);
        }
    }
    async function loop() {
        while (!stopped) {
            const now = Date.now();
            if (lastTick && now - lastTick > 15000) post({ type: 'resync' });
            lastTick = now;
            await poll();
            await new Promise((resolve) => {
                timer = setTimeout(resolve, delay);
            });
        }
    }
    self.onmessage = (event) => {
        const data = (event && event.data) || {};
        if (data.type === 'start' && data.token) {
            token = data.token;
            if (stopped) {
                stopped = false;
                running = false;
            }
            if (!running) {
                running = true;
                void loop();
            }
        } else if (data.type === 'resync') {
            void poll();
        } else if (data.type === 'stop') {
            stopped = true;
            clearTimeout(timer);
            token = null;
            running = false;
        }
    };
})();
