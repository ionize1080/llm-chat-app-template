"""Package original OFL faces and build a portable visual specimen from the installed sources."""
import argparse
import base64
import io
import json
from html import escape
from pathlib import Path
from urllib.parse import quote
from zipfile import ZIP_DEFLATED, ZipFile

from fontTools import subset
from fontTools.ttLib import TTFont

REVISION = "38f49ace70adb7c6cfa5953562eba3fd59a01cb7"
SOURCE = "https://github.com/google/fonts/tree/" + REVISION + "/ofl/"
CJK = {"Noto Sans SC","Noto Serif SC","LXGW WenKai TC","Ma Shan Zheng","ZCOOL XiaoWei","ZCOOL QingKe HuangYou","ZCOOL KuaiLe","Long Cang"}
ROLES = {
    "Noto Sans SC":"数据报告与长段正文","Noto Serif SC":"图录标题与细读正文","LXGW WenKai TC":"札记、书信与短篇引文",
    "Ma Shan Zheng":"书写感短题","ZCOOL XiaoWei":"文化海报与展名","ZCOOL QingKe HuangYou":"舞台海报与大字标题",
    "ZCOOL KuaiLe":"公共教育与儿童展览","Long Cang":"现场速记与档案题签","IBM Plex Mono":"表格、代码与等宽读数",
    "IBM Plex Sans":"图表与工作室说明","Cormorant Garamond":"馆藏英文标题与题签","Literata":"英文诗文与长引文",
    "Fraunces":"带个性的文化海报","Source Serif 4":"历史档案与引文","Space Grotesk":"科学、建筑与技术标注",
    "Lora":"随笔与人文小标题","Libre Baskerville":"期刊社论与引题","Barlow Condensed":"窄栏标题与运动计分",
    "EB Garamond":"手稿旁注与古典文学","Atkinson Hyperlegible Next":"公共信息、易辨读数字与字幕"
}
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("fonts",type=Path)
parser.add_argument("output",type=Path)
args=parser.parse_args()
args.output.mkdir(parents=True,exist_ok=True)
catalog=json.loads(Path(__file__).with_name("slide-fonts.json").read_text(encoding="utf-8"))
styles=[]
cards=[]
with ZipFile(args.output/"开源字体原件与许可.zip","w",ZIP_DEFLATED,compresslevel=6) as archive:
    archive.writestr("来源.txt","Google Fonts original project files at "+REVISION+"\n"+"\n".join(f"{name}  {SOURCE}{entry[0]}" for name,entry in catalog.items()))
    for i,(family,(directory,*files)) in enumerate(sorted(catalog.items(),key=lambda entry:entry[0] not in CJK)):
        for filename in files:
            archive.write(args.fonts/filename,f"{directory}/{filename}")
        notice=(args.fonts/(directory+"-OFL.txt")).read_bytes()
        archive.writestr(f"{directory}/OFL.txt",notice)
        line="目光停在哪里" if family in CJK else "Forms of light"
        sample="春山与微光　图版三｜梵高：草帽下的双眼怎样回应观看" if family in CJK else "Figure, rhythm & space. 0123456789"
        with TTFont(args.fonts/files[0],recalcTimestamp=False) as font:
            available=font.getBestCmap()
            missing="".join(sorted(set(c for c in sample+line if not c.isspace() and ord(c) not in available)))
            options=subset.Options()
            options.name_IDs=[0,1,2,4,6,13,14,16,17]
            sub=subset.Subsetter(options=options)
            sub.populate(text=sample+line+" ")
            sub.subset(font)
            font.flavor="woff2"
            buffer=io.BytesIO()
            font.save(buffer)
        b64=base64.b64encode(buffer.getvalue()).decode("ascii")
        styles.append("@font-face{font-family:face"+str(i)+";src:url(data:font/woff2;base64,"+b64+") format('woff2');font-weight:100 900;font-display:swap}")
        note=f"<small>样张中缺少的字形：{escape(missing)}</small>" if missing else ""
        cards.append(f'<article><header><b>{escape(family)}</b><span>{ROLES.get(family,"排版")}</span></header><div class="sample" style="font-family:face{i}">{line}</div><p style="font-family:face{i}">{sample}</p>{note}<a href="{SOURCE}{quote(directory)}">原件与 SIL OFL 许可 ↗</a></article>')
html="""<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>开放字体样张 · VEAIX</title><style>
*{box-sizing:border-box}body{margin:0;background:#f5f0e7;color:#292b28;font:16px/1.65 system-ui,sans-serif}main{max-width:1230px;margin:auto;padding:6vh 5vw}h1{font:600 clamp(44px,7vw,98px)/1.05 Georgia,serif;margin:0;color:#3d392f}.intro{max-width:49em;margin:24px 0 38px}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr));gap:2px;background:#c5beb0;border:2px solid #c5beb0}article{background:#fffcf6;padding:26px}header{display:flex;align-items:baseline;justify-content:space-between;gap:1em;border-bottom:1px solid #d7d2c5;padding-bottom:8px}header span,small,a{font-size:13px}header span{color:#535751}.sample{font-size:clamp(31px,4vw,61px);line-height:1.35;margin-top:23px}article p{font-size:20px;min-height:3em}a{color:#6f3e29;text-underline-offset:3px}small{display:block;color:#75432c}@media print{article{break-inside:avoid}main{padding:0}}
</style>"""
(args.output/"开源字体样张.html").write_text(html+"<style>"+"\n".join(styles)+"</style><main><h1>开放字体样张</h1><p class='intro'>这 20 个开源字体家族用于 VEAIX 的中文标题、正文、拉丁引文与数字。样张嵌入展示所用字形，可离线打开；完整字体与每个家族的许可在同目录压缩包内。</p><section>"+"".join(cards)+"</section></main></html>",encoding="utf-8")
print("Packaged",len(cards),"font families.")
