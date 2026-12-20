# EgressProof

Fail-closed mixnet egress and RPC integrity firewall for BNB Chain AI agents.
Built for the BNB Chain Privacy Hackathon, Nym track: Network Privacy for Wallets, Apps and Agents.

## Problem

AI agents and wallets leak IP address, RPC queries, oracle reads, and broadcast timing to RPC providers and network observers. Worse, a lying or compromised RPC endpoint can feed false balances, prices, and block data to an agent that then signs a transaction on bad data. Routing traffic through a mixnet solves linkage. It does not prove the responses coming back are trustworthy, and it does not stop an agent from overspending.

## What EgressProof does

1. **Fail-closed mixnet egress.** Every application RPC read and transaction broadcast routes through the Nym mixnet via `@nymproject/mix-fetch`. Before the tunnel is ready, requests are refused. There is no clearnet fallback path in the egress layer, and a bypass self-test proves direct clearnet fetches are blocked by the guard.
2. **RPC integrity verification.** Block samples from two independent BSC RPC sources, both fetched through mixnet, must pass chain identity, block freshness, cross-source agreement at the same height, and hash continuity checks before an agent is allowed to act on the data.
3. **Agent spend policy.** Per-transaction budget, daily budget, recipient allowlist, chain lock, and human approval threshold enforced before broadcast.
4. **Verifiable evidence.** The routing and integrity report lists every outbound flow as mixnet or clearnet-bootstrap with purpose and latency, every integrity check result, every policy decision, and every fail-closed event. Its SHA-256 hash can be anchored on BNB Chain with `EvidenceAnchor.sol` so anyone can verify the report later.
5. **Routing report evidence.** Source IP echo comparison with and without mixnet, bypass prevention self-test, and per-flow latency, matching the Nym track routing report requirement.

## Honest boundaries

- Nym bootstrap topology fetch and entry gateway connection are clearnet by protocol design. They are disclosed as clearnet-bootstrap flows in every report.
- The direct IP echo baseline is an explicit user action for comparison only and is disclosed. It is never used for application data.
- Mixnet routing reduces network-level linkage. It does not make onchain transactions private.
- Current deployment target is BSC testnet, chain 97. Mainnet use requires the same flow with mainnet RPC sources and a funded wallet.

## Run locally

```bash
npm install
npm run dev
```

Open the app, start the Nym tunnel, run the RPC integrity probe, compare source IP, run the bypass self-test, set a spend policy, and generate the evidence report. Tunnel setup and first mixnet requests can take tens of seconds, the UI shows live status instead of hiding it.

## Test

```bash
npm test
npm run typecheck
npm run build
```

23 unit tests cover policy decisions, integrity checks including a lying RPC at the same height, fail-closed refusal before tunnel setup, bypass guard, and report hashing.

## Live mixnet probe

```bash
node scripts/live-probe.mjs
```

Verified 2026-12-20 from the build environment: tunnel setup about 39s, two BSC testnet RPC sources answered chainId 0x61 through mixnet, echo IP showed the exit gateway address.

## Architecture

- `src/lib/egress.ts` fail-closed egress firewall, mixnet RPC clients, IP echo, bypass guard, raw transaction broadcast through mixnet.
- `src/lib/integrity.ts` chain identity, freshness, continuity, cross-source, and sanity checks.
- `src/lib/policy.ts` agent spend policy engine.
- `src/lib/report.ts` evidence report builder and SHA-256 hashing.
- `contracts/EvidenceAnchor.sol` onchain report hash anchoring and verification.
- `src/App.tsx` operator UI with live log.

## AI disclosure

Built with AI coding assistance. Architecture, track selection, security model, and verification were directed and reviewed by the human entrant. No feature, test result, or security claim in this repository is fabricated, unverified items are labeled as such.

## Deployed evidence, BSC testnet

- EvidenceAnchor: `0xD2eCC45C17668Fc74E5E3EAfd276B32956b1bA2f`
- Deploy tx: `0xb6bcd681876f20a85c6e96f6c81c060b751f487cd8268eec0f99665a5b721a43`
- First anchored report: `evidence/live-probe-report.json`, SHA-256 `0xa654850ec6a43debf95d97044915bae76d8bcfdbf33f6e5967a9b1b6d5da5a0c`, anchor id 0, tx `0x4e2b38ccff285c06e6494063e164f3ad7e0ec3ff8a6ea553905b4a53bfa4e015`, onchain `verify(0, hash)` returns true.

EvidenceAnchor source is verified exact match on Sourcify for BSC testnet chain 97: https://repo.sourcify.dev/contracts/full_match/97/0xD2eCC45C17668Fc74E5E3EAfd276B32956b1bA2f/

EvidenceAnchor is deployed at the same address on BSC testnet 97 and opBNB testnet 5611. First report hash is anchored id 0 on both chains and verify returns true on both. Bridge deposit tx 0x52b5552e9b7d82fdd9b0a24a2cf73c9295e4a393399d1d9b3d29f3f3f389c1d3, opBNB deploy tx 0x56d2dfbe397eb5c6ea45374b9237c4b10f36b6705d650bfc5bd6bc627f2f7f9b, opBNB anchor tx 0xaaa2725e4965387d25be13109143aa8b9496c625162e0a2131d2d48d78cffbf6.
