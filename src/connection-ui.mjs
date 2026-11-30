export function initConnections({api, refresh, getUser, toast}) {
  const $=selector=>document.querySelector(selector);
  const dialog=$("#connections-dialog"), form=$("#connection-form"), picker=$("#connection-id"), choices=$("#discovered-models"), status=$("#connection-status");
  let saved=[], metadata=[], epoch=0, busy=false;
  const field=name=>form.elements.namedItem(name);
  function select(id) {
    const data=saved.find(c=>c.id===id);
    form.reset(); picker.value=id; field("name").value=data?.name||"";
    field("protocol").value=data?.protocol||"anthropic";field("endpoint").value=data?.endpoint||"";
    field("key").placeholder=data?"已保存 "+data.mask+"，留空沿用":"输入此网关的 API Key";
    field("models").value=(data?.models||[]).map(m=>m.id).join("\n");field("maxOutputTokens").value=data?.maxOutputTokens||"";
    metadata=data?.models||[];choices.hidden=true;choices.replaceChildren();status.textContent="";$("#connection-delete").hidden=!data;
  }
  async function load(id="") {
    const turn=epoch;
    const data=await (await api("/api/connections")).json();
    if(turn!==epoch || !getUser())return;
    saved=data;picker.replaceChildren(new Option("新建连接",""),...saved.map(c=>new Option(c.name,c.id)));select(id);
  }
  $("#custom-open").onclick=async()=>{
    if(!getUser())return;
    epoch++;select("");dialog.showModal();
    try{await load();}catch(e){status.textContent=e.message;}
  };
  picker.onchange=()=>select(picker.value);
  $("#connection-close").onclick=()=>dialog.close();
  dialog.onclose=()=>{epoch++;form.reset();saved=[];metadata=[];choices.replaceChildren();};
  for(const name of ["endpoint","protocol"]) field(name).addEventListener("change",()=>{metadata=[];choices.hidden=true;});
  async function action(mode) {
    if(busy || !getUser())return;
    const turn=epoch;
    const input=Object.fromEntries(new FormData(form));
    const enabled = new Set(input.models.split(/[\s,，]+/));
    input.id=picker.value;input.metadata=metadata.filter(m=>enabled.has(m.id));
    const buttons=[...form.querySelectorAll("button,select,input,textarea")];
    busy=true;buttons.forEach(el=>el.disabled=true);
    try{
      if(mode==="discover") {
        const data=await (await api("/api/connections/discover",{method:"POST",body:JSON.stringify(input)})).json();
        if(turn!==epoch)return;metadata=data.models;choices.replaceChildren(new Option("选择模型以添加到列表",""),...metadata.map(m=>new Option(m.id,m.id)));
        choices.hidden=!metadata.length;
        status.textContent=metadata.length?"获取到 "+metadata.length+" 个模型，可选择添加。":"目录为空，可手填模型 ID。";
      }else{
        const result=await (await api("/api/connections",{method:mode==="save"?"PUT":"DELETE",body:JSON.stringify(mode==="save"?input:{id:input.id})})).json();
        if(turn!==epoch)return;
        await load(result.id||"");await refresh();if (turn===epoch) status.textContent=mode==="save"?"已保存，可在模型库选择。":"已移除。";
      }
    }catch(e){if(turn===epoch)status.textContent=e.message;}
    finally{busy=false;buttons.forEach(el=>el.disabled=false);}
  }
  choices.onchange=()=>{const ids=new Set(field("models").value.split(/[\s,，]+/).filter(Boolean));if(choices.value)ids.add(choices.value);field("models").value=[...ids].join("\n");choices.value="";};
  $("#connection-discover").onclick=()=>action("discover");
  $("#connection-delete").onclick=()=>{if(confirm("移除此网关及其保存的密钥？"))action("delete");};
  form.onsubmit=e=>{e.preventDefault();action("save");};
}
