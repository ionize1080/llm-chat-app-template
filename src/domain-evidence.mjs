const day = 86400000;
function localDay(now,zone="UTC",offset=0) {
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
  const val=key=>parts.find(p=>p.type===key).value;
  return new Date(Date.UTC(+val("year"),+val("month")-1,+val("day")+offset)).toISOString().slice(0,10);
}
function recent(date,now,maxAge) {
  const t=Date.parse(date);
  return Number.isFinite(t) && t<=now+5*60000 && now-t<maxAge;
}
function row(title,url,data,engine) {return {title,url,description:JSON.stringify(data),engine};}
function numeric(n) {return typeof n==="number" && Number.isFinite(n);}
function endpoint(base,params) {
  const url=new URL(base);
  for(const [k,v] of Object.entries(params)) if(v!==undefined)url.searchParams.set(k,v);
  return url.href;
}
async function readJSON(url,fetcher,signal) {
  // Every caller supplies a fixed provider host. Disallow provider redirects and bound even chunked replies.
  const timeout=AbortSignal.timeout(4500);
  const response=await fetcher(url,{redirect:"manual",signal:signal?AbortSignal.any([timeout,signal]):timeout,headers:{Accept:"application/json","User-Agent":"VEAIX/1.0 (+https://llm.veaix.com)"}});
  if(!response.ok || !response.body || Number(response.headers.get("content-length"))>512000){await response.body?.cancel();throw Error("Provider unavailable");}
  const reader=response.body.getReader(),decoder=new TextDecoder();let text="",size=0;
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;if(size>512000){await reader.cancel();throw Error("Provider response too large");}
      text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  }finally{reader.releaseLock();}
}
function forecastWindow(text) {
  if(/后天|day after tomorrow/i.test(text))return [2,2];
  if(/明天|明日|明早|明晚|tomorrow/i.test(text))return [1,1];
  const amount=text.match(/(?:未来|接下来)\s*(\d+|[一二两三四五六七八九十]+)\s*天|next\s+(\d+)\s+days/i)?.slice(1).find(Boolean);
  const digits={"一":1,"二":2,"两":2,"三":3,"四":4,"五":5,"六":6,"七":7,"八":8,"九":9};
  let count=Number(amount)||digits[amount];
  if(!count && amount?.includes("十")){
    const [tens,ones]=amount.split("十");
    count=(digits[tens]||1)*10+(digits[ones]||0);
  }
  if(count)return [0,count-1];
  return /一周|七天|本周|this week|weekly/i.test(text)?[0,6]:[0,0];
}
export function forecastDateHint(topic,text,now=Date.now()) {
  const zones={Singapore:"Asia/Singapore",Beijing:"Asia/Shanghai",Shanghai:"Asia/Shanghai",Shenzhen:"Asia/Shanghai",Guangzhou:"Asia/Shanghai",
    "Hong Kong":"Asia/Hong_Kong",Tokyo:"Asia/Tokyo","New York":"America/New_York",London:"Europe/London",Taipei:"Asia/Taipei",Sydney:"Australia/Sydney",Paris:"Europe/Paris"};
  const zone=zones[topic.city];
  if(!zone)return "";
  const [first,last]=forecastWindow(text);
  if(last>15)return "";
  return localDay(now,zone,first)+(last===first?"":" to "+localDay(now,zone,last));
}
async function singapore(text,get,now) {
  const [first,last]=forecastWindow(text);
  if(first===0 || last>4)return;
  const url="https://api-open.data.gov.sg/v2/real-time/api/four-day-outlook";
  const record=(await get(url)).data?.records?.[0];
  if(!recent(record?.updatedTimestamp,now,2*day))return;
  const wanted=Array.from({length:last-first+1},(_,i)=>localDay(now,"Asia/Singapore",first+i));
  const values=wanted.map(date=>{
    const f=record.forecasts?.find(f=>f.timestamp?.slice(0,10)===date);
    if(!f?.forecast?.summary || !numeric(f.temperature?.low) || !numeric(f.temperature?.high))return;
    return {date,forecast:f.forecast.summary,lowC:f.temperature.low,highC:f.temperature.high};
  });
  if(values.every(Boolean))return row("新加坡国家环境局 · 四天天气预报",url,{city:"Singapore",timezone:"Asia/Singapore",issued:record.updatedTimestamp,forecasts:values},"nea");
}
async function weather(topic,text,get,now) {
  const [first,last]=forecastWindow(text),air=topic.kind==="air";
  if(last>=(air?5:16) || !topic.city)return;
  const locations=(await get(endpoint("https://geocoding-api.open-meteo.com/v1/search",{name:topic.city,count:5,language:/\p{Script=Han}/u.test(topic.city)?"zh":"en",countryCode:topic.country}))).results || [];
  const matches=locations.filter(l=>l.name?.toLowerCase()===topic.city.toLowerCase() && (!topic.country || l.country_code===topic.country));
  const city=matches[0];
  if(!city || (!topic.country && matches.some(l=>l.country_code!==city.country_code || l.admin1!==city.admin1)) || !numeric(city.latitude) || !numeric(city.longitude))return;
  const url=endpoint(air?"https://air-quality-api.open-meteo.com/v1/air-quality":"https://api.open-meteo.com/v1/forecast",{
    latitude:city.latitude,longitude:city.longitude,timezone:"auto",forecast_days:last+1,
    ...(air?{hourly:"us_aqi"}:{daily:"weather_code,temperature_2m_min,temperature_2m_max,precipitation_probability_max"})
  });
  const data=await get(url);
  const dates=Array.from({length:last-first+1},(_,i)=>localDay(now,data.timezone,first+i));
  const values=dates.map(date=>{
    if(air){
      const vals=(data.hourly?.time||[]).flatMap((t,i)=>t.startsWith(date)?[data.hourly.us_aqi?.[i]]:[]).filter(numeric);
      return vals.length?{date,forecastHourlyUSAQIRange:[Math.min(...vals),Math.max(...vals)]}:undefined;
    }
    const d=data.daily,i=d?.time?.indexOf(date)??-1;
    if(i<0 || !numeric(d.temperature_2m_min?.[i]) || !numeric(d.temperature_2m_max?.[i]) || !numeric(d.weather_code?.[i]))return;
    return {date,lowC:d.temperature_2m_min[i],highC:d.temperature_2m_max[i],WMOweatherCode:d.weather_code[i],maxRainProbabilityPercent:d.precipitation_probability_max?.[i]??null};
  });
  if(values.every(Boolean))return row("Open-Meteo · "+city.name+(air?" 空气质量预报":" 天气预报"),url,
    {city:city.name,country:city.country_code,timezone:data.timezone,forecasts:values},"openmeteo");
}
async function yahoo(topic,text,get,now) {
  if(topic.nav)return;
  const periods=[[/今年以来|年初至今|\bytd\b|year.to.date/i,"ytd"],[/近一年|过去一年|past year|1\s*year/i,"1y"],
    [/半年|六个月|6\s*(?:个月|months)/i,"6mo"],[/三个月|季度|3\s*(?:个月|months)/i,"3mo"],[/近一周|本周|过去一周|this week|past week/i,"5d"]];
  const range=periods.find(([pattern])=>pattern.test(text))?.[1]||"1mo";
  const url=endpoint("https://query1.finance.yahoo.com/v8/finance/chart/"+encodeURIComponent(topic.symbol),{range,interval:"1d"});
  const data=(await get(url)).chart?.result?.[0],meta=data?.meta;
  if(meta?.symbol?.toUpperCase()!==topic.symbol || !meta.currency || !numeric(meta.regularMarketTime) || !recent(new Date(meta.regularMarketTime*1000).toISOString(),now,6*day))return;
  const close=data.indicators?.quote?.[0]?.close;
  const bars=(data.timestamp||[]).flatMap((t,i)=>numeric(t)&&numeric(close?.[i])?[[localDay(t*1000,meta.exchangeTimezoneName||"UTC"),+close[i].toFixed(5)]]:[]);
  const latest=bars.at(-1);
  if(bars.length<2 || !recent(latest[0]+"T00:00:00Z",now+day,8*day))return;
  const stride=Math.max(1,Math.ceil(bars.length/19));
  const sample=bars.filter((_,i)=>i%stride===0 || i===bars.length-1);
  return row("Yahoo Finance · "+(meta.shortName||topic.name)+" ("+topic.symbol+")",url,
    {instrument:topic.name,symbol:topic.symbol,market:meta.fullExchangeName||meta.exchangeName,currency:meta.currency,unit:topic.unit||meta.currency,
      kind:meta.instrumentType,timezone:meta.exchangeTimezoneName,quoteTimeUTC:new Date(meta.regularMarketTime*1000).toISOString(),
      lastTrade:meta.regularMarketPrice,requestedRange:range,dailyBarsDateAndClose:sample,
      lastTwoTradingBars:bars.slice(-2),lastBarChangePercent:+((latest[1]/bars.at(-2)[1]-1)*100).toFixed(3),
      changeFromFirstToLastClosePercent:+((latest[1]/bars[0][1]-1)*100).toFixed(3),
      basis:"Exchange market data; last daily bar may be intraday. Futures are contract prices, not retail/spot gold; ETF market price is not NAV."},"yahoo");
}
async function alternativeQuote(topic,get,now) {
  if(topic.kind==="fx"){
    const [base,target]=topic.pair,url=endpoint("https://api.frankfurter.dev/v1/latest",{base,symbols:target});
    const d=await get(url);
    if(d.base===base && numeric(d.rates?.[target]) && recent(d.date,now,7*day))return row("Frankfurter · 央行参考汇率",url,{date:d.date,base,target,referenceRate:d.rates[target]},"frankfurter");
  }
  if(topic.symbol==="GC=F" && !topic.nav){
    const url="https://api.gold-api.com/price/XAU",d=await get(url);
    if(d.symbol==="XAU" && d.currency==="USD" && numeric(d.price) && recent(d.updatedAt,now,4*day))return row("Gold API · 黄金现货报价",url,
      {instrument:"Gold spot XAU/USD",unit:"USD per troy ounce",price:d.price,asOf:d.updatedAt,coverage:"Single spot quote; no historical return."},"gold");
  }
}
async function metadata(topic,get,now) {
  if(topic.kind==="release"){
    const url="https://api.github.com/repos/"+topic.repo+"/releases/latest",data=await get(url);
    if(typeof data.tag_name==="string" && data.html_url?.toLowerCase().startsWith("https://github.com/"+topic.repo.toLowerCase()+"/releases/") &&
      !data.draft && !data.prerelease && Number.isFinite(Date.parse(data.published_at)))
      return row(topic.repo+" · GitHub Releases",data.html_url,{tag:data.tag_name,published:data.published_at,title:data.name,latestStableRelease:true,prerelease:false,draft:false},"github");
  }
  if(topic.kind==="software"){
    const npm=topic.registry==="npm",url=npm?"https://registry.npmjs.org/"+encodeURIComponent(topic.pkg)+"/latest":"https://pypi.org/pypi/"+encodeURIComponent(topic.pkg)+"/json";
    const raw=await get(url),data=npm?raw:raw.info;
    if(typeof data?.version==="string" && data.name?.toLowerCase()===topic.pkg.toLowerCase())return row(data.name+" · "+(npm?"npm":"PyPI"),url,{name:data.name,version:data.version,description:String(npm?data.description:data.summary).slice(0,250),asOf:localDay(now)},npm?"npm":"pypi");
  }
  if(topic.kind==="papers"){
    const url="https://api.crossref.org/works/"+encodeURIComponent(topic.doi),d=(await get(url)).message;
    if(d?.DOI?.toLowerCase()===topic.doi.toLowerCase() && d.title?.[0])return row(d.title[0],"https://doi.org/"+topic.doi,{doi:d.DOI,title:d.title[0],published:d.published,venue:d["container-title"]?.[0],authors:d.author?.slice(0,5).map(a=>a.family),coverage:"Bibliographic metadata only."},"crossref");
  }
  if(topic.kind==="quake" && topic.global){
    const url="https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson",d=await get(url);
    if(!numeric(d.metadata?.generated) || Math.abs(now-d.metadata.generated)>3*3600000 || !Array.isArray(d.features))return;
    const events=d.features.map(f=>f.properties).filter(e=>numeric(e?.time)&&e.time<=now&&e.time>=now-day&&numeric(e.mag)&&e.mag>=4.5).sort((a,b)=>b.time-a.time);
    return row("USGS · 全球近 24 小时 M4.5+ 地震",url,{threshold:"M4.5+",asOf:new Date(d.metadata.generated).toISOString(),total:events.length,latest:events.slice(0,8).map(e=>({place:e.place,mag:e.mag,utc:new Date(e.time).toISOString()}))},"usgs");
  }
}

