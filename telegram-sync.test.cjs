'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {parseTelegramPost,parseAnnouncement,extractRows,imageUrl,mergeSources,collectTelegram}=require('./telegram-sync.cjs')
const now=Date.parse('2026-12-20T19:30:00Z'), published=Date.parse('2026-12-20T10:00:00Z')
const day=86400000
const post=(text,extra={})=>({id:'127',text,published,...extra})
const parse=(text,extra,at=now)=>parseTelegramPost(post(text,extra),at)
test('Dated promo cards respect Birsk time, year rollover and explicit period',()=>{
 const cases=[
  ['Акция: скидка 20% с 20.12.2026 по 25.12.2026','2026-12-20T10:00:00Z','2026-12-25T19:00:00Z'],
  ['Акция! Скидка 20% с 20 по 25 декабря','2026-12-20T10:00:00Z','2026-12-25T19:00:00Z'],
  ['Скидка 15% 23–25 декабря','2026-12-22T19:00:00Z','2026-12-25T19:00:00Z'],
  ['Акция с 25 декабря по 2 января','2026-12-24T19:00:00Z','2027-01-02T19:00:00Z'],
  ['Акция до 25 декабря','2026-12-20T10:00:00Z','2026-12-24T19:00:00Z'],
  ['Акция по 25 декабря','2026-12-20T10:00:00Z','2026-12-25T19:00:00Z'],
  ['Акция: только 23 декабря подарок','2026-12-22T19:00:00Z','2026-12-23T19:00:00Z'],
  ['Акция! Только завтра подарок','2026-12-20T19:00:00Z','2026-12-21T19:00:00Z'],
  ['Концерт 23 декабря в 18:30','2026-12-20T10:00:00Z','2026-12-23T13:30:00Z'],
  ['Квиз 23 декабря','2026-12-20T10:00:00Z','2026-12-23T19:00:00Z'],
 ]
 for(const [text,from,until] of cases){
  const item=parse(text)
  assert.ok(item,text)
  assert.equal(item.from,Date.parse(from),text)
  assert.equal(item.until,Date.parse(until),text)
  assert.equal(item.source,'telegram')
  assert.equal(item.sourceUrl,'https://t.me/avrora_birsk/127')
  assert.equal(item.id,'tg:127')
  assert.ok(item.label.startsWith('Telegram'))
  assert.ok(item.text.startsWith(item.label))
  assert.deepEqual(item.pics,[])
 }
})
test('No made-up dates, old announcements, expired, ambiguous or cancelled cards',()=>{
 for(const t of ['Просто новое меню','Скидка 10%','Акция только сегодня','Акция до 19 декабря','Акция с 32 декабря по 40 декабря','Акция по 31.02.2027','Акция с 20 декабря по 25 декабря и 27 декабря','Акция по 25 декабря отменена','Скидка по 25 декабря завершена','Розыгрыш по 25 декабря','Фотоотчёт: концерт 23 декабря','Только сегодня и только завтра скидка','Скидка по 20 декабря 2027','Концерт 23 декабря в 18:00 и 20:00'])
  assert.equal(parse(t),undefined,t)
 assert.equal(parse('Акция по 25 декабря',{id:'<script>'}),undefined)
 assert.equal(parse('Акция по 25 декабря',{published:now+day}),undefined)
 assert.equal(parse('Акция с 20 по 25 декабря',{},Date.parse('2026-12-25T19:00Z')),undefined)
})
test('URL allowlist rejects tracking hosts, redirects, non-images and credentials',()=>{
 assert.ok(imageUrl('https://cdn4.telesco.pe/file/abc.jpg'))
 for(const u of ['https://evil.telesco.pe/file/x','http://cdn4.telesco.pe/file/x','https://cdn4.telesco.pe.evil.com/file/x','https://cdn4.telesco.pe@evil.com/file/x','https://u:p@cdn4.telesco.pe/file/x','https://cdn4.telesco.pe:8443/file/x','https://cdn4.telesco.pe/other/x','file:///etc/passwd','javascript:alert(1)'])assert.equal(imageUrl(u),null,u)
})
test('The two source clocks and IDs are isolated; failure, dedup and deletion',()=>{
 const tg=parse('Акция! Скидка 20% с 20 по 25 декабря')
 const vk={...tg,id:'127',source:undefined,sourceUrl:undefined,label:'Акция!',text:tg.originalText,originalText:undefined}
 const init={items:[vk],wallAt:now-60000,posters:[{known:0,key:'a'.repeat(20)}],rules:'Условия',topicAt:now-60000}
 let s=mergeSources(init,{items:[vk],seen:new Set(['127'])},{items:[tg],seen:new Set(['tg:127']),oldest:127},now)
 assert.deepEqual(s.items.map(x=>x.id),['127']) // VK and TG echo
 assert.equal(s.telegramItems.length,1);assert.equal(s.vkItems.length,1)
 assert.equal(s.telegramAt,now);assert.equal(s.vkWallAt,now)
 const different=parse('Акция! Скидка 30% с 20 по 25 декабря',{id:'128'})
 s=mergeSources({...init,...s},null,{items:[tg,different],seen:new Set(['tg:127','tg:128']),oldest:127},now+60000)
 assert.deepEqual(s.items.map(x=>x.id),['127','tg:128'])
 assert.equal(s.vkWallAt,now)
 // A failed TG request doesn't erase valid recent cards. Refreshing VK alone
 // doesn't extend the age of Telegram cards.
 s=mergeSources(s,{items:[vk],seen:new Set(['127'])},null,now+120000)
 assert.ok(s.items.some(x=>x.id==='tg:128'));assert.equal(s.telegramAt,now+60000)
 s=mergeSources(s,{items:[vk],seen:new Set(['127'])},null,now+2*3600000+60001)
 assert.deepEqual(s.items.map(x=>x.id),['127'])
 assert.equal(s.telegramItems.length,2)
 // If a Telegram post is removed or edited within the loaded window, remove
 // it from the visible list; older posts outside that window are retained.
 s=mergeSources(s,null,{items:[],seen:new Set(['tg:128','tg:129']),oldest:128},now+2*3600000+120000)
 assert.ok(!s.telegramItems.some(x=>x.id==='tg:128'))
 assert.ok(s.telegramItems.some(x=>x.id==='tg:127'))
 const z=mergeSources({},null,{items:[tg],seen:new Set(['tg:127']),oldest:127},now)
 assert.equal(z.vkWallAt,0)
 assert.equal(mergeSources(z,null,null,now+1).vkWallAt,0)
 const expired=mergeSources(s,null,null,Date.parse('2026-12-25T19:00Z'));assert.deepEqual(expired.items,[])
})
test('HTML parser filters other channels and forwarded posts; compatible with published frontend',async()=>{
 const {parseHTML}=require('linkedom')
 const {document}=parseHTML('<div class="tgme_widget_message" data-post="avrora_birsk/127"><div class="tgme_widget_message_text">Акция по 25 декабря<br>Скидка 20%</div><time datetime="2026-12-20T10:00:00Z"></time><a class="tgme_widget_message_photo_wrap" style="background-image:url(https://cdn4.telesco.pe/file/abc.jpg)"></a></div><div class="tgme_widget_message" data-post="other/127"><div class="tgme_widget_message_text">Скидка 50%</div></div><div class="tgme_widget_message" data-post="avrora_birsk/128"><div class="tgme_widget_message_forwarded_from">Other</div></div>')
 // Run the same browser-side function against a real DOM parsed from an offline fixture.
 const prev=global.document;global.document=document
 try{
  const rows=extractRows('avrora_birsk')
  assert.equal(rows.length,1);assert.match(rows[0].text,/Скидка 20%/);assert.equal(rows[0].published,published);assert.deepEqual(rows[0].images,['https://cdn4.telesco.pe/file/abc.jpg'])
  const item=parseTelegramPost(rows[0],now);assert.ok(item)
  assert.ok(typeof item.text==='string'&&typeof item.label==='string'&&Array.isArray(item.pics))
 }finally{global.document=prev}
})
test('Unavailable preview never reports an empty successful feed',async()=>{
 let closed=false
 const fake={newPage:async()=>({goto:async()=>({ok:()=>false}),url:()=>'',close:async()=>{closed=true}})}
 await assert.rejects(collectTelegram(fake,'.',now),/public preview unavailable/)
 assert.ok(closed)
})

