/**
 * Tiwlo SafeGuard — Router & Gateway Firewall Enforcement Scripts
 *
 * Generates copy-paste-ready MikroTik RouterOS, OpenWrt (nftables/fw4), and
 * Linux iptables/ip6tables rules to prevent LAN clients from bypassing SafeGuard
 * via hard-coded port 53 DNS, external port 853 DoT, public DoH resolvers, or
 * direct VPN tunnel ports.
 */

import { isIPv4, isIPv6 } from 'node:net';
import { PLATFORM_CONFIG } from '../config/platformConfig.js';

export const COMPETING_DOH_IPS_V4 = Object.freeze([
  '1.1.1.1',
  '1.0.0.1',
  '8.8.8.8',
  '8.8.4.4',
  '9.9.9.9',
  '149.112.112.112',
  '94.140.14.14',
  '94.140.15.15',
  '208.67.222.222',
  '208.67.220.220'
]);

export const COMPETING_DOH_IPS_V6 = Object.freeze([
  '2606:4700:4700::1111',
  '2606:4700:4700::1001',
  '2001:4860:4860::8888',
  '2001:4860:4860::8844',
  '2620:fe::fe',
  '2620:fe::9',
  '2a10:50c0::ad1:ff',
  '2a10:50c0::ad2:ff',
  '2620:119:35::35',
  '2620:119:53::53'
]);

export const VPN_TUNNEL_PORTS = Object.freeze([
  Object.freeze({ name: 'WireGuard', protocol: 'udp', ports: '51820' }),
  Object.freeze({ name: 'OpenVPN', protocol: 'udp', ports: '1194' }),
  Object.freeze({ name: 'OpenVPN-TCP', protocol: 'tcp', ports: '1194' }),
  Object.freeze({ name: 'IPSec-IKEv2', protocol: 'udp', ports: '500,4500' }),
  Object.freeze({ name: 'L2TP', protocol: 'udp', ports: '1701' }),
  Object.freeze({ name: 'PPTP', protocol: 'tcp', ports: '1723' })
]);

function sanitizeInputs({ ipv4, ipv6, safeHost } = {}) {
  const rawIpv4 = String(ipv4 ?? PLATFORM_CONFIG.serverIpv4 ?? '').trim();
  const resolvedIpv4 = rawIpv4 || '192.0.2.53';
  if (!isIPv4(resolvedIpv4)) {
    throw new TypeError(`Invalid SafeGuard IPv4 address: ${resolvedIpv4}`);
  }

  const rawIpv6 = String(ipv6 ?? PLATFORM_CONFIG.serverIpv6 ?? '').trim();
  if (rawIpv6 && !isIPv6(rawIpv6)) {
    throw new TypeError(`Invalid SafeGuard IPv6 address: ${rawIpv6}`);
  }

  const defaultSafeHost = `safe.${PLATFORM_CONFIG.primaryDomain || 'tiwlo.com'}`;
  const resolvedSafeHost = String(safeHost || defaultSafeHost).trim().toLowerCase().replace(/\.+$/, '');
  if (!/^[a-z0-9.-]{1,253}$/.test(resolvedSafeHost) || !resolvedSafeHost.includes('.')) {
    throw new TypeError(`Invalid SafeGuard hostname: ${resolvedSafeHost}`);
  }

  return {
    ipv4: resolvedIpv4,
    ipv6: rawIpv6,
    safeHost: resolvedSafeHost
  };
}

