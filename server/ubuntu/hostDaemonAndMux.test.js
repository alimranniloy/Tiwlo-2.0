import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { acceptWebSocketUpgrade, connectWebSocketClient } from './host-daemon/rfc6455.mjs';
import {
  buildDockerRunArgs,
  computeDesiredFirewallRules,
  createVpsDaemonServer,
  parsePortRangeSpec,
  parseProcNetSocketTable,
  sanitizeAccessUsername,
  sanitizeDropletId,
  sanitizeGatewayUser,
  sanitizeTenantSlug,
  subtractReservedPorts,
  verifyScryptPassword
} from './host-daemon/tiwlo-vps-daemon.mjs';
import {
  buildSshGatewayUsername,
  formatGatewaySshCommand,
  resolvePublicSshGatewayHost
} from './hostProvisionerClient.js';
import {
  attachVpsTerminalWebSocket,
  consumeVpsTerminalTicket,
  issueVpsTerminalTicket
} from './vpsTerminalWs.js';
import {
  buildSshRelayMetadata,
  UNIX_RELAY_SCRIPT_CONTENT,
  WINDOWS_RELAY_SCRIPT_CONTENT
} from './sshBridgeScripts.js';

function createCloudPasswordHash(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

test('verifyScryptPassword validates cloud_droplets scrypt hashes safely in constant time', () => {
  const hash = createCloudPasswordHash('Sup3rS3cret!Pass ');
  assert.equal(verifyScryptPassword('Sup3rS3cret!Pass ', hash), true);
  assert.equal(verifyScryptPassword('Sup3rS3cret!Pass', hash), false);
  assert.equal(verifyScryptPassword('wrong-password', hash), false);
  assert.equal(verifyScryptPassword('', hash), false);
  assert.equal(verifyScryptPassword('anything', 'invalid-hash-format'), false);
  assert.equal(verifyScryptPassword('anything', null), false);
});

test('host daemon sanitizers block injection attempts and enforce strict naming', () => {
  assert.equal(sanitizeDropletId('drp_7f9d977797c048ee'), 'drp_7f9d977797c048ee');
  assert.throws(() => sanitizeDropletId('../etc/passwd'));
  assert.throws(() => sanitizeDropletId('drp_1;rm -rf /'));

  assert.equal(sanitizeTenantSlug('tiwlo_dhk1_427_48ee'), 'tiwlo_dhk1_427_48ee');
  assert.throws(() => sanitizeTenantSlug('bad slug; ls'));

  assert.equal(sanitizeGatewayUser('twvps_tiwlo-dhk1-427'), 'twvps_tiwlo-dhk1-427');
  assert.throws(() => sanitizeGatewayUser('root'));
  assert.throws(() => sanitizeGatewayUser('twvps_this_username_is_definitely_way_too_long_for_linux'));

  assert.equal(sanitizeAccessUsername('root'), 'root');
  assert.equal(sanitizeAccessUsername(''), 'root');
  assert.throws(() => sanitizeAccessUsername('bad user'));
});

test('buildDockerRunArgs applies hardened network, dropped capabilities, DNS, and persistent mounts', () => {
  const args = buildDockerRunArgs({
    dropletId: 'drp_7f9d977797c048ee',
    tenantSlug: 'tiwlo_dhk1_427_48ee',
    hostname: 'tiwlo-dhk1-427',
    sshGatewayUser: 'twvps_tiwlo-dhk1-427',
    accessUsername: 'root',
    ramMb: 2048,
    cpuLimit: 2,
    internalIp: '10.20.4.12'
  });

  const joined = args.join(' ');
  assert.match(joined, /--name tiwlo-vps-drp_7f9d977797c048ee/);
  assert.match(joined, /--network tiwlo-vps-net/);
  assert.match(joined, /--dns 1\.1\.1\.1 --dns 8\.8\.8\.8/);
  assert.match(joined, /--cap-drop=SYS_ADMIN/);
  assert.match(joined, /--cap-drop=NET_RAW/);
  assert.match(joined, /--security-opt=no-new-privileges:true/);
  assert.match(joined, /--pids-limit=256/);
  assert.match(joined, /:\/root:rw/);
  assert.match(joined, /:\/home:rw/);
  assert.match(joined, /:\/srv:rw/);
});

test('buildSshGatewayUsername generates <=32 char POSIX usernames and avoids collisions', () => {
  const first = buildSshGatewayUsername({
    hostname: 'tiwlo-dhk1-427',
    dropletId: 'drp_7f9d977797c048ee'
  });
  assert.equal(first, 'twvps_tiwlo-dhk1-427');
  assert.ok(first.length <= 32);

  const taken = new Set([first]);
  const second = buildSshGatewayUsername({
    hostname: 'tiwlo-dhk1-427',
    dropletId: 'drp_abcdef1234567890',
    existingUsers: taken
  });
  assert.notEqual(second, first);
  assert.ok(second.startsWith('twvps_'));
  assert.ok(second.length <= 32);

  const longHost = buildSshGatewayUsername({
    hostname: 'super-long-production-kubernetes-worker-hostname-01',
    dropletId: 'drp_1234567890abcdef'
  });
  assert.ok(longHost.length <= 32);
  assert.match(longHost, /^twvps_[a-z0-9_-]{2,26}$/);
});

test('formatGatewaySshCommand and resolvePublicSshGatewayHost format IPv6 and hostnames without invalid brackets', () => {
  assert.equal(
    formatGatewaySshCommand({
      gatewayUser: 'twvps_tiwlo-dhk1-427',
      gatewayHost: '2401:f40:126f:f0:b62e:99ff:fe5b:df13'
    }),
    'ssh twvps_tiwlo-dhk1-427@2401:f40:126f:f0:b62e:99ff:fe5b:df13'
  );
  assert.equal(
    formatGatewaySshCommand({
      gatewayUser: 'twvps_tiwlo-dhk1-427',
      gatewayHost: '[2401:f40:126f:f0:b62e:99ff:fe5b:df13]'
    }),
    'ssh twvps_tiwlo-dhk1-427@2401:f40:126f:f0:b62e:99ff:fe5b:df13'
  );
  assert.equal(
    formatGatewaySshCommand({
      gatewayUser: 'twvps_tiwlo-dhk1-427',
      gatewayHost: 'ssh.tiwlo.com'
    }),
    'ssh twvps_tiwlo-dhk1-427@ssh.tiwlo.com'
  );

  const prevGateway = process.env.TIWLO_SSH_GATEWAY_HOST;
  const prevEnvV4 = process.env.VITE_SERVER_IPV4;
  delete process.env.TIWLO_SSH_GATEWAY_HOST;
  delete process.env.VITE_SERVER_IPV4;
  try {
    const hostFromBridgeNode = resolvePublicSshGatewayHost({
      node: { ipAddress: '172.30.240.6', ipv6Address: '2401:f40:126f:f0:b62e:99ff:fe5b:df13' }
    });
    assert.equal(hostFromBridgeNode, '2401:f40:126f:f0:b62e:99ff:fe5b:df13');

    process.env.VITE_SERVER_IPV4 = '45.127.246.130';
    const hostPreferringIpv4 = resolvePublicSshGatewayHost({
      node: { ipAddress: '172.30.240.6', ipv6Address: '2401:f40:126f:f0:b62e:99ff:fe5b:df13' }
    });
    assert.equal(hostPreferringIpv4, '45.127.246.130');
  } finally {
    if (prevGateway === undefined) delete process.env.TIWLO_SSH_GATEWAY_HOST;
    else process.env.TIWLO_SSH_GATEWAY_HOST = prevGateway;
    if (prevEnvV4 === undefined) delete process.env.VITE_SERVER_IPV4;
    else process.env.VITE_SERVER_IPV4 = prevEnvV4;
  }
});

test('RFC 6455 WebSocket server/client loopback exchange delivers bidirectional text messages and closes cleanly', async (t) => {
  const srv = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });
  srv.on('upgrade', (req, socket, head) => {
    const ws = acceptWebSocketUpgrade(req, socket, head);
    ws.on('message', ({ data }) => {
      ws.sendText(`echo:${data}`);
    });
  });

  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => srv.close(resolve)));

  const port = srv.address().port;
  const client = await connectWebSocketClient(`ws://127.0.0.1:${port}/terminal`);
  const received = await new Promise((resolve) => {
    client.once('message', ({ data }) => resolve(data));
    client.sendText('uname -a');
  });
  assert.equal(received, 'echo:uname -a');
  client.close(1000, 'done');
});

