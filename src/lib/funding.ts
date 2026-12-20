export interface FundingChain {
  name: string;
  chainId: number;
  chainIdHex: string;
  rpc: string;
  explorer: string;
  symbol: string;
}

export const FUNDING_CHAINS: FundingChain[] = [
  {
    name: 'BSC testnet',
    chainId: 97,
    chainIdHex: '0x61',
    rpc: 'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
    explorer: 'https://testnet.bscscan.com',
    symbol: 'tBNB',
  },
  {
    name: 'opBNB testnet',
    chainId: 5611,
    chainIdHex: '0x15eb',
    rpc: 'https://opbnb-testnet-rpc.bnbchain.org',
    explorer: 'https://testnet.opbnbscan.com',
    symbol: 'tBNB',
  },
];

export const FAUCETS = [
  { name: 'BNB Chain official faucet', url: 'https://testnet.bnbchain.org/faucet-smart', note: 'up to 0.3 tBNB per day on BSC testnet, anti-bot check may apply' },
  { name: 'QuickNode faucet', url: 'https://faucet.quicknode.com/binance-smart-chain/bnb-testnet', note: 'BSC testnet drip, listed in BNB Chain docs' },
  { name: 'Chainstack faucet', url: 'https://faucet.chainstack.com/bnb-testnet-faucet', note: 'BSC testnet drip, listed in BNB Chain docs' },
  { name: 'thirdweb opBNB faucet', url: 'https://thirdweb.com/opbnb-testnet', note: 'direct opBNB testnet drip, listed in BNB Chain docs' },
];

export const BRIDGE_URL = 'https://opbnb-testnet-bridge.bnbchain.org/deposit';

export async function addChainToWallet(chain: FundingChain): Promise<void> {
  const eth = (globalThis as { ethereum?: { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum;
  if (!eth) throw new Error('no injected wallet found');
  await eth.request({
    method: 'wallet_addEthereumChain',
    params: [{
      chainId: chain.chainIdHex,
      chainName: chain.name,
      nativeCurrency: { name: chain.symbol, symbol: chain.symbol, decimals: 18 },
      rpcUrls: [chain.rpc],
      blockExplorerUrls: [chain.explorer],
    }],
  });
}

export async function readBalance(chain: FundingChain, address: string): Promise<bigint> {
  const res = await fetch(chain.rpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getBalance', params: [address, 'latest'] }),
  });
  const data = (await res.json()) as { result?: string; error?: { message: string } };
  if (!data.result) throw new Error(data.error?.message ?? 'balance read failed');
  return BigInt(data.result);
}
