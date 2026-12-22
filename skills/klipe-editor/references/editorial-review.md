# Speech, References, and Review

## Build From Speech

Use the edited timeline as the timing authority. Existing captions may contain
manual corrections: prefer them over the original transcript. A source transcript
must be remapped through keepRanges; never attach removed words to a surviving
sentence. For multiple sources, verify the source/time map before using a transcript.

Describe a short beat list: interval, spoken point, intended visual, source of
supporting imagery. Keep factual wording faithful to the speaker. Choose emphasis
and SFX by meaning; do not interpret a keyword match as proof that a cut is good.
Check the audio around any proposed pause cut, including the final consonant,
breath, and start of the next phrase. Do not delete every breath.

Use the existing authorization: when the user requested a full edit, proceed.
When they requested a preview before rendering, deliver the editable preview first.
For a new style, verify a representative short section before repeating it across
the project; this need not become an extra approval step.

## Edit the scene before adding effects

Watch the lead-in, the change and its consequence. Identify the question,
reveal or contrast the viewer should notice. Cut on a thought, gesture or
change of focus. Use a J-cut to lead into the next idea or an L-cut to carry
speech across supporting footage when it improves continuity. Preserve the
speaker's meaning and room tone. Check both sides of a cut frame by frame for
stale images, mask jumps, one-frame flashes and mismatched gaze or scale.

Choose a primary focus for each beat. A title moving behind the speaker can
already direct attention. Try that moment with dialogue alone before combining
it with a punch-in, transition and impact. Give the viewer time to read the
complete title. Match the movement, weight, contrast and timing of an approved
reference while respecting the new speaker's cadence.

## Sound design and review

- Compare the reference at the same perceived speech level. Map the opening,
  turning points and quiet spaces. Keep an approved opening independent of
  title accents. Respect the requested music and dialogue choices.
- Distinguish a chapter heading, key question or payoff from a routine caption.
  Audition a purposeful accent on important reveals. A complaint about a
  particular noise may call for a new timbre or timing. Compare the old cue,
  a replacement and silence against the same dialogue. For a title sliding
  into position, try placing a soft sweep's peak near maximum travel speed.
  For a stamp, try a short attack as it lands. Avoid repeating one preset
  mechanically across all titles.
- Audition available effects in the scene. A low impact can establish the
  opening, a whoosh follows movement, and a shutter can mark a freeze or
  photograph. Repeated emphasis loses contrast. If an effect adds no useful
  cue, leave the voice exposed. When a user flags a noise, identify its file
  and time, then compare the passage with the suspect sound muted.
- Align the audible attack or whoosh peak with the visual event. Subtract
  the time to peak from the cue position. Listen across overlapping tails,
  soften abrupt edges and leave consonants clear. Recheck in mono and on a
  small speaker when available. Check the encoded mix for clipping and sync.
  Report measured tests separately from listening tests.
- For rendered clips in Cortes, work in local MP4 time, including any outro.
  Where supported, regenerate the timeline in renders/cortes.json from the
  same edit and mix events. Keep titles, voice peaks and isolated SFX aligned.
  Verify each WAV against the sound in context. Preserve unrelated clips and
  the main project. Keep course assets private unless sharing is authorized.

## Match a Moving Reference

Compare at least entrance, settled state, and exit at equivalent speech timestamps.
Record font file and weight, line breaks, line offsets, baseline distance, size,
entry travel distance, duration, easing, stagger, and any requested blink timing.
Do not substitute opacity animation for a requested upward translation.
Keep every title's editable text wired to the scene parameters. Inspect the
rendered glyphs; a declared font family is not evidence that the font loaded.

If two attempts fail in the same way, inspect the responsible preview/render or
font path before making another visual guess. A paused screenshot cannot prove
that an animation matches.

## Local Assistant

There is no in-editor assistant panel; use the local tools from the agent chat.
Save pending editor changes before analyzing the on-disk config.
`POST /api/assistant/analyze` takes
`{config, faces: false}` and the current project's `X-Projeto` header. It returns
a job id; poll `/api/assistant/job?id=...` for the result. Analysis is read-only.
Suggestions are rule-based, grounded in the current captions/transcript. Applying
them must preserve ordinary editable clips; Save remains manual.
An analysis is invalid once the project snapshot changes.

The vision worker is optional. Install with `python tools/setup_assistant_vision.py`.
Face detection samples frames; absence of a detection does not prove a face is
clear. Check actual composition, especially with zooms and split layouts.

Person segmentation creates an alpha side-by-side video in the project and a
B-roll proposal with `foreground: true`. This layer goes above titles and below
captions in both preview and render. It is a generated mask asset, not an editable
rotoscope path. Verify edges, timing, hands, and background leakage. Automatic
generation currently accepts up to 30 seconds without a source transform or zoom.
Later source/zoom changes require regenerating the mask.

## Delivery Evidence

Check missing media, invalid intervals, accidental overlaps, fast captions, mute
states, text clipping, safe areas, and voice versus music/SFX by listening. The
assistant's structural report does not measure intelligibility or guarantee
perfect person segmentation. Verify the actual exported affected range when
changing composition. Name only checks actually run and disclose outstanding ones.

## Trilha, efeitos e entrega

Se o pedido for apenas tratamento de imagem, preserve o áudio original e a sincronia. Se o projeto incluir montagem sonora, compare opções curtas sob a mesma fala. Observe emoção, andamento, transições e espaço para as palavras. Mantenha voz, música e efeitos editáveis em separado. Confira os trechos de fala mais baixa, os cortes e o resultado em alto-falante pequeno. Antes de recomendar uma faixa para publicação, confirme a origem e o uso previsto com o fornecedor e guarde os dados da licença com a versão final. Consulte [Som e distribuição](shootify.md#som-e-distribuição) quando aplicável.
