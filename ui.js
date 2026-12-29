/* ===== UI: canvas rendering, controls, panels. Uses globals from core.js ===== */
(function(){
  let settings=defaultSettings();
  let world=new World(settings);
  // restore the locally saved world, if there is one, so a session can be
  // picked back up where it left off instead of starting over every visit
  const SAVE_KEY='evo-swarm-life-save-v1';
  try{
    const saved=localStorage.getItem(SAVE_KEY);
    if(saved){ world=deserializeWorld(saved); settings=world.s; }
  }catch(err){ /* corrupted or unavailable save: start fresh */ }
  let lastSave=0;
  function autosave(){
    try{ localStorage.setItem(SAVE_KEY, serializeWorld(world)); lastSave=performance.now(); }catch(err){}
  }
  document.addEventListener('visibilitychange',()=>{ if(document.hidden) autosave(); });
  window.addEventListener('beforeunload',autosave);
  let playing=false;
  let speed=20;
  let selected=null; // selected person for inspector
  let lastFrame=performance.now();
  let tickAccum=0;
  let lastStatsRender=0;

  const cv=document.getElementById('cv');
  const ctx=cv.getContext('2d');
  function resize(){ const wrap=document.getElementById('canvasWrap'); cv.width=wrap.clientWidth; cv.height=wrap.clientHeight; }
  window.addEventListener('resize',resize); resize();

  // ---------- Settings panel ----------
  const settingsHost=document.getElementById('settingsHost');
  const presetRow=document.getElementById('presetRow');
  function buildSettingsUI(){
    presetRow.innerHTML='';
    for(const name in PRESETS){
      const b=document.createElement('button'); b.className='btn'; b.textContent=name;
      b.onclick=()=>{ settings=defaultSettings(); Object.assign(settings,PRESETS[name]); buildSettingsUI(); newRun(); };
      presetRow.appendChild(b);
    }
    settingsHost.innerHTML='';
    const groups={};
    for(const s of SETTINGS){ (groups[s.g]=groups[s.g]||[]).push(s); }
    for(const gname in groups){
      const grp=document.createElement('div'); grp.className='grp';
      const h=document.createElement('h4'); h.textContent=gname; grp.appendChild(h);
      for(const s of groups[gname]){
        const d=document.createElement('div'); d.className='setting';
        const lbl=document.createElement('label');
        lbl.innerHTML=s.l+'<span class="sv">'+settings[s.k]+'</span>'+(s.r?' <small style="color:var(--sub)">(needs New run)</small>':'');
        d.appendChild(lbl);
        const desc=document.createElement('div'); desc.className='desc'; desc.textContent=s.d; d.appendChild(desc);
        const inp=document.createElement('input'); inp.type='range'; inp.min=s.min; inp.max=s.max; inp.step=s.step; inp.value=settings[s.k];
        inp.oninput=()=>{ settings[s.k]=parseFloat(inp.value); lbl.querySelector('.sv').textContent=settings[s.k]; if(!s.r) world.s=settings; };
        d.appendChild(inp);
        grp.appendChild(d);
      }
      settingsHost.appendChild(grp);
    }
  }
  buildSettingsUI();

  // ---------- Controls ----------
  document.getElementById('playBtn').onclick=function(){
    playing=!playing; this.textContent=playing?'⏸ Pause':'▶ Play'; this.classList.toggle('active',playing);
    if(!playing) autosave();
    document.getElementById('pauseInfo').style.display=playing?'none':'inline-block';
  };
  document.getElementById('speedSel').onchange=e=>speed=parseFloat(e.target.value);
  document.getElementById('stepDayBtn').onclick=()=>{ for(let i=0;i<DAY_TICKS;i++) world.step(); refreshAll(); };
  document.getElementById('stepGenBtn').onclick=()=>{ for(let i=0;i<DAY_TICKS*365*20;i++){ world.step(); if(i%5000===0 && world.people.filter(p=>p.alive).length===0) break; } refreshAll(); };
  document.getElementById('newBtn').onclick=()=>{ if(confirm('Start a brand-new run with current settings? This discards the current world.')) newRun(); };
  document.getElementById('saveBtn').onclick=()=>{
    const json=serializeWorld(world);
    const blob=new Blob([json],{type:'application/json'});
    const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download='evo-world-day'+world.day+'.json'; a.click();
  };
  document.getElementById('loadBtn').onclick=()=>document.getElementById('fileInput').click();
  document.getElementById('fileInput').onchange=e=>{
    const f=e.target.files[0]; if(!f)return;
    const r=new FileReader();
    r.onload=()=>{ try{ world=deserializeWorld(r.result); settings=world.s; buildSettingsUI(); selected=null; refreshAll(); }catch(err){ alert('Could not load that file: '+err.message); } };
    r.readAsText(f);
  };
  function newRun(){ world=new World({...settings}); selected=null; try{localStorage.removeItem(SAVE_KEY);}catch(err){} autosave(); refreshAll(); }

  // ---------- Tabs ----------
  document.querySelectorAll('.tab').forEach(t=>t.onclick=()=>{
    document.querySelectorAll('.tab').forEach(x=>x.classList.remove('active'));
    document.querySelectorAll('.tabpane').forEach(x=>x.classList.remove('active'));
    t.classList.add('active'); document.getElementById('pane-'+t.dataset.tab).classList.add('active');
  });

  // ---------- Canvas click -> inspect ----------
  cv.addEventListener('click',ev=>{
    const rect=cv.getBoundingClientRect();
    const scale=Math.min(cv.width/W,cv.height/H);
    const offX=(cv.width-W*scale)/2, offY=(cv.height-H*scale)/2;
    const mx=(ev.clientX-rect.left-offX)/scale, my=(ev.clientY-rect.top-offY)/scale;
    let best=null,bd=18;
    for(const p of world.people){ if(!p.alive)continue; const d=Math.hypot(p.x-mx,p.y-my); if(d<bd){bd=d;best=p;} }
    if(best){ selected=best; document.querySelector('.tab[data-tab=inspect]').click(); renderInspector(); }
  });

  // ---------- Rendering ----------
  function familyColor(fid,alpha){ const f=world.families[fid]; const hue=f?f.hue:0; return `hsla(${hue},65%,60%,${alpha})`; }

  function draw(){
    const scale=Math.min(cv.width/W,cv.height/H);
    const offX=(cv.width-W*scale)/2, offY=(cv.height-H*scale)/2;
    ctx.save(); ctx.clearRect(0,0,cv.width,cv.height);
    ctx.fillStyle='#0d1a12'; ctx.fillRect(0,0,cv.width,cv.height);
    ctx.translate(offX,offY); ctx.scale(scale,scale);

    // land
    ctx.fillStyle='#17331b'; ctx.fillRect(0,0,W,H);
    // river
    ctx.fillStyle='#214a63';
    ctx.beginPath();
    for(let y=0;y<=H;y+=8){ const cx=world.riverCenterX(y); ctx.rect(cx-world.riverWidth/2,y,world.riverWidth,8); }
    ctx.fill();
    // oasis
    ctx.fillStyle='#1f5a6e';
    ctx.beginPath(); ctx.arc(world.oasis.x,world.oasis.y,world.oasis.r*0.35,0,7); ctx.fill();
    ctx.strokeStyle='#2e7a4a'; ctx.lineWidth=2;
    ctx.beginPath(); ctx.arc(world.oasis.x,world.oasis.y,world.oasis.r*0.6,0,7); ctx.stroke();

    // plants
    for(const pl of world.plants){
      if(pl.amount<0.5) continue;
      const t=pl.amount/pl.max;
      ctx.fillStyle=`rgba(90,${140+t*80},80,${0.35+t*0.5})`;
      ctx.beginPath(); ctx.arc(pl.x,pl.y,3+t*4,0,7); ctx.fill();
    }

    // section dividers
    ctx.strokeStyle='rgba(255,255,255,0.06)'; ctx.lineWidth=1;
    for(let i=1;i<3;i++){ ctx.beginPath(); ctx.moveTo(i*W/3,0); ctx.lineTo(i*W/3,H); ctx.stroke(); }

    // people
    for(const p of world.people){
      if(!p.alive) continue;
      const col=familyColor(p.familyId,0.95);
      ctx.save(); ctx.translate(p.x,p.y); ctx.rotate(p.heading);
      const r=2.2+p.genes.size*2.3+(p.age<2?-1.2:0);
      ctx.fillStyle=col;
      ctx.beginPath(); ctx.moveTo(r*1.6,0); ctx.lineTo(-r,r*0.8); ctx.lineTo(-r,-r*0.8); ctx.closePath(); ctx.fill();
      if(p.pregnant){ ctx.strokeStyle='#ffd27a'; ctx.lineWidth=1; ctx.beginPath(); ctx.arc(0,0,r+2,0,7); ctx.stroke(); }
      if(p.health<0.35){ ctx.strokeStyle='#e06b6b'; ctx.lineWidth=1; ctx.beginPath(); ctx.arc(0,0,r+3,0,7); ctx.stroke(); }
      ctx.restore();
      if(selected===p){
        ctx.strokeStyle='#fff'; ctx.lineWidth=1.5;
        ctx.beginPath(); ctx.arc(p.x,p.y,9,0,7); ctx.stroke();
      }
    }
    ctx.restore();
  }

  // ---------- Dashboard ----------
  function renderDashboard(){
    const st=world.snapshotStats();
    document.getElementById('d-pop').textContent=st.pop;
    document.getElementById('d-peak').textContent=st.peak;
    document.getElementById('d-gen').textContent=st.avgGen.toFixed(1);
    document.getElementById('d-div').textContent=(st.diversity*100).toFixed(0)+'%';
    document.getElementById('d-births').textContent=st.births;
    document.getElementById('d-deaths').textContent=st.deaths;
    document.getElementById('d-inbreed').textContent=st.inbreedPairings;
    document.getElementById('d-sickinf').textContent=st.sickInfantDeaths;
    const cHost=document.getElementById('d-causes'); cHost.innerHTML='';
    for(const c of CAUSES){
      const row=document.createElement('div'); row.className='row';
      row.innerHTML=`<span>${c}</span><b>${st.causeCounts[c]||0}</b>`; cHost.appendChild(row);
    }
    const fHost=document.getElementById('d-families'); fHost.innerHTML='';
    for(const fid in st.famStats){
      const f=st.famStats[fid];
      const row=document.createElement('div'); row.className='row';
      row.innerHTML=`<span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:hsl(${f.hue},65%,60%);margin-right:5px"></span>${f.name}</span><b>${f.alive} alive</b>`;
      fHost.appendChild(row);
    }
    document.getElementById('dayLbl').textContent=world.day;
    document.getElementById('yearLbl').textContent=world.year;
    document.getElementById('popLbl').textContent=st.pop;
    document.getElementById('birthsLbl').textContent=st.births;
    document.getElementById('deathsLbl').textContent=st.deaths;
  }

  function renderLog(){
    const host=document.getElementById('logHost');
    host.innerHTML='';
    const items=world.log.slice(-80).reverse();
    for(const it of items){ const d=document.createElement('div'); d.textContent=`Day ${it.day}: ${it.text}`; host.appendChild(d); }
  }

  function barRow(label,val){
    const wrap=document.createElement('div');
    wrap.innerHTML=`<div class="row"><span>${label}</span><span>${(val*100).toFixed(0)}%</span></div><div class="barwrap"><div class="bar" style="width:${clamp(val*100,0,100)}%"></div></div>`;
    return wrap;
  }
  function renderInspector(){
    const host=document.getElementById('inspectHost'); host.innerHTML='';
    if(!selected || !selected.alive){ host.innerHTML='<div class="desc">Click a living person on the map to inspect them.</div>'; return; }
    const p=selected;
    const box=document.createElement('div'); box.className='personbox';
    const fam=world.families[p.familyId];
    box.innerHTML=`<div style="font-weight:600;margin-bottom:6px">${fam?fam.name:p.familyId} · ${p.sex==='M'?'Male':'Female'} · gen ${p.generation} · age ${p.age.toFixed(1)}</div>`;
    host.appendChild(box);
    const needs=document.createElement('div'); needs.className='personbox'; needs.style.marginTop='8px';
    needs.appendChild(labelEl('Needs & state'));
    needs.appendChild(barRow('Health',p.health));
    needs.appendChild(barRow('Hunger',p.hunger));
    needs.appendChild(barRow('Thirst',p.thirst));
    needs.appendChild(barRow('Fatigue',p.fatigue));
    needs.appendChild(barRow('Injury',p.injury));
    host.appendChild(needs);

    const genes=document.createElement('div'); genes.className='personbox'; genes.style.marginTop='8px';
    genes.appendChild(labelEl('Genes'));
    for(const g of GENE_NAMES) genes.appendChild(barRow(g,p.genes[g]));
    host.appendChild(genes);

    const sense=document.createElement('div'); sense.className='personbox'; sense.style.marginTop='8px';
    sense.appendChild(labelEl('Brain inputs (this tick)'));
    const grid=document.createElement('div'); grid.className='inputgrid';
    IN_NAMES.forEach((n,i)=>{ const a=document.createElement('div'); a.textContent=n; const b=document.createElement('div'); b.textContent=(p.lastInputs[i]||0).toFixed(2); grid.appendChild(a); grid.appendChild(b); });
    sense.appendChild(grid);
    host.appendChild(sense);

    const outp=document.createElement('div'); outp.className='personbox'; outp.style.marginTop='8px';
    outp.appendChild(labelEl('Decision (outputs)'));
    const grid2=document.createElement('div'); grid2.className='inputgrid';
    OUT_NAMES.forEach((n,i)=>{ const a=document.createElement('div'); a.textContent=n; const b=document.createElement('div'); b.textContent=(p.lastOutputs[i]||0).toFixed(2); grid2.appendChild(a); grid2.appendChild(b); });
    outp.appendChild(grid2);
    host.appendChild(outp);
  }
  function labelEl(t){ const d=document.createElement('div'); d.style.fontSize='11px'; d.style.color='var(--sub)'; d.style.marginBottom='4px'; d.style.textTransform='uppercase'; d.style.letterSpacing='.03em'; d.textContent=t; return d; }

  function refreshAll(){ draw(); renderDashboard(); renderLog(); if(selected) renderInspector(); }

  // ---------- Main loop ----------
  function frame(now){
    const dt=now-lastFrame; lastFrame=now;
    if(playing){
      tickAccum+=dt*speed/16.6;
      let steps=Math.floor(tickAccum); tickAccum-=steps;
      // cap work per frame and drop the backlog: a slow frame must not
      // queue even more steps for the next one (the freeze spiral)
      if(steps>60){ steps=60; tickAccum=0; }
      for(let i=0;i<steps;i++){ world.step(); if(world.people.filter(p=>p.alive).length===0) { playing=false; document.getElementById('playBtn').textContent='▶ Play'; break; } }
    }
    draw();
    if(now-lastStatsRender>250 || !playing){
      lastStatsRender=now;
      renderDashboard(); renderLog(); if(selected) renderInspector();
    }
    if(playing && now-lastSave>10000) autosave();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  refreshAll();
})();
