# Shop asset kit for Three.js

The PNGs are 2x source art. Use the matching WebP files on the web; the total
WebP/SVG payload is recorded in `manifest.json`. All object art has transparent
backgrounds and a straight-on view. Coordinates in the manifest are measured
from the top left of each source image.

## Assembly

1. Put the desktop or mobile background on an unlit back-wall plane. Keep its
   pixel aspect ratio; swap at the mobile breakpoint.
2. Put each cassette box behind its cassette. The box is a separate object and
   stays on the shelf when the cassette moves to the deck. Use the matching
   front and spine texture on the case mesh. The live Three.js scene also has a
   procedural `CassetteCase` model with paper labels drawn from tape metadata.
3. Put `cassette_reel.webp` twice above the cassette shell, centered at the
   `reelCentres` coordinates. Rotate each reel around its `pivot` during playback.
   The shell texture has empty reel wells, so it does not show stationary hubs.
4. Map vinyl sleeve textures to six thin box meshes. Map `vinyl_record.webp` to
   a disc and `vinyl_record_label.webp` to a separate, slightly forward disc.
   Rotate the record and label together.
5. Layer the deck body, cassette, door state, then button state. The deck body
   has empty button sockets. Swap `up` and `pressed` button textures in response
   to input; animate the door around its lower `pivot`.
6. Keep the CRT opening at 1:1. Place the live ASCII CanvasTexture behind the
   opening, then place the glass glare and scanline overlays in front. Use
   `transparent: true` and `depthWrite: false` on overlays.
7. Draw all names, artists, side labels, and UI text in code onto separate
   CanvasTextures or DOM elements. The exported object art contains no text.

## Rendering

Use `THREE.SRGBColorSpace` for color textures. Alpha textures should use
`transparent: true`; thin overlays should turn off depth writing. Give planes
roughly 0.01 world units of depth separation to avoid z fighting. Make the key
light warm and place it above and to the left. Use a dim violet emissive light
for the neon prop. The art works as plane textures or as visual references for
shaped meshes with wood, plastic, metal, glass, and paper materials.

The live shop uses Three.js meshes for its cassettes, spinning reels, deck,
CRT, shelves, and lamp. The new cassette cases are independent shelf objects,
and the live CRT canvas is square to match this kit.
