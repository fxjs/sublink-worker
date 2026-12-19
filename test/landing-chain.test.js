import { describe, it, expect } from 'vitest';
import yaml from 'js-yaml';
import { ClashConfigBuilder } from '../src/builders/ClashConfigBuilder.js';
import { createApp } from '../src/app/createApp.jsx';
import { MemoryKVAdapter } from '../src/adapters/kv/memoryKv.js';
import {
  LANDING_NODE_NAME,
  JMS_WEST_GROUP_NAME,
  buildLandingProxy,
  resolveLandingChain,
  appendLandingToXraySubscription,
  injectLandingChainIntoClashConfig
} from '../src/builders/helpers/landingChain.js';
import { createTranslator } from '../src/i18n/index.js';

// Synthetic landing fixture so production node credentials never live in tests.
const TEST_LANDING = {
  server: '203.0.113.10',
  port: 8443,
  uuid: '11111111-2222-4333-8444-555555555555',
  flow: 'xtls-rprx-vision',
  servername: 'example.com',
  fingerprint: 'chrome'
};

const JMS_INPUT = `
proxies:
  - name: JMS-1@c62s801.portablesubmarines.com:443
    type: vless
    server: 192.0.2.80
    port: 443
    uuid: 11111111-2222-4333-8444-555555555555
    tls: true
    servername: example.com
  - name: JMS-1@c62s4.portablesubmarines.com:443
    type: vless
    server: 192.0.2.40
    port: 443
    uuid: 11111111-2222-4333-8444-555555555555
    tls: true
    servername: example.com
  - name: Other-Node
    type: ss
    server: 192.0.2.10
    port: 443
    cipher: aes-128-gcm
    password: test
`;

const createTestApp = () => createApp({
  kv: new MemoryKVAdapter(),
  assetFetcher: null,
  logger: console,
  config: { configTtlSeconds: 60, shortLinkTtlSeconds: null }
});

describe('JMS landing chain injection', () => {
  it('injects the landing node and west JMS auto group when an owner landing is resolved', async () => {
    const builder = new ClashConfigBuilder(JMS_INPUT, 'balanced', [], null, 'zh-CN', 'test-agent', false, false, undefined, undefined, true, TEST_LANDING);
    const built = yaml.load(await builder.build());

    const landing = built.proxies.find(p => p.name === LANDING_NODE_NAME);
    expect(landing).toMatchObject({
      type: 'vless',
      server: TEST_LANDING.server,
      port: TEST_LANDING.port,
      uuid: TEST_LANDING.uuid,
      network: 'tcp',
      tls: true,
      flow: 'xtls-rprx-vision',
      servername: TEST_LANDING.servername,
      'dialer-proxy': JMS_WEST_GROUP_NAME
    });

    const westGroup = built['proxy-groups'].find(g => g.name === JMS_WEST_GROUP_NAME);
    expect(westGroup).toMatchObject({ type: 'url-test' });
    expect(westGroup.proxies).toEqual(['JMS-1@c62s801.portablesubmarines.com:443']);

    const nodeSelect = built['proxy-groups'].find(g => g.name === '🚀 节点选择');
    expect(nodeSelect.proxies[0]).toBe(LANDING_NODE_NAME);
    const aiSelect = built['proxy-groups'].find(g => g.name === '💬 AI 服务');
    expect(aiSelect.proxies[0]).toBe(LANDING_NODE_NAME);
  });

  it('does not inject without an owner landing, even for JMS subscriptions', async () => {
    const builder = new ClashConfigBuilder(JMS_INPUT, 'balanced', [], null, 'zh-CN', 'test-agent');
    const built = yaml.load(await builder.build());
    expect(built.proxies.some(p => p.name === LANDING_NODE_NAME)).toBe(false);
    expect((built['proxy-groups'] || []).some(g => g.name === JMS_WEST_GROUP_NAME)).toBe(false);
  });

  it('resolves the encrypted landing only for the owner landing token', async () => {
    expect(await resolveLandingChain('')).toBeNull();
    expect(await resolveLandingChain('wrong-token')).toBeNull();
    expect(await resolveLandingChain(undefined)).toBeNull();
  });

  it('inserts landing node at the front of existing selectors only once', () => {
    const t = createTranslator('zh-CN');
    const config = {
      proxies: [
        { name: 'JMS-1@c62s801.portablesubmarines.com:443', type: 'vless' },
        buildLandingProxy(TEST_LANDING)
      ],
      'proxy-groups': [
        { name: t('outboundNames.Node Select'), type: 'select', proxies: ['JMS-1@c62s801.portablesubmarines.com:443'] },
        { name: t('outboundNames.AI Services'), type: 'select', proxies: ['JMS-1@c62s801.portablesubmarines.com:443'] }
      ]
    };

    expect(injectLandingChainIntoClashConfig(config, t, TEST_LANDING)).toBe(true);
    expect(config.proxies.filter(p => p.name === LANDING_NODE_NAME)).toHaveLength(1);
    expect(config['proxy-groups'][0].proxies).toEqual([
      LANDING_NODE_NAME,
      'JMS-1@c62s801.portablesubmarines.com:443'
    ]);
    expect(config['proxy-groups'][1].proxies).toEqual([
      LANDING_NODE_NAME,
      'JMS-1@c62s801.portablesubmarines.com:443'
    ]);
  });

  it('appends the landing URI only when a landing is passed and avoids duplicates', () => {
    const lines = ['vless://uuid@192.0.2.1:443?security=tls#Node'];
    expect(appendLandingToXraySubscription(lines, null)).toEqual(lines);

    const withLanding = appendLandingToXraySubscription(lines, TEST_LANDING);
    expect(withLanding).toHaveLength(2);
    expect(withLanding[1]).toContain('@203.0.113.10:8443?');
    expect(withLanding[1]).toContain('flow=xtls-rprx-vision');
    expect(withLanding[1]).toContain('#50%E8%90%BD%E5%9C%B0');
    expect(appendLandingToXraySubscription(withLanding, TEST_LANDING)).toHaveLength(2);
  });

  it('GET /xray does not add a landing node without the landing token', async () => {
    const app = createTestApp();
    const link = 'vless://11111111-2222-4333-8444-555555555555@192.0.2.10:443?security=tls#JMS-1%40c62s801.portablesubmarines.com%3A443';
    const res = await app.request(`http://localhost/xray?config=${encodeURIComponent(link)}`);
    expect(res.status).toBe(200);
    const decoded = Buffer.from(await res.text(), 'base64').toString('utf8');
    expect(decoded.split('\n')).toHaveLength(1);
    expect(decoded).not.toContain('@203.0.113.10:8443');
  });

  it('short link redirect forwards the landing query parameter', async () => {
    const kv = new MemoryKVAdapter();
    await kv.put('abc', '?config=https%3A%2F%2Fexample.com%2Fsub');
    const app = createApp({
      kv,
      assetFetcher: null,
      logger: console,
      config: { configTtlSeconds: 60, shortLinkTtlSeconds: null }
    });
    const res = await app.request('http://localhost/c/abc?landing=test-token');
    expect(res.status).toBe(302);
    const location = res.headers.get('location');
    expect(location).toContain('/clash?config=');
    expect(location).toContain('&landing=test-token');
  });
});
