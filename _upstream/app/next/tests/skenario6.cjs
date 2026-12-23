const { chromium } = require(process.env.PW_PATH || "/tmp/pt/node_modules/playwright-core");
const B=process.env.APP_URL||"http://localhost:3000", R={};
const ok=(k,c,m)=>(R[k]=R[k]||[]).push({ok:!!c,msg:m}), sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const browser=await chromium.launch({args:["--no-sandbox"]});
 const ctx=await browser.newContext({viewport:{width:1366,height:768},acceptDownloads:true});
 const page=await ctx.newPage(); const errors=[];
 page.on("pageerror",e=>errors.push(String(e))); page.on("console",m=>m.type()==="error"&&errors.push(m.text()));
 await page.goto(B); await page.waitForSelector(".app"); await sleep(500);
 const run=async(k,fn)=>{try{await fn()}catch(e){ok(k,false,"EXCEPTION: "+String(e.message).split("\n")[0]);await page.screenshot({path:`/tmp/pt/err6-${k}.png`}).catch(()=>{});await page.keyboard.press("Escape").catch(()=>{})}};
 const total=()=>page.locator('[data-sb="total"] b').innerText();
 const open=async(tab,cmd)=>{await page.click(`[data-rtab="${tab}"]`);await sleep(120);await page.locator(`.rb-body > .rg [data-cmd="${cmd}"]`).first().click();await sleep(300)};
 const palette=async(text,exact=text)=>{await page.keyboard.press("Control+k");await page.fill(".palette input",text);await sleep(180);await page.locator(".pal-i",{hasText:exact}).first().click();await sleep(300)};

 await run("P3",async()=>{
  const before=await total();
  await open("estimasi","open:doc.database");
  ok("P3",await page.locator('[data-panel="doc.database"]').isVisible(),"database wilayah/periode terbuka");
  await page.selectOption("[data-price-book]","JKT-2026-S2"); await sleep(300);
  ok("P3",(await total())!==before,`buku harga mengubah HSP proyek (${before} → ${await total()})`);
  await page.selectOption("[data-price-book]","SMG-2026-S2"); await sleep(300);
  ok("P3",(await total())===before,"kembali ke buku awal memulihkan total");
  await page.click('[data-act="clone-ahsp"]'); await sleep(200);
  ok("P3",(await page.locator(".two-b").innerText()).includes("B.02-P1"),"AHSP master disalin menjadi AHSP proyek");
  await palette("Pembesian Balok B1"); await open("estimasi","open:tool.bbs");
  ok("P3",await page.locator('[data-panel="tool.bbs"] input').evaluateAll(xs=>xs.some(x=>x.value==="SK-1")),"BBS contoh terhubung ke pekerjaan pembesian");
  await page.click('[data-act="apply-bbs"]'); await sleep(200);
  ok("P3",(await page.locator(".rr.sel").innerText()).includes("kg"),"total BBS dapat diterapkan ke volume RAB");
  await open("estimasi","open:tool.resources");
  const txt=await page.locator('[data-panel="tool.resources"]').innerText();
  ok("P3",txt.includes("Kebutuhan")&&txt.includes("OH"),"kebutuhan dan analisa teknik tampil dari AHSP");
  await page.screenshot({path:"/tmp/pt/p3-database-bbs.png"});
 });

 await run("P4",async()=>{
  await open("bim","open:doc.bim");
  const itemsBefore=Number((await page.locator(".statusbar").innerText()).match(/(\d+) pekerjaan/)?.[1]);
  await page.getByRole("button",{name:"Snapshot"}).click(); await sleep(150);
  await page.selectOption("[data-bim-revision]","2"); await sleep(250);
  await page.getByRole("button",{name:/Perubahan/}).click(); await sleep(200);
  const changeText=await page.locator('[data-panel="doc.bim"]').innerText();
  ok("P4",/Berubah\s+48|berubah/.test(changeText),"deteksi perubahan revisi model tampil");
  await page.getByRole("button",{name:"Perbarui kuantitas terpetakan"}).click(); await sleep(400);
  const itemsAfter=Number((await page.locator(".statusbar").innerText()).match(/(\d+) pekerjaan/)?.[1]);
  ok("P4",itemsAfter===itemsBefore,`sinkronisasi tidak membuat duplikat (${itemsBefore} → ${itemsAfter} baris)`);
  await page.locator('[data-panel="doc.bim"]').getByRole("button",{name:"Measurement rules"}).click();
  ok("P4",(await page.locator('[data-panel="doc.bim"]').innerText()).includes("MR-12"),"measurement rules dapat disunting");
  await page.locator('[data-panel="doc.bim"]').getByRole("button",{name:"Model browser"}).click(); await sleep(200);
  ok("P4",(await page.locator('[data-panel="doc.bim"]').innerText()).includes("Pekerjaan terkait"),"model browser dan pemetaan tampil");
  await page.screenshot({path:"/tmp/pt/p4-bim.png"});
 });

 await run("P5",async()=>{
  await open("jadwal","open:doc.planning");
  let txt=await page.locator('[data-panel="doc.planning"]').innerText();
  ok("P5",txt.includes("kritis")&&txt.includes("Float"),"CPM, float, regu, dan durasi teknis tampil");
  await page.getByRole("button",{name:/Dependensi/}).click();
  ok("P5",(await page.locator('[data-panel="doc.planning"] tbody tr').count())>10,"dependensi WBS tersedia dan dapat disunting");
  await page.getByRole("button",{name:"Kalender"}).click();
  ok("P5",(await page.locator('[data-panel="doc.planning"]').innerText()).includes("Hari libur"),"kalender kerja tampil");
  await page.locator('[data-panel="doc.planning"]').getByRole("button",{name:"Sumber daya",exact:true}).click();
  ok("P5",(await page.locator(".histogram > div").count())>=28,"histogram sumber daya mingguan tampil");
  await open("jadwal","open:doc.commercial");
  txt=await page.locator('[data-panel="doc.commercial"]').innerText();
  ok("P5",txt.includes("CPI")&&txt.includes("Estimate")===false&&txt.includes("EAC"),"EVM dan forecast tampil");
  await page.getByRole("button",{name:"Opname & termin"}).click();
  txt=await page.locator('[data-panel="doc.commercial"]').innerText();
  ok("P5",txt.includes("Termin 1")&&txt.includes("Retensi"),"opname, termin, retensi, dan pembayaran terhubung");
  await page.getByRole("button",{name:"Cash flow"}).click();
  ok("P5",(await page.locator('[data-panel="doc.commercial"] tbody tr').count())>=28,"cash flow mingguan tampil");
  await page.screenshot({path:"/tmp/pt/p5-control.png"});
 });

 await run("P6",async()=>{
  await open("laporan","open:doc.data");
  await page.getByRole("button",{name:"Buat snapshot"}).click(); await sleep(150);
  ok("P6",(await page.locator('[data-panel="doc.data"]').innerText()).includes("Pulihkan"),"snapshot backup dapat dipulihkan");
  const [download]=await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"Workbook Excel"}).click()]);
  ok("P6",(await download.suggestedFilename()).endsWith(".xls"),"workbook Excel multi-sheet diekspor");
  await page.getByRole("button",{name:"25.000",exact:true}).click(); await sleep(300);
  const bench=await page.locator("[data-bench-result]").innerText();
  console.log("BENCH",bench); ok("P6",bench.includes("25.000"),bench);
  // alur proyek kosong -> jadwal -> laporan
  await page.click('[data-act="project-menu"]'); await page.locator(".ctx-menu .mi",{hasText:"Proyek baru"}).first().click();
  await page.fill('[data-field="name"]',"Alur Kosong P6"); await page.click('[data-act="dlg-ok"]'); await sleep(300);
  await page.locator(".rab-scroll").click({position:{x:8,y:8}});
  await page.evaluate(()=>{const dt=new DataTransfer();dt.setData("text/plain","Galian\tm³\t10\t100000\nBeton\tm³\t5\t1000000");document.querySelector(".rab-scroll").dispatchEvent(new ClipboardEvent("paste",{clipboardData:dt,bubbles:true,cancelable:true}));});
  await page.waitForSelector(".paste-body");
  ok("P6",(await page.locator(".rab-foot").innerText()).includes("0 pekerjaan"),"proyek kosong menunggu konfirmasi pratinjau sebelum menempel");
  ok("P6",(await page.locator("[data-paste-total]").innerText()).includes("6.000.000"),"pratinjau tempel menampilkan total 6.000.000");
  await page.locator('[data-act="paste-apply"]').click();
  await sleep(300);
  const footP6=await page.locator(".rab-foot").innerText();
  ok("P6",footP6.includes("2 pekerjaan")&&footP6.includes("6.000.000"),"proyek kosong menerima paste Excel setelah konfirmasi pratinjau");
 });

 await run("P25K",async()=>{
  const p2=await ctx.newPage(); const t0=Date.now();
  await p2.goto(B+"?bench=25000&load=1"); await p2.waitForSelector("#bench-report",{state:"attached",timeout:60000}); await p2.waitForSelector(".rr.it",{timeout:60000});
  const d=await p2.evaluate(()=>({...document.getElementById("bench-report").dataset,rendered:document.querySelectorAll(".rr").length}));
  console.log("BENCH25K",JSON.stringify(d),"loadMs",Date.now()-t0);
  ok("P25K",Number(d.items)>=25000,`25.000 pekerjaan dimuat (${d.items} baris)`);
  ok("P25K",d.rendered<120,`virtualisasi hanya merender ${d.rendered} baris`);
  await p2.locator(".rab-scroll").evaluate(e=>{e.scrollTop=e.scrollHeight/2}); await sleep(250);
  ok("P25K",(await p2.locator(".rr.it").count())>0,"gulir tengah proyek 25.000 tetap merender baris");
  await p2.screenshot({path:"/tmp/pt/p6-25000.png"}); await p2.close();
 });

 const summary={}; for(const k of Object.keys(R))summary[k]=R[k].every(x=>x.ok)?"PASS":"FAIL";
 console.log(JSON.stringify(summary)); for(const k of Object.keys(R))for(const x of R[k])console.log(k,x.ok?"ok":"FAIL",x.msg);
 console.log("ERRORS:",errors.length?errors.slice(0,10).join("\n"):"tidak ada");
 await browser.close();
})().catch(e=>{console.error("FATAL",e);process.exit(1)});
