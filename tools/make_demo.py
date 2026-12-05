"""Create three small, original moving landscape studies. No downloads or stock assets."""
import numpy as np, cv2, subprocess, math
from pathlib import Path
out=Path(__file__).resolve().parents[1]/'public'/'demo';out.mkdir(exist_ok=True);W,H=576,324

def mix(a,b,t):return np.uint8(np.asarray(a)*(1-t)+np.asarray(b)*t)
def scene(which,t):
 palettes=[[(68,91,94),(245,201,148),(218,170,133),(255,224,157),[(133,146,139),(111,131,123),(75,102,91),(49,78,65),(30,53,46)]],[(42,46,76),(238,155,131),(199,126,117),(249,195,151),[(160,118,119),(129,89,99),(107,72,94),(79,60,84),(52,46,68)]],[(22,61,87),(140,191,185),(90,149,156),(216,235,214),[(98,154,160),(69,131,146),(49,114,130),(34,85,111),(24,63,88)]]];top,base,fog,sun,col=palettes[which];y=np.arange(H)[:,None,None]/H;im=np.tile(mix(top,base,np.minimum(1,y*1.75)**.7),(1,W,1));cx=[381,163,321][which];cy=[103,107,76][which];cv2.circle(im,(cx,cy),[24,37,19][which],sun,-1,cv2.LINE_AA);x=np.arange(W); rng=np.random.default_rng(32+which); 
 for j,color in enumerate(col):
  xx=x+t*(1.5+j*1.2)+which*99; knots=rng.uniform(-1,1,35);sh=np.interp((xx+300)/57,np.arange(35),knots); ridge=(.49+j*.078)*H+np.sin(xx/(70+j*8)+which+j*1.1)*(14+j*4)+np.sin(xx/(35+j*5)+j)*5+(j*3+12)*sh+np.sin(xx/3+j*4)*1.5
  pts=np.int32(np.vstack([np.column_stack((x,ridge)),[W-1,H],[0,H]]));cv2.fillPoly(im,[pts],color,lineType=cv2.LINE_AA)
  if j==3 and which!=1:
   for k in range(-9,W+10,4):
    xpos=int(k-(t*3)%4);z=max(0,min(W-1,xpos));hh=int(4+9*(.5+.5*math.sin(k/8)));y0=int(ridge[z])+2;cv2.fillPoly(im,[np.int32([[xpos-hh*.25,y0],[xpos,y0-hh],[xpos+hh*.25,y0]])],color,lineType=cv2.LINE_AA)
 noise=np.random.default_rng(which).normal(0,1.4,(H,W,1));return np.uint8(np.clip(im.astype(float)+noise,0,255))
for i,name in enumerate(['cedar-valley','ember-dunes','tidal-blue']):
 proc=subprocess.Popen(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r','12','-i','pipe:0','-an','-c:v','libvpx-vp9','-deadline','realtime','-cpu-used','8','-g','24','-crf','32','-b:v','0','-pix_fmt','yuv420p',str(out/(name+'.webm'))],stdin=subprocess.PIPE)
 for f in range(72):
  t=f/12; img=scene(i,t);proc.stdin.write(img.tobytes());
  if f==37:
   def write(n,im):cv2.imwrite(str(out/n),cv2.cvtColor(im,cv2.COLOR_RGB2BGR),[cv2.IMWRITE_JPEG_QUALITY,84])
   write(name+'.jpg',img)
   if i==0:write('sample-frame.jpg',cv2.resize(img,(160,90),interpolation=cv2.INTER_AREA))
 proc.stdin.close();assert proc.wait()==0
