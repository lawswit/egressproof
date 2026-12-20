import { describe, expect, it } from 'vitest';
import { evaluatePolicy } from '../src/lib/policy';
import { checkChainIdentity, checkContinuity, checkCrossSource, checkFreshness, type BlockSample } from '../src/lib/integrity';
import { EgressFirewall, FailClosedError } from '../src/lib/egress';
import { buildReport, hashReport } from '../src/lib/report';

const policy = {
  maxPerTxWei: 100n,
  maxPerDayWei: 250n,
  approvalThresholdWei: 50n,
  allowlist: ['0xAbC0000000000000000000000000000000000001'],
  allowedChainId: 97,
};
const baseReq = { to: '0xabc0000000000000000000000000000000000001', valueWei: 10n, chainId: 97, spentTodayWei: 0n, humanApproved: false };

describe('policy engine', () => {
  it('allows in-budget allowlisted spend', () => {
    expect(evaluatePolicy(policy, baseReq).allowed).toBe(true);
  });
  it('blocks over per-tx budget', () => {
    expect(evaluatePolicy(policy, { ...baseReq, valueWei: 101n, humanApproved: true }).allowed).toBe(false);
  });
  it('blocks over daily budget', () => {
    expect(evaluatePolicy(policy, { ...baseReq, spentTodayWei: 245n }).allowed).toBe(false);
  });
  it('blocks non-allowlisted recipient', () => {
    expect(evaluatePolicy(policy, { ...baseReq, to: '0x0000000000000000000000000000000000000002' }).allowed).toBe(false);
  });
  it('requires human approval above threshold', () => {
    expect(evaluatePolicy(policy, { ...baseReq, valueWei: 60n }).allowed).toBe(false);
    expect(evaluatePolicy(policy, { ...baseReq, valueWei: 60n, humanApproved: true }).allowed).toBe(true);
  });
  it('blocks wrong chain', () => {
    expect(evaluatePolicy(policy, { ...baseReq, chainId: 56 }).allowed).toBe(false);
  });
});

const sample = (over: Partial<BlockSample> = {}): BlockSample => ({
  chainId: 97, number: 100n, hash: '0xaaa', parentHash: '0x999', timestamp: 1000n, source: 'a', ...over,
});

describe('integrity checks', () => {
  it('chain identity', () => {
    expect(checkChainIdentity(sample(), 97).pass).toBe(true);
    expect(checkChainIdentity(sample({ chainId: 56 }), 97).pass).toBe(false);
  });
  it('freshness rejects stale block', () => {
    expect(checkFreshness(sample(), 1060n).pass).toBe(true);
    expect(checkFreshness(sample(), 5000n).pass).toBe(false);
  });
  it('continuity catches forked parent', () => {
    const next = sample({ number: 101n, parentHash: '0xaaa', hash: '0xbbb' });
    expect(checkContinuity(sample(), next).pass).toBe(true);
    expect(checkContinuity(sample(), { ...next, parentHash: '0xevil' }).pass).toBe(false);
  });
  it('cross-source catches lying RPC at same height', () => {
    expect(checkCrossSource(sample(), sample({ source: 'b' })).pass).toBe(true);
    expect(checkCrossSource(sample(), sample({ source: 'b', hash: '0xevil' })).pass).toBe(false);
    expect(checkCrossSource(sample(), sample({ source: 'b', number: 120n })).pass).toBe(false);
  });
});

describe('fail-closed egress', () => {
  it('refuses RPC client before tunnel setup, no clearnet fallback', () => {
    const fw = new EgressFirewall();
    expect(fw.tunnelReady).toBe(false);
    expect(() => fw.clientFor({ name: 'x', url: 'https://example.com' })).toThrow(FailClosedError);
    expect(fw.failClosedEvents.length).toBe(1);
  });
});

describe('bypass guard', () => {
  it('blocks direct clearnet RPC fetch', () => {
    const fw = new EgressFirewall();
    const result = fw.bypassSelfTest();
    expect(result.blocked).toBe(true);
    expect(() => fw.guardedDirectFetch('https://bsc-testnet-rpc.publicnode.com')).toThrow(FailClosedError);
  });
});

describe('report hashing', () => {
  it('hash is deterministic and disclosures present', async () => {
    const report = buildReport({ chainId: 97, flows: [], integrityChecks: [], policyDecisions: [], broadcastTxHash: null, failClosedEvents: [] });
    const h1 = await hashReport(report);
    const h2 = await hashReport(report);
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^0x[0-9a-f]{64}$/);
    expect(report.disclosures.length).toBeGreaterThan(0);
  });
});

