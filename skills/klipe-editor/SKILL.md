---
name: klipe-editor
description: Edit, create, repair, validate, and render Klipe video projects with timeline-safe changes and MotionCore preview/render parity. Use for work inside a Klipe repository or a public/projects/SLUG project; do not use for unrelated video tools or projects.
---

# Klipe Editor

Work on the real editable Klipe project, not only on a flattened MP4. Preserve
the user's timeline and make the smallest change that satisfies the request.

## Start Here

1. Locate the Klipe root by finding `editor-server.js`, `editor.html`, and
   `motioncore/` together. Do not assume the current directory is the app that
   is actually running.
2. Resolve the project slug from the URL or request and inspect
   `public/projects/<slug>/edit_config.json` before editing anything.
3. Inspect existing changes and media. Treat unknown work as user work; never
   regenerate the whole config to make a narrow correction.
4. Measure source media with FFprobe. Do not infer duration, frame rate,
   dimensions, or audio presence from filenames.
5. Choose the applicable mode in [references/workflows.md](references/workflows.md).
6. For speech, pacing, transitions, sound design, or reference matching, use
   [references/editorial-review.md](references/editorial-review.md). Review
   picture and dialogue together before committing a visual or sonic accent.

## Fotografia e continuidade

Para planejar, analisar, editar ou validar imagens de vídeo, consulte [Fotografia e cor](references/fotografia.md). Inclua essas orientações em prompts de vídeo. Em testes de tratamento, use amostras de até 10 segundos.

## Editing Decisions

- Let the subject and reference determine typography, palette, material, and
  motion language. Do not inherit the last video's look unless continuity was
  requested.
- Build around content beats rather than equal time slices. On-screen text must
  be anchored to what is said or deliberately identified as editorial copy.
- Use `videoClips` for the primary footage, `brolls` for supporting media,
  `titles` for native styles or MotionCore scenes, `zooms` for camera emphasis,
  and the audio tracks for music/SFX. Keep each concern editable.
- For vertical video, prefer top/bottom compositions over side-by-side panels
  unless the brief asks for another layout.
- In a motion-heavy edit, do not leave still images inert. Give them restrained
  pan, zoom, reveal, or parallax appropriate to the beat.
- Use transitions to express a beat change. Do not hide a bad cut with a random
  effect, and do not leave an accidental dry cut between designed sections.
- Keep captions and titles as editable text. Do not bake them into replacement
  footage merely to make preview look correct.

## MotionCore Scenes

For custom motion, read these files from the active Klipe root as needed:

- `motioncore/cena/PROMPT.md` for universal creative rules.
- `motioncore/cena/BRIEFING.md` for turning speech into beats.
- `motioncore/cena/DSL.md` for the exact scene schema and supported fields.

Use `style: "cena"` with a validated `cena` object. Prefer native DSL
primitives, including animated `numero`, before introducing a hardcoded style.
Never invent a field: run `motioncore.cena.validar()` and fix every error.

## Video Effects And Person Cutout

`style: "efeito"` items draw on the footage itself: behind or around the
person, background swap, virtual camera, silhouette. They need Klipe's
MediaPipe person cutout, made headless by
`skills/klipe-editor/scripts/recorte_pessoa.py`. The effect types already in
the catalog came from one client's reel: they are capabilities, not a menu, and
their defaults are placeholders. Decide from the content; write texts for this
video; build a new type when the idea needs one. Read
[references/efeitos.md](references/efeitos.md) before adding effects, creating a
type, or fixing a cutout error the user points at ("background showing at
2.1 s"): it has the cutout, retouch, frame-check, and new-type workflows.

## Hands, Body, Face, Objects And Sounds

Klipe runs MediaPipe locally. It knows where the hands are (fingertips
included), plus 7 gestures, 33 body points, the face (eyes, mouth, brows) with
52 expressions, 80 object types, and 521 sound types. It can also cut the
object under a point out of a frame.
`skills/klipe-editor/scripts/rastreio.py` analyzes a project once, shows
the points on the real screen frame, makes any b-roll or PNG follow a point
(keyframes that survive zoom), and lists gestures, expressions, objects and
sounds over time. These are senses, not effects to sprinkle on: use them when
the edit needs to know where or when something is. Read
[references/mediapipe.md](references/mediapipe.md) first.

## Project Integrity

- A project is isolated by slug. Never write one project's config or media into
  another project.
- Store distributable media inside the project or an included public library.
  Avoid absolute paths and references to another client's project.
- Manual Save is authoritative in the editor. Direct file edits must not be
  presented as an editor Save test; verify both paths when save behavior matters.
- Preview and render must agree in composition, timing, visibility, opacity,
  audio mix, and titles.
- Do not include credentials, databases, caches, generated renders, or personal
  media in a public package.

## Required Verification

Run the bundled validator before opening the editor:

```bash
python skills/klipe-editor/scripts/validate_project.py public/projects/<slug>/edit_config.json
```

Then:

1. Open `/p/<slug>` and verify the expected tracks and total duration.
2. Play the affected beats at normal speed and inspect representative frames.
3. Test Save when the task touches persistence.
4. Render the affected range or full project and compare it with preview.
5. Report the project path, render path, checks run, and any remaining mismatch.

Do not claim a visual match from config inspection alone. For reference-driven
work, compare screenshots at equivalent timestamps.

## Estúdio azul e âmbar — Mac, V1, Rec.709

For a locked 16:9 talking-head shot with a centered subject, cool blue wall on one side and warm practical light on the other, read [references/estudio.md](references/estudio.md). Use the installed Estúdio azul e âmbar process for this request if compatible. Do not apply this look automatically to unrelated projects. It operates on the main source, before timeline effects. Keep the original and manual Save.
