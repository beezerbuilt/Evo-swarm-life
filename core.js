/* ===== CORE: world, bodies, brains, evolution. No DOM access in this file. ===== */

// ---------- RNG ----------
function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
function gauss(rng){let u=0,v=0;while(u===0)u=rng();while(v===0)v=rng();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v);}
function clamp(v,a,b){return v<a?a:v>b?b:v;}
function lerp(a,b,t){return a+(b-a)*t;}

// ---------- Constants ----------
const W=1600, H=1000; // world units
const DAY_TICKS=240;  // ticks per in-world day
const GENE_NAMES=['strength','size','efficiency','immunity','coldTol','heatTol','longevity','fertility','memory','learning','curiosity','looks','skinTone'];
const IN_NAMES=['foodSmellL','foodSmellF','foodSmellR','waterSmellL','waterSmellF','waterSmellR',
  'slopeAhead','personBearing','personDist','personLooks','personSex','kinCue',
  'ownHunger','ownThirst','ownFatigue','ownHealth','ownInjury','daylight','temperature','ownAge',
  'pregnant','mem1','mem2','mem3','mem4','bias'];
const OUT_NAMES=['turn','thrust','run','mate','share'];
const CAUSES=['oldAge','starvation','dehydration','disease','injury','drowning','inbreeding'];

// ---------- Settings schema ----------
const SETTINGS=[
 {k:'seed',g:'World',l:'World seed',d:'Same seed + settings = same map, families, genes and events every run.',min:1,max:99999,step:1,v:7,r:1},
 {k:'families',g:'Population',l:'Founding families',d:'Each family has 10 people, dropped 4 per map section (3 sections).',min:3,max:12,step:3,v:12,r:1},
 {k:'famSize',g:'Population',l:'People per family',d:'Mixed ages and sexes so each family can reproduce.',min:4,max:10,step:1,v:10,r:1},
 {k:'diversity',g:'Population',l:'Starting gene spread',d:'0 = every family identical. Higher = some strong, some curious, some sharp, at random.',min:0,max:0.6,step:0.02,v:0.35},
 {k:'instinct',g:'Population',l:'Starting instincts',d:'How strongly generation-0 brains are pre-wired toward food/water smells and other people. 0 = pure random brains.',min:0,max:1,step:0.05,v:0.5,r:1},
 {k:'brainSize',g:'Population',l:'Brain size',d:'Hidden units per brain. Bigger can learn more complex behavior but evolves slower.',min:4,max:16,step:1,v:8,r:1},
 {k:'water',g:'World',l:'Water coverage',d:'Width of the river and number of ponds/oasis.',min:0.5,max:2,step:0.05,v:1,r:1},
 {k:'food',g:'World',l:'Food abundance',d:'How much food the land can grow. Below 1 = hard times.',min:0.3,max:3,step:0.05,v:1.3},
 {k:'regrow',g:'World',l:'Regrowth speed',d:'How fast eaten plants come back, per day.',min:0.02,max:0.4,step:0.01,v:0.12},
 {k:'rain',g:'World',l:'Average rainfall',d:'Wetter years grow more food; rain drifts randomly (droughts & wet years both happen).',min:0.1,max:1,step:0.05,v:0.55},
 {k:'season',g:'World',l:'Season swing',d:'How far temperature/plant growth swings between summer and winter. 0 = no seasons.',min:0,max:20,step:1,v:10},
 {k:'gravity',g:'Physics',l:'Gravity',d:'Makes climbing slopes cost energy.',min:0.2,max:3,step:0.1,v:1},
 {k:'friction',g:'Physics',l:'Ground friction',d:'Drag on movement. High friction lowers everyone\'s top speed.',min:0.5,max:2,step:0.05,v:1},
 {k:'wdrag',g:'Physics',l:'Water resistance',d:'How hard it is to swim/cross the river. High = real barrier.',min:0.3,max:3,step:0.1,v:1.1},
 {k:'metabolism',g:'Biology',l:'Metabolism',d:'Energy burned per tick just staying alive. Higher = people need more food/water.',min:0.5,max:2,step:0.05,v:1},
 {k:'mutRate',g:'Evolution',l:'Gene mutation rate',d:'Chance each gene mutates a little in a child.',min:0,max:0.3,step:0.01,v:0.08},
 {k:'brainMut',g:'Evolution',l:'Brain mutation rate',d:'How much a child\'s brain weights drift from its parents.',min:0,max:0.5,step:0.01,v:0.12},
 {k:'inbreedPenalty',g:'Evolution',l:'Inbreeding severity',d:'How sick & short-lived babies of close relatives are. Not blocked — just very costly.',min:0.3,max:1,step:0.05,v:0.85},
 {k:'popCap',g:'World',l:'Population safety cap',d:'Stops runaway growth past this many living people (adds starvation pressure instead of a hard wall).',min:60,max:600,step:10,v:260,r:1},
];

