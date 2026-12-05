"""Optional browser benchmark on a folder of real videos, non-destructive. Run a local Stilltrace server first.
Requires Python playwright, opencv-python and installed Chrome. No originals are copied into the app bundle.
Usage: python tools/benchmark.py --folder X:/footage [--outside Y:/other] [--count 10] [--url http://127.0.0.1:8794/]
"""
from pathlib import Path
import os, shutil, subprocess, argparse, tempfile, time, json, re, statistics, math, random
import cv2
from playwright.sync_api import sync_playwright,expect

def paths(root):return sorted(p for p in root.rglob('*') if p.suffix.lower() in {'.mp4','.webm','.mov','.m4v'} and p.is_file())
def snapshot(path):
 c=cv2.VideoCapture(str(path));fps=c.get(cv2.CAP_PROP_FPS);dur=c.get(cv2.CAP_PROP_FRAME_COUNT)/fps if fps else 0;assert dur>0,path;t=dur*.427;c.set(cv2.CAP_PROP_POS_MSEC,t*1000);ok,im=c.read();c.release();assert ok,path;return im,t,dur

def run(args):
 # Source argument can also point to a JSON manifest of objects with a path key.
 videos=paths(args.folder) if args.folder.is_dir() else [Path(f['path']) for f in json.loads(args.folder.read_text(encoding='utf-8-sig'))['films']]; rng=random.Random(840);pool=rng.sample(videos,min(len(videos),args.count));assert pool
 with tempfile.TemporaryDirectory() as tmp,sync_playwright() as pw:
  root=Path(tmp);lib=root/'footage';lib.mkdir();qs=[];total=0
  for i,path in enumerate(pool):
   target=lib/(f'clip-{i:03d}'+path.suffix);# Temp copy, never modify the input file.
   shutil.copy2(path,target);im,t,dur=snapshot(path);total+=dur;h,w=im.shape[:2]
   for kind,pix in [('thumbnail',im),('crop_caption',im[h//10:h-h//10,w//10:w-w//10].copy())]:
    if kind=='crop_caption':
     hh,ww=pix.shape[:2];cv2.rectangle(pix,(0,int(hh*.77)),(ww,hh),(24,24,24),-1);cv2.putText(pix,'FIELD NOTES',(10,int(hh*.9)),cv2.FONT_HERSHEY_SIMPLEX,1.5,(240,240,240),3)
    small=cv2.resize(pix,(160,round(160*pix.shape[0]/pix.shape[1])),interpolation=cv2.INTER_AREA);q=root/f'{i}-{kind}.jpg';cv2.imwrite(str(q),small,[cv2.IMWRITE_JPEG_QUALITY,76]);qs.append((q,target.name,t,kind))
  pre_s=None
  if args.preindex:
   start=time.perf_counter();subprocess.run(['node',str(Path(__file__).resolve().parent/'preindex.mjs'),str(lib)],check=True);pre_s=round(time.perf_counter()-start,2)
  if args.outside:
   others=[p for p in paths(args.outside) if p not in set(pool)];
   for i,other in enumerate(rng.sample(others,min(8,len(others)))):
    im,_,_=snapshot(other);h,w=im.shape[:2];q=root/f'outside-{i}.jpg';cv2.imwrite(str(q),cv2.resize(im,(160,round(160*h/w))));qs.append((q,None,None,'outside'))
  b=pw.chromium.launch(**({'executable_path':os.environ['STILLTRACE_CHROME']} if 'STILLTRACE_CHROME' in os.environ else {'channel':'chrome'}));page=b.new_page();page.goto(args.url);p=page.locator;start=time.perf_counter();p('#folder-input').set_input_files(str(lib));expect(p('#index-status')).to_have_text('Index ready',timeout=240000);cold=time.perf_counter()-start;facts=p('#index-facts').inner_text();assert facts.startswith(f'{len(pool)} of {len(pool)} searchable'),facts;page.reload();start=time.perf_counter();p('#folder-input').set_input_files(str(lib));expect(p('#index-status')).to_have_text('Index ready',timeout=30000);warm=time.perf_counter()-start;assert f'{len(pool)} reused' in p('#index-facts').inner_text();rows=[]
  for file,expected,tar,kind in qs:
   prev=p('#query-img').get_attribute('src');p('#image-input').set_input_files(str(file));expect(p('#query-img')).not_to_have_attribute('src',prev or '');expect(p('#latency')).to_have_text(re.compile(r'ms'),timeout=30000);note=p('#result-note').inner_text();state=p('#state-badge').inner_text();tm=re.search(r'around (\d+):(\d+\.\d+)',note);st=(float(tm[1])*60+float(tm[2])) if tm else None;rows.append(dict(kind=kind,state=state,correct=bool(expected and expected in note and state=='SOURCE FOUND'),wrong=state=='SOURCE FOUND' and not(expected and expected in note),time_error=round(abs(st-tar),2) if tar is not None and st is not None and expected in note else None,ms=int(p('#latency').inner_text().replace(',','').split()[0])));
  b.close(); out={'environment':'Desktop Chrome; local picker fallback; in-memory retrieval + aligned source-proxy verification and preview creation; excludes screenshot read/paint, OS caches not cleared.','clips':len(pool),'video_seconds':round(total,2),'native_preindex_s':pre_s,'cold_index_s':round(cold,2),'reconnect_s':round(warm,2),'index':facts,'search_median_ms':statistics.median([r['ms'] for r in rows]),'search_p95_ms':sorted(r['ms'] for r in rows)[math.ceil(.95*len(rows))-1],'groups':{k:{'n':len(o),'found_correct':sum(x['correct'] for x in o),'false_confident':sum(x['wrong'] for x in o),'possible':sum(x['state']=='POSSIBLE SOURCES' for x in o),'no_match':sum(x['state']=='SEARCH COMPLETE' for x in o)} for k in dict.fromkeys(r['kind'] for r in rows) if (o:=[r for r in rows if r['kind']==k])},'trials':rows};print(json.dumps({k:v for k,v in out.items() if k!='trials'},indent=2));
  if args.output:args.output.write_text(json.dumps(out,indent=2),encoding='utf-8')
if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--folder',type=Path,required=True);p.add_argument('--outside',type=Path);p.add_argument('--preindex',action='store_true');p.add_argument('--count',type=int,default=10);p.add_argument('--url',default='http://127.0.0.1:8794/');p.add_argument('--output',type=Path);run(p.parse_args())
