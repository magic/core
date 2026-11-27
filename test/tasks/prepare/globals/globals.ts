import type {
  AppObject,
  AssetFileResult,
  BuiltinsResult,
  ConfigDir,
  FoundModules,
  LocalModulesResult,
} from '../../../../src/types.mjs'

import { rm, mkdir } from 'node:fs/promises'
import path from 'path'

import fs from '@magic/fs'
import { is } from '@magic/test'

import { findAssetFile } from '../../../../src/tasks/prepare/globals/findAssetFile.mjs'
import { findBuiltins } from '../../../../src/tasks/prepare/globals/findBuiltins.mjs'
import { findLibraries } from '../../../../src/tasks/prepare/globals/findLibraries.mjs'
import { findLocalModules } from '../../../../src/tasks/prepare/globals/findLocalModules.mjs'
import { findNodeModules } from '../../../../src/tasks/prepare/globals/findNodeModules.mjs'
import { findThemes } from '../../../../src/tasks/prepare/globals/findThemes.mjs'
import { registerModule } from '../../../../src/tasks/prepare/globals/registerModule.mjs'

/**
 * Fixture-specific view of `findNodeModules()` output. The test writes two
 * synthetic `magic-module-*` packages into node_modules, so the keys are known.
 */
type TestNodeModules = FoundModules & {
  CoverageTest?: { View?: unknown; lib?: string }
  Nolib?: { View?: unknown; lib?: string }
}

/** Fixture-specific view of the `findThemes()` output for the mytheme fixture. */
interface MyThemeResult {
  [key: string]: unknown
  Merged?: { View?: unknown; style?: { a?: unknown } }
  AsFn?: { View?: unknown }
  AsObj?: { style?: { a?: unknown } }
  Unrelated?: unknown
}

/** Fixture-specific view of the `findThemes()` output for the nstheme fixture. */
interface NsThemeResult {
  [key: string]: unknown
  NsTheme?: { View?: unknown; style?: { ns?: unknown } }
  NsOnly?: { View?: unknown; style?: { only?: unknown } }
}

const base = path.join(process.cwd(), '.test-globals-tmp')
const nodeModules = path.join(process.cwd(), 'node_modules')

const write = async (p: string, content: string) => {
  await fs.mkdirp(path.dirname(p))
  await fs.writeFile(p, content)
}

/** a ConfigDir fixture with only the relevant keys set */
const dir = (over: Partial<ConfigDir>): ConfigDir => ({
  PAGES: '/p',
  PUBLIC: '/public',
  ASSETS: '/assets',
  MODULES: '/modules',
  STATIC: '/static',
  THEMES: '/themes',
  API: '/api',
  LIB: [],
  ...over,
})