import { computeGates, isValidAddress } from '../src/lib/gating';

describe('button gating logic', () => {
  const base = { tunnel: 'down' as const, busyAction: null, checksPass: false, checksAt: null, policyAllowed: false, recipientValid: false, hasReport: false, hasEvidence: false, now: 1_000_000 };
  it('only start tunnel and bypass test work before tunnel', () => {
    const g = computeGates(base);
    expect(g.startTunnel).toBe(true);
    expect(g.bypassTest).toBe(true);
    expect(g.probe).toBe(false);
    expect(g.oracle).toBe(false);
    expect(g.broadcast).toBe(false);
    expect(g.generateReport).toBe(false);
    expect(g.downloadReport).toBe(false);
  });
  it('probe unlocks when tunnel ready, broadcast still locked without checks', () => {
    const g = computeGates({ ...base, tunnel: 'ready' });
    expect(g.startTunnel).toBe(false);
    expect(g.probe).toBe(true);
    expect(g.broadcast).toBe(false);
    expect(g.broadcastBlockReason).toContain('integrity probe');
  });
  it('broadcast unlocks only with fresh checks, valid recipient, allowed policy', () => {
    const ready = { ...base, tunnel: 'ready' as const, checksPass: true, checksAt: base.now - 1000, policyAllowed: true, recipientValid: true };
    expect(computeGates(ready).broadcast).toBe(true);
    expect(computeGates({ ...ready, checksAt: base.now - 10 * 60 * 1000 }).broadcast).toBe(false);
    expect(computeGates({ ...ready, recipientValid: false }).broadcast).toBe(false);
    expect(computeGates({ ...ready, policyAllowed: false }).broadcast).toBe(false);
    expect(computeGates({ ...ready, busyAction: 'probe' }).broadcast).toBe(false);
  });
  it('report needs evidence, download needs report', () => {
    expect(computeGates({ ...base, tunnel: 'ready', hasEvidence: true }).generateReport).toBe(true);
    expect(computeGates({ ...base, hasReport: true }).downloadReport).toBe(true);
  });
  it('address validation', () => {
    expect(isValidAddress('0xD2eCC45C17668Fc74E5E3EAfd276B32956b1bA2f')).toBe(true);
    expect(isValidAddress('0x123')).toBe(false);
    expect(isValidAddress('')).toBe(false);
  });
});

import { coverage, reportToMarkdown, lyingSample } from '../src/lib/features';



describe('feature pack', () => {
  it('coverage counts mixnet vs bootstrap', () => {
    const c = coverage([
      { destination: 'a', transport: 'mixnet', purpose: 'rpc', latencyMs: 1, ok: true },
      { destination: 'b', transport: 'mixnet', purpose: 'rpc', latencyMs: 1, ok: true },
      { destination: 'c', transport: 'clearnet-bootstrap', purpose: 'bootstrap', latencyMs: null, ok: true },
    ]);
    expect(c.pct).toBe(67);
  });
  it('markdown report carries flows, checks, disclosures', () => {
    const r = buildReport({ chainId: 97, flows: [{ destination: 'rpc', transport: 'mixnet', purpose: 'read', latencyMs: 5, ok: true }], integrityChecks: [{ name: 'x', pass: true, detail: 'ok' }], policyDecisions: [], broadcastTxHash: null, failClosedEvents: [] });
    const md = reportToMarkdown(r, '0xabc');
    expect(md).toContain('Outbound flows');
    expect(md).toContain('PASS x');
    expect(md).toContain('clearnet by protocol design');
  });
  it('lying RPC sample fails cross-source check', () => {
    const real = { chainId: 97, number: 100n, hash: '0x' + '11'.repeat(32), parentHash: '0x' + '22'.repeat(32), timestamp: 1n, source: 'a' };
    expect(checkCrossSource(real, lyingSample(real)).pass).toBe(false);
  });
});

import { FUNDING_CHAINS, FAUCETS, BRIDGE_URL } from '../src/lib/funding';

describe('funding routes', () => {
  it('covers BSC and opBNB testnets with correct chain ids', () => {
    expect(FUNDING_CHAINS.map((c) => c.chainId)).toEqual([97, 5611]);
    expect(FUNDING_CHAINS[1].chainIdHex).toBe('0x15eb');
  });
  it('faucets and bridge point at official or docs-listed pages', () => {
    expect(FAUCETS[0].url).toContain('bnbchain.org');
    expect(BRIDGE_URL).toContain('opbnb-testnet-bridge.bnbchain.org');
  });
});
