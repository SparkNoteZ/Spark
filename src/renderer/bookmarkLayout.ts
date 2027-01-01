// The existing marks array remains authoritative for bookmark membership and order.
export const fileDragType = "application/x-spark-vault-path";

export type BookmarkLayout = {
  groups: { id: string; label: string; parent?: string }[];
  items: { mark: string; group?: string; label?: string }[];
};

export function moveBookmarkGroup(
  groups: BookmarkLayout["groups"],
  id: string,
  parent?: string,
) {
  const moving = groups.find((group) => group.id === id);
  if (!moving || moving.parent === parent) {
    return groups;
  }
  const seen = new Set([id]);
  for (let target = parent; target;) {
    if (seen.has(target)) {
      return groups;
    }
    seen.add(target);
    const group = groups.find((item) => item.id === target);
    if (!group) {
      return groups;
    }
    target = group.parent;
  }
  return [...groups.filter((group) => group !== moving), { ...moving, parent }];
}
