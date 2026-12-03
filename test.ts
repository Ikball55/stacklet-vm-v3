#!/usr/bin/env node
/** Tests for merkle.ts — run with: node --test test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  keccak256,
  toHex,
  fromHex,
  leafFor,
  buildTree,
  getProof,
  verifyProof,
  findClaim,
  type Claim,
} from "./merkle.ts";

// --- Keccak-256 against published reference vectors -------------------------

test("keccak256 of empty input matches the well-known vector", () => {
  assert.equal(
    toHex(keccak256(new Uint8Array(0))),
    "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470",
  );
});

test("keccak256('abc') matches the well-known vector", () => {
  assert.equal(
    toHex(keccak256(new TextEncoder().encode("abc"))),
    "4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45",
  );
});

test("keccak256 of 136 bytes of zero exercises the rate boundary", () => {
  // Just needs to be deterministic, 32 bytes, and differ from the empty hash.
  const h = keccak256(new Uint8Array(136));
  assert.equal(h.length, 32);
  assert.equal(toHex(h), toHex(keccak256(new Uint8Array(136))));
  assert.notEqual(toHex(h), toHex(keccak256(new Uint8Array(0))));
});

test("keccak256 RLP(empty) pair matches Ethereum's empty-trie root", () => {
  // The canonical Ethereum empty Patricia-trie root is keccak256(rlp("")),
  // rlp("") = 0x80 -> 0x56e81f171bcc55a6ff8345e692c0f86e5b48e01b996cadc001622fb5e363b421.
  assert.equal(
    toHex(keccak256(fromHex("0x80"))),
    "56e81f171bcc55a6ff8345e692c0f86e5b48e01b996cadc001622fb5e363b421",
  );
  // And Ethereum's empty code/storage hash is keccak256("") = the empty vector above.
  assert.equal(
    toHex(keccak256(new Uint8Array(0))),
    "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470",
  );
});

// --- Leaf encoding -----------------------------------------------------------

test("leafFor is deterministic and length-correct", () => {
  const claim: Claim = {
    index: 0,
    address: "0x0000000000000000000000000000000000000001",
    amount: 100n,
  };
  const leaf = leafFor(claim);
  assert.equal(leaf.length, 32);
  assert.equal(toHex(leafFor(claim)), toHex(leaf));
});

test("leafFor rejects malformed addresses", () => {
  const bad: Claim = { index: 0, address: "0x1234", amount: 1n };
  assert.throws(() => leafFor(bad), /invalid EVM address/);
});

// --- Tree build / proof round trips ------------------------------------------

const ADDRESSES = [
  "0x1111111111111111111111111111111111111111",
  "0x2222222222222222222222222222222222222222",
  "0x3333333333333333333333333333333333333333",
  "0x4444444444444444444444444444444444444444",
  "0x5555555555555555555555555555555555555555",
  "0x6666666666666666666666666666666666666666",
  "0x7777777777777777777777777777777777777777",
];

function sampleClaims(n: number): Claim[] {
  return ADDRESSES.slice(0, n).map((address, i) => ({
    index: i,
    address,
    amount: BigInt((i + 1) * 1000),
  }));
}

for (const n of [1, 2, 3, 4, 5, 6, 7]) {
  test(`proof round-trips for every claim in a ${n}-claim tree`, () => {
    const claims = sampleClaims(n);
    const tree = buildTree(claims);
    for (let i = 0; i < n; i++) {
      const proof = getProof(tree, i);
      assert.ok(
        verifyProof(leafFor(claims[i] === tree.claims[i] ? tree.claims[i] : claims[i]), proof, tree.root),
        `proof failed for position ${i}`,
      );
      // proof length is ceil(log2(n)) at most
      assert.ok(proof.length <= Math.ceil(Math.log2(n)) + 1);
    }
  });
}

test("root changes when any claim changes", () => {
  const a = buildTree(sampleClaims(4));
  const tweaked = sampleClaims(4);
  tweaked[2] = { ...tweaked[2], amount: tweaked[2].amount + 1n };
  const b = buildTree(tweaked);
  assert.notEqual(toHex(a.root), toHex(b.root));
});

test("tampered proofs do not verify", () => {
  const claims = sampleClaims(5);
  const tree = buildTree(claims);
  const proof = getProof(tree, 2);
  assert.ok(verifyProof(leafFor(tree.claims[2]), proof, tree.root));
  const forged = { ...tree.claims[2], amount: tree.claims[2].amount * 10n };
  assert.equal(verifyProof(leafFor(forged), proof, tree.root), false);
  const wrongRoot = fromHex("0x" + "00".repeat(32));
  assert.equal(verifyProof(leafFor(tree.claims[2]), proof, wrongRoot), false);
});

test("duplicate indexes are rejected", () => {
  const claims = sampleClaims(3);
  claims[1] = { ...claims[1], index: 0 };
  assert.throws(() => buildTree(claims), /duplicate claim index/);
});

test("empty snapshot is rejected", () => {
  assert.throws(() => buildTree([]), /no claims/);
});

test("findClaim is case-insensitive and returns null for outsiders", () => {
  const tree = buildTree(sampleClaims(3));
  const hit = findClaim(tree, "0x1111111111111111111111111111111111111111".toUpperCase().replace("0X", "0x"));
  assert.ok(hit);
  assert.equal(hit.claim.index, 0);
  assert.equal(findClaim(tree, "0x9999999999999999999999999999999999999999"), null);
});

test("single-claim tree has an empty proof", () => {
  const tree = buildTree(sampleClaims(1));
  assert.deepEqual(getProof(tree, 0), []);
  assert.ok(verifyProof(tree.leaves[0], [], tree.root));
});

// --- CLI smoke tests ---------------------------------------------------------

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const MAIN = fileURLToPath(new URL("./main.ts", import.meta.url));
const EXAMPLE = fileURLToPath(new URL("./examples/snapshot.json", import.meta.url));

test("CLI: 'claim' prints claiming guidance and exits 0", () => {
  const out = execFileSync(process.execPath, [MAIN, "claim"], { encoding: "utf8" });
  assert.match(out, /never claims for you/i);
  assert.match(out, /seed phrase/i);
  assert.match(out, /opens no links/i);
});

test("CLI: 'claim' contains no URLs", () => {
  const out = execFileSync(process.execPath, [MAIN, "claim"], { encoding: "utf8" });
  assert.doesNotMatch(out, /https?:\/\//);
});

test("CLI: unknown command exits 2", () => {
  assert.throws(
    () => execFileSync(process.execPath, [MAIN, "frobnicate"], { encoding: "utf8", stdio: "pipe" }),
    (err: any) => err.status === 2,
  );
});

test("CLI: check reports an eligible address in the example snapshot", () => {
  const out = execFileSync(
    process.execPath,
    [MAIN, "check", EXAMPLE, "0x1111111111111111111111111111111111111111"],
    { encoding: "utf8" },
  );
  assert.match(out, /eligible:\s+YES/);
  assert.match(out, /proof valid:\s+yes/);
});
