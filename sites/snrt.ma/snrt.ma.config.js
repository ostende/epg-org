const cheerio = require('cheerio')
const dayjs = require('dayjs')
const utc = require('dayjs/plugin/utc')
const timezone = require('dayjs/plugin/timezone')
const customParseFormat = require('dayjs/plugin/customParseFormat')

dayjs.extend(utc)
dayjs.extend(timezone)
dayjs.extend(customParseFormat)

const tz = 'Africa/Casablanca'

const headers = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'ar,fr;q=0.9,en;q=0.8',
  Referer: 'https://www.snrt.ma/ar/node/1208'
}

module.exports = {
  site: 'snrt.ma',
  days: 5,
  delay: 1500,
  maxConnections: 1,
  url({ channel }) {
    return `https://www.snrt.ma/ar/node/${channel.site_id}`
  },
  request: {
    headers,
    timeout: 30000,
    cache: {
      ttl: 24 * 60 * 60 * 1000 // 1 day
    }
  },
  parser({ content, date }) {
    const [$, items] = parseItems(content)
    const rawPrograms = []
    let currentGroupDate = null
    let prevMins = -1
    let dayOffset = 0

    for (const item of items) {
      const $item = $(item)
      const groupDate = parseGroupDate($item)
      if (!groupDate) continue

      if (groupDate !== currentGroupDate) {
        currentGroupDate = groupDate
        prevMins = -1
        dayOffset = 0
      }

      const parsedTime = parseTime($item)
      if (!parsedTime) continue

      const { hour, minute } = parsedTime
      const mins = hour * 60 + minute
      // SNRT groups each broadcast day (e.g. 07:00 -> 23:55 -> 00:30 -> 06:50)
      // under a single YYYYMMDD class; roll past-midnight items onto the next day.
      if (prevMins !== -1 && mins < prevMins - 60) {
        dayOffset += 1
      }
      prevMins = mins

      const title = parseTitle($item)
      if (!title) continue

      const ymd = dayjs.utc(groupDate, 'YYYYMMDD').add(dayOffset, 'day').format('YYYY-MM-DD')
      const hh = String(hour).padStart(2, '0')
      const mm = String(minute).padStart(2, '0')
      const start = dayjs.tz(`${ymd} ${hh}:${mm}`, 'YYYY-MM-DD HH:mm', tz)

      if (!start.isValid()) continue

      const program = {
        title,
        description: parseDescription($item),
        category: parseCategory($item),
        start
      }
      const icon = parseIcon($item)
      if (icon) program.icon = icon

      rawPrograms.push(program)
    }

    rawPrograms.sort((a, b) => a.start.valueOf() - b.start.valueOf())

    // Deduplicate identical start times so zero-duration entries are never emitted
    const programs = []
    for (const p of rawPrograms) {
      if (programs.length > 0 && programs[programs.length - 1].start.valueOf() === p.start.valueOf()) {
        continue
      }
      programs.push(p)
    }

    // Fill stop times chronologically across multi-day schedule
    for (let i = 0; i < programs.length; i++) {
      const cur = programs[i]
      if (i < programs.length - 1) {
        const nextStart = programs[i + 1].start
        const gapHours = nextStart.diff(cur.start, 'hour', true)
        if (gapHours > 0 && gapHours <= 6) {
          cur.stop = nextStart
        } else {
          cur.stop = cur.start.add(30, 'minute')
        }
      } else {
        cur.stop = cur.start.add(1, 'hour')
      }
    }

    const targetDate = dayjs.utc(date).format('YYYY-MM-DD')
    return programs.filter(p => p.start.tz(tz).format('YYYY-MM-DD') === targetDate)
  },
  async channels({ lang = 'ar' }) {
    const axios = require('axios')
    const result = await axios
      .get('https://www.snrt.ma/ar/node/1208', { headers, timeout: 30000 })
      .then(response => response.data)
      .catch(console.error)

    if (!result) return []

    const $ = cheerio.load(result)
    const items = $('.channels-row h4').toArray()
    const channels = items
      .map(item => {
        const $item = $(item)
        const url = $item.find('a').attr('href')
        if (!url) return null
        return {
          lang,
          site_id: url.substr(url.lastIndexOf('/') + 1),
          name: $item.find('img').attr('alt')
        }
      })
      .filter(Boolean)

    return channels
  }
}

function parseGroupDate($item) {
  const cls = $item.attr('class') || ''
  const match = cls.match(/\b(\d{8})\b/)
  return match ? match[1] : null
}

function parseTime($item) {
  const raw = $item.find('.grille-time').text().trim()
  if (!raw) return null

  // Handle "07H00", "0H15", "07H00H00", "12H45H00", "07:30", and "1970-01-01 03:00:00"
  const match = raw.match(/(?:^|\s)(\d{1,2})\s*[Hh:]\s*(\d{2})(?:\s*[Hh:]\s*\d{2})?/)
  if (!match) return null

  const hour = parseInt(match[1], 10)
  const minute = parseInt(match[2], 10)
  if (isNaN(hour) || isNaN(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null
  }

  return { hour, minute }
}

function parseTitle($item) {
  return $item.find('.program-title-sm').text().replace(/\s+/g, ' ').trim()
}

function parseDescription($item) {
  return $item
    .find('.program-description-sm, .program-description')
    .first()
    .text()
    .replace(/\s+/g, ' ')
    .trim()
}

function parseCategory($item) {
  const badges = $item
    .find('.genre-first .badge')
    .toArray()
    .map(el => cheerio.load(el).text().replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  if (badges.length) return badges.join(', ')
  return $item.find('.genre-first').text().replace(/\s+/g, ' ').trim()
}

function parseIcon($item) {
  const src = $item.find('.grille-image img, .grille-time img').first().attr('src')
  return src ? src.trim() : null
}

function parseItems(content) {
  const $ = cheerio.load(content)

  return [$, $('.grille-line').toArray()]
}
