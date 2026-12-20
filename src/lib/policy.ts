export interface AgentPolicy {
  maxPerTxWei: bigint;
  maxPerDayWei: bigint;
  approvalThresholdWei: bigint;
  allowlist: string[];
  allowedChainId: number;
}

export interface SpendRequest {
  to: string;
  valueWei: bigint;
  chainId: number;
  spentTodayWei: bigint;
  humanApproved: boolean;
}

export type PolicyDecision =
  | { allowed: true; requiresApproval: boolean }
  | { allowed: false; reason: string };

export function evaluatePolicy(policy: AgentPolicy, req: SpendRequest): PolicyDecision {
  if (req.chainId !== policy.allowedChainId) {
    return { allowed: false, reason: `chain ${req.chainId} not allowed, policy chain is ${policy.allowedChainId}` };
  }
  if (req.valueWei < 0n) return { allowed: false, reason: 'negative value' };
  if (req.valueWei > policy.maxPerTxWei) {
    return { allowed: false, reason: 'exceeds per-transaction budget' };
  }
  if (req.spentTodayWei + req.valueWei > policy.maxPerDayWei) {
    return { allowed: false, reason: 'exceeds daily budget' };
  }
  const to = req.to.toLowerCase();
  if (policy.allowlist.length > 0 && !policy.allowlist.map((a) => a.toLowerCase()).includes(to)) {
    return { allowed: false, reason: 'recipient not in allowlist' };
  }
  const requiresApproval = req.valueWei > policy.approvalThresholdWei;
  if (requiresApproval && !req.humanApproved) {
    return { allowed: false, reason: 'above approval threshold and no human approval' };
  }
  return { allowed: true, requiresApproval };
}
