// Metal processa NV12 ou P010 em ordem. O guia chega por um segundo pipe.
#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#define PIXELS (WIDTH*HEIGHT)
#define SAMPLES (PIXELS*3/2)
#if DEPTH == 10
typedef uint16_t Sample;
#else
typedef uint8_t Sample;
#endif
#define BYTES (SAMPLES * sizeof(Sample))
int main(int argc, char **argv) {
  @autoreleasepool {
    if (argc != 2) return 1;
    id<MTLDevice> device = MTLCreateSystemDefaultDevice();
    if (!device) { fprintf(stderr,"Metal indisponível neste Mac.\n"); return 2; }
    NSError *error = nil;
    NSString *source = [NSString stringWithContentsOfFile:@"grade.metal"
                             encoding:NSUTF8StringEncoding error:&error];
    if (!source) return 3;
    id<MTLLibrary> library = [device newLibraryWithSource:source options:nil error:&error];
    if (!library) { NSLog(@"%@",error); return 3; }
    id<MTLCommandQueue> queue = [device newCommandQueue];
    id<MTLComputePipelineState> pipelines[2];
    for (int k=0; k<2; ++k) {
      pipelines[k] = [device newComputePipelineStateWithFunction:
        [library newFunctionWithName:k ? @"finish" : @"clean"] error:&error];
      if (!pipelines[k]) { NSLog(@"%@",error); return 4; }
    }
    #define BUF(n) [device newBufferWithLength:(n) options:MTLResourceStorageModeShared]
    id<MTLBuffer> input=BUF(BYTES), plate=BUF(SAMPLES*4), history=BUF(PIXELS*8),
                  tmp=BUF(PIXELS*8), output=BUF(SAMPLES*2), guide=BUF(480*270*4);
    if (!input || !plate || !history || !tmp || !output || !guide) return 5;
    FILE *ref=fopen("plate.yuv","rb"), *maps=fdopen(atoi(argv[1]),"rb");
    if (!ref || !maps) return 5;
    float *a=plate.contents;
    memset(a,0,SAMPLES*4);
    Sample *s=input.contents;
    for (int i=0; i<12; ++i) {
      if (fread(s,1,BYTES,ref)!=BYTES) return 5;
      for (int j=0; j<SAMPLES; ++j) {
#if DEPTH == 10
        a[j]+=(s[j]/256.f)/12.f;
#else
        a[j]+=s[j]/12.f;
#endif
      }
    }
    fclose(ref);
    int frame=0;
    while (fread(input.contents,1,BYTES,stdin)==BYTES) {
      @autoreleasepool {
        if (fread(guide.contents,1,480*270*4,maps)!=480*270*4) return 8;
        id<MTLCommandBuffer> command=[queue commandBuffer];
        for (int i=0; i<2; ++i) {
          id<MTLComputeCommandEncoder> enc=[command computeCommandEncoder];
          [enc setComputePipelineState:pipelines[i]];
          [enc setBuffer:input offset:0 atIndex:0];
          [enc setBuffer:plate offset:0 atIndex:1];
          [enc setBuffer:history offset:0 atIndex:2];
          [enc setBuffer:tmp offset:0 atIndex:3];
          [enc setBuffer:output offset:0 atIndex:4];
          [enc setBytes:&frame length:4 atIndex:5];
          [enc setBuffer:guide offset:0 atIndex:6];
          [enc dispatchThreads:MTLSizeMake(WIDTH>>i,HEIGHT>>i,1)
            threadsPerThreadgroup:MTLSizeMake(16,16,1)];
          [enc endEncoding];
        }
        [command commit]; [command waitUntilCompleted];
        if (command.error) { NSLog(@"%@",command.error); return 6; }
        if (fwrite(output.contents,1,SAMPLES*2,stdout)!=SAMPLES*2) return 7;
        ++frame;
      }
    }
    fclose(maps);
    return frame && feof(stdin) ? 0 : 9;
  }
}
