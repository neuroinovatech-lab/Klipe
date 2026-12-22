"""Composição 2D de uma camada de título. Mesma avaliação no player e na exportação."""
import math

def ease(g, u):
    mode=g.get('ease','linear')
    if u<=0 or u>=1:return min(1,max(0,u))
    if mode=='smooth':return u*u*(3-2*u)
    if mode=='elastic':return 1-2**(-10*u)*math.cos(u*6.5*math.pi)
    if mode=='bounce':
        for limit,offset,base in [(1,0,0),(2,1.5,.75),(2.5,2.25,.9375),(3,2.625,.984375)]:
            if u<limit/2.75:return 7.5625*(u-offset/2.75)**2+base
    if mode=='bezier':
        curve=g.get('curve')
        if not isinstance(curve,list) or len(curve)!=4 or not all(type(n) in (int,float) and math.isfinite(n) for n in curve):return u
        x,y,X,Y=curve
        def cubic(a,b,t):return t*(3*(1-t)**2*a+3*(1-t)*t*b+t*t)
        l,r=0.,1.
        for _ in range(16):
            t=(l+r)/2
            if cubic(max(0,min(1,x)),max(0,min(1,X)),t)<u:l=t
            else:r=t
        return cubic(max(-1,min(2,y)),max(-1,min(2,Y)),(l+r)/2)
    return u

def motion_text(c,title,sec,w,h):
    from .klipe_volume import face
    import unicodedata
    g=title.fusion
    duration=max(.01,title.endSec-title.startSec)
    tempo=max(.4,min(2,float(g.get('tempo',1))))
    mode=g['typeIn']
    fonts={'studio':'Poppins-ExtraBold.ttf','editorial':'playfair-display.bold.ttf','limbios':'Montserrat-ExtraBold.ttf'}
    family=fonts.get(g.get('typeFace'),fonts['limbios'])
    text=unicodedata.normalize('NFC',title.text or '')[:220].replace('\n','|')
    rows=[' '.join(s.split()) for s in text.split('|') if s.strip()]
    if not rows:return
    if len(rows)>2:rows=[rows[0],' '.join(rows[1:])]
    base=min(w,h)*.081
    layout=[]
    for i,row in enumerate(rows):
        font=skia.Font(face('playfair-display.bold-italic.ttf' if i else family),base*(1.26 if i else 1))
        lines=[row]
        if font.measureText(row)>w*.88 and ' ' in row:
            words=row.split()
            mid=min(range(1,len(words)),key=lambda j:abs(font.measureText(' '.join(words[:j]))-font.measureText(' '.join(words[j:]))))
            lines=[' '.join(words[:mid]),' '.join(words[mid:])]
        for line in lines:layout.append((i,line,font))
    def parts(line):
        if mode=='stamp':return [line]
        if mode=='wave':return list(line)
        words=line.split()
        return [s+(' ' if k+1<len(words) else '') for k,s in enumerate(words)]
    count=sum(len(parts(row)) for _,row,_ in layout)
    enter=min(.78/tempo,duration*.42)
    leave=min(.29/tempo,duration*.23)
    out=max(0,min(1,(sec-duration+leave)/leave))**2
    height=sum(f.getSize()*.98 for _,_,f in layout)
    y=h*.5-height*.5
    n=0
    for i,row,font in layout:
        units=parts(row)
        factor=min(1,w*.85/max(1,sum(font.measureText(t) for t in units)))
        x=(w-factor*sum(font.measureText(t) for t in units))/2
        size=font.getSize()
        mid=y+size*.49
        y+=size*.98
        paint=skia.Paint(AntiAlias=True,Color=0xffffb52a if i else 0xfffff4dc)
        for unit in units:
            width=font.measureText(unit)*factor
            delay=.49*n/max(1,count-1)
            u=min(1,max(0,(sec/enter-delay)/.51))
            n+=1
            a=(1-u)**3
            z=1
            dy=.66*a
            if mode=='wave':dy=.75*a-.13*math.sin(math.pi*u)
            if mode=='stamp':z=1-.35*a+.08*math.sin(math.pi*u);dy=0
            paint.setAlphaf(min(1,u*2)*(1-out))
            c.save()
            c.translate(x+width/2,mid+size*(dy-.19*out))
            c.scale(factor*z,factor*z)
            c.drawString(unit,-font.measureText(unit)/2,size*.34,font,paint)
            c.restore()
            x+=width

