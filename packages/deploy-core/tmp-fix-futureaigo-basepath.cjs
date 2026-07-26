const { createHash } = require('crypto')
const COS = require('cos-nodejs-sdk-v5')
const tencentcloud = require('tencentcloud-sdk-nodejs')
const fs = require('fs')

const cfg = JSON.parse(
  fs.readFileSync('C:/Users/Administrator/.opencode-deploy/config.json', 'utf8'),
)

const prefix = 'http-sites'
const rawKey = 'futureaigo-cloud'
const maxKeyLen = 25 - 1 - prefix.length - 1
const hash = createHash('sha1').update(rawKey).digest('hex')
const hashLen = Math.min(8, Math.max(4, maxKeyLen - 5))
const keep = Math.max(1, maxKeyLen - 1 - hashLen)
const head = rawKey.slice(0, keep).replace(/-+$/, '') || rawKey.slice(0, 1)
const fitted = `${head}-${hash.slice(0, hashLen)}`.slice(0, maxKeyLen)
const oldPrefix = `${prefix}/${rawKey}/`
const newPrefix = `${prefix}/${fitted}/`
const basePath = `/${prefix}/${fitted}`

console.log({ fitted, newPrefix, basePath, len: basePath.length })

const cos = new COS({
  SecretId: cfg.tencent.secretId,
  SecretKey: cfg.tencent.secretKey,
})
const client = new tencentcloud.cdn.v20180606.Client({
  credential: {
    secretId: cfg.tencent.secretId,
    secretKey: cfg.tencent.secretKey,
  },
  profile: { httpProfile: { endpoint: 'cdn.tencentcloudapi.com' } },
})

const bucket = cfg.cos.bucket
const region = cfg.tencent.region
const origin = `${bucket}.cos-website.${region}.myqcloud.com`

async function listKeys(p) {
  const keys = []
  let marker
  do {
    const listed = await cos.getBucket({
      Bucket: bucket,
      Region: region,
      Prefix: p,
      Marker: marker,
      MaxKeys: 1000,
    })
    for (const c of listed.Contents || []) {
      if (c.Key) keys.push(c.Key)
    }
    marker = listed.IsTruncated === 'true' ? listed.NextMarker : undefined
  } while (marker)
  return keys
}

;(async () => {
  const keys = await listKeys(oldPrefix)
  console.log('copying', keys.length, 'objects')
  let i = 0
  for (const key of keys) {
    const dest = newPrefix + key.slice(oldPrefix.length)
    const copySource = `${bucket}.cos.${region}.myqcloud.com/${key}`
    await cos.putObjectCopy({
      Bucket: bucket,
      Region: region,
      Key: dest,
      CopySource: copySource,
    })
    i++
    if (i % 20 === 0) console.log('copied', i)
  }
  console.log('copy done', i)

  for (const d of ['futureaigo.cloud', 'www.futureaigo.cloud']) {
    await client.UpdateDomainConfig({
      Domain: d,
      Origin: {
        Origins: [origin],
        OriginType: 'cos',
        ServerName: origin,
        CosPrivateAccess: 'on',
        OriginPullProtocol: 'https',
        BasePath: basePath,
      },
    })
    const detail = await client.DescribeDomainsConfig({
      Filters: [{ Name: 'domain', Value: [d] }],
      Limit: 1,
    })
    console.log(d, 'BasePath=', detail.Domains?.[0]?.Origin?.BasePath)
  }

  await client.PurgeUrlsCache({
    Urls: [
      'http://futureaigo.cloud/',
      'http://futureaigo.cloud/index.html',
      'http://www.futureaigo.cloud/',
      'http://www.futureaigo.cloud/index.html',
    ],
  })
  console.log('purge ok')
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
