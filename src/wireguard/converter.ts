export type ExportMode = "full" | "proxies" | "script";
export type GroupType = "select" | "url-test" | "fallback";
export type RuleMode = "builtin" | "loyalsoldier" | "global";
export type Dns64Preset = "auto" | "off" | "nat64" | "ztvi" | "custom";
export type FindProcessMode = "strict" | "always" | "off";

export interface WireGuardNode {
  kind: "wireguard";
  id: string;
  enabled: boolean;
  name: string;
  source: string;
  privateKey: string;
  publicKey: string;
  presharedKey: string;
  ip: string;
  ipv6: string;
  dnsIps: string[];
  server: string;
  port: number | null;
  endpointRaw: string;
  endpointValid: boolean;
  isDomainEndpoint: boolean;
  isV6Endpoint: boolean;
  allowedIps: string[];
  hasDefaultAllowedIps: boolean;
  mtu: number;
  mtuExplicit: boolean;
  keepalive: number | null;
  reserved: [number, number, number] | null;
  reservedRaw: string;
  reservedInvalid: boolean;
  ignoredAmnezia: string[];
}

export interface UrlProxyNode {
  kind: "http" | "socks5";
  id: string;
  enabled: boolean;
  name: string;
  source: string;
  server: string;
  port: number | null;
  endpointRaw: string;
  endpointValid: boolean;
  isDomainEndpoint: boolean;
  isV6Endpoint: boolean;
  tls: boolean;
  skipCertVerify: boolean;
  udp: boolean;
  sni: string;
  username: string;
  password: string;
}

export type ProxyNode = WireGuardNode | UrlProxyNode;

export interface ConverterSettings {
  groupName: string;
  groupType: GroupType;
  ruleMode: RuleMode;
  mixedPort: number;
  defaultMtu: number;
  defaultKeepalive: number | null;
  remoteDnsResolve: boolean;
  wireGuardBbr: boolean;
  ipv6: boolean;
  ipv6Timeout: number;
  dns64Preset: Dns64Preset;
  customDns64: string;
  respectRules: boolean;
  proxyServerNameserver: string;
  directNameserver: string;
  findProcessMode: FindProcessMode;
  storeSelected: boolean;
}

export type DiagLevel = "ok" | "info" | "warn" | "error";

export interface Diagnostic {
  id: string;
  level: DiagLevel;
  text: string;
  action?:
    | { type: "enable-dns64" }
    | { type: "fix-mtu"; nodeIds: string[] };
}

export interface GenerateResult {
  code: string;
  diagnostics: Diagnostic[];
  enabledCount: number;
  lineCount: number;
}

export const DEFAULT_SETTINGS: ConverterSettings = {
  groupName: "节点选择",
  groupType: "select",
  ruleMode: "builtin",
  mixedPort: 7897,
  defaultMtu: 1280,
  defaultKeepalive: null,
  remoteDnsResolve: true,
  wireGuardBbr: true,
  ipv6: true,
  ipv6Timeout: 100,
  dns64Preset: "auto",
  customDns64: "2a00:1098:2b::1",
  respectRules: true,
  proxyServerNameserver: "223.5.5.5, 119.29.29.29",
  directNameserver: "223.5.5.5, 119.29.29.29",
  findProcessMode: "strict",
  storeSelected: true,
};

export const DNS64_PRESETS: Record<
  Exclude<Dns64Preset, "auto" | "off" | "custom">,
  { label: string; servers: string[] }
> = {
  nat64: {
    label: "nat64.net（欧洲常用）",
    servers: ["2a00:1098:2b::1", "2a01:4f8:c2c:123f::1"],
  },
  ztvi: {
    label: "ZTVI / nat64.net（美区 / 亚太）",
    servers: ["2602:fc59:b0:9e::64", "2a01:4ff:f0:9876::1"],
  },
};

export const SAMPLE_WIREGUARD_TEXT = `[Interface]
PrivateKey = ZGVtby10dy13Zy1wcml2YXRlLWtleS0zMmJ5dGVzISE=
Address = 10.64.0.2/32, fd00:6464:2::2/128
DNS = 1.1.1.1
MTU = 1420

[Peer]
PublicKey = ZGVtby10dy13Zy1wdWJsaWMta2V5LS0zMmJ5dGVzISE=
PresharedKey = ZGVtby10dy13Zy1wcmVzaGFyZWQtLS0zMmJ5dGVzISE=
Endpoint = tokyo.wg.example.net:51820
AllowedIPs = 0.0.0.0/0, ::/0
Reserved = 12, 34, 56
PersistentKeepalive = 25

# paris-ipv6
[Interface]
PrivateKey = ZGVtby1ldS13Zy1wcml2YXRlLWtleS0zMmJ5dGVzISE=
Address = fd00:6464:1::2/128
MTU = 1280

[Peer]
PublicKey = ZGVtby1ldS13Zy1wdWJsaWMta2V5LS0zMmJ5dGVzISE=
Endpoint = 203.0.113.10:22250
AllowedIPs = 0.0.0.0/0, ::/0

https://demo_user:demo_pass@ny.ur.io:7161`;

const AMNEZIA_KEYS = new Set([
  "jc",
  "jmin",
  "jmax",
  "s1",
  "s2",
  "s3",
  "s4",
  "h1",
  "h2",
  "h3",
  "h4",
  "i1",
  "i2",
  "i3",
  "i4",
  "i5",
]);

const PROXY_URL_RE = /^(https?|socks5h?|socks5\+tls|socks):\/\/\S+$/i;

const makeId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function isValidWgKey(key: string): boolean {
  const trimmed = key.trim();
  if (!/^[A-Za-z0-9+/]{43}=$/.test(trimmed)) return false;
  try {
    return atob(trimmed).length === 32;
  } catch {
    return false;
  }
}

export function isValidIPv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  return parts.every(
    (part) => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255,
  );
}

export function isValidIPv6(raw: string): boolean {
  const host = raw.trim().replace(/^\[|\]$/g, "");
  if (!host || /\s/.test(host) || host.includes("%")) return false;
  const doubleColons = host.split("::");
  if (doubleColons.length > 2) return false;

  const parseGroups = (segment: string, allowTrailingV4: boolean) => {
    if (!segment) return { count: 0, valid: true };
    const parts = segment.split(":");
    let count = 0;
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      if (allowTrailingV4 && i === parts.length - 1 && part.includes(".")) {
        if (!isValidIPv4(part)) return { count: 0, valid: false };
        count += 2;
      } else if (/^[0-9a-fA-F]{1,4}$/.test(part)) {
        count += 1;
      } else {
        return { count: 0, valid: false };
      }
    }
    return { count, valid: true };
  };

  if (doubleColons.length === 2) {
    const left = parseGroups(doubleColons[0], false);
    const right = parseGroups(doubleColons[1], true);
    return left.valid && right.valid && left.count + right.count < 8;
  }
  const full = parseGroups(host, true);
  return full.valid && full.count === 8;
}

function isValidDomain(host: string): boolean {
  if (!host || host.length > 253) return false;
  if (isValidIPv4(host) || isValidIPv6(host)) return false;
  return /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/.test(
    host,
  );
}

function isIpLiteral(value: string): boolean {
  const clean = value.trim().replace(/^\[|\]$/g, "");
  return isValidIPv4(clean) || isValidIPv6(clean);
}

function isDomainHost(host: string): boolean {
  const clean = host.trim().replace(/^\[|\]$/g, "");
  return Boolean(clean) && !isValidIPv4(clean) && !isValidIPv6(clean);
}

export function parseEndpoint(raw: string): {
  host: string;
  port: number | null;
  valid: boolean;
  isDomain: boolean;
  isV6: boolean;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { host: "", port: null, valid: false, isDomain: false, isV6: false };
  }

  const v6Match = /^\[([^\]]+)\]:(\d+)$/.exec(trimmed);
  if (v6Match) {
    const host = v6Match[1].trim();
    const port = Number(v6Match[2]);
    return {
      host,
      port: Number.isInteger(port) ? port : null,
      valid:
        isValidIPv6(host) &&
        Number.isInteger(port) &&
        port >= 1 &&
        port <= 65535,
      isDomain: false,
      isV6: true,
    };
  }

  const lastColon = trimmed.lastIndexOf(":");
  if (lastColon <= 0 || trimmed.indexOf(":") !== lastColon) {
    return {
      host: trimmed,
      port: null,
      valid: false,
      isDomain: false,
      isV6: trimmed.includes(":"),
    };
  }

  const host = trimmed.slice(0, lastColon).trim();
  const portStr = trimmed.slice(lastColon + 1).trim();
  if (!/^\d+$/.test(portStr)) {
    return {
      host,
      port: null,
      valid: false,
      isDomain: isDomainHost(host),
      isV6: false,
    };
  }

  const port = Number(portStr);
  const validHost = isValidIPv4(host) || isValidDomain(host);
  return {
    host,
    port,
    valid: validHost && port >= 1 && port <= 65535,
    isDomain: isValidDomain(host),
    isV6: false,
  };
}

