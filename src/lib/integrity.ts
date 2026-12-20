export interface BlockSample {
  chainId: number;
  number: bigint;
  hash: string;
  parentHash: string;
  timestamp: bigint;
  source: string;
}

export interface IntegrityCheck {
  name: string;
  pass: boolean;
  detail: string;
}

export function checkChainIdentity(sample: BlockSample, expectedChainId: number): IntegrityCheck {
  const pass = sample.chainId === expectedChainId;
  return { name: 'chain-identity', pass, detail: `source ${sample.source} chainId ${sample.chainId}, expected ${expectedChainId}` };
}

export function checkFreshness(sample: BlockSample, nowSeconds: bigint, maxAgeSeconds = 120n): IntegrityCheck {
  const age = nowSeconds - sample.timestamp;
  const pass = age >= -30n && age <= maxAgeSeconds;
  return { name: 'block-freshness', pass, detail: `block ${sample.number} age ${age}s, max ${maxAgeSeconds}s` };
}

export function checkContinuity(prev: BlockSample, next: BlockSample): IntegrityCheck {
  if (next.number === prev.number + 1n) {
    const pass = next.parentHash.toLowerCase() === prev.hash.toLowerCase();
    return { name: 'hash-continuity', pass, detail: `block ${next.number} parent matches ${prev.number} hash: ${pass}` };
  }
  const pass = next.number > prev.number;
  return { name: 'hash-continuity', pass, detail: `non-adjacent blocks ${prev.number} -> ${next.number}, monotonic: ${pass}` };
}

export function checkCrossSource(a: BlockSample, b: BlockSample, maxHeightDelta = 3n): IntegrityCheck {
  const delta = a.number > b.number ? a.number - b.number : b.number - a.number;
  if (a.number === b.number) {
    const pass = a.hash.toLowerCase() === b.hash.toLowerCase();
    return { name: 'cross-source-agreement', pass, detail: `same height ${a.number}, hash equal: ${pass}` };
  }
  const pass = delta <= maxHeightDelta;
  return { name: 'cross-source-agreement', pass, detail: `height delta ${delta}, max ${maxHeightDelta}` };
}

export function checkSanityBounds(valueWei: bigint, minWei: bigint, maxWei: bigint, label: string): IntegrityCheck {
  const pass = valueWei >= minWei && valueWei <= maxWei;
  return { name: `sanity-${label}`, pass, detail: `${label} ${valueWei} within [${minWei}, ${maxWei}]: ${pass}` };
}

export function allPass(checks: IntegrityCheck[]): boolean {
  return checks.length > 0 && checks.every((c) => c.pass);
}