function buildMikrotikScript({ ipv4, ipv6, safeHost }) {
  const lines = [
    `# ============================================================================`,
    `# Tiwlo SafeGuard — MikroTik RouterOS Enforcement Script`,
    `# SafeGuard DNS Host: ${safeHost} (${ipv4}${ipv6 ? ` / ${ipv6}` : ''})`,
    `# ============================================================================`,
    ``,
    `# 1. Allow-list SafeGuard endpoint for DoT (Port 853) & DoH (Port 443)`,
    `/ip firewall address-list remove [find list="tiwlo-safeguard-allow"]`,
    `/ip firewall address-list add list=tiwlo-safeguard-allow address=${ipv4} comment="Tiwlo SafeGuard IPv4"`,
    `/ip firewall address-list add list=tiwlo-safeguard-allow address=${safeHost} comment="Tiwlo SafeGuard Host"`,
    ``,
    `# 2. Competing Public DoH Resolver IP Blocklist`,
    `/ip firewall address-list remove [find list="tiwlo-public-doh"]`,
    ...COMPETING_DOH_IPS_V4.map(
      (ip) => `/ip firewall address-list add list=tiwlo-public-doh address=${ip} comment="Public DoH Resolver"`
    ),
    ``,
    `# 3. Force all LAN Port 53 DNS (UDP + TCP) to SafeGuard (${ipv4}:53)`,
    `/ip firewall nat add chain=dstnat protocol=udp dst-port=53 dst-address=!${ipv4} src-address=!${ipv4} action=dst-nat to-addresses=${ipv4} to-ports=53 comment="SafeGuard Force DNS UDP"`,
    `/ip firewall nat add chain=dstnat protocol=tcp dst-port=53 dst-address=!${ipv4} src-address=!${ipv4} action=dst-nat to-addresses=${ipv4} to-ports=53 comment="SafeGuard Force DNS TCP"`,
    ``,
    `# 4. Block external Port 853 DoT except to ${safeHost} / ${ipv4}`,
    `/ip firewall filter add chain=forward protocol=tcp dst-port=853 dst-address-list=!tiwlo-safeguard-allow action=drop comment="SafeGuard Block External DoT TCP 853"`,
    `/ip firewall filter add chain=forward protocol=udp dst-port=853 dst-address-list=!tiwlo-safeguard-allow action=drop comment="SafeGuard Block External DoT UDP 853"`,
    ``,
    `# 5. Block competing Public DoH Resolvers on Ports 443 & 853`,
    `/ip firewall filter add chain=forward protocol=tcp dst-port=443,853 dst-address-list=tiwlo-public-doh action=drop comment="SafeGuard Block Public DoH TCP"`,
    `/ip firewall filter add chain=forward protocol=udp dst-port=443,853 dst-address-list=tiwlo-public-doh action=drop comment="SafeGuard Block Public DoH/HTTP3 UDP"`,
    ``,
    `# 6. Anti-VPN Enforcement — Drop Direct VPN Tunnel Ports`,
    `/ip firewall filter add chain=forward protocol=udp dst-port=51820 action=drop comment="SafeGuard Drop WireGuard VPN (51820)"`,
    `/ip firewall filter add chain=forward protocol=udp dst-port=1194 action=drop comment="SafeGuard Drop OpenVPN UDP (1194)"`,
    `/ip firewall filter add chain=forward protocol=tcp dst-port=1194 action=drop comment="SafeGuard Drop OpenVPN TCP (1194)"`,
    `/ip firewall filter add chain=forward protocol=udp dst-port=500,4500 action=drop comment="SafeGuard Drop IPSec/IKEv2 (500,4500)"`,
    `/ip firewall filter add chain=forward protocol=udp dst-port=1701 action=drop comment="SafeGuard Drop L2TP (1701)"`,
    `/ip firewall filter add chain=forward protocol=tcp dst-port=1723 action=drop comment="SafeGuard Drop PPTP (1723)"`
  ];

  if (ipv6) {
    lines.push(
      ``,
      `# 7. IPv6 DoT / DoH / VPN Enforcement`,
      `/ipv6 firewall address-list remove [find list="tiwlo-safeguard-allow-v6"]`,
      `/ipv6 firewall address-list add list=tiwlo-safeguard-allow-v6 address=${ipv6} comment="Tiwlo SafeGuard IPv6"`,
      `/ipv6 firewall address-list remove [find list="tiwlo-public-doh-v6"]`,
      ...COMPETING_DOH_IPS_V6.map(
        (ip) => `/ipv6 firewall address-list add list=tiwlo-public-doh-v6 address=${ip} comment="Public DoH IPv6"`
      ),
      `/ipv6 firewall filter add chain=forward protocol=udp dst-port=53 dst-address-list=!tiwlo-safeguard-allow-v6 action=drop comment="SafeGuard Block External IPv6 DNS"`,
      `/ipv6 firewall filter add chain=forward protocol=tcp dst-port=53 dst-address-list=!tiwlo-safeguard-allow-v6 action=drop comment="SafeGuard Block External IPv6 DNS TCP"`,
      `/ipv6 firewall filter add chain=forward protocol=tcp dst-port=853 dst-address-list=!tiwlo-safeguard-allow-v6 action=drop comment="SafeGuard Block External IPv6 DoT"`,
      `/ipv6 firewall filter add chain=forward protocol=tcp dst-port=443,853 dst-address-list=tiwlo-public-doh-v6 action=drop comment="SafeGuard Block Public DoH IPv6"`,
      `/ipv6 firewall filter add chain=forward protocol=udp dst-port=51820,1194,500,4500,1701 action=drop comment="SafeGuard Drop VPN IPv6 UDP"`,
      `/ipv6 firewall filter add chain=forward protocol=tcp dst-port=1194,1723 action=drop comment="SafeGuard Drop VPN IPv6 TCP"`
    );
  }

  return lines.join('\n');
}

