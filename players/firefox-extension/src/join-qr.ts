import qrcode from 'qrcode-generator';

export const JOIN_QR_ID = 'karaoke-join-qr';
/** Distance of the on-TV overlays from the screen edges. */
export const EDGE_OFFSET = 'clamp(12px,1.67vh,40px)';
/** Outer width of the QR card; wide enough for the "Mansion Karaoke" label. */
export const JOIN_QR_WIDTH = 'clamp(140px,23.5vh,520px)';
const IMAGE_SIZE = 'clamp(116px,19.45vh,430px)';

export function createJoinQrDataUrl(joinUrl: string): string {
    const qr = qrcode(0, 'M');
    qr.addData(joinUrl);
    qr.make();
    // 10px cells stay sharp at 4K; the 2-cell margin plus the white card around
    // it gives phones their quiet zone.
    return qr.createDataURL(10, 20);
}

export function installJoinQr(documentLike: Document, joinUrl: string): HTMLElement | null {
    const parent = documentLike.querySelector('.html5-video-player') ?? documentLike.body;
    if (!parent) return null;

    let host = documentLike.getElementById(JOIN_QR_ID) as HTMLElement | null;
    if (!host) {
        host = documentLike.createElement('div');
        host.id = JOIN_QR_ID;
        host.setAttribute('aria-label', 'Scan to join the karaoke queue');
        host.style.cssText = `position:absolute;top:${EDGE_OFFSET};right:${EDGE_OFFSET};z-index:2147483647;box-sizing:border-box;width:${JOIN_QR_WIDTH};padding:clamp(8px,1.1vh,26px) 4px;border-radius:clamp(10px,1.3vh,30px);background:rgba(255,255,255,.94);color:#111;text-align:center;font:700 clamp(12px,2.22vh,48px)/1.2 -apple-system,system-ui,sans-serif;overflow-wrap:anywhere;box-shadow:0 .3vh 1.4vh rgba(0,0,0,.5);pointer-events:none;`;
        const image = documentLike.createElement('img');
        image.alt = '';
        image.style.cssText = `display:block;width:${IMAGE_SIZE};height:${IMAGE_SIZE};margin:0 auto clamp(4px,.5vh,12px);image-rendering:pixelated;`;
        const label = documentLike.createElement('div');
        label.textContent = 'Scan to join';
        host.append(image, label);
    }
    const image = host.querySelector('img');
    if (image) image.src = createJoinQrDataUrl(joinUrl);
    if (host.parentElement !== parent) parent.appendChild(host);
    return host;
}
