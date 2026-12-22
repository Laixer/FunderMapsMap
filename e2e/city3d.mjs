// A made-up 3D tileset for the checks: the 20 by 20 houses of the stand-in (e2e/stub.mjs, the same places and pand
// numbers) as 3D models of 9 m high, in one tile, written the way PDOK writes its tiles: int16 positions under a node
// matrix, meshopt compression, a feature id per corner and a property table. As there, some triangles are wound inward.
//   await city3d(page)      before the page opens; the map then finds it where it looks for PDOK's
const CENTER = [5.1214, 52.0907], SCALE = 800, GROUND = 1.5, HEIGHT = 9
const RAD = Math.PI / 180

/** meshopt's vertex codec with nothing packed: per byte of a vertex the deltas as they are (16 a group) */
function meshopt(bytes, stride) {
  const count = bytes.length / stride, block = Math.min(256, Math.floor(8192 / stride) & ~15), out = [0xa0]
  const last = [...bytes.subarray(0, stride)]
  for (let at = 0; at < count; at += block) {
    const n = Math.min(block, count - at), groups = Math.ceil(n / 16)
    for (let k = 0; k < stride; k++) {
      for (let g = 0; g < Math.ceil(groups / 4); g++) out.push(0xff)
      for (let i = 0; i < groups * 16; i++) {
        const v = i < n ? bytes[(at + i) * stride + k] : last[k], d = ((v - last[k]) << 24) >> 24
        out.push(((d << 1) ^ (d >> 7)) & 0xff)
        last[k] = v
      }
    }
  }
  return Uint8Array.from([...out, ...new Array(Math.max(0, 32 - stride)).fill(0), ...bytes.subarray(0, stride)])
}

