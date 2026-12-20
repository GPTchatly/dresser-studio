// ONLINE: the WebGPU flag constants the vendored nedo-web-sim uses. TypeScript 7's DOM library
// declares the WebGPU interfaces but not these three globals, which upstream takes from the @webgpu/types package.
// Types only: the browser provides the objects. Values are those of the WebGPU specification.
export {};

declare global {
  const GPUBufferUsage: {
    readonly MAP_READ: 0x0001; readonly MAP_WRITE: 0x0002; readonly COPY_SRC: 0x0004; readonly COPY_DST: 0x0008; readonly INDEX: 0x0010;
    readonly VERTEX: 0x0020; readonly UNIFORM: 0x0040; readonly STORAGE: 0x0080; readonly INDIRECT: 0x0100; readonly QUERY_RESOLVE: 0x0200;
  };
  const GPUMapMode: { readonly READ: 0x0001; readonly WRITE: 0x0002 };
  const GPUShaderStage: { readonly VERTEX: 0x1; readonly FRAGMENT: 0x2; readonly COMPUTE: 0x4 };
}
