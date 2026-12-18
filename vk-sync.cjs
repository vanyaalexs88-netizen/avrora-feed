// Run with Node and Playwright. Only public, text-based posts.
const fs=require('node:fs'),path=require('node:path')
function parsePost({id,text},now=Date.now()){
 if(!/^\d+$/.test(id)||!/(?:^|[^\p{L}])(?:акция|акции|скидк[аиу]|спецпредложение|промокод)(?!\p{L})/iu.test(text))return
 if(/отмен[её]н|заверш[её]н|не действу|закончилась|розыгрыш/iu.test(text))return
 const months='января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ')
 const normalized=text.replace(/(\d{1,2})\s+([а-я]+)\s+(20\d{2})/giu,(all,d,m,y)=>{
 const month=months.indexOf(m.toLowerCase())+1
 return month?d+'.'+month+'.'+y:all
 })
 const dates=[...normalized.matchAll(/(?:^|[\s(])(с|по|до)\s+(\d{1,2})[./](\d{1,2})[./](20\d{2})\b/giu)]
 if(/(?:^|\s)с\s+\d/iu.test(normalized)&&!dates.some(d=>d[1].toLowerCase()==='с'))return
 if(/\d{1,2}:\d{2}/.test(normalized))return
 const end=dates.find(d=>/^по$/iu.test(d[1]))
 if(!end||dates.length>2)return
 const start=dates.find(d=>/^с$/iu.test(d[1]))
 if(dates.length===2&&!start)return
 const stamp=d=>{
 const t=Date.UTC(+d[4],+d[3]-1,+d[2])
 const date=new Date(t)
 return date.getUTCDate()===+d[2]&&date.getUTCMonth()===+d[3]-1?t-5*3600000:NaN
 }
 const from=start?stamp(start):now,until=stamp(end)+86400000
 if(!(from<until&&until>now))return
 return {id,from,until,label:text.split('\n')[0].trim().slice(0,90)}
}
async function sync(){
 const {chromium}=require('playwright')
 const browser=await chromium.launch({channel:'chrome'})
 try{
 const p=await browser.newPage()
 await p.goto('https://vk.ru/krk_avrora',{waitUntil:'domcontentloaded',timeout:30000})
 const selector='.post_info a[href^="/wall-60995916_"]'
 await p.waitForSelector(selector,{timeout:15000})
 await p.waitForTimeout(2000)
 const posts=await p.locator(selector).evaluateAll(links=>links.map(a=>({
 id:a.getAttribute('href').split('_')[1],
 text:a.closest('.post_info').innerText.split('Показать ещё')[0].trim()
 })))
 const data={checked:Date.now(),items:posts.map(p=>parsePost(p)).filter(Boolean)}
 const output='window.acceptOffers('+JSON.stringify(data).replaceAll('<','\\u003c')+')'
 fs.writeFileSync(path.join(__dirname,'vk-feed.js'),output)
 console.log(new Date().toLocaleString(),posts.length,'публикаций,',data.items.length,'акций с подтверждёнными датами')
 }finally{await browser.close()}
}
module.exports=parsePost
if(require.main===module){
 const loop=async()=>{try{await sync()}catch(e){console.error(e.message);if(process.argv.includes('--once'))process.exitCode=1}
 if(!process.argv.includes('--once'))setTimeout(loop,15*60*1000)}
 loop()
}
