// SVG uses local paths so exported documents need no network fonts.
import { mathjax } from "mathjax-full/js/mathjax.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import { SVG } from "mathjax-full/js/output/svg.js";
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";
import { AllPackages } from "mathjax-full/js/input/tex/AllPackages.js";
import { SerializedMmlVisitor } from "mathjax-full/js/core/MmlTree/SerializedMmlVisitor.js";
const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const engine = mathjax.document("", {
  InputJax: new TeX({
    packages: AllPackages.filter(
      (name) => !["require", "autoload", "html"].includes(name),
    ),
  }),
  OutputJax: new SVG({ fontCache: "none" }),
});
export function formula(input: string, display = true) {
  return adaptor.outerHTML(engine.convert(input, { display }) as any);
}
export function mathml(input: string) {
  return new SerializedMmlVisitor().visitTree(
    engine.convert(input, { end: 20 }) as any,
  );
}
