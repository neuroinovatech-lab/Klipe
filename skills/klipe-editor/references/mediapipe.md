# MediaPipe: Hands, Body, Face, Objects And Sounds

Read this before you make anything follow a person or an object, place
something by what the person does (a gesture, a smile, a raised hand), or use
what is heard (laughter, applause, music). `SKILL.md` rules still apply. The
person cutout used by effects is in [efeitos.md](efeitos.md).

## What Klipe can see

All models come from Google's official MediaPipe catalog. They live in
`models/mediapipe/`, and the installer downloads them
(`tools/mediapipe_modelos.py --listar` shows what is there).

| Sense | What you get | Model |
|---|---|---|
| Hands | 21 points per hand, up to each fingertip, and 7 gestures | gesture_recognizer |
| Body | 33 points: shoulders, elbows, wrists, hips, knees, ankles, feet | pose_landmarker_full |
| Face | 30 named points (eyes, iris, mouth, brows, nose, chin) and 52 expressions | face_landmarker |
| Objects | box and type, 80 types (cup, cell phone, book, bottle, dog...) | efficientdet_lite2 |
| Point cutout | the object under a point, cut out of one frame as a PNG | magic_touch |
| Sounds | 521 types in ~1 s windows (laughter, applause, music, dog...) | yamnet |
| Person cutout | person vs background, for effects and Remover fundo | selfie_multiclass |

These are senses, not a list of effects to apply. Decide what the edit needs
from the content and the brief, then use whichever sense gives you the facts:
where something is, when something happens, or the shape of an object. A
graphic that follows a hand, a sound effect on a thumbs-up, a zoom on a laugh,
captions kept clear of gesturing hands: each of these is one way to use the
facts. Do not add tracking just because it exists.

All commands below are `python skills/klipe-editor/scripts/rastreio.py <action>
public/projects/<slug>/edit_config.json ...`. Times are timeline seconds.

## Workflow

1. **Analyze once.** `gerar` runs every sense over the whole video (`--trecho
   A B` for part, `--tarefas maos,rosto` for some). It takes about 2 s of
   compute per 1 s of video. Results go in `public/projects/<slug>/assistant/`
   and are indexed in `assistant/rastreios.json`, not in `edit_config.json`.
   They are tied to the current `videoSrc`. If the main video is replaced or
   consolidated, they stop being used and you run `gerar` again.
2. **Look before acting.**
   - `listar` shows what was seen and the point names.
   - `pontos --em S` gives screen pixel positions, the gesture, the top
     expressions and the objects at that second. Add `--todos` for every part.
   - `ver --em S` writes a JPG of the frame as it appears on screen (zoom and
     clip transform applied) with the points drawn. Open it. Never place
     something by a point you have not seen.
   - `eventos` lists, over time, gestures, expressions (smile, open mouth,
     blink, raised brows...), objects that appear, and sounds. Add `--tipos
     maos` for when each hand is on screen. Add `--json` for data.
3. **Act** with normal Klipe items. Follow a point with `seguir` or `objeto`.
   For everything else (titles, SFX, zooms, cuts), place items yourself at
   the times `eventos` gives.
4. **Verify.** Run the validator, then check the frames in the editor
   (`/p/<slug>`, reload after the script wrote the config). Render the range
   and compare the preview and render at the same seconds.

## Point names

Points are `group.part`. Sides are the PERSON's own (in an unmirrored video,
their right hand is on the left of the screen). For a mirrored selfie video,
pass `--espelhado`; it swaps every side at once.

- `mao_direita.*`, `mao_esquerda.*`, and `mao.*` (the hand seen most):
  `pulso`, `palma`, `centro`, and `{polegar,indicador,medio,anelar,minimo}_{base,meio,junta,ponta}`.
- `corpo.*`: `nariz`, `ombro_esquerdo`, `cotovelo_direito`, `pulso_esquerdo`,
  `quadril_direito`, `joelho_*`, `tornozelo_*`, `calcanhar_*`, `pe_*`, plus
  `peito`, `quadril` and `cabeca`. Use `corpo2.*` for a second person (`gerar
  --pessoas 2`).
