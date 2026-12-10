"""Optional local face analysis and person segmentation for Klipe.

Receives one JSON request on stdin; writes one JSON result on stdout.
MediaPipe model is obtained separately from Google's official model catalog.
"""
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def dimensions(config, maximum=960):
    w, h = int(config.get('width', 1920)), int(config.get('height', 1080))
    if w < 16 or h < 16 or max(w, h) > 7680:
        raise ValueError('Dimensoes invalidas.')
    ratio = min(1, maximum / max(w, h))
    return max(2, round(w * ratio / 2) * 2), max(2, round(h * ratio / 2) * 2)


def decode_args(req, start, duration, w, h, fps):
    return [req['ffmpeg'], '-v', 'error', '-nostdin', '-ss', str(start), '-i', req['source'],
            '-t', str(duration), '-an', '-vf',
            f'scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},fps={fps}',
            '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1']


def frames(req, start, duration, w, h, fps):
    import numpy as np
    with tempfile.TemporaryFile() as log:
        p = subprocess.Popen(decode_args(req, start, duration, w, h, fps), stdout=subprocess.PIPE,
                             stderr=log, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        try:
            while True:
                data = p.stdout.read(w * h * 3)
                if not data:
                    break
                if len(data) != w * h * 3:
                    raise RuntimeError('Quadro incompleto ao decodificar o video.')
                yield np.frombuffer(data, dtype=np.uint8).reshape(h, w, 3)
            if p.wait(timeout=30):
                log.seek(0)
                raise RuntimeError(log.read().decode('utf8', errors='replace')[-2000:])
        finally:
            if p.poll() is None:
                p.kill()
                p.wait()
            p.stdout.close()


def face_analysis(req):
    import cv2
    cfg = req['config']
    w, h = dimensions(cfg, 640)
    # Haar ships with OpenCV: no external model download or video upload.
    detector = cv2.CascadeClassifier(str(Path(cv2.data.haarcascades) / 'haarcascade_frontalface_default.xml'))
    if detector.empty():
        raise RuntimeError('Modelo de rosto do OpenCV indisponivel.')
    duration = float(cfg['videoDuration'])
    step = max(.5, duration / 300)
    result = []
    for i, frame in enumerate(frames(req, 0, duration, w, h, 1 / step)):
        gray = cv2.cvtColor(frame, cv2.COLOR_RGB2GRAY)
        found = detector.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=5, minSize=(24, 24))
        for x, y, fw, fh in found:
            # Padding includes detector jitter and nearby hair/chin.
            result.append({'startSec': max(0, i*step-step/2), 'endSec': min(duration,(i+1.5)*step),
                           'x': max(0, (float(x)-fw*.18)/w), 'y': max(0,(float(y)-fh*.24)/h),
                           'w': min(1, float(fw)*1.36/w), 'h': min(1,float(fh)*1.55/h)})
    return {'faces': result, 'sampleStep': step}


def drop_islands(alpha, cv2, np, keep_ratio=.12):
    """Keep the person (largest blob) and any blob at least `keep_ratio` of it
    (a raised hand); clear the rest together with its soft rim."""
    solid = (alpha > .5).astype(np.uint8)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(solid, connectivity=8)
    if n <= 2:
        return alpha
    areas = stats[1:, cv2.CC_STAT_AREA]
    keep = np.zeros(n, bool)
    keep[1:] = areas >= keep_ratio * areas.max()
    kept = keep[labels] & (labels > 0)
    drop = (~keep[labels]) & (labels > 0)
    if not drop.any():
        return alpha
    rim = cv2.dilate(drop.astype(np.uint8), np.ones((7, 7), np.uint8)) > 0
    out = alpha.copy()
    out[rim & ~kept] = 0
    return out


