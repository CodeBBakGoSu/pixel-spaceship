// Tripo Studio emits EXT_meshopt_compression without uncompressed fallback bytes.
// Expand those views with Three's bundled decoder before offline color/UV sampling.
import {readFileSync} from 'node:fs';
import {MeshoptDecoder} from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const source = readFileSync(process.argv[2]);
const headerSize = source.readUInt32LE(12);
const gltf = JSON.parse(source.subarray(20, 20 + headerSize).toString());
const bin = source.subarray(28 + headerSize);
if (!gltf.extensionsUsed?.includes('EXT_meshopt_compression')) {
  process.stdout.write(source);
} else {
  await MeshoptDecoder.ready;
  const blocks = [];
  let cursor = 0;
  for (const view of gltf.bufferViews) {
    const compression = view.extensions?.EXT_meshopt_compression;
    let bytes;
    if (compression) {
      bytes = Buffer.alloc(compression.count * compression.byteStride);
      const start = compression.byteOffset ?? 0;
      MeshoptDecoder.decodeGltfBuffer(bytes, compression.count, compression.byteStride,
        bin.subarray(start, start + compression.byteLength), compression.mode, compression.filter ?? 'NONE');
      delete view.extensions.EXT_meshopt_compression;
    } else {
      const start = view.byteOffset ?? 0;
      bytes = bin.subarray(start, start + view.byteLength);
    }
    view.byteOffset = cursor;
    view.byteLength = bytes.length;
    view.buffer = 0;
    const pad = (4 - bytes.length % 4) % 4;
    blocks.push(bytes, Buffer.alloc(pad));
    cursor += bytes.length + pad;
  }
  gltf.buffers = [{byteLength: cursor}];
  for (const field of ['extensionsUsed', 'extensionsRequired']) {
    if (gltf[field]) gltf[field] = gltf[field].filter(ext => ext !== 'EXT_meshopt_compression');
  }
  let json = Buffer.from(JSON.stringify(gltf));
  json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 0x20)]);
  const header = Buffer.alloc(20);
  header.write('glTF', 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + json.length + cursor, 8);
  header.writeUInt32LE(json.length, 12);
  header.write('JSON', 16);
  const chunk = Buffer.alloc(8);
  chunk.writeUInt32LE(cursor, 0);
  chunk.write('BIN\0', 4);
  process.stdout.write(Buffer.concat([header, json, chunk, ...blocks]));
}
