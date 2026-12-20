import { setupMixTunnel, mixFetch } from '@nymproject/mix-fetch';
const t0 = Date.now();
await setupMixTunnel();
console.log('tunnel setup ms', Date.now() - t0);
for (const url of ['https://bsc-testnet-rpc.publicnode.com','https://data-seed-prebsc-1-s1.bnbchain.org:8545']) {
  const t = Date.now();
  const res = await mixFetch(url, { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_chainId',params:[]}) });
  console.log(url, res.status, await res.text(), 'ms', Date.now()-t);
}
const t = Date.now();
const ip = await mixFetch('https://api.ipify.org?format=json');
console.log('echo ip via mixnet', await ip.text(), 'ms', Date.now()-t);
process.exit(0);
