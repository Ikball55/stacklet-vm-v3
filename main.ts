#!/usr/bin/env node
/**
 * airdrop-check — read-only, offline airdrop eligibility checker.
 *
 * Answers "is address X in this airdrop's published snapshot, and for how
 * much?" against a Uniswap-style Merkle snapshot (claims.json). It never
 * touches private keys, never signs or broadcasts a transaction, and makes
 * no network calls. Claiming is a separate step you do yourself, on the
 * project's official contract/site — this tool only checks and proofs.
 *
 * Requires Node >= 22 (runs TypeScript natively).
 *
 * Usage:
 *   node main.ts check  <snapshot.json> <address>
 *   node main.ts proof  <snapshot.json> <address>
 *   node main.ts root   <snapshot.json>
 *   node main.ts stats  <snapshot.json>
 *
 * Snapshot format (Uniswap merkle-distributor claims.json):
 *   { "0xabc...": { "index": 0, "amount": "0x..." | "123" }, ... }
 * or a plain array:
 *   [ { "index": 0, "address": "0xabc...", "amount": "123" }, ... ]
 */

import { readFileSync } from "node:fs";
import {
  buildTree,
  findClaim,
  getProof,
  verifyProof,
  leafFor,
  toHex,
  type Claim,
} from "./merkle.ts";

function parseAmount(v: unknown): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "number") {
    if (!Number.isInteger(v) || v < 0) throw new Error(`bad amount: ${v}`);
    return BigInt(v);
  }
  if (typeof v === "string") return v.startsWith("0x") ? BigInt(v) : BigInt(v);
  throw new Error(`bad amount: ${String(v)}`);
}

function parseClaims(raw: unknown): Claim[] {
  const claims: Claim[] = [];
  if (Array.isArray(raw)) {
    for (const e of raw) {
      claims.push({
        index: Number(e.index),
        address: String(e.address),
        amount: parseAmount(e.amount),
      });
    }
  } else if (raw && typeof raw === "object") {
    for (const [address, e] of Object.entries(raw as Record<string, any>)) {
      claims.push({
        index: Number(e.index),
        address,
        amount: parseAmount(e.amount),
      });
    }
  } else {
    throw new Error("unrecognised snapshot format");
  }
  return claims;
}

function usage(exitCode: number): never {
  const msg = [
    "airdrop-check — offline, read-only airdrop eligibility checker",
    "",
    "Usage:",
    "  node main.ts check <snapshot.json> <address>   eligible? amount? verifies proof",
    "  node main.ts proof <snapshot.json> <address>   print claim + Merkle proof as JSON",
    "  node main.ts root  <snapshot.json>             print the Merkle root",
    "  node main.ts stats <snapshot.json>             claims count and total amount",
    "  node main.ts claim                             how to claim safely (this tool never claims)",
  ].join("\n");
  (exitCode === 0 ? console.log : console.error)(msg);
  process.exit(exitCode);
}

/** Claiming guidance for `claim`. Deliberately no links and no URLs: the tool
 *  never opens a browser or points you at any particular site. */
function claimHelp(): void {
  console.log(
    [
      "airdrop-check never claims for you — by design.",
      "",
      "Claiming means interacting with a contract, so do it deliberately, yourself:",
      "",
      "  1. Find the project's official site/contract through channels you already",
      "     trust (their verified website, verified accounts, or the deployer's own",
      "     announcements) — never from a DM, an ad, or a random referral page.",
      "  2. Cross-check the contract address against a second official source.",
      "  3. Use 'node main.ts proof <snapshot.json> <address>' to get your claim",
      "     data: index, amount and the Merkle proof.",
      "  4. On the official site, connect a wallet you control. A genuine claim is a",
      "     transaction you sign and pay gas for — it never needs your seed phrase",
      "     or private key, and never needs a \"verification\" transfer.",
      "  5. If any site asks for your seed phrase, or asks you to sign an",
      "     unfamiliar \"claim approval\" granting unlimited token transfers, stop:",
      "     that is a drainer.",
      "",
      "Reminder: this program holds no keys, signs nothing, and opens no links.",
    ].join("\n"),
  );
}

function main(argv: string[]): void {
  const [cmd, file, address] = argv;
  if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") usage(0);
  if (!["check", "proof", "root", "stats", "claim"].includes(cmd)) {
    console.error(`unknown command: ${cmd}`);
    usage(2);
  }
  if (cmd === "claim") {
    claimHelp();
    process.exit(0);
  }
  if (!file) {
    console.error("missing <snapshot.json>");
    usage(2);
  }
  if ((cmd === "check" || cmd === "proof") && !address) {
    console.error(`missing <address> for '${cmd}'`);
    usage(2);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    console.error(`cannot read snapshot '${file}': ${(err as Error).message}`);
    process.exit(2);
  }

  let claims: Claim[];
  try {
    claims = parseClaims(raw);
  } catch (err) {
    console.error(`bad snapshot: ${(err as Error).message}`);
    process.exit(2);
  }

  const tree = buildTree(claims);

  switch (cmd) {
    case "root": {
      console.log(`merkle root: 0x${toHex(tree.root)}`);
      break;
    }
    case "stats": {
      const total = claims.reduce((acc, c) => acc + c.amount, 0n);
      console.log(`claims:        ${claims.length}`);
      console.log(`total amount:  ${total} (raw)`);
      console.log(`merkle root:   0x${toHex(tree.root)}`);
      break;
    }
    case "check":
    case "proof": {
      const hit = findClaim(tree, address!);
      if (!hit) {
        console.log(`${address} is NOT in this airdrop snapshot.`);
        process.exit(1);
      }
      const { claim, position } = hit;
      const proof = getProof(tree, position);
      const ok = verifyProof(leafFor(claim), proof, tree.root);
      console.log(`eligible:      YES`);
      console.log(`index:         ${claim.index}`);
      console.log(`address:       ${claim.address}`);
      console.log(`amount (raw):  ${claim.amount}`);
      console.log(`merkle root:   0x${toHex(tree.root)}`);
      console.log(`proof valid:   ${ok ? "yes" : "NO — snapshot is corrupt"}`);
      if (cmd === "proof") {
        console.log(
          JSON.stringify(
            {
              index: claim.index,
              address: claim.address,
              amount: "0x" + claim.amount.toString(16),
              proof: proof.map((p) => "0x" + toHex(p)),
            },
            null,
            2,
          ),
        );
      } else {
        console.log(
          "\nTo actually claim, use the project's official site/contract — this tool is read-only.",
        );
      }
      if (!ok) process.exit(1);
      break;
    }
  }
}

main(process.argv.slice(2));