function splitAddresses(values: string[]): { ipv4: string; ipv6: string } {
  let ipv4 = "";
  let ipv6 = "";
  for (const entry of values) {
    const tokens = entry
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const token of tokens) {
      const bare = token.split("/")[0].trim().replace(/^\[|\]$/g, "");
      if (!ipv6 && isValidIPv6(bare)) {
        ipv6 = bare;
      } else if (!ipv4 && isValidIPv4(bare)) {
        ipv4 = bare;
      }
    }
  }
  return { ipv4, ipv6 };
}

function splitDnsIps(values: string[]): string[] {
  const ips: string[] = [];
  for (const entry of values) {
    const tokens = entry
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const token of tokens) {
      if (isIpLiteral(token) && !ips.includes(token)) {
        ips.push(token.replace(/^\[|\]$/g, ""));
      }
    }
  }
  return ips;
}

function splitAllowedIps(values: string[]): {
  list: string[];
  hasDefault: boolean;
} {
  const list: string[] = [];
  for (const entry of values) {
    for (const token of entry.split(",")) {
      const clean = token.trim();
      if (clean && !list.includes(clean)) {
        list.push(clean);
      }
    }
  }
  if (list.length === 0) {
    return { list: ["0.0.0.0/0", "::/0"], hasDefault: true };
  }
  const hasDefault = list.includes("0.0.0.0/0") || list.includes("::/0");
  return { list, hasDefault };
}

function parseReserved(raw: string): {
  value: [number, number, number] | null;
  invalid: boolean;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { value: null, invalid: false };

  const numParts = trimmed.split(/[\s,]+/).filter(Boolean);
  if (numParts.length === 3 && numParts.every((p) => /^\d+$/.test(p))) {
    const nums = numParts.map(Number);
    if (nums.every((n) => n >= 0 && n <= 255)) {
      return { value: [nums[0], nums[1], nums[2]], invalid: false };
    }
    return { value: null, invalid: true };
  }

  if (/^[A-Za-z0-9+/=]{4}$/.test(trimmed)) {
    try {
      const decoded = atob(trimmed);
      if (decoded.length === 3) {
        return {
          value: [
            decoded.charCodeAt(0),
            decoded.charCodeAt(1),
            decoded.charCodeAt(2),
          ],
          invalid: false,
        };
      }
    } catch {
      return { value: null, invalid: true };
    }
  }

  return { value: null, invalid: true };
}

