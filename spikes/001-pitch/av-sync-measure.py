#!/usr/bin/env python3
"""Automated in-graph audio-delay measurement for the pitch POC.

Measures how much delay the pitch DSP adds to the audio path in real Firefox:

  - installs the packaged extension (temporary XPI) in an isolated headless
    Firefox and plays the official Big Buck Bunny YouTube upload;
  - a test-only MAIN-world probe (added to the XPI, NOT shipped) taps the
    media-element source and the processed output with analysers and
    cross-correlates amplitude envelopes to find the wet-path sample offset.
    METHOD CURRENTLY NOT CONVERGING in headless runs (analyser window timing
    nondeterminism); its JSON records the attempt, not a validated measurement.
    The trustworthy delay figure is the processor-reported latency plus a
    physical-output capture, run deliberately out-of-band;

Runs at several semitone settings. Reports the worklet's self-reported latency
alongside for comparison. NOT a listening-quality or device-output acceptance:
device/context output latency cancels in the delta only to the extent it is
equal for baseline and processed runs; the number is the in-graph DSP delay.

Usage:
  python av-sync-measure.py --geckodriver /path/to/geckodriver [--output out.json]
"""
import argparse, json, os, tempfile, time, zipfile
from pathlib import Path
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait

ROOT = Path(__file__).resolve().parents[2]
p = argparse.ArgumentParser(description=__doc__)
p.add_argument('--extension', type=Path, default=ROOT/'players/firefox-extension/dist')
p.add_argument('--output', type=Path, default=Path(__file__).with_name('av-sync-measure.json'))
p.add_argument('--geckodriver', default='geckodriver')
p.add_argument('--firefox', default='/Applications/Firefox.app/Contents/MacOS/firefox')
p.add_argument('--scratch', type=Path, default=Path(os.environ.get('TMPDIR', Path.home()/'.hermes/cache/scratch')))
p.add_argument('--semitones', default='3,-3,0', help='comma-separated settings to measure')
a = p.parse_args()
a.scratch.mkdir(parents=True, exist_ok=True)
targets=[int(s) for s in a.semitones.split(',')]

ADDON_ID='local-karaoke-player@localhost'
UUID='4eb84c91-78c9-4f42-8f6b-324b7b9f4290'