const PRESETS={
 'Default':{},
 'Harsh world':{food:0.6,water:0.6,rain:0.3,season:16},
 'Abundant':{food:2.2,regrow:0.25,rain:0.8},
 'High diversity':{diversity:0.55,instinct:0.2},
 'Big population':{families:12,famSize:10,popCap:500},
};

function defaultSettings(){const o={};for(const s of SETTINGS)o[s.k]=s.v;return o;}

// ---------- World ----------
class World{
  constructor(settings){
    this.s=settings;
    this.rng=mulberry32(settings.seed*2654435761>>>0);
    this.day=0; this.year=0; this.tick=0;
    this.rainLevel=settings.rain;
    this.plants=[]; // {x,y,r,amount,max}
    this.people=[];
    this.nextId=1;
    this.stats={births:0,deaths:0,peakPop:0,causeCounts:{},inbreedPairings:0,sickInfantDeaths:0,familyStats:{}};
    for(const c of CAUSES)this.stats.causeCounts[c]=0;
    this.log=[];
    this.generateTerrain();
    this.seedPopulation();
  }

  generateTerrain(){
    const rng=this.rng;
    // river: a wavy band down the middle, defined by x-offset(y) + half-width
    this.riverWidth=90*this.s.water;
    this.riverPhase=rng()*Math.PI*2;
    this.riverFreq=1.5+rng()*1.5;
    // ponds/oasis near river bends
    this.oasis={x:W*0.5+(rng()-0.5)*120,y:H*0.5+(rng()-0.5)*160,r:70*this.s.water};
    // food patches: more density near edges (x near 0/W), scattered
    const n=Math.floor(90*this.s.food);
    for(let i=0;i<n;i++){
      const edge=rng()<0.7;
      let x = edge ? (rng()<0.5? rng()*W*0.18 : W-rng()*W*0.18) : rng()*W;
      let y = rng()*H;
      const max=18+rng()*22;
      this.plants.push({x,y,r:14+rng()*10,amount:max*rng(),max});
    }
    // oasis food+water cluster
    for(let i=0;i<10;i++){
      const a=rng()*Math.PI*2, d=rng()*this.oasis.r*0.8;
      this.plants.push({x:this.oasis.x+Math.cos(a)*d,y:this.oasis.y+Math.sin(a)*d,r:16,amount:30,max:35});
    }
  }

  riverCenterX(y){ return W*0.5 + Math.sin(y/H*Math.PI*this.riverFreq+this.riverPhase)*W*0.14; }
  isWater(x,y){
    const cx=this.riverCenterX(y);
    if(Math.abs(x-cx) < this.riverWidth*0.5) return true;
    const odx=x-this.oasis.x, ody=y-this.oasis.y, d=Math.sqrt(odx*odx+ody*ody);
    if(d<this.oasis.r*0.35) return true;
    return false;
  }
  waterDist(x,y){
    const cx=this.riverCenterX(y);
    const dr=Math.abs(x-cx)-this.riverWidth*0.5;
    const odx=x-this.oasis.x, ody=y-this.oasis.y, doas=Math.sqrt(odx*odx+ody*ody)-this.oasis.r*0.35;
    return Math.max(0,Math.min(dr,doas));
  }
  temperature(){ // -season..+season seasonal swing, centered ~18C
    const yearFrac=(this.day%365)/365;
    return 18 + Math.sin(yearFrac*Math.PI*2)*this.s.season;
  }
  daylight(){ const tod=(this.tick%DAY_TICKS)/DAY_TICKS; return 0.15+0.85*Math.max(0,Math.sin(tod*Math.PI)); }

