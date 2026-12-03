/**
 * merkle.ts — Uniswap-style Merkle airdrop snapshot, implemented with zero
 * dependencies on Node >= 22 (runs TypeScript natively via type stripping).
 *
 * The tree and leaf encoding match https://github.com/Uniswap/merkle-distributor:
 *   leaf = keccak256(abi.encode(index, address, amount))
 *        = keccak256( index(32B be) | address(20B) | amount(32B be) )
 *   node = keccak256(sort(a, b))   // sibling pairs sorted ascending
 *
 * This module never touches private keys, never signs or sends transactions,
 * and performs no network access.
 */

const KECCAK_ROUNDS = 24;
const MASK_64 = (1n << 64n) - 1n;

/** keccak-f[1600] round constants. */
const RC: bigint[] = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an,
  0x8000000080008000n, 0x000000000000808bn, 0x0000000080000001n,
  0x8000000080008081n, 0x8000000000008009n, 0x000000000000008an,
  0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n,
  0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n,
  0x000000000000800an, 0x800000008000000an, 0x8000000080008081n,
  0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

/** keccak-f[1600] rotation offsets, indexed as [x + 5*y]. */
const RHO: number[] = [
   0,  1, 62, 28, 27,
  36, 44,  6, 55, 20,
   3, 10, 43, 25, 39,
  41, 45, 15, 21,  8,
  18,  2, 61, 56, 14,
];

function rotl64(x: bigint, n: number): bigint {
  if (n === 0) return x;
  return ((x << BigInt(n)) | (x >> BigInt(64 - n))) & MASK_64;
}

/** keccak-f[1600] permutation over the 25-lane state (in place). */
function keccakF(s: bigint[]): void {
  for (let round = 0; round < KECCAK_ROUNDS; round++) {
    // theta
    const c: bigint[] = new Array(5);
    for (let x = 0; x < 5; x++) {
      c[x] = s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20];
    }
    for (let x = 0; x < 5; x++) {
      const d = c[(x + 4) % 5] ^ rotl64(c[(x + 1) % 5], 1);
      for (let y = 0; y < 5; y++) s[x + 5 * y] ^= d;
    }
    // rho + pi
    const b: bigint[] = new Array(25).fill(0n);
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl64(s[x + 5 * y], RHO[x + 5 * y]);
      }
    }
    // chi
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        s[x + 5 * y] = b[x + 5 * y] ^ (~b[((x + 1) % 5) + 5 * y] & b[((x + 2) % 5) + 5 * y] & MASK_64);
      }
    }
    // iota
    s[0] ^= RC[round];
  }
}

/** Legacy Keccak-256 (Ethereum flavour, 0x01 domain padding — NOT SHA3-256). */
export function keccak256(data: Uint8Array): Uint8Array {
  const rate = 136; // bytes, for 256-bit output
  const state: bigint[] = new Array(25).fill(0n);

  // Pad10*1 with 0x01 domain: append 0x01, then set the top bit of the last rate byte.
  const padded = new Uint8Array((Math.floor(data.length / rate) + 1) * rate);
  padded.set(data);
  padded[data.length] = 0x01;
  padded[padded.length - 1] |= 0x80;

  for (let off = 0; off < padded.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) {
      let lane = 0n;
      for (let j = 7; j >= 0; j--) {
        lane = (lane << 8n) | BigInt(padded[off + i * 8 + j]); // little-endian lanes
      }
      state[i] ^= lane;
    }
    keccakF(state);
  }

  const out = new Uint8Array(32);
  for (let i = 0; i < 4; i++) {
    let lane = state[i];
    for (let j = 0; j < 8; j++) {
      out[i * 8 + j] = Number(lane & 0xffn);
      lane >>= 8n;
    }
  }
  return out;
}

