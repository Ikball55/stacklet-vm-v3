# airdrop-check

A **read-only, offline** airdrop eligibility checker for EVM-style token
airdrops that publish a [Uniswap-style Merkle snapshot][md]. It answers one
question:

> "Is my address in this airdrop's snapshot, and for how much?"

It will also produce the Merkle proof for your claim and verify it against the
snapshot root — all locally, so you can sanity-check a snapshot before (or
without ever) interacting with a contract.

[md]: https://github.com/Uniswap/merkle-distributor

## Safety by design

- **No private keys.** Nothing here reads, asks for, or handles a key.
- **No transactions.** It never signs or broadcasts anything.
- **No network.** It reads a local JSON file only.
- **No `eval`.** The previous 19-byte `eval(process.env.X)` loader has been
  removed; nothing is executed from the environment.

Claiming an airdrop is a separate, deliberate step you take yourself on the
project's **official** contract/site. This tool only tells you whether you
*can* and hands you the proof you'd need. Run `node main.ts claim` for a
checklist of how to claim safely (and what a drainer looks like). This tool
never opens a browser and never points you at any particular site.

## Requirements

Node.js **>= 22** (it runs the TypeScript directly — no build step, no
dependencies).

## Usage

```bash
node main.ts check <snapshot.json> <address>   # eligible? amount? verifies proof
node main.ts proof <snapshot.json> <address>   # print claim + Merkle proof (JSON)
node main.ts root  <snapshot.json>             # print the Merkle root
node main.ts stats <snapshot.json>             # claims count + total amount
node main.ts claim                             # how to claim safely (never claims for you)
```

`check` exits `0` if eligible, `1` if not, `2` on bad input.

### Snapshot format

Either the Uniswap `claims.json` object form:

```json
{
  "0x1111...1111": { "index": 0, "amount": "0xde0b6b3a7640000" }
}
```

or a plain array:

```json
[
  { "index": 0, "address": "0x1111...1111", "amount": "1000000000000000000" }
]
```

`amount` is the raw integer amount (token base units); hex (`0x…`) or decimal
strings both work. See [`examples/snapshot.json`](examples/snapshot.json).

## Tests

```bash
node --test test.ts
```

## Layout

| File           | Purpose                                                        |
| -------------- | -------------------------------------------------------------- |
| `main.ts`      | CLI front end (`check` / `proof` / `root` / `stats` / `claim`) |
| `merkle.ts`    | Dependency-free Keccak-256 + Merkle tree build / prove / verify |
| `test.ts`      | Unit tests (known Keccak vectors + proof round-trips)          |
| `examples/`    | A sample snapshot to play with                                 |
