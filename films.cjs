const fs=require('node:fs'),path=require('node:path')
module.exports=async function films(browser,dir){
 const page=await browser.newPage({locale:'ru-RU',timezoneId:'Asia/Yekaterinburg'})
 try{
 await page.goto('https://kinowidget.kinoplan.ru/afisha/1830',{waitUntil:'domcontentloaded',timeout:30000})
 await page.waitForSelector('.release__poster-img[style]',{timeout:15000})
 const items=await page.locator('a.release').evaluateAll(nodes=>nodes.map(a=>({
  id:a.pathname.match(/^\/release\/1830\/(\d+)$/)?.[1],
  title:a.querySelector('.release-description__title')?.textContent.trim(),
  age:a.querySelector('.release-description__age')?.textContent.trim(),
  img:a.querySelector('.release__poster-img')?.style.backgroundImage.slice(5,-2),
  card:!!a.querySelector('img[src*="pushkin"]')
 })).filter(x=>x.id&&x.title&&x.img))
 if(!items.length)throw Error('Нет фильмов')
 const data=JSON.stringify({checked:Date.now(),items}).replaceAll('<','\\u003c')
 fs.writeFileSync(path.join(dir,'films-feed.js'),'window.movies('+data+')')
 if(process.env.GITHUB_ACTIONS==='true')fs.writeFileSync(path.join(dir,'films.json'),data)
 console.log('Фильмов:',items.length)
 }finally{await page.close()}
}
if(require.main===module)(async()=>{
 const browser=await require('playwright').chromium.launch({channel:'chrome'})
 try{await module.exports(browser,path.resolve(__dirname,'..'))}finally{await browser.close()}
})()