export async function domainEvidence(topic,text,{fetcher=fetch,signal,now=Date.now()}={}) {
  const get=url=>readJSON(url,fetcher,signal);
  const attempt=async fn=>{try{return await fn();}catch(error){signal?.throwIfAborted();return undefined;}};
  if(!topic || topic.general || topic.needsPlace)return [];
  let source;
  if(topic.nav && topic.symbol==="QQQ"){
    const url="https://dng-api.invesco.com/cache/v1/accounts/en_US/shareclasses/QQQ?idType=ticker&variationType=fundDetails&productType=ETF";
    const data=await attempt(()=>get(url)),date=data?.effectiveBusinessDate;
    if(data?.ticker!=="QQQ" || data.currencyCode!=="USD" || !numeric(data.nav) || !recent(date,now,7*day))return [];
    const nav=row("Invesco · QQQ 官方每份净值",url,{ticker:"QQQ",issuerNAV:data.nav,currency:"USD",effectiveBusinessDate:date,
      basis:"Issuer-published NAV per share. No previous NAV is supplied; an exchange-price return is a separate measure."},"invesco");
    const quote=/涨幅|走势|变动|return|change/i.test(text)?await attempt(()=>yahoo({...topic,nav:false},text,get,now)):null;
    return quote?[nav,quote]:[nav];
  }
  if(topic.kind==="weather" || topic.kind==="air"){
    if(topic.kind==="weather" && topic.country==="SG")source=await attempt(()=>singapore(text,get,now));
    source??=await attempt(()=>weather(topic,text,get,now));
  }else if(topic.kind==="finance" || topic.kind==="fx"){
    const instrument=topic.spot?{...topic,symbol:"XAUUSD=X",name:"Gold spot XAU/USD"}:topic;
    source=await attempt(()=>yahoo(instrument,text,get,now));
    source??=await attempt(()=>alternativeQuote(topic,get,now));
  }else source=await attempt(()=>metadata(topic,get,now));
  return source?[source]:[];
}