test('VPS terminal tickets are single-use and droplet-scoped', () => {
  const issued = issueVpsTerminalTicket({ userId: 'usr_1', dropletId: 'drp_abc' });
  assert.ok(issued.ticket);
  assert.equal(consumeVpsTerminalTicket(issued.ticket, 'drp_other'), null);

  const fresh = issueVpsTerminalTicket({ userId: 'usr_1', dropletId: 'drp_abc' });
  const firstConsume = consumeVpsTerminalTicket(fresh.ticket, 'drp_abc');
  assert.deepEqual(
    { userId: firstConsume?.userId, dropletId: firstConsume?.dropletId },
    { userId: 'usr_1', dropletId: 'drp_abc' }
  );
  // Replay must fail immediately
  assert.equal(consumeVpsTerminalTicket(fresh.ticket, 'drp_abc'), null);
});

test('sshBridgeScripts generate bracket-free Windows and Unix ProxyCommand metadata without $ or %', () => {
  const meta = buildSshRelayMetadata({
    dropletId: 'drp_8fef77db55a442fd',
    gatewayUser: 'twvps_ecombyte',
    hostname: 'ecombyte',
    domain: 'tiwlo.com'
  });
  assert.equal(meta.sshBridgeUrl, 'wss://tiwlo.com/ssh/drp_8fef77db55a442fd');
  assert.equal(meta.sshPortalUrl, 'https://tiwlo.com/ssh/drp_8fef77db55a442fd');
  assert.equal(meta.webConsoleUrl, 'https://tiwlo.com/cloud/droplets/drp_8fef77db55a442fd/console');
  assert.ok(!meta.windowsProxyCommand.includes('$'));
  assert.ok(!meta.windowsProxyCommand.includes('%'));
  assert.ok(!meta.unixProxyCommand.includes('$'));
  assert.ok(!meta.unixProxyCommand.includes('%'));
  assert.match(WINDOWS_RELAY_SCRIPT_CONTENT, /GetStdHandle\(-10\)/);
  assert.match(UNIX_RELAY_SCRIPT_CONTENT, /ssl\.create_default_context/);
});