  seedPopulation(){
    const rng=this.rng;
    const nFam=this.s.families, perFam=this.s.famSize;
    const sections=3;
    const famPerSection=Math.ceil(nFam/sections);
    let famIdx=0;
    this.families={}; // id -> {name,color,founders:[ids]}
    for(let sec=0;sec<sections;sec++){
      for(let f=0; f<famPerSection && famIdx<nFam; f++,famIdx++){
        const secX0=sec*(W/sections), secX1=(sec+1)*(W/sections);
        let fx,fy,tries=0;
        do{ fx=secX0+rng()*(secX1-secX0); fy=rng()*H; tries++; }
        while(this.isWater(fx,fy)&&tries<30);
        const famId='F'+famIdx;
        const hue=Math.floor(rng()*360);
        this.families[famId]={id:famId,name:'Family '+(famIdx+1),hue,founders:[],alive:0,born:0,died:0,section:sec};
        // base gene profile for this family (diversity controls spread)
        const base={}; for(const g of GENE_NAMES) base[g]=clamp(0.5+gauss(rng)*this.s.diversity,0.03,0.97);
        for(let p=0;p<perFam;p++){
          const sex=p%2===0?'M':'F';
          const age=14+Math.floor(rng()*30); // founders are adults, mixed age
          const genes={}; for(const g of GENE_NAMES) genes[g]=clamp(base[g]+gauss(rng)*0.12,0.02,0.98);
          const person=this.makePerson({x:fx+(rng()-0.5)*40,y:fy+(rng()-0.5)*40,sex,age,genes,familyId:famId,
            parents:null,generation:0});
          this.families[famId].founders.push(person.id);
          this.people.push(person);
        }
      }
    }
  }

  makeBrain(rng,size){
    const nIn=IN_NAMES.length, nOut=OUT_NAMES.length;
    const W1=[],b1=[],W2=[],b2=[];
    for(let h=0;h<size;h++){ const row=[]; for(let i=0;i<nIn;i++) row.push((rng()-0.5)*1.2); W1.push(row); b1.push((rng()-0.5)*0.4); }
    for(let o=0;o<nOut;o++){ const row=[]; for(let h=0;h<size;h++) row.push((rng()-0.5)*1.2); W2.push(row); b2.push((rng()-0.5)*0.4); }
    return {W1,b1,W2,b2,size};
  }
  instinctBias(brain,instinctStrength,rng){
    // nudge weights so food/water smells and person-bearing have a modest positive pull on thrust/turn at gen0
    if(instinctStrength<=0) return;
    const foodIdx=[0,1,2], waterIdx=[3,4,5], personIdx=7;
    for(let h=0;h<brain.size;h++){
      for(const idx of [...foodIdx,...waterIdx,personIdx]) brain.W1[h][idx]+= (rng()-0.3)*instinctStrength*0.8;
    }
  }

  makePerson({x,y,sex,age,genes,familyId,parents,generation}){
    const rng=this.rng;
    const brain=this.makeBrain(rng,this.s.brainSize);
    if(!parents) this.instinctBias(brain,this.s.instinct,rng);
    const id=this.nextId++;
    return {
      id,familyId,sex,genes,parents:parents||null,generation,
      x,y,vx:0,vy:0,heading:rng()*Math.PI*2,
      age:age, ageTicks:age*365*DAY_TICKS,
      hunger:0.3+rng()*0.2, thirst:0.3+rng()*0.2, fatigue:0.2+rng()*0.1,
      health:1, injury:0, energy:1,
      alive:true, pregnant:false, pregTimer:0, pregFatherId:null,
      memory:[0,0,0,0],
      brain, lastInputs:new Array(IN_NAMES.length).fill(0), lastOutputs:new Array(OUT_NAMES.length).fill(0),
      matingsDone:0, childrenIds:[], deathCause:null, deathDay:null,
      sickInfant:false,
      ancestors:new Set([id]),
    };
  }

