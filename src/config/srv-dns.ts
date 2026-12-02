import dns from 'node:dns';

/**
 * `mongodb+srv://` URIs need an SRV DNS lookup. Some local resolvers (VPN/router/dev-box DNS proxies) refuse SRV
 * queries, which makes the driver fail with `querySrv ECONNREFUSED`. When that happens, switch Node's resolver to
 * public DNS servers (`DNS_FALLBACK_SERVERS`, default Google + Cloudflare) so the connection can still be made.
 */
export const ensureSrvResolution = async (uri: string, servers = '8.8.8.8,1.1.1.1'): Promise<void> => {
  if (!uri.startsWith('mongodb+srv://')) return;
  let host: string;
  try {
    host = new URL(uri).hostname;
  } catch {
    return; // the driver reports the malformed URI itself
  }
  try {
    await dns.promises.resolveSrv(`_mongodb._tcp.${host}`);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOTFOUND' || code === 'ENODATA') return; // a real "no such cluster" - let the driver report it
    const list = servers
      .split(',')
      .map((server) => server.trim())
      .filter(Boolean);
    if (list.length) dns.setServers(list);
  }
};
