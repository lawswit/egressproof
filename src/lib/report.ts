import type { IntegrityCheck } from './integrity';

export interface FlowRecord {
  destination: string;
  transport: 'mixnet' | 'clearnet-bootstrap';
  purpose: string;
  latencyMs: number | null;
  ok: boolean;
  note?: string;
}

export interface EgressReport {
  product: 'EgressProof';
  version: 1;
  createdAt: string;
  chainId: number;
  flows: FlowRecord[];
  integrityChecks: IntegrityCheck[];
  policyDecisions: { to: string; valueWei: string; allowed: boolean; reason?: string }[];
  broadcastTxHash: string | null;
  failClosedEvents: string[];
  disclosures: string[];
}

export function buildReport(partial: Omit<EgressReport, 'product' | 'version' | 'createdAt' | 'disclosures'>): EgressReport {
  return {
    product: 'EgressProof',
    version: 1,
    createdAt: new Date().toISOString(),
    disclosures: [
      'Nym bootstrap topology fetch and entry gateway connection are clearnet by protocol design and are listed as clearnet-bootstrap flows.',
      'All application RPC, oracle, and broadcast flows are mixnet or refused. No clearnet fallback exists in the egress layer.',
      'Mixnet routing reduces network-level linkage. It does not make onchain transactions private.',
    ],
    ...partial,
  };
}

export async function hashReport(report: EgressReport): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(report));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return '0x' + [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
