/** True when a /permissions/check response grants ADMINISTER_PROJECTS on projectId. Anything malformed is false. */
export function hasProjectAdmin(response: unknown, projectId: number): boolean {
  const pps = (response as { projectPermissions?: unknown } | null)?.projectPermissions;
  if (!Array.isArray(pps)) return false;
  return pps.some((pp) => {
    const x = pp as { permission?: unknown; projects?: unknown } | null;
    return x?.permission === "ADMINISTER_PROJECTS" && Array.isArray(x.projects) && x.projects.includes(projectId);
  });
}
