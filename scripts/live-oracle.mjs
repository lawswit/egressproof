import { setupMixTunnel, mixFetch } from '@nymproject/mix-fetch';
await setupMixTunnel();
for (const url of ['https://api.coingecko.com/api/v3/simple/price?ids=binancecoin&vs_currencies=usd','https://api.binance.com/api/v3/ticker/price?symbol=BNBUSDT']) {
  const t = Date.now();
  const res = await mixFetch(url);
  console.log(url, res.status, (await res.text()).slice(0,120), 'ms', Date.now()-t);
}
process.exit(0);
