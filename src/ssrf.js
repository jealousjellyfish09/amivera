/**
 * SSRF guard: classify hosts that must never be reachable by default.
 *
 * Blocked by default: localhost / *.localhost, *.local, *.internal,
 * cloud metadata hostnames, and private / loopback / link-local /
 * reserved IP ranges (IPv4 and IPv6, including IPv4-mapped IPv6).
 * A session may opt in with allow_private:true, AMIVERA_ALLOW_PRIVATE=1,
 * "allowPrivate": true in config, or by naming the exact host in
 * allowed_domains (how local demo/benchmark sites keep working).
 *
 * Honest limit: this classifies the literal hostname/IP in the URL.
 * navigate/open_tab additionally resolve DNS once and block if the
 * name resolves to a private address, but DNS rebinding (TOCTOU
 * between that check and the browser's own resolution) and redirects
 * to public names that resolve private are not fully prevented.
 */

function parseIPv4(host) {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

function isPrivateIPv4([a, b]) {
  return (
    a === 0 || // "this network" 0.0.0.0/8
    a === 10 || // private
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // CGNAT 100.64.0.0/10
    (a === 169 && b === 254) || // link-local incl. cloud metadata 169.254.169.254
    (a === 172 && b >= 16 && b <= 31) || // private
    (a === 192 && b === 0) || // 192.0.0.0/24 + TEST-NET-1 192.0.2.0/24 (b===0 covers first; below too)
    (a === 192 && b === 88) || // 6to4 relay anycast (deprecated)
    (a === 192 && b === 168) || // private
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51) || // TEST-NET-2
    (a === 203 && b === 0) || // TEST-NET-3 203.0.113.0/24
    a >= 240 // reserved + broadcast
  );
}

function expandIPv6(host) {
  let h = host.toLowerCase();
  // IPv4-mapped tail, e.g. ::ffff:127.0.0.1
  const mapped = h.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) {
    const v4 = parseIPv4(mapped[2]);
    if (v4) {
      const hi = ((v4[0] << 8) | v4[1]).toString(16);
      const lo = ((v4[2] << 8) | v4[3]).toString(16);
      h = `${mapped[1]}${hi}:${lo}`;
    }
  }
  const halves = h.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  let groups;
  if (halves.length === 2) {
    const missing = 8 - left.length - right.length;
    if (missing < 0) return null;
    groups = [...left, ...Array(missing).fill('0'), ...right];
  } else {
    groups = left;
  }
  if (groups.length !== 8) return null;
  const nums = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  if (nums.some((n) => Number.isNaN(n))) return null;
  return nums;
}

function isPrivateIPv6(g) {
  const allZero = g.every((n) => n === 0);
  if (allZero) return true; // :: unspecified
  if (g.slice(0, 7).every((n) => n === 0) && g[7] === 1) return true; // ::1 loopback
  // IPv4-mapped ::ffff:a.b.c.d and 6to4-ish embedded private v4 in mapped form
  if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) {
    return isPrivateIPv4([g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff]);
  }
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
  if (g[0] === 0x0100) return true; // 100::/64 discard-only (first group 0x0100)
  return false;
}

/** True if the literal hostname is localhost/private/reserved/metadata. */
export function isPrivateHost(hostname) {
  if (!hostname) return false;
  let host = String(hostname).trim().toLowerCase().replace(/\.$/, '');
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (
    host === 'localhost' || host.endsWith('.localhost') ||
    host.endsWith('.local') || host.endsWith('.internal') ||
    host === 'metadata.google' || host === 'metadata.google.internal' ||
    host === 'instance-data'
  ) return true;
  const v4 = parseIPv4(host);
  if (v4) return isPrivateIPv4(v4);
  if (host.includes(':')) {
    const v6 = expandIPv6(host);
    if (v6) return isPrivateIPv6(v6);
    return true; // unparseable IP-literal: fail closed
  }
  return false;
}

export function privateHostReason(hostname) {
  return `Host ${hostname} is a private/local/metadata address, blocked by default (SSRF guard). ` +
    'Opt in explicitly with allow_private:true in open_session/browse, AMIVERA_ALLOW_PRIVATE=1, ' +
    'or by naming the exact host in allowed_domains.';
}
