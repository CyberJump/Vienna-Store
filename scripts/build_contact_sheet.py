from PIL import Image, ImageDraw, ImageOps
from pathlib import Path

root = Path(__file__).resolve().parents[1] / 'public' / 'shop-assets'
rows = [
    ['shop_background_desktop.png', 'shop_background_mobile.png'],
    ['cassette_charcoal_front.png','cassette_cream_front.png','cassette_amber_front.png','cassette_cobalt_front.png','cassette_ruby_front.png','cassette_sage_front.png'],
    ['cassette_box_charcoal_front.png','cassette_box_cream_front.png','cassette_box_amber_front.png','cassette_box_cobalt_front.png','cassette_box_ruby_front.png','cassette_box_sage_front.png'],
    ['cassette_charcoal_spine.png','cassette_cream_spine.png','cassette_amber_spine.png','cassette_cobalt_spine.png','cassette_ruby_spine.png','cassette_sage_spine.png', 'cassette_reel.png'],
    ['cassette_box_charcoal_spine.png','cassette_box_cream_spine.png','cassette_box_amber_spine.png','cassette_box_cobalt_spine.png','cassette_box_ruby_spine.png','cassette_box_sage_spine.png'],
    ['vinyl_record.png','vinyl_record_label.png','vinyl_sleeve_charcoal.png','vinyl_sleeve_cream.png','vinyl_sleeve_amber.png','vinyl_sleeve_cobalt.png','vinyl_sleeve_ruby.png','vinyl_sleeve_sage.png'],
    ['deck_body.png','deck_door_open.png','deck_door_closed.png'],
    ['deck_button_play_up.png','deck_button_play_pressed.png','deck_button_pause_up.png','deck_button_pause_pressed.png','deck_button_eject_up.png','deck_button_eject_pressed.png'],
    ['crt_frame.png','crt_glare.png','crt_scanlines.png'],
    ['prop_lamp.png','prop_plant.png','prop_poster.png','prop_crate.png','prop_neon_on.png','prop_neon_off.png','prop_sticker_1.png','prop_sticker_2.png','prop_sticker_3.png'],
    ['ui_make_tape.png','ui_play.png','ui_pause.png','ui_eject.png','ui_volume.png'],
]
width=2400; margin=24; row_height=280
sheet=Image.new('RGB',(width,margin*2+len(rows)*row_height),(29,22,28))
draw=ImageDraw.Draw(sheet)
for ri, row in enumerate(rows):
    y=margin+ri*row_height
    cell_w=(width-margin*2)//len(row)
    for ci,name in enumerate(row):
        x=margin+ci*cell_w
        draw.rounded_rectangle((x+4,y+4,x+cell_w-5,y+row_height-6),radius=12,fill=(58,41,45),outline=(129,91,74),width=2)
        image=Image.open(root/name).convert('RGBA')
        thumb=ImageOps.contain(image,(cell_w-24,row_height-44),Image.Resampling.LANCZOS)
        sheet.paste(thumb,(x+(cell_w-thumb.width)//2,y+8+(row_height-44-thumb.height)//2),thumb)
        label=name.replace('.png','').replace('_',' ')
        draw.text((x+12,y+row_height-27),label,fill=(232,215,182))
sheet.save(root/'contact_sheet.png',optimize=True)
print(root/'contact_sheet.png')
