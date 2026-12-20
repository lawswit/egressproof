# Security Review, EgressProof

Reviewed 2026-12-20. Scope: egress layer, policy engine, integrity checks, wallet signing path, EvidenceAnchor contract.

## Threat model

- Network observer or RPC provider linking agent IP to queries and broadcast timing. Mitigated by mixnet routing for every application flow, fail-closed refusal before tunnel ready, no clearnet fallback in code.
- Lying or compromised RPC feeding false chain data. Mitigated by two independent sources through mixnet, chain identity, freshness, same-height hash agreement, parent hash continuity. Residual risk: both sources colluding or both compromised, light client proof verification is future work and is not claimed.
- Lying oracle. Mitigated by two independent price sources through mixnet, sanity bounds, 2 percent cross-source divergence bound. Residual risk: correlated source failure during volatility can false-positive, operator can retry, agent must not sign on failed check.
- Agent overspend or wrong recipient. Mitigated by per-transaction and daily budget, allowlist, chain lock, human approval threshold, enforced before signing UI enables broadcast and rechecked in policy engine tests.
- Key exposure. Signing stays in the user wallet, EgressProof never receives private keys or seed phrases. Raw signed transaction broadcast egresses through mixnet.
- Evidence tampering. Report hash anchored onchain, verify function compares hash, reporter and timestamp recorded. Anyone can anchor any hash, trust comes from matching the report content hash, not from the anchor alone.
- Bootstrap leakage. Nym topology and entry gateway flows are clearnet by protocol design, disclosed in every report. Direct IP echo and latency baselines are explicit user actions, disclosed as comparison flows, never used for application data.

## Contract review, EvidenceAnchor

- No owner, no upgrade path, no value custody, no external calls, no reentrancy surface.
- anchorReport rejects zero hash, appends reporter, timestamp, hash, emits event.
- verify is view only and bounds-checks id.
- Known limitation: anchor spam is possible at gas cost to the spammer, ids are sequential, verification by id plus hash remains sound.
- Slither run attempted 2026-12-20 and blocked by local solc nightly version mismatch against pragma ^0.8.24, manual review above is the current evidence, automated analysis NOT VERIFIED until rerun with matching compiler.

## Not claimed

- Onchain transaction privacy. Mixnet protects network metadata, chain data remains public.
- Anonymity against a global passive adversary. Mixnet properties and limits follow Nym documentation.
- Mainnet readiness. Current deployment and proofs are BSC testnet.

## Automated analysis update

Slither with solc 0.8.39 (matching deployed bytecode) analyzed EvidenceAnchor with 102 detectors: 2 results, both false positives. Strict equality is the intended hash comparison in verify, and the timestamp detector flags the array length bound check, not a timestamp comparison. No reentrancy, access control, or arithmetic findings. Contract is exact-match verified on Sourcify for BSC testnet 97 and opBNB testnet 5611 at the same address.
