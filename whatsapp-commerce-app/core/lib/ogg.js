/**
 * Chrome records voice notes as Opus sound inside a WebM file. WhatsApp only plays a voice note when the
 * same Opus sound is inside an Ogg file. This moves the sound from one wrapper to the other, untouched.
 */
const MASTERS = new Set([0x18538067, 0x1f43b675, 0x1654ae6b, 0xae, 0xa0]); // segment, cluster, tracks, track, group
const CODEC_ID = 0x86;
const CODEC_PRIVATE = 0x63a2;
const SIMPLE_BLOCK = 0xa3;
const BLOCK = 0xa1;

export const isWebm = (bytes) => bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;

function readWebm(bytes) {
  const packets = [];
  let head = null;
  let codec = '';
  let at = 0;

  const readId = () => {
    const length = Math.clz32(bytes[at]) - 23;
    if (length > 4) throw new Error('This recording is damaged.');
    let id = 0;
    for (let i = 0; i < length; i++) id = id * 256 + bytes[at++];
    return id;
  };
  const readSize = () => {
    const length = Math.clz32(bytes[at]) - 23;
    if (length > 8) throw new Error('This recording is damaged.');
    let size = bytes[at++] & (0xff >> length);
    for (let i = 1; i < length; i++) size = size * 256 + bytes[at++];
    return size;
  };

  while (at < bytes.length - 1) {
    const id = readId();
    const size = readSize();
    if (MASTERS.has(id)) continue; // look inside
    const end = at + size;
    if (end > bytes.length) break; // cut off mid-write: keep what we have
    if (id === CODEC_ID) codec = String.fromCharCode(...bytes.subarray(at, end));
    if (id === CODEC_PRIVATE) head = bytes.slice(at, end);
    if (id === SIMPLE_BLOCK || id === BLOCK) {
      const trackLength = Math.clz32(bytes[at]) - 23;
      const flags = bytes[at + trackLength + 2];
      if (flags & 0x06) throw new Error('This kind of recording is not supported.');
      packets.push(bytes.subarray(at + trackLength + 3, end));
    }
    at = end;
  }
  if (!codec.startsWith('A_OPUS') || !packets.length) throw new Error('This recording has no Opus sound.');
  return { head: head ?? defaultHead(), packets };
}

function defaultHead() {
  return new Uint8Array([...'OpusHead'].map((c) => c.charCodeAt(0)).concat([1, 1, 0x38, 0x01, 0x80, 0xbb, 0, 0, 0, 0, 0]));
}

/** How many 48 kHz samples an Opus packet holds, read from its first byte. */
function samplesIn(packet) {
  const config = packet[0] >> 3;
  const frame =
    config < 12 ? [480, 960, 1920, 2880][config & 3] : config < 16 ? [480, 960][config & 1] : [120, 240, 480, 960][config & 3];
  const code = packet[0] & 3;
  const count = code === 0 ? 1 : code < 3 ? 2 : (packet[1] ?? 0) & 0x3f;
  return frame * count;
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let value = n << 24;
  for (let bit = 0; bit < 8; bit++) value = value & 0x80000000 ? (value << 1) ^ 0x04c11db7 : value << 1;
  return value >>> 0;
});

function page({ packets, granule, sequence, serial, flags }) {
  const table = [];
  for (const packet of packets) {
    for (let left = packet.length; ; left -= 255) {
      table.push(Math.min(left, 255));
      if (left < 255) break;
    }
  }
  const out = new Uint8Array(27 + table.length + packets.reduce((sum, p) => sum + p.length, 0));
  const view = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53, 0, flags]);
  view.setBigUint64(6, BigInt(granule), true);
  view.setUint32(14, serial, true);
  view.setUint32(18, sequence, true);
  out[26] = table.length;
  out.set(table, 27);
  let at = 27 + table.length;
  for (const packet of packets) {
    out.set(packet, at);
    at += packet.length;
  }
  let crc = 0;
  for (const byte of out) crc = ((crc << 8) ^ CRC[((crc >>> 24) ^ byte) & 0xff]) >>> 0;
  view.setUint32(22, crc, true);
  return out;
}

function opusTags() {
  const vendor = new TextEncoder().encode('chatshop');
  const out = new Uint8Array(8 + 4 + vendor.length + 4);
  out.set(new TextEncoder().encode('OpusTags'));
  new DataView(out.buffer).setUint32(8, vendor.length, true);
  out.set(vendor, 12);
  return out;
}

export function webmToOgg(bytes) {
  const { head, packets } = readWebm(bytes);
  const serial = globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
  const pages = [
    page({ packets: [head], granule: 0, sequence: 0, serial, flags: 2 }),
    page({ packets: [opusTags()], granule: 0, sequence: 1, serial, flags: 0 }),
  ];
  let granule = 0;
  let batch = [];
  let segments = 0;
  const flush = (last) => {
    pages.push(page({ packets: batch, granule, sequence: pages.length, serial, flags: last ? 4 : 0 }));
    batch = [];
    segments = 0;
  };
  packets.forEach((packet, index) => {
    const needed = Math.floor(packet.length / 255) + 1;
    if (batch.length && (segments + needed > 255 || batch.length === 50)) flush(false);
    batch.push(packet);
    segments += needed;
    granule += samplesIn(packet);
    if (index === packets.length - 1) flush(true);
  });
  const out = new Uint8Array(pages.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of pages) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
