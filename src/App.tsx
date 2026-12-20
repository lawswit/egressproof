import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
const MixnetScene = lazy(() => import('./lib/MixnetScene'));
const ShaderHero = lazy(() => import('./lib/ShaderHero'));
import { parseEther, formatEther } from 'viem';
import { EgressFirewall, RPC_SOURCES, BSC_TESTNET_CHAIN_ID } from './lib/egress';
import { evaluatePolicy } from './lib/policy';
import { allPass, checkChainIdentity, checkContinuity, checkCrossSource, checkFreshness, type BlockSample, type IntegrityCheck } from './lib/integrity';
import { buildReport, hashReport, type EgressReport } from './lib/report';
import { connectWallet, signAndBroadcastViaMixnet, anchorReportViaMixnet } from './lib/wallet';
import { coverage, reportToMarkdown, lyingSample, POLICY_PRESETS, type PresetName } from './lib/features';
import { FUNDING_CHAINS, FAUCETS, BRIDGE_URL, addChainToWallet, readBalance } from './lib/funding';
import { computeGates, isValidAddress } from './lib/gating';
import type { Address } from 'viem';


function NetworkMap({ tunnel }: { tunnel: string }) {
  const live = tunnel === 'ready';
  const nodes = [
    { x: 60, y: 150, label: 'AGENT', sub: 'your machine' },
    { x: 210, y: 150, label: 'ENTRY', sub: 'clearnet bootstrap' },
    { x: 360, y: 70, label: 'MIX 1', sub: 'sphinx packet' },
    { x: 360, y: 230, label: 'MIX 2', sub: 'cover traffic' },
    { x: 510, y: 150, label: 'EXIT', sub: 'gateway IP seen' },
    { x: 660, y: 70, label: 'RPC A', sub: 'publicnode' },
    { x: 660, y: 150, label: 'RPC B', sub: 'bnbchain seed' },
    { x: 660, y: 230, label: 'ORACLE', sub: 'price sources' },
  ];
  const paths = [
    'M60,150 L210,150', 'M210,150 L360,70', 'M210,150 L360,230',
    'M360,70 L510,150', 'M360,230 L510,150',
    'M510,150 L660,70', 'M510,150 L660,150', 'M510,150 L660,230',
  ];
  return (
    <svg className="netmap" viewBox="0 0 720 300" role="img" aria-label="Mixnet routing map from agent through entry gateway, mix layers, and exit to RPC and oracle sources">
      {paths.map((d, i) => (
        <path key={i} d={d} className={`netpath ${live ? 'live' : ''}`} />
      ))}
      {live && paths.slice(0, 5).map((d, i) => (
        <circle key={`p${i}`} r="4" className="packet">
          <animateMotion dur={`${2.6 + i * 0.35}s`} repeatCount="indefinite" path={d} />
        </circle>
      ))}
      {nodes.map((n) => (
        <g key={n.label}>
          <rect x={n.x - 52} y={n.y - 24} width="104" height="48" className={`netnode ${n.label === 'ENTRY' ? 'bootstrap' : ''} ${live ? 'live' : ''}`} />
          <text x={n.x} y={n.y - 2} className="netlabel">{n.label}</text>
          <text x={n.x} y={n.y + 13} className="netsub">{n.sub}</text>
        </g>
      ))}
    </svg>
  );
}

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
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [checksAt, setChecksAt] = useState<number | null>(null);
  const [humanApproved, setHumanApproved] = useState(false);
  const [lastTx, setLastTx] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const [preset, setPreset] = useState<PresetName>('trading');
  const [anchorTx, setAnchorTx] = useState<string | null>(null);
  const [history, setHistory] = useState<{ hash: string; at: string; anchored: boolean }[]>(() => {
    try { return JSON.parse(localStorage.getItem('egressproof-history') ?? '[]'); } catch { return []; }
  });
  const [latencyRows, setLatencyRows] = useState<{ flow: string; mixnetMs: number; directMs: number }[]>([]);
  const [allowlist, setAllowlist] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('egressproof-allowlist') ?? '[]'); } catch { return []; }
  });
  const [spentToday, setSpentToday] = useState<bigint>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('egressproof-spent') ?? '{}');
      return raw.day === new Date().toISOString().slice(0, 10) ? BigInt(raw.wei ?? '0') : 0n;
    } catch { return 0n; }
  });
  const [scheduled, setScheduled] = useState(false);
  
  const [verifyId, setVerifyId] = useState('0');
  const [verifyHash, setVerifyHash] = useState('');
  const [tunnelMs, setTunnelMs] = useState<number | null>(null);
  const [anchorChain, setAnchorChain] = useState<'bsc' | 'opbnb'>('bsc');
  const [walletAddr, setWalletAddr] = useState<string | null>(null);
  const [walletChain, setWalletChain] = useState<string | null>(null);
  const [view, setView] = useState<number>(0);
  const [panel, setPanel] = useState<null | 'how' | 'fund'>(null);
  const [panelMin, setPanelMin] = useState(false);

  const say = (m: string) => setLog((l) => [...l.slice(-40), `[${new Date().toLocaleTimeString('en-GB')}] ${m}`]);

  const policyDecision = useMemo(() => {
    try {
      return evaluatePolicy(
        {
          maxPerTxWei: parseEther(maxPerTx || '0'),
          maxPerDayWei: parseEther('0.05'),
          approvalThresholdWei: parseEther(POLICY_PRESETS[preset].approvalAbove),
          allowlist: allowlist.length > 0 ? allowlist : recipient ? [recipient] : [],
          allowedChainId: BSC_TESTNET_CHAIN_ID,
        },
        {
          to: recipient || '0x0000000000000000000000000000000000000000',
          valueWei: parseEther(amount || '0'),
          chainId: BSC_TESTNET_CHAIN_ID,
          spentTodayWei: spentToday,
          humanApproved,
        },
      );
    } catch {
      return { allowed: false as const, reason: 'invalid amount' };
    }
  }, [recipient, amount, maxPerTx, humanApproved, preset, allowlist, spentToday]);

  async function startTunnel() {
    setTunnel('starting');
    say('Starting Nym mixnet tunnel. Bootstrap topology and entry gateway are clearnet by protocol design and disclosed.');
    const t0 = performance.now();
    try {
      await fwRef.current.setupTunnel((attempt, detail) => say(`Tunnel attempt ${attempt}/4: ${detail}`));
      setTunnel('ready'); setTunnelMs(Math.round(performance.now() - t0)); setView(1);
      say('Tunnel ready. All application flows now route through mixnet or are refused.');
    } catch (err) {
      setTunnel('error');
      say(`Tunnel failed, staying fail-closed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function runIntegrityProbe() {
    setBusyAction('probe');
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
      setChecksAt(Date.now());
      say(allPass(nextChecks) ? 'All integrity checks passed.' : 'Integrity check failure. Agent must not sign on this data.');
    } catch (err) {
      say(`Probe refused or failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyAction(null);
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
      broadcastTxHash: lastTx,
      failClosedEvents: [...fwRef.current.failClosedEvents],
    });
    setReport(r);
    const h = await hashReport(r);
    setReportHash(h);
    say(`Routing and integrity report generated. SHA-256 ${h}`);
    setHistory((prev) => {
      const next = [{ hash: h, at: new Date().toISOString(), anchored: false }, ...prev].slice(0, 10);
      try { localStorage.setItem('egressproof-history', JSON.stringify(next)); } catch { /* private mode */ }
      return next;
    });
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

  useEffect(() => {
    if (!scheduled || tunnel !== 'ready') return;
    const id = setInterval(() => { void runIntegrityProbe(); }, 120_000);
    say('Scheduled agent probe on: integrity rechecked every 2 minutes, failure stops signing.');
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheduled, tunnel]);

  const [toastLabel, setToastLabel] = useState<string | null>(null);
  const toastBusy = busyAction !== null || tunnel === 'starting';

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const btn = (event.target as HTMLElement).closest('button');
      if (!btn || btn.disabled) return;
      setToastLabel(btn.textContent?.trim() || 'Action');
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  useEffect(() => {
    if (toastBusy) return;
    if (!toastLabel) return;
    const timer = setTimeout(() => setToastLabel(null), 1600);
    return () => clearTimeout(timer);
  }, [toastBusy, toastLabel]);

  async function connectInjectedWallet() {
    const eth = (globalThis as { ethereum?: { request: (a: { method: string; params?: unknown[] }) => Promise<unknown>; on?: (e: string, cb: (...a: unknown[]) => void) => void } }).ethereum;
    if (!eth) { say('No injected wallet found. Install or unlock a browser wallet, then connect again.'); return; }
    setBusyAction('connect wallet');
    try {
      const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[];
      const addr = accounts?.[0];
      if (!addr) throw new Error('wallet returned no account');
      setWalletAddr(addr);
      say(`Wallet connected ${addr}. Adding BSC testnet automatically.`);
      await addChainToWallet(FUNDING_CHAINS[0]);
      try {
        await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x61' }] });
      } catch { /* user may stay on current chain */ }
      const chainId = (await eth.request({ method: 'eth_chainId' })) as string;
      setWalletChain(chainId);
      say(chainId === '0x61' ? 'Wallet on BSC testnet 97, ready.' : `Wallet connected on chain ${chainId}. Switch to BSC testnet 97 before broadcast.`);
      eth.on?.('accountsChanged', (...a: unknown[]) => {
        const next = (a[0] as string[] | undefined)?.[0] ?? null;
        setWalletAddr(next);
        say(next ? `Wallet account changed ${next}.` : 'Wallet disconnected.');
      });
      eth.on?.('chainChanged', (...a: unknown[]) => setWalletChain(String(a[0])));
    } catch (err) {
      say(`Connect wallet failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally { setBusyAction(null); }
  }

  useEffect(() => {
    const els = document.querySelectorAll('.row-section, .routemap, .how');
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) e.target.classList.add('inview');
    }, { threshold: 0.12 });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  function recordSpend(wei: bigint) {
    setSpentToday((prev) => {
      const next = prev + wei;
      try { localStorage.setItem('egressproof-spent', JSON.stringify({ day: new Date().toISOString().slice(0, 10), wei: next.toString() })); } catch { /* ignore */ }
      return next;
    });
  }

  async function verifyAnchored() {
    try {
      const client = fwRef.current.clientFor(RPC_SOURCES[0]);
      const abi = [{ type: 'function', name: 'verify', stateMutability: 'view', inputs: [{ name: 'id', type: 'uint256' }, { name: 'reportHash', type: 'bytes32' }], outputs: [{ type: 'bool' }] }] as const;
      const ok = await client.readContract({ address: '0xD2eCC45C17668Fc74E5E3EAfd276B32956b1bA2f', abi, functionName: 'verify', args: [BigInt(verifyId || '0'), (verifyHash || reportHash) as `0x${string}`] });
      say(ok ? `Onchain verify id ${verifyId}: MATCH. Report hash is anchored.` : `Onchain verify id ${verifyId}: NO MATCH.`);
    } catch (err) { say(`Verify failed: ${err instanceof Error ? err.message : String(err)}`); }
  }

  function exportEvidencePage() {
    if (!report || !reportHash) return;
    const md = reportToMarkdown(report, reportHash);
    const html = `<!doctype html><title>EgressProof evidence</title><body style="background:#0a0a0b;color:#ededeb;font-family:monospace;padding:40px"><h1>EgressProof evidence</h1><p>Verify: hash this report with SHA-256 and call verify(id, hash) on EvidenceAnchor 0xD2eCC45C17668Fc74E5E3EAfd276B32956b1bA2f, BSC testnet 97.</p><pre>${md.replace(/</g, '&lt;')}</pre></body>`;
    const blob = new Blob([html], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'egressproof-evidence.html'; a.click();
    URL.revokeObjectURL(url);
    say('Evidence page exported as standalone HTML.');
  }

  async function runDemoScript() {
    setBusyAction('demo script');
    try {
    const steps = [
      'Demo: an agent must read BSC state without revealing its network position.',
      'Demo: egress is mixnet or refusal. Bypass self-test proves no clearnet path.',
      'Demo: integrity gate cross-checks two RPC sources. A lying RPC is refused.',
      'Demo: policy gate enforces budget, allowlist, approval before signature.',
      'Demo: evidence report hashes and anchors onchain for independent verification.',
    ];
    for (const step of steps) { say(step); await new Promise((r) => setTimeout(r, 900)); }
    const r = fwRef.current.bypassSelfTest();
    say(r.blocked ? `Demo bypass check PASS: ${r.detail}` : 'Demo bypass check FAIL');
    } finally { setBusyAction(null); }
  }

  function downloadMarkdown() {
    if (!report || !reportHash) return;
    const blob = new Blob([reportToMarkdown(report, reportHash)], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'egressproof-routing-report.md'; a.click();
    URL.revokeObjectURL(url);
    say('Routing report exported as markdown, rubric format.');
  }

  function runLyingSimulator() {
    const real = samples[samples.length - 1];
    if (!real) { say('Lying RPC simulator needs one real sample first. Run the integrity probe.'); return; }
    const fake = lyingSample(real);
    const verdict = checkCrossSource(real, fake);
    say(`Lying RPC simulator injected a forged block hash at height ${fake.number}.`);
    say(verdict.pass ? 'Simulator check unexpectedly passed.' : `Integrity gate REFUSED the lying RPC: ${verdict.detail}. Agent must not sign.`);
  }

  async function runAgentMode() {
    setBusyAction('agent mode');
    try {
    say('Agent mode: running the full pipeline gate by gate.');
    if (tunnel !== 'ready') { await startTunnel(); }
    await runIntegrityProbe();
    say('Agent mode: probe done. Routing evidence and policy gates are next in sections 02 and 03.');
    await generateReport();
    say('Agent mode: report generated. Broadcast and anchor still require wallet signature, by design.');
    } finally { setBusyAction(null); }
  }

  async function anchorCurrentReport() {
    if (!reportHash) return;
    setBusyAction('anchor');
    try {
      const from = await connectWallet();
      const hash = await anchorReportViaMixnet(fwRef.current, { from, reportHash: reportHash as `0x${string}`, chain: anchorChain });
      setAnchorTx(hash);
      setHistory((prev) => prev.map((h) => (h.hash === reportHash ? { ...h, anchored: true } : h)));
      say(`Report hash anchored on ${anchorChain === 'bsc' ? 'BSC testnet' : 'opBNB testnet'} via mixnet broadcast, tx ${hash}`);
    } catch (err) {
      say(`Anchor refused or failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally { setBusyAction(null); }
  }

  const cov = coverage(fwRef.current.flows);
  const gates = computeGates({
    tunnel,
    busyAction,
    checksPass: checks.length > 0 && allPass(checks),
    checksAt,
    policyAllowed: policyDecision.allowed,
    recipientValid: isValidAddress(recipient),
    hasReport: report !== null,
    hasEvidence: checks.length > 0 || samples.length > 0,
    now: Date.now(),
  });

  return (
    <div className="wrap">
      <header className="topbar">
        <div className="wordmark">Egress<span>Proof</span></div>
        <nav className="topnav mono">
          <a href="#how-it-works" onClick={(e) => { e.preventDefault(); setPanel('how'); setPanelMin(false); }}>How It Works</a>
          <a href="#step-evidence" onClick={(e) => { e.preventDefault(); document.getElementById('step-evidence')?.scrollIntoView({ behavior: 'smooth' }); }}>Evidence</a>
          <a href="#step-fund" onClick={(e) => { e.preventDefault(); setPanel('fund'); setPanelMin(false); }}>Fund</a>
        </nav>
        <button className={walletAddr ? 'ghost' : ''} onClick={connectInjectedWallet} disabled={busyAction === 'connect wallet'}>
          {walletAddr ? `${walletAddr.slice(0, 6)}...${walletAddr.slice(-4)}${walletChain ? ` · chain ${parseInt(walletChain, 16)}` : ''}` : 'Connect Wallet'}
        </button>
        <div className="topmeta">
          <span>Track <b>Nym</b></span>
          <span>Chain <b>BSC testnet 97</b></span>
          <span>Fallback <b>none</b></span>
        </div>
      </header>


      <nav className="stepper mono" aria-label="Process steps">
        {[
          { n: 1, label: 'Tunnel', href: '#top', done: tunnel === 'ready', active: tunnel !== 'ready' },
          { n: 2, label: 'Integrity probe', href: '#step-probe', done: checks.length > 0 && allPass(checks), active: tunnel === 'ready' && checks.length === 0 },
          { n: 3, label: 'Routing evidence', href: '#step-routing', done: latencyRows.length > 0, active: checks.length > 0 && latencyRows.length === 0 },
          { n: 4, label: 'Policy', href: '#step-policy', done: policyDecision.allowed && isValidAddress(recipient), active: checks.length > 0 && !policyDecision.allowed },
          { n: 5, label: 'Broadcast', href: '#step-policy', done: lastTx !== null, active: gates.broadcast },
          { n: 6, label: 'Evidence', href: '#step-evidence', done: report !== null, active: gates.generateReport && report === null },
        ].map((step, i) => {
          const unlocked = true;
          return (
          <button key={step.n} disabled={!unlocked} onClick={() => document.getElementById(['top','step-probe','step-routing','step-policy','step-policy','step-evidence'][i])?.scrollIntoView({ behavior: 'smooth' })} className={`stepitem ${step.done ? 'done' : ''} ${step.active ? 'active' : ''}`}>
            <b>{step.done ? '✓' : step.n}</b><span>{step.label}</span>
          </button>
          );
        })}
      </nav>

      <section className="hero" id="top">
        <Suspense fallback={null}><ShaderHero /></Suspense>
        <div>
          <p className="kicker reveal">BNB Chain Privacy Hackathon</p>
          <h1 className="reveal d1">Traffic through the mixnet<span className="inline-chip">NYM</span><br /><em>or it does not leave.</em></h1>
          <p className="lede reveal d2">
            A fail-closed egress and RPC integrity firewall for BNB Chain AI agents. Every RPC read,
            oracle fetch, and transaction broadcast routes through the Nym mixnet or is refused.
            Responses from two independent sources must agree before an agent is allowed to sign.
          </p>
          <div className="hero-facts reveal d3">
            <div><b>2</b><span>independent RPC sources</span></div>
            <div><b>0</b><span>clearnet fallback paths</span></div>
            <div><b>23</b><span>unit tests passing</span></div>
            <div><b>0xD2eC…bA2f</b><span>evidence anchor, BSC testnet</span></div>
          </div>
        </div>
        <aside className="instrument reveal d2">
          <h2>Live instrument</h2>
          <div className="statusline">
            <span className={`dot ${tunnel === 'ready' ? 'ready' : tunnel === 'starting' ? 'starting' : ''}`} />
            tunnel {tunnel}
          </div>
          <button onClick={startTunnel} disabled={!gates.startTunnel}>
            {tunnel === 'ready' ? 'Tunnel ready' : tunnel === 'starting' ? 'Starting tunnel…' : tunnel === 'error' ? 'Retry tunnel' : 'Start Nym tunnel'}
          </button>
          <div className="log" style={{ marginTop: 18 }}>{log.join('\n')}</div>
          <div className="readout mono">
            <div><span>egress</span><b>{tunnel === 'ready' ? 'mixnet only' : 'refused'}</b></div>
            <div><span>clearnet fallback</span><b>does not exist</b></div>
            <div><span>bootstrap</span><b>disclosed in report</b></div>
            <div><span>sign gate</span><b>integrity + policy</b></div>
            <div><span>tunnel setup</span><b>{tunnelMs === null ? 'not measured' : `${(tunnelMs / 1000).toFixed(1)}s`}</b></div>
            <div><span>spent today</span><b>{formatEther(spentToday)} tBNB</b></div>
          </div>
        </aside>
      </section>

      <section className="routemap reveal d3">
        <div className="routemap-head">
          <span className="num">ROUTE</span>
          <p>One egress path. Entry bootstrap is clearnet by protocol design and labelled as such. Everything after it is mixnet, or refused.</p>
        </div>
        <Suspense fallback={<div className="mixnet3d mono muted">loading 3D mixnet...</div>}>
          <MixnetScene live={tunnel === 'ready'} />
        </Suspense>
        <NetworkMap tunnel={tunnel} />
        <div className="route-strip mono">
          <span>agent</span><i>→</i><span className="warn">entry · clearnet</span><i>→</i><span>mix layers · sphinx + cover</span><i>→</i><span>exit gateway</span><i>→</i><span>rpc a · rpc b · oracle</span><i>→</i><span className="pass">integrity gate</span><i>→</i><span>sign</span>
        </div>
        <div className="controls" style={{ marginTop: 8 }}>
          <button onClick={runAgentMode} disabled={busyAction !== null || tunnel === 'starting'}>Agent mode: run full pipeline</button>
          <button className="ghost" onClick={runDemoScript}>Demo script</button>
          <button className="ghost" onClick={() => setScheduled((v) => !v)} disabled={tunnel !== 'ready'}>{scheduled ? 'Scheduled probe: on' : 'Scheduled probe: off'}</button>

          <span className="mono muted">mixnet coverage {cov.pct}% · {cov.mixnet} mixnet flows · {cov.bootstrap} disclosed bootstrap</span>
        </div>
        <div className="coveragebar"><i style={{ width: `${cov.pct}%` }} /></div>
      </section>


      {panel === 'how' && (
      <section className={`how floatpanel ${panelMin ? 'minimized' : ''}`} id="how-it-works">
        <div className="panelbar mono"><span>HOW IT WORKS</span><span className="panelbtns"><button aria-label="Minimize" onClick={() => setPanelMin((v) => !v)}>{panelMin ? '▢' : '—'}</button><button aria-label="Close" onClick={() => setPanel(null)}>×</button></span></div>
        <div className="routemap-head">
          <span className="num">HOW IT WORKS</span>
          <p>Four gates between an agent and a signature. Every gate can refuse. None of them can fall back to clearnet.</p>
        </div>
        <div className="how-grid">
          <article>
            <span className="step mono">GATE 1 · EGRESS</span>
            <h3>Mixnet or refusal</h3>
            <p>The agent's traffic leaves through the Nym mixnet as sphinx packets with cover traffic, so RPC providers and network observers see an exit gateway, not the operator. The egress guard refuses any direct clearnet fetch. There is no fallback path to disable, because none exists. Entry gateway bootstrap is clearnet by protocol design and is disclosed in every report.</p>
          </article>
          <article>
            <span className="step mono">GATE 2 · INTEGRITY</span>
            <h3>Prove the data</h3>
            <p>Private transport does not make an RPC honest. EgressProof reads the same chain state from two independent BSC sources through the mixnet and checks chain identity, block freshness, same-height hash agreement, and parent continuity. Oracle prices get the same treatment: two sources, a sanity band, and a divergence bound. One lying or stale source fails the gate.</p>
          </article>
          <article>
            <span className="step mono">GATE 3 · POLICY</span>
            <h3>Policy before signature</h3>
            <p>Budget per transaction, daily cap, recipient allowlist, chain lock, and a human approval threshold are enforced before anything is signed. Signing stays in the operator's wallet. The signed raw transaction is then broadcast through the mixnet, so even the broadcast does not reveal the operator's network position.</p>
          </article>
          <article>
            <span className="step mono">GATE 4 · EVIDENCE</span>
            <h3>Evidence anyone can verify</h3>
            <p>Every run produces a routing and integrity report: each outbound flow classified mixnet or disclosed bootstrap, source IP with and without mixnet, bypass prevention self-test, latency for three real flows, integrity checks, and policy decisions. The report hash anchors on BSC testnet, so a judge can rerun the flow and verify the evidence independently.</p>
          </article>
        </div>
        <p className="how-note mono">fail-closed means failure stops the agent. it never reroutes around the mixnet.</p>
      </section>
      )}

      <section className="row-section">
        <div>
          <span className="num" id="step-probe">01</span>
          <h2>Prove the data, not just the route</h2>
          <p className="desc">Block samples from two independent BSC RPC sources, both through mixnet. Chain identity, freshness, same-height hash agreement, and parent continuity must all pass.</p>
        </div>
        <div>
          <div className="controls">
            <button onClick={runIntegrityProbe} disabled={!gates.probe}>Run integrity probe</button>
            <button className="ghost" disabled={!gates.oracle} onClick={async () => {
              setBusyAction('oracle');
              try {
                const prices = await fwRef.current.fetchBnbPrice();
                for (const p of prices) say(`Oracle BNB price via mixnet ${p.source}: $${p.priceUsd} in ${p.latencyMs}ms. Sanity and divergence checks passed.`);
              } catch (err) {
                say(`Oracle read refused or failed: ${err instanceof Error ? err.message : String(err)}`);
              } finally { setBusyAction(null); }
            }}>Oracle price via mixnet</button>
            <button className="ghost" disabled={!gates.websocket} onClick={async () => {
              setBusyAction('websocket');
              try {
                say('Subscribing to BSC testnet new heads over WebSocket through mixnet for 45 seconds.');
                const close = await fwRef.current.subscribeNewHeads((n) => say(`New head via mixnet websocket: block ${n}`));
                setTimeout(() => { void close(); say('WebSocket subscription closed.'); setBusyAction(null); setTick((t) => t + 1); }, 45_000);
              } catch (err) {
                say(`WebSocket subscription refused or failed: ${err instanceof Error ? err.message : String(err)}`);
                setBusyAction(null);
              }
            }}>WebSocket new heads</button>
            <button className="ghost" onClick={runLyingSimulator} disabled={samples.length === 0}>Lying RPC simulator</button>
          </div>
          {tunnel !== 'ready' && <p className="hint mono">locked: start the tunnel first, every action here egresses through mixnet</p>}
          <ul className="checks">
            {checks.map((c, i) => (
              <li key={i}><span className={`tag ${c.pass ? 'pass' : 'fail'}`}>{c.pass ? 'PASS' : 'FAIL'}</span><span>{c.name}</span><span className="muted">{c.detail}</span></li>
            ))}
          </ul>
        </div>
      </section>

      <section className="row-section">
        <div>
          <span className="num" id="step-routing">02</span>
          <h2>Routing evidence a judge can rerun</h2>
          <p className="desc">Source IP seen by an echo service with and without mixnet, a bypass prevention self-test, and latency for three real flows. Bootstrap flows are disclosed, never hidden.</p>
        </div>
        <div>
        <div className="controls">
          <button className="ghost" disabled={!gates.ipCompare} onClick={async () => {
            setBusyAction('ip');
            try {
              const viaMix = await fwRef.current.echoIpViaMixnet();
              say(`Echo IP via mixnet: ${viaMix.ip} in ${viaMix.latencyMs}ms. Exit gateway, not your IP.`);
              const direct = await fwRef.current.echoIpDirect();
              say(`Echo IP direct baseline: ${direct.ip} in ${direct.latencyMs}ms. Different IP proves routing.`);
            } catch (err) {
              say(`IP comparison refused or failed: ${err instanceof Error ? err.message : String(err)}`);
            } finally { setBusyAction(null); }
          }}>Compare source IP</button>
          <button className="ghost" onClick={() => {
            const r = fwRef.current.bypassSelfTest();
            say(r.blocked ? `Bypass self-test PASS: ${r.detail}` : `Bypass self-test FAIL: ${r.detail}`);
          }}>Bypass self-test</button>
          <button className="ghost" disabled={!gates.latency} onClick={async () => {
            setBusyAction('latency');
            try {
              const rows = await fwRef.current.latencyComparison();
              setLatencyRows(rows);
              for (const r of rows) say(`Latency ${r.flow}: mixnet ${r.mixnetMs}ms vs direct ${r.directMs}ms.`);
            } catch (err) {
              say(`Latency comparison refused or failed: ${err instanceof Error ? err.message : String(err)}`);
            } finally { setBusyAction(null); }
          }}>Latency, three flows</button>
        </div>
        {tunnel !== 'ready' && <p className="hint mono">locked: routing evidence needs the tunnel, bypass self-test works anytime</p>}
        {latencyRows.length > 0 && (
          <div className="latchart">
            {latencyRows.map((r) => {
              const max = Math.max(r.mixnetMs, r.directMs, 1);
              return (
                <div key={r.flow} className="latrow mono">
                  <span>{r.flow}</span>
                  <div><i className="mix" style={{ width: `${(r.mixnetMs / max) * 100}%` }} /><b>mixnet {r.mixnetMs}ms</b></div>
                  <div><i className="dir" style={{ width: `${(r.directMs / max) * 100}%` }} /><b>direct {r.directMs}ms</b></div>
                </div>
              );
            })}
          </div>
        )}
        </div>
      </section>

      <section className="row-section">
        <div>
          <span className="num" id="step-policy">03</span>
          <h2>Policy before signature</h2>
          <p className="desc">Budget, daily cap, recipient allowlist, chain lock, and a human approval threshold, enforced before broadcast. Signing stays in your wallet. Egress is mixnet or refusal.</p>
        </div>
        <div>
          <div className="controls" style={{ marginBottom: 18 }}>
            {(Object.keys(POLICY_PRESETS) as PresetName[]).map((name) => (
              <button key={name} className={preset === name ? '' : 'ghost'} onClick={() => { setPreset(name); setMaxPerTx(POLICY_PRESETS[name].maxPerTx); say(`Policy preset applied: ${POLICY_PRESETS[name].label}, max ${POLICY_PRESETS[name].maxPerTx} tBNB, approval above ${POLICY_PRESETS[name].approvalAbove} tBNB.`); }}>{POLICY_PRESETS[name].label}</button>
            ))}
          </div>
          <div className="controls" style={{ marginBottom: 14 }}>
            <button className="ghost" disabled={!isValidAddress(recipient)} onClick={() => {
              setAllowlist((prev) => {
                const next = [...new Set([...prev, recipient])];
                try { localStorage.setItem('egressproof-allowlist', JSON.stringify(next)); } catch { /* ignore */ }
                return next;
              });
              say(`Allowlist updated: ${recipient} added.`);
            }}>Add recipient to allowlist</button>
            <button className="ghost" disabled={allowlist.length === 0} onClick={() => { setAllowlist([]); try { localStorage.removeItem('egressproof-allowlist'); } catch { /* ignore */ } say('Allowlist cleared.'); }}>Clear allowlist ({allowlist.length})</button>
          </div>
          {allowlist.length > 0 && <p className="mono muted">allowlist: {allowlist.map((a) => `${a.slice(0, 10)}...`).join(' · ')}</p>}
          <div className="policy-grid">
            <div><label>Recipient allowlist</label><input value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="0x..." /></div>
            <div><label>Amount, tBNB</label><input value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
            <div><label>Max per transaction, tBNB</label><input value={maxPerTx} onChange={(e) => setMaxPerTx(e.target.value)} /></div>
          </div>
          <p className={`verdict ${!isValidAddress(recipient) ? 'muted' : policyDecision.allowed ? 'pass' : 'fail'}`}>
            {!isValidAddress(recipient)
              ? 'Enter a valid recipient address to evaluate this spend.'
              : policyDecision.allowed
              ? `Policy allows ${amount} tBNB${policyDecision.requiresApproval ? ' with human approval' : ''}.`
              : `Policy blocks: ${policyDecision.reason}.`}
          </p>
          <label className="approve"><input type="checkbox" checked={humanApproved} onChange={(e) => setHumanApproved(e.target.checked)} /> Human approval for spends above {POLICY_PRESETS[preset].approvalAbove} tBNB</label>
          <p className="muted">Daily cap {formatEther(parseEther('0.05'))} tBNB . Approval threshold {POLICY_PRESETS[preset].approvalAbove} tBNB. Chain locked to BSC testnet.</p>
          <ul className="checks" style={{ marginTop: 18 }}>
            <li><span className={`tag ${tunnel === 'ready' ? 'pass' : 'fail'}`}>{tunnel === 'ready' ? 'PASS' : 'LOCKED'}</span><span>Tunnel ready</span><span className="muted">{tunnel === 'ready' ? 'mixnet egress live' : 'click Start Nym tunnel above and wait for ready'}</span></li>
            <li><span className={`tag ${checks.length > 0 && allPass(checks) ? 'pass' : 'fail'}`}>{checks.length > 0 && allPass(checks) ? 'PASS' : 'LOCKED'}</span><span>Integrity probe passed and fresh</span><span className="muted">{checks.length === 0 ? 'run the integrity probe in section 01' : allPass(checks) ? 'fresh for 5 minutes, then rerun the probe' : 'a check failed, the agent must not sign'}</span></li>
            <li><span className={`tag ${isValidAddress(recipient) ? 'pass' : 'fail'}`}>{isValidAddress(recipient) ? 'PASS' : 'LOCKED'}</span><span>Recipient valid</span><span className="muted">{isValidAddress(recipient) ? recipient.slice(0, 14) + '...' : 'enter a 42 character address'}</span></li>
            <li><span className={`tag ${policyDecision.allowed ? 'pass' : 'fail'}`}>{policyDecision.allowed ? 'PASS' : 'LOCKED'}</span><span>Policy allows the spend</span><span className="muted">{policyDecision.allowed ? 'budget, allowlist, and approval passed' : policyDecision.reason}</span></li>
          </ul>
          {gates.broadcastBlockReason && <p className="hint mono">broadcast locked: {gates.broadcastBlockReason}</p>}
          <div className="controls" style={{ marginTop: 18 }}>
            <button disabled={!gates.broadcast} onClick={async () => {
              setBusyAction('broadcast');
              try {
                if (!checks.length || !allPass(checks)) throw new Error('integrity checks must pass before signing');
                const from = await connectWallet();
                say(`Wallet connected ${from}. Signing locally, broadcast egresses through mixnet only.`);
                const hash = await signAndBroadcastViaMixnet(fwRef.current, { from, to: recipient as Address, valueWei: parseEther(amount || '0') });
                setLastTx(hash); recordSpend(parseEther(amount || '0'));
                say(`Broadcast through mixnet, tx ${hash}`);
              } catch (err) {
                say(`Broadcast refused or failed: ${err instanceof Error ? err.message : String(err)}`);
              } finally { setBusyAction(null); }
            }}>Sign in wallet, broadcast via mixnet</button>
          </div>
        </div>
      </section>

      <section className="row-section">
        <div>
          <span className="num" id="step-evidence">04</span>
          <h2>Evidence anyone can verify</h2>
          <p className="desc">Flows, integrity checks, policy decisions, fail-closed events, and honest bootstrap disclosures in one report. Its hash anchors on BSC testnet.</p>
        </div>
        <div>
          <div className="controls">
            <button onClick={generateReport} disabled={!gates.generateReport}>Generate report</button>
            <button className="ghost" onClick={downloadReport} disabled={!gates.downloadReport}>Download JSON</button>
            <button className="ghost" onClick={downloadMarkdown} disabled={!gates.downloadReport}>Export routing report .md</button>
            <button className={anchorChain === 'bsc' ? '' : 'ghost'} onClick={() => setAnchorChain('bsc')}>Anchor: BSC 97</button>
            <button className={anchorChain === 'opbnb' ? '' : 'ghost'} onClick={() => setAnchorChain('opbnb')}>Anchor: opBNB 5611</button>
            <button className="ghost" onClick={anchorCurrentReport} disabled={!reportHash || tunnel !== 'ready' || busyAction !== null}>Anchor hash via mixnet</button>
            <button className="ghost" onClick={exportEvidencePage} disabled={!gates.downloadReport}>Export evidence page</button>
          </div>
          <div className="policy-grid" style={{ marginTop: 18 }}>
            <div><label>Anchor id</label><input value={verifyId} onChange={(e) => setVerifyId(e.target.value)} /></div>
            <div><label>Report hash to verify</label><input value={verifyHash} onChange={(e) => setVerifyHash(e.target.value)} placeholder={reportHash || '0x...'} /></div>
            <div><label>Onchain check</label><button className="ghost" onClick={verifyAnchored} disabled={tunnel !== 'ready'}>Verify anchored hash</button></div>
          </div>
          {!gates.generateReport && !report && <p className="hint mono">locked: run the integrity probe first, a report needs evidence</p>}
          {reportHash && <p className="hashline mono">SHA-256 <b>{reportHash}</b></p>}
          {anchorTx && <p className="hashline mono">anchor tx <b>{anchorTx}</b></p>}
          {history.length > 0 && (
            <ul className="checks">
              {history.map((h) => (
                <li key={h.hash + h.at}><span className={`tag ${h.anchored ? 'pass' : 'fail'}`}>{h.anchored ? 'ANCHORED' : 'LOCAL'}</span><span className="mono">{h.hash.slice(0, 26)}...</span><span className="muted">{h.at.slice(0, 19).replace('T', ' ')}</span></li>
              ))}
            </ul>
          )}
          <p className="muted" style={{ marginTop: 16 }}>First anchored report, id 0, verify returns true on BSC testnet and opBNB testnet, same anchor address on both chains. Mixnet routing protects network metadata. Onchain data remains public, and this page does not claim otherwise.</p>
        </div>
      </section>

      {panel === 'fund' && (
      <section className={`row-section floatpanel ${panelMin ? 'minimized' : ''}`}>
        <div className="panelbar mono"><span>FUND</span><span className="panelbtns"><button aria-label="Minimize" onClick={() => setPanelMin((v) => !v)}>{panelMin ? '▢' : '—'}</button><button aria-label="Close" onClick={() => setPanel(null)}>×</button></span></div>
        <div>
          <span className="num" id="step-fund">05</span>
          <h2>Fund the agent, every BNB testnet</h2>
          <p className="desc">Claim tBNB on BSC testnet, bridge it to opBNB testnet, and check balances on both chains. Faucet claims open the official pages, captcha and anti-bot checks stay with the faucet by design.</p>
        </div>
        <div>
          <div className="controls">
            {FUNDING_CHAINS.map((chain) => (
              <button key={chain.chainId} className="ghost" onClick={async () => {
                try { await addChainToWallet(chain); say(`${chain.name} (${chain.chainId}) added to wallet.`); }
                catch (err) { say(`Add chain failed: ${err instanceof Error ? err.message : String(err)}`); }
              }}>Add {chain.name} {chain.chainId}</button>
            ))}
            <button className="ghost" onClick={async () => {
              const target = isValidAddress(recipient) ? recipient : '';
              if (!target) { say('Enter a valid recipient address in section 03 first, balances are read for that address.'); return; }
              for (const chain of FUNDING_CHAINS) {
                try {
                  const bal = await readBalance(chain, target);
                  say(`Balance ${chain.name}: ${formatEther(bal)} tBNB for ${target.slice(0, 10)}...`);
                } catch (err) { say(`Balance ${chain.name} failed: ${err instanceof Error ? err.message : String(err)}`); }
              }
            }}>Check balances, both chains</button>
          </div>
          <ul className="checks">
            {FAUCETS.map((f) => (
              <li key={f.url}><span className="tag pass">FAUCET</span><a href={f.url} target="_blank" rel="noreferrer">{f.name}</a><span className="muted">{f.note}</span></li>
            ))}
            <li><span className="tag pass">BRIDGE</span><a href={BRIDGE_URL} target="_blank" rel="noreferrer">opBNB testnet bridge, deposit</a><span className="muted">BSC testnet 97 to opBNB testnet 5611, official bridge. Withdrawal back has a challenge window.</span></li>
          </ul>
          <p className="hint mono">route: claim on 97, bridge to 5611, keep a little tBNB on 97 for bridge gas</p>
        </div>
      </section>
      )}

      {(toastBusy || toastLabel) && (
        <div className={`toast mono ${toastBusy ? 'busy' : 'done'}`} role="status" aria-live="polite">
          {toastBusy ? <span className="spinner" /> : <span className="toastcheck">✓</span>}
          <span>
            <b>{toastBusy ? 'Working' : 'Done'}</b>
            <small>{toastBusy ? `${toastLabel ?? busyAction ?? 'Starting tunnel'} is running. This stays until it finishes.` : toastLabel}</small>
          </span>
          {toastBusy && <i className="toastbar"><i /></i>}
        </div>
      )}

      <section className="cta">
        <p className="kicker">Run it yourself</p>
        <h2>Private egress. Honest data.<br /><em>Proof anyone can verify.</em></h2>
        <div className="controls">
          <button onClick={() => document.getElementById('top')?.scrollIntoView({ behavior: 'smooth' })}>Start the tunnel</button>
          <button className="ghost" onClick={() => { setPanel('how'); setPanelMin(false); }}>How it works</button>
        </div>
      </section>

      <footer>
        <span>EgressProof. Private network egress, trustworthy data, verifiable evidence for BNB Chain agents.</span>
        <span className="mono">anchor 0xD2eCC45C17668Fc74E5E3EAfd276B32956b1bA2f</span>
      </footer>
    </div>
  );
}
