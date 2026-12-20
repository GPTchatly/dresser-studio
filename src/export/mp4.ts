// NEW: H.264 video in an MP4 file, encoded in the browser with WebCodecs. Frames are drawn one at a
// time and encoded at a fixed rate, so the video keeps exact time however slowly each frame renders.
// Colours are converted here to the usual video form (BT.709, limited range) and labelled so in the
// file: handing the encoder RGB canvases gave full-range data with no label, which players stretch.

/** An encoded H.264 track: the decoder configuration (an `avcC` record) and the samples in order. */
export interface EncodedVideo {
  width: number;
  height: number;
  fps: number;
  /** AVCDecoderConfigurationRecord, as WebCodecs gives it with `avc: { format: 'avc' }`. */
  description: Uint8Array;
  /** Length-prefixed NAL units of each frame, in presentation order (the encoder makes no B-frames). */
  samples: { data: Uint8Array; key: boolean }[];
}

const TIMESCALE = 1000; // movie time units per second

function u8(...values: number[]): Uint8Array { return Uint8Array.from(values); }
function u16(value: number): Uint8Array { return u8((value >>> 8) & 255, value & 255); }
function u32(value: number): Uint8Array { return u8((value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255); }
function ascii(text: string): Uint8Array { return Uint8Array.from(text, (character) => character.charCodeAt(0)); }
function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
function box(type: string, ...parts: Uint8Array[]): Uint8Array {
  const body = concat(parts);
  return concat([u32(body.length + 8), ascii(type), body]);
}
function fullBox(type: string, version: number, flags: number, ...parts: Uint8Array[]): Uint8Array {
  return box(type, u8(version, (flags >>> 16) & 255, (flags >>> 8) & 255, flags & 255), ...parts);
}
const zeros = (count: number) => new Uint8Array(count);
// Unity transform matrix in 16.16 / 2.30 fixed point.
const MATRIX = concat([u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000)]);

/** Writes the track as a progressive MP4: `ftyp`, then `moov` with the sample tables, then `mdat`. */
export function muxMp4(video: EncodedVideo): Uint8Array {
  const { width, height, fps, samples } = video;
  if (!samples.length) throw new Error('The video has no frames.');
  if (!samples[0].key) throw new Error('A video must start on a key frame.');
  const trackScale = fps * 1000, delta = 1000, duration = Math.round(samples.length * TIMESCALE / fps);
  const ftyp = box('ftyp', ascii('isom'), u32(0x200), ascii('isom'), ascii('iso2'), ascii('avc1'), ascii('mp41'));
  const moov = (chunkOffset: number) => {
    // colr: BT.709 primaries, transfer and matrix, limited range, matching the conversion in `toI420`.
    const avc1 = box('avc1', zeros(6), u16(1), zeros(16), u16(width), u16(height), u32(0x00480000), u32(0x00480000), u32(0), u16(1),
      zeros(32), u16(0x0018), u16(0xffff), box('avcC', video.description), box('colr', ascii('nclx'), u16(1), u16(1), u16(1), u8(0)));
    const keys = samples.flatMap((sample, index) => sample.key ? [index + 1] : []);
    const stbl = box('stbl',
      fullBox('stsd', 0, 0, u32(1), avc1),
      fullBox('stts', 0, 0, u32(1), u32(samples.length), u32(delta)),
      fullBox('stss', 0, 0, u32(keys.length), ...keys.map(u32)),
      fullBox('stsc', 0, 0, u32(1), u32(1), u32(samples.length), u32(1)),
      fullBox('stsz', 0, 0, u32(0), u32(samples.length), ...samples.map((sample) => u32(sample.data.length))),
      fullBox('stco', 0, 0, u32(1), u32(chunkOffset)));
    const minf = box('minf', fullBox('vmhd', 0, 1, zeros(8)), box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1))), stbl);
    const mdia = box('mdia',
      fullBox('mdhd', 0, 0, u32(0), u32(0), u32(trackScale), u32(samples.length * delta), u16(0x55c4), u16(0)),
      fullBox('hdlr', 0, 0, u32(0), ascii('vide'), zeros(12), ascii('Dresser video\0')),
      minf);
    const tkhd = fullBox('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(duration), zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(width * 65536), u32(height * 65536));
    const mvhd = fullBox('mvhd', 0, 0, u32(0), u32(0), u32(TIMESCALE), u32(duration), u32(0x00010000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(2));
    return box('moov', mvhd, box('trak', tkhd, mdia));
  };
  // The sample table's size does not depend on the offset, so measure it once, then write it for real.
  const offset = ftyp.length + moov(0).length + 8;
  const mdatSize = samples.reduce((sum, sample) => sum + sample.data.length, 0) + 8;
  if (offset + mdatSize > 0xffffffff) throw new Error('The video is too large for one MP4 file. Choose a smaller size.');
  return concat([ftyp, moov(offset), u32(mdatSize), ascii('mdat'), ...samples.map((sample) => sample.data)]);
}