test('createVpsDaemonServer bridges /ssh-bridge binary frames to isolated SSH gateway and rejects mismatched gatewayUser', async (t) => {
  const closeSrv = (srv) => {
    try { srv.closeAllConnections?.(); } catch {}
    return new Promise((r) => srv.close(() => r()));
  };
  // Mock isolated loopback sshd gateway server
  const fakeSshTcp = net.createServer((sock) => {
    sock.write('SSH-2.0-TiwloTestGateway\r\n');
    sock.on('data', (d) => sock.write(Buffer.concat([Buffer.from('ECHO:'), d])));
  });
  await new Promise((r) => fakeSshTcp.listen(0, '127.0.0.1', r));
  t.after(() => closeSrv(fakeSshTcp));
  const gwPort = fakeSshTcp.address().port;

  // Mock container HTTP server
  const fakeHttpApp = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Connection': 'close', 'X-Forwarded-Check': req.headers['x-forwarded-host'] || '' });
    res.end(`proxied:${req.method}:${req.url}`);
  });
  await new Promise((r) => fakeHttpApp.listen(0, '127.0.0.1', r));
  t.after(() => closeSrv(fakeHttpApp));
  const containerHttpPort = fakeHttpApp.address().port;

  const secret = 'test_daemon_secret_32_chars_minimum!';
  const daemon = createVpsDaemonServer({
    sharedSecret: secret,
    sshGatewayHost: '127.0.0.1',
    sshGatewayPort: gwPort,
    loadRegistry: () => ({
      version: 1,
      droplets: {
        drp_bridge_1: {
          dropletId: 'drp_bridge_1',
          containerName: 'tiwlo-vps-drp_bridge_1',
          sshGatewayUser: 'twvps_bridge1',
          status: 'active'
        }
      }
    }),
    inspectContainer: async () => ({
      State: { Running: true },
      NetworkSettings: { Networks: { 'tiwlo-vps-net': { IPAddress: '127.0.0.1' } } }
    })
  });
  await new Promise((r) => daemon.listen(0, '127.0.0.1', r));
  t.after(() => closeSrv(daemon));
  const daemonPort = daemon.address().port;

  // 1) Wrong gatewayUser must reject 403
  await assert.rejects(
    connectWebSocketClient(`ws://127.0.0.1:${daemonPort}/host/v1/droplets/drp_bridge_1/ssh-bridge?gatewayUser=twvps_other`, {
      headers: { Authorization: `Bearer ${secret}` }
    }),
    /403/
  );

  // 2) Valid SSH bridge relays binary SSH banner + client bytes
  const ws = await connectWebSocketClient(`ws://127.0.0.1:${daemonPort}/host/v1/droplets/drp_bridge_1/ssh-bridge?gatewayUser=twvps_bridge1`, {
    headers: { Authorization: `Bearer ${secret}` }
  });
  ws.on('error', () => {});
  const banner = await new Promise((resolve) => {
    ws.once('message', ({ data }) => resolve(Buffer.from(data).toString('utf8')));
  });
  assert.equal(banner, 'SSH-2.0-TiwloTestGateway\r\n');
  const echoed = await new Promise((resolve) => {
    ws.once('message', ({ data }) => resolve(Buffer.from(data).toString('utf8')));
    ws.sendBinary(Buffer.from('KEX_TEST'));
  });
  assert.equal(echoed, 'ECHO:KEX_TEST');
  ws.close(1000, 'done');

  // 3) http-proxy forwards HTTP request to container port cleanly
  const proxyResp = await fetch(`http://127.0.0.1:${daemonPort}/host/v1/droplets/drp_bridge_1/http-proxy`, {
    method: 'POST',
    headers: {
      'Connection': 'close',
      'X-Tiwlo-Daemon-Auth': `Bearer ${secret}`,
      'X-Tiwlo-Proxy-Port': String(containerHttpPort),
      'X-Tiwlo-Proxy-Path': '/hello?x=1',
      'X-Tiwlo-Proxy-Host': 'example.com'
    },
    body: 'payload'
  });
  assert.equal(proxyResp.status, 200);
  assert.equal(proxyResp.headers.get('x-forwarded-check'), 'example.com');
  assert.equal(await proxyResp.text(), 'proxied:POST:/hello?x=1');
});