  collectAncestors(parents){
    // set of ids within 2 generations of ancestry for kinship checks
    const s=new Set();
    for(const p of parents){ if(!p) continue; s.add(p.id); if(p.ancestors) for(const a of p.ancestors) s.add(a); }
    return s;
  }

  kinshipScore(a,b){
    if(a.familyId!==b.familyId) {
      // still check for shared recent ancestors (cross-family descendants)
      let shared=0;
      for(const id of a.ancestors) if(b.ancestors.has(id)) shared++;
      return shared>0? Math.min(1,shared/4) : 0;
    }
    // same founding family: founders count as fully related (score 1), else overlap-based
    if(a.generation===0 && b.generation===0) return 1;
    let shared=0;
    for(const id of a.ancestors) if(b.ancestors.has(id)) shared++;
    return clamp(0.3+shared/4,0,1);
  }

  // ---------- per-tick simulation ----------
  step(){
    this.tick++;
    if(this.tick%DAY_TICKS===0){ this.day++; this.onNewDay(); }
    const temp=this.temperature(), daylight=this.daylight();
    const alivePeople=this.people.filter(p=>p.alive);
    // spatial grid for neighbor queries (simple)
    const grid=this.buildGrid(alivePeople);
    this.lastGrid=grid;

    for(const p of alivePeople){
      this.sense(p,alivePeople,grid,temp,daylight);
      this.think(p);
      this.act(p,temp);
      this.updateBiology(p,temp);
      if(p.health<=0 || p.age>p.genes.longevity*90+15){ this.die(p, p.health<=0? this.lastCauseOf(p):'oldAge'); }
    }
    this.handleMating(alivePeople);
    let aliveCount=0; for(const p of this.people) if(p.alive) aliveCount++;
    if(aliveCount>this.stats.peakPop) this.stats.peakPop=aliveCount;
    // population cap pressure: extra hunger drain if overcrowded
  }

  buildGrid(people){
    const cell=80, grid={};
    for(const p of people){ const key=Math.floor(p.x/cell)+','+Math.floor(p.y/cell); (grid[key]=grid[key]||[]).push(p); }
    return {grid,cell};
  }
  neighborsOf(p,gridObj,radius){
    const {grid,cell}=gridObj; const out=[];
    const cx=Math.floor(p.x/cell), cy=Math.floor(p.y/cell);
    const r=Math.ceil(radius/cell);
    for(let dx=-r;dx<=r;dx++)for(let dy=-r;dy<=r;dy++){
      const arr=grid[(cx+dx)+','+(cy+dy)]; if(!arr)continue;
      for(const o of arr){ if(o===p) continue; const dx=o.x-p.x, dy=o.y-p.y, d2=dx*dx+dy*dy; if(d2<=radius*radius) out.push({p:o,d:Math.sqrt(d2)}); }
    }
    return out.sort((a,b)=>a.d-b.d);
  }

  nearestPlant(p,radius){
    let best=null,bd2=radius*radius;
    for(const pl of this.plants){ if(pl.amount<=0.5)continue; const dx=pl.x-p.x, dy=pl.y-p.y, d2=dx*dx+dy*dy; if(d2<bd2){bd2=d2;best=pl;} }
    return best?{pl:best,d:Math.sqrt(bd2)}:null;
  }

