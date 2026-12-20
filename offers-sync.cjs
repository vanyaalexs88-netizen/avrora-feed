const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const sharp=require('sharp'),{chromium}=require('playwright')
const parsePost=require('./vk-sync.cjs')
const {collectTelegram,mergeSources}=require('./telegram-sync.cjs')
const local=name=>path.join(__dirname,name)
const hash=b=>crypto.createHash('sha256').update(b).digest('hex').slice(0,20)
const originals=["363387af4bfaaf2650e8","27a75cbbcc68ce9323c5","9852ba503a1502f056eb","a8df6c86a81b717bde74","10de979af63d88eb0067","75ae97972636e3f3bf14"]
async function image(p,url){
 if(!/^https:\/\/[\w.-]+\.(userapi\.com|vkuserphoto\.ru)\//i.test(url))throw Error('Unknown image source')
 const r=await p.request.get(url,{timeout:10000,maxRedirects:0})
 if(!r.ok())throw Error('Image '+r.status())
 const bytes=await r.body()
 const key=hash(await sharp(bytes).resize(360).png().toBuffer())
 const file=local('promo-'+key+'.webp')
 if(!fs.existsSync(file))await sharp(bytes).resize({width:980,withoutEnlargement:true}).webp({quality:90}).toFile(file)
 const apiPosters={'842479ecb3afefd418a9':3,'90fe1444bf8835331be7':4,'af39eb04fbf5553696a0':5}
 return {key,known:apiPosters[key]??originals.indexOf(key)}
}
async function load(browser,slug){
 const p=await browser.newPage({locale:'ru-RU',timezoneId:'Asia/Yekaterinburg',viewport:{width:1280,height:960}})
 await p.goto('https://vk.com/'+slug,{waitUntil:'domcontentloaded',timeout:45000})
 return p
}
async function vk(method,args){
 const body=new URLSearchParams({...args,count:100,v:'5.199',access_token:process.env.VK_SERVICE_TOKEN})
 const res=await fetch('https://api.vk.com/method/'+method,{method:'POST',body,signal:AbortSignal.timeout(20000)})
 const data=await res.json()
 if(!Array.isArray(data.response?.items))throw Error('VK API '+method+' '+(data.error?.error_code||res.status))
 return data.response.items
}
function pictures(row){
 return (row.attachments||[]).map(a=>a.photo?.sizes?.slice().sort((a,b)=>b.width-a.width)[0]?.url).filter(Boolean)
}
async function topic(browser){
 if(process.env.VK_SERVICE_TOKEN){
 const rows=await vk('board.getComments',{group_id:60995916,topic_id:35982650,sort:'desc'})
 const urls=[...new Set(rows.flatMap(pictures))]
 const rules=rows.map(r=>r.text).filter(Boolean).join('\n')
 if(!urls.length&&!rules)throw Error('Пустое обсуждение ВК')
 const p=await browser.newPage()
 return {posters:await Promise.all(urls.slice(0,18).map(src=>image(p,src))),rules:rules.slice(0,6000)}
 }
 const p=await load(browser,'topic-60995916_35982650')
 await p.waitForFunction(()=>/АКЦИИ/i.test(document.title)&&document.body.innerText.includes('Действия'),null,{timeout:75000}).catch(()=>{throw Error('ВК не показал тему акций')})
 await p.waitForFunction(()=>Array.from(document.images).some(e=>e.complete&&e.naturalWidth&&e.width>=100&&/\.(userapi\.com|vkuserphoto\.ru)\//i.test(e.src)),null,{timeout:25000}).catch(()=>{})
 await p.waitForTimeout(2500)
 const {urls,rules}=await p.evaluate(()=>{
 const txt=document.body.innerText
 return {urls:[...new Set(Array.from(document.images).filter(e=>e.width>=100&&/\.(userapi\.com|vkuserphoto\.ru)\//i.test(e.src)).map(e=>e.src))],
 rules:txt.split('Действия').slice(1).map(s=>s.split(/\n\d{1,2} [а-я]{3}/i)[0].trim()).filter(Boolean).join('\n')}
 })
 if(!urls.length)throw Error('ВК не показал изображения акций')
 const posters=await Promise.all(urls.slice(0,18).map(src=>image(p,src)))
 return {posters,rules:rules.slice(0,2400)}
}
async function wall(browser){
 let p,posts
 if(process.env.VK_SERVICE_TOKEN){
 p=await browser.newPage()
 const rows=await vk('wall.get',{domain:'krk_avrora',filter:'owner'})
 posts=rows.map(r=>({id:String(r.id),text:r.text||'',images:pictures(r)}))
 }else{
 p=await load(browser,'krk_avrora')
 const selector='.post_info a[href^="/wall-60995916_"]'
 await p.waitForSelector(selector,{timeout:75000}).catch(()=>{throw Error('ВК не показал записи группы')})
 await p.waitForTimeout(1700)
 posts=await p.locator(selector).evaluateAll(links=>links.map(a=>{
 const post=a.closest('.post_info'),txt=post.querySelector('.wall_post_text,.vkitShowMoreText__text,.showmoretext-in')?.innerText||post.innerText.split('\nПоказать ещё')[0].split('\nОценили')[0]
 return {id:a.getAttribute('href').split('_')[1].split('?')[0],text:txt.trim(),images:Array.from(post.querySelectorAll('img')).filter(e=>(e.width>125||e.matches('.media-grid-image'))&&/\.(userapi\.com|vkuserphoto\.ru)\//i.test(e.src)).map(e=>e.src)}
 }))
 }
 if(!posts.length)throw Error('Нет записей ВК')
 const items=[]
 const seen=new Set()
 for(const post of posts){
 if(seen.has(post.id))continue
 seen.add(post.id)
 const item=parsePost(post)
 if(!item)continue
 const pics=await Promise.allSettled(post.images.slice(0,4).map(src=>image(p,src)))
 items.push({...item,text:post.text.slice(0,6000),pics:pics.filter(r=>r.status==='fulfilled').map(r=>r.value.key)})
 }
 console.log('Записей в ленте:',posts.length)
 return {items,seen}
}
async function sync(){
 const browser=await chromium.launch({channel:'chrome'})
 try{
 const movies=require(fs.existsSync(local('films.cjs'))?'./films.cjs':'./cloud/films.cjs')
 const [t,w,f,tg]=await Promise.allSettled([topic(browser),wall(browser),movies(browser,__dirname),collectTelegram(browser,__dirname)])
 if(f.status==='rejected')console.error('Кино:',f.reason.message)
 const dest=local('offers-feed.js')
 const old=fs.existsSync(dest)?JSON.parse(fs.readFileSync(dest,'utf8').trim().slice('window.offerData('.length,-1)):{}
 const data={...old}
 if(t.status==='fulfilled')Object.assign(data,t.value,{topicAt:Date.now()})
 else console.error(t.reason.message)
 if(w.status==='rejected')console.error(w.reason.message)
 if(tg.status==='fulfilled'){data.telegramSource=tg.value.metrics;console.log('Telegram: '+tg.value.count+' posts checked, '+tg.value.items.filter(i=>i.kind!=='announcement').length+' dated offers/events, '+tg.value.items.filter(i=>i.kind==='announcement').length+' recent announcements.');console.log('Telegram source metrics:',JSON.stringify(tg.value.metrics))}
 else {
  const warning='Telegram public preview unavailable; retained last verified source snapshot.'
  console.warn('::warning::'+warning)
  if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,warning+'\n')
 }
 Object.assign(data,mergeSources(old,w.status==='fulfilled'?w.value:null,tg.status==='fulfilled'?tg.value:null,Date.now()))
 if(!data.topicAt)throw Error('Не удалось получить тему акций')
 if(process.env.GITHUB_ACTIONS==='true'){
 if([t,w].some(r=>r.status==='rejected')){
 const msg='ВК недоступен. Проверьте VK_SERVICE_TOKEN. Сохранены последние доступные условия.'
 console.warn('::warning::'+msg)
 if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,msg+'\n')
 if(process.env.VK_SERVICE_TOKEN)process.exitCode=1
 }
 if(f.status==='rejected')process.exitCode=1
 }
 fs.writeFileSync(dest,'window.offerData('+JSON.stringify(data).replaceAll('<','\\u003c')+')')
 if(process.env.GITHUB_ACTIONS==='true')fs.writeFileSync(local('offers.json'),JSON.stringify(data))
 console.log(new Date().toLocaleString(),data.posters.map(x=>x.known),data.items?.length,data.rules.slice(0,350))
 }finally{await browser.close()}
}
async function loop(){
 try{await sync()}catch(err){console.error(err.message);if(process.argv.includes('--once'))process.exitCode=1}
 if(!process.argv.includes('--once'))setTimeout(loop,15*60*1000)
}
loop()
