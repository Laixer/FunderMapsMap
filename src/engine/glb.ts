// Reads a glb of the 3D tiles: as much of glTF 2.0 as they use (triangles, integer or float attributes, a node matrix or
// translation/rotation/scale, meshopt compression) and nothing else, in plain arrays. three.js's own loader brings most
// of three.js along, which the tile worker has no other use for.
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const ARRAYS: Record<number, new (b: ArrayBuffer, offset: number, length: number) => ArrayLike<number>> = {
  5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array,
};
const BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
/** what an integer of a normalized accessor is divided by */
const UNIT: Record<number, number> = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
const SIZE: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/** the numbers of an accessor as stored: element i, component k is array[i * stride + k] * unit */
export interface Values { array: ArrayLike<number>; stride: number; count: number; unit: number }
export interface Primitive { attributes: Record<string, Values>; index: Values | null; /** node to world, column-major */ matrix: number[] }

/** column-major 4×4 product a·b */
function multiply(a: number[], b: number[]): number[] {
  return Array.from({ length: 16 }, (_, i) => { const r = i % 4, c = i - r; return a[r] * b[c] + a[4 + r] * b[c + 1] + a[8 + r] * b[c + 2] + a[12 + r] * b[c + 3]; });
}

function matrixOf(node: any): number[] {
  if (node.matrix) return node.matrix;
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = node.scale ?? [1, 1, 1], [tx, ty, tz] = node.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

export class Glb {
  readonly json: any;
  private bin: Uint8Array;
  private views = new Map<number, Uint8Array>();

  private constructor(buffer: ArrayBuffer) {
    const head = new DataView(buffer);
    if (buffer.byteLength < 20 || head.getUint32(0, true) !== 0x46546c67) throw new Error('not a glb');
    const length = head.getUint32(12, true);
    this.json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, length)));
    // the binary chunk follows the JSON, after its own length and type
    this.bin = new Uint8Array(buffer, Math.min(buffer.byteLength, 28 + length));
    const known = ['KHR_mesh_quantization', 'EXT_meshopt_compression'];
    const other = (this.json.extensionsRequired ?? []).filter((x: string) => !known.includes(x));
    if (other.length) throw new Error(`glb needs ${other.join(', ')}`);
  }

  static async parse(buffer: ArrayBuffer): Promise<Glb> {
    await MeshoptDecoder.ready;
    return new Glb(buffer);
  }

  /** the bytes of a buffer view, unpacked; in a buffer of their own, so any typed array fits on them */
  bytes(index: number): Uint8Array<ArrayBuffer> {
    let out = this.views.get(index) as Uint8Array<ArrayBuffer> | undefined;
    if (out) return out;
    const view = this.json.bufferViews[index];
    const packed = view.extensions?.EXT_meshopt_compression;
    const from = (v: any) => this.bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
    if (packed) {
      out = new Uint8Array(packed.count * packed.byteStride);
      MeshoptDecoder.decodeGltfBuffer(out, packed.count, packed.byteStride, from(packed), packed.mode, packed.filter);
    } else out = from(view).slice() as Uint8Array<ArrayBuffer>;
    this.views.set(index, out);
    return out;
  }

  private values(index: number): Values {
    const a = this.json.accessors[index];
    const size = SIZE[a.type], width = BYTES[a.componentType];
    const stride = (this.json.bufferViews[a.bufferView].byteStride ?? size * width) / width;
    const length = (a.count - 1) * stride + size;
    return { array: new ARRAYS[a.componentType](this.bytes(a.bufferView).buffer, a.byteOffset ?? 0, length), stride, count: a.count, unit: a.normalized ? 1 / UNIT[a.componentType] : 1 };
  }

  /** the triangles of the scene, node by node */
  primitives(): Primitive[] {
    const out: Primitive[] = [];
    const walk = (index: number, parent: number[] | null) => {
      const node = this.json.nodes[index];
      const matrix = parent ? multiply(parent, matrixOf(node)) : matrixOf(node);
      for (const p of this.json.meshes[node.mesh]?.primitives ?? []) {
        if ((p.mode ?? 4) !== 4) continue;
        out.push({
          matrix, index: p.indices === undefined ? null : this.values(p.indices),
          attributes: Object.fromEntries(Object.entries(p.attributes as Record<string, number>).map(([name, a]) => [name, this.values(a)])),
        });
      }
      for (const c of node.children ?? []) walk(c, matrix);
    };
    for (const n of this.json.scenes[this.json.scene ?? 0].nodes) walk(n, null);
    return out;
  }
}
