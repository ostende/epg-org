const axios = require('axios')
const dayjs = require('dayjs')

module.exports = {
  site: 'tv.sfr.fr',
  days: 2,
  url({ date }) {
    return `https://static-cdn.tv.sfr.net/data/epg/gen8/guide_web_${date.format('YYYYMMDD')}.json`
  },
  request: {
    maxContentLength: 20 * 1024 * 1024, // 20Mb
    cache: {
      ttl: 24 * 60 * 60 * 1000 // 1 day
    }
  },
  parser({ content, channel }) {
    let programs = []
    let items = parseItems(content, channel)
    items.forEach(item => {
      programs.push({
        start: dayjs(item.startDate),
        stop: dayjs(item.endDate),
        title: item.title,
        subTitle: item.subTitle || null,
        category: item.genre,
        description: item.longSynopsis,
        icon: item.images? getIconURL(item.images) : null,
        images: item.images? item.images.map(img => img.url) : null,
        season: item.seasonNumber || null,
        episode: item.episodeNumber || null
      })
    })

    return programs
  },
  async channels() {
    const data = await axios
      .get('https://api.sfr.fr/service-channel/api/rest/v2/channels')
      .then(r => r.data)
      .catch(console.error)

    let channels = {}
    Object.values(data.data.chaines).forEach(channel => {
      if (!channels[channel.epg_id]) {
        channels[channel.epg_id] = {
          lang: 'fr',
          site_id: channel.epg_id,
          name: channel.nom_chaine
        }
      }
    })

    return Object.values(channels)
  }
}

let cachedContent = null
let cachedEpg = null

function parseItems(content, channel) {
  try {
    if (content !== cachedContent) {
      const data = JSON.parse(content)
      cachedContent = content
      cachedEpg = data && data.epg ? data.epg : null
    }
    if (!cachedEpg || !Array.isArray(cachedEpg[channel.site_id])) return []

    return cachedEpg[channel.site_id]
  } catch {
    return []
  }
}

function getIconURL(images) {
  let icon = images.find(icon => icon.type === 'landscape' && icon.withTitle === true ) ||
             images.find(icon => icon.type === 'landscape' ) ||
             images[0]
  
  if (icon)
    return icon.url
}
