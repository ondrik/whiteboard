// Which commit the page was deployed from. This file says "none" here; the Pages workflow
// (.github/workflows/pages.yml) writes the deployed commit into its copy.
//
// Pure, tested headless.

/** @type {{commit: string, date: string} | null} */
export const BUILD = null;

export const REPO_URL = 'https://github.com/whiteboard-app/whiteboard-app.github.io';

/** The label for a build: its short commit and date, and where to see it. */
export function versionLabel(build = BUILD) {
  if (!build || !/^[0-9a-f]{7,40}$/.test(build.commit ?? '')) return { text: 'development version', href: REPO_URL };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(build.date ?? '') ? ` · ${build.date}` : '';
  return { text: `version ${build.commit.slice(0, 7)}${date}`, href: `${REPO_URL}/commit/${build.commit}` };
}