function glb() {
  const pos = [], normal = [], feature = [], index = [], ids = [], text = new TextEncoder()
  const faces = [ // corners (0/1 per axis: east, north, up) counter-clockwise from outside, and the way it faces
    [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1], [0, -1, 0]], [[1, 1, 0], [0, 1, 0], [0, 1, 1], [1, 1, 1], [0, 1, 0]],
    [[0, 1, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1], [-1, 0, 0]], [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1], [1, 0, 0]],
    [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]], [[0, 1, 0], [1, 1, 0], [1, 0, 0], [0, 0, 0], [0, 0, -1]],
  ]
  for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) {
    const n = ids.length
    ids.push(`NL.IMBAG.Pand.0344100000${String(n).padStart(6, '0')}`)
    for (const [k, face] of faces.entries()) {
      const at = pos.length / 3, out = face[4]
      for (const [e, no, up] of face.slice(0, 4)) {
        // glTF is y-up: x = east, y = up, z = south
        pos.push(...[(j - 10) * 30 + e * 18, GROUND + up * HEIGHT, -((i - 10) * 30 + no * 14)].map((v) => Math.round((v / SCALE) * 32767)))
        normal.push(out[0] * 127, out[2] * 127, -out[1] * 127)
        feature.push(n)
      }
      const inward = (n + k) % 3 === 0
      index.push(at, at + 1, at + 2, ...(inward ? [at, at + 3, at + 2] : [at, at + 2, at + 3]))
    }
  }
  const count = feature.length, views = [], bufferViews = []
  const put = (bytes, extra = {}) => { const byteOffset = views.reduce((s, v) => s + v.length, 0); views.push(bytes, new Uint8Array(-bytes.length & 7)); bufferViews.push({ buffer: 0, byteOffset, byteLength: bytes.length, ...extra }); return bufferViews.length - 1 }
  /** a vertex attribute, `size` numbers and padding up to `stride` numbers, compressed */
  const attribute = (T, values, size, stride) => {
    const a = new T(count * stride)
    for (let i = 0; i < count; i++) for (let k = 0; k < size; k++) a[i * stride + k] = values[i * size + k]
    const byteStride = stride * T.BYTES_PER_ELEMENT, view = put(meshopt(new Uint8Array(a.buffer), byteStride))
    const { byteOffset, byteLength } = bufferViews[view]
    bufferViews[view] = { buffer: 1, byteLength: count * byteStride, byteStride, extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset, byteLength, byteStride, count, mode: 'ATTRIBUTES' } } }
    return view
  }
  const P = attribute(Int16Array, pos, 3, 4), N = attribute(Int8Array, normal, 3, 4), F = attribute(Uint16Array, feature, 1, 2)
  const I = put(new Uint8Array(Uint16Array.from(index).buffer))
  const offsets = [0]; for (const id of ids) offsets.push(offsets.at(-1) + id.length)
  const strings = put(text.encode(ids.join(''))), stringOffsets = put(new Uint8Array(Uint32Array.from(offsets).buffer))
  const floats = (v) => put(new Uint8Array(new Float32Array(ids.length).fill(v).buffer))
  const json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], extensionsRequired: ['KHR_mesh_quantization', 'EXT_meshopt_compression'],
    nodes: [{ children: [1] }, { mesh: 0, scale: [SCALE, SCALE, SCALE] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, _FEATURE_ID_0: 2 }, indices: 3 }] }],
    accessors: [
      { bufferView: P, componentType: 5122, normalized: true, type: 'VEC3', count }, { bufferView: N, componentType: 5120, normalized: true, type: 'VEC3', count },
      { bufferView: F, componentType: 5123, type: 'SCALAR', count }, { bufferView: I, componentType: 5123, type: 'SCALAR', count: index.length },
    ],
    extensions: { EXT_structural_metadata: {
      schema: { classes: { building: { properties: { identificatie: { type: 'STRING' }, rf_h_ground: { type: 'SCALAR', componentType: 'FLOAT32' }, rf_h_roof_ridge: { type: 'SCALAR', componentType: 'FLOAT32' } } } } },
      propertyTables: [{ class: 'building', count: ids.length, properties: { identificatie: { values: strings, stringOffsets }, rf_h_ground: { values: floats(GROUND) }, rf_h_roof_ridge: { values: floats(GROUND + HEIGHT) } } }],
    } },
  }
  const bin = Buffer.concat(views)
  const all = JSON.stringify({ ...json, buffers: [{ byteLength: bin.length }, { byteLength: count * 16 }], bufferViews })
  const head = Buffer.from(all.padEnd(Math.ceil(all.length / 4) * 4))
  const u32 = (...n) => Buffer.from(Uint32Array.from(n).buffer)
  return Buffer.concat([u32(0x46546c67, 2, 28 + head.length + bin.length, head.length, 0x4e4f534a), head, u32(bin.length, 0x004e4942), bin])
}

/** east, north, up at CENTER to the earth's own axes, column-major */
function transform() {
  const lon = CENTER[0] * RAD, lat = CENTER[1] * RAD, a = 6378137, e2 = 6.69437999014e-3
  const [sl, cl, sp, cp] = [Math.sin(lon), Math.cos(lon), Math.sin(lat), Math.cos(lat)], n = a / Math.sqrt(1 - e2 * sp * sp)
  return [-sl, cl, 0, 0, -sp * cl, -sp * sl, cp, 0, cp * cl, cp * sl, sp, 0, n * cp * cl, n * cp * sl, n * (1 - e2) * sp, 1]
}

export async function city3d(p) {
  const [lon, lat] = CENTER.map((v) => v * RAD), d = 0.01 * RAD, tile = glb()
  const root = { boundingVolume: { region: [lon - d, lat - d, lon + d, lat + d, 0, 20] }, transform: transform(), content: { uri: 'stad.glb' } }
  await p.route(/3d-basisvoorziening/, (r) => (r.request().url().endsWith('.glb') ? r.fulfill({ body: tile, contentType: 'model/gltf-binary', headers: { 'Access-Control-Allow-Origin': '*' } }) : r.fulfill({ json: { root } })))
}
