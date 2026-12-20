// NEW: the MP4 writer used by the motion video export. Encoding needs a browser; the file layout is checked here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./offline-loader.mjs', import.meta.url);
const { muxMp4, toI420 } = await import('../.test-build/src/export/mp4.js');

function boxes(bytes, start = 0, end = bytes.length) {
  const view = new DataView(bytes.buffer, bytes.byteOffset), out = [];
  for (let at = start; at < end;) { const size = view.getUint32(at), type = String.fromCharCode(...bytes.subarray(at + 4, at + 8)); out.push({ type, start: at, size, body: at + 8 }); at += size; }
  return out;
}
const find = (bytes, path, start = 0, end = bytes.length) => {
  const [head, ...rest] = path, found = boxes(bytes, start, end).find((item) => item.type === head);
  return !found || !rest.length ? found : find(bytes, rest, found.body + (head === 'stsd' ? 8 : 0), found.start + found.size);
};

test('the MP4 holds every frame in order, at the frame rate, with the key frames marked and the decoder setup kept', () => {
  const description = Uint8Array.from([1, 66, 224, 40, 255, 225, 0, 4, 103, 66, 224, 40, 1, 0, 4, 104, 206, 60, 128]);
  const samples = Array.from({ length: 75 }, (_, index) => ({ data: Uint8Array.from({ length: 20 + index }, (_, k) => (index * 7 + k) & 255), key: index % 60 === 0 }));
  const file = muxMp4({ width: 1280, height: 720, fps: 30, description, samples }), view = new DataView(file.buffer);
  assert.deepEqual(boxes(file).map((item) => item.type), ['ftyp', 'moov', 'mdat']);
  const mvhd = find(file, ['moov', 'mvhd']);
  assert.equal(view.getUint32(mvhd.body + 16), 2500, 'duration 75 frames at 30 per second, in milliseconds');
  const stbl = ['moov', 'trak', 'mdia', 'minf', 'stbl'];
  const stts = find(file, [...stbl, 'stts']), stsz = find(file, [...stbl, 'stsz']), stss = find(file, [...stbl, 'stss']), stco = find(file, [...stbl, 'stco']);
  const mdhd = find(file, ['moov', 'trak', 'mdia', 'mdhd']);
  assert.equal(view.getUint32(stts.body + 8), 75); assert.equal(view.getUint32(stts.body + 12) * 30, view.getUint32(mdhd.body + 12), 'one frame lasts 1/30 s');
  assert.equal(view.getUint32(stss.body + 4), 2); assert.deepEqual([view.getUint32(stss.body + 8), view.getUint32(stss.body + 12)], [1, 61]);
  assert.equal(view.getUint32(stsz.body + 8), 75);
  let at = view.getUint32(stco.body + 8);
  samples.forEach((sample, index) => {
    assert.equal(view.getUint32(stsz.body + 12 + index * 4), sample.data.length);
    assert.deepEqual(file.subarray(at, at + sample.data.length), sample.data, `frame ${index} is where the tables say`);
    at += sample.data.length;
  });
  assert.equal(at, file.length);
  const avc1 = find(file, [...stbl, 'stsd', 'avc1']);
  assert.deepEqual([view.getUint16(avc1.body + 24), view.getUint16(avc1.body + 26)], [1280, 720]);
  const avcC = boxes(file, avc1.body + 78, avc1.start + avc1.size)[0];
  assert.equal(avcC.type, 'avcC'); assert.deepEqual(file.subarray(avcC.body, avcC.start + avcC.size), description);
  const colr = boxes(file, avc1.body + 78, avc1.start + avc1.size)[1];
  assert.equal(colr.type, 'colr'); assert.deepEqual(Array.from(file.subarray(colr.body, colr.start + colr.size)), [110, 99, 108, 120, 0, 1, 0, 1, 0, 1, 0], 'labelled BT.709, limited range');
  assert.throws(() => muxMp4({ width: 2, height: 2, fps: 30, description, samples: [{ data: new Uint8Array(1), key: false }] }), /key frame/);
});

test('frames are converted to limited-range BT.709, the range players assume for H.264', () => {
  // Two 2×2 blocks: white and the editor's background colour.
  const rgba = Uint8Array.from([255, 255, 255, 255, 255, 255, 255, 255, 238, 240, 235, 255, 238, 240, 235, 255,
    255, 255, 255, 255, 255, 255, 255, 255, 238, 240, 235, 255, 238, 240, 235, 255]);
  const yuv = toI420(rgba, 4, 2);
  assert.deepEqual(Array.from(yuv.subarray(0, 8)), [235, 235, 221, 221, 235, 235, 221, 221], 'white is 235, not 255');
  // Background: luma 239.2 → 221; Cb = 128 + (235 − 239.2) / 1.8556 · 224/255 → 126; Cr = 128 + (238 − 239.2) / 1.5748 · 224/255 → 127.
  assert.deepEqual(Array.from(yuv.subarray(8)), [128, 126, 128, 127], 'white has no colour; the background leans a little green');
});
