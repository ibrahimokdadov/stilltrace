"""Optional FFmpeg fast path: verify sub-second cut capture, valid/stale/corrupt sidecars, and incremental saves."""
import base64,gzip,json,os,shutil,subprocess,tempfile,threading,http.server,functools,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
R=Path(__file__).resolve().parents[1]
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
if __name__=='__main__':
 with tempfile.TemporaryDirectory() as d:
  folder=Path(d); clip=folder/'cuts.webm'; idx=Path(str(clip)+'.stilltrace.gz');cmd=['node',str(R/'tools/preindex.mjs'),str(folder)]
  # A red insert between two blue shots lasts only 0.20s and falls between the 0.75s probes.
  subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i','color=c=blue:s=96x96:r=25:d=2','-vf',"drawbox=x=0:y=0:w=iw:h=ih:color=red:t=fill:enable='between(t,0.32,0.50)'",'-c:v','libvpx-vp9','-deadline','realtime','-cpu-used','8',str(clip)],check=True)
  subprocess.run(cmd,check=True,capture_output=True);x=json.loads(gzip.decompress(idx.read_bytes()));assert any(.31<=v<=.51 for v in x['times']),x['times'];assert x['times'][0]==0 and len(base64.b64decode(x['data']))==2240*len(x['times']);old=idx.stat().st_mtime_ns;assert 'Unchanged:' in subprocess.check_output(cmd,text=True);assert idx.stat().st_mtime_ns==old
  shutil.copyfile(R/'public/demo/tidal-blue.webm',clip);subprocess.run(cmd,check=True,capture_output=True);other=json.loads(gzip.decompress(idx.read_bytes()));assert x['src']['sig']!=other['src']['sig'];good=idx.read_bytes();server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(R/'public')));thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
  try:
   with sync_playwright() as w:
    lb=w.chromium.launch(**({'executable_path':os.environ['STILLTRACE_CHROME']} if 'STILLTRACE_CHROME' in os.environ else {'channel':'chrome'})); url=f'http://127.0.0.1:{server.server_port}/'
    for mode in ['valid','stale','corrupt']:
     ctx=lb.new_context();p=ctx.new_page();errs=[];p.on('pageerror',lambda e:errs.append(str(e)));p.goto(url)
     if mode=='stale':shutil.copyfile(R/'public/demo/ember-dunes.webm',clip)
     if mode=='corrupt':idx.write_bytes(b'invalid bytes'*8)
     p.locator('#folder-input').set_input_files(str(folder));expect(p.locator('#index-status')).to_have_text('Index ready',timeout=30000);facts=p.locator('#index-facts').inner_text();assert '1 of 1 searchable' in facts and (('1 prebuilt' in facts)==(mode=='valid')),facts;assert not errs;ctx.close()
    lb.close()
  finally:server.shutdown();server.server_close();thread.join()
 print('PASS: brief scene detected; unchanged source skipped; edited source regenerated; valid sidecar imported; stale/corrupt sidecars fell back to browser decoding')
