export function prepareGlobals(
  app: AppObject,
  config: Config,
): Promise<{
  modules: Record<string, unknown>
  libs: LibraryEntry[]
}>
import type { AppObject } from '../../../types.mjs'
import type { Config } from '../../../types.mjs'
import type { LibraryEntry } from '../../../types.mjs'
