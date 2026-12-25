import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';

export type HostStatus = { state: 'working' | 'running' | 'error'; message: string; percent?: number };

const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Mansion Karaoke</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#121212;color:#fff;font:18px system-ui,sans-serif}
main{width:min(90%,30rem);text-align:center}progress{width:100%;height:1rem;accent-color:#1ed760}p{color:#b3b3b3;line-height:1.5}
button{font:inherit;padding:.6rem 1.4rem;border:0;border-radius:999px;cursor:pointer}</style>
<main><h1>Mansion Karaoke</h1><p id="message" role="status">Starting…</p><progress id="bar" max="100"></progress><p><button id="quit" type="button">Quit</button></p></main>
<script>
const $=(id)=>document.getElementById(id);let done=false;
$('quit').onclick=async()=>{done=true;await fetch('quit',{method:'POST'}).catch(()=>{});$('message').textContent='Mansion Karaoke has stopped. You can close this page.';$('quit').hidden=$('bar').hidden=true;};
(async function tick(){if(done)return;try{const s=await(await fetch('status')).json();if(done)return;$('message').textContent=s.message;$('bar').hidden=s.state!=='working';
if(s.percent===undefined)$('bar').removeAttribute('value');else $('bar').value=s.percent;}catch{$('message').textContent='Mansion Karaoke is not running. You can close this page.';$('quit').hidden=$('bar').hidden=true;return;}setTimeout(tick,700);})();
</script></html>`;

/** Loopback-only progress and error page; there is no other window before Firefox exists. */
export class StatusPage {
    status: HostStatus = { state: 'working', message: 'Starting…' };
    url = '';
    private server: Server | null = null;
    private readonly secret = randomBytes(16).toString('hex');

    constructor(private readonly onQuit: () => void) {}

    listen(): Promise<void> {
        return new Promise((resolve, reject) => {
            this.server = createServer((request, response) => {
                const route = `${request.method} ${request.url}`;
                response.setHeader('Cache-Control', 'no-store');
                if (route === `GET /${this.secret}/`) {
                    response.setHeader('Content-Type', 'text/html; charset=utf-8');
                    response.end(PAGE);
                } else if (route === `GET /${this.secret}/status`) {
                    response.setHeader('Content-Type', 'application/json');
                    response.end(JSON.stringify(this.status));
                } else if (route === `POST /${this.secret}/quit`) {
                    response.end();
                    this.onQuit();
                } else {
                    response.statusCode = 404;
                    response.end();
                }
            });
            this.server.once('error', reject);
            this.server.listen(0, '127.0.0.1', () => {
                const address = this.server!.address();
                this.url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/${this.secret}/`;
                resolve();
            });
        });
    }

    close(): void { this.server?.close(); this.server?.closeAllConnections(); }
}
