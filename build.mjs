import fs from "node:fs/promises";
import { build } from "esbuild";
await fs.mkdir("public/vendor", { recursive: true });
await build({
  entryPoints: ["src/app.mjs"],
  bundle: true,
  format: "esm",
  outfile: "public/app.js",
  external:["/vendor/*"],
  minify: true,
  plugins:[{name:"lazy-file-tools",setup(bundle){
    bundle.onResolve({filter:/^\.\/(?:word-export|sheet-values)\.mjs$/},args=>({path:"/vendor/"+args.path.slice(2),external:true}));
  }}],
});
await build({entryPoints:["src/word-export.mjs"],bundle:true,format:"esm",outfile:"public/vendor/word-export.mjs",plugins:[{name:"equation-converter",setup(b){b.onResolve({filter:/^mathml2omml$/},()=>({path:"/vendor/mathml2omml.mjs",external:true}));}}],minify:true});
await build({entryPoints:["node_modules/docx-preview/dist/docx-preview.mjs"],bundle:true,format:"esm",outfile:"public/vendor/word-preview.mjs",minify:true});
await build({entryPoints:["src/sheet-values.mjs"],bundle:true,format:"esm",outfile:"public/vendor/sheet-values.mjs",minify:true});
const formulaLibraries=["fast-formula-parser/LICENSE","bahttext/LICENSE","bessel/LICENSE","chevrotain/LICENSE.txt","regexp-to-ast/LICENSE","jstat/LICENSE"];
const formulaLicenses=await Promise.all(formulaLibraries.map(async path=>path.split("/")[0]+"\n"+await fs.readFile("node_modules/"+path,"utf8")));
await fs.writeFile("public/vendor/LICENSE-sheet-values.txt",formulaLicenses.join("\n\n"));
await fs.copyFile("node_modules/mathml2omml/dist/index.esm.js","public/vendor/mathml2omml.mjs");
await fs.copyFile("node_modules/mathml2omml/LICENSE","public/vendor/LICENSE-mathml2omml.txt");
await build({entryPoints:["src/document-print.mjs"],bundle:true,format:"esm",outfile:"public/vendor/document-print.mjs",minify:true});
await fs.copyFile("node_modules/docx-preview/LICENSE","public/vendor/LICENSE-docx-preview.txt");
await fs.copyFile("node_modules/pdfmake/build/pdfmake.min.js","public/vendor/pdfmake.min.js");
for (const weight of ["Regular","Bold"]) await fs.copyFile("node_modules/@embedpdf/fonts-sc/fonts/NotoSansHans-"+weight+".otf","public/vendor/pdf-"+weight+".otf");
await fs.copyFile("node_modules/@embedpdf/fonts-sc/LICENSE","public/vendor/OFL-NotoSansHans.txt");
const serifRoot="node_modules/@fontsource-variable/noto-serif-sc";
await fs.cp(serifRoot+"/files","public/vendor/slide-serif",{recursive:true});
await fs.copyFile(serifRoot+"/LICENSE","public/vendor/OFL-slide-serif.txt");
const serifCSS=await fs.readFile(serifRoot+"/wght.css","utf8");
const faces=[["Noto Serif SC","Source Han Serif SC"],["SimSun","Songti SC"],["KaiTi","Kaiti SC"]].map(([face,alternate])=>
  serifCSS.replaceAll("Noto Serif SC Variable",face).replaceAll("url(./files/",'local("'+face+'"), local("'+alternate+'"), url(./slide-serif/'));
for(const [face,alternate] of [["Noto Sans SC","Source Han Sans SC"],["Microsoft YaHei","PingFang SC"],["DengXian","Microsoft YaHei"]]){
  for(const [weight,file] of [[400,"Regular"],[700,"Bold"]])faces.push('@font-face{font-family:"'+face+'";font-weight:'+weight+';src:local("'+face+(weight===700?' Bold':'')+'"),local("'+alternate+'"),url(./pdf-'+file+'.otf) format("opentype");font-display:swap}');
}
await fs.writeFile("public/vendor/slide-fonts.css",faces.join("\n"));
await fs.copyFile("node_modules/pdfmake/LICENSE","public/vendor/LICENSE-pdfmake.txt");
await fs.copyFile(
  "node_modules/pdfjs-dist/build/pdf.mjs",
  "public/vendor/pdf.mjs",
);
await fs.copyFile(
  "node_modules/pdfjs-dist/build/pdf.worker.mjs",
  "public/vendor/pdf.worker.mjs",
);
await fs.cp("node_modules/pdfjs-dist/cmaps", "public/vendor/cmaps", {
  recursive: true,
});
await fs.cp(
  "node_modules/pdfjs-dist/standard_fonts",
  "public/vendor/standard_fonts",
  { recursive: true },
);
await fs.cp("node_modules/katex/dist/fonts", "public/fonts", {
  recursive: true,
});
await fs.copyFile("node_modules/katex/dist/katex.min.css", "public/katex.css");
await fs.copyFile("node_modules/@aiden0z/pptx-renderer/dist/aiden0z-pptx-renderer.browser.es.js","public/vendor/pptx-viewer.mjs");
await fs.copyFile("node_modules/@aiden0z/pptx-renderer/LICENSE","public/vendor/LICENSE-pptx-viewer.txt");
await fs.cp("node_modules/@aiden0z/pptx-renderer/licenses","public/vendor/pptx-licenses",{recursive:true});
await fs.copyFile("node_modules/@aiden0z/pptx-renderer/THIRD_PARTY_NOTICES.md","public/vendor/NOTICE-pptx-viewer.md");
await build({entryPoints:["src/pptx-file.mjs"],bundle:true,format:"esm",outfile:"public/vendor/deck-render.mjs",external:["/vendor/*","./word-export.mjs"],minify:true});
console.log("Frontend built.");
