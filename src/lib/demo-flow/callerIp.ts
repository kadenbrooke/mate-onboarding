import { isIP } from 'node:net';

/**
 * The caller's address, as the one proxy in front of Mate saw it: the RIGHTMOST
 * X-Forwarded-For entry, the one that proxy wrote itself. Everything to its left,
 * and X-Real-Ip, can come from the caller if Traefik on KVM2 is ever set to trust
 * incoming headers (forwardedHeaders.insecure). Same rule as the AMOS app on that
 * host. A CDN or a second proxy in front would change which entry to use.
 */
export function callerIp(req: Request): string {
  const last = req.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() ?? '';
  return isIP(last) ? last : 'unknown';
}
