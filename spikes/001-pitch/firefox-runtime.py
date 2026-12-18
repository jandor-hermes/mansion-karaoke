#!/usr/bin/env python3
"""Packaged pitch POC smoke test in isolated Firefox via Selenium.
Not a listening, physical-output latency, real-ad, or lyric-sync acceptance test.
Usage: python firefox-runtime.py [--extension PATH] [--output PATH]
Requires selenium and geckodriver on PATH or --geckodriver PATH.
"""
import argparse
import json
import os
from pathlib import Path
import tempfile
import time
import traceback
import zipfile
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support.ui import Select

ROOT = Path(__file__).resolve().parents[2]
p = argparse.ArgumentParser(description=__doc__)
p.add_argument('--extension', type=Path, default=ROOT/'players/firefox-extension/dist')
p.add_argument('--output', type=Path, default=Path(__file__).with_name('firefox-results.json'))
p.add_argument('--geckodriver', default='geckodriver')
p.add_argument('--firefox', default='/Applications/Firefox.app/Contents/MacOS/firefox')
p.add_argument('--preset',choices=['quality','lowlatency'],default='quality',help='Test-only MAIN-world configuration override; not a production setting')
p.add_argument('--scratch', type=Path, default=Path(os.environ.get('TMPDIR',Path.home()/'.hermes/cache/scratch')))
a = p.parse_args()
a.scratch.mkdir(parents=True, exist_ok=True)
addon_id='local-karaoke-player@localhost'
uuid='4eb84c91-78c9-4f42-8f6b-324b7b9f4290'
report={'mode':'isolated headless Firefox; autoplay allowed; physical output muted by test preference',
        'notValidated':['listening quality','physical output AV latency','lyric synchronization','real advertisements','long-run drift'],
        'videoId':'aqz-KE-bpKQ','preset':a.preset,'testInstrumentation':'temporary XPI-only MAIN-world analyser taps and optional config override; not shipped','steps':[]}
probe_script = '''(() => {
 const engine=globalThis[Symbol.for('@vkara/pitch-engine')];
 if (!engine) {document.documentElement.dataset.pitchProbe=JSON.stringify({error:'no engine'});return;}
 if (PRESET === 'quality') engine._stretchConfig={blockMs:120,intervalMs:30,splitComputation:true};
 // lowlatency intentionally leaves the actual shipped prototype default intact.
 document.documentElement.dataset.pitchProbeInitial=JSON.stringify({contextCreated:!!engine._ctx,status:engine.getStatus()});
 let input=null,output=null;
 const rms=a=>{const b=new Float32Array(a.fftSize);a.getFloatTimeDomainData(b);return Math.sqrt(b.reduce((s,v)=>s+v*v,0)/b.length);};
 document.addEventListener('pitch-runtime-probe',()=>{
  try {
   const ctx=engine._ctx,source=engine._sources.get(document.querySelector('video')),wet=engine._stretch?.node;
   if(!ctx||!source||!wet){document.documentElement.dataset.pitchProbe=JSON.stringify({error:'no active graph'});return;}
   input ||= ctx.createAnalyser(); output ||= ctx.createAnalyser();
   source.connect(input);wet.connect(output);
   document.documentElement.dataset.pitchProbe=JSON.stringify({context:ctx.state,contextTime:ctx.currentTime,sampleRate:ctx.sampleRate,inputRms:rms(input),outputRms:rms(output)});
  } catch(e){document.documentElement.dataset.pitchProbe=JSON.stringify({error:String(e)});}
 });
})()'''.replace('PRESET',json.dumps(a.preset))

def snapshot(driver):
    return driver.execute_script('const v=document.querySelector("video");return {url:location.href,title:document.title,video:v&&{time:v.currentTime,rate:v.playbackRate,paused:v.paused,readyState:v.readyState,error:v.error&&v.error.message}}')

def step(name, data):
    report['steps'].append({'name':name,'data':data})
    print(name, json.dumps(data), flush=True)

def status(driver):
    try:
        text=driver.find_element('id','pitch-status').text
        return json.loads(text)
    except (ValueError, Exception):
        return None

