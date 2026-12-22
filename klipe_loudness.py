"""Measure the entire mix, preserving true peak in dBTP. Master stays immutable."""
import json,math,subprocess
from pathlib import Path
from motioncore.ffbin import ffmpeg

def measure(path):
    p=subprocess.run([str(ffmpeg()),'-nostdin','-hide_banner','-nostats','-i',str(path),
        '-map','0:a:0','-vn','-af','loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json',
        '-f','null','-'],stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,timeout=7200)
    log=p.stderr.decode(errors='replace')
    if p.returncode or '"input_i"' not in log:
        raise ValueError('Não foi possível medir a faixa de áudio.')
    data=json.JSONDecoder().raw_decode(log[log.rfind('{',0,log.rfind('"input_i"')):])[0]
    def value(key):
        x=float(data[key])
        return x if math.isfinite(x) else None
    i,tp,lra=map(value,('input_i','input_tp','input_lra'))
    gain=None if i is None or tp is None else math.floor(100*min(-16-i,-1.5-tp,24))/100
    return dict(lufs=i,dbtp=tp,lra=lra,gain=gain)

def analyze(master,dest,normalize=False):
    dest=Path(dest)
    report={'input':measure(master),'targetLUFS':-16,'ceilingDBTP':-1.5}
    if normalize:
        gain=report['input']['gain']
        if gain is None:raise ValueError('Áudio silencioso ou curto demais para ajustar.')
        wav=dest/'Mix-nivelado.wav'
        # Fixed gain preserves the balance, dynamics and timeline of the master.
        cmd=[str(ffmpeg()),'-nostdin','-v','error','-n','-i',str(master),'-map','0:a:0','-vn',
             '-af',f'volume={gain}dB','-ar','48000','-c:a','pcm_s24le',str(wav)]
        if subprocess.run(cmd,timeout=7200).returncode:raise ValueError('Não foi possível gerar o WAV.')
        report['output']=measure(wav)
        if report['output']['dbtp'] is None or report['output']['dbtp']>-1.45:
            raise ValueError('Confira o pico real do áudio antes da entrega.')
    (dest/'Niveis.json').write_text(json.dumps(report,indent=2,allow_nan=False),encoding='utf8')
    return report
