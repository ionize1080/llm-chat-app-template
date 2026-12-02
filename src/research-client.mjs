import {activeResearch,resumableResearch,defaultResearchMinutes,validResearchMinutes} from "./research-config.mjs";
export function initResearchClient({api,context,repaint,refreshHistory,notify,openSettings}){
  const statusLabels={queued:"等待后台启动",running:"后台研究中",awaiting_approval:"等待确认下一批资料",paused:"研究已暂停",interrupted:"研究已中断",timed_out:"已达到研究时限",completed:"报告已完成"};
  const pending=new Set();
  let timer,watching=false,lastList=0,needsList=false,round=0,dirty=false;
  function apply(message,incoming){
    if(!incoming || message.researchJobId!==incoming.researchJobId || (message.researchJob?.updated||0)>incoming.researchJob.updated)return false;
    if(message.researchJob?.updated===incoming.researchJob.updated && message.researchJob?.status===incoming.researchJob.status)return false;
    Object.assign(message,incoming);return true;
  }
  function schedule(delay=0){clearTimeout(timer);if(!document.hidden)timer=setTimeout(poll,delay);}
  async function poll(){
    if(watching)return;
    const ctx=context();if(!ctx.user || document.hidden)return;
    watching=true;round++;
    try{
      const tracked=ctx.messages.filter(m=>m.researchJobId && (activeResearch(m.researchJob?.status) || m.researchJob?.status==="awaiting_approval" || (resumableResearch(m.researchJob?.status) && round%4===0)));
      let changed=false,complete;
      await Promise.all(tracked.map(async m=>{
        try{
          const {job}=await (await api("/api/research/"+m.researchJobId,{signal:AbortSignal.timeout(10000)})).json();
          const current=context();if(current.user!==ctx.user || current.id!==ctx.id || !current.messages.includes(m))return;
          if(apply(m,job)){changed=true;if(!activeResearch(job.researchJob.status)){needsList=true;if(job.researchJob.status==="completed")complete=m;}}
        }catch{/* Reconnect automatically on the next poll or when the tab returns. */}
      }));
      dirty ||= changed;
      if(dirty && !context().busy){dirty=false;repaint(complete);}
      for(const node of document.querySelectorAll("[data-job-clock]")){
        const message=context().messages.find(m=>m.researchJobId===node.dataset.jobClock);
        if(message?.researchJob)node.textContent=clockText(message.researchJob);
      }
      if((needsList || ctx.history.some(h=>(activeResearch(h.researchStatus) || h.researchStatus==="awaiting_approval"))) && Date.now()-lastList>=6500){
        lastList=Date.now();needsList=false;await refreshHistory();
      }
    }finally{
      watching=false;
      const c=context();
      if(c.user && (dirty || needsList || c.messages.some(m=>m.researchJob && m.researchJob.status!=="completed") || c.history.some(h=>(activeResearch(h.researchStatus) || h.researchStatus==="awaiting_approval"))))schedule(2200);
    }
  }
  async function control(message,action){
    const id=message.researchJobId;if(pending.has(id))return;
    pending.add(id);const ctx=context();
    try{
      const {job}=await (await api("/api/research/"+id+"/"+action,{method:"POST",body:JSON.stringify({generation:message.researchJob.generation})})).json();
      if(context().user===ctx.user && context().id===ctx.id && context().messages.includes(message)){apply(message,job);repaint();}
      needsList=true;schedule();
    }catch(e){notify(e.message);}finally{pending.delete(id);}
  }
  function clockText(job){
    const ms=job.spent+(activeResearch(job.status)?Math.max(0,Math.min(Date.now(),job.deadline)-job.started):0);
    const elapsed=ms<60000?Math.floor(ms/1000)+" 秒":Math.floor(ms/60000)+" 分钟";
    return (job.executor==="oracle-status"?"Oracle · status":"Cloudflare")+" · 已用 "+elapsed+" · 时限 "+job.minutes+" 分钟";
  }
  function controls(m){
    const job=m.researchJob,box=document.createElement("div");box.className="research-job";
    const deck=m.researchState?.taskKind==="slides";
    const deckLabels={running:"正在后台制作 PPT",queued:"PPT 已进入队列",completed:"PPT 已完成",paused:"制作已暂停",interrupted:"制作已中断",timed_out:"已达到制作时限"};
    const label=document.createElement("strong");label.textContent=(deck && deckLabels[job.status])||statusLabels[job.status]||"深度研究";box.append(label);
    const time=document.createElement("small");time.dataset.jobClock=m.researchJobId;time.textContent=clockText(job);box.append(time);
    const button=(name,action)=>{const b=document.createElement("button");b.type="button";b.dataset.researchAction=m.researchJobId+":"+name;b.textContent=name;b.onclick=action;box.append(b);};
    if(job.status==="awaiting_approval"){
      const note=document.createElement("p");note.textContent="已使用 "+m.researchState.items+" 项资料。"+m.researchState.detail+"。请在 "+new Date(job.deadline).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})+" 前确认，逾时将用现有资料完成报告。";box.append(note);
      button("批准下一批 100 项",()=>control(m,"approve"));button("用现有资料完成",()=>control(m,"finish"));
    }
    if(activeResearch(job.status))button(deck?"暂停制作":"暂停研究",()=>control(m,"pause"));
    if(resumableResearch(job.status))button(deck?"继续制作":"继续研究",()=>control(m,"resume"));
    if(job.status==="timed_out")button("调整时限",openSettings);
    if(job.status==="completed" && m.researchState?.count>0 && !m.researchState.pages){
      const note=document.createElement("small");note.className="research-coverage";note.textContent="报告依据搜索摘要，网页正文未能读取。";box.append(note);
    }
    return box;
  }
  const input=document.querySelector("#research-minutes"),save=document.querySelector("#research-settings-save"),feedback=document.querySelector("#research-settings-status");
  let settingsEpoch=0;
  async function settings(){
    const epoch=++settingsEpoch;feedback.textContent="";input.value=String(defaultResearchMinutes);
    const owner=context().user;document.querySelector("#research-settings").hidden=!owner;if(!owner)return;
    save.disabled=true;input.disabled=true;
    try{const r=await (await api("/api/preferences/research")).json();if(epoch===settingsEpoch && owner===context().user)input.value=String(r.minutes);}
    catch(e){if(epoch===settingsEpoch)feedback.textContent=e.message;}
    finally{if(epoch===settingsEpoch){save.disabled=false;input.disabled=false;}}
  }
  save.onclick=async()=>{
    const minutes=input.valueAsNumber;if(!validResearchMinutes(minutes)){input.reportValidity();return;}
    save.disabled=true;const epoch=settingsEpoch;
    try{await api("/api/preferences/research",{method:"PUT",body:JSON.stringify({minutes})});if(epoch===settingsEpoch)feedback.textContent="已保存";}
    catch(e){if(epoch===settingsEpoch)feedback.textContent=e.message;}
    finally{if(epoch===settingsEpoch)save.disabled=false;}
  };
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)schedule();else clearTimeout(timer);});
  window.addEventListener("online",()=>schedule());window.addEventListener("pageshow",()=>schedule());
  return {watch:schedule,controls,settings};
}
