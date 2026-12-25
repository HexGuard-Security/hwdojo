/**
 * Which version of a policy is in effect on a day, given versions newest first. A version dated
 * later is published early, so people can read a change during its notice period. Pages are built
 * per Release, so a version takes over in the first Release on or after its date.
 */
export function policyVersions<T extends { effective: string }>(versions: T[], today = new Date().toISOString().slice(0, 10)) {
  const upcoming = versions.filter((v) => v.effective > today);
  const [current = null, ...earlier] = versions.filter((v) => v.effective <= today);
  return { upcoming, current, earlier };
}
