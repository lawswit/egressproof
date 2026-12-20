import { createWalletClient, custom, type Address } from 'viem';
import { bscTestnet } from 'viem/chains';
import type { EgressFirewall } from './egress';
import { RPC_SOURCES } from './egress';

interface InjectedProvider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
}

function injected(): InjectedProvider {
  const eth = (globalThis as { ethereum?: InjectedProvider }).ethereum;
  if (!eth) throw new Error('no injected wallet found, install or unlock a browser wallet');
  return eth;
}

export async function connectWallet(): Promise<Address> {
  const accounts = (await injected().request({ method: 'eth_requestAccounts' })) as Address[];
  if (!accounts?.[0]) throw new Error('wallet returned no account');
  return accounts[0];
}

/**
 * Sign a BSC testnet transfer in the user's wallet, then broadcast the raw
 * signed transaction through the Nym mixnet. Signing is local to the wallet,
 * the only network egress for broadcast is mixnet or refusal.
 */
export async function signAndBroadcastViaMixnet(
  fw: EgressFirewall,
  args: { from: Address; to: Address; valueWei: bigint },
): Promise<`0x${string}`> {
  const readClient = fw.clientFor(RPC_SOURCES[0]);
  const [nonce, gasPrice] = await Promise.all([
    readClient.getTransactionCount({ address: args.from }),
    readClient.getGasPrice(),
  ]);
  const wallet = createWalletClient({ chain: bscTestnet, transport: custom(injected() as never) });
  const signed = await wallet.signTransaction({
    account: args.from,
    to: args.to,
    value: args.valueWei,
    nonce,
    gas: 21_000n,
    gasPrice,
    chainId: bscTestnet.id,
  });
  return fw.broadcastRawTransaction(signed);
}