function stripInlineComment(value: string): string {
  return value.replace(/\s+[#;].*$/, "").trim();
}

function pickMeaningfulComment(comments: string[]): string {
  for (const raw of comments) {
    const clean = raw
      .replace(/^[#;]+\s*/, "")
      .replace(/\s*[（(][^）)]*占位密钥[^）)]*[）)]\s*$/, "")
      .trim();
    if (!clean) continue;
    if (/^[-=*_]{3,}$/.test(clean)) continue;
    if (/^(generated|created)\s+by\b/i.test(clean)) continue;
    return clean;
  }
  return "";
}

const CITY_NAMES: Record<string, string> = {
  tokyo: "东京",
  tyo: "东京",
  nrt: "东京",
  hnd: "东京",
  osaka: "大阪",
  osa: "大阪",
  kix: "大阪",
  nagoya: "名古屋",
  ngo: "名古屋",
  fukuoka: "福冈",
  fuk: "福冈",
  sapporo: "札幌",
  spk: "札幌",
  paris: "巴黎",
  par: "巴黎",
  cdg: "巴黎",
  ory: "巴黎",
  marseille: "马赛",
  mrs: "马赛",
  lyon: "里昂",
  lys: "里昂",
  newyork: "纽约",
  "new york": "纽约",
  nyc: "纽约",
  ny: "纽约",
  jfk: "纽约",
  ewr: "纽约",
  lga: "纽约",
  losangeles: "洛杉矶",
  "los angeles": "洛杉矶",
  "us la": "洛杉矶",
  usla: "洛杉矶",
  lax: "洛杉矶",
  sanjose: "圣何塞",
  "san jose": "圣何塞",
  sjc: "圣何塞",
  sanfrancisco: "旧金山",
  "san francisco": "旧金山",
  sfo: "旧金山",
  seattle: "西雅图",
  sea: "西雅图",
  siliconvalley: "硅谷",
  "silicon valley": "硅谷",
  chicago: "芝加哥",
  chi: "芝加哥",
  ord: "芝加哥",
  dallas: "达拉斯",
  dal: "达拉斯",
  dfw: "达拉斯",
  miami: "迈阿密",
  mia: "迈阿密",
  atlanta: "亚特兰大",
  atl: "亚特兰大",
  ashburn: "阿什本",
  iad: "阿什本",
  phoenix: "凤凰城",
  phx: "凤凰城",
  denver: "丹佛",
  den: "丹佛",
  boston: "波士顿",
  bos: "波士顿",
  houston: "休斯顿",
  iah: "休斯顿",
  lasvegas: "拉斯维加斯",
  "las vegas": "拉斯维加斯",
  london: "伦敦",
  lon: "伦敦",
  lhr: "伦敦",
  lgw: "伦敦",
  manchester: "曼彻斯特",
  frankfurt: "法兰克福",
  fra: "法兰克福",
  berlin: "柏林",
  ber: "柏林",
  munich: "慕尼黑",
  muc: "慕尼黑",
  dusseldorf: "杜塞尔多夫",
  dus: "杜塞尔多夫",
  nuremberg: "纽伦堡",
  nue: "纽伦堡",
  falkenstein: "法尔肯施泰因",
  fsn: "法尔肯施泰因",
  amsterdam: "阿姆斯特丹",
  ams: "阿姆斯特丹",
  rotterdam: "鹿特丹",
  rtm: "鹿特丹",
  seoul: "首尔",
  sel: "首尔",
  icn: "首尔",
  busan: "釜山",
  pus: "釜山",
  taipei: "台北",
  tpe: "台北",
  changhua: "彰化",
  kaohsiung: "高雄",
  khh: "高雄",
  taichung: "台中",
  hongkong: "香港",
  "hong kong": "香港",
  hkg: "香港",
  hk: "香港",
  macau: "澳门",
  macao: "澳门",
  mfm: "澳门",
  singapore: "新加坡",
  sin: "新加坡",
  sgp: "新加坡",
  sg: "新加坡",
  toronto: "多伦多",
  yyz: "多伦多",
  yto: "多伦多",
  vancouver: "温哥华",
  yvr: "温哥华",
  montreal: "蒙特利尔",
  yul: "蒙特利尔",
  sydney: "悉尼",
  syd: "悉尼",
  melbourne: "墨尔本",
  mel: "墨尔本",
  zurich: "苏黎世",
  zrh: "苏黎世",
  geneva: "日内瓦",
  gva: "日内瓦",
  warsaw: "华沙",
  waw: "华沙",
  milan: "米兰",
  mil: "米兰",
  mxp: "米兰",
  rome: "罗马",
  fco: "罗马",
  madrid: "马德里",
  mad: "马德里",
  barcelona: "巴塞罗那",
  bcn: "巴塞罗那",
  stockholm: "斯德哥尔摩",
  sto: "斯德哥尔摩",
  arn: "斯德哥尔摩",
  helsinki: "赫尔辛基",
  hel: "赫尔辛基",
  oslo: "奥斯陆",
  osl: "奥斯陆",
  copenhagen: "哥本哈根",
  cph: "哥本哈根",
  vienna: "维也纳",
  vie: "维也纳",
  prague: "布拉格",
  prg: "布拉格",
  brussels: "布鲁塞尔",
  bru: "布鲁塞尔",
  dublin: "都柏林",
  dub: "都柏林",
  lisbon: "里斯本",
  lis: "里斯本",
  athens: "雅典",
  ath: "雅典",
  bucharest: "布加勒斯特",
  otp: "布加勒斯特",
  sofia: "索非亚",
  sof: "索非亚",
  istanbul: "伊斯坦布尔",
  ist: "伊斯坦布尔",
  dubai: "迪拜",
  dxb: "迪拜",
  telaviv: "特拉维夫",
  "tel aviv": "特拉维夫",
  tlv: "特拉维夫",
  mumbai: "孟买",
  bom: "孟买",
  newdelhi: "新德里",
  "new delhi": "新德里",
  delhi: "新德里",
  bangalore: "班加罗尔",
  blr: "班加罗尔",
  bangkok: "曼谷",
  bkk: "曼谷",
  hochiminh: "胡志明市",
  "ho chi minh": "胡志明市",
  sgn: "胡志明市",
  saigon: "胡志明市",
  hanoi: "河内",
  han: "河内",
  kualalumpur: "吉隆坡",
  "kuala lumpur": "吉隆坡",
  kul: "吉隆坡",
  jakarta: "雅加达",
  cgk: "雅加达",
  manila: "马尼拉",
  mnl: "马尼拉",
  moscow: "莫斯科",
  mow: "莫斯科",
  svo: "莫斯科",
  saintpetersburg: "圣彼得堡",
  "saint petersburg": "圣彼得堡",
  saopaulo: "圣保罗",
  "sao paulo": "圣保罗",
  gru: "圣保罗",
  johannesburg: "约翰内斯堡",
  jnb: "约翰内斯堡",
  cairo: "开罗",
  cai: "开罗",
  auckland: "奥克兰",
  akl: "奥克兰",
};

const COUNTRY_NAMES: Record<string, string> = {
  japan: "日本",
  jpn: "日本",
  jp: "日本",
  france: "法国",
  fr: "法国",
  usa: "美国",
  unitedstates: "美国",
  "united states": "美国",
  america: "美国",
  us: "美国",
  germany: "德国",
  deutschland: "德国",
  deu: "德国",
  de: "德国",
  uk: "英国",
  gb: "英国",
  gbr: "英国",
  britain: "英国",
  england: "英国",
  unitedkingdom: "英国",
  "united kingdom": "英国",
  korea: "韩国",
  southkorea: "韩国",
  "south korea": "韩国",
  kor: "韩国",
  kr: "韩国",
  taiwan: "台湾",
  twn: "台湾",
  tw: "台湾",
  netherlands: "荷兰",
  holland: "荷兰",
  nld: "荷兰",
  nl: "荷兰",
  canada: "加拿大",
  can: "加拿大",
  ca: "加拿大",
  australia: "澳大利亚",
  aus: "澳大利亚",
  au: "澳大利亚",
  switzerland: "瑞士",
  che: "瑞士",
  poland: "波兰",
  pol: "波兰",
  pl: "波兰",
  italy: "意大利",
  ita: "意大利",
  spain: "西班牙",
  esp: "西班牙",
  es: "西班牙",
  sweden: "瑞典",
  swe: "瑞典",
  se: "瑞典",
  finland: "芬兰",
  fin: "芬兰",
  fi: "芬兰",
  norway: "挪威",
  nor: "挪威",
  denmark: "丹麦",
  dnk: "丹麦",
  dk: "丹麦",
  austria: "奥地利",
  aut: "奥地利",
  belgium: "比利时",
  bel: "比利时",
  ireland: "爱尔兰",
  irl: "爱尔兰",
  ie: "爱尔兰",
  portugal: "葡萄牙",
  prt: "葡萄牙",
  pt: "葡萄牙",
  russia: "俄罗斯",
  rus: "俄罗斯",
  ru: "俄罗斯",
  turkey: "土耳其",
  turkiye: "土耳其",
  tur: "土耳其",
  tr: "土耳其",
  india: "印度",
  ind: "印度",
  thailand: "泰国",
  tha: "泰国",
  th: "泰国",
  vietnam: "越南",
  vnm: "越南",
  vn: "越南",
  malaysia: "马来西亚",
  mys: "马来西亚",
  indonesia: "印度尼西亚",
  idn: "印度尼西亚",
  philippines: "菲律宾",
  phl: "菲律宾",
  ph: "菲律宾",
  brazil: "巴西",
  bra: "巴西",
  br: "巴西",
  argentina: "阿根廷",
  arg: "阿根廷",
  ar: "阿根廷",
  mexico: "墨西哥",
  mex: "墨西哥",
  mx: "墨西哥",
  chile: "智利",
  chl: "智利",
  cl: "智利",
  uae: "阿联酋",
  emirates: "阿联酋",
  ae: "阿联酋",
  israel: "以色列",
  isr: "以色列",
  il: "以色列",
  southafrica: "南非",
  "south africa": "南非",
  zaf: "南非",
  za: "南非",
  newzealand: "新西兰",
  "new zealand": "新西兰",
  nzl: "新西兰",
  nz: "新西兰",
  ukraine: "乌克兰",
  ukr: "乌克兰",
  ua: "乌克兰",
  romania: "罗马尼亚",
  rou: "罗马尼亚",
  ro: "罗马尼亚",
  bulgaria: "保加利亚",
  bgr: "保加利亚",
  bg: "保加利亚",
  greece: "希腊",
  grc: "希腊",
  gr: "希腊",
  czech: "捷克",
  czechia: "捷克",
  cze: "捷克",
  cz: "捷克",
  hungary: "匈牙利",
  hun: "匈牙利",
  hu: "匈牙利",
  luxembourg: "卢森堡",
  lux: "卢森堡",
  lu: "卢森堡",
};

const REGION_NAMES: Record<string, string> = {
  europe: "欧洲",
  eu: "欧洲",
  asia: "亚洲",
  apac: "亚太",
  america: "美洲",
  northamerica: "北美",
  "north america": "北美",
};

const GENERIC_TLDS = new Set([
  "com",
  "net",
  "org",
  "io",
  "co",
  "me",
  "tv",
  "cc",
  "info",
  "biz",
  "xyz",
  "dev",
  "app",
  "cloud",
  "site",
  "online",
  "top",
  "vip",
  "pro",
  "icu",
]);

function hasCjk(value: string): boolean {
  return /[\u4e00-\u9fff]/.test(value);
}

function detectChineseLocation(text: string): string {
  if (!text) return "";
  // Split camelCase boundaries before normalizing separators, e.g. NewYork -> New York
  const spaced = text.replace(/([a-z])([A-Z])/g, "$1 $2");
  const rawTokens = spaced
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (rawTokens.length === 0) return "";

  const baseTokens: string[] = [];
  for (let i = 0; i < rawTokens.length; i += 1) {
    const tok = rawTokens[i];
    // Skip trailing generic TLD if text looks like a domain name
    if (i === rawTokens.length - 1 && text.includes(".") && GENERIC_TLDS.has(tok)) {
      continue;
    }
    const stripped = tok.replace(/\d+$/, "");
    if (stripped) baseTokens.push(stripped);
  }

  const candidates: string[] = [];
  for (let i = 0; i < baseTokens.length; i += 1) {
    if (i + 1 < baseTokens.length) {
      candidates.push(`${baseTokens[i]} ${baseTokens[i + 1]}`);
      candidates.push(`${baseTokens[i]}${baseTokens[i + 1]}`);
    }
    candidates.push(baseTokens[i]);
  }

  for (const cand of candidates) {
    if (CITY_NAMES[cand]) return CITY_NAMES[cand];
  }
  for (const cand of candidates) {
    if (COUNTRY_NAMES[cand]) return COUNTRY_NAMES[cand];
  }
  for (const cand of candidates) {
    if (REGION_NAMES[cand]) return REGION_NAMES[cand];
  }
  return "";
}

function deriveWgName(
  commentHint: string,
  source: string,
  server: string,
  peerIndex: number,
  peerCount: number,
  fallbackIndex: number,
): string {
  const suffix = peerCount > 1 ? `-${peerIndex + 1}` : "";
  if (commentHint && hasCjk(commentHint)) {
    return `${commentHint}${suffix}`;
  }
  const stem =
    source && source !== "粘贴配置"
      ? source.replace(/\.[^.]+$/, "").trim()
      : "";
  if (stem && hasCjk(stem)) {
    return `${stem}${suffix}`;
  }

  for (const candidate of [commentHint, stem, server]) {
    const loc = detectChineseLocation(candidate);
    if (loc) return `${loc}${suffix}`;
  }

  if (commentHint) return `${commentHint}${suffix}`;
  if (stem) return `${stem}${suffix}`;
  return `节点-${fallbackIndex}`;
}

function tryDecode(value: string): string {
  if (!value) return "";
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseBoolParam(value: string | null): boolean | null {
  if (!value) return null;
  if (/^(1|true|yes)$/i.test(value)) return true;
  if (/^(0|false|no)$/i.test(value)) return false;
  return null;
}

function deriveUrlProxyName(
  fragment: string,
  queryName: string,
  commentHint: string,
  server: string,
  fallbackIndex: number,
): string {
  for (const explicit of [fragment, queryName, commentHint]) {
    if (explicit && hasCjk(explicit)) return explicit;
  }
  for (const candidate of [fragment, queryName, commentHint, server]) {
    const loc = detectChineseLocation(candidate);
    if (loc) return loc;
  }
  if (fragment) return fragment;
  if (queryName) return queryName;
  if (commentHint) return commentHint;
  const lower = server.toLowerCase();
  if (lower === "ur.io" || lower.endsWith(".ur.io") || lower.includes("urnetwork")) {
    return "URnetwork";
  }
  if (server) return server;
  return `节点-${fallbackIndex}`;
}

export function parseProxyUrlLine(
  rawLine: string,
  commentHint: string,
  source: string,
  fallbackIndex: number,
): UrlProxyNode | null {
  const trimmed = rawLine.trim();
  const match = /^(https?|socks5h?|socks5\+tls|socks):\/\/(.+)$/i.exec(trimmed);
  if (!match) return null;

  const scheme = match[1].toLowerCase();
  const isSocks = scheme.startsWith("socks");
  const kind: "http" | "socks5" = isSocks ? "socks5" : "http";
  const defaultPort =
    scheme === "https" || scheme === "socks5+tls"
      ? 443
      : scheme === "http"
        ? 80
        : 1080;
  let tls = scheme === "https" || scheme === "socks5+tls";
  let skipCertVerify = false;
  let udp = isSocks;
  let sni = "";
  let username = "";
  let password = "";
  let server = "";
  let port: number | null = null;
  let fragment = "";
  let queryName = "";

  // Use WHATWG URL when valid, with fallback for unencoded credentials (e.g. '@' in password)
  let parsedByUrl = false;
  try {
    const normalizedForUrl = trimmed.replace(
      /^(socks5h?|socks5\+tls|socks):\/\//i,
      "http://",
    );
    const url = new URL(normalizedForUrl);
    server = url.hostname.replace(/^\[|\]$/g, "");
    username = tryDecode(url.username);
    password = tryDecode(url.password);
    fragment = url.hash ? tryDecode(url.hash.slice(1)).trim() : "";
    queryName =
      (
        url.searchParams.get("remarks") ||
        url.searchParams.get("name") ||
        ""
      ).trim();

    const tlsParam = parseBoolParam(url.searchParams.get("tls"));
    if (tlsParam !== null) tls = tlsParam;
    const skipParam = parseBoolParam(
      url.searchParams.get("skip-cert-verify") ??
        url.searchParams.get("insecure"),
    );
    if (skipParam !== null) skipCertVerify = skipParam;
    const udpParam = parseBoolParam(url.searchParams.get("udp"));
    if (udpParam !== null) udp = udpParam;
    sni = (url.searchParams.get("sni") || "").trim();

    port = url.port ? Number(url.port) : defaultPort;
    parsedByUrl = Boolean(server);
  } catch {
    parsedByUrl = false;
  }

  if (!parsedByUrl) {
    let rest = match[2];
    const atIndex = rest.lastIndexOf("@");
    let userInfo = "";
    let hostPart = rest;
    if (atIndex >= 0) {
      userInfo = rest.slice(0, atIndex);
      hostPart = rest.slice(atIndex + 1);
    }

    const hashIdx = hostPart.indexOf("#");
    if (hashIdx >= 0) {
      fragment = tryDecode(hostPart.slice(hashIdx + 1)).trim();
      hostPart = hostPart.slice(0, hashIdx);
    }

    const queryIdx = hostPart.indexOf("?");
    if (queryIdx >= 0) {
      const qs = new URLSearchParams(hostPart.slice(queryIdx + 1));
      queryName = (qs.get("remarks") || qs.get("name") || "").trim();
      const tlsParam = parseBoolParam(qs.get("tls"));
      if (tlsParam !== null) tls = tlsParam;
      const skipParam = parseBoolParam(
        qs.get("skip-cert-verify") ?? qs.get("insecure"),
      );
      if (skipParam !== null) skipCertVerify = skipParam;
      const udpParam = parseBoolParam(qs.get("udp"));
      if (udpParam !== null) udp = udpParam;
      sni = (qs.get("sni") || "").trim();
      hostPart = hostPart.slice(0, queryIdx);
    }

    const slashIdx = hostPart.indexOf("/");
    if (slashIdx >= 0) {
      hostPart = hostPart.slice(0, slashIdx);
    }

    if (userInfo) {
      const colonIdx = userInfo.indexOf(":");
      if (colonIdx >= 0) {
        username = tryDecode(userInfo.slice(0, colonIdx));
        password = tryDecode(userInfo.slice(colonIdx + 1));
      } else {
        username = tryDecode(userInfo);
      }
    }

    const withPort =
      /^\[[^\]]+\]:\d+$/.test(hostPart) ||
      (!hostPart.startsWith("[") && /:\d+$/.test(hostPart))
        ? hostPart
        : `${hostPart}:${defaultPort}`;
    const ep = parseEndpoint(withPort);
    server = ep.host;
    port = ep.port;
  }

  const cleanServer = server.trim().replace(/^\[|\]$/g, "");
  const isV6Endpoint = isValidIPv6(cleanServer);
  const isDomainEndpoint = isValidDomain(cleanServer);
  const validHost =
    isValidIPv4(cleanServer) || isV6Endpoint || isDomainEndpoint;
  const validPort =
    port !== null && Number.isInteger(port) && port >= 1 && port <= 65535;
  const endpointRaw = isV6Endpoint
    ? `[${cleanServer}]:${port ?? ""}`
    : `${cleanServer}:${port ?? ""}`;

  return {
    kind,
    id: makeId(),
    enabled: true,
    name: deriveUrlProxyName(
      fragment,
      queryName,
      commentHint,
      cleanServer,
      fallbackIndex,
    ),
    source: source || "粘贴配置",
    server: cleanServer,
    port: validPort ? port : null,
    endpointRaw,
    endpointValid: validHost && validPort,
    isDomainEndpoint,
    isV6Endpoint,
    tls,
    skipCertVerify,
    udp,
    sni,
    username,
    password,
  };
}

interface RawBlock {
  leadingComments: string[];
  lines: string[];
}

export function parseImportConfigs(
  text: string,
  source: string,
  defaultMtu: number,
  existingCount = 0,
): ProxyNode[] {
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const blocks: RawBlock[] = [];
  const urlItems: Array<{ line: string; comment: string }> = [];
  let current: RawBlock | null = null;
  let pendingComments: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (!current) continue;
      continue;
    }

    if (/^\[interface\]$/i.test(trimmed)) {
      if (current) blocks.push(current);
      current = {
        leadingComments: pendingComments,
        lines: [trimmed],
      };
      pendingComments = [];
      continue;
    }

    if (trimmed.startsWith("#") || trimmed.startsWith(";")) {
      pendingComments.push(trimmed);
      continue;
    }

    // Standalone proxy link (e.g. https://user:pass@ur.io:7161 or socks5://...)
    if (PROXY_URL_RE.test(trimmed)) {
      if (current) {
        blocks.push(current);
        current = null;
      }
      urlItems.push({
        line: trimmed,
        comment: pickMeaningfulComment(pendingComments),
      });
      pendingComments = [];
      continue;
    }

    if (current) {
      if (pendingComments.length > 0) {
        if (current.leadingComments.length === 0) {
          current.leadingComments = pendingComments;
        }
        pendingComments = [];
      }
      current.lines.push(trimmed);
    } else {
      // Non-comment stray text clears stale leading comments
      pendingComments = [];
    }
  }

  if (current) blocks.push(current);

  const nodes: ProxyNode[] = [];
  const safeDefaultMtu =
    Number.isFinite(defaultMtu) && defaultMtu >= 576 && defaultMtu <= 1500
      ? Math.round(defaultMtu)
      : 1280;

  for (const block of blocks) {
    let section: "" | "interface" | "peer" = "";
    const ifaceValues: Record<string, string[]> = {};
    const peers: Record<string, string[]>[] = [];
    let activePeer: Record<string, string[]> | null = null;
    const ignoredAmnezia = new Set<string>();

    for (const line of block.lines) {
      const secMatch = /^\[([^\]]+)\]$/.exec(line);
      if (secMatch) {
        const name = secMatch[1].trim().toLowerCase();
        if (name === "peer") {
          section = "peer";
          activePeer = {};
          peers.push(activePeer);
        } else if (name === "interface") {
          section = "interface";
        } else {
          section = "";
        }
        continue;
      }

      const eqIndex = line.indexOf("=");
      if (eqIndex <= 0) continue;
      const key = line.slice(0, eqIndex).trim().toLowerCase();
      const rawValue = stripInlineComment(line.slice(eqIndex + 1));

      if (section === "interface") {
        if (AMNEZIA_KEYS.has(key)) {
          ignoredAmnezia.add(key.toUpperCase());
        } else {
          (ifaceValues[key] ??= []).push(rawValue);
        }
      } else if (section === "peer" && activePeer) {
        (activePeer[key] ??= []).push(rawValue);
      }
    }

    const getLast = (map: Record<string, string[]>, key: string) => {
      const arr = map[key];
      return arr && arr.length > 0 ? arr[arr.length - 1] : "";
    };

    const privateKey = getLast(ifaceValues, "privatekey");
    const { ipv4, ipv6 } = splitAddresses(ifaceValues.address ?? []);
    const dnsIps = splitDnsIps(ifaceValues.dns ?? []);
    const mtuRaw = getLast(ifaceValues, "mtu");
    const parsedMtu = mtuRaw ? Number(mtuRaw) : NaN;
    const mtuExplicit =
      Number.isInteger(parsedMtu) && parsedMtu >= 576 && parsedMtu <= 1500;
    const mtu = mtuExplicit ? parsedMtu : safeDefaultMtu;
    const ifaceReservedRaw = getLast(ifaceValues, "reserved");
    const commentHint = pickMeaningfulComment(block.leadingComments);

    const peerList = peers.length > 0 ? peers : [{}];
    peerList.forEach((peer, peerIndex) => {
      const publicKey = getLast(peer, "publickey");
      const presharedKey = getLast(peer, "presharedkey");
      const endpointRaw = getLast(peer, "endpoint");
      const endpoint = parseEndpoint(endpointRaw);
      const keepaliveRaw = getLast(peer, "persistentkeepalive");
      const parsedKa =
        keepaliveRaw && !/^off$/i.test(keepaliveRaw)
          ? Number(keepaliveRaw)
          : NaN;
      const keepalive =
        Number.isInteger(parsedKa) && parsedKa >= 0 ? parsedKa : null;
      const reservedRaw = getLast(peer, "reserved") || ifaceReservedRaw;
      const reservedResult = parseReserved(reservedRaw);
      const allowed = splitAllowedIps(peer.allowedips ?? []);

      nodes.push({
        kind: "wireguard",
        id: makeId(),
        enabled: true,
        name: deriveWgName(
          commentHint,
          source,
          endpoint.host,
          peerIndex,
          peerList.length,
          existingCount + nodes.length + 1,
        ),
        source: source || "粘贴配置",
        privateKey,
        publicKey,
        presharedKey,
        ip: ipv4,
        ipv6,
        dnsIps,
        server: endpoint.host,
        port: endpoint.port,
        endpointRaw,
        endpointValid: endpoint.valid,
        isDomainEndpoint: endpoint.isDomain,
        isV6Endpoint: endpoint.isV6,
        allowedIps: allowed.list,
        hasDefaultAllowedIps: allowed.hasDefault,
        mtu,
        mtuExplicit,
        keepalive,
        reserved: reservedResult.value,
        reservedRaw,
        reservedInvalid: reservedResult.invalid,
        ignoredAmnezia: Array.from(ignoredAmnezia),
      });
    });
  }

  for (const item of urlItems) {
    const parsedUrl = parseProxyUrlLine(
      item.line,
      item.comment,
      source,
      existingCount + nodes.length + 1,
    );
    if (parsedUrl) nodes.push(parsedUrl);
  }

  return nodes;
}