- `rosto.*`, and `rosto2.*` for a second face: `centro`, `olho_esquerdo`,
  `olhos`, `boca`, `labio_cima`, `nariz`, `testa`, `queixo`,
  `sobrancelha_direita`, `bochecha_esquerda`, `lado_direito`...
- `objeto.<type>`: centre of the object box, Portuguese or English type
  (`objeto.copo`, `objeto.cup`, `objeto.celular`).

A wrong name fails with the list of valid parts.

## Following a point

- `objeto --imagem X.png --ponto mao_direita.indicador_ponta --de A --ate B`
  - Puts an image on screen that follows the point. Use a PNG with
    transparency.
  - It becomes an editable b-roll with `alpha`, centred on the point.
  - Size: `--altura px`, or `--largura px`. The default is 16% of the frame
    height.
  - `--surge` sets the fade in and out (0.15 s by default).
- `seguir --item <brollId> --ponto ...` makes an existing b-roll follow.
  - It writes `posX` and `posY` keyframes, and `scale` keyframes too with
    `--escala-com`.
  - B-roll layers scale around the frame centre, so the content that sits at
    the centre of the layer is what lands on the point.
- Options for both:
  - `--deslocar DX,DY` sets an offset in screen px (`0,-80` is 80 px above).
  - `--escala-com` makes the size follow the hand, face, shoulders or object
    box (closer means bigger).
  - `--suave` runs from 0 (raw) to 1 (very smooth). The default is 0.5. It
    has no lag: the smoothing runs forward and backward.
  - `--lacuna S` bridges gaps up to S seconds in a straight line. The default
    is 0.5.
  - `--tolerancia px` is the largest error allowed when reducing keyframes.
- The output reports where the point disappears for longer than `--lacuna`.
  The item holds its last position there. Decide what to do about it: shorten
  or split the item, fade it, or accept it.
- Positions go through the same zoom and main-clip transform as the render
  (`motioncore/rastreio.tela`), so a following item stays on the hand during
  a zoom. If you add or change a zoom or the main clip transform afterwards,
  run `seguir` again. Keyframes are baked in screen space.
- B-roll keyframes cover position and scale only. There is no rotation.
- To lift a real object out of the footage, use `recortar-objeto --em S`. It
  makes a PNG you can pass to `objeto`.
  - Say where: `--x --y` (screen px), `--objeto copo` (a detected type), or
    `--ponto mao_direita.palma`.
  - The model takes the largest thing under the point. On a small object (a
    pin, a ring) it takes the whole person. Add `--raio 120` so it only looks
    around the point.
  - Open the PNG before using it.

## Limits to tell the user about

- Hands: fast motion blur, a hand leaving the frame, or a hand hidden behind
  something loses it for some frames. That is what `--lacuna` and the
  reported gaps are for.
- Gestures: only 7 exist. They are `Thumb_Up`, `Thumb_Down`, `Victory`,
  `Pointing_Up`, `Open_Palm`, `Closed_Fist` and `ILoveYou`. Anything else
  (a wave, a count on the fingers) has to be read from the hand points
  yourself.
- Objects: there are 80 everyday types, analysed about 6 times per second.
  Something outside those types is not found. Use `recortar-objeto` with a
  point instead.
- Sounds: the labels are the English AudioSet names (`Laughter`, `Applause`,
  `Music`). Speech and silence are left out of `eventos`.
- Mac with an Intel chip: MediaPipe does not exist there, so none of this is
  available.

## When an effect type needs these points

A new `style: "efeito"` type can read hand, face or body points. It loads the
track with `motioncore.rastreio.Rastreio.abrir(path)` and maps points with
`tela()`. The effect's cache key must then include the track file. Otherwise
regenerating the track will not redraw the effect. Follow the new-type rules
in [efeitos.md](efeitos.md).