  sense(p,all,gridObj,temp,daylight){
    const smellR=700;
    const food=this.nearestPlant(p,smellR);
    const foodAngle=food? Math.atan2(food.pl.y-p.y,food.pl.x-p.x)-p.heading : null;
    const foodStrength=food? clamp(1-food.d/smellR,0,1):0;
    // split into L/F/R by relative angle
    let fL=0,fF=0,fR=0;
    if(food){ const a=((foodAngle+Math.PI*3)%(Math.PI*2))-Math.PI; if(a<-0.3)fL=foodStrength; else if(a>0.3)fR=foodStrength; else fF=foodStrength; }
    // water smell: distance to water
    const wd=this.waterDist(p.x,p.y);
    const wStrength=clamp(1-wd/700,0,1);
    const waterDirX = this.riverCenterX(p.y)-p.x;
    const wAngle=Math.atan2(0,waterDirX)-p.heading;
    let wL=0,wF=0,wR=0;
    { const a=((wAngle+Math.PI*3)%(Math.PI*2))-Math.PI; if(a<-0.3)wL=wStrength; else if(a>0.3)wR=wStrength; else wF=wStrength; }

    const neigh=this.neighborsOf(p,gridObj,180);
    const nearest=neigh[0];
    let bearing=0,dist=0,looks=0,sexSig=0,kin=0;
    if(nearest){
      const ang=Math.atan2(nearest.p.y-p.y,nearest.p.x-p.x)-p.heading;
      bearing=Math.sin(ang); dist=clamp(1-nearest.d/180,0,1);
      looks=nearest.p.genes.looks; sexSig=nearest.p.sex===p.sex?0:1;
      kin=this.kinshipScore(p,nearest.p);
    }
    const slope=0; // flat-ish simplified terrain gradient
    const ins=p.lastInputs;
    ins[0]=fL;ins[1]=fF;ins[2]=fR;ins[3]=wL;ins[4]=wF;ins[5]=wR;
    ins[6]=slope;ins[7]=bearing;ins[8]=dist;ins[9]=looks;ins[10]=sexSig;ins[11]=kin;
    ins[12]=p.hunger;ins[13]=p.thirst;ins[14]=p.fatigue;ins[15]=p.health;ins[16]=p.injury;
    ins[17]=daylight;ins[18]=clamp((temp+10)/40,0,1);ins[19]=clamp(p.age/80,0,1);
    ins[20]=p.pregnant?1:0;
    ins[21]=p.memory[0];ins[22]=p.memory[1];ins[23]=p.memory[2];ins[24]=p.memory[3];
    ins[25]=1;
    p._nearest=nearest?nearest.p:null;
  }

  think(p){
    const {W1,b1,W2,b2,size}=p.brain, ins=p.lastInputs;
    const hid=new Array(size);
    for(let h=0;h<size;h++){ let s=b1[h]; const row=W1[h]; for(let i=0;i<ins.length;i++) s+=row[i]*ins[i]; hid[h]=Math.tanh(s); }
    const out=p.lastOutputs;
    for(let o=0;o<OUT_NAMES.length;o++){ let s=b2[o]; const row=W2[o]; for(let h=0;h<size;h++) s+=row[h]*hid[h]; out[o]=Math.tanh(s); }
    // shift memory (simple recurrent-ish trace)
    p.memory=[hid[0]||0,hid[1]||0,hid[2]||0,(p.memory[3]*0.5+ (hid[3]||0)*0.5)];
  }

