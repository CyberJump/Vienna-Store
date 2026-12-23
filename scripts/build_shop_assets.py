"""Generate original, text-free, layered 2D sources for the Three.js shop.

All dimensions below are export pixels (2x logical UI size). No reference image is
used as source data. The Three.js scene can map these onto planes or shaped meshes.
"""
from PIL import Image, ImageDraw, ImageFilter
from pathlib import Path
import json, math, random

ROOT = Path(__file__).resolve().parents[1] / 'public' / 'shop-assets'
ROOT.mkdir(parents=True, exist_ok=True)
random.seed(1989)
entries = {}
P = {'walnut':'#3a241e','brick':'#70483c','amber':'#f2b76b','cream':'#e8d7b6','plum':'#5b346b','violet':'#a76bd6','coral':'#d87350','ink':'#21151d'}
COLORS = {'charcoal':'#343038','cream':'#dfd1b8','amber':'#b76a2a','cobalt':'#355582','ruby':'#8c3543','sage':'#617564'}

def canvas(size): return Image.new('RGBA', size, (0,0,0,0))
def rounded(d, box, r, fill, outline=None, width=1): d.rounded_rectangle(box, radius=r, fill=fill, outline=outline, width=width)
def grain(im, count=180, alpha=32):
    d=ImageDraw.Draw(im,'RGBA'); w,h=im.size
    for _ in range(max(1,count//5)):
        x=random.randrange(w); y=random.randrange(h); length=random.randint(1, max(2,w//180))
        d.line((x,y,x+length,y), fill=(245,215,174,random.randint(3,max(4,alpha//2))), width=1)
    return im
def export(name, im, layer, meta=None, webp=True):
    im.save(ROOT/name, optimize=True)
    entry={'file':name,'size':list(im.size),'layer':layer,'alpha':im.mode=='RGBA','bytes':(ROOT/name).stat().st_size}
    if webp:
        wn=name.replace('.png','.webp')
        im.save(ROOT/wn,'WEBP',quality=80,method=2)
        entry['webp']=wn; entry['webpBytes']=(ROOT/wn).stat().st_size
    if meta: entry.update(meta)
    entries[name]=entry

def background(w,h,mobile=False):
    im=Image.new('RGB',(w,h)); pix=im.load()
    for y in range(h):
        for x in range(w):
            glow=max(0,1-math.hypot(x-w*.19,y-h*.16)/(w*.75))
            violet=max(0,1-math.hypot(x-w*.85,y-h*.23)/(w*.58))
            n=random.randint(-4,4)
            pix[x,y]=(int(37+31*glow+13*violet+n),int(23+20*glow+n),int(28+14*glow+19*violet+n))
    d=ImageDraw.Draw(im,'RGBA')
    bh=max(46,h//24); bw=max(90,w//17)
    for row,y in enumerate(range(0,h,bh)):
        for x in range(-bw if row%2 else 0,w,bw):
            v=random.randint(-13,13)
            d.rectangle((x+2,y+2,x+bw-3,y+bh-3),fill=(113+v,65+v//2,54+v//2,42),outline=(235,188,141,22),width=2)
    # Two open shelf fields on desktop; three horizontal tiers on mobile.
    left=.04*w; right=.96*w; top=.18*h; bottom=.81*h
    d.rectangle((left,top,right,bottom),fill=(25,13,18,175),outline=(101,56,42,255),width=max(12,w//120))
    rows=4 if mobile else 3
    for i in range(rows+1):
        y=top+(bottom-top)*i/rows
        d.rectangle((left-10,y-9,right+10,y+15),fill=(64,32,24,255),outline=(161,92,51,230),width=3)
        d.line((left,y-7,right,y-7),fill=(244,171,97,92),width=3)
    cols=4 if mobile else 8
    for i in range(1,cols):
        x=left+(right-left)*i/cols
        d.rectangle((x-6,top,x+6,bottom),fill=(66,31,26,245),outline=(159,91,54,190),width=2)
    # Warm pool from upper left and a little violet bounce.
    light=canvas((w,h)); ld=ImageDraw.Draw(light,'RGBA')
    ld.ellipse((-w*.25,-h*.49,w*.68,h*.78),fill=(255,167,75,90))
    ld.ellipse((w*.62,-h*.22,w*1.24,h*.66),fill=(132,65,180,36))
    light=light.filter(ImageFilter.GaussianBlur(w//8))
    im=Image.alpha_composite(im.convert('RGBA'),light)
    grain(im,6000,17)
    return im

export('shop_background_desktop.png',background(2560,1440),0,{'camera':'front','logicalSize':[1280,720]})
export('shop_background_mobile.png',background(1080,1920,True),0,{'camera':'front','logicalSize':[540,960]})

def cassette(color):
    im=canvas((1024,640)); d=ImageDraw.Draw(im,'RGBA'); c=COLORS[color]
    rounded(d,(26,24,998,616),32,c,'#23171b',10)
    rounded(d,(42,39,982,598),28,None,(255,211,147,112),5)
    rounded(d,(84,99,940,440),24,P['cream'],'#8e675a',8)
    rounded(d,(240,322,784,475),76,'#271b20','#9c5d42',8)
    for x in (352,672):
        d.ellipse((x-72,328,x+72,472),fill='#1b141a',outline='#bd8964',width=6)
    d.polygon([(270,510),(754,510),(805,596),(219,596)],fill=(43,28,29,180),outline='#b68362')
    for x,y in ((65,65),(959,65),(65,575),(959,575),(512,548)):
        d.ellipse((x-15,y-15,x+15,y+15),fill='#d8b087',outline='#3b2929',width=5)
        d.line((x-7,y-7,x+7,y+7),fill='#4f3330',width=3)
    d.polygon([(40,90),(250,35),(390,35),(72,180)],fill=(255,235,190,33))
    grain(im,850,35)
    return im

def reel():
    im=canvas((180,180));d=ImageDraw.Draw(im,'RGBA')
    d.ellipse((7,7,173,173),fill='#d7c6aa',outline='#432b2a',width=9)
    d.ellipse((28,28,152,152),fill='#a99987',outline='#f9e8cc',width=4)
    for i in range(6):
        a=i*math.pi/3; x=90+46*math.cos(a);y=90+46*math.sin(a)
        d.ellipse((x-12,y-12,x+12,y+12),fill='#302027')
    d.ellipse((69,69,111,111),fill='#231a20',outline='#d5b48d',width=5)
    return im
export('cassette_reel.png',reel(),3,{'pivot':[90,90]})

for color in COLORS:
    export(f'cassette_{color}_front.png',cassette(color),2,{'labelArea':[84,99,856,223],'reelCentres':[[352,400],[672,400]],'logicalSize':[512,320]})
    im=canvas((128,640));d=ImageDraw.Draw(im,'RGBA')
    rounded(d,(8,18,120,622),15,COLORS[color],'#271a1c',5)
    rounded(d,(23,87,105,553),8,P['cream'],'#b88870',3)
    d.line((24,54,105,54),fill=P['amber'],width=5)
    grain(im,130)
    export(f'cassette_{color}_spine.png',im,2,{'labelArea':[23,87,82,466]})
    # Clear plastic case with a blank cream cover strip; cassette sits above the rear tray.
    im=canvas((1152,760));d=ImageDraw.Draw(im,'RGBA')
    rounded(d,(22,24,1130,736),27,(116,93,91,55),'#9c7d78',13)
    rounded(d,(45,48,1107,711),17,(217,198,181,27),'#f4d4b0',5)
    rounded(d,(88,52,1064,145),8,P['cream'],'#9c7962',4)
    d.rectangle((88,52,1064,68),fill=COLORS[color])
    for x in (59,1093):
        d.rectangle((x-12,550,x+12,680),fill=(222,184,149,122),outline='#ac8370',width=3)
    d.polygon([(58,70),(350,49),(470,49),(70,210)],fill=(255,255,236,30))
    grain(im,340,28)
    export(f'cassette_box_{color}_front.png',im,1,{'labelArea':[88,68,976,77],'slotArea':[76,156,1000,538]})
    im=canvas((160,760));d=ImageDraw.Draw(im,'RGBA')
    rounded(d,(8,20,152,740),14,(136,107,102,90),'#e3c6a8',6)
    rounded(d,(27,64,133,698),5,P['cream'],'#a17863',4)
    d.rectangle((27,64,133,83),fill=COLORS[color]);grain(im,100)
    export(f'cassette_box_{color}_spine.png',im,1,{'labelArea':[27,83,106,615]})

def vinyl():
    im=canvas((1024,1024));d=ImageDraw.Draw(im,'RGBA')
    d.ellipse((16,16,1008,1008),fill='#17151c',outline='#41373b',width=8)
    for r in range(120,487,7):
        v=48 if r%3 else 67
        d.ellipse((512-r,512-r,512+r,512+r),outline=(v,v-5,v+3,125),width=1)
    d.ellipse((365,365,659,659),fill='#19151b',outline='#5b4551',width=4)
    d.arc((42,42,980,980),194,246,fill=(255,224,186,115),width=8)
    return im
export('vinyl_record.png',vinyl(),2,{'labelArea':[365,365,294,294],'pivot':[512,512]})
label=canvas((294,294));d=ImageDraw.Draw(label,'RGBA');d.ellipse((5,5,289,289),fill=P['cream'],outline=P['coral'],width=7);d.ellipse((142,142,152,152),fill='#34232b')
export('vinyl_record_label.png',label,3,{'pivot':[147,147]})
for i,(color,c) in enumerate(COLORS.items()):
    im=canvas((1024,1024));d=ImageDraw.Draw(im,'RGBA')
    rounded(d,(20,20,1004,1004),7,c,'#26151c',9)
    d.rectangle((48,48,976,976),outline=(246,214,181,90),width=8)
    d.rectangle((70,70,954,215),fill=P['cream'])
    d.rectangle((70,70,954,93),fill=c)
    d.rectangle((70,860,954,939),fill=(27,18,25,110))
    for k in range(4): d.line((75,270+k*125,950,270+k*125),fill=(244,215,176,25),width=2)
    grain(im,500,25)
    export(f'vinyl_sleeve_{color}.png',im,1,{'labelArea':[70,93,884,122]})

def deck():
    im=canvas((2048,760));d=ImageDraw.Draw(im,'RGBA')
    rounded(d,(24,45,2024,715),35,'#30262b','#b48158',12)
    rounded(d,(77,100,1971,668),25,'#463537','#d9a26a',6)
    rounded(d,(140,180,1060,588),15,'#1b171d','#ab765a',9)
    for x in (1215,1550):
        rounded(d,(x,178,x+270,385),13,'#2a1d1f','#b98860',9)
        rounded(d,(x+20,199,x+250,360),10,'#f2b76b','#6d402e',5)
        for j in range(7): d.line((x+45+j*28,230,x+42+j*28,260),fill='#593329',width=3)
        d.line((x+135,342,x+80,278),fill='#8b332d',width=5)
    for x in (1280,1650):
        d.ellipse((x-86,465,x+86,637),fill='#4b3b38',outline='#d8aa73',width=11)
        d.line((x,480,x,518),fill='#f3cf94',width=8)
    for i in range(6): rounded(d,(185+i*128,614,288+i*128,678),7,'#20171c','#6b4a3b',5)
    grain(im,1200,27)
    return im
export('deck_body.png',deck(),0,{'doorArea':[140,180,920,408],'buttonCentres':[[236+128*i,646] for i in range(6)]})
for state in ('open','closed'):
    im=canvas((920,408));d=ImageDraw.Draw(im,'RGBA')
    if state=='closed':
        rounded(d,(8,8,912,400),15,(91,68,70,175),'#b88865',9)
        rounded(d,(35,36,885,372),8,(45,31,37,150),'#dfbc91',4)
        d.polygon([(50,50),(290,35),(390,35),(70,190)],fill=(255,231,197,45))
    else:
        rounded(d,(8,220,912,398),13,(85,63,62,170),'#c9956c',9)
        d.line((22,218,898,218),fill='#e2b481',width=8)
    export(f'deck_door_{state}.png',im,2,{'pivot':[460,396]})
for name in ('play','pause','eject'):
    for state in ('up','pressed'):
        im=canvas((224,112));d=ImageDraw.Draw(im,'RGBA')
        y=14 if state=='up' else 24
        rounded(d,(8,y,216,y+78),12,'#e8d7b6' if state=='up' else '#bca98e','#6a493d',6)
        d.line((23,y+12,201,y+12),fill=(255,255,235,110),width=4)
        export(f'deck_button_{name}_{state}.png',im,3,{'state':state})

def crt():
    im=canvas((1600,1600));d=ImageDraw.Draw(im,'RGBA')
    rounded(d,(20,20,1580,1580),80,'#36252b','#c28b5d',28)
    rounded(d,(76,76,1524,1524),56,'#20191f','#8e5c4a',18)
    # Transparent 1:1 opening with no glass or visuals baked into the frame.
    d.rectangle((240,240,1360,1360),fill=(0,0,0,0))
    grain(im,550,25)
    # Punch out after adding surface texture so the opening stays fully clear.
    alpha=im.getchannel('A'); ad=ImageDraw.Draw(alpha);ad.rounded_rectangle((240,240,1360,1360),radius=55,fill=0);im.putalpha(alpha)
    return im
export('crt_frame.png',crt(),2,{'screenOpening':[240,240,1120,1120],'screenAspect':1})
im=canvas((1600,1600));d=ImageDraw.Draw(im,'RGBA');d.ellipse((240,260,1380,860),fill=(255,233,201,30));im=im.filter(ImageFilter.GaussianBlur(80));export('crt_glare.png',im,4)
im=canvas((1600,1600));d=ImageDraw.Draw(im,'RGBA')
for y in range(240,1360,4): d.line((240,y,1360,y),fill=(8,4,12,47),width=1)
export('crt_scanlines.png',im,5)

def prop(name,size,paint):
    im=canvas(size);d=ImageDraw.Draw(im,'RGBA');paint(d,size);grain(im,90,20);export(name+'.png',im,3)
def lamp(d,s):
    w,h=s;d.ellipse((w*.25,h*.91,w*.75,h*.98),fill='#8b5c3f',outline='#f2b76b',width=8)
    d.line((w*.5,h*.18,w*.5,h*.93),fill='#c79252',width=22)
    d.polygon([(w*.21,h*.15),(w*.79,h*.15),(w*.92,h*.42),(w*.08,h*.42)],fill='#70483c',outline='#e9b072')
    d.ellipse((w*.3,h*.38,w*.7,h*.48),fill=(255,193,100,190))
prop('prop_lamp',(520,820),lamp)
def plant(d,s):
    w,h=s;d.polygon([(w*.3,h*.7),(w*.7,h*.7),(w*.61,h*.97),(w*.39,h*.97)],fill='#9c6645',outline='#e6ad76')
    d.line((w*.5,h*.77,w*.5,h*.25),fill='#586b42',width=12)
    for x,y,ang in ((.25,.28,0),(.69,.21,1),(.31,.45,2),(.73,.46,3),(.48,.12,4)):
        d.ellipse((w*(x-.15),h*(y-.09),w*(x+.15),h*(y+.09)),fill='#617564',outline='#aab477',width=4)
prop('prop_plant',(600,780),plant)
def poster(d,s):
    w,h=s;rounded(d,(15,15,w-15,h-15),10,'#d8c3a2','#734736',8)
    d.rectangle((60,60,w-60,h-60),fill='#5b346b')
    d.ellipse((w*.2,h*.21,w*.8,h*.69),outline='#d87350',width=20)
    d.line((w*.15,h*.8,w*.85,h*.8),fill='#f2b76b',width=10)
prop('prop_poster',(640,900),poster)
def crate(d,s):
    w,h=s;d.polygon([(25,h*.27),(w-25,h*.27),(w*.9,h*.93),(w*.1,h*.93)],fill='#4b2a21',outline='#b67a4e')
    for y in (.44,.68,.84): d.line((w*.08,h*y,w*.92,h*y),fill='#a26842',width=24)
    for x in (.13,.87): d.line((w*x,h*.28,w*x,h*.92),fill='#d19860',width=13)
prop('prop_crate',(760,540),crate)
for on in (True,False):
    im=canvas((1100,360));d=ImageDraw.Draw(im,'RGBA')
    col=(179,103,225,255) if on else (86,65,91,255)
    d.arc((75,34,1025,326),180,360,fill=col,width=23)
    d.arc((230,103,870,295),0,180,fill=col,width=19)
    if on:
        glow=im.filter(ImageFilter.GaussianBlur(35));im=Image.alpha_composite(glow,im)
    export('prop_neon_'+('on' if on else 'off')+'.png',im,3)
for i,col in enumerate((P['coral'],P['violet'],P['amber'])):
    im=canvas((260,180));d=ImageDraw.Draw(im,'RGBA');rounded(d,(12,12,248,168),32,col,P['cream'],7);d.ellipse((73,43,187,137),outline=P['cream'],width=11);export(f'prop_sticker_{i+1}.png',im,4)

# Flat SVG controls remain tiny and crisp at any DPR.
ui={'play':'M 28 18 L 80 50 L 28 82 Z','pause':'M 25 20 H 44 V 80 H 25 Z M 56 20 H 75 V 80 H 56 Z','eject':'M 50 18 L 83 63 H 17 Z M 17 73 H 83 V 83 H 17 Z','volume':'M 15 39 H 35 L 58 20 V 80 L 35 61 H 15 Z M 69 33 Q 90 50 69 67'}
for name,shape in ui.items():
    (ROOT/f'ui_{name}.svg').write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="{shape}" fill="none" stroke="#e8d7b6" stroke-width="7" stroke-linejoin="round"/></svg>',encoding='utf8')
    entries[f'ui_{name}.svg']={'file':f'ui_{name}.svg','size':[100,100],'layer':6,'bytes':(ROOT/f'ui_{name}.svg').stat().st_size}
    icon=canvas((200,200)); idraw=ImageDraw.Draw(icon,'RGBA')
    if name=='play': idraw.polygon([(55,38),(160,100),(55,162)],fill=P['cream'])
    elif name=='pause':
        idraw.rounded_rectangle((51,40,84,160),radius=5,fill=P['cream'])
        idraw.rounded_rectangle((116,40,149,160),radius=5,fill=P['cream'])
    elif name=='eject':
        idraw.polygon([(100,36),(163,125),(37,125)],fill=P['cream'])
        idraw.rounded_rectangle((36,145,164,165),radius=4,fill=P['cream'])
    else:
        idraw.polygon([(35,80),(70,80),(113,42),(113,158),(70,120),(35,120)],fill=P['cream'])
        idraw.arc((93,45,171,155),-60,60,fill=P['cream'],width=10)
    export(f'ui_{name}.png',icon,6)
(ROOT/'ui_make_tape.svg').write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 320"><rect x="8" y="8" width="496" height="304" rx="23" fill="#e8d7b6" stroke="#70483c" stroke-width="10"/><rect x="34" y="35" width="444" height="250" rx="12" fill="none" stroke="#d87350" stroke-width="5"/><circle cx="256" cy="160" r="58" fill="none" stroke="#5b346b" stroke-width="11"/><path d="M256 126v68M222 160h68" stroke="#5b346b" stroke-width="11"/></svg>',encoding='utf8')
entries['ui_make_tape.svg']={'file':'ui_make_tape.svg','size':[512,320],'layer':6,'labelArea':[47,221,418,48],'bytes':(ROOT/'ui_make_tape.svg').stat().st_size}
card=canvas((1024,640));cd=ImageDraw.Draw(card,'RGBA')
rounded(cd,(16,16,1008,624),46,P['cream'],P['brick'],20)
rounded(cd,(68,70,956,570),24,None,P['coral'],10)
cd.ellipse((396,192,628,424),outline=P['plum'],width=20)
cd.line((512,258,512,358),fill=P['plum'],width=22)
cd.line((462,308,562,308),fill=P['plum'],width=22)
export('ui_make_tape.png',card,6,{'labelArea':[94,442,836,96]})

web_bytes=sum(e.get('webpBytes',e['bytes']) for e in entries.values())
manifest={'version':1,'units':'export pixels; 2x logical size except exact requested backgrounds','lighting':'upper left','camera':'front','palette':P,'layerOrder':['background','case or sleeve','cassette or vinyl or frame','reel, label, door, prop','glass glare','scanlines','UI'],'threejs':{'textureColorSpace':'SRGBColorSpace','transparentMaterial':True,'screenTextureAspect':1,'pivotRule':'coordinates measured from upper left in the listed image size'},'webReadyBytes':web_bytes,'under5MB':web_bytes<5_000_000,'assets':entries}
(ROOT/'manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf8')
print(f'{len(entries)} assets; WebP/SVG payload {web_bytes/1_000_000:.2f} MB; target <5 MB: {web_bytes<5_000_000}')
