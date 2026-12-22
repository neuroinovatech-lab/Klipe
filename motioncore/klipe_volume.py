"""Geometria local em perspectiva, compartilhada entre reprodução e exportação."""
import math, skia, functools, pathlib, re
from math import sin,cos,pi
ROOT=pathlib.Path(__file__).resolve().parents[1]/'public'/'fonts'
@functools.lru_cache(maxsize=12)
def face(name):
    return skia.Typeface.MakeFromFile(str(ROOT/name))
def paint(color,alpha=1):
    p=skia.Paint(AntiAlias=True,Color=0xff000000|int(color,16))
    p.setAlphaf(max(0,min(1,alpha)))
    return p
def tone(hex,k):
    return ''.join('%02x'%min(255,max(0,int(int(hex[i:i+2],16)*k))) for i in (0,2,4))
def path(points):
    p=skia.Path()
    p.moveTo(*points[0])
    for pt in points[1:]:p.lineTo(*pt)
    p.close()
    return p
def geometry(model,col,t):
    facets=[]
    def box(x,y,z,w,h,d,c):
        pts=[(x+i*w/2,y+j*h/2,z+k*d/2) for i in (-1,1) for j in (-1,1) for k in (-1,1)]
        for a,f in enumerate([[0,2,3,1],[4,5,7,6],[0,1,5,4],[2,6,7,3],[0,4,6,2],[1,3,7,5]]):
            facets.append(([pts[i] for i in f],tone(c,[.71,.85,1.3,.49,.63,1][a])))
    def cylinder(x,y,z,r,h,c,horizontal=False,r2=None):
        def point(i,k):
            a=i*2*pi/28
            radius=r if k<0 or r2 is None else r2
            u,v=radius*cos(a),radius*sin(a)
            return (x+u,y+v,z+k*h/2) if horizontal else (x+u,y+k*h/2,z+v)
        for i in range(28):
            light=.54+.46*(1+cos(i*pi/14+2.15+t*.55))*.5+.42*max(0,cos(i*pi/14+2+t*.55))**14
            facets.append(([point(i,-1),point(i,1),point(i+1,1),point(i+1,-1)],tone(c,light)))
        for k in [-1,1]:
            facets.append(([point(i,k) for i in range(28)],tone(c,1.13 if k<0 else .95)))
    if model=='camera':
        box(0,0,0,310,187,114,'323a43')
        box(-114,8,37,75,181,104,'1d232e')
        box(12,-102,-4,120,50,85,'242936')
        box(12,-117,40,74,10,8,'c7cdd8')
        cylinder(-106,-106,0,31,23,'667483')
        cylinder(-106,-120,0,19,8,col)
        for z,r,h,c in [(70,82,21,'101621'),(92,83,17,col),(118,84,36,'303942'),(146,79,27,'141b23'),(169,88,28,'404651'),(189,89,14,'101420'),(201,77,9,'546675'),(210,68,10,'121c27'),(218,52,6,'294d63'),(225,36,7,'0c162a'),(232,21,5,'142b3a')]:
            cylinder(23,5,z,r,h,c,True)
        cylinder(8,-17,238,8,4,'ceefff',True)
        cylinder(115,-49,64,9,6,'ff4938',True)
    elif model=='serum':
        cylinder(0,44,0,82,210,'f2adce')
        cylinder(0,-79,0,42,36,'ea9abd',False,82)
        cylinder(0,-109,0,38,24,col)
        cylinder(0,-147,0,53,55,'f9e5df')
        cylinder(0,-117,0,52,9,'bd7f52')
        cylinder(0,37,0,84,105,'ffe4ec')
        cylinder(0,147,0,83,11,'ffc6df')
        box(0,35,85,54,5,2,'b34a71')
        box(0,35,85,5,54,2,'b34a71')
    elif model=='mic':
        cylinder(0,73,0,38,214,'69563c',False,27)
        cylinder(0,179,0,28,12,col)
        cylinder(0,-36,0,47,15,'252336')
        for i in range(-7,8):
            cylinder(0,-110+i*10,0,math.sqrt(79**2-(i*10)**2),9,'ffcf77' if i%2 else 'bc8c3e')
        cylinder(0,-109,0,81,10,'ffedb7')
        box(0,43,40,13,35,5,'171934')
    elif model=='cards':
        for i in [-1,1,0]:
            x=i*145
            box(x,0,-abs(i)*108,179,269,11,'192940')
            box(x,-33,9-abs(i)*108,160,178,6,['262e4e','d18d45','816077'][i+1])
            for j in range(2):box(x-18*j,76+20*j,10-abs(i)*108,132-36*j,6,4,'fff7ee' if j==0 else col)
            cylinder(x,-35,24-abs(i)*108,42,9,col,True)
    elif model=='tiles':
        for i in range(-2,3):
            for j in range(-1,2):
                box(i*97,j*110,28*sin(i+j+t*2),90,103,8,[col,'45556e','b87859','182939','f9dc9c'][(i*3+j)%5])
    elif model=='shards':
        for i in range(15):
            a=2*pi*i/15+t*.6
            box(cos(a)*(110+t*26),sin(a)*(110+t*26),90*sin(a*3),31,47,8,'fef6d9' if i%2 else col)
    else:
        for i in [-1,1]:
            for j in [-1,1]:
                box(i*69,j*69,0,126,126,45,col)
    return facets