export function toHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export function fromHex(hex: string): Uint8Array {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (!/^[0-9a-fA-F]*$/.test(h) || h.length % 2 !== 0) {
    throw new Error(`invalid hex string: ${hex}`);
  }
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** One claim in the airdrop snapshot. `amount` is the raw integer (no decimals). */
export interface Claim {
  index: number;
  address: string;
  amount: bigint;
}

export interface MerkleTree {
  root: Uint8Array;
  /** claims.length === leaves.length; proof(i) is for claims[i]. */
  claims: Claim[];
  leaves: Uint8Array[];
  layers: Uint8Array[][];
}

function assertEvmAddress(address: string): void {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
    throw new Error(`invalid EVM address (want 0x + 40 hex chars): ${address}`);
  }
}

function uint256ToBytes32(v: bigint): Uint8Array {
  if (v < 0n || v >= 1n << 256n) throw new Error(`value out of uint256 range: ${v}`);
  const out = new Uint8Array(32);
  let x = v;
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return out;
}

/** Leaf for a claim, matching the Solidity/JS merkle-distributor encoding. */
export function leafFor(claim: Claim): Uint8Array {
  assertEvmAddress(claim.address);
  if (!Number.isInteger(claim.index) || claim.index < 0) {
    throw new Error(`invalid claim index: ${claim.index}`);
  }
  const buf = new Uint8Array(84); // 32B index | 20B address | 32B amount
  buf.set(uint256ToBytes32(BigInt(claim.index)), 0);
  buf.set(fromHex(claim.address), 32);
  buf.set(uint256ToBytes32(claim.amount), 52);
  return keccak256(buf);
}

function hashPair(a: Uint8Array, b: Uint8Array): Uint8Array {
  const [first, second] = toHex(a) <= toHex(b) ? [a, b] : [b, a];
  const buf = new Uint8Array(64);
  buf.set(first, 0);
  buf.set(second, 32);
  return keccak256(buf);
}

/** Build the tree. Claims must have unique indexes; the list is sorted by index. */
export function buildTree(claims: Claim[]): MerkleTree {
  if (claims.length === 0) throw new Error("snapshot has no claims");
  const sorted = [...claims].sort((x, y) => x.index - y.index);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].index === sorted[i - 1].index) {
      throw new Error(`duplicate claim index: ${sorted[i].index}`);
    }
  }
  const leaves = sorted.map(leafFor);
  const layers: Uint8Array[][] = [leaves];
  while (layers[layers.length - 1].length > 1) {
    const prev = layers[layers.length - 1];
    const next: Uint8Array[] = [];
    for (let i = 0; i < prev.length; i += 2) {
      next.push(i + 1 < prev.length ? hashPair(prev[i], prev[i + 1]) : prev[i]);
    }
    layers.push(next);
  }
  return { root: layers[layers.length - 1][0], claims: sorted, leaves, layers };
}

/** Merkle proof for the claim at `claimIndex` (position in the sorted list). */
export function getProof(tree: MerkleTree, claimIndex: number): Uint8Array[] {
  if (claimIndex < 0 || claimIndex >= tree.leaves.length) {
    throw new Error(`claim index out of range: ${claimIndex}`);
  }
  const proof: Uint8Array[] = [];
  let i = claimIndex;
  for (let d = 0; d < tree.layers.length - 1; d++) {
    const layer = tree.layers[d];
    const sibling = i % 2 === 0 ? i + 1 : i - 1;
    if (sibling < layer.length) proof.push(layer[sibling]);
    i = Math.floor(i / 2);
  }
  return proof;
}

/** Recompute the root from a leaf + proof and compare against `root`. */
export function verifyProof(leaf: Uint8Array, proof: Uint8Array[], root: Uint8Array): boolean {
  let node = leaf;
  for (const sibling of proof) node = hashPair(node, sibling);
  return toHex(node) === toHex(root);
}

/** Look up a claim by address (case-insensitive); null if not in the snapshot. */
export function findClaim(tree: MerkleTree, address: string): { claim: Claim; position: number } | null {
  assertEvmAddress(address);
  const needle = address.toLowerCase();
  for (let i = 0; i < tree.claims.length; i++) {
    if (tree.claims[i].address.toLowerCase() === needle) {
      return { claim: tree.claims[i], position: i };
    }
  }
  return null;
}
