// Same normal entry and virtual clock for the autonomous player and isolated probes.
export async function openNative(browser,server,cfg){
  const page=await browser.newPage({viewport:{width:960,height:720}});try{
    await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(server.url).origin?r.continue():r.abort());
    await page.clock.install({time:new Date('2020-01-01T00:00:00Z')});await page.clock.pauseAt(new Date('2020-01-01T00:00:10Z'));
    await page.goto(new URL(cfg.urlPath,server.url).href);await page.waitForFunction(()=>!!window.__gameTest,null,{polling:50,timeout:15000});
    if(cfg.startSelector){const b=page.locator(cfg.startSelector);if(await b.count()&&await b.isVisible())await b.click();}
    await page.clock.runFor(50);return page;
  }catch(e){await page.close();throw e;}
}
export const get=page=>page.evaluate(()=>window.__gameTest.getSnapshot());
export const events=page=>page.evaluate(()=>window.__gameTest.getEvents(-1));
