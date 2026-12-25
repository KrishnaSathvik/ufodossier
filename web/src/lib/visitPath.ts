/** The pages opened since this tab last loaded the site, oldest first. */
const visited: string[] = [];

export function recordVisit(pathname: string): void {
  if (visited.at(-2) === pathname) visited.pop();
  else if (visited.at(-1) !== pathname) visited.push(pathname);
}

/** True when the page before this one was on this site, so "Back" can return to it. */
export function cameFromThisSite(): boolean {
  if (visited.length > 1) return true;
  try {
    return new URL(document.referrer).origin === window.location.origin;
  } catch {
    return false;
  }
}