export function getDns64Servers(settings: ConverterSettings): string[] {
  if (settings.dns64Preset === "off") return [];
  if (settings.dns64Preset === "custom") {
    return settings.customDns64
      .split(/[\s,]+/)
      .map((s) => s.trim().replace(/^\[|\]$/g, ""))
      .filter(Boolean);
  }
  if (settings.dns64Preset === "auto") {
    return Array.from(
      new Set([
        ...DNS64_PRESETS.nat64.servers,
        ...DNS64_PRESETS.ztvi.servers,
      ]),
    );
  }
  return DNS64_PRESETS[settings.dns64Preset].servers;
}

function parseNameserverList(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
}

function getProxyServerNameservers(settings: ConverterSettings): string[] {
  return parseNameserverList(settings.proxyServerNameserver);
}

function getDirectNameservers(settings: ConverterSettings): string[] {
  return parseNameserverList(settings.directNameserver);
}

type DeduplicatedNode = ProxyNode & { finalName: string };

const EUROPE_NODE_RE = new RegExp(
  [
    "欧洲",
    "德国",
    "法国",
    "巴黎",
    "英国",
    "伦敦",
    "荷兰",
    "阿姆斯特丹",
    "瑞士",
    "苏黎世",
    "日内瓦",
    "瑞典",
    "斯德哥尔摩",
    "芬兰",
    "赫尔辛基",
    "挪威",
    "奥斯陆",
    "丹麦",
    "哥本哈根",
    "奥地利",
    "维也纳",
    "比利时",
    "布鲁塞尔",
    "捷克",
    "布拉格",
    "匈牙利",
    "布达佩斯",
    "爱尔兰",
    "都柏林",
    "意大利",
    "罗马",
    "米兰",
    "西班牙",
    "马德里",
    "巴塞罗那",
    "葡萄牙",
    "里斯本",
    "波兰",
    "华沙",
    "俄罗斯",
    "莫斯科",
    "圣彼得堡",
    "乌克兰",
    "基辅",
    "罗马尼亚",
    "布加勒斯特",
    "保加利亚",
    "索非亚",
    "希腊",
    "雅典",
    "卢森堡",
    "土耳其",
    "伊斯坦布尔",
    "法兰克福",
    "慕尼黑",
    "汉堡",
    "曼彻斯特",
    "爱丁堡",
    "马赛",
    "里昂",
    "\\b(?:europe|germany|france|paris|united kingdom|london|netherlands|amsterdam|switzerland|zurich|geneva|sweden|stockholm|finland|helsinki|norway|oslo|denmark|copenhagen|austria|vienna|belgium|brussels|czech|prague|hungary|budapest|ireland|dublin|italy|rome|milan|spain|madrid|barcelona|portugal|lisbon|poland|warsaw|russia|moscow|ukraine|kyiv|romania|bucharest|bulgaria|sofia|greece|athens|luxembourg|turkey|istanbul|frankfurt|munich|hamburg|manchester|edinburgh|marseille|lyon)\\b",
  ].join("|"),
  "i",
);