test('attachVpsTerminalWebSocket relays public /ssh/:dropletId binary traffic cleanly', async (t) => {
  const closeSrv = (srv) => {
    try { srv.closeAllConnections?.(); } catch {}
    return new Promise((r) => srv.close(() => r()));
  };
  const edgeSrv = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });
  attachVpsTerminalWebSocket(edgeSrv, {
    getDropletById: async (id) => (
      id === 'drp_pub_1'
        ? { id: 'drp_pub_1', status: 'active', sshGatewayUser: 'twvps_pub1' }
        : null
    ),
    openSshBridgeWs: async (id, { gatewayUser }) => {
      assert.equal(id, 'drp_pub_1');
      assert.equal(gatewayUser, 'twvps_pub1');
      // Loopback mock upstream WebSocket
      const upstreamSrv = http.createServer((_r, res) => { res.writeHead(404); res.end(); });
      upstreamSrv.on('upgrade', (r, s, h) => {
        const uws = acceptWebSocketUpgrade(r, s, h);
        uws.on('message', ({ data }) => uws.sendBinary(Buffer.concat([Buffer.from('UP:'), Buffer.from(data)])));
      });
      await new Promise((r) => upstreamSrv.listen(0, '127.0.0.1', r));
      t.after(() => closeSrv(upstreamSrv));
      return connectWebSocketClient(`ws://127.0.0.1:${upstreamSrv.address().port}/up`);
    }
  });
  await new Promise((r) => edgeSrv.listen(0, '127.0.0.1', r));
  t.after(() => closeSrv(edgeSrv));

  const port = edgeSrv.address().port;
  await assert.rejects(connectWebSocketClient(`ws://127.0.0.1:${port}/ssh/drp_missing`), /404/);
  await assert.rejects(connectWebSocketClient(`ws://127.0.0.1:${port}/ssh/drp_pub_1?user=wrong`), /403/);

  const client = await connectWebSocketClient(`ws://127.0.0.1:${port}/ssh/drp_pub_1`);
  const reply = await new Promise((resolve) => {
    client.once('message', ({ data }) => resolve(Buffer.from(data).toString('utf8')));
    client.sendBinary(Buffer.from('SSH-2.0-Client'));
  });
  assert.equal(reply, 'UP:SSH-2.0-Client');
  client.close(1000, 'done');
});

