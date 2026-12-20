export type TunnelState = 'down' | 'starting' | 'ready' | 'error';

export interface GateState {
  tunnel: TunnelState;
  busyAction: string | null;
  checksPass: boolean;
  checksAt: number | null;
  policyAllowed: boolean;
  recipientValid: boolean;
  hasReport: boolean;
  hasEvidence: boolean;
  now: number;
}

export interface Gates {
  startTunnel: boolean;
  probe: boolean;
  oracle: boolean;
  websocket: boolean;
  ipCompare: boolean;
  bypassTest: boolean;
  latency: boolean;
  broadcast: boolean;
  generateReport: boolean;
  downloadReport: boolean;
  broadcastBlockReason: string | null;
}

const CHECKS_MAX_AGE_MS = 5 * 60 * 1000;

export function computeGates(s: GateState): Gates {
  const ready = s.tunnel === 'ready';
  const idle = s.busyAction === null;
  const checksFresh = s.checksPass && s.checksAt !== null && s.now - s.checksAt <= CHECKS_MAX_AGE_MS;

  let broadcastBlockReason: string | null = null;
  if (!ready) broadcastBlockReason = 'start the tunnel first';
  else if (!checksFresh) broadcastBlockReason = s.checksPass ? 'integrity checks are stale, rerun the probe' : 'run the integrity probe and pass every check first';
  else if (!s.recipientValid) broadcastBlockReason = 'enter a valid recipient address';
  else if (!s.policyAllowed) broadcastBlockReason = 'policy must allow this spend';
  else if (!idle) broadcastBlockReason = 'another action is running';

  return {
    startTunnel: (s.tunnel === 'down' || s.tunnel === 'error') && idle,
    probe: ready && idle,
    oracle: ready && idle,
    websocket: ready && s.busyAction !== 'websocket',
    ipCompare: ready && idle,
    bypassTest: true,
    latency: ready && idle,
    broadcast: broadcastBlockReason === null,
    generateReport: s.hasEvidence && idle,
    downloadReport: s.hasReport,
    broadcastBlockReason,
  };
}

export function isValidAddress(value: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(value.trim());
}