export default {
  beforeAll: async () => {
    await rm(base, { recursive: true, force: true })
    await mkdir(base, { recursive: true })

    // asset file with function, object, module namespace and non-module exports
    await write(path.join(base, 'assets', 'dep.mjs'), `export const View = () => 1\n`)
    await write(
      path.join(base, 'assets', 'index.mjs'),
      `export * as nsExport from './dep.mjs'
export const fnExport = () => 1
export const objExport = { a: 1 }
export const other = 'string'
`,
    )

    // local modules
    await write(path.join(base, 'modules', 'Good.mjs'), `export default () => 1\n`)
    await write(
      path.join(base, 'modules', 'Named.mjs'),
      `export const View = () => 1\nexport const state = { x: 1 }\n`,
    )
    await write(path.join(base, 'modules', 'lowercase.mjs'), `export default () => 1\n`)

    // theme with modules to merge
    await write(
      path.join(base, 'themes', 'mytheme', 'index.mjs'),
      `export const Merged = () => 2
export const AsFn = { View: () => 3 }
export const AsObj = { View: () => 4, style: { a: 1 } }
`,
    )

    // theme with a module namespace export (export * as X)
    await write(
      path.join(base, 'themes', 'nstheme', 'NsTheme.mjs'),
      `export const View = () => 5
export const style = { ns: true }
`,
    )
    await write(
      path.join(base, 'themes', 'nstheme', 'NsOnly.mjs'),
      `export const View = () => 6
export const style = { only: true }
`,
    )
    await write(
      path.join(base, 'themes', 'nstheme', 'index.mjs'),
      `export * as NsTheme from './NsTheme.mjs'
export * as NsOnly from './NsOnly.mjs'
`,
    )

    // libraries
    await write(path.join(base, 'lib', 'localfile.mjs'), `export default () => 1\n`)
    await write(path.join(base, 'libdir', 'index.mjs'), `export default () => 2\n`)
    await write(path.join(base, 'libkeyed.mjs'), `export const libkeyed = () => 3\n`)

    // node module fixtures (cleaned up in the cleanup below)
    await write(
      path.join(nodeModules, 'magic-module-coverage-test', 'package.json'),
      JSON.stringify(
        {
          name: 'magic-module-coverage-test',
          version: '0.0.1',
          type: 'module',
          main: 'src/index.mjs',
        },
        null,
        2,
      ),
    )
    await write(
      path.join(nodeModules, 'magic-module-coverage-test', 'src', 'index.mjs'),
      `export const View = () => 1\n`,
    )
    await write(
      path.join(nodeModules, 'magic-module-coverage-test', 'src', 'lib', 'index.mjs'),
      `export const libFn = () => 1\n`,
    )
    await write(
      path.join(nodeModules, 'magic-module-nolib', 'package.json'),
      JSON.stringify(
        { name: 'magic-module-nolib', version: '0.0.1', type: 'module', main: 'src/index.mjs' },
        null,
        2,
      ),
    )
    await write(
      path.join(nodeModules, 'magic-module-nolib', 'src', 'index.mjs'),
      `export const View = () => 2\n`,
    )

    return async () => {
      await rm(base, { recursive: true, force: true })
      await rm(path.join(nodeModules, 'magic-module-coverage-test'), {
        recursive: true,
        force: true,
      })
      await rm(path.join(nodeModules, 'magic-module-nolib'), { recursive: true, force: true })
    }
  },
  tests: [
    {
      fn: () => {
        const modules: BuiltinsResult = findBuiltins()
        const header = modules.Header
        return (
          // namespace builtins (import * as X) are plain objects with their exports
          Object.prototype.toString.call(modules.Header) === '[object Object]' &&
          is.fn(header?.View) &&
          // function and plain object builtins keep their shape
          is.fn(modules.Link) &&
          is.fn(modules.Page?.View) &&
          is.fn(modules.component)
        )
      },
      expect: true,
      info: 'findBuiltins spreads module namespace builtins into plain objects',
    },
    {
      fn: async () => {
        const modules: AssetFileResult = await findAssetFile(path.join(base, 'assets'))
        const objExport = modules.objExport
        const nsExport = modules.nsExport
        return (
          is.fn(modules.fnExport) &&
          objExport?.a === 1 &&
          is.fn(nsExport?.View) &&
          modules.other === undefined
        )
      },
      expect: true,
      info: 'findAssetFile imports function, object and module namespace exports from the asset file',
    },
    {
      fn: async () => {
        await mkdir(path.join(base, 'empty-assets'), { recursive: true })
        const modules: AssetFileResult = await findAssetFile(path.join(base, 'empty-assets'))
        return Object.keys(modules).length === 0
      },
      expect: true,
      info: 'findAssetFile returns an empty object without an asset file',
    },
    {
      fn: async () => {
        const modules: LocalModulesResult = await findLocalModules(path.join(base, 'modules'))
        return (
          is.fn(modules.Good) &&
          modules.Named?.View !== undefined &&
          modules.lowercase === undefined
        )
      },
      expect: true,
      info: 'findLocalModules imports local modules and skips lowercase files',
    },
    {
      fn: async () => {
        const modules: TestNodeModules = await findNodeModules()
        const withLib = modules.CoverageTest
        const withoutLib = modules.Nolib
        return (
          withLib !== undefined &&
          is.fn(withLib.View) &&
          typeof withLib.lib === 'string' &&
          withoutLib !== undefined &&
          withoutLib.lib === undefined
        )
      },
      expect: true,
      info: 'findNodeModules finds magic-module packages with and without a lib file',
    },
    {
      fn: async () => {
        const modules = {
          Merged: { View: () => 1, style: { a: 1 } },
          AsFn: () => 1,
          AsObj: { View: () => 2 },
          Unrelated: () => 0,
        }
        const result: MyThemeResult | undefined = await findThemes(modules, {
          DIR: dir({ THEMES: path.join(base, 'themes') }),
          NODE_MODULES: nodeModules,
          THEME: 'mytheme',
        })
        const merged = result?.Merged
        const asFn = result?.AsFn
        const asObj = result?.AsObj
        return (
          is.fn(merged?.View) &&
          merged?.View !== modules.Merged.View &&
          merged?.style?.a === 1 &&
          asFn?.View !== undefined &&
          asObj?.style?.a === 1 &&
          result?.Unrelated === undefined
        )
      },
      expect: true,
      info: 'findThemes merges theme modules into existing modules',
    },
    {
      fn: async () => {
        const modules = {
          NsTheme: { View: () => 1, style: { a: 1 } },
        }
        const result: NsThemeResult | undefined = await findThemes(modules, {
          DIR: dir({ THEMES: path.join(base, 'themes') }),
          NODE_MODULES: nodeModules,
          THEME: 'nstheme',
        })
        const nsTheme = result?.NsTheme
        const nsOnly = result?.NsOnly
        return (
          Object.prototype.toString.call(nsTheme) === '[object Object]' &&
          is.fn(nsTheme?.View) &&
          nsTheme?.View !== modules.NsTheme.View &&
          nsTheme?.style?.ns === true &&
          Object.prototype.toString.call(nsOnly) === '[object Object]' &&
          is.fn(nsOnly?.View) &&
          nsOnly?.style?.only === true
        )
      },
      expect: true,
      info: 'findThemes spreads module namespace theme exports into plain objects',
    },
    {
      fn: async () => {
        // no THEME returns undefined
        const result = await findThemes(
          {},
          {
            DIR: dir({ THEMES: path.join(base, 'themes') }),
            NODE_MODULES: nodeModules,
          },
        )
        // an empty theme array returns an empty object
        const empty = await findThemes(
          {},
          {
            DIR: dir({ THEMES: path.join(base, 'themes') }),
            NODE_MODULES: nodeModules,
            THEME: [],
          },
        )
        return result === undefined && empty !== undefined && Object.keys(empty).length === 0
      },
      expect: true,
      info: 'findThemes returns undefined without a theme and an empty object for an empty array',
    },
    {
      fn: async () => {
        const app = {
          lib: {
            localfn: () => 1,
            localindex: path.join(base, 'libdir'),
            libkeyed: path.join(base, 'libkeyed.mjs'),
            keyedobj: { keyedobj: () => 4 },
          },
        }
        const libs = await findLibraries(
          app as unknown as AppObject,
          {},
          { DIR: dir({ LIB: [path.join(base, 'lib')] }) },
        )
        const byKey = Object.fromEntries(libs.map(({ key, lib }) => [key, lib]))
        return (
          is.fn(byKey.localfn) &&
          is.fn(byKey.localindex) &&
          is.fn(byKey.libkeyed) &&
          is.fn(byKey.keyedobj) &&
          is.fn(byKey.localfile)
        )
      },
      expect: true,
      info: 'findLibraries resolves function, dir, named export and object libraries',
    },
    {
      fn: () => {
        const name = 'REGMOD_' + Math.random().toString(36).slice(2)
        // a module namespace that contains a property with its own name
        const mod = { [name]: () => 2 }
        registerModule([name, mod])
        const gt = globalThis as unknown as Record<string, unknown>
        const ok = is.fn(gt[name]) && gt[name]() === 2
        delete gt[name]
        return ok
      },
      expect: true,
      info: 'registerModule registers a module property with the module name',
    },
    {
      fn: () => {
        const name = 'REGMOD2_' + Math.random().toString(36).slice(2)
        // sub modules with a View object get registered onto the module
        const mod = { View: () => 1, Sub: { View: () => 2 } }
        registerModule([name, mod])
        const gt = globalThis as unknown as Record<string, unknown>
        const modValue = gt[name] as { Sub?: { View?: unknown } } | undefined
        const ok = is.fn(gt[name]) && is.fn(modValue?.Sub?.View)
        delete gt[name]
        return ok
      },
      expect: true,
      info: 'registerModule registers submodule views onto the module',
    },
  ],
}
