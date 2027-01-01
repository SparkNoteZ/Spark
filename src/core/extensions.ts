// Declarative extension points keep plugin-provided markup out of the DOM.
export const customBlocks = new Map<string, string>();
export const customFences = new Map<string, { title: string; color: string }>();
export const objectFields = new Map<
  string,
  {
    fields: string[];
    actions: { label: string; field: string; value: string }[];
  }
>();
