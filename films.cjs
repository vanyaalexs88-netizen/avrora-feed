const fs=require('node:fs'),path=require('node:path')
const {setTimeout: delay}=require('node:timers/promises')
const MAX_ATTEMPTS=2

async function collectFilms(browser){
 const page=await browser.newPage({locale:'ru-RU',timezoneId:'Asia/Yekaterinburg'})
 try{
 const response=await page.goto('https://kinowidget.kinoplan.ru/afisha/1830',{waitUntil:'domcontentloaded',timeout:30000})
 if(response && !response.ok()){
  const status=response.status()
  throw Object.assign(new Error('Kinoplan HTTP '+status),{retryable:status===408 || status===429 || status>=500})
 }
 await Promise.all([
  page.waitForSelector('.calendar__date[data-date]',{timeout:15000}),
  page.waitForSelector('.release__poster-img[style]',{timeout:15000})
 ])
 const dates=await page.locator('.calendar__date[data-date]').evaluateAll(nodes=>[...new Set(nodes.map(n=>n.dataset.date))].slice(0,6))
 const movies=new Map(),seen=new Set()
 for(const date of dates){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))continue
 const day=page.locator('.calendar__date[data-date="'+date+'"]').first()
 const active=await page.locator('.calendar__date--active[data-date]').evaluateAll(nodes=>nodes[0]?.dataset.date)
 if(active!==date && await day.getAttribute('data-active',{timeout:3500})!=='true'){
 const before=await page.locator('.seance-item').evaluateAll(ns=>ns.map(n=>n.pathname).join())
 try{
 await day.click({timeout:3000})
 await page.waitForFunction(({date,before})=>document.querySelector('.calendar__date--active')?.dataset.date===date&&[...document.querySelectorAll('.seance-item')].map(n=>n.pathname).join()!==before&&document.querySelector('.seance-item'),{date,before},{timeout:6500})
 }catch(err){
  if(err.name!=='TimeoutError')throw err
  console.warn('Кино: '+date+' — не дождались сеансов после выбора даты')
  continue
 }
 }else{
  try{await page.waitForSelector('a.seance-item',{timeout:6500})}
  catch(err){
   if(err.name!=='TimeoutError')throw err
   console.warn('Кино: '+date+' — на активной дате сеансы не появились')
   continue
  }
 }
 const rows=await page.locator('a.release').evaluateAll((nodes,date)=>nodes.map(a=>({
  id:a.pathname.match(/^\/release\/1830\/(\d+)$/)?.[1],
  title:a.querySelector('.release-description__title')?.textContent.trim(),
  age:a.querySelector('.release-description__age')?.textContent.trim(),
  img:a.querySelector('.release__poster-img')?.style.backgroundImage.slice(5,-2),
  genre:a.querySelector('.release-description__genre')?.textContent.trim(),
  card:!!a.querySelector('img[src*="pushkin"]'),
  sessions:[...a.querySelectorAll('a.seance-item')].map(s=>({
   date,time:s.querySelector('.seance-item__time')?.textContent.trim(),
   hall:s.querySelector('.seance-item__hall')?.textContent.trim(),
   info:[...s.querySelectorAll('.seance-item__description span')].map(n=>n.textContent.trim()).join(' · '),
   path:s.pathname
  })).filter(s=>/^\d\d:\d\d$/.test(s.time)&&/^\/seats\/1830\/\d+\/[a-z\d]+$/i.test(s.path))
 })).filter(x=>x.id&&x.title&&x.img),date)
 for(const row of rows){
 if(!movies.has(row.id))movies.set(row.id,{...row,sessions:[]})
 for(const s of row.sessions){
 if(seen.has(s.path)||!s.path.startsWith('/seats/1830/'+row.id+'/'))continue
 seen.add(s.path);movies.get(row.id).sessions.push(s)
 }
 }
 }
 const items=[...movies.values()].filter(m=>m.sessions.length)
 console.log('Сеансов:',seen.size)
 if(!items.length)throw Object.assign(new Error('Нет фильмов'),{retryable:true})
 return items
 }finally{await page.close()}
}

module.exports=async function films(browser,dir){
 let items
 for(let attempt=1;attempt<=MAX_ATTEMPTS;attempt++){
  try{items=await collectFilms(browser);break}
  catch(err){
   const transient=err.retryable===true || err.name==='TimeoutError' ||
    /net::ERR_(?:CONNECTION_RESET|CONNECTION_TIMED_OUT|TIMED_OUT|TEMPORARILY_THROTTLED|NAME_NOT_RESOLVED|EMPTY_RESPONSE)/.test(err.message)
   if(!transient || attempt===MAX_ATTEMPTS)throw err
   console.warn('Кино: попытка '+attempt+'/'+MAX_ATTEMPTS+' не удалась: '+err.message.split('\n')[0]+'. Повторяем.')
   await delay(1500)
  }
 }
 const data=JSON.stringify({checked:Date.now(),items}).replaceAll('<','\\u003c')
 fs.writeFileSync(path.join(dir,'films-feed.js'),'window.movies('+data+')')
 if(process.env.GITHUB_ACTIONS==='true')fs.writeFileSync(path.join(dir,'films.json'),data)
 console.log('Фильмов:',items.length)
}
if(require.main===module)(async()=>{
 const browser=await require('playwright').chromium.launch({channel:'chrome'})
 try{await module.exports(browser,path.resolve(__dirname,'..'))}finally{await browser.close()}
})()