with tempfile.TemporaryDirectory(prefix='pitch-firefox-',dir=a.scratch) as work:
    archive=Path(work)/'pitch.xpi'
    with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as z:
        for f in sorted(a.extension.rglob('*')):
            if f.is_file() and f.name!='manifest.json':z.write(f,f.relative_to(a.extension))
        manifest=json.loads((a.extension/'manifest.json').read_text())
        manifest.setdefault('web_accessible_resources',[]).append('runtime-probe.js')
        manifest['content_scripts'][0]['js'].append('runtime-probe-content.js')
        z.writestr('manifest.json',json.dumps(manifest))
        z.writestr('runtime-probe.js',probe_script)
        z.writestr('runtime-probe-content.js','''document.addEventListener('pitch-runtime-install',()=>{const s=document.createElement('script');s.src=browser.runtime.getURL('runtime-probe.js');s.onload=()=>document.documentElement.dataset.pitchProbeInstalled='true';s.onerror=()=>document.documentElement.dataset.pitchProbeInstalled='error';document.head.appendChild(s);},{once:true});''')
    options=Options(); options.add_argument('-headless');options.binary_location=a.firefox
    options.set_preference('extensions.webextensions.uuids',json.dumps({addon_id:uuid}))
    options.set_preference('media.autoplay.default',0)
    options.set_preference('media.autoplay.blocking_policy',0)
    options.set_preference('media.volume_scale','0.0')
    options.set_preference('browser.shell.checkDefaultBrowser',False)
    driver=None
    try:
        driver=webdriver.Firefox(options=options,service=Service(a.geckodriver,service_args=['--profile-root',str(a.scratch),'--allow-system-access'],log_output=str(Path(work)/'gecko.log')))
        driver.set_page_load_timeout(45)
        report['browserVersion']=driver.capabilities['browserVersion']
        report['addonInstalled']=driver.install_addon(str(archive),temporary=True)
        driver.get('https://www.youtube.com/watch?v=aqz-KE-bpKQ')
        watch=driver.current_window_handle
        wait=WebDriverWait(driver,25)
        wait.until(lambda d:d.find_elements('css selector','.ytp-play-button'))
        time.sleep(8)
        # Invoke real page handlers; direct WebDriver-sandbox play/context constructors
        # are not an adequate substitute for page-world execution in Firefox.
        driver.find_element('css selector','.ytp-play-button').click();time.sleep(.5)
        driver.find_element('css selector','.ytp-play-button').click();time.sleep(2)
        if driver.execute_script('return document.querySelector("video")?.paused'):
            driver.find_element('css selector','.ytp-play-button').click();time.sleep(1)
        baseline=snapshot(driver);time.sleep(2);later=snapshot(driver)
        step('baseline',{'before':baseline,'after':later})
        assert later['video']['time'] > baseline['video']['time']+.5,'baseline video is not progressing'
        driver.switch_to.new_window('tab');debug=driver.current_window_handle
        # Firefox restricts WebDriver content navigation to extension origins.
        # Use explicit system-access support only in this disposable test profile
        # to open the installed extension page through the browser's own chrome.
        driver.set_context('chrome')
        extension_url=driver.execute_script('const ids=JSON.parse(Services.prefs.getStringPref("extensions.webextensions.uuids"));return "moz-extension://"+ids[arguments[0]]+"/debug.html"',addon_id)
        driver.execute_script('gBrowser.selectedBrowser.loadURI(Services.io.newURI(arguments[0]), {triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()})',extension_url)
        driver.set_context('content')
        wait.until(lambda d:d.find_elements('id','enable-btn'))
        step('defaultOff',{'status':status(driver)})
        selects=driver.find_elements('id','tab-select')
        if selects:
            select=Select(selects[0])
            matching=[o for o in select.options if 'aqz-KE-bpKQ' in o.text or 'Big Buck Bunny' in o.text]
            if matching:select.select_by_value(matching[0].get_attribute('value'))
        driver.find_element('id','enable-btn').click();time.sleep(.5)
        step('enabled',{'status':status(driver),'message':driver.find_element('id','debug-status').text})
        driver.switch_to.window(watch)
        driver.execute_script('document.dispatchEvent(new Event("pitch-runtime-install"))')
        wait.until(lambda d:d.execute_script('return document.documentElement.dataset.pitchProbeInstalled') is not None)
        loaded=driver.execute_script('return document.documentElement.dataset.pitchProbeInstalled')
        assert loaded=='true','test-only MAIN-world probe blocked'
        initial=driver.execute_script('return JSON.parse(document.documentElement.dataset.pitchProbeInitial||"null")')
        step('lazy audio graph',initial)
        assert initial and not initial['contextCreated'],'audio captured/initialized before first nonzero pitch'
        driver.switch_to.window(debug)
        for semitones in [-6,-5,-4,-3,-2,-1,1,2,3,4,5,6,0]:
            inp=driver.find_element('id','semitones');inp.clear();inp.send_keys(str(semitones))
            driver.find_element('id','apply-btn').click()
            def applied(d):
                s=status(d)
                return s if s and s.get('semitones')==semitones and s.get('status')==('bypassed' if semitones==0 else 'applied') else False
            s=WebDriverWait(driver,25).until(applied)
            step('pitch '+str(semitones),s)
            driver.switch_to.window(watch)
            if semitones!=0:
                driver.execute_script('document.dispatchEvent(new Event("pitch-runtime-probe"))');time.sleep(.25)
                driver.execute_script('document.dispatchEvent(new Event("pitch-runtime-probe"))')
                energy=driver.execute_script('return JSON.parse(document.documentElement.dataset.pitchProbe||"null")')
                step('audio signal '+str(semitones),energy)
                assert energy and 'error' not in energy,'audio probe failed'
                assert energy['inputRms']>1e-5 and energy['outputRms']>1e-5,'source or processed audio is silent'
            first=snapshot(driver);time.sleep(.7);second=snapshot(driver)
            assert second['video']['rate']==1,'playback speed changed'
            assert second['video']['time']>first['video']['time'],'video stopped during pitch change'
            step('progress '+str(semitones),{'before':first['video'],'after':second['video']})
            driver.switch_to.window(debug)
        # Real media lifecycle checks, not simulated engine calls.
        inp=driver.find_element('id','semitones');inp.clear();inp.send_keys('3')
        driver.find_element('id','apply-btn').click()
        wait.until(lambda d:(s if (s:=status(d)) and s.get('semitones')==3 else False))
        driver.switch_to.window(watch)
        driver.find_element('css selector','.ytp-play-button').click();time.sleep(.4)
        assert snapshot(driver)['video']['paused'],'native pause did not pause media'
        driver.switch_to.window(debug);driver.find_element('id','refresh-btn').click()
        paused=WebDriverWait(driver,5).until(lambda d:(s if (s:=status(d)) and s.get('status')=='bypassed' and s.get('requestedSemitones')==3 else False))
        step('paused DSP bypass',paused)
        driver.switch_to.window(watch);driver.find_element('css selector','.ytp-play-button').click();time.sleep(.5)
        driver.switch_to.window(debug);driver.find_element('id','refresh-btn').click()
        resumed=wait.until(lambda d:(s if (s:=status(d)) and s.get('status')=='applied' and s.get('semitones')==3 else False))
        step('resumed DSP',resumed)
        driver.switch_to.window(watch)
        before_seek=snapshot(driver)['video']['time']
        driver.execute_script('document.querySelector("video").currentTime += 5');time.sleep(1)
        after_seek=snapshot(driver)['video']['time']
        assert after_seek>before_seek+4,'real media seek failed'
        driver.switch_to.window(debug);driver.find_element('id','refresh-btn').click();time.sleep(.3)
        step('seek reapplied',{'status':status(driver),'beforeTime':before_seek,'afterTime':after_seek})
        after_seek_status=status(driver)
        assert after_seek_status and after_seek_status.get('status')=='applied' and after_seek_status.get('semitones')==3,'pitch did not recover after seek'
        # This tests our ad-class lifecycle only, NOT a real served advertisement.
        driver.switch_to.window(watch)
        driver.execute_script('document.getElementById("movie_player").classList.add("ad-showing")');time.sleep(.3)
        driver.switch_to.window(debug);driver.find_element('id','refresh-btn').click();time.sleep(.3)
        ad=status(driver);step('synthetic ad class bypass',ad)
        assert ad and ad.get('status')=='ad' and ad.get('semitones')==0 and ad.get('requestedSemitones')==3
        driver.switch_to.window(watch)
        driver.execute_script('document.getElementById("movie_player").classList.remove("ad-showing")');time.sleep(.4)
        driver.switch_to.window(debug);driver.find_element('id','refresh-btn').click();time.sleep(.3)
        restored=status(driver);step('synthetic ad class exit',restored)
        assert restored and restored.get('status')=='applied' and restored.get('semitones')==3
        driver.find_element('id','reset-btn').click();time.sleep(.3)
        step('reset',{'status':status(driver)})
        disabled=driver.find_elements('id','disable-btn')
        if disabled:
            disabled[0].click();time.sleep(.3);step('disable',{'status':status(driver)})
        report['smokePassed']=True
    except Exception as exc:
        report['smokePassed']=False;report['error']=str(exc);report['traceback']=traceback.format_exc()
        print(report['traceback'],flush=True)
        if driver:
            try:
                report['failurePage']={'url':driver.current_url,'text':driver.find_element('tag name','body').text[:5000]}
                driver.save_screenshot(str(a.output.with_suffix('.png')))
            except Exception:pass
    finally:
        if driver:
            try:driver.quit()
            except Exception:pass
        log=Path(work)/'gecko.log'
        if log.exists():a.output.with_suffix('.log').write_text(log.read_text())
        a.output.write_text(json.dumps(report,indent=2)+'\n')
        print('Saved',a.output,flush=True)
if not report.get('smokePassed'):raise SystemExit(1)