function isEuropeDns64Node(node: DeduplicatedNode): boolean {
  return EUROPE_NODE_RE.test(`${node.finalName} ${node.server}`);
}

function getNodeDns64Servers(
  node: DeduplicatedNode,
  settings: ConverterSettings,
  fallback: string[],
): string[] {
  if (settings.dns64Preset !== "auto") return fallback;
  const servers = isEuropeDns64Node(node)
    ? DNS64_PRESETS.nat64.servers
    : DNS64_PRESETS.ztvi.servers;
  return servers.filter((server) => isValidIPv6(server));
}

function getRemoteDnsIps(
  node: DeduplicatedNode,
  settings: ConverterSettings,
  dns64Servers: string[],
): string[] {
  if (!settings.remoteDnsResolve || node.kind !== "wireguard") return [];
  const nodeDns64Servers = getNodeDns64Servers(node, settings, dns64Servers);
  if (nodeDns64Servers.length > 0 && node.ipv6 && !node.ip) {
    return nodeDns64Servers;
  }
  return node.dnsIps;
}

function deduplicateNodes(nodes: ProxyNode[]): {
  list: DeduplicatedNode[];
  renamed: Array<{ from: string; to: string }>;
} {
  const counts = new Map<string, number>();
  const renamed: Array<{ from: string; to: string }> = [];
  const list = nodes.map((node) => {
    const base = node.name.trim() || "代理节点";
    const next = (counts.get(base) ?? 0) + 1;
    counts.set(base, next);
    if (next === 1) {
      return { ...node, finalName: base };
    }
    const finalName = `${base}-${next}`;
    renamed.push({ from: base, to: finalName });
    return { ...node, finalName };
  });
  return { list, renamed };
}

