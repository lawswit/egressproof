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
