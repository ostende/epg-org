const { parser, url } = require('./snrt.ma.config.js')
const dayjs = require('dayjs')
const utc = require('dayjs/plugin/utc')
const timezone = require('dayjs/plugin/timezone')
const fs = require('fs')
const path = require('path')

dayjs.extend(utc)
dayjs.extend(timezone)

const date = dayjs.utc('2025-01-13', 'YYYY-MM-DD').startOf('d')
const nextDate = dayjs.utc('2025-01-14', 'YYYY-MM-DD').startOf('d')
const channel = { site_id: '4075', xmltv_id: 'TamazightTV.ma@SD', lang: 'ar' }

it('can generate valid url', () => {
  expect(url({ channel })).toBe('https://www.snrt.ma/ar/node/4075')
})

it('can parse response with correct broadcast-day midnight rollover', () => {
  const content = fs.readFileSync(path.resolve(__dirname, '__data__/content.html'))
  const results = parser({ date, content }).map(p => {
    p.start = p.start.toJSON()
    p.stop = p.stop.toJSON()
    return p
  })

  expect(results.length).toBe(23)
  expect(results[0]).toMatchObject({
    start: '2025-01-13T11:00:00.000Z',
    stop: '2025-01-13T11:10:00.000Z',
    title: 'افتتاح الإرسال // السلام الملكي // القرآن الكريم'
  })
  expect(results[results.length - 1]).toMatchObject({
    start: '2025-01-13T21:30:00.000Z',
    stop: '2025-01-13T23:15:00.000Z',
    title: 'سهرة خاصة براس السنة الامازيغية',
    category: 'ترفيه'
  })

  // Past-midnight shows from 20250113 broadcast day must roll onto 2025-01-14
  const nextResults = parser({ date: nextDate, content }).map(p => {
    p.start = p.start.toJSON()
    p.stop = p.stop.toJSON()
    return p
  })
  expect(nextResults[0]).toMatchObject({
    start: '2025-01-13T23:15:00.000Z',
    stop: '2025-01-13T23:30:00.000Z',
    title: 'الموعد الرياضي'
  })
})

it('can parse malformed times like 07H00H00, 0H15, and 1970-01-01 03:00:00', () => {
  const content = `
    <div class="row grille-line 20250113">
      <div class="grille-time">07H00H00</div>
      <div class="grille-content"><h2 class="program-title-sm">القرآن الكريم</h2></div>
    </div>
    <div class="row grille-line 20250113">
      <div class="grille-time">23H50</div>
      <div class="grille-content"><h2 class="program-title-sm">الأخبار</h2></div>
    </div>
    <div class="row grille-line 20250113">
      <div class="grille-time">0H15</div>
      <div class="grille-content"><h2 class="program-title-sm">إعادة</h2></div>
    </div>
    <div class="row grille-line 20250113">
      <div class="grille-time">1970-01-01 03:00:00</div>
      <div class="grille-content"><h2 class="program-title-sm">نهاية الارسال</h2></div>
    </div>
  `
  const d1 = dayjs.utc('2025-01-13', 'YYYY-MM-DD').startOf('d')
  const d2 = dayjs.utc('2025-01-14', 'YYYY-MM-DD').startOf('d')
  const r1 = parser({ date: d1, content })
  const r2 = parser({ date: d2, content })
  expect(r1.length).toBe(2)
  expect(r1[0].start.toJSON()).toBe('2025-01-13T06:00:00.000Z')
  expect(r2.length).toBe(2)
  expect(r2[0].start.toJSON()).toBe('2025-01-13T23:15:00.000Z')
  expect(r2[1].start.toJSON()).toBe('2025-01-14T02:00:00.000Z')
})

it('can handle empty guide', () => {
  const result = parser({
    date,
    channel: channel,
    content: '<!DOCTYPE html><html lang="ar" dir="rtl"><head></head><body></body></html>'
  })
  expect(result).toMatchObject([])
})
