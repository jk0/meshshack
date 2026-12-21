// MeshCore One reaction target hash. Ported from MeshCore One's ReactionParser
// (docs/Reactions.md): SHA-256 of the message text plus its sender timestamp as
// a 4-byte little-endian unix time, first 5 bytes, Crockford Base32.
// Room posts have no sender clock: SHA-256 of 0x01 plus the post text.

const CROCKFORD = '0123456789abcdefghjkmnpqrstvwxyz';

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/** SHA-256 of `bytes`. Synchronous: reaction linking runs while a chat renders. */
function sha256(bytes: Uint8Array): Uint8Array {
  const bitLen = bytes.length * 8;
  const pad = (64 - ((bytes.length + 1 + 8) % 64)) % 64;
  const data = new Uint8Array(bytes.length + 1 + pad + 8);
  data.set(bytes);
  data[bytes.length] = 0x80;
  const view = new DataView(data.buffer);
  const lenAt = data.length - 8;
  view.setUint32(lenAt, Math.floor(bitLen / 0x100000000));
  view.setUint32(lenAt + 4, bitLen >>> 0);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < data.length; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const hashed = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((word, i) => hashed.setUint32(i * 4, word));
  return out;
}

function crockford(digest: Uint8Array): string {
  let bits = 0n;
  for (let i = 0; i < 5; i++) bits = (bits << 8n) | BigInt(digest[i]);
  let hash = '';
  for (let shift = 35n; shift >= 0n; shift -= 5n) {
    hash += CROCKFORD[Number((bits >> shift) & 31n)];
  }
  return hash;
}

/**
 * Canonical 8-character Crockford form, or null. Case is ignored, and I, L and
 * O fold to 1 and 0 the way MeshCore One's parser does.
 */
export function normalizeCrockfordHash(value: string): string | null {
  let hash = '';
  for (const raw of value.trim().toLowerCase()) {
    const char = raw === 'o' ? '0' : raw === 'i' || raw === 'l' ? '1' : raw;
    if (!CROCKFORD.includes(char)) return null;
    hash += char;
  }
  return hash.length === 8 ? hash : null;
}

/** Hash of a channel or direct message: its text and the sender's timestamp. */
export function meshcoreOneHash(text: string, timestampSeconds: number): string {
  const body = new TextEncoder().encode(text);
  const data = new Uint8Array(body.length + 4);
  data.set(body);
  new DataView(data.buffer).setUint32(body.length, timestampSeconds >>> 0, true);
  return crockford(sha256(data));
}

/** Hash of a room post, which has no sender timestamp. */
export function meshcoreOneUntimedHash(text: string): string {
  const body = new TextEncoder().encode(text);
  const data = new Uint8Array(body.length + 1);
  data[0] = 0x01;
  data.set(body, 1);
  return crockford(sha256(data));
}
