const transformations = /翻译|润色|改写|虚构|编造|造句|假设|模拟数据|示例数据|(?:解释|介绍).{0,8}(?:原理|概念|定义)|\b(?:translate|rewrite|proofread|fictional|hypothetical|sample data)\b/i;
const retryOnly = /^(?:(?:请|帮我|再|用|去|先|你|还是|那就|重新|现在|麻烦|能否|直接|明确|补充|一下|查|搜|搜索|核实|网页|联网|上网|网络|查找|检索|一下子|近期的|最新的|数据|进去|结果|信息|看看|吧|[，,。.!！?？\s])+|(?:please\s+)?(?:search|look (?:it|this) up|check|verify)(?:\s+(?:it|this|again|online|the web|for me|please))+[.!?\s]*)$/i;

// Only previous user questions can supply an omitted place or instrument.
export function contextualQuery(question, prior) {
  const index=prior.findLastIndex(m=>m.role==="user" && m.text && !retryOnly.test(m.text.trim()));
  let previous=prior[index]?.text;
  if (!previous) return question;
  const wantsPlace = m=>m?.role==="assistant" && /哪个城市或地区|which city|which location/i.test(m.text);
  const weatherSubject = text=>/天气|weather|空气质量|air quality/i.test(text);
  // Preserve the resolved city when a second follow-up changes only the day.
  if(wantsPlace(prior[index-1]) && prior[index-2]?.role==="user" && weatherSubject(prior[index-2].text))
    previous=previous+" "+prior[index-2].text;
  if (retryOnly.test(question.trim())) return previous;
  // A city-only reply to our place question must resume the original forecast.
  const lastAnswer=prior.at(-1);
  if(weatherSubject(previous) && wantsPlace(lastAnswer) && /^[\p{L} .'-]{2,45}[。.!！]?$/u.test(question.trim()))
    return question.trim().replace(/[。.!！]$/,"")+" "+previous;

  if (/^(?:那|那么|再看|what about|how about)?\s*(?:明天|后天|今天|下周|tomorrow|today|this week)(?:呢|的呢|怎么样|呢？|[?？。.\s])*$/i.test(question.trim()) &&
      /天气|气温|降雨|weather|forecast/i.test(previous)) return previous.replace(/今天|明天|后天|tomorrow|today|the day after tomorrow/gi,"") + " " + question;
  if(/天气|weather|空气质量|air quality/i.test(previous) && /^(?:那|那么|what about|how about)\s*.{2,35}[呢？?]?$/i.test(question.trim())){
    const next=place(question.replace(/^(?:那么|那|what about|how about)\s*|[呢？?]+$/gi,"")+" 天气");
    const original=cities.find(([pattern])=>pattern.test(previous));
    if(next.city && original)return previous.replace(original[0],next.city);
  }
  return question;
}

const cities = [
  [/新加坡|\bsingapore\b/i,"Singapore","SG"], [/北京|\bbeijing\b/i,"Beijing","CN"],
  [/上海|\bshanghai\b/i,"Shanghai","CN"], [/香港|\bhong kong\b/i,"Hong Kong","HK"],
  [/东京|\btokyo\b/i,"Tokyo","JP"], [/纽约|\bnew york\b/i,"New York","US"],
  [/伦敦|\blondon\b/i,"London","GB"], [/台北|\btaipei\b/i,"Taipei","TW"],
  [/深圳|\bshenzhen\b/i,"Shenzhen","CN"], [/广州|\bguangzhou\b/i,"Guangzhou","CN"],
  [/悉尼|\bsydney\b/i,"Sydney","AU"], [/巴黎|\bparis\b/i,"Paris","FR"],
];
function place(text) {
  const named = cities.filter(([re])=>re.test(text));
  if (named.length>1) return {multiple:true};
  if (named.length) return {city:named[0][1],country:named[0][2]};
  const en = text.match(/\b(?:in|for|at)\s+([a-z][a-z .'-]{1,48}?)(?=\s+(?:today|tomorrow|next|this|on|right now)\b|[?,.!]|$)/i)
    || text.match(/^([a-z][a-z '-]{1,35}?)\s+(?:(?:today|tomorrow)['’]?s?\s+)?(?:weather|forecast|air quality)\b/i);
  const clean=text.replace(/请问|请查(?:询|一下)?|帮我查(?:询|一下)?|我想知道|今天|明天|后天|本周|未来[一二三四五六七\d]+天|的|当地/g,"");
  const zh=clean.match(/(?:^|[，,\s])([\p{Script=Han}]{2,12})(?=天气|气温|会下雨|降雨|空气质量)/u)
    || clean.match(/(?:天气|预报|空气质量)[，,\s]+([\p{Script=Han}]{2,10})(?:市|[？?。]|$)/u);
  const city=(en?.[1] || zh?.[1] || "").trim();
  return /^(?:这里|那里|这边|那边|这几天|现在|最近|未来|本地|现在的|怎么样|如何|here|my (?:city|location))$/i.test(city)?{}:{city};
}

const instruments = [
  [/金价|国际金|黄金|\bgold\b|\bXAU(?:USD)?\b/i,"GC=F","COMEX 黄金期货","USD per troy ounce"],
  [/白银|银价|\bsilver\b/i,"SI=F","COMEX 白银期货","USD per troy ounce"],
  [/原油|油价|\bWTI\b/i,"CL=F","WTI 原油期货","USD per barrel"],
  [/比特币|\bbitcoin\b|\bBTC\b/i,"BTC-USD","Bitcoin","USD"],
  [/以太坊|\bethereum\b|\bETH[-/]USD\b/i,"ETH-USD","Ethereum","USD"],
  [/纳斯达克100|纳指100|\bnasdaq[\s-]*100\b/i,"^NDX","Nasdaq 100","index points"],
  [/标普(?:500|五百)|\bS&P\s*500\b/i,"^GSPC","S&P 500","index points"],
  [/道琼斯|道指|\bdow jones\b/i,"^DJI","Dow Jones Industrial Average","index points"],
  [/特斯拉/i,"TSLA","Tesla"],[/英伟达/i,"NVDA","NVIDIA"],[/苹果(?:公司)?(?:股票|股价)/i,"AAPL","Apple"],
];
const currencyNames = {美元:"USD",美金:"USD",人民币:"CNY",新加坡元:"SGD",新币:"SGD",新元:"SGD",欧元:"EUR",英镑:"GBP",日元:"JPY",日圆:"JPY",港元:"HKD",港币:"HKD",澳元:"AUD",加元:"CAD",瑞郎:"CHF",韩元:"KRW"};
const currencies = /\b(?:USD|SGD|CNY|CNH|JPY|EUR|GBP|HKD|AUD|CAD|CHF|KRW|INR|MYR|THB|NZD)\b|美元|美金|人民币|新加坡元|新币|新元|欧元|英镑|日元|日圆|港元|港币|澳元|加元|瑞郎|韩元/gi;
const financeWords=/金价|银价|油价|报价|行情|净值|涨幅|走势|股价|股票价格|汇率|交易价|收盘价|期货行情|\b(?:prices?|quotes?|trend|NAV|exchange rates?|share price|market performance)\b/i;
const timing=/今天|明天|后天|现在|最新|近期|最近|当前|本周|未来|实时|预报|\b(?:today|tomorrow|now|next|recent|latest|current|forecast)\b/i;
const climateConcept=/为什么|为何|原理|定义|是什么|什么是|怎么算|如何预测|如何查询|气候特点|怎么形成|what (?:is (?:a|an)|causes)|how (?:does|do|to) .*?(?:work|predict|calculate)/i;
const past=/\b(?:19|20)\d{2}\b|(?:19|20)\d{2}年|\d{1,2}月\d{1,2}[日号]|去年|前年|historical|last year/i;
const domains = {
  finance:"finance.yahoo.com", weather:"open-meteo.com", air:"open-meteo.com",
  fx:"frankfurter.dev", papers:"crossref.org", software:"npmjs.com", quake:"earthquake.usgs.gov",
  sports:"olympics.com", health:"who.int", space:"nasa.gov",
};
export function liveTopic(value) {
  const text=value.trim();
  if (!text || transformations.test(text) || (climateConcept.test(text) && !timing.test(text))) return;
  const usSeries=/美国|美國|\b(?:US|USA|U\.S\.|United States|American)\b/.test(text) || /\bus\s+(?:(?:headline|core)\s+)?(?:cpi|consumer prices?|inflation)\b/i.test(text);
  if(usSeries && /消费者价[格指]|居民消费价格|消費者物價|通胀|通膨|\b(?:cpi(?:-u|-w)?|consumer price index|inflation)\b/i.test(text) &&
      (timing.test(text) || past.test(text) || /同比|环比|year over year|month over month|12.month/i.test(text)) && !/\bsite:|仅限|only from/i.test(text))
    return {kind:"statistics",general:true,site:"bls.gov"};
  const weather=/天气|气温|下雨|降雨|要带伞|会下雪|\bweather\b|\b(?:rain|snow|temperature|forecast)\b/i.test(text);
  const air=/空气质量|空气污染指数|\b(?:AQI|air quality)\b/i.test(text);
  if (air || (weather && !financeWords.test(text) && !/经济|营收|earnings|economic/i.test(text))) {
    if (climateConcept.test(text) && !timing.test(text)) return;
    const area=place(text), kind=air?"air":"weather";
    return {kind,...area,needsPlace:!area.city && !area.multiple && !/全球|全国|worldwide|across/i.test(text),site:area.country==="SG" && !air?"weather.gov.sg":domains[kind],
      general:area.multiple || past.test(text) || /台风|警报|逐小时|每小时|小时预报|hourly|typhoon|hurricane|warn|下周|next week|和.{1,15}(?:天气|气温)/i.test(text)};
  }
  const rates=[...text.matchAll(currencies)].map(x=>currencyNames[x[0]] || x[0].toUpperCase());
  if (/汇率|换算|兑换|兑|\b(?:exchange rate|convert|to)\b/i.test(text) && rates.length===2 && rates[0]!==rates[1]) {
    return {kind:"fx",pair:rates,symbol:rates.join("")+"=X",name:rates.join("/"),unit:rates[1]+" per "+rates[0],general:past.test(text),site:domains.fx};
  }
  const assets=instruments.filter(([re])=>re.test(text));
  const investmentStudy = /美股|股票|基金|持仓|\b(?:ETF[s]?|equities|stocks?|funds?|QQQ|VOO|SPY)\b/i.test(text) &&
    /研究|分析|比较|对比|\b(?:research|analy[sz]e|analysis|compare|comparison)\b/i.test(text);
  if (investmentStudy) return {kind:"finance",general:true,research:true};
  const finance=financeWords.test(text) || (assets.length && timing.test(text));
  if (finance) {
    let [,symbol,name,unit] = assets[0] || [];
    const ticker=text.match(/(?:\$|\b(?:ticker|stock)\s+)([A-Za-z]{1,5}(?:[.-][A-Za-z]{1,2})?)\b/i)
      || text.match(/(?:^|[^a-z\d])([A-Z]{1,5}(?:[.-][A-Z]{1,2})?)(?=$|[^a-z\d])/)
      || text.match(/\b(qqq|spy|voo|aapl|tsla|nvda|msft|amzn|googl)\b/i);
    if(!symbol && ticker && !/^(?:ETF|NAV|USD|CNY|SGD|API|THE|I|US)$/i.test(ticker[1]))symbol=ticker[1].toUpperCase();
    const spot=symbol==="GC=F" && /现货|伦敦金|\bspot\b|\bXAU/i.test(text);
    const local=/足金|金店|首饰|金饰|零售|上海金|国内金|人民币.{0,4}[克盎]|每克|金条|retail|jewell?ery|per gram/i.test(text);
    return {kind:"finance",symbol,name:name||symbol,unit,spot,nav:/净值|\bnav\b/i.test(text),site:/净值|\bnav\b/i.test(text)&&symbol==="QQQ"?"invesco.com":domains.finance,
      general:!symbol || local || past.test(text) || assets.length>1 || /(?:\bvs\b|比较|对比|以及|分别|和.{1,8}(?:股票|股价)|\b(?:and|versus)\b.*\b[A-Z]{2,5}\b)/i.test(text)};
  }
  const doi=text.match(/\b10\.\d{4,9}\/[-._;()/:a-z0-9]+/i)?.[0].replace(/[.,;]+$/,"");
  if(doi) return {kind:"papers",doi,site:domains.papers};
  const pkg=text.match(/\b(npm|pypi)\s+(?:包\s*|package\s+)?(@[a-z0-9_.-]+\/[a-z0-9_.-]+|[a-z0-9][a-z0-9_.-]{0,90})/i);
  const repo=text.match(/(?:github\.com\/|\bgithub\s+)([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9_.-]{1,80})/i);
  if(repo && /最新|版本|releases?|version/i.test(text))return {kind:"release",repo:repo.slice(1,3).join("/").replace(/[.]+$/,""),site:"github.com"};
  if(pkg && /最新版|版本|version|release/i.test(text))return {kind:"software",registry:pkg[1].toLowerCase(),pkg:pkg[2],site:pkg[1].toLowerCase()==="npm"?"npmjs.com":"pypi.org"};
  if(/地震|earthquakes?/i.test(text) && timing.test(text))return {kind:"quake",global:/全球|世界|worldwide|global/i.test(text),site:domains.quake};
  if(timing.test(text)){
    if(/比分|赛程|赛果|standings|scores?|fixtures/i.test(text))return {kind:"sports",site:/NBA/i.test(text)?"nba.com":/足球|FIFA/i.test(text)?"fifa.com":""};
    if(/疫情|卫生通报|disease outbreak/i.test(text))return {kind:"health",site:domains.health};
    if(/天文|航天|太空任务|NASA/i.test(text))return {kind:"space",site:domains.space};
  }
}
