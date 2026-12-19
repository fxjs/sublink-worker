/**
 * The 50 landing node is only injected for this deployment owner's JMS subscription.
 * The node endpoint itself is AES-GCM encrypted; its key is derived from the owner's
 * private JMS subscription URL, so neither the subscription URL nor the landing node
 * credentials appear in this public repository.
 */
export const LANDING_NODE_NAME = '50落地-美西入口';
export const LANDING_NODE_REMARK = '50落地';
export const JMS_WEST_GROUP_NAME = 'JMS-美西自动';

const OWNER_CONFIG_HASH = '47807b3cc3aa1f09a13eab1a934db0fec8b71d6d4dc738437368ef6a58f8dca4';
const ENCRYPTED_LANDING = 'eyJpdiI6IjI1bCtjVnJZWlhib1c3MWUiLCJkYXRhIjoiTmxnZ1dKOTREeGNWQWM3ZFVkd0VaZlFUZnkxL0Q1SGJOL0xra0dPbzY3UVRzRmwzWXJNYTNlWHZNOTIrcytXY1ozYTdORGhvZUhMMThNZ1U2MlZ4MlhKZWN2NzF2Zk9tOGY2b2R3V3ROMjF6UVlCNExPZitJaWU0ZGpZUnRMOHhYd20rQXU2MElNOHZtWm5aL0JvRGdXSUFleUEwZmNGTVFPV3RvelV4NlRHQW9FWU9Wd1RkRWNQbGJ0MzMwM2VFdWZYWlRPVHhiRnpoWDg3empGSFR0MDFGMEp0TnAyKzBpTkp6MlZDZlNZY21EZz09In0=';
const JMS_WEST_KEYS = ['c62s1', 'c62s2', 'c62s3', 'c62s801'];

function bytesToHex(buffer) {
  return Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, '0')).join('');
}

function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function sha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return digest;
}

/**
 * Resolve the encrypted landing node only when the request config contains the owner's
 * exact JMS subscription URL. Any other JMS subscription receives no landing node.
 */
export async function resolveOwnerLandingChain(inputString) {
  if (typeof inputString !== 'string' || inputString.trim() === '') return null;
  const candidates = inputString.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  for (const candidate of candidates) {
    const candidateHash = bytesToHex(await sha256(candidate));
    if (candidateHash !== OWNER_CONFIG_HASH) continue;

    const keyBytes = await sha256(`landing-key:${candidate}`);
    const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
    const envelope = JSON.parse(atob(ENCRYPTED_LANDING));
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(envelope.iv), tagLength: 128 },
      key,
      base64ToBytes(envelope.data)
    );
    return JSON.parse(new TextDecoder().decode(plaintext));
  }
  return null;
}

export function isJmsWestNodeName(name) {
  return (
    typeof name === 'string' &&
    /portablesubmarines\.com/i.test(name) &&
    JMS_WEST_KEYS.some(key => name.includes(`@${key}.`))
  );
}

export function buildLandingProxy(landing) {
  return {
    name: LANDING_NODE_NAME,
    type: 'vless',
    server: landing.server,
    port: landing.port,
    uuid: landing.uuid,
    network: 'tcp',
    tls: true,
    flow: landing.flow,
    servername: landing.servername,
    'skip-cert-verify': false,
    'client-fingerprint': landing.fingerprint || 'chrome',
    udp: true,
    'dialer-proxy': JMS_WEST_GROUP_NAME
  };
}

export function buildLandingVlessUri(landing) {
  const params = new URLSearchParams({
    encryption: 'none',
    flow: landing.flow,
    security: 'tls',
    sni: landing.servername,
    fp: landing.fingerprint || 'chrome',
    type: 'tcp',
    headerType: 'none'
  });
  return `vless://${landing.uuid}@${landing.server}:${landing.port}?${params.toString()}#${encodeURIComponent(LANDING_NODE_REMARK)}`;
}

export function appendLandingToXraySubscription(lines, landing) {
  if (!Array.isArray(lines) || !landing) return lines;
  const uri = buildLandingVlessUri(landing);
  if (lines.some(line => typeof line === 'string' && line.includes(`@${landing.server}:${landing.port}?`))) return lines;
  return [...lines, uri];
}

/**
 * Inject the JMS -> 50 landing chain into Clash configs converted from the owner's JMS
 * subscription. The builder only receives a resolved landing object for that owner.
 */
export function injectLandingChainIntoClashConfig(config, t, landing) {
  if (!landing || !config) return false;
  const proxies = Array.isArray(config.proxies) ? config.proxies : [];
  const westEntryNames = proxies.map(p => p?.name).filter(isJmsWestNodeName);
  if (westEntryNames.length === 0) return false;

  const groups = Array.isArray(config['proxy-groups']) ? config['proxy-groups'] : (config['proxy-groups'] = []);
  if (!groups.some(g => g?.name === JMS_WEST_GROUP_NAME)) {
    groups.push({
      name: JMS_WEST_GROUP_NAME,
      type: 'url-test',
      proxies: westEntryNames,
      url: 'https://www.gstatic.com/generate_204',
      interval: 300,
      tolerance: 50,
      lazy: false
    });
  }

  if (!proxies.some(p => p?.name === LANDING_NODE_NAME)) {
    proxies.push(buildLandingProxy(landing));
  }

  const preferredGroupNames = [
    t('outboundNames.Node Select'),
    t('outboundNames.AI Services')
  ];
  groups.forEach(group => {
    if (!preferredGroupNames.includes(group?.name) || !Array.isArray(group.proxies)) return;
    group.proxies = [LANDING_NODE_NAME, ...group.proxies.filter(name => name !== LANDING_NODE_NAME)];
  });

  return true;
}
