// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { callerIp } from './callerIp';

const ip = (headers: Record<string, string>) => callerIp(new Request('http://x/', { headers }));

describe('callerIp', () => {
  it("takes the proxy's own entry, whatever the caller sent", () => {
    expect(ip({ 'x-forwarded-for': '203.0.113.9' })).toBe('203.0.113.9');
    expect(ip({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9', 'x-real-ip': '6.6.6.7' })).toBe('203.0.113.9');
    expect(ip({ 'x-forwarded-for': '2001:db8::1' })).toBe('2001:db8::1');
  });
  it('puts anything else in one shared bucket', () => {
    expect(ip({ 'x-real-ip': '6.6.6.7' })).toBe('unknown');
    expect(ip({ 'x-forwarded-for': '203.0.113.9, made-up' })).toBe('unknown');
  });
});