export interface VideoRenderRequest {
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  /** Draws frame `index` and returns the canvas holding it. Called once per frame, in order. */
  drawFrame: (index: number) => HTMLCanvasElement | OffscreenCanvas;
  onProgress?: (fraction: number) => void;
}

/** RGBA pixels (sRGB) to planar 4:2:0 BT.709 limited-range YUV, averaging each 2×2 block's colour. */
export function toI420(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, out = new Uint8Array(width * height * 3 / 2)): Uint8Array {
  const chroma = width * height, quarter = chroma / 4;
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) {
    let r = 0, g = 0, b = 0;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const pixel = (y + dy) * width + x + dx, at = pixel * 4, R = rgba[at], G = rgba[at + 1], B = rgba[at + 2];
      out[pixel] = Math.round(16 + (0.2126 * R + 0.7152 * G + 0.0722 * B) * 219 / 255);
      r += R; g += G; b += B;
    }
    r /= 4; g /= 4; b /= 4;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b, at = (y / 2) * (width / 2) + x / 2;
    out[chroma + at] = Math.round(128 + (b - luma) / 1.8556 * 224 / 255);
    out[chroma + quarter + at] = Math.round(128 + (r - luma) / 1.5748 * 224 / 255);
  }
  return out;
}

/** H.264 profiles to try, simplest first: Baseline has no B-frames, so frames arrive in display order. */
const CODECS = ['avc1.42E028', 'avc1.42E01F', 'avc1.4D0028', 'avc1.640028'];

/** Encodes the frames as H.264 with WebCodecs and returns the MP4 file. */
export async function encodeMp4(request: VideoRenderRequest): Promise<Uint8Array> {
  const { width, height, fps, frameCount } = request;
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') throw new Error('This browser cannot encode video. Use a current Chrome or Edge.');
  if (width % 2 || height % 2) throw new Error('Video width and height must be even.');
  let config: VideoEncoderConfig | null = null;
  for (const codec of CODECS) {
    const candidate: VideoEncoderConfig = { codec, width, height, framerate: fps, bitrate: Math.round(width * height * fps * 0.15), latencyMode: 'quality', avc: { format: 'avc' } };
    const support = await VideoEncoder.isConfigSupported(candidate).catch(() => null);
    if (support?.supported) { config = candidate; break; }
  }
  if (!config) throw new Error(`This browser cannot encode H.264 video at ${width}×${height}. Try a smaller size.`);
  const samples: EncodedVideo['samples'] = [];
  let description: Uint8Array | null = null, failure: unknown = null, lastTimestamp = -Infinity;
  const encoder = new VideoEncoder({
    output: (chunk, metadata) => {
      if (metadata?.decoderConfig?.description && !description) {
        const source = metadata.decoderConfig.description;
        description = ArrayBuffer.isView(source) ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice() : new Uint8Array(source).slice();
      }
      if (chunk.timestamp <= lastTimestamp) failure ??= new Error('The video encoder reordered frames; this browser\'s H.264 encoder is not supported.');
      lastTimestamp = chunk.timestamp;
      const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
      samples.push({ data, key: chunk.type === 'key' });
    },
    error: (error) => { failure ??= error; },
  });
  encoder.configure(config);
  const reader = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!reader) throw new Error('The browser could not read the rendered frames.');
  const yuv = new Uint8Array(width * height * 3 / 2);
  try {
    for (let index = 0; index < frameCount; index++) {
      if (failure) throw failure;
      // Read the frame in the same task it was drawn in: a WebGL canvas keeps its pixels only until the page repaints.
      reader.drawImage(request.drawFrame(index), 0, 0, width, height);
      toI420(reader.getImageData(0, 0, width, height).data, width, height, yuv);
      const frame = new VideoFrame(yuv, { format: 'I420', codedWidth: width, codedHeight: height, timestamp: Math.round(index * 1e6 / fps), duration: Math.round(1e6 / fps),
        colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false } });
      encoder.encode(frame, { keyFrame: index % (fps * 2) === 0 });
      frame.close();
      request.onProgress?.((index + 1) / frameCount);
      // Let the encoder catch up and the page stay responsive.
      while (encoder.encodeQueueSize > 4) await new Promise((resolve) => setTimeout(resolve, 5));
      if (index % 10 === 9) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  if (!description) throw new Error('The video encoder gave no H.264 configuration.');
  if (samples.length !== frameCount) throw new Error(`The video encoder returned ${samples.length} of ${frameCount} frames.`);
  return muxMp4({ width, height, fps, description, samples });
}
