import type { EgressReport, FlowRecord } from './report';
import type { BlockSample } from './integrity';

export function coverage(flows: FlowRecord[]): { mixnet: number; bootstrap: number; pct: number } {
  const mixnet = flows.filter((f) => f.transport === 'mixnet').length;
  const bootstrap = flows.filter((f) => f.transport === 'clearnet-bootstrap').length;
  const total = mixnet + bootstrap;
  return { mixnet, bootstrap, pct: total === 0 ? 0 : Math.round((mixnet / total) * 100) };
}

export function reportToMarkdown(report: EgressReport, hash: string): string {
  const cov = coverage(report.flows);
  const lines: string[] = [
    '# EgressProof routing and integrity report',
    '',
    `Created: ${report.createdAt}`,
    `Chain: BSC testnet (${report.chainId})`,
    `Report SHA-256: ${hash}`,
    `Mixnet coverage: ${cov.pct}% (${cov.mixnet} mixnet flows, ${cov.bootstrap} disclosed clearnet bootstrap flows)`,
    '',
    '## Outbound flows',
    '',
    '| Destination | Transport | Purpose | Latency | OK |',
    '|---|---|---|---|---|',
    ...report.flows.map((f) => `| ${f.destination} | ${f.transport} | ${f.purpose} | ${f.latencyMs === null ? 'n/a' : `${f.latencyMs} ms`} | ${f.ok ? 'yes' : 'no'} |`),
    '',
    '## Integrity checks',
    '',
    ...report.integrityChecks.map((c) => `- ${c.pass ? 'PASS' : 'FAIL'} ${c.name}: ${c.detail}`),
    '',
    '## Policy decisions',
    '',
    ...(report.policyDecisions.length ? report.policyDecisions.map((p) => `- ${p.allowed ? 'ALLOW' : 'BLOCK'} ${p.valueWei} wei to ${p.to}${p.reason ? ` (${p.reason})` : ''}`) : ['- none']),
    '',
    `Broadcast tx: ${report.broadcastTxHash ?? 'none'}`,
    '',
    '## Fail-closed events',
    '',
    ...(report.failClosedEvents.length ? report.failClosedEvents.map((e) => `- ${e}`) : ['- none']),
    '',
    '## Disclosures',
    '',
    ...report.disclosures.map((d) => `- ${d}`),
    '',
  ];
  return lines.join('\n');
}

/** Synthetic lying-RPC sample for the demo gate: same height, different hash. */
export function lyingSample(real: BlockSample): BlockSample {
  return {
    ...real,
    source: 'lying-rpc-simulator',
    hash: '0x' + 'de'.repeat(32),
    parentHash: '0x' + 'ad'.repeat(32),
  };
}

export const POLICY_PRESETS = {
  conservative: { label: 'Conservative agent', maxPerTx: '0.002', approvalAbove: '0.001' },
  trading: { label: 'Trading agent', maxPerTx: '0.01', approvalAbove: '0.005' },
  treasury: { label: 'Treasury agent', maxPerTx: '0.05', approvalAbove: '0.01' },
} as const;

export type PresetName = keyof typeof POLICY_PRESETS;
