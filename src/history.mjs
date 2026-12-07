import { publicError } from "./public-error.mjs";
import { publicURL, sourceDates } from "./search.mjs";
import { MODELS, retiredModels, promptTitle } from "./shared.mjs";
import { savedResearchState } from "./research-state.mjs";
import { researchId } from "./research-config.mjs";
import { formats } from "./file-format.mjs";
import { parseRemoteModel } from "./catalog.mjs";

const uploaded = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const generated = /^\/api\/media\/[a-f0-9-]{36}$/;
const short = (value,max) => typeof value === "string" ? value.slice(0,max) : "";
// Older clients used the first 36 UTF-16 units of the displayed prompt.
export function expandedHistoryTitle(title, prompt) {
  return title.length === 36 && typeof prompt === "string" && prompt.startsWith(title) ? promptTitle(prompt) : title;
}
export function historyRecord(body) {
  if (!Array.isArray(body?.messages) || body.messages.length > 200) throw publicError("历史记录格式错误");
  const messages = body.messages.map(m => {
    if (!m || !["user","assistant"].includes(m.role) || typeof m.content !== "string") throw publicError("历史记录消息格式错误");
    const message = {role:m.role,content:m.content};
    if (m.role === "user") {
      if (typeof m.display === "string") message.display = m.display;
      if (m.file) message.file = short(m.file,255);
      if (typeof m.image === "string" && uploaded.test(m.image)) message.image = m.image;
    } else {
      if (m.model) message.model = short(m.model,256);
      if (formats.includes(m.format)) message.format = m.format;
      if(m.research===true && formats.includes(m.primaryFormat))message.primaryFormat=m.primaryFormat;
      if (m.error) message.error = short(m.error,600);
      if (m.summary) message.summary = short(m.summary,12000);
      if (Number.isSafeInteger(m.firstTextMs) && m.firstTextMs>=0 && m.firstTextMs<=86400000) message.firstTextMs=m.firstTextMs;
      if (researchId(m.researchJobId)) message.researchJobId=m.researchJobId;
      if (m.research === true) {message.research=true;message.researchState=savedResearchState(m.researchState);}
      if (m.search === true) {
        message.search = true;
        if(m.currentCoverage==="limited") message.currentCoverage="limited";
        if (typeof m.searched === "boolean") message.searched=m.searched;
      }
      if (m.truncated === true) message.truncated=true;
      if (typeof m.picture === "string" && (generated.test(m.picture) || uploaded.test(m.picture))) message.picture = m.picture;
      if (Array.isArray(m.sources)) message.sources = m.sources.slice(0,message.research?Math.max(100,message.researchState?.allowance||100):20).flatMap(s => {
        const url = publicURL(s?.url);
        return url ? [{title:short(s.title,180),url,engine:short(s.engine,20),...sourceDates(s),...(s.currentFinding===true?{currentFinding:true}:{}),...(s.read===true?{read:true}:{}),...(message.research && s.unavailable===true?{unavailable:true}:{}),...(message.research && publicURL(s.via)?{via:s.via}:{})}] : [];
      });
    }
    return message;
  });
  const model = short(body.model,300);
  const title = expandedHistoryTitle(short(body.title,80), messages[0]?.display ?? messages[0]?.content);
  return {title:title || "新对话", messages, mode:body.mode==="image"?"image":"chat",
    model:MODELS.some(m=>m.id===model) || retiredModels.has(model) || parseRemoteModel(model) || /^custom:[a-f0-9-]{36}:/.test(model) ? model : MODELS[0].id};
}

export async function saveRecord(db,id,record,revision) {
  const now = Date.now(), data = JSON.stringify(record);
  let query;
  if (revision === null) {
    query=db.prepare("INSERT INTO conversations(id,title,data,updated) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING RETURNING updated")
      .bind(id,record.title,data,now);
  } else if (Number.isSafeInteger(revision)) {
    query=db.prepare("UPDATE conversations SET title=?,data=?,updated=max(updated+1,?) WHERE id=? AND updated=? RETURNING updated")
      .bind(record.title,data,now,id,revision);
  } else if (revision === undefined) {
    // Older clients did not send a revision.
    query=db.prepare("INSERT INTO conversations(id,title,data,updated) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,data=excluded.data,updated=max(conversations.updated+1,excluded.updated) RETURNING updated")
      .bind(id,record.title,data,now);
  } else throw publicError("历史记录版本格式错误");
  const row = await query.first();
  if (!row) throw publicError("其他窗口已修改或删除这段对话。",409);
  return row.updated;
}