@functools.lru_cache(maxsize=28)
def lens_frame(index):
    src=ROOT.parent/'estilos-klipe'/'dslr'/('%03d.webp'%index)
    if not src.is_file():return None
    return skia.Image.MakeFromEncoded(skia.Data.MakeFromFileName(str(src)))

def mesh(c,model,col,t,spin):
    if model=='camera':
        # Smooth rotation in a bounded range. Transparent plates are lit off-line.
        u=.5-.5*cos(.45+min(t,2.7)*1.04)
        if t>2.7:u=.5+.5*cos((t-2.7)*1.04)
        index=round(80*(u if spin>0 else 1-u if spin<0 else .38))
        frame=lens_frame(index)
        if frame:
            c.drawImageRect(frame,skia.Rect.MakeXYWH(-317,-317,634,634),skia.SamplingOptions(skia.FilterMode.kLinear))
            return
    angle=spin*(.64*sin(1.85*t-.55) if model not in ('shards','tiles','cards') else .37*sin(t*1.7))
    pitch=.21*cos(t*1.55)
    def project(v):
        x,y,z=v
        x,z=x*cos(angle)+z*sin(angle),z*cos(angle)-x*sin(angle)
        y,z=y*cos(pitch)-z*sin(pitch),z*cos(pitch)+y*sin(pitch)
        f=960/(1100-z)
        return x*f,y*f,z
    polys=[]
    for pts,color in geometry(model,col,t):
        ps=[project(a) for a in pts]
        polys.append((sum(p[2] for p in ps)/len(ps),[(x,y) for x,y,z in ps],color))
    for _,ps,color in sorted(polys,key=lambda x:x[0]):
        p=paint(color);p.setStyle(skia.Paint.kStrokeAndFill_Style);p.setStrokeWidth(.75)
        c.drawPath(path(ps),p)
