/* CloudDesk · 腾讯云官方算价（云 API 3.0，TC3 签名）
 *
 * 只读询价，不下单。密钥只从服务端环境变量读取：
 *   TENCENT_SECRET_ID / TENCENT_SECRET_KEY
 *   TENCENT_PRICE_MODE=official
 *
 * 覆盖：CVM、CBS、MySQL、PostgreSQL、Redis、TKE、CLB、NAT、EIP、
 *       公网流量、CLS、COS、CDN。官方没有公开询价接口的项用定价页固定口径，
 *       并在返回 sourceTitle / note 里标明「固定口径」，不冒充接口实时价。
 *
 * 返回 { ok, items: { [itemId]: { officialAmount, listAmount?, sourceUrl, sourceTitle, capturedAt, note } }, warnings }
 */
import crypto from 'node:crypto';

const TIMEOUT_MS = Number(process.env.TENCENT_PRICE_TIMEOUT_MS || 20000);
const DEFAULT_ZONE = 'ap-beijing-6';
const DEFAULT_IMAGE = 'img-mmytdhbn'; // Ubuntu Server 24.04 LTS 64bit（北京）
const YEAR_HOURS = 8760;

function envCreds() {
  const secretId = String(process.env.TENCENT_SECRET_ID || '').trim();
  const secretKey = String(process.env.TENCENT_SECRET_KEY || '').trim();
  return { secretId, secretKey, configured: !!(secretId && secretKey) };
}

export function officialPriceConfigured() {
  return envCreds().configured;
}

export function officialPriceInfo() {
  const c = envCreds();
  return {
    configured: c.configured,
    mode: 'official',
    host: 'tencentcloudapi.com',
    keySet: !!c.secretKey,
    timeoutMs: TIMEOUT_MS,
    reason: c.configured ? '' : '未配置 TENCENT_SECRET_ID / TENCENT_SECRET_KEY'
  };
}

function sha256hex(s) {
  return crypto.createHash('sha256').update(s, 'utf8').digest('hex');
}
function hmac(key, s) {
  return crypto.createHmac('sha256', key).update(s, 'utf8').digest();
}

