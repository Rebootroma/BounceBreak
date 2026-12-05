/**
 * True when a /permissions/check response grants every permission in `required` on projectId.
 * Anything malformed, or an empty `required`, is false (fail closed).
 */
export function hasProjectPermissions(response: unknown, projectId: number, required: readonly string[]): boolean {
  if (required.length === 0) return false;
  const pps = (response as { projectPermissions?: unknown } | null)?.projectPermissions;
  if (!Array.isArray(pps)) return false;
  const granted = new Set<string>();
  for (const pp of pps) {
    const x = pp as { permission?: unknown; projects?: unknown } | null;
    if (typeof x?.permission === "string" && Array.isArray(x.projects) && x.projects.includes(projectId)) granted.add(x.permission);
  }
  return required.every((p) => granted.has(p));
}

/** True when a /permissions/check response grants ADMINISTER_PROJECTS on projectId. Anything malformed is false. */
export const hasProjectAdmin = (response: unknown, projectId: number): boolean =>
  hasProjectPermissions(response, projectId, ["ADMINISTER_PROJECTS"]);

/**
 * Issue IDs that a /permissions/check response grants every permission in `required` on (from projectPermissions[].issues).
 * Anything malformed, or an empty `required`, gives an empty set (fail closed).
 */
export function grantedIssueIds(response: unknown, required: readonly string[]): Set<number> {
  const out = new Set<number>();
  if (required.length === 0) return out;
  const pps = (response as { projectPermissions?: unknown } | null)?.projectPermissions;
  if (!Array.isArray(pps)) return out;
  const byPermission = new Map<string, Set<number>>();
  for (const pp of pps) {
    const x = pp as { permission?: unknown; issues?: unknown } | null;
    if (typeof x?.permission !== "string" || !Array.isArray(x.issues)) continue;
    const ids = byPermission.get(x.permission) ?? new Set<number>();
    for (const id of x.issues) if (typeof id === "number" && Number.isFinite(id)) ids.add(id);
    byPermission.set(x.permission, ids);
  }
  const [first, ...rest] = required.map((p) => byPermission.get(p) ?? new Set<number>());
  for (const id of first) if (rest.every((s) => s.has(id))) out.add(id);
  return out;
}
