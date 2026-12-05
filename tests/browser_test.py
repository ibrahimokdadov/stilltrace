"""Real browser integration. Install playwright for Python and use installed Chrome, or set STILLTRACE_CHROME."""
from pathlib import Path
import tempfile,shutil,os,re,subprocess,socket,time,urllib.request,json
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1];DEMO=ROOT/'public'/'demo'
def run(url,root):
 folder=root/'Footage';folder.mkdir();sub=folder/'extras';sub.mkdir()
 for name in ['cedar-valley','ember-dunes']:shutil.copy2(DEMO/(name+'.webm'),folder/(name+'.webm'))
 shutil.copy2(DEMO/'tidal-blue.webm',sub/'tidal-blue.webm');(folder/'broken.mp4').write_bytes(b'not a movie');(folder/'read-me.txt').write_text('skip me')
 with sync_playwright() as w:
  launch={'executable_path':os.environ['STILLTRACE_CHROME']} if 'STILLTRACE_CHROME' in os.environ else {'channel':'chrome'}
  browser=w.chromium.launch(**launch);ctx=browser.new_context(viewport={'width':1190,'height':850});page=ctx.new_page();errors=[];traffic=[];page.on('pageerror',lambda e:errors.append(str(e)));page.on('request',lambda r:traffic.append((r.method,r.url)));page.goto(url);p=page.locator;status=p('#index-status');facts=p('#index-facts');badge=p('#state-badge');note=p('#result-note');
  # Exercise the actual browser folder upload fallback without OS picker interaction.
  p('#folder-input').set_input_files(str(folder));expect(status).to_have_text('Index ready',timeout=45000);expect(facts).to_contain_text('3 of 4 searchable');expect(p('#errors')).to_be_visible();expect(p('#errors li')).to_contain_text('broken.mp4');
  def lookup(file):
   old=p('#query-img').get_attribute('src');p('#image-input').set_input_files(str(file));expect(p('#query-img')).not_to_have_attribute('src',old or '');expect(p('#latency')).to_have_text(re.compile(r'ms'),timeout=15000)
  lookup(DEMO/'sample-frame.jpg');expect(badge).to_have_text('SOURCE FOUND');expect(note).to_contain_text('cedar-valley.webm');p('#refine').click();expect(p('#refine')).to_have_text('Timestamp refined',timeout=15000);p('#open-original').click();expect(p('#player')).to_be_visible();expect(p('#original')).to_have_attribute('src',re.compile('^blob:'));end=time.monotonic()+4
  while time.monotonic()<end and p('#original').evaluate('v => v.readyState < 2 || v.currentTime < .1'):page.wait_for_timeout(50)
  assert p('#original').evaluate('v => v.currentTime>.1 && v.readyState>=2');page.keyboard.press('Escape');expect(p('#player')).not_to_be_visible()
  # Reload, reconnect the same files, no videos reindexed. Add/remove also updates active results.
  page.reload();p('#folder-input').set_input_files(str(folder));expect(status).to_have_text('Index ready');expect(facts).to_contain_text('3 reused');p('#deep').uncheck();expect(facts).to_contain_text('2 of 3 searchable');expect(status).to_have_text('Index ready');lookup(DEMO/'tidal-blue.jpg');expect(badge).to_have_text('SEARCH COMPLETE');expect(p('#result-title')).to_have_text('No confident match');
  # Exact copies must not be broken by an arbitrary tiebreaker.
  shutil.copy2(folder/'cedar-valley.webm',folder/'same-shot.webm');p('#folder-input').set_input_files(str(folder));expect(facts).to_contain_text('3 of 4 searchable');expect(status).to_have_text('Index ready');lookup(DEMO/'sample-frame.jpg');expect(badge).to_have_text('POSSIBLE SOURCES');expect(p('.alt')).to_have_count(2);p('.alt').last.click();expect(note).to_contain_text('same-shot.webm');
  # Remove old files and replace one under the same name. Old files must be absent from the shortlist.
  (folder/'same-shot.webm').unlink();shutil.copyfile(DEMO/'tidal-blue.webm',folder/'cedar-valley.webm');p('#folder-input').set_input_files(str(folder));expect(facts).to_contain_text('2 of 3 searchable');expect(status).to_have_text('Index ready');expect(facts).to_contain_text('1 reused');lookup(DEMO/'tidal-blue.jpg');expect(badge).to_have_text('SOURCE FOUND');expect(note).to_contain_text('cedar-valley.webm');
  # Invalid screenshot and mobile layout; nothing should ever leave localhost.
  p('#image-input').set_input_files(str(folder/'read-me.txt'));expect(p('#alert')).to_contain_text('Choose a');page.set_viewport_size({'width':360,'height':800});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');
  p('summary').filter(has_text='Library tools').click();p('#reset-cache').click();p('#confirm-reset').click();expect(status).to_have_text('Index cleared');p('#rebuild').click();expect(status).to_have_text('Index ready');expect(facts).to_contain_text('0 reused');page.on('dialog',lambda d:d.accept());p('#forget').click();expect(p('#welcome')).to_be_visible();p('#folder-input').set_input_files(str(folder));expect(status).to_have_text('Index ready');expect(facts).to_contain_text('0 reused');
  # The native picker path uses a real browser directory handle here. Stub only the OS selection dialog;
  # then verify saved handle permissions, nested enumeration, reconnect and cache reuse after a reload.
  hctx=browser.new_context();hp=hctx.new_page();hp.goto(url);hp.evaluate("""async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('Native fixture',{create:true});const sub=await dir.getDirectoryHandle('nested',{create:true});for(const [at,name] of [[dir,'cedar-valley'],[sub,'tidal-blue']]){const vid=await at.getFileHandle(name+'.webm',{create:true}),w=await vid.createWritable();await w.write(await (await fetch('demo/'+name+'.webm')).blob());await w.close();}window.showDirectoryPicker=async()=>dir;}""");hp.locator('#choose').click();expect(hp.locator('#index-status')).to_have_text('Index ready');expect(hp.locator('#index-facts')).to_contain_text('2 of 2 searchable');hp.reload();expect(hp.locator('#reconnect')).to_be_visible();hp.locator('#reconnect').click();expect(hp.locator('#index-status')).to_have_text('Index ready');expect(hp.locator('#index-facts')).to_contain_text('2 reused');hctx.close()
  assert not errors,errors;assert all(method=='GET' and (address.startswith(url) or address.startswith(('blob:','data:'))) for method,address in traffic),traffic
  print('PASS: folder import / non-video filtering / corrupt files / native playback / data stays local / persistent cache / subfolders / duplicate ambiguity / out-of-library / removal and replacement / cache clearing / mobile layout');browser.close()
if __name__=='__main__':
 with tempfile.TemporaryDirectory() as temp:
  with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
  url=f'http://127.0.0.1:{port}/';proc=subprocess.Popen(['node','server.mjs'],cwd=ROOT,env={**os.environ,'PORT':str(port)},stdout=subprocess.DEVNULL)
  try:
   for _ in range(80):
    try:urllib.request.urlopen(url,timeout=1).close();break
    except OSError:time.sleep(.06)
   run(url,Path(temp))
  finally:proc.terminate();proc.wait(timeout=6)