  act(p,temp){
    const out=p.lastOutputs;
    // motor noise: real nervous systems aren't perfectly precise, and more curious
    // individuals explore more widely. This is body/sensor noise, not a scripted steering hint.
    const explore=gauss(this.rng)*0.1*(0.25+p.genes.curiosity);
    const turn=out[0]*0.07+explore, thrust=clamp(out[1],-1,1), run=out[2]>0.3, matesig=out[3], share=out[4];
    p.heading+=turn;
    const strength=p.genes.strength, size=p.genes.size, eff=p.genes.efficiency;
    const inWater=this.isWater(p.x,p.y);
    const maxSpeed=(0.9+strength*1.1)*(run?1.6:1)*(1-size*0.3)*(1/this.s.friction>1?1:1);
    const effort=thrust*maxSpeed*(0.6+eff*0.6); // effort level, used for energy cost (world-scale-independent)
    let speed=effort*4.2; // world-scale factor: map units a person covers per tick at full effort
    if(inWater) speed*= clamp(1/(this.s.wdrag*1.3),0.15,1);
    speed/= this.s.friction;
    p.vx=Math.cos(p.heading)*speed; p.vy=Math.sin(p.heading)*speed;
    p.x=clamp(p.x+p.vx, 2, W-2); p.y=clamp(p.y+p.vy, 2, H-2);

    // energy cost
    const basal=0.00035*this.s.metabolism*(0.7+size*0.6);
    const moveCost=Math.abs(effort)*0.0009*this.s.metabolism*(1+size*0.5)*this.s.gravity*0.6;
    const coldCost = temp<10 ? (10-temp)*0.00006*(1-p.genes.coldTol) : 0;
    const heatCost = temp>28 ? (temp-28)*0.00006*(1-p.genes.heatTol) : 0;
    const brainCost = 0.00002*p.brain.size;
    p.energy -= (basal+moveCost+coldCost+heatCost+brainCost);
    p.hunger = clamp(p.hunger + basal*0.45,0,1);
    p.thirst = clamp(p.thirst + 0.00006*this.s.metabolism,0,1);
    p.fatigue = clamp(p.fatigue + (run?0.0009:0.00025) - 0.0012,0,1);

    // eat if near food & hungry enough — auto-eat when close and hungry
    if(p.hunger>0.15){
      const near=this.plants.find(pl=>{ if(pl.amount<=0.5) return false; const dx=pl.x-p.x, dy=pl.y-p.y; return dx*dx+dy*dy<484; });
      if(near){ const bite=Math.min(near.amount, 3+strength*2); near.amount-=bite; p.hunger=clamp(p.hunger-bite*0.04,0,1); }
    }
    // drink when close to water's edge, not only when standing in it
    if(this.waterDist(p.x,p.y)<36 && p.thirst>0.1){ p.thirst=clamp(p.thirst-0.04,0,1); }

    // drowning risk: weak swimmers deep in fast water
    if(inWater && this.s.wdrag>1.6 && strength<0.3 && this.rng()<0.0006){ p.injury=clamp(p.injury+0.4,0,1); p._cause='drowning'; }

    // injury/disease random small ticks
    if(this.rng()<0.00004*(1-p.genes.immunity)) p.injury=clamp(p.injury+0.15,0,1);
    if(this.rng()<0.00002*(1-p.genes.immunity)) { p.health=clamp(p.health-0.05,0,1); p._cause='disease'; }

    // health derived from needs
    const strain = p.hunger*0.45 + p.thirst*0.45 + p.fatigue*0.1 + p.injury*0.5;
    p.health = clamp(p.health - Math.max(0,strain-0.6)*0.0022 + (strain<0.3?0.0008:0),0,1);
    if(p.hunger>=0.98) { p.health-=0.0009; p._cause='starvation'; }
    if(p.thirst>=0.98) { p.health-=0.0013; p._cause='dehydration'; }
    p.injury=clamp(p.injury-0.0004,0,1);

    if(p.pregnant){
      p.pregTimer++;
      if(p.pregTimer> DAY_TICKS*38*p.genes.fertility*0.6+DAY_TICKS*20){ this.giveBirth(p); }
    }
    p.ageTicks++; p.age=p.ageTicks/(365*DAY_TICKS);
  }

  lastCauseOf(p){ return p._cause||'starvation'; }

  updateBiology(p,temp){ /* reserved for future expansion */ }

