"""Adaptador Windows. Os kernels mantêm a ordem de amostras do motor Metal."""
import ctypes as c
from pathlib import Path
import subprocess as sp
import numpy as np

cl = c.WinDLL("OpenCL.dll", winmode=0x800)  # System32
ptr, ref, size = c.c_void_p, c.byref, c.c_size_t
for name in ('Context','CommandQueue','ProgramWithSource','Kernel','Buffer'):
    getattr(cl, 'clCreate'+name).restype = ptr


def check(code):
    if code:
        raise ValueError(f'Falha do OpenCL ({code}). Confira o driver da placa NVIDIA.')


def device():
    count = c.c_uint()
    check(cl.clGetPlatformIDs(0,None,ref(count)))
    platforms = (ptr * count.value)()
    check(cl.clGetPlatformIDs(count,platforms,None))
    for platform in platforms:
        gpu = ptr()
        if cl.clGetDeviceIDs(ptr(platform),4,1,ref(gpu),None)==0:
            vendor = c.create_string_buffer(256)
            check(cl.clGetDeviceInfo(gpu,0x102c,size(len(vendor)),vendor,None))
            if b'NVIDIA' in vendor.value:
                return gpu
    raise ValueError('O tratamento no Windows requer OpenCL e NVENC da NVIDIA. Original preservado.')


def codec(h264):
    return (['-preset','p4','-c:v','h264_nvenc','-pix_fmt','yuv420p','-profile:v','high'] if h264 else
            ['-preset','p4','-c:v','hevc_nvenc','-pix_fmt','p010le','-profile:v','main10','-tag:v','hvc1'])


class Engine:
    def _create(self,kind,*args):
        err = c.c_int()
        handle = ptr(getattr(cl,'clCreate'+kind)(*args,ref(err)))
        check(err.value)
        release = {'Buffer':'MemObject','ProgramWithSource':'Program'}.get(kind,kind)
        self.objects.append((getattr(cl,'clRelease'+release),handle))
        return handle

    def __init__(self,w,h,depth=10,hdr=0,plate=None,mirror=False):
        self.objects = []
        gpu = device()
        self.ctx = self._create('Context',None,1,ref(gpu),None,None)
        self.queue = self._create('CommandQueue',self.ctx,gpu,c.c_ulonglong(0))
        studio = plate is not None
        src = Path(__file__).with_name('grade.cl' if studio else 'base.cl').read_bytes()
        prog = self._create('ProgramWithSource',self.ctx,1,ref(c.c_char_p(src)),None)
        opts = f'-cl-single-precision-constant -DW={w} -DH={h} -DDEPTH={depth} -DHDR={hdr} -DMIRROR={int(mirror)}'
        if cl.clBuildProgram(prog,1,ref(gpu),opts.encode(),None,None):
            log = c.create_string_buffer(32768)
            cl.clGetProgramBuildInfo(prog,gpu,0x1183,size(len(log)),log,None)
            raise ValueError('OpenCL: '+log.value.decode(errors='replace'))
        n = w*h
        buf = lambda length: self._create('Buffer',self.ctx,c.c_ulonglong(1),size(length),None)
        self.size = n*3 if depth==10 else n*3//2
        self.guide_size = 480*270*8 if studio else 64
        self.out = c.create_string_buffer(n*3)
        self.a,self.g,self.o = buf(self.size),buf(self.guide_size),buf(n*3)
        history,tmp = buf(n*16),buf(n*16)
        check(cl.clEnqueueFillBuffer(self.queue,history,ref(c.c_uint(0)),size(4),size(0),size(n*16),0,None,None))
        self.index = c.c_int(0)
        self.clean = self._create('Kernel',prog,b'clean')
        finish = self._create('Kernel',prog,b'finish')
        args = [self.a,history,tmp,self.g]
        if studio:
            b = buf(n*6)
            frames = np.memmap(plate,dtype='<u2' if depth==10 else 'u1',mode='r',shape=(12,n*3//2))
            avg = frames.mean(0,dtype=np.float32)
            if depth==10:
                avg /= 256
            self.write(b,avg.tobytes())
            args = [self.a,b,history,tmp,self.index,self.g]
        self.studio = studio
        self.steps = []
        for kernel,params,div in ((self.clean,args,1),(finish,[tmp,self.o,self.g],2)):
            for i,arg in enumerate(params):
                check(cl.clSetKernelArg(kernel,i,size(c.sizeof(arg)),ref(arg)))
            self.steps.append((kernel,(size*2)(w//div,h//div)))

    def write(self,buf,data):
        check(cl.clEnqueueWriteBuffer(self.queue,buf,1,size(0),size(len(data)),data,0,None,None))

    def frame(self,raw,guide):
        if len(raw)!=self.size or len(guide)!=self.guide_size:
            raise ValueError('Quadro incompleto. A câmera original foi mantida.')
        self.write(self.a,raw)
        self.write(self.g,guide)
        if self.studio:
            check(cl.clSetKernelArg(self.clean,4,size(4),ref(self.index)))
        for kernel,dims in self.steps:
            check(cl.clEnqueueNDRangeKernel(self.queue,kernel,2,None,dims,None,0,None,None))
        check(cl.clEnqueueReadBuffer(self.queue,self.o,1,size(0),size(len(self.out)),self.out,0,None,None))
        self.index.value += 1
        return self.out

    def close(self):
        while self.objects:
            release,obj = self.objects.pop()
            release(obj)


def natural(w,h,hdr,decoder,encoder,count,wd,progress):
    engine = Engine(w,h,hdr=hdr)
    procs = []
    try:
        dec = sp.Popen(decoder,stdout=sp.PIPE)
        procs.append(dec)
        enc = sp.Popen(encoder,stdin=sp.PIPE,stdout=sp.DEVNULL)
        procs.append(enc)
        with enc.stdin, dec.stdout, (wd/'base.bin').open('rb') as settings:
            for i in range(count):
                enc.stdin.write(engine.frame(dec.stdout.read(engine.size),settings.read(64)))
                if not i%max(12,count//90):
                    progress(26+int(65*(i+1)/count),'Tratando os planos e preservando a textura')
            if dec.stdout.read(1):
                raise ValueError('A duração real diverge da análise.')
        if any(p.wait()!=0 for p in procs):
            raise ValueError('Falha ao decodificar ou gravar o vídeo com NVENC.')
    finally:
        for p in procs:
            if p.poll() is None:
                p.kill()
            p.wait()
        engine.close()
