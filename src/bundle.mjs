import { build } from "esbuild"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import assert from "node:assert/strict"

export async function bundle(js,file,evidence) {
  const local = p => fileURLToPath(new URL(p,import.meta.url))
  const html=js.replace(/\.rule\.js$/,".html")
  const entry='import * as mod from '+JSON.stringify(js)+'; import {mount} from '+JSON.stringify(local("./browser.js"))+'; mount(mod,'+JSON.stringify(file)+')'
  const result=await build({stdin:{contents:entry,resolveDir:process.cwd()},platform:"browser",
    bundle:true,write:false,minify:true,target:"es2022",legalComments:"none"})
  const script=result.outputFiles[0].text.replace(/<\/script/gi,"<\\/script")
  fs.writeFileSync(html,fs.readFileSync(local("./explorer.html"),"utf8").replace("/*BUNDLE*/",()=>script))
  if (evidence) await capture(html)
  return path.relative(".",html)
}

async function capture(html) {
  const {chromium}=await import("playwright")
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  try {
    const page=await browser.newPage({viewport:{width:1360,height:960},deviceScaleFactor:1.5,offline:true})
    const errors=[]
    page.on("pageerror",e=>errors.push(e.stack))
    page.on("console",m=>{if(m.type()==="error") errors.push(m.text())})
    await page.goto(pathToFileURL(html).href)
    assert.deepEqual(errors,[])
    const result=page.locator("#result")
    const initial=await result.innerText()
    const saved=await page.locator("#json").inputValue()
    assert.ok(saved && await page.locator(".step").count(),"Expected a valid initial decision")
    if (await page.locator("#matrix div").count()) assert.equal(await page.locator("#matrix .active").count(),1)
    fs.mkdirSync("docs/evidence",{recursive:true})
    const stem=path.basename(html,".html")
    await page.screenshot({path:"docs/evidence/"+stem+".png",fullPage:true})
    if (await page.locator("#scenario option").count()>2) {
      await page.selectOption("#scenario","1")
      if (["saas-pricing","card-combat","underwriting"].includes(stem)) assert.notEqual(await result.innerText(),initial)
    }
    const select=page.locator("#fields select").first()
    if (await select.count()) await select.selectOption("0")
    const slider=page.locator("input[type=range]").first()
    if (await slider.count()) await slider.press("End")
    if (["saas-pricing","card-combat","underwriting"].includes(stem)) assert.notEqual(await result.innerText(),initial)
    await page.click("summary")
    await page.fill("#json",saved)
    await page.click("#replay")
    assert.equal(await result.innerText(),initial)
    assert.equal(await page.locator("#json").inputValue(),saved)
    await page.setViewportSize({width:390,height:844})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    assert.deepEqual(errors,[])
    console.log("Chromium verified",stem,"· offline, replay, mobile width, 0 console errors")
  } finally { await browser.close() }
}