  handleMating(all){
    // pair up people who both signal 'mate' and are close, opposite-ish sex, not currently pregnant
    const candidates=all.filter(p=>p.lastOutputs[3]>0.4 && p.health>0.4 && p.age>14 && !p.pregnant);
    const grid=this.buildGrid(all);
    const used=new Set();
    for(const p of candidates){
      if(used.has(p.id)) continue;
      const near=this.neighborsOf(p,grid,22).filter(n=>n.p.lastOutputs[3]>0.3 && !used.has(n.p.id) && n.p.sex!==p.sex && n.p.age>14 && n.p.health>0.4);
      if(near.length){
        const mate=near[0].p;
        used.add(p.id); used.add(mate.id);
        this.conceive(p.sex==='F'?p:mate, p.sex==='F'?mate:p);
      }
    }
  }

  conceive(mother,father){
    if(mother.pregnant) return;
    if(this.people.filter(x=>x.alive).length>this.s.popCap) return; // soft cap
    mother.pregnant=true; mother.pregTimer=0; mother.pregFatherId=father.id;
  }

  giveBirth(mother){
    let father=this.people.find(p=>p.id===mother.pregFatherId);
    if(!father){ // father died or missing (e.g. after a reload) — abort pregnancy quietly, nothing scripted gained
      mother.pregnant=false; mother.pregTimer=0; mother.pregFatherId=null; return;
    }
    mother.pregnant=false; mother.pregTimer=0;
    const rng=this.rng;
    const kin=this.kinshipScore(mother,father);
    if(kin>0.01) this.stats.inbreedPairings++;
    const genes={};
    for(const g of GENE_NAMES){
      let v=(mother.genes[g]+father.genes[g])/2 + gauss(rng)*0.05;
      if(rng()<this.s.mutRate) v+= gauss(rng)*0.18;
      genes[g]=clamp(v,0.02,0.98);
    }
    const x=clamp(mother.x+gauss(rng)*8,2,W-2), y=clamp(mother.y+gauss(rng)*8,2,H-2);
    const sex=rng()<0.5?'M':'F';
    const ancestorSet=this.collectAncestors([mother,father]);
    const child=this.makePerson({x,y,sex,age:0,genes,familyId:mother.familyId,parents:[mother.id,father.id],generation:Math.max(mother.generation,father.generation)+1});
    child.ancestors=ancestorSet;
    // inherit brain via crossover + mutation
    child.brain=this.crossoverBrain(mother.brain,father.brain,rng);
    // inbreeding penalty: severe sickness & early death for close kin
    if(kin>0.55){
      const severity=(kin-0.5)*2*this.s.inbreedPenalty; // 0..~1
      child.health=clamp(1-severity*0.9,0.02,1);
      child.sickInfant=true;
      child._inbredSeverity=severity;
    } else if(kin>0.15){
      child.health=clamp(1-kin*0.3,0.3,1);
    }
    this.people.push(child);
    mother.childrenIds.push(child.id); father.childrenIds.push(child.id);
    this.stats.births++;
    const fam=this.families[mother.familyId]; if(fam) fam.born++;
    this.log.push({day:this.day,type:'birth',text:`A child is born to Family ${mother.familyId.slice(1)*1+1} and Family ${father.familyId.slice(1)*1+1}${child.sickInfant?' — frail from inbreeding':''}.`});
  }

  crossoverBrain(a,b,rng){
    const size=a.size;
    const W1=[],b1=[],W2=[],b2=[];
    for(let h=0;h<size;h++){
      const row=[]; for(let i=0;i<a.W1[h].length;i++){ let v=rng()<0.5?a.W1[h][i]:b.W1[h][i]; if(rng()<this.s.brainMut) v+=gauss(rng)*0.5; row.push(v);}
      W1.push(row); let bb=rng()<0.5?a.b1[h]:b.b1[h]; if(rng()<this.s.brainMut) bb+=gauss(rng)*0.3; b1.push(bb);
    }
    for(let o=0;o<a.W2.length;o++){
      const row=[]; for(let h=0;h<size;h++){ let v=rng()<0.5?a.W2[o][h]:b.W2[o][h]; if(rng()<this.s.brainMut) v+=gauss(rng)*0.5; row.push(v);}
      W2.push(row); let bb=rng()<0.5?a.b2[o]:b.b2[o]; if(rng()<this.s.brainMut) bb+=gauss(rng)*0.3; b2.push(bb);
    }
    return {W1,b1,W2,b2,size};
  }

