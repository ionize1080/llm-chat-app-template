import { confirmRemoval } from "./controls.mjs";

export function initConnections({api, refresh, getUser, toast}) {
  const $=selector=>document.querySelector(selector);
  const dialog=$("#connections-dialog"), form=$("#connection-form"), picker=$("#connection-id"), choices=$("#discovered-models"), status=$("#connection-status");
  let saved=[], metadata=[], epoch=0, busy=false;
  const field=name=>form.elements.namedItem(name);
  const checks = $("#catalog-checks"), filter = $("#catalog-query"), bulk = $("#catalog-bulk");
  const ids = () => new Set(field("models").value.split(/[\s,，]+/).filter(Boolean));
  function syncChecks() {
    const enabled = ids(), visible = [...checks.querySelectorAll("input")];
    for (const box of visible) box.checked = enabled.has(box.value);
    bulk.disabled = busy || !visible.length;
    bulk.textContent = visible.length && visible.every(box => box.checked) ? "取消当前全选" : "全选当前结果";
    $("#catalog-count").textContent = "已选 " + enabled.size + " 个 · " + visible.length + " 个匹配";
  }
  function paintChecks() {
    const term = filter.value.trim().toLowerCase(), fragment = document.createDocumentFragment();
    for (const {id} of metadata) {
      if (!id.toLowerCase().includes(term)) continue;
      const row = document.createElement("label"), box = document.createElement("input");
      box.type = "checkbox"; box.value = id; row.append(box, id); fragment.append(row);
    }
    checks.replaceChildren(fragment);
    if (!checks.childElementCount) checks.textContent = "没有匹配的模型";
    syncChecks();
  }
  function applyChecks(boxes, add) {
    const enabled = ids();
    for (const box of boxes) { if (add) enabled.add(box.value); else enabled.delete(box.value); }
    if (enabled.size > 200 && add) status.textContent = "每个连接最多启用 200 个模型，请缩小筛选范围。";
    else { field("models").value = [...enabled].join("\n"); status.textContent = ""; }
    syncChecks();
  }
  filter.oninput = paintChecks;
  field("models").oninput = syncChecks;
  checks.onchange = e => { if (e.target.type === "checkbox") applyChecks([e.target], e.target.checked); };
  bulk.onclick = () => {
    const boxes = [...checks.querySelectorAll("input")];
    applyChecks(boxes, boxes.some(box => !box.checked));
  };
  function select(id) {
    const data=saved.find(c=>c.id===id);
    form.reset(); picker.value=id; field("name").value=data?.name||"";
    field("protocol").value=data?.protocol||"anthropic";field("endpoint").value=data?.endpoint||"";
    field("key").placeholder=data?"已保存 "+data.mask+"，留空沿用":"输入此网关的 API Key";
    field("models").value=(data?.models||[]).map(m=>m.id).join("\n");field("maxOutputTokens").value=data?.maxOutputTokens||"";
    metadata=data?.models||[];choices.hidden=true;filter.value="";checks.replaceChildren();status.textContent="";$("#connection-delete").hidden=!data;
  }
  async function load(id) {
    const turn=epoch;
    const data=await (await api("/api/connections")).json();
    if(turn!==epoch || !getUser())return;
    saved=data;picker.replaceChildren(new Option("新建连接",""),...saved.map(c=>new Option(c.name,c.id)));
    if (id !== undefined) select(id);
  }
  $("#custom-open").onclick=async()=>{
    if(!getUser())return;
    epoch++;picker.replaceChildren(new Option("新建连接",""));select("");dialog.showModal();
    try{await load();}catch(e){status.textContent=e.message;}
  };
  picker.onchange=()=>select(picker.value);
  $("#connection-close").onclick=()=>dialog.close();
  dialog.onclose=()=>{if(dialog.open)return;epoch++;form.reset();saved=[];metadata=[];checks.replaceChildren();choices.hidden=true;};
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
        if(turn!==epoch)return;metadata=data.models;filter.value="";paintChecks();
        choices.hidden=!metadata.length;
        status.textContent=metadata.length?"获取到 "+metadata.length+" 个模型，可选择添加。":"目录为空，可手填模型 ID。";
      }else{
        const result=await (await api("/api/connections",{method:mode==="save"?"PUT":"DELETE",body:JSON.stringify(mode==="save"?input:{id:input.id})})).json();
        if(turn!==epoch)return;
        await load(result.id||"");await refresh();if (turn===epoch) status.textContent=mode==="save"?"已保存，可在模型库选择。":"已移除。";
      }
    }catch(e){if(turn===epoch)status.textContent=e.message;}
    finally{busy=false;buttons.forEach(el=>el.disabled=false);if(!choices.hidden)syncChecks();}
  }
  $("#connection-discover").onclick=()=>action("discover");
  $("#connection-delete").onclick=async()=>{
    const id = picker.value, turn = epoch;
    if (await confirmRemoval("移除此连接？", "此网关及其保存的密钥将一起移除。", "移除连接") && turn === epoch && picker.value === id) action("delete");
  };
  form.onsubmit=e=>{e.preventDefault();action("save");};
}