function buildOpenWrtScript({ ipv4, ipv6, safeHost }) {
  const dohV4Set = COMPETING_DOH_IPS_V4.join(', ');
  const dohV6Set = COMPETING_DOH_IPS_V6.join(', ');
  const lines = [
    `#!/bin/sh`,
    `# ============================================================================`,
    `# Tiwlo SafeGuard — OpenWrt (fw4 / nftables + UCI) Enforcement Script`,
    `# SafeGuard DNS Host: ${safeHost} (${ipv4}${ipv6 ? ` / ${ipv6}` : ''})`,
    `# ============================================================================`,
    `set -eu`,
    ``,
    `# 1. Force all LAN DNS (Port 53 UDP/TCP) via UCI DNAT to ${ipv4}:53`,
    `uci -q delete firewall.tiwlo_safeguard_dns || true`,
    `uci set firewall.tiwlo_safeguard_dns=redirect`,
    `uci set firewall.tiwlo_safeguard_dns.name='Tiwlo-SafeGuard-Force-DNS'`,
    `uci set firewall.tiwlo_safeguard_dns.src='lan'`,
    `uci set firewall.tiwlo_safeguard_dns.src_dip='!${ipv4}'`,
    `uci set firewall.tiwlo_safeguard_dns.proto='tcp udp'`,
    `uci set firewall.tiwlo_safeguard_dns.src_dport='53'`,
    `uci set firewall.tiwlo_safeguard_dns.dest_ip='${ipv4}'`,
    `uci set firewall.tiwlo_safeguard_dns.dest_port='53'`,
    `uci set firewall.tiwlo_safeguard_dns.target='DNAT'`,
    `uci commit firewall`,
    ``,
    `# 2. Install nftables ruleset blocking external DoT (853), public DoH IPs, and VPN tunnels`,
    `mkdir -p /etc/nftables.d`,
    `cat <<'EOF' > /etc/nftables.d/90-tiwlo-safeguard.nft`,
    `# SafeGuard DoT / Public DoH / Anti-VPN Rules (${safeHost})`,
    `set tiwlo_public_doh_v4 {`,
    `  type ipv4_addr`,
    `  elements = { ${dohV4Set} }`,
    `}`,
    ...(ipv6 ? [
      `set tiwlo_public_doh_v6 {`,
      `  type ipv6_addr`,
      `  elements = { ${dohV6Set} }`,
      `}`
    ] : []),
    `chain tiwlo_safeguard_forward {`,
    `  type filter hook forward priority filter; policy accept;`,
    `  # Block external Port 853 DoT except to SafeGuard (${ipv4})`,
    `  ip daddr != ${ipv4} tcp dport 853 counter drop comment "SafeGuard block external DoT TCP 853"`,
    `  ip daddr != ${ipv4} udp dport 853 counter drop comment "SafeGuard block external DoT UDP 853"`,
    ...(ipv6 ? [
      `  ip6 daddr != ${ipv6} tcp dport 853 counter drop comment "SafeGuard block external IPv6 DoT 853"`
    ] : []),
    `  # Block public DoH resolvers on 443 and 853`,
    `  ip daddr @tiwlo_public_doh_v4 tcp dport { 443, 853 } counter drop comment "SafeGuard block public DoH TCP"`,
    `  ip daddr @tiwlo_public_doh_v4 udp dport { 443, 853 } counter drop comment "SafeGuard block public DoH UDP"`,
    ...(ipv6 ? [
      `  ip6 daddr @tiwlo_public_doh_v6 tcp dport { 443, 853 } counter drop comment "SafeGuard block public DoH IPv6 TCP"`,
      `  ip6 daddr @tiwlo_public_doh_v6 udp dport { 443, 853 } counter drop comment "SafeGuard block public DoH IPv6 UDP"`
    ] : []),
    `  # Anti-VPN enforcement (WireGuard 51820, OpenVPN 1194, IPSec 500/4500, L2TP 1701, PPTP 1723)`,
    `  udp dport { 51820, 1194, 500, 4500, 1701 } counter drop comment "SafeGuard drop VPN UDP tunnels"`,
    `  tcp dport { 1194, 1723 } counter drop comment "SafeGuard drop VPN TCP tunnels"`,
    `}`,
    `EOF`,
    ``,
    `/etc/init.d/firewall restart`,
    `echo "Tiwlo SafeGuard OpenWrt firewall enforcement active -> ${safeHost} (${ipv4})"`
  ];

  return lines.join('\n');
}