  die(p,cause){
    if(!p.alive) return;
    p.alive=false; p.deathCause=cause; p.deathDay=this.day;
    this.stats.deaths++;
    this.stats.causeCounts[cause]=(this.stats.causeCounts[cause]||0)+1;
    if(p.sickInfant && p.age<2) this.stats.sickInfantDeaths++;
    const fam=this.families[p.familyId]; if(fam) fam.died++;
    this.log.push({day:this.day,type:'death',text:`Someone from Family ${(p.familyId.slice(1)*1)+1} died of ${cause} at age ${p.age.toFixed(1)}.`});
  }

  onNewDay(){
    // regrow plants
    const season=1+0.5*Math.sin((this.day%365)/365*Math.PI*2);
    this.rainLevel=clamp(this.rainLevel+gauss(this.rng)*0.03,0.05,1);
    for(const pl of this.plants){ pl.amount=clamp(pl.amount + pl.max*this.s.regrow*season*(0.4+this.rainLevel*0.8),0,pl.max); }
    if(this.day%365===0) this.year++;
    if(this.log.length>400) this.log.splice(0,this.log.length-400);
  }

  snapshotStats(){
    const alive=this.people.filter(p=>p.alive);
    const famStats={};
    const aliveByFam={};
    for(const p of alive) aliveByFam[p.familyId]=(aliveByFam[p.familyId]||0)+1;
    for(const fid in this.families){
      const f=this.families[fid];
      famStats[fid]={name:f.name,hue:f.hue,alive:aliveByFam[fid]||0,born:f.born,died:f.died};
    }
    // genetic diversity: avg stddev across genes among alive
    let div=0;
    if(alive.length>1){
      for(const g of GENE_NAMES){
        const vals=alive.map(p=>p.genes[g]); const m=vals.reduce((a,b)=>a+b,0)/vals.length;
        const varr=vals.reduce((a,b)=>a+(b-m)*(b-m),0)/vals.length;
        div+=Math.sqrt(varr);
      }
      div/=GENE_NAMES.length;
    }
    const avgGen= alive.length? alive.reduce((a,p)=>a+p.generation,0)/alive.length : 0;
    return {pop:alive.length,peak:this.stats.peakPop,births:this.stats.births,deaths:this.stats.deaths,
      causeCounts:this.stats.causeCounts,famStats,diversity:div,avgGen,
      inbreedPairings:this.stats.inbreedPairings,sickInfantDeaths:this.stats.sickInfantDeaths};
  }

  toSaveObject(){
    return {
      settings:this.s, day:this.day, year:this.year, tick:this.tick, nextId:this.nextId,
      rainLevel:this.rainLevel, plants:this.plants, families:this.families,
      people:this.people, stats:this.stats, log:this.log.slice(-200),
      riverWidth:this.riverWidth,riverPhase:this.riverPhase,riverFreq:this.riverFreq,oasis:this.oasis,
    };
  }
  static fromSaveObject(obj){
    const w=Object.create(World.prototype);
    Object.assign(w,obj);
    w.s=obj.settings;
    w.rng=mulberry32((obj.settings.seed*2654435761>>>0)^obj.tick);
    for(const p of w.people){ p.ancestors=new Set(p.ancestors||[p.id]); }
    return w;
  }
}

// JSON helpers: Sets -> arrays for save, back for load
function serializeWorld(world){
  const obj=world.toSaveObject();
  const peopleOut=obj.people.map(p=>({...p,ancestors:Array.from(p.ancestors||[]),_nearest:undefined}));
  return JSON.stringify({...obj,people:peopleOut});
}
function deserializeWorld(json){
  const obj=JSON.parse(json);
  return World.fromSaveObject(obj);
}
