import sax from "sax";
import {readJSON} from "./shared.mjs";

async function scrape(binding, url, selectors, signal, resources=["document"]) {
  signal?.throwIfAborted();
  const origin = new URL(url).origin.replace(/[.*+?^$(){|}[\]\\]/g, "\\$&");
  const response = await binding.quickAction("scrape", {
    url, elements: selectors.map(selector => ({selector})),
    gotoOptions: {waitUntil:"domcontentloaded",timeout:10000},
    allowRequestPattern:["^"+origin+"/"], allowResourceTypes:resources,
  });
  signal?.throwIfAborted();
  if (!response.ok) throw Error("Browser Run unavailable");
  const payload = await readJSON(response, 1000000);
  if (payload.success !== true || !Array.isArray(payload.result)) throw Error("Browser Run returned no page");
  return payload.result;
}

// Chromium exposes RSS as an XML document or as a single text node depending on
// the publisher's content type. Both paths feed the same bounded XML parser.
function rssItems(groups, limit, news) {
  const group = selector => groups.find(row => row.selector === selector)?.results || [];
  const xml = group("pre")[0]?.text || "<rss><channel>"+group("item").slice(0,25).map(row=>"<item>"+row.html+"</item>").join("")+"</channel></rss>";
  if (xml.length>320000) throw Error("Search feed too large");
  const parser = sax.parser(true, {trim:false});
  let item, field="", depth=0;
  const items=[];
  parser.ondoctype=()=>{throw Error("Unexpected search feed");};
  parser.onopentag=tag=>{
    depth++;
    if(tag.name==="item") item={depth};
    else if(item && depth===item.depth+1) field=tag.name;
  };
  parser.ontext=parser.oncdata=value=>{
    if(item && ["title","link","description","pubDate"].includes(field)) item[field]=((item[field]||"")+value).slice(0,4000);
  };
  parser.onclosetag=name=>{
    if(name==="item" && item){
      try {
        const link=new URL(item.link);
        const url=link.hostname==="www.bing.com" && link.pathname==="/news/apiclick.aspx" ? link.searchParams.get("url") : link.href;
        const when=Date.parse(item.pubDate);
        if(url && item.title && items.length<limit) items.push({title:item.title,url,description:(item.description || "").replace(/<[^>]+>/g," ").trim(),
          ...(news && Number.isFinite(when)?{publishedDate:new Date(when).toISOString().slice(0,10)}:{})});
      } catch { /* Skip an incomplete feed item. */ }
      item=undefined;
    }
    if(item && depth===item.depth+1) field="";
    depth--;
  };
  parser.write(xml).close();
  return items;
}

export async function browserSearch(binding, query, limit, news, signal) {
  const url=new URL(news?"https://www.bing.com/news/search":"https://www.bing.com/search");
  url.searchParams.set("format","rss");url.searchParams.set("q",query);
  const groups=await scrape(binding,url.href,["pre","item"],signal);
  return rssItems(groups,limit,news);
}

export async function browserPage(binding,url,signal) {
  const published='meta[property="article:published_time"], [itemprop="datePublished"], time.dt-published[datetime]';
  const groups=await scrape(binding,url,["title","article p, main p, [role=main] p, body > p",published],signal,["document","script","xhr","fetch"]);
  const group=selector=>groups.find(g=>g.selector===selector)?.results || [];
  const paragraphs=(groups.find(g=>g.selector.includes("article p"))?.results || []).map(p=>p.text?.trim()).filter(Boolean);
  if (!paragraphs.some(p=>p.length>=70)) return null;
  const date=group(published)[0]?.attributes?.find(a=>a.name==="content" || a.name==="datetime")?.value;
  return {status:200,finalUrl:url,title:group("title")[0]?.text,publishedDate:date,content:paragraphs.join("\n\n").slice(0,80000)};
}