function yStr(value: string): string {
  if (value === "") return '""';
  if (
    /^[a-zA-Z0-9._\-/+@]+$/.test(value) &&
    !/^(true|false|null|yes|no|on|off|~)$/i.test(value) &&
    !/^-?\d+(\.\d+)?$/.test(value) &&
    !value.startsWith("-")
  ) {
    return value;
  }
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function yRule(rule: string): string {
  if (/[:#[\]{}"'`]|^\s|\s$/.test(rule)) {
    return `"${rule.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return rule;
}

function buildProxyObject(
  node: DeduplicatedNode,
  settings: ConverterSettings,
  dns64Servers: string[],
): Record<string, unknown> {
  if (node.kind === "wireguard") {
    const obj: Record<string, unknown> = {
      name: node.finalName,
      type: "wireguard",
      server: node.server || "",
      port: node.port ?? 51820,
    };
    if (node.ip) obj.ip = node.ip;
    if (node.ipv6) obj.ipv6 = node.ipv6;
    obj["public-key"] = node.publicKey;
    obj["private-key"] = node.privateKey;
    if (node.presharedKey) obj["pre-shared-key"] = node.presharedKey;
    if (node.reserved) obj.reserved = node.reserved;
    if (!node.hasDefaultAllowedIps && node.allowedIps.length > 0) {
      obj["allowed-ips"] = node.allowedIps;
    }
    obj.udp = true;
    obj.mtu = node.mtu || settings.defaultMtu;
    if (settings.wireGuardBbr) {
      obj["ip-stack"] = {
        mode: "auto",
        "congestion-controller": "bbr",
      };
    }
    if (settings.remoteDnsResolve) {
      obj["remote-dns-resolve"] = true;
      const remoteDnsIps = getRemoteDnsIps(node, settings, dns64Servers);
      if (remoteDnsIps.length > 0) {
        obj.dns = remoteDnsIps;
      }
    }
    const ka =
      node.keepalive !== null ? node.keepalive : settings.defaultKeepalive;
    if (ka !== null && ka > 0) {
      obj["persistent-keepalive"] = ka;
    }
    return obj;
  }

  const obj: Record<string, unknown> = {
    name: node.finalName,
    type: node.kind,
    server: node.server || "",
    port: node.port ?? (node.tls ? 443 : node.kind === "socks5" ? 1080 : 80),
  };
  if (node.username) obj.username = node.username;
  if (node.password) obj.password = node.password;
  if (node.kind === "http") {
    obj.tls = node.tls;
  } else if (node.tls) {
    obj.tls = true;
  }
  if (node.tls && node.skipCertVerify) obj["skip-cert-verify"] = true;
  if (node.tls && node.sni) obj.sni = node.sni;
  if (node.kind === "socks5" && node.udp) obj.udp = true;
  return obj;
}

function buildProxyYaml(
  node: DeduplicatedNode,
  settings: ConverterSettings,
  dns64Servers: string[],
): string {
  if (node.kind === "wireguard") {
    const lines: string[] = [
      `  - name: ${yStr(node.finalName)}`,
      `    type: wireguard`,
      `    server: ${yStr(node.server || "")}`,
      `    port: ${node.port ?? 51820}`,
    ];
    if (node.ip) lines.push(`    ip: ${yStr(node.ip)}`);
    if (node.ipv6) lines.push(`    ipv6: ${yStr(node.ipv6)}`);
    lines.push(`    public-key: ${yStr(node.publicKey)}`);
    lines.push(`    private-key: ${yStr(node.privateKey)}`);
    if (node.presharedKey) {
      lines.push(`    pre-shared-key: ${yStr(node.presharedKey)}`);
    }
    if (node.reserved) {
      lines.push(`    reserved: [${node.reserved.join(", ")}]`);
    }
    if (!node.hasDefaultAllowedIps && node.allowedIps.length > 0) {
      lines.push(
        `    allowed-ips: [${node.allowedIps.map((cidr) => yStr(cidr)).join(", ")}]`,
      );
    }
    lines.push(`    udp: true`);
    lines.push(`    mtu: ${node.mtu || settings.defaultMtu}`);
    if (settings.wireGuardBbr) {
      lines.push(`    ip-stack:`);
      lines.push(`      mode: auto`);
      lines.push(`      congestion-controller: bbr`);
    }
    if (settings.remoteDnsResolve) {
      lines.push(`    remote-dns-resolve: true`);
      const remoteDnsIps = getRemoteDnsIps(node, settings, dns64Servers);
      if (remoteDnsIps.length > 0) {
        lines.push(
          `    dns: [${remoteDnsIps.map((ip) => yStr(ip)).join(", ")}]`,
        );
      }
    }
    const ka =
      node.keepalive !== null ? node.keepalive : settings.defaultKeepalive;
    if (ka !== null && ka > 0) {
      lines.push(`    persistent-keepalive: ${ka}`);
    }
    return lines.join("\n");
  }

  const lines: string[] = [
    `  - name: ${yStr(node.finalName)}`,
    `    type: ${node.kind}`,
    `    server: ${yStr(node.server || "")}`,
    `    port: ${node.port ?? (node.tls ? 443 : node.kind === "socks5" ? 1080 : 80)}`,
  ];
  if (node.username) lines.push(`    username: ${yStr(node.username)}`);
  if (node.password) lines.push(`    password: ${yStr(node.password)}`);
  if (node.kind === "http") {
    lines.push(`    tls: ${node.tls ? "true" : "false"}`);
  } else if (node.tls) {
    lines.push(`    tls: true`);
  }
  if (node.tls && node.skipCertVerify) {
    lines.push(`    skip-cert-verify: true`);
  }
  if (node.tls && node.sni) {
    lines.push(`    sni: ${yStr(node.sni)}`);
  }
  if (node.kind === "socks5" && node.udp) {
    lines.push(`    udp: true`);
  }
  return lines.join("\n");
}

export function generateOutput(
  nodes: ProxyNode[],
  settings: ConverterSettings,
  mode: ExportMode,
): GenerateResult {
  const enabledRaw = nodes.filter((n) => n.enabled);
  const { list: enabledNodes, renamed } = deduplicateNodes(enabledRaw);
  const diagnostics: Diagnostic[] = [];

  if (enabledNodes.length === 0) {
    return {
      code: "",
      diagnostics: [],
      enabledCount: 0,
      lineCount: 0,
    };
  }

  const groupName = settings.groupName.trim() || "节点选择";
  const mixedPort = Math.min(
    65535,
    Math.max(1, Math.round(settings.mixedPort || 7897)),
  );
  const ipv6Timeout = Math.max(0, Math.round(settings.ipv6Timeout || 100));
  const configuredDns64 = getDns64Servers(settings);
  const dns64Servers = configuredDns64.filter((server) => isValidIPv6(server));
  const proxyServerNs = getProxyServerNameservers(settings);
  const directNs = getDirectNameservers(settings);
  const effectiveRespectRules =
    settings.respectRules && proxyServerNs.length > 0;
  const hasDomainEndpoint = enabledNodes.some((n) => n.isDomainEndpoint);
  const wgNodes = enabledNodes.filter(
    (n): n is WireGuardNode & { finalName: string } => n.kind === "wireguard",
  );
  const urlNodes = enabledNodes.filter(
    (n): n is UrlProxyNode & { finalName: string } => n.kind !== "wireguard",
  );
  const pureV6Nodes = wgNodes.filter((n) => Boolean(n.ipv6 && !n.ip));

  // --- Validation & Diagnostics ---
  const badKeyNodes: string[] = [];
  const badEndpointNodes: string[] = [];
  const missingIpNodes: string[] = [];
  const badReservedNodes: string[] = [];
  const highMtuNodes: Array<WireGuardNode & { finalName: string }> = [];
  const amneziaParts: string[] = [];
  const skipCertNodes: string[] = [];

  for (const n of enabledNodes) {
    if (!n.endpointValid) badEndpointNodes.push(n.finalName);
    if (n.kind === "wireguard") {
      const keyOk =
        isValidWgKey(n.privateKey) &&
        isValidWgKey(n.publicKey) &&
        (!n.presharedKey || isValidWgKey(n.presharedKey));
      if (!keyOk) badKeyNodes.push(n.finalName);
      if (!n.ip && !n.ipv6) missingIpNodes.push(n.finalName);
      if (n.reservedInvalid) badReservedNodes.push(n.finalName);
      if (n.ipv6 && n.mtu > 1280) highMtuNodes.push(n);
      if (n.ignoredAmnezia.length > 0) {
        amneziaParts.push(`${n.finalName} (${n.ignoredAmnezia.join(", ")})`);
      }
    } else if (n.tls && n.skipCertVerify) {
      skipCertNodes.push(n.finalName);
    }
  }

  if (badKeyNodes.length > 0) {
    diagnostics.push({
      id: "bad-keys",
      level: "error",
      text: `密钥格式异常（应为 32 字节 Base64）：${badKeyNodes.join("、")}`,
    });
  }
  if (badEndpointNodes.length > 0) {
    diagnostics.push({
      id: "bad-endpoint",
      level: "error",
      text: `服务器地址或端口无效：${badEndpointNodes.join("、")}`,
    });
  }
  if (missingIpNodes.length > 0) {
    diagnostics.push({
      id: "missing-ip",
      level: "error",
      text: `缺少隧道 Address（IPv4 或 IPv6）：${missingIpNodes.join("、")}`,
    });
  }
  if (badReservedNodes.length > 0) {
    diagnostics.push({
      id: "bad-reserved",
      level: "warn",
      text: `Reserved 格式无法识别（需 3 个字节或 4 位 Base64），已忽略：${badReservedNodes.join("、")}`,
    });
  }

  if (mode === "full") {
    if (hasDomainEndpoint && proxyServerNs.length === 0) {
      diagnostics.push({
        id: "domain-no-psns",
        level: "error",
        text: "存在域名节点地址但代理节点 DNS（proxy-server-nameserver）为空，可能导致 DNS 循环或 TLS 握手失败。",
      });
    } else if (settings.respectRules && proxyServerNs.length === 0) {
      diagnostics.push({
        id: "respect-rules-guard",
        level: "warn",
        text: "代理节点 DNS（proxy-server-nameserver）为空，已自动省略 respect-rules 以避免 Mihomo 校验报错。",
      });
    }

    if (pureV6Nodes.length > 0 && !settings.ipv6) {
      diagnostics.push({
        id: "ipv6-disabled-with-v6-nodes",
        level: "warn",
        text: "已关闭 IPv6，但存在纯 IPv6 隧道节点；请开启 IPv6，否则这些节点可能无法连接。",
      });
    }

    if (pureV6Nodes.length > 0 && dns64Servers.length === 0) {
      diagnostics.push({
        id: "pure-v6-dns64",
        level: "warn",
        text: `检测到纯 IPv6 隧道（${pureV6Nodes.map((n) => n.finalName).join("、")}），建议开启 DNS64 / NAT64 以访问纯 IPv4 站点。`,
        action: { type: "enable-dns64" },
      });
    }

    if (settings.dns64Preset === "custom") {
      const badDns64 = configuredDns64.filter((s) => !isValidIPv6(s));
      if (configuredDns64.length === 0) {
        diagnostics.push({
          id: "empty-custom-dns64",
          level: "warn",
          text: "已选择自定义 DNS64 但未填写服务器地址。",
        });
      } else if (badDns64.length > 0) {
        diagnostics.push({
          id: "bad-custom-dns64",
          level: "warn",
          text: `自定义 DNS64 含非 IPv6 地址：${badDns64.join(", ")}`,
        });
      }
    }

    if (pureV6Nodes.length > 0 && dns64Servers.length > 0) {
      if (settings.remoteDnsResolve) {
        const appliedDns64 = Array.from(
          new Set(
            pureV6Nodes.flatMap((node) =>
              getNodeDns64Servers(node, settings, dns64Servers),
            ),
          ),
        );
        diagnostics.push({
          id: "dns64-applied",
          level: "info",
          text: `已为纯 IPv6 隧道写入节点 DNS64：${appliedDns64.join(", ")}。`,
        });
      } else {
        diagnostics.push({
          id: "dns64-requires-remote-dns",
          level: "warn",
          text: "纯 IPv6 隧道需要开启远端 DNS 解析，节点 DNS64 才会生效；当前已关闭，可能导致 IPv4 站点无法访问。",
        });
      }
    } else if (
      pureV6Nodes.length === 0 &&
      dns64Servers.length > 0 &&
      settings.dns64Preset !== "auto"
    ) {
      diagnostics.push({
        id: "dns64-unused",
        level: "info",
        text: "已选择 DNS64，但当前没有纯 IPv6 WireGuard 节点，不会写入节点 DNS。",
      });
    }
  }

  if (mode !== "proxies" && groupName.includes(",")) {
    diagnostics.push({
      id: "group-comma",
      level: "warn",
      text: "策略组名称包含英文逗号，可能导致分流规则解析异常。",
    });
  }

  if (highMtuNodes.length > 0) {
    diagnostics.push({
      id: "high-mtu",
      level: "warn",
      text: `IPv6 隧道建议将 MTU 设为 1280（当前：${highMtuNodes.map((n) => `${n.finalName} ${n.mtu}`).join("、")}）。`,
      action: { type: "fix-mtu", nodeIds: highMtuNodes.map((n) => n.id) },
    });
  }

  if (skipCertNodes.length > 0) {
    diagnostics.push({
      id: "skip-cert",
      level: "info",
      text: `已开启 skip-cert-verify（仅建议用于自签名证书调试）：${skipCertNodes.join("、")}`,
    });
  }

  if (urlNodes.length > 0 && mode === "full" && proxyServerNs.length > 0 && hasDomainEndpoint) {
    diagnostics.push({
      id: "url-domain-ns",
      level: "info",
      text: `域名入口已自动配套代理节点 DNS（proxy-server-nameserver）：${proxyServerNs.join(", ")}。`,
    });
  }

  if (renamed.length > 0) {
    diagnostics.push({
      id: "renamed",
      level: "info",
      text: `节点重名已自动去重：${renamed.map((r) => `${r.from} → ${r.to}`).join("；")}`,
    });
  }

  if (amneziaParts.length > 0) {
    diagnostics.push({
      id: "amnezia",
      level: "info",
      text: `已忽略标准 WireGuard 不支持的 AmneziaWG 混淆字段：${amneziaParts.join("；")}`,
    });
  }

  const hasIssue = diagnostics.some(
    (d) => d.level === "error" || d.level === "warn",
  );
  if (!hasIssue) {
    diagnostics.unshift({
      id: "all-ok",
      level: "ok",
      text: `校验通过 · ${enabledNodes.length} 个节点已就绪`,
    });
  }

  // --- Output Generation ---
  let code = "";

  if (mode === "proxies") {
    code = [
      `proxies:`,
      enabledNodes
        .map((n) => buildProxyYaml(n, settings, dns64Servers))
        .join("\n\n"),
    ].join("\n");
  } else if (mode === "script") {
    const proxyObjects = enabledNodes.map((n) =>
      buildProxyObject(n, settings, dns64Servers),
    );
    const jsonProxies = JSON.stringify(proxyObjects, null, 2)
      .split("\n")
      .map((line, index) => (index === 0 ? line : `  ${line}`))
      .join("\n");
    const groupType = settings.groupType;
    const extraFields =
      groupType === "select"
        ? `      proxies: [...proxyNames, "DIRECT"],`
        : [
            `      url: "https://www.gstatic.com/generate_204",`,
            `      interval: 300,`,
            ...(groupType === "url-test" ? [`      tolerance: 50,`] : []),
            `      proxies: proxyNames,`,
          ].join("\n");

    code = [
      `// Clash Verge Rev 全局扩展脚本`,
      `function main(config) {`,
      `  const customProxies = ${jsonProxies};`,
      `  const proxyNames = customProxies.map((item) => item.name);`,
      ``,
      `  config.proxies = [`,
      `    ...customProxies,`,
      `    ...(config.proxies || []).filter((item) => !proxyNames.includes(item.name)),`,
      `  ];`,
      ``,
      `  config["proxy-groups"] = config["proxy-groups"] || [];`,
      `  const groupName = ${JSON.stringify(groupName)};`,
      `  const existing = config["proxy-groups"].find((g) => g.name === groupName);`,
      `  if (existing && Array.isArray(existing.proxies)) {`,
      `    existing.proxies = [`,
      `      ...proxyNames,`,
      `      ...existing.proxies.filter((name) => !proxyNames.includes(name)),`,
      `    ];`,
      `  } else {`,
      `    config["proxy-groups"].unshift({`,
      `      name: groupName,`,
      `      type: ${JSON.stringify(groupType)},`,
      extraFields,
      `    });`,
      `  }`,
      ``,
      `  return config;`,
      `}`,
    ].join("\n");
  } else {
    const proxyBlock = [
      `proxies:`,
      enabledNodes
        .map((n) => buildProxyYaml(n, settings, dns64Servers))
        .join("\n\n"),
    ].join("\n");

    const groupEntries = enabledNodes.map((n) => n.finalName);
    if (settings.groupType === "select" && !groupEntries.includes("DIRECT")) {
      groupEntries.push("DIRECT");
    }

    const groupLines = [
      `proxy-groups:`,
      `  - name: ${yStr(groupName)}`,
      `    type: ${settings.groupType}`,
      ...(settings.groupType !== "select"
        ? [
            `    url: "https://www.gstatic.com/generate_204"`,
            `    interval: 300`,
            ...(settings.groupType === "url-test"
              ? [`    tolerance: 50`]
              : []),
          ]
        : []),
      `    proxies:`,
      ...groupEntries.map((name) => `      - ${yStr(name)}`),
    ];

    const bootstrapNs = ["223.5.5.5", "119.29.29.29"];
    const nameservers = [
      "https://dns.alidns.com/dns-query",
      "https://doh.pub/dns-query",
    ];
    const emitProxyServerNs = proxyServerNs.length > 0;

    const dnsLines = [
      `dns:`,
      `  enable: true`,
      `  cache-algorithm: arc`,
      `  ipv6: ${settings.ipv6 ? "true" : "false"}`,
      ...(settings.ipv6 ? [`  ipv6-timeout: ${ipv6Timeout}`] : []),
      `  enhanced-mode: fake-ip`,
      `  fake-ip-range: 198.18.0.1/16`,
      `  fake-ip-filter:`,
      `    - "*.lan"`,
      `    - "*.local"`,
      `    - "localhost.ptlogin2.qq.com"`,
      `    - "+.msftconnecttest.com"`,
      `    - "+.msftncsi.com"`,
      ...(effectiveRespectRules ? [`  respect-rules: true`] : []),
      `  default-nameserver:`,
      ...bootstrapNs.map((ns) => `    - ${yStr(ns)}`),
      ...(emitProxyServerNs
        ? [
            `  proxy-server-nameserver:`,
            ...proxyServerNs.map((ns) => `    - ${yStr(ns)}`),
          ]
        : []),
      ...(directNs.length > 0
        ? [
            `  direct-nameserver:`,
            ...directNs.map((ns) => `    - ${yStr(ns)}`),
          ]
        : []),
      `  nameserver:`,
      ...nameservers.map((ns) => `    - ${yStr(ns)}`),
    ];

    const snifferLines = [
      `sniffer:`,
      `  enable: true`,
      `  force-dns-mapping: true`,
      `  parse-pure-ip: true`,
      `  override-destination: true`,
      `  sniff:`,
      `    HTTP:`,
      `      ports: [80, 8080-8880]`,
      `      override-destination: true`,
      `    TLS:`,
      `      ports: [443, 8443]`,
      `    QUIC:`,
      `      ports: [443, 8443]`,
      `  skip-domain:`,
      `    - "Mijia Cloud"`,
      `    - "+.push.apple.com"`,
    ];

    const sections: string[] = [
      `mixed-port: ${mixedPort}`,
      `allow-lan: false`,
      `mode: rule`,
      `log-level: info`,
      `ipv6: ${settings.ipv6 ? "true" : "false"}`,
      `unified-delay: true`,
      `tcp-concurrent: true`,
      `find-process-mode: ${settings.findProcessMode}`,
      ``,
      `profile:`,
      `  store-selected: ${settings.storeSelected ? "true" : "false"}`,
      `  store-fake-ip: true`,
      ``,
      snifferLines.join("\n"),
      ``,
      dnsLines.join("\n"),
      ``,
      proxyBlock,
      ``,
      groupLines.join("\n"),
    ];

    if (settings.ruleMode === "loyalsoldier") {
      sections.push(
        ``,
        [
          `rule-providers:`,
          `  reject:`,
          `    type: http`,
          `    behavior: domain`,
          `    url: "https://cdn.jsdelivr.net/gh/Loyalsoldier/clash-rules@release/reject.txt"`,
          `    path: ./ruleset/reject.yaml`,
          `    interval: 86400`,
          `  private:`,
          `    type: http`,
          `    behavior: domain`,
          `    url: "https://cdn.jsdelivr.net/gh/Loyalsoldier/clash-rules@release/private.txt"`,
          `    path: ./ruleset/private.yaml`,
          `    interval: 86400`,
          `  applications:`,
          `    type: http`,
          `    behavior: classical`,
          `    url: "https://cdn.jsdelivr.net/gh/Loyalsoldier/clash-rules@release/applications.txt"`,
          `    path: ./ruleset/applications.yaml`,
          `    interval: 86400`,
          `  direct:`,
          `    type: http`,
          `    behavior: domain`,
          `    url: "https://cdn.jsdelivr.net/gh/Loyalsoldier/clash-rules@release/direct.txt"`,
          `    path: ./ruleset/direct.yaml`,
          `    interval: 86400`,
          `  cncidr:`,
          `    type: http`,
          `    behavior: ipcidr`,
          `    url: "https://cdn.jsdelivr.net/gh/Loyalsoldier/clash-rules@release/cncidr.txt"`,
          `    path: ./ruleset/cncidr.yaml`,
          `    interval: 86400`,
          `  lancidr:`,
          `    type: http`,
          `    behavior: ipcidr`,
          `    url: "https://cdn.jsdelivr.net/gh/Loyalsoldier/clash-rules@release/lancidr.txt"`,
          `    path: ./ruleset/lancidr.yaml`,
          `    interval: 86400`,
          `  proxy:`,
          `    type: http`,
          `    behavior: domain`,
          `    url: "https://cdn.jsdelivr.net/gh/Loyalsoldier/clash-rules@release/proxy.txt"`,
          `    path: ./ruleset/proxy.yaml`,
          `    interval: 86400`,
          `  gfw:`,
          `    type: http`,
          `    behavior: domain`,
          `    url: "https://cdn.jsdelivr.net/gh/Loyalsoldier/clash-rules@release/gfw.txt"`,
          `    path: ./ruleset/gfw.yaml`,
          `    interval: 86400`,
          `  tld-not-cn:`,
          `    type: http`,
          `    behavior: domain`,
          `    url: "https://cdn.jsdelivr.net/gh/Loyalsoldier/clash-rules@release/tld-not-cn.txt"`,
          `    path: ./ruleset/tld-not-cn.yaml`,
          `    interval: 86400`,
          `  telegramcidr:`,
          `    type: http`,
          `    behavior: ipcidr`,
          `    url: "https://cdn.jsdelivr.net/gh/Loyalsoldier/clash-rules@release/telegramcidr.txt"`,
          `    path: ./ruleset/telegramcidr.yaml`,
          `    interval: 86400`,
        ].join("\n"),
        ``,
        [
          `rules:`,
          `  - RULE-SET,private,DIRECT`,
          `  - RULE-SET,reject,REJECT`,
          `  - RULE-SET,applications,DIRECT`,
          `  - RULE-SET,direct,DIRECT`,
          `  - ${yRule(`RULE-SET,proxy,${groupName}`)}`,
          `  - ${yRule(`RULE-SET,gfw,${groupName}`)}`,
          `  - ${yRule(`RULE-SET,tld-not-cn,${groupName}`)}`,
          `  - RULE-SET,lancidr,DIRECT,no-resolve`,
          `  - GEOIP,LAN,DIRECT,no-resolve`,
          `  - RULE-SET,cncidr,DIRECT`,
          `  - ${yRule(`RULE-SET,telegramcidr,${groupName}`)},no-resolve`,
          `  - GEOIP,CN,DIRECT`,
          `  - ${yRule(`MATCH,${groupName}`)}`,
        ].join("\n"),
      );
    } else if (settings.ruleMode === "builtin") {
      sections.push(
        ``,
        [
          `rules:`,
          `  - DOMAIN-SUFFIX,cn,DIRECT`,
          `  - IP-CIDR,127.0.0.0/8,DIRECT,no-resolve`,
          `  - IP-CIDR,192.168.0.0/16,DIRECT,no-resolve`,
          `  - IP-CIDR,10.0.0.0/8,DIRECT,no-resolve`,
          `  - IP-CIDR,172.16.0.0/12,DIRECT,no-resolve`,
          `  - GEOIP,LAN,DIRECT,no-resolve`,
          `  - GEOIP,CN,DIRECT`,
          `  - ${yRule(`MATCH,${groupName}`)}`,
        ].join("\n"),
      );
    } else {
      sections.push(
        ``,
        [
          `rules:`,
          `  - GEOIP,LAN,DIRECT,no-resolve`,
          `  - ${yRule(`MATCH,${groupName}`)}`,
        ].join("\n"),
      );
    }

    code = sections.join("\n");
  }

  return {
    code,
    diagnostics,
    enabledCount: enabledNodes.length,
    lineCount: code ? code.split("\n").length : 0,
  };
}

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

function highlightYamlScalar(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return escapeHtml(value);
  if (/^(true|false|null)$/i.test(trimmed)) {
    return `<span class="json-token-bool">${escapeHtml(value)}</span>`;
  }
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return `<span class="json-token-number">${escapeHtml(value)}</span>`;
  }
  if (
    /^".*"$/.test(trimmed) ||
    /^'.*'$/.test(trimmed) ||
    /^\[.*\]$/.test(trimmed)
  ) {
    return `<span class="json-token-string">${escapeHtml(value)}</span>`;
  }
  return escapeHtml(value);
}