def segment_person(req):
    import cv2
    import mediapipe as mp
    import numpy as np
    model = Path(req['model'])
    if not model.is_file():
        raise RuntimeError('Modelo de recorte ausente. Execute tools/setup_assistant_vision.py conforme docs/ASSISTENTE.md.')
    start, end = float(req['startSec']), float(req['endSec'])
    fps = float(req['config'].get('fps', 30))
    if not math.isfinite(fps) or not 1 <= fps <= 120 or not 0 < end-start <= 30:
        raise ValueError('FPS ou intervalo invalido.')
    w, h = dimensions(req['config'], 1280)
    strength = float(req.get('strength', 0)) / 100
    feather = float(req.get('feather', .6))
    # Optional: drop loose blobs of background the model took as person (a
    # tuft above the head, a patch of wall). Off by default: "Remover fundo"
    # keeps its exact behavior; the effects' cutout script turns it on.
    islands = bool(req.get('islands', False))
    if not math.isfinite(strength) or not 0 <= strength <= 1 or not math.isfinite(feather) or not 0 <= feather <= 4:
        raise ValueError('Ajustes de mascara invalidos.')
    target = Path(req['output'])
    temporary = target.with_name(target.stem + '.tmp.mp4')
    options = mp.tasks.vision.ImageSegmenterOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(model)),
        running_mode=mp.tasks.vision.RunningMode.VIDEO,
        output_category_mask=False, output_confidence_masks=True)
    count = 0
    with tempfile.TemporaryFile() as log:
        encoder = subprocess.Popen([req['ffmpeg'], '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
                                    '-s', f'{w*2}x{h}', '-r', str(fps), '-i', 'pipe:0', '-an',
                                    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p',
                                    '-movflags', '+faststart', str(temporary)], stdin=subprocess.PIPE, stderr=log,
                                   creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        try:
            with mp.tasks.vision.ImageSegmenter.create_from_options(options) as segmenter:
                for i, rgb in enumerate(frames(req, start, end-start, w, h, fps)):
                    image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))
                    masks = segmenter.segment_for_video(image, round(i*1000/fps)).confidence_masks
                    if len(masks) != 6:
                        raise RuntimeError('Modelo deve ser Selfie Multiclass com seis classes.')
                    alpha = np.clip(1-masks[0].numpy_view(), 0, 1)
                    alpha = cv2.resize(alpha, (w,h), interpolation=cv2.INTER_LINEAR)
                    alpha = np.clip((alpha - .292*strength) / (1-.632*strength), 0, 1)
                    if islands:
                        alpha = drop_islands(alpha, cv2, np)
                    if feather > 0:
                        alpha = cv2.GaussianBlur(alpha, (0,0), feather)
                    mask = np.repeat((alpha[...,None]*255).astype(np.uint8),3,axis=2)
                    # Klipe's existing alpha transport: RGB | grayscale alpha.
                    encoder.stdin.write(np.concatenate([rgb,mask],axis=1).tobytes())
                    count += 1
            encoder.stdin.close()
            if encoder.wait(timeout=60):
                log.seek(0)
                raise RuntimeError(log.read().decode('utf8', errors='replace')[-2000:])
            if count < 1:
                raise RuntimeError('O trecho nao produziu quadros.')
            os.replace(temporary,target)
        finally:
            if encoder.poll() is None:
                encoder.kill()
                encoder.wait()
            if not encoder.stdin.closed:
                encoder.stdin.close()
            temporary.unlink(missing_ok=True)
    if req.get('backgroundOutput'):
        subprocess.run([req['ffmpeg'], '-v', 'error', '-y', '-f', 'lavfi', '-i',
                        f'color=c=black:s={w}x{h}:r={fps}', '-t', str(count/fps), '-an',
                        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
                        '-movflags', '+faststart', req['backgroundOutput']], check=True,
                       creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    return {'duration': count/fps, 'frames': count, 'width': w, 'height': h}


# ── Rastreio: maos, gestos, corpo, rosto e objetos quadro a quadro ──────────
# Pontos do rosto guardados (dos 478 da malha). Os nomes moram em
# motioncore/rastreio.py: aqui so o indice, para a analise nao depender do motor.
FACE_POINTS = (1, 4, 10, 152, 468, 473, 33, 133, 263, 362, 159, 145, 386, 374, 61, 291, 13, 14,
               0, 17, 105, 334, 70, 300, 234, 454, 50, 280, 168, 6)


def _r(v):
    return round(float(v), 4)


def track(req):
    """Roda os modelos pedidos num trecho e devolve os pontos de cada quadro.

    Coordenadas de 0 a 1 no quadro do projeto com o video em `cover` (o mesmo
    espaco do recorte da pessoa), antes de zoom e transformacao: quem desenha
    leva para a tela com motioncore/rastreio.py.
    """
    import mediapipe as mp
    import numpy as np
    vision = mp.tasks.vision
    start, end = float(req['startSec']), float(req['endSec'])
    fps = float(req.get('fps') or req['config'].get('fps', 30))
    if not math.isfinite(fps) or not 1 <= fps <= 120 or not 0 < end - start <= 120:
        raise ValueError('FPS ou intervalo invalido (no maximo 120 s por vez).')
    tasks = [t for t in req.get('tasks') or ('maos', 'corpo', 'rosto', 'objetos')]
    models = req['models']
    for t in tasks:
        if t not in ('maos', 'corpo', 'rosto', 'objetos'):
            raise ValueError(f'Tarefa desconhecida: {t}')
        if not Path(models.get(t, '')).is_file():
            raise RuntimeError(f'Modelo de {t} ausente. Rode: python tools/mediapipe_modelos.py')
    w, h = dimensions(req['config'], int(req.get('resolution', 1280)))
    hands_max = int(req.get('hands', 2))
    faces_max = int(req.get('faces', 2))
    people_max = int(req.get('people', 1))
    obj_fps = min(fps, float(req.get('objectsFps', 6)))
    obj_score = float(req.get('objectsScore', .35))
    base = lambda t: mp.tasks.BaseOptions(model_asset_path=str(models[t]))
    VIDEO = vision.RunningMode.VIDEO
    rec = pose = face = det = None
    if 'maos' in tasks:
        rec = vision.GestureRecognizer.create_from_options(vision.GestureRecognizerOptions(
            base_options=base('maos'), running_mode=VIDEO, num_hands=hands_max,
            min_hand_detection_confidence=.5, min_hand_presence_confidence=.5, min_tracking_confidence=.5))
    if 'corpo' in tasks:
        pose = vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(
            base_options=base('corpo'), running_mode=VIDEO, num_poses=people_max,
            min_pose_detection_confidence=.5, min_pose_presence_confidence=.5, min_tracking_confidence=.5))
    if 'rosto' in tasks:
        face = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
            base_options=base('rosto'), running_mode=VIDEO, num_faces=faces_max,
            output_face_blendshapes=True, min_face_detection_confidence=.5,
            min_face_presence_confidence=.5, min_tracking_confidence=.5))
    if 'objetos' in tasks:
        det = vision.ObjectDetector.create_from_options(vision.ObjectDetectorOptions(
            base_options=base('objetos'), running_mode=VIDEO, max_results=8, score_threshold=obj_score))
    out = {t: [] for t in tasks}
    every = max(1, round(fps / obj_fps))
    n = 0
    try:
        for i, rgb in enumerate(frames(req, start, end - start, w, h, fps)):
            image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))
            ts = round(i * 1000 / fps)
            if rec:
                r = rec.recognize_for_video(image, ts)
                hands = []
                for j, pts in enumerate(r.hand_landmarks):
                    side = r.handedness[j][0] if j < len(r.handedness) and r.handedness[j] else None
                    g = r.gestures[j][0] if j < len(r.gestures) and r.gestures[j] else None
                    hands.append({'lado': side.category_name if side else '', 's': _r(side.score if side else 0),
                                  'g': g.category_name if g else 'None', 'gs': _r(g.score if g else 0),
                                  'p': [[_r(p.x), _r(p.y), _r(p.z)] for p in pts]})
                out['maos'].append(hands)
            if pose:
                r = pose.detect_for_video(image, ts)
                out['corpo'].append([[[_r(p.x), _r(p.y), _r(p.z), _r(getattr(p, 'visibility', 1) or 0)] for p in pts]
                                     for pts in r.pose_landmarks])
            if face:
                r = face.detect_for_video(image, ts)
                faces = []
                for k, pts in enumerate(r.face_landmarks):
                    xs = [p.x for p in pts]
                    ys = [p.y for p in pts]
                    shapes = r.face_blendshapes[k] if k < len(r.face_blendshapes) else []
                    faces.append({'p': [[_r(pts[q].x), _r(pts[q].y), _r(pts[q].z)] for q in FACE_POINTS],
                                  'caixa': [_r(min(xs)), _r(min(ys)), _r(max(xs)), _r(max(ys))],
                                  'e': {c.category_name: round(float(c.score), 3) for c in shapes
                                        if c.category_name != '_neutral' and c.score >= .02}})
                out['rosto'].append(faces)
            if det:
                if i % every == 0:
                    r = det.detect_for_video(image, ts)
                    out['objetos'].append([{'r': d.categories[0].category_name, 's': _r(d.categories[0].score),
                                            'c': [_r(d.bounding_box.origin_x / w), _r(d.bounding_box.origin_y / h),
                                                  _r(d.bounding_box.width / w), _r(d.bounding_box.height / h)]}
                                           for d in r.detections if d.categories])
                else:
                    out['objetos'].append(None)   # nao analisado neste quadro
            n += 1
    finally:
        for task in (rec, pose, face, det):
            if task:
                task.close()
    if n < 1:
        raise RuntimeError('O trecho nao produziu quadros.')
    result = {'versao': 1, 'startSec': start, 'endSec': round(start + n / fps, 6), 'fps': fps, 'quadros': n,
              'largura': int(req['config'].get('width', 1080)), 'altura': int(req['config'].get('height', 1920)),
              'analise': [w, h], 'tarefas': tasks, 'rosto_indices': list(FACE_POINTS), **out}
    target = Path(req['output'])
    tmp = target.with_name(target.name + '.tmp')
    tmp.write_text(json.dumps(result, separators=(',', ':')), encoding='utf8')
    os.replace(tmp, target)
    return {'quadros': n, 'duration': n / fps, 'tarefas': tasks}


