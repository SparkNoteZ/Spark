// Only use known filenames from local font locations. Never interpolate a path
// or font name supplied by the renderer into TeX.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

function localFontFolders() {
  const home = os.homedir();
  if (process.platform === "win32") {
    return [
      path.join(
        process.env.LOCALAPPDATA || path.join(home, "AppData/Local"),
        "Microsoft/Windows/Fonts",
      ),
      path.join(process.env.SystemRoot || "C:\\Windows", "Fonts"),
    ];
  }
  if (process.platform === "darwin") {
    return [
      path.join(home, "Library/Fonts"),
      "/Library/Fonts",
      "/System/Library/Fonts/Supplemental",
    ];
  }
  return [
    path.join(home, ".local/share/fonts"),
    path.join(home, ".fonts"),
    "/usr/local/share/fonts",
  ];
}

const candidates = {
  "Nazanin.ttf": ["BNazanin.ttf", "B Nazanin.ttf"],
  "NazaninBold.ttf": ["BNaznnBd.ttf", "B Nazanin Bold.ttf", "BNazaninBold.ttf"],
  "Titr.ttf": [
    "BTitrBd.ttf",
    "B Titr Bold.ttf",
    "B Titr Bold_0.ttf",
    "BTitr.ttf",
  ],
};

export async function stagePrintFonts(
  fonts,
  folder,
  locations = localFontFolders(),
) {
  await fs.copyFile(
    path.join(fonts, "Vazirmatn.ttf"),
    path.join(folder, "Vazirmatn.ttf"),
  );
  const available = new Map();
  for (const directory of locations) {
    const entries = await fs
      .readdir(directory, { withFileTypes: true })
      .catch(() => []);
    for (const entry of entries) {
      if (entry.isFile() && !available.has(entry.name.toLowerCase())) {
        available.set(
          entry.name.toLowerCase(),
          path.join(directory, entry.name),
        );
      }
    }
  }
  await Promise.all(
    Object.entries(candidates).map(async ([target, names]) => {
      for (const name of names) {
        const file = available.get(name.toLowerCase());
        if (file) {
          await fs.copyFile(file, path.join(folder, target));
          return;
        }
      }
    }),
  );
}

// The fallback faces ship with Spark. Keep each family independently optional.
const nazanin = String.raw`
\IfFileExists{./Nazanin.ttf}{
  \IfFileExists{./NazaninBold.ttf}{
    \settextfont[Path=./,BoldFont=NazaninBold.ttf,AutoFakeSlant=.16]{Nazanin.ttf}
  }{
    \settextfont[Path=./,AutoFakeBold=1.8,AutoFakeSlant=.16]{Nazanin.ttf}
  }
}{
  \settextfont[Path=./,AutoFakeBold=1.8,AutoFakeSlant=.16]{Vazirmatn.ttf}
}
`;
const vazir = String.raw`\settextfont[Path=./,AutoFakeBold=1.8,AutoFakeSlant=.16]{Vazirmatn.ttf}`;
const titr = String.raw`\IfFileExists{./Titr.ttf}{
  \defpersianfont\SparkHeading[Path=./,BoldFont=Titr.ttf]{Titr.ttf}
}{
  \newcommand{\SparkHeading}{\bfseries}
}
`;
const roman = String.raw`\setlatintextfont[
  BoldFont=lmroman12-bold.otf,
  ItalicFont=lmroman12-italic.otf,
  BoldItalicFont=lmroman10-bolditalic.otf
]{lmroman12-regular.otf}
`;
const sans = String.raw`\setlatintextfont[
  BoldFont=lmsans10-bold.otf,
  ItalicFont=lmsans12-oblique.otf,
  BoldItalicFont=lmsans10-boldoblique.otf
]{lmsans12-regular.otf}`;
const common = String.raw`
\newfontfamily\SparkArticleRoman{lmroman17-regular.otf}
\defpersianfont\SparkSymbols[Path=./]{Vazirmatn.ttf}
\setmonofont[Ligatures=NoCommon]{lmmono12-regular.otf}
`;

// Only fixed templates are selected. Values from presets never enter TeX.
export function printFontSetup(options = {}) {
  return [
    options.persian === "vazir" ? vazir : nazanin,
    options.heading === "body"
      ? String.raw`\newcommand{\SparkHeading}{\bfseries}`
      : titr,
    options.latin === "sans" ? sans : roman,
    common,
  ].join("\n");
}