def draw(c,title,t,w,h):
    o=title.opcoes['klipeVolume']
    mode=o['mode']
    col=o.get('accent','ffc63e').lstrip('#')
    if not re.fullmatch('[0-9a-fA-F]{6}',col):col='ffc63e'
    front='fff6e1'
    dur=title.endSec-title.startSec
    locked=o.get("followPlane") is True
    k=1 if locked else 1-(1-min(1,max(0,t/.34)))**3
    c.save()
    c.translate(w/2,h*.5)
    z=min(w/1080,h/1150);c.scale(z,z)
    c.translate(0,62*(1-k))
    c.saveLayerAlpha(None,255 if locked else int(255*min(k,max(0,(dur-t)/.2),1)))
    def rect(x,y,a,b,r,color,alpha=1):
        c.drawRoundRect(skia.Rect.MakeXYWH(x,y,a,b),r,r,paint(color,alpha))
    def line(x,y,x2,y2,width,color,alpha=1):
        p=paint(color,alpha);p.setStrokeWidth(width);p.setStrokeCap(skia.Paint.kRound_Cap)
        c.drawLine(x,y,x2,y2,p)
    def text(v,y,sz,color,font='BebasNeue-Regular.otf',maxw=875):
        if not v:return
        f=skia.Font(face(font),sz)
        f.setSubpixel(True)
        if f.measureText(v)>maxw:f.setSize(sz*maxw/f.measureText(v))
        x=-f.measureText(v)/2
        c.drawString(v,x+2,y+4,f,paint('070910',.47))
        c.drawString(v,x,y,f,paint(color))
    msg=(title.text or '').strip()
    a,sep,b=msg.partition('|')
    if not sep:
        words=a.split()
        n=len(words)//2
        a,b=' '.join(words[:n]),' '.join(words[n:])
    glb=o.get('version')==3 and o.get('model')
    if not glb and mode in ('grid','voice','glass','tiles','serum','compare'):
        rect(-462,-333,924,666,49,'0b1222' if mode!='serum' else '3b1931',.78)
        if mode=='grid':
            for i in range(-7,8):line(i*60,-310,i*60,310,1.6,'5abbfd',.35)
            for i in range(-5,6):line(-432,i*60,432,i*60,1.6,'5abbfd',.35)
        if mode=='glass':
            for i in [-1,1,0]:
                x=237*i
                rect(x-154,-246+abs(i)*30,308,306,28,'e1fbff',.15)
                rect(x-143,-234+abs(i)*30,286,6,3,'ffffff',.6)
                for j in range(3):rect(x-104,-36+j*21+abs(i)*30,199-42*j,7,3,front,.65)
                c.drawCircle(x,-133+abs(i)*30,46+4*sin(3*t+i),paint(col,.94))
        if mode=='compare':
            for i in [-1,1]:
                x=i*161
                rect(x-143,-210,286,211,20,'e47e9f' if i>0 else '6b5869',.95)
                for j in range(16):
                    u=x-119+j*16
                    r=16+45*abs(sin(j+t*3))*(1 if i>0 else .3)
                    line(u,-117-r,u,-117+r,6,front,.85)
                text0='ANTES' if i<0 else 'DEPOIS'
                c.save();c.translate(x,0);text(text0,-17,31,front,'Poppins-Bold.ttf');c.restore()
        if mode=='voice':
            for i in range(4):
                p=paint('bf82fa',.65);p.setStyle(skia.Paint.kStroke_Style);p.setStrokeWidth(3)
                c.drawCircle(0,-97,100+((t*75+i*38)%152),p)
            rect(-356,252,712,10,5,'513976')
            rect(-356,252,712*(.6+.29*sin(t*2)),10,5,col)
    model=o.get('model')
    if glb:
        from . import modelos_glb
        c.save()
        try:
            c.translate(0,-174 if msg else 0)
            c.scale(.72+.28*k,.72+.28*k)
            modelos_glb.draw(c,title,t,col,w,h)
        finally:
            c.restore()
    elif model:
        c.save();c.translate(0,(-142 if model=='camera' else -117)+12*sin(t*3))
        c.rotate(-16 if model=='mic' else 0)
        c.scale(.72+.28*k,.72+.28*k)
        mesh(c,model,col,t,o.get('spin',1));c.restore()
    special=mode in ('script','beauty','hand')
    top=mode in ('condensed','hand','bold','it','grid','script','beauty','red')
    y= -20 if top else 133
    if mode=='it':rect(-365,-151,730,291,28,'fff2ec',.95)
    if mode=='red':rect(-394,-56,788,192,18,'b51121',.98)
    text(a.strip(),y,87 if special else 62,'251626' if mode=='it' else front,'GreatVibes-Regular.ttf' if special or mode=='condensed' else 'Poppins-Bold.ttf')
    c.save();c.scale(.91+.09*k,.91+.09*k)
    text(b.strip() if special else b.strip().upper(),y+105,127 if top else 98,col if mode!='red' else front,
         'GreatVibes-Regular.ttf' if mode=='script' else 'Poppins-ExtraBold.ttf' if mode in ('it','beauty','bold') else 'BebasNeue-Regular.otf',710 if mode in ('it','red') else 846)
    if mode in ('hand','it','condensed'):
        line(-244,y+129,-244+488*min(1,max(0,(t-.19)/.32)),y+116,9,'e84b43' if mode=='condensed' else col)
    c.restore();c.restore();c.restore()
