export interface ParentEdge {
  parentId: string;
  childId: string;
}

export function wouldCreateAncestorCycle(
  edges: readonly ParentEdge[],
  parentId: string,
  childId: string,
) {
  if (parentId === childId) return true;

  const childrenByParent = new Map<string, string[]>();
  for (const edge of edges) {
    const children = childrenByParent.get(edge.parentId) ?? [];
    children.push(edge.childId);
    childrenByParent.set(edge.parentId, children);
  }

  const pending = [childId];
  const visited = new Set<string>();
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current || visited.has(current)) continue;
    if (current === parentId) return true;
    visited.add(current);
    pending.push(...(childrenByParent.get(current) ?? []));
  }
  return false;
}
