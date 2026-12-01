export function getThemeLocations({
  dirName,
  themeName,
  DIR,
  NODE_MODULES,
}: {
  dirName: string
  themeName: string
  DIR: import('../types.mjs').ConfigDir
  NODE_MODULES: string
}): string[]