PROBE = r'''
(() => {
 const engine=globalThis[Symbol.for('@vkara/pitch-engine')];
 if (!engine) {document.documentElement.dataset.avProbe=JSON.stringify({error:'no engine'});return;}
 document.documentElement.dataset.avProbeInitial=JSON.stringify({contextCreated:!!engine._ctx});
 let taps=null;
 document.addEventListener('av-probe-arm',()=>{
  try{
   const ctx=engine._ctx, source=engine._sources.get(document.querySelector('video')), wet=engine._stretch?.node;
   if(!ctx||!source||!wet){document.documentElement.dataset.avProbe=JSON.stringify({error:'graph not active'});return;}
   if(!taps){
    taps={inA:ctx.createAnalyser(),outA:ctx.createAnalyser()};
    taps.inA.fftSize=16384;taps.outA.fftSize=16384;
    source.connect(taps.inA);wet.connect(taps.outA);
   }else{
    // The wet path may have been rebuilt since the last arm (worklet replaced
    // after discontinuity/bypass), leaving outA on a dead node. Reconnect both.
    try{taps.inA.disconnect();taps.outA.disconnect();}catch(e){}
    source.connect(taps.inA);wet.connect(taps.outA);
   }
   const N=taps.inA.fftSize;
   const inB=new Float32Array(N),outB=new Float32Array(N);
   // Inject ONE envelope transient: dip element volume, restore, then grab a
   // single 341ms frame pair straddling the restore step. Volume modulates the
   // MediaElementSource output without firing pause/seek lifecycle handlers.
   const v=document.querySelector('video');const v0=v.volume;
   setTimeout(()=>{v.volume=0.03;},300);
   setTimeout(()=>{v.volume=v0;},750);
   setTimeout(()=>{
    taps.inA.getFloatTimeDomainData(inB);taps.outA.getFloatTimeDomainData(outB);
    finish(Array.from(inB),Array.from(outB));
   },900);
   // Correlate ENVELOPES of the single frame pair. A pitch-shifted output is
   // not a time-shifted raw waveform; the |amplitude| envelope is preserved by
   // transposition, so its lag is the true in-graph delay. Bounded to 60ms.
   const finish=(inW,outW)=>{
    const env=b=>{const e=new Float32Array(b.length);for(let i=0;i<b.length;i++)e[i]=Math.abs(b[i]);
     const s=new Float32Array(e.length);const W=64;let acc=0;
     for(let i=0;i<e.length;i++){acc+=e[i];if(i>=W)acc-=e[i-W];s[i]=acc/Math.min(i+1,W);}return s;};
    const iv=env(inW),ov=env(outW);
    let inVar=0,outVar=0;
    for(let i=0;i<N;i++){inVar+=(iv[i]-iv[0])*(iv[i]-iv[0]);outVar+=(ov[i]-ov[0])*(ov[i]-ov[0]);}
    if(inVar<1e-6||outVar<1e-6){document.documentElement.dataset.avProbe=JSON.stringify({error:'flat envelope; volume steps not visible at taps',inVar,outVar});return;}
    let bestLag=null,bestVal=-1e9,secondVal=-1e9;
    const maxLag=Math.min(N-1,2880);
    for(let lag=0;lag<=maxLag;lag++){
     let acc=0;
     for(let i=lag;i<N;i++){acc+=iv[i]*ov[i-lag];}
     if(acc>bestVal){secondVal=bestVal;bestVal=acc;bestLag=lag;}else if(acc>secondVal){secondVal=acc;}
    }
    const sr=ctx.sampleRate;
    document.documentElement.dataset.avProbe=JSON.stringify({
     delaySamples:bestLag, delayMs:bestLag!==null?+(bestLag/sr*1000).toFixed(2):null,
     peakQuality:+(bestVal/Math.max(1e-9,secondVal)).toFixed(3),
     sampleRate:sr, frames:1, fftSize:N,
     status:engine.getStatus().status, semitones:engine.getStatus().semitones,
     reportedLatencyMs:engine.getStatus().processorLatencyMs});
   };
  }catch(e){document.documentElement.dataset.avProbe=JSON.stringify({error:String(e)});}
 });
})()'''

CONTENT = r'''
document.addEventListener('av-probe-install',()=>{const s=document.createElement('script');s.src=browser.runtime.getURL('av-probe.js');s.onload=()=>document.documentElement.dataset.avProbeInstalled='true';s.onerror=()=>document.documentElement.dataset.avProbeInstalled='error';document.head.appendChild(s);},{once:true});
'''

report={'method':'in-graph cross-correlation of source vs processed analyser taps in real Firefox; added AV offset = audio-path delay since video is not delayed',
        'notValidated':['listening quality','device/speaker output latency','Bluetooth behaviour','long-run drift'],
        'videoId':'aqz-KE-bpKQ','settings':targets,'measurements':[]}