def sounds(req):
    """Classifica o som do trecho (YAMNet, 521 tipos) em janelas de ~1 s."""
    import mediapipe as mp
    import numpy as np
    from mediapipe.tasks.python.components.containers import audio_data
    start, end = float(req['startSec']), float(req['endSec'])
    if not 0 < end - start <= 3600:
        raise ValueError('Intervalo invalido.')
    model = Path(req['models']['sons'])
    if not model.is_file():
        raise RuntimeError('Modelo de sons ausente. Rode: python tools/mediapipe_modelos.py')
    rate = 16000
    p = subprocess.run([req['ffmpeg'], '-v', 'error', '-nostdin', '-ss', str(start), '-i', req['source'],
                        '-t', str(end - start), '-vn', '-ac', '1', '-ar', str(rate), '-f', 'f32le', 'pipe:1'],
                       capture_output=True, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    if p.returncode:
        raise RuntimeError(p.stderr.decode('utf8', errors='replace')[-1500:])
    wave = np.frombuffer(p.stdout, dtype=np.float32)
    if wave.size < rate // 2:
        return {'janelas': [], 'startSec': start}
    options = mp.tasks.audio.AudioClassifierOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(model)),
        running_mode=mp.tasks.audio.RunningMode.AUDIO_CLIPS, max_results=5, score_threshold=.1)
    windows = []
    with mp.tasks.audio.AudioClassifier.create_from_options(options) as classifier:
        for r in classifier.classify(audio_data.AudioData.create_from_array(wave, rate)):
            cats = r.classifications[0].categories if r.classifications else []
            windows.append({'t': round(start + r.timestamp_ms / 1000, 3),
                            'c': [[c.category_name, round(float(c.score), 3)] for c in cats]})
    result = {'versao': 1, 'startSec': start, 'endSec': end, 'janela': .975, 'janelas': windows}
    target = Path(req['output'])
    target.write_text(json.dumps(result, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
    return {'janelas': len(windows)}


def cut_object(req):
    """Recorta, num quadro, o objeto que esta sob o ponto (x, y de 0 a 1)."""
    import cv2
    import mediapipe as mp
    import numpy as np
    from mediapipe.tasks.python.components.containers import keypoint
    model = Path(req['models']['objeto_ponto'])
    if not model.is_file():
        raise RuntimeError('Modelo de recorte de objeto ausente. Rode: python tools/mediapipe_modelos.py')
    x, y = float(req['x']), float(req['y'])
    if not (0 <= x <= 1 and 0 <= y <= 1):
        raise ValueError('O ponto tem que estar dentro do quadro (0 a 1).')
    w, h = dimensions(req['config'], 2048)
    fps = float(req['config'].get('fps', 30))
    rgb = next(frames(req, float(req['atSec']), 1.5 / fps, w, h, fps), None)
    if rgb is None:
        raise RuntimeError('Nao consegui ler o quadro.')
    # Objeto pequeno (um broche, um anel): o modelo escolhe o objeto MAIOR sob
    # o ponto (a pessoa inteira). Com `radius`, ele so ve um quadrado em volta.
    cx, cy = x * w, y * h
    radius = float(req.get('radius') or 0) * w / float(req['config'].get('width', w))
    if radius > 0:
        rx0, ry0 = max(0, int(cx - radius)), max(0, int(cy - radius))
        rx1, ry1 = min(w, int(cx + radius)), min(h, int(cy + radius))
    else:
        rx0, ry0, rx1, ry1 = 0, 0, w, h
    crop = np.ascontiguousarray(rgb[ry0:ry1, rx0:rx1])
    ROI = mp.tasks.vision.InteractiveSegmenterRegionOfInterest
    options = mp.tasks.vision.InteractiveSegmenterOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(model)),
        output_category_mask=False, output_confidence_masks=True)
    with mp.tasks.vision.InteractiveSegmenter.create_from_options(options) as seg:
        image = mp.Image(image_format=mp.ImageFormat.SRGB, data=crop)
        kp = keypoint.NormalizedKeypoint((cx - rx0) / (rx1 - rx0), (cy - ry0) / (ry1 - ry0))
        r = seg.segment(image, ROI(format=ROI.Format.KEYPOINT, keypoint=kp))
    part = cv2.resize(r.confidence_masks[0].numpy_view().astype(np.float32), (rx1 - rx0, ry1 - ry0),
                      interpolation=cv2.INTER_LINEAR)
    alpha = np.zeros((h, w), np.float32)
    alpha[ry0:ry1, rx0:rx1] = part
    solid = (alpha > .5).astype(np.uint8)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(solid, connectivity=8)
    lab = labels[min(h - 1, int(y * h)), min(w - 1, int(x * w))]
    if n < 2 or lab == 0:
        raise RuntimeError('Nao achei objeto nesse ponto. Aponte para o meio do objeto.')
    keep = cv2.dilate((labels == lab).astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
    alpha = np.where(keep, alpha, 0)
    feather = float(req.get('feather', 1.2))
    if feather > 0:
        alpha = cv2.GaussianBlur(alpha, (0, 0), feather)
    x0, y0, bw, bh = (int(v) for v in stats[lab, :4])
    m = max(4, int(.03 * max(bw, bh)))
    x0, y0 = max(0, x0 - m), max(0, y0 - m)
    x1, y1 = min(w, x0 + bw + 2 * m), min(h, y0 + bh + 2 * m)
    rgba = np.dstack([rgb, (np.clip(alpha, 0, 1) * 255).astype(np.uint8)])[y0:y1, x0:x1]
    target = Path(req['output'])
    ok, png = cv2.imencode('.png', cv2.cvtColor(rgba, cv2.COLOR_RGBA2BGRA))
    if not ok:
        raise RuntimeError('Nao consegui gravar o PNG.')
    target.write_bytes(png.tobytes())
    return {'caixa': [x0 / w, y0 / h, (x1 - x0) / w, (y1 - y0) / h], 'tamanho': [x1 - x0, y1 - y0],
            'escala': req['config'].get('width', w) / w}


MODES = {'faces': face_analysis, 'person': segment_person, 'track': track, 'sounds': sounds, 'object': cut_object}


def main():
    try:
        req = json.load(sys.stdin)
        mode = sys.argv[1]
        result = MODES[mode](req) if mode in MODES else None
        if result is None:
            raise ValueError('Modo desconhecido.')
        print(json.dumps(result))
    except ImportError as exc:
        print(f'Analise visual nao instalada ({exc.name}). Execute tools/setup_assistant_vision.py conforme docs/ASSISTENTE.md.', file=sys.stderr)
        return 1
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