function buildIptablesScript({ ipv4, ipv6, safeHost }) {
  const lines = [
    `#!/usr/bin/env bash`,
    `# ============================================================================`,
    `# Tiwlo SafeGuard — Linux Router iptables/ip6tables Enforcement Script`,
    `# SafeGuard DNS Host: ${safeHost} (${ipv4}${ipv6 ? ` / ${ipv6}` : ''})`,
    `# ============================================================================`,
    `set -euo pipefail`,
    ``,
    `SAFEGUARD_IPV4="${ipv4}"`,
    ...(ipv6 ? [`SAFEGUARD_IPV6="${ipv6}"`] : []),
    ``,
    `# 1. Transparent NAT redirect of LAN DNS (53/UDP + 53/TCP) to SafeGuard ($SAFEGUARD_IPV4:53)`,
    `iptables -t nat -C PREROUTING ! -s "$SAFEGUARD_IPV4" ! -d "$SAFEGUARD_IPV4" -p udp --dport 53 -j DNAT --to-destination "$SAFEGUARD_IPV4:53" 2>/dev/null || \\`,
    `  iptables -t nat -A PREROUTING ! -s "$SAFEGUARD_IPV4" ! -d "$SAFEGUARD_IPV4" -p udp --dport 53 -j DNAT --to-destination "$SAFEGUARD_IPV4:53"`,
    `iptables -t nat -C PREROUTING ! -s "$SAFEGUARD_IPV4" ! -d "$SAFEGUARD_IPV4" -p tcp --dport 53 -j DNAT --to-destination "$SAFEGUARD_IPV4:53" 2>/dev/null || \\`,
    `  iptables -t nat -A PREROUTING ! -s "$SAFEGUARD_IPV4" ! -d "$SAFEGUARD_IPV4" -p tcp --dport 53 -j DNAT --to-destination "$SAFEGUARD_IPV4:53"`,
    ``,
    `# 2. Block external Port 853 DoT except to ${safeHost} ($SAFEGUARD_IPV4)`,
    `iptables -C FORWARD ! -d "$SAFEGUARD_IPV4" -p tcp --dport 853 -j DROP 2>/dev/null || \\`,
    `  iptables -I FORWARD 1 ! -d "$SAFEGUARD_IPV4" -p tcp --dport 853 -j DROP`,
    `iptables -C FORWARD ! -d "$SAFEGUARD_IPV4" -p udp --dport 853 -j DROP 2>/dev/null || \\`,
    `  iptables -I FORWARD 1 ! -d "$SAFEGUARD_IPV4" -p udp --dport 853 -j DROP`,
    ``,
    `# 3. Block competing public DoH resolvers on Ports 443 and 853`,
    `for DOH_IP in ${COMPETING_DOH_IPS_V4.join(' ')}; do`,
    `  iptables -C FORWARD -d "$DOH_IP" -p tcp -m multiport --dports 443,853 -j DROP 2>/dev/null || \\`,
    `    iptables -I FORWARD 1 -d "$DOH_IP" -p tcp -m multiport --dports 443,853 -j DROP`,
    `  iptables -C FORWARD -d "$DOH_IP" -p udp -m multiport --dports 443,853 -j DROP 2>/dev/null || \\`,
    `    iptables -I FORWARD 1 -d "$DOH_IP" -p udp -m multiport --dports 443,853 -j DROP`,
    `done`,
    ``,
    `# 4. Anti-VPN Tunnel Port Drops (WireGuard 51820, OpenVPN 1194, IPSec 500/4500, L2TP 1701, PPTP 1723)`,
    `iptables -C FORWARD -p udp -m multiport --dports 51820,1194,500,4500,1701 -j DROP 2>/dev/null || \\`,
    `  iptables -I FORWARD 1 -p udp -m multiport --dports 51820,1194,500,4500,1701 -j DROP`,
    `iptables -C FORWARD -p tcp -m multiport --dports 1194,1723 -j DROP 2>/dev/null || \\`,
    `  iptables -I FORWARD 1 -p tcp -m multiport --dports 1194,1723 -j DROP`
  ];

  if (ipv6) {
    lines.push(
      ``,
      `# 5. IPv6 DoT / DoH / VPN Enforcement`,
      `ip6tables -C FORWARD ! -d "$SAFEGUARD_IPV6" -p tcp --dport 853 -j DROP 2>/dev/null || \\`,
      `  ip6tables -I FORWARD 1 ! -d "$SAFEGUARD_IPV6" -p tcp --dport 853 -j DROP`,
      `for DOH_IP6 in ${COMPETING_DOH_IPS_V6.join(' ')}; do`,
      `  ip6tables -C FORWARD -d "$DOH_IP6" -p tcp -m multiport --dports 443,853 -j DROP 2>/dev/null || \\`,
      `    ip6tables -I FORWARD 1 -d "$DOH_IP6" -p tcp -m multiport --dports 443,853 -j DROP`,
      `  ip6tables -C FORWARD -d "$DOH_IP6" -p udp -m multiport --dports 443,853 -j DROP 2>/dev/null || \\`,
      `    ip6tables -I FORWARD 1 -d "$DOH_IP6" -p udp -m multiport --dports 443,853 -j DROP`,
      `done`,
      `ip6tables -C FORWARD -p udp -m multiport --dports 51820,1194,500,4500,1701 -j DROP 2>/dev/null || \\`,
      `  ip6tables -I FORWARD 1 -p udp -m multiport --dports 51820,1194,500,4500,1701 -j DROP`,
      `ip6tables -C FORWARD -p tcp -m multiport --dports 1194,1723 -j DROP 2>/dev/null || \\`,
      `  ip6tables -I FORWARD 1 -p tcp -m multiport --dports 1194,1723 -j DROP`
    );
  }

  lines.push(``, `echo "Tiwlo SafeGuard iptables enforcement active -> ${safeHost} (${ipv4})"`);
  return lines.join('\n');
}

/**
 * Generate MikroTik, OpenWrt, and Linux iptables router enforcement scripts.
 */
export function generateFirewallScripts({ ipv4, ipv6, safeHost } = {}) {
  const clean = sanitizeInputs({ ipv4, ipv6, safeHost });
  return {
    mikrotik: buildMikrotikScript(clean),
    openwrt: buildOpenWrtScript(clean),
    iptables: buildIptablesScript(clean)
  };
}
