# Video Effects And The Person Cutout

Read this before adding a `style: "efeito"` item, inventing a new effect, or
fixing an error in the person cutout. `SKILL.md` rules still apply.

## What the engine is

`motioncore/efeitos/` draws on the footage itself. It can put things behind
the person, replace or rebuild the background, move a virtual camera, or trace
the silhouette. Preview (`preview_server.py`) and render (`forge_render.py`)
call the same code, so what the editor shows is what the export gets.

An effect is a title item:

```json
{"id": "fx-1", "startSec": 4.2, "endSec": 6.0, "text": "label shown in the timeline",
 "style": "efeito", "opcoes": {"tipo": "<type id>", "textos": {"<field>": "<value>"}}}
```

- The item time is the time in the main video. The engine reads the original
  footage around `startSec`, so moving the item changes what it shows.
- Opaque types draw the whole frame. Klipe zooms and color under them are
  replaced. Overlay types draw only what goes on top, so Klipe zoom and
  color still apply under them.
- `opcoes.recorte_borda` works on every type. It is in px of the 1080-wide
  space, from -40 to 40: negative shrinks the cutout, positive grows it.
- Hidden keys (`_fonte`, `_inicio`, `_mascaras`) are injected at preview or
  render time. Never write them into the config.

The types that exist today were built for one client's reel. They are a set of
capabilities, not a menu. Choose from what the content and the brief ask for:

1. An existing type does exactly that. Use it, with texts written for this
   video.
2. Text or graphics alone do it. Use a MotionCore `cena`, zooms, B-roll and
   transitions. See `SKILL.md`.
3. It needs to interact with the image or the person in a way no type does.
   Write a new type (last section).

List what exists without memorizing it:

```bash
python -c "import json,sys; sys.path.insert(0,'.'); from motioncore.efeitos import catalogo; print(json.dumps(catalogo(), ensure_ascii=False, indent=1))"
```

Defaults in the catalog are neutral placeholders that name the field. Always
fill `textos` with real copy for the current video; never copy copy, handles or
names from another project.

## Person cutout

Every type that reads the person needs a cutout covering the item. These are
the ones that read `q.mt`, `F.contorno`, `F.placa` or the head track, listed
in `PRECISA_PESSOA` in `motioncore/efeito_fonte.py`. Without a cutout they
fall back to drawing over everything.

Klipe makes the cutout with its own tool, the MediaPipe Selfie Multiclass
model in `tools/assistant_vision.py`. It is the same tool as the "Remover
fundo" panel. Run it headless:

```bash
python skills/klipe-editor/scripts/recorte_pessoa.py listar public/projects/<slug>/edit_config.json
python skills/klipe-editor/scripts/recorte_pessoa.py gerar  public/projects/<slug>/edit_config.json
```

`gerar` works like this:

- It cuts what the effect items still miss, plus a 2.5 s margin (`--margem`).
  The background-plate types use footage around the item.
- It merges the ranges and splits them into jobs of at most 30 s. Use
  `--trecho A B` to force a range.
- It writes `projects/<slug>/assistant/person-<uuid>.mp4`, color and mask side
  by side, at the project fps. It registers each file in `efeitoMascaras`
  (`src`, `startSec`, `endSec`). It adds no timeline layer.