def lettering(c,title,sec,w,h):
    if title.fusion.get('typeIn') in ('rise','wave','stamp'):
        return motion_text(c,title,sec,w,h)
    from .klipe_volume import face
    import unicodedata
    text=' '.join(title.text.replace('|',' ').split())[:220]
    font=skia.Font(face('Poppins-Bold.ttf'),min(w,h)*.086)
    if not text:return
    font.setSize(font.getSize()*min(1,w*.83/max(1,font.measureText(text))))
    units=[word+' ' for word in text.split()]
    if title.fusion.get('typeIn')=='letters':
        units=[]
        for char in text:
            if units and unicodedata.combining(char):units[-1]+=char
            else:units.append(char)
    paint=skia.Paint(AntiAlias=True,Color=0xfffff3da)
    x=(w-font.measureText(text))/2
    for i,part in enumerate(units):
        u=min(1,max(0,(sec-.52*i/max(1,len(units)-1))/.29))
        paint.setAlphaf(u)
        c.drawString(part,x,h/2+font.getSize()*(.34+.54*(1-u)**3),font,paint)
        x+=font.measureText(part)


import skia


def value(graph, prop, sec, default, low, high):
    v = graph.get("values", {}).get(prop, default)
    keys = graph.get("keys", {}).get(prop, [])
    if keys:
        v = keys[0][1]
        for (a, va), (b, vb) in zip(keys, keys[1:]):
            if sec < b:
                u = max(0., (sec - a) / max(1e-8, b - a))
                u = ease(graph,u)
                v = va + (vb - va) * u
                break
            v = vb
    return max(low, min(high, float(v)))


def draw_fusion(canvas, graph, sec, width, height, draw_title):
    links = graph.get("links", {})
    import re
    budget=96
    def particles(v,suffix):
        count = int(v("count", 42, 0, 200))
        radius = v("radius", 3, .5, 24) * min(width, height) / 1080
        speed = v("speed", 12, 0, 100) / 100
        alpha = v("amount", .8, 0, 1)
        color = int(graph.get("color"+suffix, "#ffbd59").lstrip("#"), 16) & 0xffffff
        paint = skia.Paint(AntiAlias=True, Color=0xff000000 | color)
        for i in range(count):
            phase = (i * .754877666 + .15) % 1
            y = (i * .618033989 + .03 - speed * sec * (.45 + phase)) % 1
            x = (phase + .03 * math.sin(sec * speed * 8 + i)) % 1
            paint.setAlphaf(alpha * math.sin(y * math.pi) ** 2)
            canvas.drawCircle(x * width, y * height, radius * (.4 + (i * .41421) % 1), paint)

    def draw(node, path=()):
        nonlocal budget
        budget-=1
        if not node or node in path or len(path)>24 or budget<0:
            return
        if node == "layer":
            draw_title()
            return
        match=re.fullmatch(r'(particles|merge|mask|transform)([2-6]?)',node)
        if not match:return
        kind,suffix=match.groups()
        def v(prop,default,low,high):
            return value(graph,prop+suffix,sec,default,low,high)
        if kind == "particles":
            particles(v,suffix)
            return
        depth = canvas.save()
        try:
            if kind == "mask":
                x, y = v("mx", 50, 0, 100), v("my", 50, 0, 100)
                w, h = v("mw", 90, 0, 200), v("mh", 90, 0, 200)
                bounds = skia.Rect.MakeXYWH((x-w/2)*width/100, (y-h/2)*height/100,
                                           w*width/100, h*height/100)
                shape = skia.Path()
                pts=graph.get('outline'+suffix)
                if graph.get("shape"+suffix)=="path" and isinstance(pts,list) and 3<=len(pts)<=16:
                    for i,(u,r) in enumerate(pts):
                        pt=(bounds.left()+bounds.width()*u,bounds.top()+bounds.height()*r)
                        if i:shape.lineTo(*pt)
                        else:shape.moveTo(*pt)
                    shape.close()
                elif graph.get("shape"+suffix) == "rect":
                    shape.addRect(bounds)
                else:
                    shape.addOval(bounds)
                turn = v("mAngle", 0, -1080, 1080)
                if turn:
                    shape.transform(skia.Matrix.RotateDeg(turn, skia.Point(width*x/100,height*y/100)))
                canvas.clipPath(shape, skia.ClipOp.kDifference if graph.get("invert"+suffix)
                                else skia.ClipOp.kIntersect, True)
            elif kind == "transform":
                canvas.translate(width/2 + v("posX", 0, -20000, 20000),
                                 height/2 - v("posY", 0, -20000, 20000))
                canvas.rotate(v("rotation", 0, -3600, 3600))
                scale = v("scale", 1, .01, 20)
                canvas.scale(scale, scale)
                canvas.translate(-width/2, -height/2)
            elif kind == "merge":
                opacity = v("opacity", 1, 0, 1)
                if opacity < 1:
                    canvas.saveLayerAlpha(None, round(opacity * 255))
            else:
                return
            draw(links.get(node), path + (node,))
            if kind == "merge":
                draw(links.get("over"+suffix), path + (node,))
        finally:
            canvas.restoreToCount(depth)

    draw(links.get("out"))
