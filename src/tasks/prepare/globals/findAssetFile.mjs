import path from 'path'

import is from '@magic/types'

import { saveImport } from '../../../lib/index.mjs'

/** @import { AssetFileResult } from '../../../types.mjs' */

/**
 * @param {string} dir
 * @returns {Promise<AssetFileResult>}
 */
export const findAssetFile = async dir => {
  try {
    const maybeAssetFile = path.join(dir, 'index.mjs')
    const assets = await saveImport(maybeAssetFile)
    /** @type {AssetFileResult} */
    const modules = {}
    if (!(assets instanceof Error)) {
      Object.entries(assets).forEach(([name, mod]) => {
        if (is.fn(mod)) {
          modules[name] = mod
        } else if (is.objectNative(mod) || is.module(mod)) {
          // module namespace objects (eg `export * as X from './x.mjs'`)
          // are spread into plain objects
          modules[name] = { ...mod }
        }
      })
    }
    return modules
  } catch {
    // we are happy without assetfile
  }
  return {}
}
