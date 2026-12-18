// A small Mapbox Vector Tile writer (spec 2.1) for the stand-in tile server: polygons with properties, nothing more.
// Made-up buildings only: the checks never read real tiles (they carry the model's answer per building).

/** protobuf writer: varints, length-delimited fields */
class Pbf {
  constructor() { this.bytes = [] }
  varint(n) { n = Number(n); while (n > 0x7f) { this.bytes.push((n & 0x7f) | 0x80); n = Math.floor(n / 128) } this.bytes.push(n) }
  key(field, wire) { this.varint((field << 3) | wire) }
  uint(field, n) { this.key(field, 0); this.varint(n) }
  bytesField(field, arr) { this.key(field, 2); this.varint(arr.length); for (const b of arr) this.bytes.push(b) }
  string(field, s) { this.bytesField(field, [...Buffer.from(s, 'utf8')]) }
  message(field, fn) { const p = new Pbf(); fn(p); this.bytesField(field, p.bytes) }
  packed(field, nums) { const p = new Pbf(); for (const n of nums) p.varint(n); this.bytesField(field, p.bytes) }
  double(field, x) { this.key(field, 1); const b = Buffer.alloc(8); b.writeDoubleLE(x); for (const v of b) this.bytes.push(v) }
}
const zigzag = (n) => (n << 1) ^ (n >> 31)

/**
 * One tile: `layers` = { name: [{ rings: [[[x, y], …]] in tile units (0..4096, y down; exterior clockwise), props }] }.
 * Returns a Buffer.
 */
export function encodeTile(layers) {
  const tile = new Pbf()
  for (const [name, features] of Object.entries(layers)) {
    tile.message(3, (layer) => {
      layer.uint(15, 2)
      layer.string(1, name)
      const keys = [], values = [], keyIndex = new Map(), valueIndex = new Map()
      features.forEach((f, i) => {
        const tags = []
        for (const [k, v] of Object.entries(f.props)) {
          if (v === null || v === undefined) continue
          if (!keyIndex.has(k)) { keyIndex.set(k, keys.length); keys.push(k) }
          const vk = `${typeof v}:${v}`
          if (!valueIndex.has(vk)) { valueIndex.set(vk, values.length); values.push(v) }
          tags.push(keyIndex.get(k), valueIndex.get(vk))
        }
        const geom = []
        let cx = 0, cy = 0
        for (const ring of f.rings) {
          const [x0, y0] = ring[0]
          geom.push((1 & 7) | (1 << 3), zigzag(x0 - cx), zigzag(y0 - cy)); cx = x0; cy = y0
          geom.push((2 & 7) | ((ring.length - 1) << 3))
          for (const [x, y] of ring.slice(1)) { geom.push(zigzag(x - cx), zigzag(y - cy)); cx = x; cy = y }
          geom.push((7 & 7) | (1 << 3))
        }
        layer.message(2, (feat) => { feat.uint(1, i + 1); feat.packed(2, tags); feat.uint(3, 3); feat.packed(4, geom) })
      })
      for (const k of keys) layer.string(3, k)
      for (const v of values) layer.message(4, (val) => {
        if (typeof v === 'string') val.string(1, v)
        else if (typeof v === 'boolean') val.uint(7, v ? 1 : 0)
        else if (Number.isInteger(v) && v >= 0) val.uint(5, v)
        else val.double(3, v)
      })
      layer.uint(5, 4096)
    })
  }
  return Buffer.from(tile.bytes)
}

/** lon/lat to the pixel of a tile (0..4096) */
export function toTile(lon, lat, z, x, y) {
  const n = 2 ** z
  const px = ((lon + 180) / 360) * n
  const r = (lat * Math.PI) / 180
  const py = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n
  return [Math.round((px - x) * 4096), Math.round((py - y) * 4096)]
}
