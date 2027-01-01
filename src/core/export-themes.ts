// Built-in document templates are shared by the panel, preferences and writers.
export const exportThemes = {
  Standard: {
    name: "استاندارد",
    font: "Arial, sans-serif",
    size: 15,
    lineHeight: 1.65,
    ink: "#242639",
    accent: "#51479a",
    margins: [18, 18, 18, 18],
  },
  Academic: {
    name: "دانشگاهی",
    font: "Georgia, serif",
    size: 16,
    lineHeight: 1.85,
    ink: "#27252b",
    accent: "#743c47",
    margins: [25, 25, 25, 25],
  },
  Minimal: {
    name: "مینیمال",
    font: "Arial, sans-serif",
    size: 14,
    lineHeight: 1.55,
    ink: "#252525",
    accent: "#343434",
    margins: [22, 24, 22, 24],
  },
  Technical: {
    name: "فنی",
    font: "monospace",
    size: 14,
    lineHeight: 1.6,
    ink: "#203a4d",
    accent: "#196681",
    margins: [16, 17, 16, 17],
  },
  Persian: {
    name: "فارسی",
    font: "Vazirmatn, Tahoma, sans-serif",
    size: 17,
    lineHeight: 1.95,
    ink: "#242634",
    accent: "#225e58",
    margins: [20, 22, 20, 22],
  },
  Handout: {
    name: "جزوه",
    font: "Arial, sans-serif",
    size: 15,
    lineHeight: 1.75,
    ink: "#29352c",
    accent: "#34704b",
    margins: [20, 37, 20, 18],
  },
  Report: {
    name: "گزارش",
    font: "Arial, sans-serif",
    size: 15,
    lineHeight: 1.6,
    ink: "#222b3d",
    accent: "#30549c",
    margins: [20, 20, 20, 20],
  },
};
export type ExportTheme = keyof typeof exportThemes;
export const paperSizes = {
  A4: [210, 297],
  A3: [297, 420],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6],
};
export type PaperSize = keyof typeof paperSizes;

export function defaultExportOptions(themeName: unknown, paperName: unknown) {
  const theme = Object.hasOwn(exportThemes, String(themeName))
    ? (themeName as ExportTheme)
    : "Standard";
  const paper = Object.hasOwn(paperSizes, String(paperName))
    ? (paperName as PaperSize)
    : "A4";
  const [top, right, bottom, left] = exportThemes[theme].margins;
  return {
    theme,
    paper,
    top,
    right,
    bottom,
    left,
    landscape: false,
    font: "",
    pdfLatin: "roman",
    pdfPersian: "nazanin",
    pdfHeading: "titr",
    pdfTitle: "classic",
    size: 0,
    height: 0,
    color: "",
    background: "#ffffff",
    header: "",
    footer: "",
    pages: true,
    title: false,
    contents: false,
    code: "monospace",
  };
}
export type ExportOptions = ReturnType<typeof defaultExportOptions>;

export function exportOptions(
  saved: Partial<ExportOptions> = {},
): ExportOptions {
  const defaults = defaultExportOptions(saved.theme, saved.paper);
  const options = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof ExportOptions)[]) {
    const value = saved[key];
    if (
      key !== "theme" &&
      key !== "paper" &&
      typeof value === typeof defaults[key]
    ) {
      Object.assign(options, { [key]: value });
    }
  }
  return options;
}

export function documentStyle(options: ExportOptions) {
  const theme = exportThemes[options.theme];
  const [portraitWidth, portraitHeight] = paperSizes[options.paper];
  const width = options.landscape ? portraitHeight : portraitWidth;
  const height = options.landscape ? portraitWidth : portraitHeight;
  const color = options.color || theme.ink;
  return {
    width,
    height,
    font: options.font || theme.font,
    size: options.size || theme.size,
    lineHeight: options.height || theme.lineHeight,
    color,
    accent: theme.accent,
  };
}
