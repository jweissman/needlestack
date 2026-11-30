// TODO: accept a custom separator (WG-10)
export function slugify(text: string): string {
  // TODO: keep unicode letters (WG-1)
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function widgetCount(names: string[]): number {
  return names.filter((name) => name.trim().length > 0).length;
}
