import fs from "node:fs";
import { defineConfig } from "vite";
import { createRequire } from "node:module";
// Supply MathJax's build constant so its Node fallback never calls eval in Chromium.
const require = createRequire(import.meta.url);
export default defineConfig({
  define: {
    PACKAGE_VERSION: JSON.stringify(
      require("mathjax-full/package.json").version,
    ),
  },
  plugins:[{
    name:"offline-pdf-fonts",
    generateBundle(){
      for(const folder of ["cmaps","standard_fonts"]){
        const directory="node_modules/pdfjs-dist/"+folder;
        for(const name of fs.readdirSync(directory)){
          this.emitFile({type:"asset",fileName:"pdfjs/"+folder+"/"+name,source:fs.readFileSync(directory+"/"+name)});
        }
      }
    }
  }],
  build: { reportCompressedSize: false },
});