test('Recent source previews are labelled as announcements, never expired discounts',()=>{
 const a=parseAnnouncement(post('В нашем кинотеатре новая премьера. Следите за афишей.'),now)
 assert.ok(a);assert.equal(a.kind,'announcement');assert.match(a.text,/не подтверждение действующей акции/)
 assert.equal(a.until,published+3*day)
 assert.equal(parseAnnouncement(post('Скидка до 19 декабря'),now),undefined)
 assert.equal(parseAnnouncement(post('Концерт 19 декабря'),now),undefined)
 assert.equal(parseAnnouncement(post('Акция только сегодня'),now),undefined)
 assert.equal(parseAnnouncement(post('Кинотеатр. Новая премьера',{published:now-3*day}),now),undefined)
 assert.equal(parseAnnouncement(post('Событие отменено. Уважаемые гости кинотеатра.'),now),undefined)
 assert.equal(parseAnnouncement(post('Привет'),now),undefined)
 assert.ok(parseAnnouncement(post('',{images:['https://cdn4.telesco.pe/file/abc.jpg']}),now))
 const news=Array.from({length:6},(_,i)=>parseAnnouncement(post('Кинотеатр. Новая премьера номер '+(i+1),{id:String(i+1),published:published+i*1000}),now))
 const r=mergeSources({},null,{items:news,seen:new Set(news.map(x=>x.id)),oldest:1},now)
 assert.deepEqual(r.items.map(x=>x.id),['tg:6','tg:5','tg:4'])
})
