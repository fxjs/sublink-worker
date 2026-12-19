/**
 * The 50 landing node is injected only when the subscription URL carries the owner's
 * private landing token. The node endpoint itself is AES-GCM encrypted; its key is
 * derived from that token, so no landing credentials or token appear in this repository.
 */
export const LANDING_NODE_NAME = '50落地-美西入口';
export const LANDING_NODE_REMARK = '50落地';
export const JMS_WEST_GROUP_NAME = 'JMS-美西自动';

const ENCRYPTED_LANDING = 'eyJpdiI6IkdqQzhwQ0h2akw5bEZrMjUiLCJkYXRhIjoic2lKMkR2TEtvTWp3RVl1TWlDTHFNVEVhOFdHSm9MWEJmenNZeUZpVndSbDk4ZC8xcmZSRVgxYXhVWkxPM2VNd0xZbUZpUnNWSXB2QmpLYzU3RU1LYkttaGppdkFhamw4eE5MYVZIRlVTWjZVOE0rbEwwTmpOU2dPZDZzZmtVSFdPZldEc0k2enRoZlFDZFJ2Yk5lcTBFamFibDhuV2VEZ3lMcFg2ZkVpUmpaNmFmRDRaVWJjNXM3STRxMFBQTlVQZHdHd2pqbUZ3NUZTenlPVkk5MEQzQUFSMFJzbDg4UjA4aEFGS3lvSStlRnVkdz09In0=';
const JMS_WEST_KEYS = ['c62s1', 'c62s2', 'c62s3', 'c62s801'];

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
 * Resolve the encrypted landing node for requests carrying the owner's landing token.
 * A missing or wrong token fails AES-GCM authentication and yields no landing node.
 */
export async function resolveLandingChain(landingToken) {
  if (typeof landingToken !== 'string' || landingToken.trim() === '') return null;
  try {
    const keyBytes = await sha256(`landing-key:${landingToken.trim()}`);
    const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
    const envelope = JSON.parse(atob(ENCRYPTED_LANDING));
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(envelope.iv), tagLength: 128 },
      key,
      base64ToBytes(envelope.data)
    );
    return JSON.parse(new TextDecoder().decode(plaintext));
  } catch (_) {
    return null;
  }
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