export function highlightOutput(code: string, mode: ExportMode): string {
  if (!code) return "";
  if (mode === "script") {
    const tokenRe =
      /(\/\/[^\n]*)|("(?:\\.|[^"\\])*")|\b(function|const|let|if|else|return)\b|\b(true|false|null)\b|\b(\d+)\b/g;
    let html = "";
    let last = 0;
    for (const m of code.matchAll(tokenRe)) {
      const idx = m.index ?? 0;
      html += escapeHtml(code.slice(last, idx));
      const [full, comment, str, kw, bool, num] = m;
      if (comment !== undefined) {
        html += `<span class="wg-token-comment">${escapeHtml(comment)}</span>`;
      } else if (str !== undefined) {
        html += `<span class="json-token-string">${escapeHtml(str)}</span>`;
      } else if (kw !== undefined) {
        html += `<span class="json-token-key">${escapeHtml(kw)}</span>`;
      } else if (bool !== undefined) {
        html += `<span class="json-token-bool">${escapeHtml(bool)}</span>`;
      } else if (num !== undefined) {
        html += `<span class="json-token-number">${escapeHtml(num)}</span>`;
      }
      last = idx + full.length;
    }
    html += escapeHtml(code.slice(last));
    return html;
  }

  return code
    .split("\n")
    .map((line) => {
      if (/^\s*#/.test(line)) {
        return `<span class="wg-token-comment">${escapeHtml(line)}</span>`;
      }
      if (/^[a-zA-Z0-9_-]+:\s*$/.test(line)) {
        return `<span class="wg-token-section">${escapeHtml(line)}</span>`;
      }
      const kv = /^(\s*(?:-\s+)?)([a-zA-Z0-9_-]+)(:\s*)(.*)$/.exec(line);
      if (kv) {
        const [, indent, key, colon, val] = kv;
        return `${escapeHtml(indent)}<span class="json-token-key">${escapeHtml(key)}</span><span class="json-token-punct">${escapeHtml(colon)}</span>${highlightYamlScalar(val)}`;
      }
      const listItem = /^(\s*-\s+)(.+)$/.exec(line);
      if (listItem) {
        return `${escapeHtml(listItem[1])}${highlightYamlScalar(listItem[2])}`;
      }
      return escapeHtml(line);
    })
    .join("\n");
}
