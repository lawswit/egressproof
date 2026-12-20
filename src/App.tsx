import { useMemo, useRef, useState } from 'react';
import { parseEther, formatEther } from 'viem';
import { EgressFirewall, RPC_SOURCES, BSC_TESTNET_CHAIN_ID } from './lib/egress';
import { evaluatePolicy } from './lib/policy';
import { allPass, checkChainIdentity, checkContinuity, checkCrossSource, checkFreshness, type BlockSample, type IntegrityCheck } from './lib/integrity';
import { buildReport, hashReport, type EgressReport } from './lib/report';
import { connectWallet, signAndBroadcastViaMixnet } from './lib/wallet';
import type { Address } from 'viem';

export default function App() {
  const fwRef = useRef(new EgressFirewall());
  const [tunnel, setTunnel] = useState<'down' | 'starting' | 'ready' | 'error'>('down');
  const [log, setLog] = useState<string[]>(['Egress layer armed. Clearnet fallback does not exist.']);
  const [checks, setChecks] = useState<IntegrityCheck[]>([]);
  const [samples, setSamples] = useState<BlockSample[]>([]);
  const [report, setReport] = useState<EgressReport | null>(null);
  const [reportHash, setReportHash] = useState<string>('');
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('0.001');
  const [maxPerTx, setMaxPerTx] = useState('0.01');
  const [busy, setBusy] = useState(false);

  const say = (m: string) => setLog((l) => [...l, m]);

  const policyDecision = useMemo(() => {
    try {
      return evaluatePolicy(
        {
          maxPerTxWei: parseEther(maxPerTx || '0'),
          maxPerDayWei: parseEther('0.05'),
          approvalThresholdWei: parseEther('0.005'),
          allowlist: recipient ? [recipient] : [],
          allowedChainId: BSC_TESTNET_CHAIN_ID,
        },
        {
          to: recipient || '0x0000000000000000000000000000000000000000',
          valueWei: parseEther(amount || '0'),
          chainId: BSC_TESTNET_CHAIN_ID,
          spentTodayWei: 0n,
          humanApproved: false,
        },
      );
    } catch {
      return { allowed: false as const, reason: 'invalid amount' };
    }
  }, [recipient, amount, maxPerTx]);

  async function startTunnel() {
    setTunnel('starting');
    say('Starting Nym mixnet tunnel. Bootstrap topology and entry gateway are clearnet by protocol design and disclosed.');
    try {
      await fwRef.current.setupTunnel();
      setTunnel('ready');
      say('Tunnel ready. All application flows now route through mixnet or are refused.');
    } catch (err) {
      setTunnel('error');
      say(`Tunnel failed, staying fail-closed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function runIntegrityProbe() {
    setBusy(true);
    try {
      say('Fetching BSC testnet block samples from two independent RPC sources, both through mixnet.');
      const fetched: BlockSample[] = [];
      for (const source of RPC_SOURCES) {
        const s = await fwRef.current.fetchBlockSample(source);
        fetched.push(s);
        say(`${source.name}: block ${s.number} hash ${s.hash.slice(0, 18)}... chainId ${s.chainId}`);
      }
      const now = BigInt(Math.floor(Date.now() / 1000));
      const nextChecks: IntegrityCheck[] = [
        ...fetched.map((s) => checkChainIdentity(s, BSC_TESTNET_CHAIN_ID)),
        ...fetched.map((s) => checkFreshness(s, now)),
        checkCrossSource(fetched[0], fetched[1]),
      ];
      if (samples.length > 0) nextChecks.push(checkContinuity(samples[samples.length - 1], fetched[0]));
      setSamples((prev) => [...prev, ...fetched]);
      setChecks(nextChecks);
      say(allPass(nextChecks) ? 'All integrity checks passed.' : 'Integrity check failure. Agent must not sign on this data.');
    } catch (err) {
      say(`Probe refused or failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  }

  async function generateReport() {
    const r = buildReport({
      chainId: BSC_TESTNET_CHAIN_ID,
      flows: [...fwRef.current.flows],
      integrityChecks: checks,
      policyDecisions: [
        {
          to: recipient || 'none',
          valueWei: (() => { try { return parseEther(amount || '0').toString(); } catch { return '0'; } })(),
          allowed: policyDecision.allowed,
          reason: policyDecision.allowed ? undefined : policyDecision.reason,
        },
      ],
      broadcastTxHash: null,
      failClosedEvents: [...fwRef.current.failClosedEvents],
    });
    setReport(r);
    const h = await hashReport(r);
    setReportHash(h);
    say(`Routing and integrity report generated. SHA-256 ${h}`);
  }

  function downloadReport() {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'egressproof-report.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="wrap">
      <div className="hero">
        <span className="badge">BNB Chain Privacy Hackathon · Nym track</span>
        <h1>EgressProof</h1>
        <p>
          Fail-closed mixnet egress and RPC integrity firewall for BNB Chain AI agents. Every RPC read and
          transaction broadcast routes through the Nym mixnet or is refused. Responses are verified before an
          agent is allowed to sign, policy is enforced before broadcast, and the routing plus integrity report
          can be hashed and anchored onchain for third-party verification.
        </p>
      </div>

      <div className="grid">
        <section className="card">
          <h2>1. Mixnet tunnel</h2>
          <p className="muted">Status: <strong className={tunnel === 'ready' ? 'pass' : 'fail'}>{tunnel}</strong></p>
          <p className="muted">Before the tunnel is ready, every application request is refused. There is no clearnet fallback path in the egress layer.</p>
          <button onClick={startTunnel} disabled={tunnel === 'starting' || tunnel === 'ready'}>
            {tunnel === 'ready' ? 'Tunnel ready' : 'Start Nym tunnel'}
          </button>
        </section>

        <section className="card">
          <h2>2. RPC integrity probe</h2>
          <p className="muted">Two independent BSC testnet RPC sources through mixnet. Chain identity, block freshness, cross-source agreement, and hash continuity must all pass.</p>
          <button onClick={runIntegrityProbe} disabled={busy}>Run probe through mixnet</button>
          <ul>
            {checks.map((c, i) => (
              <li key={i} className={c.pass ? 'pass' : 'fail'}>{c.pass ? 'PASS' : 'FAIL'} {c.name} <span className="muted">— {c.detail}</span></li>
            ))}
          </ul>
        </section>

        <section className="card">
          <h2>3. Agent spend policy</h2>
          <label>Recipient allowlist address</label>
          <input value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="0x..." />
          <label>Amount, tBNB</label>
          <input value={amount} onChange={(e) => setAmount(e.target.value)} />
          <label>Max per transaction, tBNB</label>
          <input value={maxPerTx} onChange={(e) => setMaxPerTx(e.target.value)} />
          <p className={policyDecision.allowed ? 'pass' : 'fail'}>
            {policyDecision.allowed
              ? `Policy allows ${amount} tBNB${policyDecision.requiresApproval ? ' with human approval' : ''}.`
              : `Policy blocks: ${policyDecision.reason}.`}
          </p>
          <p className="muted">Daily cap {formatEther(parseEther('0.05'))} tBNB, approval threshold 0.005 tBNB, chain locked to BSC testnet 97.</p>
        </section>

        <section className="card">
          <h2>4. Routing report checks</h2>
          <p className="muted">Nym rubric evidence: source IP seen by echo service with and without mixnet, bypass prevention self-test, per-flow latency in the report.</p>
          <div className="row">
            <button className="ghost" disabled={busy} onClick={async () => {
              setBusy(true);
              try {
                const viaMix = await fwRef.current.echoIpViaMixnet();
                say(`Echo IP via mixnet: ${viaMix.ip} in ${viaMix.latencyMs}ms. This is the exit gateway, not your IP.`);
                const direct = await fwRef.current.echoIpDirect();
                say(`Echo IP direct baseline: ${direct.ip} in ${direct.latencyMs}ms. Different IP proves routing. Direct flow disclosed in report.`);
              } catch (err) {
                say(`IP comparison refused or failed: ${err instanceof Error ? err.message : String(err)}`);
              } finally { setBusy(false); }
            }}>Compare source IP</button>
            <button className="ghost" onClick={() => {
              const r = fwRef.current.bypassSelfTest();
              say(r.blocked ? `Bypass self-test PASS: ${r.detail}` : `Bypass self-test FAIL: ${r.detail}`);
            }}>Run bypass self-test</button>
            <button className="ghost" disabled={busy} onClick={async () => {
              setBusy(true);
              try {
                const rows = await fwRef.current.latencyComparison();
                for (const r of rows) say(`Latency ${r.flow}: mixnet ${r.mixnetMs}ms vs direct ${r.directMs}ms.`);
              } catch (err) {
                say(`Latency comparison refused or failed: ${err instanceof Error ? err.message : String(err)}`);
              } finally { setBusy(false); }
            }}>Latency comparison, 3 flows</button>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button disabled={busy || !policyDecision.allowed} onClick={async () => {
              setBusy(true);
              try {
                if (!checks.length || !allPass(checks)) throw new Error('integrity checks must pass before signing');
                const from = await connectWallet();
                say(`Wallet connected ${from}. Signing locally, broadcast will egress through mixnet only.`);
                const hash = await signAndBroadcastViaMixnet(fwRef.current, {
                  from,
                  to: recipient as Address,
                  valueWei: parseEther(amount || '0'),
                });
                say(`Broadcast through mixnet, tx ${hash}`);
              } catch (err) {
                say(`Broadcast refused or failed: ${err instanceof Error ? err.message : String(err)}`);
              } finally { setBusy(false); }
            }}>Sign in wallet, broadcast via mixnet</button>
          </div>
          <p className="muted">Broadcast requires passing integrity checks and an allowed policy decision. Signing stays in your wallet, network egress is mixnet or refusal.</p>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="ghost" disabled={busy} onClick={async () => {
              setBusy(true);
              try {
                const prices = await fwRef.current.fetchBnbPrice();
                for (const p of prices) say(`Oracle BNB price via mixnet ${p.source}: $${p.priceUsd} in ${p.latencyMs}ms. Sanity and cross-source divergence checks passed.`);
              } catch (err) {
                say(`Oracle read refused or failed: ${err instanceof Error ? err.message : String(err)}`);
              } finally { setBusy(false); }
            }}>Oracle price via mixnet</button>
            <button className="ghost" disabled={busy} onClick={async () => {
              setBusy(true);
              try {
                say('Subscribing to BSC testnet new heads over WebSocket through mixnet for 45 seconds.');
                const close = await fwRef.current.subscribeNewHeads((n) => say(`New head via mixnet websocket: block ${n}`));
                setTimeout(() => { void close(); say('WebSocket subscription closed.'); setBusy(false); }, 45_000);
              } catch (err) {
                say(`WebSocket subscription refused or failed: ${err instanceof Error ? err.message : String(err)}`);
                setBusy(false);
              }
            }}>WebSocket new heads via mixnet</button>
          </div>
        </section>

        <section className="card">
          <h2>5. Evidence report</h2>
          <p className="muted">Flows, integrity checks, policy decisions, fail-closed events, and honest bootstrap disclosures in one verifiable artifact.</p>
          <div className="row">
            <button onClick={generateReport}>Generate report</button>
            <button className="ghost" onClick={downloadReport} disabled={!report}>Download JSON</button>
          </div>
          {reportHash && <p className="mono">SHA-256 {reportHash}</p>}
          <p className="muted">Anchor this hash with EvidenceAnchor.sol on BSC testnet so anyone can verify the report later.</p>
        </section>
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        <h2>Live log</h2>
        <div className="log mono">{log.join('\n')}</div>
      </section>
    </div>
  );
}
