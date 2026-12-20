'use strict'
// Public announcements of this one verified channel. No bot tokens, logins,
// private messages, or requests to arbitrary URLs.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const CHANNEL='avrora_birsk', URL='https://t.me/s/'+CHANNEL
const DAY=86400000, OFFSET=5*3600000, FRESH=2*3600000, NEWS_AGE=7*DAY, MAX_NEWS=3
const months='января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ')
const dateToken='(?:[0-3]?\\d[./][01]?\\d(?:[./]20\\d{2})?|[0-3]?\\d\\s+(?:'+months.join('|')+')(?:\\s+20\\d{2})?)'
const promo=/(?:^|[^\p{L}])(?:акци[яию]|скидк[аиуе]|спецпредложени[ея]|промокод|подарок|бесплатно)(?!\p{L})/iu
const event=/(?:^|[^\p{L}])(?:концерт|стендап|квиз|дискотека|шоу|выступление|вечеринка|мастер-класс|турнир)(?!\p{L})/iu
const cancelled=/(?:отмен[её]н|заверш[её]н|закончилась|не действу|переносится|перенес[её]н|розыгрыш|результаты конкурса|итоги конкурса|фотоотч[её]т)/iu
const localDay=t=>Math.floor((t+OFFSET)/DAY)*DAY-OFFSET
function dateValue(token,published){
 const val=token.trim().toLowerCase().replace(/\s+/g,' ')
 const n=val.match(/^(\d{1,2})[./](\d{1,2})(?:[./](20\d{2}))?$/u)
 const w=val.match(/^(\d{1,2}) ([а-я]+)(?: (20\d{2}))?$/u)
 if(!n&&!w)return NaN
 const day=+(n||w)[1],month=n?+n[2]:months.indexOf(w[2])+1,year=(n||w)[3]
 const base=new Date(published+OFFSET).getUTCFullYear()
 const candidates=(year?[+year]:[base-1,base,base+1]).map(y=>{
  const d=new Date(Date.UTC(y,month-1,day))
  return d.getUTCMonth()===month-1&&d.getUTCDate()===day?+d-OFFSET:NaN
 }).filter(Number.isFinite).sort((a,b)=>Math.abs(a-published)-Math.abs(b-published))
 return candidates[0]??NaN
}
function uniqueDates(s,published){
 return [...new Set([...s.matchAll(new RegExp(dateToken,'giu'))].map(m=>dateValue(m[0],published)))]
}
function validity(text,published,now,isEvent){
 const s=text.toLowerCase().replace(/ё/g,'е').replace(/[–—−]/g,'-').replace(/\u00a0/g,' ')
 const ranges=[
  new RegExp('(?:^|[^\\p{L}\\d])(?:с\\s+)?('+dateToken+')\\s*(по|до|-)\\s*('+dateToken+')','iu'),
  new RegExp('(?:^|[^\\p{L}\\d])(?:с\\s+)?(\\d{1,2})\\s*(по|до|-)\\s*('+dateToken+')','iu')
 ]
 let start,end,matched=false
 for(const re of ranges){
  const m=s.match(re);if(!m)continue
  let a=m[1],b=m[3]
  if(/^\d{1,2}$/.test(a)){
   const tail=b.match(/^\d{1,2}(.*)$/u)?.[1];if(!tail)continue
   a+=tail
  }
  start=dateValue(a,published);end=dateValue(b,published)+(m[2]==='до'?0:DAY);matched=true
  // If the message specifies other calendar dates, don't guess which is valid.
  if(uniqueDates(s,published).some(d=>d!==start&&d!==dateValue(b,published)))return
  break
 }
 if(!matched){
  const d=s.match(new RegExp('(?:^|[^\\p{L}])(по|до)\\s+('+dateToken+')','iu'))
  if(d&&!isEvent&&uniqueDates(s,published).length===1){
   start=published;end=dateValue(d[2],published)+(d[1]==='до'?0:DAY);matched=true
  }
 }
 if(!matched){
  const today=/(?:^|[^\p{L}])(?:только|лишь)\s+сегодня(?!\p{L})/u.test(s)
  const tomorrow=/(?:^|[^\p{L}])(?:только|лишь)\s+завтра(?!\p{L})/u.test(s)
  if(today!==tomorrow&&!uniqueDates(s,published).length){
   start=localDay(published)+(tomorrow?DAY:0);end=start+DAY;matched=true
  }
 }
 if(!matched&&!isEvent){
  const single=s.match(new RegExp('(?:^|[^\\p{L}])(?:только|лишь)\\s+('+dateToken+')','iu'))
  if(single&&uniqueDates(s,published).length===1){start=dateValue(single[1],published);end=start+DAY;matched=true}
 }
 if(!matched&&isEvent){
  const dates=uniqueDates(s,published)
  if(dates.length===1){
   const date=dates[0],times=[...s.matchAll(/(?:^|\s)(?:в\s+)?([01]?\d|2[0-3]):([0-5]\d)(?!\d)/gu)]
   if(times.length>1)return
   start=published;end=times.length?date+(+times[0][1]*60+ +times[0][2])*60000:date+DAY;matched=true
  }
 }
 if(!matched||!Number.isFinite(start)||!Number.isFinite(end)||start>=end||end<=now||start>published+90*DAY||end>published+90*DAY||end<published||start<published-90*DAY)return
 // Event ads should be visible before the event; sales must not show too early.
 return {from:isEvent?published:Math.max(published,start),until:end}
}
function parseTelegramPost(post,now=Date.now()){
 const {id}=post||{}, text=String(post?.text||'').trim().normalize('NFKC').slice(0,6000),published=Number(post?.published)
 if(!/^\d{1,15}$/.test(String(id))||!Number.isFinite(published)||published>now+5*60000||published<now-90*DAY||!text||cancelled.test(text))return
 const isPromo=promo.test(text),isEvent=event.test(text)&&!isPromo
 if(!isPromo&&!isEvent)return
 const window=validity(text,published,now,isEvent)
 if(!window)return
 const sourceUrl='https://t.me/'+CHANNEL+'/'+id
 const first=text.split(/\n/)[0].trim().slice(0,72)
 const label=(isEvent?'Telegram · Событие: ':'Telegram · ')+first
 return {id:'tg:'+id,source:'telegram',kind:isEvent?'event':'offer',sourceUrl,published,...window,label,text:label+'\n'+text.slice(first.length).trim()+'\nИсточник: '+sourceUrl,originalText:text,pics:[]}
}
// Recent channel announcements are a separate display type. A publication
// date never becomes an offer validity period. Keep a short preview only,
// and clearly label the original source and unverified terms.
function parseAnnouncement(post,now=Date.now()){
 const {id}=post||{},published=Number(post?.published),text=String(post?.text||'').trim().normalize('NFKC').slice(0,6000)
 if(!/^\d{1,15}$/.test(String(id))||!Number.isFinite(published)||published>now||published+NEWS_AGE<=now||cancelled.test(text))return
 const dated=uniqueDates(text.toLowerCase(),published)
 if(dated.some(d=>!Number.isFinite(d))||dated.length&&(promo.test(text)||event.test(text)||dated.every(d=>d<localDay(now))))return
 if(/(?:только|лишь)\s+(?:сегодня|завтра)/iu.test(text))return
 const hasImage=(post.images||[]).some(imageUrl)
 // No random chatter: a short captionless poster, or public venue-related text.
 if(!hasImage&&!/(?:кино|фильм|премьер|боул|ресторан|кафе|банкет|праздник|детск|игров|сеанс|афиш|мероприят|концерт|новогод|ёлк|елк|приглашаем|расписани|акци|скидк|подар|выходн|закрыт)/iu.test(text))return
 if(!text&&!hasImage)return
 const stamp=new Date(published+OFFSET).toISOString().slice(0,10)
 const label='Telegram · публикация '+stamp.slice(8)+'.'+stamp.slice(5,7)
 const sourceUrl='https://t.me/'+CHANNEL+'/'+id
 const snippet=text.length>180?text.slice(0,180).replace(/\s+\S*$/u,'')+'…':text
 return {id:'tg:'+id,source:'telegram',kind:'announcement',sourceUrl,published,from:published,until:published+NEWS_AGE,label,
  text:label+'\n'+(snippet?snippet+'\n':'')+'Это новость из канала, не подтверждение действующей акции. Подробности и актуальность: '+sourceUrl,originalText:snippet,fingerprint:text?textFingerprint({originalText:text}):null,pics:[]}
}
// Runs inside the public HTML preview. Ignore links, sponsored blocks, forwarded
// posts and any container that isn't an actual announcement by this channel.
function extractRows(channel){
 const rows=[]
 for(const el of document.querySelectorAll('.tgme_widget_message[data-post]')){
  const key=el.getAttribute('data-post')||'',m=key.match(/^([a-z0-9_]+)\/(\d+)$/i)
  if(!m||m[1].toLowerCase()!==channel||el.querySelector('.tgme_widget_message_forwarded_from,.tgme_widget_message_sponsored'))continue
  const time=el.querySelector('time[datetime]')?.getAttribute('datetime')
  // Keep the ID of edited/undated posts too, so edits invalidating an offer remove it.
  const text=el.querySelector('.tgme_widget_message_text')?.innerText||''
  const images=[...el.querySelectorAll('.tgme_widget_message_photo_wrap')].map(e=>{
   const style=e.style.backgroundImage
   return style.match(/^url\(["']?(https:\/\/[^"')]+)["']?\)$/i)?.[1]
  }).filter(Boolean)
  rows.push({id:m[2],text,published:Date.parse(time||''),images})
 }
 return rows
}
function imageUrl(raw){
 try{const u=new globalThis.URL(raw)
  return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&/^(?:cdn\d+\.telesco\.pe|cdn\d+\.cdn-telegram\.org)$/i.test(u.hostname)&&u.pathname.startsWith('/file/')?u.href:null
 }catch{return null}
}
async function saveImage(page,url,dir){
 const safe=imageUrl(url);if(!safe)throw Error('Unknown Telegram image source')
 const r=await page.request.get(safe,{timeout:8000,maxRedirects:0})
 if(!r.ok())throw Error('Telegram poster HTTP '+r.status())
 if(Number(r.headers()['content-length']||0)>8*1024*1024)throw Error('Telegram poster too large')
 const bytes=await r.body()
 if(bytes.length>8*1024*1024)throw Error('Telegram poster too large')
 const sharp=require('sharp'),s=sharp(bytes,{limitInputPixels:20000000})
 const key=crypto.createHash('sha256').update(await s.clone().resize(360).png().toBuffer()).digest('hex').slice(0,20)
 const file=path.join(dir,'promo-'+key+'.webp')
 if(!fs.existsSync(file))await s.resize({width:980,withoutEnlargement:true}).webp({quality:90}).toFile(file)
 return key
}
async function collectTelegram(browser,dir,now=Date.now()){
 const page=await browser.newPage({locale:'ru-RU',timezoneId:'Asia/Yekaterinburg'})
 try{
  // Telegram's normal, unauthenticated public preview, never a private channel.
  const r=await page.goto(URL,{waitUntil:'domcontentloaded',timeout:15000})
  if(!r?.ok()||!/^https:\/\/t\.me\/s\/avrora_birsk\/?(?:\?.*)?$/i.test(page.url()))throw Error('Telegram public preview unavailable')
  const rows=await page.evaluate(extractRows,CHANNEL)
  if(!rows.length||!rows.some(r=>Number.isFinite(r.published)))throw Error('Telegram preview has no readable channel posts')
  const seen=new Set(rows.map(r=>'tg:'+r.id)), oldest=Math.min(...rows.map(r=>Number(r.id)))
  const items=[],news=[]
  for(const post of rows){
   const item=parseTelegramPost(post,now)
   if(item){if(!items.some(x=>x.id===item.id))items.push(item);continue}
   const announcement=parseAnnouncement(post,now)
   if(announcement&&!news.some(x=>x.id===announcement.id))news.push(announcement)
  }
  items.push(...news.sort((a,b)=>b.published-a.published).slice(0,MAX_NEWS))
  // Limit requests for images regardless of the volume of posts. Text cards
  // remain usable even if an image or the image CDN fails.
  const byId=new Map(rows.map(r=>['tg:'+r.id,r]))
  await Promise.all(items.slice(0,8).map(async item=>{
   const jobs=(byId.get(item.id)?.images||[]).filter(imageUrl).slice(0,2)
   const pics=await Promise.allSettled(jobs.map(u=>saveImage(page,u,dir)))
   item.pics=[...new Set(pics.filter(p=>p.status==='fulfilled').map(p=>p.value))]
  }))
  const valid=rows.filter(r=>Number.isFinite(r.published)&&r.published<=now+5*60000)
  const metrics={checkedPosts:rows.length,latestPostAt:valid.length?Math.max(...valid.map(r=>r.published)):null,
   recentPosts:valid.filter(r=>r.published+NEWS_AGE>now).length,textPosts:valid.filter(r=>r.text.trim()).length,
   photoPosts:valid.filter(r=>r.images.some(imageUrl)).length}
  return {items:items.filter(i=>i.kind!=='announcement'||i.originalText||i.pics.length),seen,oldest,count:rows.length,metrics}
 }finally{await page.close()}
}
const live=(x,now)=>Number.isFinite(x?.until)&&x.until>now&&Number.isFinite(x.from)
const words=x=>String(x?.originalText||x?.text||'').toLowerCase().normalize('NFKC').replace(/ё/g,'е').replace(/https?:\/\/\S+/g,' ').replace(/[^\p{L}\p{N}]+/gu,' ').trim().split(/\s+/).filter(Boolean)
function textFingerprint(item){const w=words(item);return w.length?crypto.createHash('sha256').update(w.join(' ')).digest('hex'):null}
function duplicate(a,b){
 if(!(a.from<b.until&&b.from<a.until))return false
 const af=a.fingerprint||textFingerprint(a),bf=b.fingerprint||textFingerprint(b)
 if(af&&af===bf)return true
 const aw=words(a),bw=words(b)
 if(aw.length&&aw.join(' ')===bw.join(' '))return true
 if(Math.min(aw.length,bw.length)<8)return false
 const digits=w=>w.filter(x=>/\d/u.test(x)).sort().join('|')
 if(digits(aw)!==digits(bw))return false
 const as=new Set(aw),bs=new Set(bw),common=[...as].filter(w=>bs.has(w)).length
 return common/Math.max(as.size,bs.size)>=.90
}
function mergeSources(old,vk,tg,now=Date.now()){
 const oldVk=(old.vkItems||old.items||[]).filter(x=>x.source!=='telegram'&&!String(x.id).startsWith('tg:'))
 const oldTg=old.telegramItems||(old.items||[]).filter(x=>x.source==='telegram'||String(x.id).startsWith('tg:'))
 const vkAt=vk?now:(old.vkWallAt??old.wallAt??0),telegramAt=tg?now:(old.telegramAt??0)
 const vkItems=(vk?vk.items.concat(oldVk.filter(i=>!vk.seen.has(i.id))):oldVk).filter(i=>live(i,now))
 const rawTg=(tg?tg.items.concat(oldTg.filter(i=>!tg.seen.has(i.id)&&Number(String(i.id).slice(3))<tg.oldest)):oldTg).filter(i=>live(i,now))
 const telegramItems=rawTg.filter(i=>i.kind!=='announcement').concat(rawTg.filter(i=>i.kind==='announcement').sort((a,b)=>b.published-a.published).slice(0,MAX_NEWS))
 const items=now-vkAt<FRESH?vkItems.slice():[]
 if(now-telegramAt<FRESH)for(const item of telegramItems)if(!items.some(x=>duplicate(x,item)||item.kind==='announcement'&&x.pics?.some(p=>item.pics.includes(p))))items.push(item)
 return {vkItems,telegramItems,vkWallAt:vkAt,telegramAt,wallAt:Math.max(vkAt,telegramAt),items}
}
module.exports={parseTelegramPost,parseAnnouncement,extractRows,imageUrl,collectTelegram,mergeSources,duplicate}