with tempfile.TemporaryDirectory(prefix='pitch-av-',dir=a.scratch) as work:
    xpi=Path(work)/'pitch.xpi'
    with zipfile.ZipFile(xpi,'w',zipfile.ZIP_DEFLATED) as z:
        for f in sorted(a.extension.rglob('*')):
            if f.is_file() and f.name!='manifest.json': z.write(f,f.relative_to(a.extension))
        m=json.loads((a.extension/'manifest.json').read_text())
        m.setdefault('web_accessible_resources',[]).append('av-probe.js')
        m['content_scripts'][0]['js'].append('av-probe-content.js')
        z.writestr('manifest.json',json.dumps(m))
        z.writestr('av-probe.js',PROBE)
        z.writestr('av-probe-content.js',CONTENT)
    o=Options();o.add_argument('-headless');o.binary_location=a.firefox
    o.set_preference('extensions.webextensions.uuids',json.dumps({ADDON_ID:UUID}))
    o.set_preference('media.autoplay.default',0);o.set_preference('media.autoplay.blocking_policy',0)
    o.set_preference('media.volume_scale','0.0')  # physical output muted; taps read the graph, not the speakers
    o.set_preference('browser.shell.checkDefaultBrowser',False)
    d=webdriver.Firefox(options=o,service=Service(a.geckodriver,service_args=['--profile-root',str(a.scratch),'--allow-system-access'],log_output=str(Path(work)/'gecko.log')))
    try:
        d.set_page_load_timeout(45)
        report['addonInstalled']=d.install_addon(str(xpi),temporary=True)
        d.get('https://www.youtube.com/watch?v=aqz-KE-bpKQ')
        wait=WebDriverWait(d,30)
        wait.until(lambda x:x.find_elements('css selector','.ytp-play-button'))
        time.sleep(8)
        d.find_element('css selector','.ytp-play-button').click();time.sleep(.4)
        d.find_element('css selector','.ytp-play-button').click()
        if d.execute_script('return document.querySelector("video")?.paused'):
            d.find_element('css selector','.ytp-play-button').click()
        time.sleep(1)
        # arm the probe via its content-script injector
        d.execute_script('document.dispatchEvent(new Event("av-probe-install"))')
        wait.until(lambda x:x.execute_script('return document.documentElement.dataset.avProbeInstalled') is not None)
        installed=d.execute_script('return document.documentElement.dataset.avProbeInstalled')
        if installed!='true': raise RuntimeError('probe blocked: '+str(installed))
        initial=json.loads(d.execute_script('return document.documentElement.dataset.avProbeInitial'))
        if initial.get('contextCreated'): print('note: context already existed before first arm (probe installed after session)')
        # open debug page via chrome-context navigation (disposable test profile)
        watch=d.current_window_handle
        d.switch_to.new_window('tab')
        d.set_context('chrome')
        ext_url=d.execute_script('const ids=JSON.parse(Services.prefs.getStringPref("extensions.webextensions.uuids"));return "moz-extension://"+ids[arguments[0]]+"/debug.html"',ADDON_ID)
        d.execute_script('gBrowser.selectedBrowser.loadURI(Services.io.newURI(arguments[0]), {triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()})',ext_url)
        d.set_context('content')
        wait.until(lambda x:x.find_elements('id','enable-btn'))
        debug=d.current_window_handle
        sel=d.find_element('id','tab-select')
        from selenium.webdriver.support.ui import Select
        opts=[o for o in Select(sel).options if 'Big Buck Bunny' in o.text or 'aqz-KE-bpKQ' in o.text]
        if opts: Select(sel).select_by_value(opts[0].get_attribute('value'))
        d.find_element('id','enable-btn').click();time.sleep(.5)
        for st in targets:
            inp=d.find_element('id','semitones');inp.clear();inp.send_keys(str(st))
            d.find_element('id','apply-btn').click()
            WebDriverWait(d,25).until(lambda x:(lambda s: s and s.get('semitones')==st and s.get('status')==('bypassed' if st==0 else 'applied'))(json.loads(d.find_element('id','pitch-status').text) if d.find_element('id','pitch-status').text.strip().startswith('{') else None))
            d.switch_to.window(watch)
            d.execute_script('document.dispatchEvent(new Event("av-probe-arm"))')
            time.sleep(2.0)
            raw=d.execute_script('return document.documentElement.dataset.avProbe')
            m=json.loads(raw) if raw else {'error':'no probe data'}
            report['measurements'].append({'semitones':st,**m})
            print('semitones',st,'->',json.dumps(m),flush=True)
            d.switch_to.window(debug)
        report['measurementsOk']=all('error' not in m for m in report['measurements'])
    finally:
        try: d.quit()
        except Exception: pass
        Path(work+'/gecko.log')
a.output.write_text(json.dumps(report,indent=2)+'\n')
print('saved',a.output)
if not report.get('measurementsOk'): raise SystemExit(1)
