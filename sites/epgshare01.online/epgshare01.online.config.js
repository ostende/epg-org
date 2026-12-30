const axios = require('axios')
const dayjs = require('dayjs')
const utc = require('dayjs/plugin/utc')
const zlib = require('zlib')
const { StringDecoder } = require('string_decoder')
const sax = require('sax')

dayjs.extend(utc)

let cachedTag = null
let cachedByChannel = null

module.exports = {
  site: 'epgshare01.online',
  days: 3,
  url({ channel }) {
    const [tag] = channel.site_id.split('#')

    return `https://epgshare01.online/epgshare01/epg_ripper_${tag}.xml.gz`
  },
  request: {
    cache: {
      ttl: 24 * 60 * 60 * 1000 // 1 day
    },
    maxContentLength: 100000000 // 100 MB
  },
  parser({ buffer, channel, date, cached }) {
    if (!buffer) return []
    const sepIdx = channel.site_id.indexOf('#')
    const tag = sepIdx >= 0 ? channel.site_id.slice(0, sepIdx) : channel.site_id
    const channelId = sepIdx >= 0 ? channel.site_id.slice(sepIdx + 1) : ''

    if (!cached || cachedTag !== tag || !cachedByChannel) {
      cachedByChannel = indexXmltvGzip(buffer)
      cachedTag = tag
    }

    const items = cachedByChannel.get(channelId)
    if (!items || !items.length) return []

    const targetDay = dayjs.utc(date).format('YYYY-MM-DD')
    return items.filter(p => p.start && p.start.slice(0, 10) === targetDay)
  },
  async channels({ tag }) {
    const url = `https://epgshare01.online/epgshare01/epg_ripper_${tag}.xml.gz`
    try {
      const res = await axios.get(url, { responseType: 'stream' })

      const parserStream = sax.createStream(true, { trim: true })
      const channels = []
      let current = null
      let curText = ''
      let curTag = null

      parserStream.on('opentag', node => {
        const name = node.name.toLowerCase()
        if (name === 'channel') {
          current = { id: node.attributes.id || node.attributes.ID, displayName: [] }
        } else if (current && (name === 'display-name' || name === 'displayname')) {
          curTag = 'displayName'
          curText = ''
          current._lang =
            node.attributes['xml:lang'] || node.attributes['xml:Lang'] || node.attributes.lang
        }
      })

      parserStream.on('text', text => {
        if (curTag === 'displayName') curText += text
      })

      parserStream.on('cdata', text => {
        if (curTag === 'displayName') curText += text
      })

      parserStream.on('closetag', nameRaw => {
        const name = nameRaw.toLowerCase()
        if (current && (name === 'display-name' || name === 'displayname')) {
          current.displayName.push({
            lang: current._lang || 'en',
            value: curText.trim()
          })
          curTag = null
          curText = ''
          current._lang = undefined
        } else if (name === 'channel' && current) {
          channels.push({ id: current.id, displayName: current.displayName })
          current = null
        }
      })

      await new Promise((resolve, reject) => {
        res.data.pipe(zlib.createGunzip()).pipe(parserStream).on('end', resolve).on('error', reject)
      })

      return channels.map(channel => {
        const displayName = (channel.displayName && channel.displayName[0]) || {
          lang: 'en',
          value: channel.id
        }
        return {
          lang: displayName.lang || 'en',
          site_id: `${tag}#${channel.id}`,
          name: displayName.value
        }
      })
    } catch (err) {
      console.error(err)
      return []
    }
  }
}

function parseXmltvTime(str) {
  if (!str) return null
  const m = str.trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-])(\d{2})(\d{2}))?/)
  if (!m) return null
  const baseMs = Date.UTC(
    parseInt(m[1], 10),
    parseInt(m[2], 10) - 1,
    parseInt(m[3], 10),
    parseInt(m[4], 10),
    parseInt(m[5], 10),
    parseInt(m[6], 10)
  )
  let offsetMin = 0
  if (m[7]) {
    const sign = m[7] === '+' ? 1 : -1
    offsetMin = sign * (parseInt(m[8], 10) * 60 + parseInt(m[9], 10))
  }
  return new Date(baseMs - offsetMin * 60000).toISOString()
}

function indexXmltvGzip(buffer) {
  const byChannel = new Map()
  let xmlBuf
  try {
    xmlBuf = zlib.gunzipSync(Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer))
  } catch {
    return byChannel
  }

  const saxParser = sax.parser(true, { trim: false })
  let cur = null
  let curTag = null
  let curText = ''

  saxParser.onopentag = node => {
    const name = node.name
    if (name === 'programme') {
      const chId = node.attributes.channel
      if (chId) {
        cur = {
          channel: chId,
          start: parseXmltvTime(node.attributes.start),
          stop: parseXmltvTime(node.attributes.stop),
          title: undefined,
          description: undefined,
          icon: undefined
        }
      }
    } else if (cur) {
      if ((name === 'title' && cur.title === undefined) || (name === 'desc' && cur.description === undefined)) {
        curTag = name
        curText = ''
      } else if (name === 'icon' && !cur.icon && node.attributes.src) {
        cur.icon = node.attributes.src.trim()
      }
    }
  }

  saxParser.ontext = text => {
    if (curTag) curText += text
  }

  saxParser.oncdata = text => {
    if (curTag) curText += text
  }

  saxParser.onclosetag = name => {
    if (cur && curTag === name) {
      const val = curText.trim()
      if (name === 'title') cur.title = val
      else if (name === 'desc') cur.description = val
      curTag = null
      curText = ''
    } else if (name === 'programme' && cur) {
      if (cur.start && cur.stop && cur.title) {
        const entry = {
          title: cur.title,
          description: cur.description,
          start: cur.start,
          stop: cur.stop
        }
        if (cur.icon) entry.icon = cur.icon
        let list = byChannel.get(cur.channel)
        if (!list) {
          list = []
          byChannel.set(cur.channel, list)
        }
        list.push(entry)
      }
      cur = null
      curTag = null
      curText = ''
    }
  }

  // Feed in 1 MB UTF-8-safe chunks to keep peak V8 string memory tiny even on 47 MB AE1 XML
  const decoder = new StringDecoder('utf8')
  const CHUNK = 1024 * 1024
  for (let offset = 0; offset < xmlBuf.length; offset += CHUNK) {
    saxParser.write(decoder.write(xmlBuf.subarray(offset, Math.min(offset + CHUNK, xmlBuf.length))))
  }
  const tail = decoder.end()
  if (tail) saxParser.write(tail)
  saxParser.close()
  return byChannel
}