test('VPS firewall range parser protects platform-reserved ports while preserving WebRTC/TURN ranges', () => {
  assert.deepEqual(parsePortRangeSpec('3478'), { start: 3478, end: 3478 });
  assert.deepEqual(parsePortRangeSpec('50000:50100'), { start: 50000, end: 50100 });
  assert.deepEqual(parsePortRangeSpec('all'), { start: 1, end: 65535 });
  assert.equal(parsePortRangeSpec('99999'), null);

  assert.deepEqual(subtractReservedPorts('udp', 50000, 50100), [[50000, 50100]]);
  assert.deepEqual(subtractReservedPorts('tcp', 1, 100), [
    [1, 21],
    [23, 24],
    [26, 52],
    [54, 79],
    [81, 100]
  ]);
});

test('parseProcNetSocketTable ignores loopback 127.x/::1 and extracts public TCP/UDP listeners', () => {
  const procTcp = [
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
    '   0: 0100007F:0CEA 00000000:0000 0A 00000000:00000000 00:00000000 00000000   101        0 22929',
    '   1: 0B00007F:9C9B 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 19927',
    '   2: 00000000:0D96 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 23761'
  ].join('\n');
  const tcpPorts = parseProcNetSocketTable(procTcp, { proto: 'tcp', isV6: false });
  assert.equal(tcpPorts.has(3306), false);
  assert.equal(tcpPorts.has(40091), false);
  assert.equal(tcpPorts.has(3478), true);

  const procUdp = [
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
    '   0: 00000000:0D96 00000000:0000 07 00000000:00000000 00:00000000 00000000     0        0 100',
    '   1: 0100007F:14EB 00000000:0000 07 00000000:00000000 00:00000000 00000000     0        0 101'
  ].join('\n');
  const udpPorts = parseProcNetSocketTable(procUdp, { proto: 'udp', isV6: false });
  assert.equal(udpPorts.has(3478), true);
  assert.equal(udpPorts.has(5355), false);
});

test('computeDesiredFirewallRules handles multi-user auto-listen, TURN relay pairing, explicit rules, and outbound deny', () => {
  const computed = computeDesiredFirewallRules({
    containers: [
      {
        dropletId: 'drp_webrtc',
        containerName: 'tiwlo-vps-drp_webrtc',
        containerIp: '172.31.0.4',
        status: 'active',
        listening: { tcp: new Set([3478, 5349, 30120]), udp: new Set([3478]) }
      },
      {
        dropletId: 'drp_app',
        containerName: 'tiwlo-vps-drp_app',
        containerIp: '172.31.0.2',
        status: 'active',
        listening: { tcp: new Set([8080]), udp: new Set([9000]) }
      }
    ],
    firewallByDroplet: {
      drp_webrtc: [
        { direction: 'outbound', protocol: 'udp', port: '1900', action: 'deny', enabled: true }
      ],
      drp_app: [
        { direction: 'inbound', protocol: 'tcp+udp', port: '1024-65535', action: 'allow', enabled: true }
      ]
    }
  });

  // drp_webrtc gets its listening TURN ports (3478, 5349, 30120) + auto-paired UDP 50000-50100 BEFORE catch-all!
  const webrtcUdp = computed.dnatRules.filter((r) => r.dropletId === 'drp_webrtc' && r.proto === 'udp');
  assert.ok(webrtcUdp.some((r) => r.dportStart === 3478 && r.dportEnd === 3478 && r.targetIp === '172.31.0.4'));
  assert.ok(webrtcUdp.some((r) => r.dportStart === 50000 && r.dportEnd === 50100 && r.targetIp === '172.31.0.4'));

  // drp_app gets its listening 8080/tcp & 9000/udp AND unclaimed catch-all splits around 3478, 50000-50100, and 5432!
  const appUdp = computed.dnatRules.filter((r) => r.dropletId === 'drp_app' && r.proto === 'udp');
  assert.ok(appUdp.some((r) => r.dportStart === 9000 && r.dportEnd === 9000 && r.targetIp === '172.31.0.2'));
  assert.equal(appUdp.some((r) => r.dportStart <= 50050 && r.dportEnd >= 50050), false);
  assert.equal(computed.outDenyRules.length, 1);
  assert.equal(computed.outDenyRules[0].sourceIp, '172.31.0.4');
  assert.equal(computed.outDenyRules[0].dportStart, 1900);
});