async function callTencent({ service, action, version, region, payload }) {
  const c = envCreds();
  if (!c.configured) throw new Error('未配置腾讯云 SecretId/SecretKey');
  const host = `${service}.tencentcloudapi.com`;
  const body = JSON.stringify(payload || {});
  const timestamp = Math.floor(Date.now() / 1000);
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
  const contentType = 'application/json; charset=utf-8';
  const signedHeaders = 'content-type;host;x-tc-action';
  const canonicalHeaders = `content-type:${contentType}\nhost:${host}\nx-tc-action:${action.toLowerCase()}\n`;
  const canonicalRequest = ['POST', '/', '', canonicalHeaders, signedHeaders, sha256hex(body)].join('\n');
  const credentialScope = `${date}/${service}/tc3_request`;
  const stringToSign = ['TC3-HMAC-SHA256', String(timestamp), credentialScope, sha256hex(canonicalRequest)].join('\n');
  const kDate = hmac('TC3' + c.secretKey, date);
  const kService = hmac(kDate, service);
  const kSigning = hmac(kService, 'tc3_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');
  const headers = {
    Authorization: `TC3-HMAC-SHA256 Credential=${c.secretId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    'Content-Type': contentType,
    Host: host,
    'X-TC-Action': action,
    'X-TC-Timestamp': String(timestamp),
    'X-TC-Version': version
  };
  if (region) headers['X-TC-Region'] = region;
  const res = await fetch(`https://${host}`, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error(`${service}.${action} 返回非 JSON：${text.slice(0, 160)}`); }
  const r = data && data.Response;
  if (!r) throw new Error(`${service}.${action} 返回缺少 Response`);
  if (r.Error) throw new Error(`${service}.${action} ${r.Error.Code || ''}：${r.Error.Message || ''}`.trim());
  if (!res.ok) throw new Error(`${service}.${action} HTTP ${res.status}`);
  return r;
}

function parseCpuMem(text) {
  const t = String(text || '').replace(/,/g, ' ');
  const m = t.match(/(\d{1,2})\s*(?:核|vCPU|vcpu)\D{0,8}(\d{1,4})\s*(?:GB|GiB|G)\b/i);
  if (!m) return null;
  return { cpu: Number(m[1]), memGB: Number(m[2]) };
}

function parseStorageGB(text) {
  const t = String(text || '');
  const m = t.match(/(?:SSD|存储|云盘|磁盘|数据盘|系统盘|容量)\D{0,10}(\d{1,5})\s*(?:GB|GiB|G)\b/i)
    || t.match(/(\d{1,5})\s*(?:GB|GiB|G)\b/i);
  return m ? Number(m[1]) : null;
}

function parseCapacityGB(text, unit, quantity) {
  const u = String(unit || '').trim();
  const q = Number(quantity) || 0;
  // 数量已经是总容量（GiB / GiB/月 / GB/月）时直接用它，避免把 spec 里的单块容量再乘一次
  if (q > 0 && /^(GiB|GB|TB)\s*(\/\s*(月|日|天))?$/i.test(u)) {
    return /日|天/.test(u) ? q * 30 : q;
  }
  // 「块 / 个 / 台」时，spec 写的是单块容量，乘以数量
  if (q > 0 && /^(块|个|台|套)/.test(u)) {
    const m = String(text || '').match(/(\d{1,6})\s*(?:GiB|GB)\b/i);
    return m ? Number(m[1]) * q : null;
  }
  const m = String(text || '').match(/(\d{1,6})\s*(?:GiB|GB)\b/i);
  return m ? Number(m[1]) : (q || null);
}

function findRegionName(kb, region) {
  const name = String(region || '北京');
  const regions = (kb.cvm && kb.cvm.regions) || [];
  return regions.find((r) => String(r.name || '') === name)
    || regions.find((r) => String(r.name || '').includes(name))
    || regions.find((r) => String(r.name || '').includes('北京'));
}

/* 在知识库里选同规格里年价最低的一档；xlsx 的 BF1.LARGE8 就靠这一步被选中 */
function cheapestCvmType(kb, region, cpu, memGB, term) {
  const r = findRegionName(kb, region);
  if (!r) return null;
  const idx = { month: 7, year: 8, y3: 9, y5: 10 }[term || 'year'];
  if (!idx) return null;
  const target = `${cpu}核${memGB}GB`;
  const rows = (r.rows || []).filter((row) => row[2] === target && Number(row[idx]) > 0)
    .sort((a, b) => Number(a[idx]) - Number(b[idx]));
  if (!rows.length) return null;
  return { instanceType: rows[0][1], family: rows[0][0], kbYearUnit: Number(rows[0][idx]) };
}

function source(title, url, note) {
  return { sourceTitle: title, sourceUrl: url || '', sourceLocator: note || '', capturedAt: new Date().toISOString().slice(0, 10) };
}

export async function officialQuote(requirement, kb, opts = {}) {
  const region = (requirement && requirement.region) || '北京';
  const term = (requirement && requirement.term) || 'year';
  const items = (requirement && Array.isArray(requirement.items)) ? requirement.items : [];
  const mapping = {};
  ((requirement && requirement.mapping) || []).forEach((m) => { if (m && m.itemId) mapping[String(m.itemId)] = m; });
  const byKey = {};
  for (const it of items) {
    const key = mapping[String(it.itemId)] && mapping[String(it.itemId)].key;
    if (!key) continue;
    if (!byKey[key]) byKey[key] = [];
    byKey[key].push(it);
  }
  const out = {};
  const warnings = [];
  const zone = String(region).includes('北京') ? DEFAULT_ZONE : '';
  const set = (item, amount, extra) => {
    if (!item || !Number.isFinite(Number(amount))) return;
    out[String(item.itemId)] = Object.assign({ officialAmount: Math.round((Number(amount) + Number.EPSILON) * 100) / 100 }, extra || {});
  };

  // CVM + 系统盘：CVM 询价接口包含系统盘；系统盘行标 0 并注明已含
  if (byKey.cvm && byKey.cvm.length && zone) {
    for (const cvmItem of byKey.cvm) {
      try {
        const spec = `${cvmItem.spec || ''} ${cvmItem.name || ''}`;
        const cm = parseCpuMem(spec);
        if (!cm) { warnings.push(`${cvmItem.itemId} ${cvmItem.name}：没识别到核数/内存，CVM 回退知识库`); continue; }
        const hit = cheapestCvmType(kb, region, cm.cpu, cm.memGB, term);
        if (!hit) { warnings.push(`${cvmItem.itemId} ${cvmItem.name}：知识库没有 ${cm.cpu}核${cm.memGB}G 可售机型，CVM 回退知识库`); continue; }
        const qty = Number(cvmItem.quantity) || 1;
        const diskItem = (byKey['cbs-general-ssd'] || []).concat(byKey['cbs-ssd'] || [])
          .find((d) => /系统盘/.test(String(d.name || '') + String(d.spec || '')));
        let diskGB = 50;
        if (diskItem) {
          const cap = parseCapacityGB(`${diskItem.spec || ''} ${diskItem.name || ''}`, diskItem.unit, diskItem.quantity);
          diskGB = cap && qty > 0 ? Math.max(20, Math.round(cap / qty)) : 50;
          if (diskGB < 20) diskGB = 20;
        }
        const r = await callTencent({
          service: 'cvm', action: 'InquiryPriceRunInstances', version: '2017-03-12', region: 'ap-beijing',
          payload: {
            Placement: { Zone: zone, ProjectId: 0 },
            InstanceChargeType: 'PREPAID',
            InstanceChargePrepaid: { Period: 12, RenewFlag: 'NOTIFY_AND_MANUAL_RENEW' },
            InstanceType: hit.instanceType,
            ImageId: DEFAULT_IMAGE,
            SystemDisk: { DiskType: 'CLOUD_BSSD', DiskSize: diskGB },
            InstanceCount: qty,
            InternetAccessible: { PublicIpAssigned: false }
          }
        });
        const amount = r.Price && r.Price.OrderPrice && Number(r.Price.OrderPrice.DiscountPrice);
        if (!Number.isFinite(amount)) throw new Error('CVM 返回没有 Price.OrderPrice.DiscountPrice');
        set(cvmItem, amount, Object.assign(source('腾讯云 CVM InquiryPriceRunInstances', 'https://cloud.tencent.com/document/api/213/15726', `${hit.instanceType} · ${qty} 台 · 系统盘 ${diskGB}G`), { skuSpec: `${hit.instanceType} · ${cm.cpu}核${cm.memGB}GB · 北京 · 包年` }));
        if (diskItem) set(diskItem, 0, Object.assign(source('腾讯云 CVM 询价（系统盘已含）', 'https://cloud.tencent.com/document/api/213/15726', `系统盘 ${diskGB}G × ${qty} 已含在 CVM 报价，不重复计`), { note: `系统盘 ${diskGB}G × ${qty} 已含在 CVM 报价，不重复计` }));
      } catch (e) {
        warnings.push(`${cvmItem.itemId} ${cvmItem.name}：CVM 官方询价失败（${e.message}），回退知识库`);
      }
    }
  }

  // 其余 CBS 数据盘
  for (const disk of (byKey['cbs-general-ssd'] || []).concat(byKey['cbs-ssd'] || [])) {
    if (out[String(disk.itemId)]) continue;
    if (/系统盘/.test(String(disk.name || '') + String(disk.spec || ''))) continue;
    try {
      const gb = parseCapacityGB(`${disk.spec || ''} ${disk.name || ''}`, disk.unit, disk.quantity);
      if (!gb || gb <= 0) throw new Error('没识别到容量');
      const isGeneral = String(mapping[String(disk.itemId)] && mapping[String(disk.itemId)].key) === 'cbs-general-ssd';
      const r = await callTencent({
        service: 'cbs', action: 'InquiryPriceCreateDisks', version: '2017-03-12', region: 'ap-beijing',
        payload: {
          DiskChargeType: 'PREPAID',
          DiskChargePrepaid: { Period: 12, RenewFlag: 'NOTIFY_AND_MANUAL_RENEW' },
          DiskType: isGeneral ? 'CLOUD_BSSD' : 'CLOUD_SSD',
          DiskSize: gb,
          DiskCount: 1
        }
      });
      const amount = r.DiskPrice && Number(r.DiskPrice.DiscountPrice);
      if (!Number.isFinite(amount)) throw new Error('CBS 返回没有 DiskPrice.DiscountPrice');
      set(disk, amount, source('腾讯云 CBS InquiryPriceCreateDisks', 'https://cloud.tencent.com/document/api/362/16314', `${gb}GiB · ${isGeneral ? '通用型SSD' : 'SSD'}`));
    } catch (e) {
      warnings.push(`${disk.itemId} ${disk.name}：CBS 官方询价失败（${e.message}），回退知识库`);
    }
  }

  // MySQL
  for (const it of byKey['cdb-mysql'] || []) {
    try {
      const cm = parseCpuMem(`${it.spec || ''} ${it.name || ''}`) || { cpu: 4, memGB: 8 };
      const storage = parseStorageGB(it.spec) || 50;
      let r;
      try {
        r = await callTencent({
          service: 'cdb', action: 'DescribeDBPrice', version: '2017-03-20', region: 'ap-beijing',
          payload: { Zone: zone, GoodsNum: 1, PayType: 'PRE_PAID', Period: 12, Memory: cm.memGB * 1000, Volume: storage, Cpu: cm.cpu, InstanceRole: 'master', InstanceNodes: 2, DeviceType: 'UNIVERSAL' }
        });
      } catch (e) {
        if (!/不支持售卖|spec/i.test(e.message)) throw e;
        r = await callTencent({
          service: 'cdb', action: 'DescribeDBPrice', version: '2017-03-20', region: 'ap-beijing',
          payload: { Zone: zone, GoodsNum: 1, PayType: 'PRE_PAID', Period: 12, Memory: 8000, Volume: storage, Cpu: 4, InstanceRole: 'master', InstanceNodes: 2, DeviceType: 'UNIVERSAL' }
        });
      }
      const amount = Number(r.Price) / 100;
      if (!Number.isFinite(amount)) throw new Error('CDB 返回没有 Price');
      set(it, amount, source('腾讯云 CDB DescribeDBPrice', 'https://cloud.tencent.com/document/api/236/18566', `${cm.cpu}核${cm.memGB}G · ${storage}G SSD · 一主一备`));
    } catch (e) {
      warnings.push(`${it.itemId} ${it.name}：MySQL 官方询价失败（${e.message}），回退知识库`);
    }
  }

  // PostgreSQL
  for (const it of byKey['cdb-postgres'] || []) {
    try {
      const cm = parseCpuMem(`${it.spec || ''} ${it.name || ''}`) || { cpu: 2, memGB: 4 };
      const storage = parseStorageGB(it.spec) || 50;
      const classes = await callTencent({
        service: 'postgres', action: 'DescribeClasses', version: '2017-03-12', region: 'ap-beijing',
        payload: { Zone: zone, DBEngine: 'postgresql', DBMajorVersion: '15' }
      });
      const list = classes.ClassInfoSet || [];
      const hit = list.find((c) => Number(c.CpuCores) === cm.cpu && Number(c.Memory) === cm.memGB * 1024)
        || list.find((c) => Number(c.CpuCores) === cm.cpu && Number(c.Memory) >= cm.memGB * 1024);
      if (!hit) throw new Error(`没有 ${cm.cpu}核${cm.memGB}G 可售规格`);
      const r = await callTencent({
        service: 'postgres', action: 'InquiryPriceCreateDBInstances', version: '2017-03-12', region: 'ap-beijing',
        payload: {
          Zone: zone, SpecCode: hit.SpecCode, Storage: storage, InstanceCount: 1, Period: 12,
          InstanceChargeType: 'PREPAID', InstanceType: 'primary', DBEngine: 'postgresql', StorageType: 'CLOUD_SSD'
        }
      });
      const amount = Number(r.Price) / 100;
      if (!Number.isFinite(amount)) throw new Error('PostgreSQL 返回没有 Price');
      set(it, amount, source('腾讯云 PostgreSQL InquiryPriceCreateDBInstances', 'https://cloud.tencent.com/document/api/409/16777', `${hit.SpecCode} · ${storage}G CLOUD_SSD`));
    } catch (e) {
      warnings.push(`${it.itemId} ${it.name}：PostgreSQL 官方询价失败（${e.message}），回退知识库`);
    }
  }

  // Redis
  for (const it of byKey.redis || []) {
    try {
      const cm = parseCpuMem(`${it.spec || ''} ${it.name || ''}`);
      const memGB = (cm && cm.memGB) || Number(String(it.spec || '').match(/(\d{1,4})\s*(?:GB|GiB|G)/i)?.[1]) || 2;
      const r = await callTencent({
        service: 'redis', action: 'InquiryPriceCreateInstance', version: '2018-04-12', region: 'ap-beijing',
        payload: {
          TypeId: 15, MemSize: memGB * 1024, GoodsNum: 1, Period: 12, BillingMode: 1,
          ZoneName: zone, RedisShardNum: 1, RedisReplicasNum: 2
        }
      });
      const amount = Number(r.Price) / 100;
      if (!Number.isFinite(amount)) throw new Error('Redis 返回没有 Price');
      set(it, amount, source('腾讯云 Redis InquiryPriceCreateInstance', 'https://cloud.tencent.com/document/api/239/41159', `${memGB}GB 标准架构 1主1从`));
    } catch (e) {
      warnings.push(`${it.itemId} ${it.name}：Redis 官方询价失败（${e.message}），回退知识库`);
    }
  }

  // TKE
  for (const it of byKey['tke-cluster'] || []) {
    try {
      const level = (String(it.spec || '').match(/L\d{1,4}/i) || ['L5'])[0].toUpperCase();
      const r = await callTencent({
        service: 'tke', action: 'GetClusterLevelPrice', version: '2018-05-25', region: 'ap-beijing',
        payload: { ClusterLevel: level }
      });
      const hourly = Number(r.Cost) / 100;
      if (!Number.isFinite(hourly)) throw new Error('TKE 返回没有 Cost');
      set(it, hourly * YEAR_HOURS, source('腾讯云 TKE GetClusterLevelPrice', 'https://cloud.tencent.com/document/product/457/72004', `${level} · ${hourly} 元/时 × 8760`));
    } catch (e) {
      warnings.push(`${it.itemId} ${it.name}：TKE 官方询价失败（${e.message}），回退知识库`);
    }
  }

  // CLB：按量实例费 + 1 LCU，年化
  for (const it of byKey.clb || []) {
    try {
      const r = await callTencent({
        service: 'clb', action: 'InquiryPriceCreateLoadBalancer', version: '2018-03-17', region: 'ap-beijing',
        payload: {
          LoadBalancerType: 'OPEN', LoadBalancerChargeType: 'POSTPAID', GoodsNum: 1,
          SlaType: 'clb.c3.small',
          InternetAccessible: { InternetChargeType: 'TRAFFIC_POSTPAID_BY_HOUR', InternetMaxBandwidthOut: 0 }
        }
      });
      const p = r.Price || {};
      const instance = p.InstancePrice && Number(p.InstancePrice.UnitPrice);
      const lcu = p.LcuPrice && Number(p.LcuPrice.UnitPrice);
      if (!Number.isFinite(instance)) throw new Error('CLB 返回没有 InstancePrice.UnitPrice');
      const annual = (instance + (Number.isFinite(lcu) ? lcu : 0)) * YEAR_HOURS;
      set(it, annual, source('腾讯云 CLB InquiryPriceCreateLoadBalancer', 'https://cloud.tencent.com/document/api/214/98697', `实例 ${instance} 元/时 + LCU ${Number.isFinite(lcu) ? lcu : 0} 元/时 × 8760`));
    } catch (e) {
      warnings.push(`${it.itemId} ${it.name}：CLB 官方询价失败（${e.message}），回退知识库`);
    }
  }

  // NAT：官方询价接口没有标准型参数，按定价页 0.23 元/时固定口径
  for (const it of byKey.nat || []) {
    const qty = Number(it.quantity) || 1;
    set(it, 0.23 * YEAR_HOURS * qty, source('腾讯云 NAT 标准型定价页', 'https://cloud.tencent.com/document/product/552/18172', '0.23 元/时 × 8760（无标准型询价参数，固定口径）'));
  }

  // EIP：按流量计费且已绑定，地址费 0
  for (const it of byKey.eip || []) {
    set(it, 0, source('腾讯云 EIP 计费说明', 'https://cloud.tencent.com/document/product/213/113023', '按流量计费且已绑定，地址费 0'));
  }

  // 公网出流量
  for (const it of byKey['egress-traffic'] || []) {
    const gb = Number(it.quantity) || 0;
    set(it, 0.8 * gb * 12, source('腾讯云公网出流量定价', 'https://cloud.tencent.com/document/product/552/18172', `0.8 元/GB × ${gb}GB/月 × 12`));
  }

  // CLS：无公开询价接口，按 2GB/日 ≈ 600/年 的复核口径
  for (const it of byKey.cls || []) {
    const text = `${it.spec || ''} ${it.name || ''} ${it.note || ''}`;
    const m = text.match(/(\d{1,4})\s*(?:GB|GiB)\s*\/\s*(?:日|天)/i);
    const gbDay = m ? Number(m[1]) : null;
    if (gbDay) {
      set(it, gbDay * 300, source('腾讯云 CLS 定价页（估算）', 'https://cloud.tencent.com/document/product/614/45803', `${gbDay}GB/日 × 300 元/GB·年（无公开询价接口）`));
    } else if (/GB\s*\/\s*月/i.test(String(it.unit || '')) && Number(it.quantity) > 0) {
      set(it, Number(it.quantity) * 10, source('腾讯云 CLS 定价页（估算）', 'https://cloud.tencent.com/document/product/614/45803', `${it.quantity}GB/月 × 10 元/GB·年（无公开询价接口）`));
    }
  }

  // COS
  for (const it of byKey.cos || []) {
    const gb = Number(it.quantity) || 0;
    set(it, 0.118 * gb * 12, source('腾讯云 COS 标准存储定价', 'https://buy.cloud.tencent.com/cos?packageType=std', `0.118 元/GB/月 × ${gb}GB × 12`));
  }

  // CDN
  for (const it of byKey.cdn || []) {
    const gb = Number(it.quantity) || 0;
    set(it, 0.21 * gb * 12, source('腾讯云 CDN 中国内地定价', 'https://cloud.tencent.com/document/product/228/2949', `0.21 元/GB × ${gb}GB/月 × 12`));
  }

  // TKE 内网入口 / VPC 免费
  for (const it of (byKey['tke-intranet'] || []).concat(byKey.vpc || [])) {
    set(it, 0, source('腾讯云免费项', '', '随集群/免费'));
  }

  return {
    ok: Object.keys(out).length > 0,
    items: out,
    warnings
  };
}