- It needs a Python with `mediapipe` and `cv2`. It uses `--python`, then
  `KLIPE_VISION_PYTHON` (the server's setting), then `.venv-vision`, then its
  own interpreter.
- It edits `edit_config.json` directly. If the editor is open, reload
  `/p/<slug>` before touching it, because an editor Save would write the old
  state back.

Mask sources are used in this order:

1. `mascara.mp4` next to the video, grayscale, for the whole video.
2. `efeitoMascaras`.
3. The legacy `personMaskSrc` WebM.

When a recorte is redone or retouched, the new entry goes first in the list and
wins.

Timing pitfall: a mask must have the same fps and timestamps as the video. A
mask written at 30 fps for 29.97 fps footage drifts about one frame every 33 s.
The effect then shows a dark rim on one side of the head that looks like a
drawing bug. The Klipe tool resamples to the project fps. Do not hand-make
masks with a fixed `-r`.

## Fixing cutout errors

The user will point at a moment, for example "background shows above the head
at 2.1 s". Look before changing anything:

```bash
python skills/klipe-editor/scripts/quadro_efeito.py public/projects/<slug>/edit_config.json 2.1 --recorte --grade
```

This prints a JPG path. It shows the finished frame and the mask over magenta.
Magenta inside the person is a missing piece. Background outside the person is
an extra piece. The grid is in video coordinates (1080x1920 for vertical).

Then pick the smallest fix:

| What you see | Fix |
|---|---|
| A loose blob of background (a tuft, a patch of wall) | `gerar --trecho A B` again. Island removal is on by default; `--sem-ilhas` turns it off. |
| The whole edge is too wide or too tight on one item | `opcoes.recorte_borda` on that item (for example `-6`) |
| A local error during a few frames | `retocar --de A --ate B --tirar X,Y,RAIO` (extra background) or `--por X,Y,RAIO` (missing person). `--suave` sets the circle's soft edge. |
| The model misses a lot | `gerar --trecho A B --limpeza 70` (0-100, like the panel) or `--suavidade` |
| Undo the last change | `voltar --em SEGUNDO` |

Notes on the fixes:

- Nothing is deleted. Each regenerated or retouched file is new, and the
  previous one is listed in `antes`.
- Check again with `quadro_efeito.py` at the same second and one second around
  it before reporting.
- Report what you changed, the file and the time range.

## Writing a new effect type

A type is a function `ef_<id>(q)` that draws one frame on `q.c`. `q.c` is a
skia canvas already scaled to the logical 1080x1920 space. Put the function
in `motioncore/efeitos/desenhos.py`, or in a new module imported by
`motioncore/efeitos/__init__.py`.

What `q` gives you:

- **Time:** `q.f` (frame), `q.tl` (seconds into the item), `q.dur`, `q.fps`,
  and `q.t_abs` (second in the video).
- **Texts and cache:** `q.tx` holds the item's texts. `q.cache` is a dict per
  item, for heavy work done once.
- **Pixels:**
  - `q.fr` is the current video frame (RGB array, real size `q.w` x `q.h`).
  - `q.mt` is the person mask (uint8, same size, `recorte_borda` already
    applied).
  - `q.S` is real px per logical px.
- **Analysis (`q.F`):**
  - `quadro(f)` and `matte(f)` return any frame of the item.
  - `m4()` returns the mask at 1/4 size for every frame.
  - `cab(f)` and `cabecas()` give the face center. `cam(f)` gives a camera
    that follows the head with a spring.
  - `contorno(f)` gives the silhouette as a path. `deslocamento()` gives the
    image motion.
  - `placa()` gives a clean background plate (person removed, static camera).
    `placa_limpa(fr, m)` does the same for one frame.
  - `foto(t, w, h)` and `fotos(n, w, h)` give stills of the video.
- **Helpers in `desenhos.py`:**
  - `por_tras(q, fr, mt, draw)` draws something behind the person.
  - `pessoa_sobre(bg, fr, mt)` and `pessoa_rgba(fr, mt)` place or extract the
    person.
  - `superficie(q)` gives a real-size canvas. `saida(q, d)` fades out the end.
  - `motioncore/efeitos/comum.py` has easing, text and shadow helpers.

Rules for a new type:

- **Determinism:** the same item and frame must give the same pixels.
  Preview caches clips and render runs in parallel. Seed any randomness.
- **Timing:** entry and exit times are fixed seconds, not a fraction of the
  item, so long items hold instead of crawling.
- **Registration:** register the type in `TIPOS`. A field is
  `(id, neutral default that names the field)`. Mirror the same id and fields
  in `public/klipe-efeitos.js` `TIPOS` (the editor panel). If the type reads
  the person, add it to `PRECISA_PESSOA`.
- **Versioning:** bump `VERSAO_DESENHO` in `motioncore/efeito_fonte.py`
  whenever drawing or mask code changes. It is part of the preview and render
  cache key.
- **Library:** a new type also appears in the editor library for every
  project. Add one only when the user asked for that new effect, or say so and
  get a yes first. The description states the mechanism, not one video's story.
- **Verification:** run
  `python -m unittest discover -s tests -p "test_*.py"` and
  `validate_project.py`. Check frames with `quadro_efeito.py`. Then follow
  `SKILL.md` verification in the editor: open, play, render the range, compare.
