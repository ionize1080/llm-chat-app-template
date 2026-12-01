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
  plugins:[{name:"lazy-word-export",setup(bundle){
    bundle.onResolve({filter:/^\.\/word-export\.mjs$/},()=>({path:"/vendor/word-export.mjs",external:true}));
  }}],
});
await build({entryPoints:["src/word-export.mjs"],bundle:true,format:"esm",outfile:"public/vendor/word-export.mjs",minify:true});
await build({entryPoints:["node_modules/docx-preview/dist/docx-preview.mjs"],bundle:true,format:"esm",outfile:"public/vendor/word-preview.mjs",minify:true});
await fs.copyFile("node_modules/docx-preview/LICENSE","public/vendor/LICENSE-docx-preview.txt");
await fs.copyFile("node_modules/pdfmake/build/pdfmake.min.js","public/vendor/pdfmake.min.js");
for (const weight of ["Regular","Bold"]) await fs.copyFile("node_modules/@embedpdf/fonts-sc/fonts/NotoSansHans-"+weight+".otf","public/vendor/pdf-"+weight+".otf");
await fs.copyFile("node_modules/@embedpdf/fonts-sc/LICENSE","public/vendor/OFL-NotoSansHans.txt");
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
console.log("Frontend built.");
