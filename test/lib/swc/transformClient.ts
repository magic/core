import type { Module, ParseOptions, Program } from '@swc/core'
import type { AppObject, Config, SwcNode } from '../../../src/types.mjs'

import { is } from '@magic/test'

import swc from '@swc/core'
import { transformClient } from '../../../src/lib/swc/index.mjs'
import { resolveDependencies } from '../../../src/lib/swc/resolveDependencies.mjs'
import { visit, used } from '../../../src/lib/swc/visit.mjs'

// visit.mjs keeps a module level `used` object -
// serialize the tests that mutate it
let chain: Promise<unknown> = Promise.resolve()
const lock = (fn: () => Promise<unknown>) => {
  const run = chain.then(fn, fn)
  chain = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

const makeApp = (over?: Record<string, unknown>) =>
  ({
    modules: { Foo: {}, Bar: {} },
    lib: { 'my-lib': () => 1 },
    links: [],
    ...over,
  }) as unknown as AppObject

const makeConfig = (over?: Record<string, unknown>) =>
  ({
    WEB_ROOT: '/core/',
    CLIENT_LIB_NAME: 'magic',
    IS_PROD: false,
    ...over,
  }) as unknown as Config

/** structural view of the swc nodes the visit tests read */
type SwcValue = { value: string; type?: string }
type SwcStmt = {
  expression: { arguments: { expression: { properties: { value: SwcValue }[] } }[] }
}

const CODE = `
const Foo = () => h('div')
const Bar = () => h('div')
const __MAGIC__ = () => {
  const initialState = { url: '/' }
  const actions = { go: () => {} }
  const unusedLocal = 1
  const keepCore = h
  console.log('dev only')
  Foo(initialState)
  source({ href: '/a/' })
  img({ src: '/logo.png', alt: 'x' })
  source({ src: someVar })
  CHECK_PROPS('Foo', initialState)
  return initialState
}
__MAGIC__()
`

/**
 * @param {string} code
 * @param {Record<string, string>} [moduleNames]
 * @param {Record<string, unknown>} [app]
 * @returns {Promise<{ ast: any, app: Record<string, unknown>, config: Record<string, unknown> }>}
 */
const parseAndVisit = async (
  code: string,
  moduleNames: string[] = ['Foo', 'Bar'],
  app: AppObject = makeApp(),
) => {
  used.modules = new Set()
  used.moduleNames = new Set(moduleNames)
  const ast = await swc.parse(code, {
    syntax: 'typescript',
    jsx: true,
    isModule: true,
    target: 'es2017',
  } as unknown as ParseOptions)
  const config = makeConfig()
  ast.body = ast.body.map(item =>
    visit({
      par: item as unknown as SwcNode,
      parent: item as unknown as SwcNode,
      app,
      config,
    }),
  ) as unknown as Module['body']
  return { ast, app, config }
}

export default {
  transformClient: [
    {
      fn: async () =>
        lock(async () => {
          const result = await transformClient(undefined, makeApp(), makeConfig())
          return result === 'const __MAGIC__ = () => {};\n__MAGIC__();\n'
        }),
      expect: true,
      info: 'transformClient returns a minimal client for non-string code',
    },
    {
      fn: async () =>
        lock(async () => {
          const app = makeApp()
          const result = await transformClient(CODE, app, makeConfig())
          return (
            is.str(result) &&
            result.includes('Foo') &&
            !result.includes('unusedLocal') &&
            !result.includes('CHECK_PROPS')
          )
        }),
      expect: true,
      info: 'transformClient removes dead code and CHECK_PROPS calls',
    },
    {
      fn: async () =>
        lock(async () => {
          const app = makeApp()
          await transformClient(CODE, app, makeConfig())
          // Bar is never used, Foo is
          return Object.keys(app.modules ?? {}).join(',') === 'Foo'
        }),
      expect: true,
      info: 'transformClient filters unused modules from app.modules',
    },
    {
      fn: async () =>
        lock(async () => {
          const app = makeApp()
          const result = await transformClient(CODE, app, makeConfig())
          return result.includes('/core/a') && result.includes('/core/logo.pn')
        }),
      expect: true,
      info: 'transformClient rewrites source and img urls to web root',
    },
    {
      fn: async () =>
        lock(async () => {
          const app = makeApp()
          const dev = await transformClient(CODE, app, makeConfig({ IS_PROD: false }))
          const prod = await transformClient(CODE, makeApp(), makeConfig({ IS_PROD: true }))
          return dev.includes('dev only') && !prod.includes('dev only')
        }),
      expect: true,
      info: 'transformClient drops console in production only',
    },
    {
      fn: async () =>
        lock(async () => {
          const app = makeApp()
          const code = `
const __MAGIC__ = () => {
  const x = 1
  return x
}
__MAGIC__()
`
          const result = await transformClient(code, app, makeConfig())
          return is.str(result) && result.length > 0
        }),
      expect: true,
      info: 'transformClient handles simple __MAGIC__ code',
    },
    {
      fn: async () =>
        lock(async () => {
          // GitBadges regression: module views (uppercase names) take their
          // first argument as props; tag names and `h` get children normalized
          const app = makeApp({ modules: { GitBadges: {}, div: {}, text: {} } })
          const code = `
const __MAGIC__ = () => {
  GitBadges('@magic/core')
  div('text')
  h('div', 'x')
  return 0
}
__MAGIC__()
`
          const result = await transformClient(code, app, makeConfig())
          const ast = (await swc.parse(result, {
            syntax: 'ecmascript',
            isModule: false,
          } as unknown as ParseOptions)) as unknown as Record<string, unknown>
          const calls: { callee?: { type?: string; value?: string }; arguments: unknown[] }[] = []
          const walk = (node: unknown): void => {
            if (!is.obj(node)) {
              return
            }
            const n = node as Record<string, unknown>
            if (n.type === 'CallExpression') {
              calls.push(n as never)
            }
            for (const key of Object.keys(n)) {
              if (key !== 'span') {
                walk(n[key])
              }
            }
          }
          walk(ast)
          const byCallee = (name: string) =>
            calls.find(c => c.callee?.type === 'Identifier' && c.callee.value === name)
          const argType = (call: { arguments: unknown[] }, i: number) =>
            (call.arguments[i] as { expression?: { type?: string } } | undefined)?.expression?.type
          const gb = byCallee('GitBadges')
          const div = byCallee('div')
          const h = byCallee('h')
          return Boolean(
            gb &&
            gb.arguments.length === 1 &&
            argType(gb, 0) === 'StringLiteral' &&
            div &&
            div.arguments.length === 2 &&
            argType(div, 0) === 'ObjectExpression' &&
            argType(div, 1) === 'StringLiteral' &&
            h &&
            h.arguments.length === 3 &&
            argType(h, 1) === 'ObjectExpression' &&
            argType(h, 2) === 'StringLiteral',
          )
        }),
      expect: true,
      info: 'transformClient keeps module first arg as props, normalizes tag and h children',
    },
    {
      fn: async () =>
        lock(async () => {
          // an arrow __MAGIC__ gets dead-code filtered: the unused module
          // declaration is removed from the output
          const code = `
const __MAGIC__ = () => {
  const Bar = console.log('bar-decl')
  return 0
}
__MAGIC__()
`
          const result = await transformClient(code, makeApp(), makeConfig())
          return is.str(result) && !result.includes('bar-decl')
        }),
      expect: true,
      info: 'transformClient removes unused module declarations from an arrow __MAGIC__',
    },
    {
      fn: async () =>
        lock(async () => {
          // a function-expression __MAGIC__ is not dead-code filtered, so the
          // side-effecting declaration survives minification
          const code = `
const __MAGIC__ = function () {
  const Bar = console.log('bar-decl')
  return 0
}
__MAGIC__()
`
          const result = await transformClient(code, makeApp(), makeConfig())
          return is.str(result) && result.includes('bar-decl')
        }),
      expect: true,
      info: 'transformClient skips dead-code filtering for a non-arrow __MAGIC__',
    },
    {
      fn: async () =>
        lock(async () => {
          // a destructuring declarator in __MAGIC__ is not provably removable,
          // so it survives; the unused module declaration is still dropped
          const code = `
const __MAGIC__ = () => {
  const { a } = source({ href: '/keep/' })
  const Bar = console.log('bar-decl')
  return a
}
__MAGIC__()
`
          const result = await transformClient(code, makeApp(), makeConfig())
          return is.str(result) && result.includes('/core/keep') && !result.includes('bar-decl')
        }),
      expect: true,
      info: 'transformClient keeps destructuring declarators in __MAGIC__',
    },
    {
      fn: async () =>
        lock(async () => {
          // a used module declaration in __MAGIC__ is kept
          const code = `
const __MAGIC__ = () => {
  const Foo = console.log('foo-decl')
  Foo()
  return 0
}
__MAGIC__()
`
          const result = await transformClient(code, makeApp(), makeConfig())
          return is.str(result) && result.includes('foo-decl')
        }),
      expect: true,
      info: 'transformClient keeps used module declarations in __MAGIC__',
    },
    {
      fn: async () =>
        lock(async () => {
          // an app without a `modules` key falls back to an empty set
          const app = { lib: { img: () => '' }, links: [] } as unknown as AppObject
          const result = await transformClient('globalThis.__mod_test = 1', app, makeConfig())
          return is.str(result) && result.includes('__mod_test')
        }),
      expect: true,
      info: 'transformClient handles an app without a modules key',
    },
    {
      fn: async () =>
        lock(async () => {
          // a variable name starting with neither a lowercase nor an
          // uppercase letter takes the final keep path
          const code = `
const __MAGIC__ = () => {
  const _keep = 42
  return _keep
}
__MAGIC__()
`
          const result = await transformClient(code, makeApp(), makeConfig())
          return is.str(result) && result.includes('42')
        }),
      expect: true,
      info: 'transformClient keeps underscore-prefixed declarations in __MAGIC__',
    },
    {
      fn: async () =>
        lock(async () => {
          // locals referenced across statements must survive, even when
          // the reference lives in another declaration's initializer
          const code = `
const __MAGIC__ = () => {
  const state = 42
  const view = state
  return view
}
__MAGIC__()
`
          const result = await transformClient(code, makeApp(), makeConfig())
          return is.str(result) && result.includes('42')
        }),
      expect: true,
      info: 'transformClient keeps locals referenced across statements in __MAGIC__',
    },

    {
      fn: async () =>
        lock(async () => {
          // empty and whitespace-only code produces an empty client
          const empty = await transformClient('', makeApp(), makeConfig())
          const ws = await transformClient('   \n\t  ', makeApp(), makeConfig())
          return is.str(empty) && empty === '' && is.str(ws) && ws === ''
        }),
      expect: true,
      info: 'transformClient handles empty and whitespace-only code',
    },
  ],
  visit: [
    {
      fn: async () =>
        lock(async () => {
          const { ast } = await parseAndVisit(
            `
const Foo = () => 1
const a = 1
const arr = [1, 2]
const obj = { href: '/a/', to: '#h' }
const [x, ...rest] = arr
const { p = 1 } = obj
Foo()
const arrow = (y) => {
  if (a > 1) {
    return a
  } else {
    return 0
  }
}
const fexpr = function (z) {
  for (let i = 0; i < 10; i++) {
    break
  }
  for (const k in obj) {
    continue
  }
  for (const v of arr) {
    console.log(v)
  }
  while (a) {
    a = 0
  }
  try {
    a += 1
    a++
  } catch (err) {
    a = 2
  }
  const s = \`t \${a} e\`
  const spread = [...rest]
  const cond = a ? 1 : 2
  const un = !a
  const bin = a + 1
  const neu = new Error('x')
  const opt = obj?.href
  const computed = obj['href']
  return { s, spread, cond, un, bin, neu, opt, computed }
}
import { something } from 'mod'
export { a }
`,
          )
          // capture the tracking state before further awaits: other test
          // groups run in parallel and must not be able to reset `used`
          // between this read and the assertion
          const hasFoo = used.modules.has('Foo')
          const { code: printed } = await swc.print(ast as Program, {
            filename: 'x.js',
            isModule: true,
          })
          return hasFoo && printed.includes('function')
        }),
      expect: true,
      info: 'visit traverses a wide range of node types and tracks module calls',
    },
    {
      fn: async () =>
        lock(async () => {
          const { ast, app, config } = await parseAndVisit('CHECK_PROPS("Foo", {})', [])
          const result = visit({
            par: ast.body as unknown as SwcNode[],
            parent: ast.body[0] as unknown as SwcNode,
            app,
            config,
          })
          // the ExpressionStatement is replaced by an EmptyStatement
          return result?.type === 'EmptyStatement'
        }),
      expect: true,
      info: 'visit replaces CHECK_PROPS expression statements with empty statements',
    },
    {
      fn: async () =>
        lock(async () => {
          const { ast } = await parseAndVisit('source({ href: "/local/" })', [])
          const stmt = ast.body[0] as unknown as SwcStmt
          const prop = stmt.expression.arguments[0].expression.properties[0]
          return prop.value.value === '/core/local'
        }),
      expect: true,
      info: 'visit rewrites source href urls to the web root',
    },
    {
      fn: async () =>
        lock(async () => {
          const { ast } = await parseAndVisit('source({ href: externalUrl })', [])
          const stmt = ast.body[0] as unknown as SwcStmt
          const prop = stmt.expression.arguments[0].expression.properties[0]
          // identifiers are left untouched
          return prop.value.type === 'Identifier'
        }),
      expect: true,
      info: 'visit leaves identifier urls untouched',
    },
    {
      fn: async () =>
        lock(async () => {
          const { ast } = await parseAndVisit('source({ href: `template` })', [])
          const stmt = ast.body[0] as unknown as SwcStmt
          const prop = stmt.expression.arguments[0].expression.properties[0]
          // template literals are left untouched
          return prop.value.type === 'TemplateLiteral'
        }),
      expect: true,
      info: 'visit leaves template literal urls untouched',
    },
    {
      fn: async () =>
        lock(async () => {
          const { ast } = await parseAndVisit('source({ href: "https://example.com/x" })', [])
          const stmt = ast.body[0] as unknown as SwcStmt
          const prop = stmt.expression.arguments[0].expression.properties[0]
          // external urls are not rewritten
          return prop.value.value === 'https://example.com/x'
        }),
      expect: true,
      info: 'visit leaves external urls untouched',
    },
    {
      fn: async () =>
        lock(async () => {
          await parseAndVisit('const o = { to: Bar }')
          return used.modules.has('Bar')
        }),
      expect: true,
      info: 'visit tracks module identifiers used as object values',
    },
    {
      fn: () => visit({ par: undefined, parent: undefined, app: makeApp(), config: makeConfig() }),
      expect: undefined,
      info: 'visit returns undefined for undefined parents',
    },
    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set(['Foo'])
          // paramless arrow function whose body carries a callee
          const arrow = {
            type: 'ArrowFunctionExpression',
            body: { callee: { type: 'Identifier', value: 'Foo' } },
          }
          const result = visit({
            par: arrow,
            parent: arrow,
            app: makeApp(),
            config: makeConfig(),
          }) as SwcNode
          return (
            result.type === 'ArrowFunctionExpression' &&
            (result.body as { callee?: unknown }).callee !== undefined
          )
        }),
      expect: true,
      info: 'visit handles a paramless arrow with a callee body',
    },
    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set(['Foo'])
          const stmt = {
            type: 'ExpressionStatement',
            expression: {
              type: 'CallExpression',
              callee: { type: 'Identifier', value: 'Foo' },
              arguments: [],
            },
          }
          const arrow = { type: 'ArrowFunctionExpression', body: { stmts: [stmt] } }
          const result = visit({
            par: arrow,
            parent: arrow,
            app: makeApp(),
            config: makeConfig(),
          }) as SwcNode
          return (
            result.type === 'ArrowFunctionExpression' &&
            ((result.body as { stmts?: unknown[] }).stmts?.length ?? 0) === 1
          )
        }),
      expect: true,
      info: 'visit handles a paramless arrow with a stmts body',
    },
    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set(['Foo'])
          // body with neither callee nor stmts hits the warn branch
          const arrow = { type: 'ArrowFunctionExpression', body: {} }
          const result = visit({ par: arrow, parent: arrow, app: makeApp(), config: makeConfig() })
          return result === arrow
        }),
      expect: true,
      info: 'visit warns on a paramless arrow with an empty body',
    },
    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set(['Foo'])
          // a null hole in the argument list is skipped
          const arg = {
            spread: null,
            expression: { type: 'StringLiteral', value: 'x', raw: "'x'" },
          }
          const call = {
            type: 'CallExpression',
            callee: { type: 'Identifier', value: 'Foo' },
            arguments: [null, arg],
          }
          visit({
            par: call as unknown as SwcNode,
            parent: call as unknown as SwcNode,
            app: makeApp(),
            config: makeConfig(),
          })
          return (
            (call.arguments as unknown[])[0] === null && (call.arguments as unknown[])[1] === arg
          )
        }),
      expect: true,
      info: 'visit skips null argument holes',
    },
    {
      fn: async () =>
        lock(async () => {
          const { ast } = await parseAndVisit('const a = [1, , 2]', [])
          const decl = (
            ast.body[0] as unknown as { declarations: { init: { elements: unknown[] } }[] }
          ).declarations[0]
          return (
            decl.init.elements[1] === null &&
            (decl.init.elements[0] as { expression: unknown }).expression !== undefined
          )
        }),
      expect: true,
      info: 'visit skips null elements in array holes',
    },
    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set(['Foo'])
          const quasi = { raw: 'a', cooked: 'a', tail: true }
          const tl = {
            type: 'TemplateLiteral',
            quasis: [null, quasi],
            expressions: [{ type: 'Identifier', value: 'x' }],
          }
          visit({
            par: tl as unknown as SwcNode,
            parent: tl as unknown as SwcNode,
            app: makeApp(),
            config: makeConfig(),
          })
          return (
            (tl.quasis as unknown[])[0] === null &&
            (tl.quasis as { cooked: string }[])[1].cooked === 'a'
          )
        }),
      expect: true,
      info: 'visit skips null quasis in template literals',
    },
    {
      fn: async () =>
        lock(async () => {
          const { ast } = await parseAndVisit('const { p: q = 1 } = obj', [])
          const prop = (
            ast.body[0] as unknown as { declarations: { id: { properties: { type: string }[] } }[] }
          ).declarations[0].id.properties[0]
          return prop.type === 'KeyValuePatternProperty'
        }),
      expect: true,
      info: 'visit traverses renamed object pattern properties',
    },
    {
      fn: async () =>
        lock(async () => {
          // the Logo pattern: CHECK_PROPS(...) && View() - the right side
          // is spliced in place of the binary expression
          const { ast } = await parseAndVisit('CHECK_PROPS(a) && Logo()', ['Logo'])
          const expr = (
            ast.body[0] as unknown as { expression: { type: string; callee?: { value?: string } } }
          ).expression
          return expr.type === 'CallExpression' && expr.callee?.value === 'Logo'
        }),
      expect: true,
      info: 'visit splices the right side of a CHECK_PROPS && View expression',
    },
    {
      fn: async () =>
        lock(async () => {
          // comma (sequence) and await expressions inside an async block
          const { ast } = await parseAndVisit('const f = async () => { await (a, b) }', [])
          return is.obj(ast)
        }),
      expect: true,
      info: 'visit traverses sequence and await expressions',
    },
    {
      fn: async () =>
        lock(async () => {
          // a callee that matches an app.lib key takes the lib branch
          const app = makeApp({ lib: { mylib: () => 1 } })
          const { ast } = await parseAndVisit('mylib()', [], app)
          return is.obj(ast)
        }),
      expect: true,
      info: 'visit handles a call to a lib function',
    },
    {
      fn: async () =>
        lock(async () => {
          // a non-string url type falls back to the web root (with a warning)
          const { ast } = await parseAndVisit('source({ href: 123 })', [])
          const prop = (ast.body[0] as unknown as SwcStmt).expression.arguments[0].expression
            .properties[0] as { value: { type: string } }
          return prop.value.type === 'NumericLiteral'
        }),
      expect: true,
      info: 'visit warns and falls back for non-string source urls',
    },
    {
      fn: async () =>
        lock(async () => {
          // an empty url string is rewritten to the web root
          const { ast } = await parseAndVisit("source({ href: '' })", [])
          const prop = (ast.body[0] as unknown as SwcStmt).expression.arguments[0].expression
            .properties[0] as { value: { value?: string } }
          return prop.value.value === '/core/'
        }),
      expect: true,
      info: 'visit rewrites empty source urls to the web root',
    },
    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set(['source'])
          // null holes in the arguments and properties of a source call
          const call = {
            type: 'CallExpression',
            callee: { type: 'Identifier', value: 'source' },
            arguments: [null, { expression: { properties: [null] } }],
          }
          visit({
            par: call as unknown as SwcNode,
            parent: call as unknown as SwcNode,
            app: makeApp(),
            config: makeConfig(),
          })
          return (call.arguments as unknown[])[0] === null
        }),
      expect: true,
      info: 'visit skips null arguments and properties in source calls',
    },
    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set()
          // an unknown node type is warned on and passed through
          const node = { type: 'BrandNewNode' }
          const result = visit({ par: node, parent: node, app: makeApp(), config: makeConfig() })
          return result === node
        }),
      expect: true,
      info: 'visit warns on and returns an unknown node type',
    },

    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set()
          // a VariableDeclaration without a declarations key takes the
          // `?? []` fallback
          const node: Record<string, unknown> = { type: 'VariableDeclaration' }
          visit({
            par: node as unknown as SwcNode,
            parent: node as unknown as SwcNode,
            app: makeApp(),
            config: makeConfig(),
          })
          return is.arr(node.declarations) && (node.declarations as unknown[]).length === 0
        }),
      expect: true,
      info: 'visit handles a VariableDeclaration without declarations',
    },
    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set()
          // an arrow without params or body takes the `body ?? {}` fallback
          const node: Record<string, unknown> = { type: 'ArrowFunctionExpression' }
          visit({
            par: node as unknown as SwcNode,
            parent: node as unknown as SwcNode,
            app: makeApp(),
            config: makeConfig(),
          })
          return node.body === undefined
        }),
      expect: true,
      info: 'visit handles an arrow without a body',
    },
    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set()
          // a source call without an arguments key takes both `?? []`
          // fallbacks (the url prop loop and the argument visit)
          const node: Record<string, unknown> = {
            type: 'CallExpression',
            callee: { type: 'Identifier', value: 'source' },
          }
          visit({
            par: node as unknown as SwcNode,
            parent: node as unknown as SwcNode,
            app: makeApp(),
            config: makeConfig(),
          })
          return is.arr(node.arguments) && (node.arguments as unknown[]).length === 0
        }),
      expect: true,
      info: 'visit handles a source call without arguments',
    },
    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set()
          // a url prop value without a type takes the `pv.type ?? ''`
          // fallback and is left untouched
          const value: Record<string, unknown> = {}
          const node: Record<string, unknown> = {
            type: 'CallExpression',
            callee: { type: 'Identifier', value: 'source' },
            arguments: [
              {
                expression: {
                  properties: [{ type: 'KeyValueProperty', key: { value: 'href' }, value }],
                },
              },
            ],
          }
          visit({
            par: node as unknown as SwcNode,
            parent: node as unknown as SwcNode,
            app: makeApp(),
            config: makeConfig(),
          })
          const prop = (node.arguments as { expression: { properties: { value: unknown }[] } }[])[0]
            .expression.properties[0]
          return prop.value === value
        }),
      expect: true,
      info: 'visit handles a source url prop value without a type',
    },
    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set()
          // an ObjectExpression without a properties key takes the
          // `?? []` fallback
          const node: Record<string, unknown> = { type: 'ObjectExpression' }
          visit({
            par: node as unknown as SwcNode,
            parent: node as unknown as SwcNode,
            app: makeApp(),
            config: makeConfig(),
          })
          return is.arr(node.properties) && (node.properties as unknown[]).length === 0
        }),
      expect: true,
      info: 'visit handles an ObjectExpression without properties',
    },
    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set()
          // an ArrayExpression without an elements key takes the
          // `?? []` fallback
          const node: Record<string, unknown> = { type: 'ArrayExpression' }
          visit({
            par: node as unknown as SwcNode,
            parent: node as unknown as SwcNode,
            app: makeApp(),
            config: makeConfig(),
          })
          return is.arr(node.elements) && (node.elements as unknown[]).length === 0
        }),
      expect: true,
      info: 'visit handles an ArrayExpression without elements',
    },
    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set()
          // an ArrayPattern without an elements key takes the
          // `?? []` fallback
          const node: Record<string, unknown> = { type: 'ArrayPattern' }
          visit({
            par: node as unknown as SwcNode,
            parent: node as unknown as SwcNode,
            app: makeApp(),
            config: makeConfig(),
          })
          return is.arr(node.elements) && (node.elements as unknown[]).length === 0
        }),
      expect: true,
      info: 'visit handles an ArrayPattern without elements',
    },
    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set()
          // a TemplateLiteral without a quasis key takes the `?? []`
          // fallback
          const node: Record<string, unknown> = { type: 'TemplateLiteral' }
          visit({
            par: node as unknown as SwcNode,
            parent: node as unknown as SwcNode,
            app: makeApp(),
            config: makeConfig(),
          })
          return is.arr(node.quasis) && (node.quasis as unknown[]).length === 0
        }),
      expect: true,
      info: 'visit handles a TemplateLiteral without quasis',
    },
    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set()
          // a BlockStatement without a stmts key takes the `?? []`
          // fallback
          const node: Record<string, unknown> = { type: 'BlockStatement' }
          visit({
            par: node as unknown as SwcNode,
            parent: node as unknown as SwcNode,
            app: makeApp(),
            config: makeConfig(),
          })
          return is.arr(node.stmts) && (node.stmts as unknown[]).length === 0
        }),
      expect: true,
      info: 'visit handles a BlockStatement without stmts',
    },
    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set()
          // an ObjectPattern without a properties key takes the
          // `?? []` fallback
          const node: Record<string, unknown> = { type: 'ObjectPattern' }
          visit({
            par: node as unknown as SwcNode,
            parent: node as unknown as SwcNode,
            app: makeApp(),
            config: makeConfig(),
          })
          return node.properties === undefined
        }),
      expect: true,
      info: 'visit handles an ObjectPattern without properties',
    },
    {
      fn: () =>
        lock(async () => {
          used.modules = new Set()
          used.moduleNames = new Set()
          // a FunctionBody without a stmts key takes the `?? []`
          // fallback
          const node: Record<string, unknown> = { type: 'FunctionBody' }
          visit({
            par: node as unknown as SwcNode,
            parent: node as unknown as SwcNode,
            app: makeApp(),
            config: makeConfig(),
          })
          return is.arr(node.stmts) && (node.stmts as unknown[]).length === 0
        }),
      expect: true,
      info: 'visit handles a FunctionBody without stmts',
    },
  ],
  resolveDependencies: [
    {
      fn: async () => {
        const app = makeApp()
        const code = `
const actions = {
  go: (state, e) => {
    effects.listenPopState(dispatch, 'actions.pop')
    return state
  },
}
const effects = {
  listenPopState: (dispatch, action) => {
    dispatch(action)
    return () => {}
  },
}
const helpers = { format: () => 'x' }
const subscriptions = [['effects.listenPopState', 'actions.pop']]
lib['my-lib']()
Foo()
Bar.sub()
actions.go()
`
        const ast = await swc.parse(code)
        const usedDeps = resolveDependencies({ parent: ast as unknown as SwcNode, app })
        return (
          usedDeps.modules.includes('Foo') &&
          usedDeps.modules.includes('Bar.sub') &&
          usedDeps.actions.includes('go')
        )
      },
      expect: true,
      info: 'resolveDependencies tracks modules and actions from code',
    },
    {
      fn: async () => {
        const app = makeApp()
        const code = `
const arr = [actions.go, effects.listen]
const obj = { a: 1 }
const [first, ...rest] = arr
const fn = (x) => x
const y = 1 > 0 ? 1 : 0
const z = !y
const w = y + 1
const n = new Error('x')
const p = (obj, arr)
let m = 0
m++
m += 1
if (y) {
  m = 1
} else {
  m = 0
}
for (let i = 0; i < 3; i++) {
  break
}
while (y) {
  continue
}
try {
  obj.x
} catch (e) {
  m = 2
}
const t = \`a \${y} b\`
const s = [...rest]
const r = obj?.a
const c = obj['a']
import { x } from 'm'
export { z }
`
        const ast = await swc.parse(code, {
          syntax: 'ecmascript',
          isModule: true,
        } as unknown as ParseOptions)
        const usedDeps = resolveDependencies({ parent: ast as unknown as SwcNode, app })
        return (
          is.obj(usedDeps) &&
          is.arr(usedDeps.modules) &&
          usedDeps.actions.includes('go') &&
          usedDeps.effects.includes('listen')
        )
      },
      expect: true,
      info: 'resolveDependencies handles a wide range of node types',
    },
    {
      fn: async () => {
        const app = makeApp()
        // function expressions, parameters, for-in and returns
        const code = `
const g = function (q) {
  for (const k in obj) {
    return k
  }
  return q
}
const h = function () {
  return Foo()
}
g(1)
h()
`
        const ast = await swc.parse(code, {
          syntax: 'ecmascript',
          isModule: true,
        } as unknown as ParseOptions)
        const usedDeps = resolveDependencies({ parent: ast as unknown as SwcNode, app })
        return is.obj(usedDeps) && usedDeps.modules.includes('Foo')
      },
      expect: true,
      info: 'resolveDependencies traverses function expressions, parameters, for-in and returns',
    },
    {
      fn: () => {
        const app = makeApp()
        // an unknown node type is warned on and skipped
        const ast = { type: 'Program', body: [{ type: 'BrandNewNode' }] }
        const usedDeps = resolveDependencies({ parent: ast as unknown as SwcNode, app })
        return is.obj(usedDeps) && is.arr(usedDeps.modules)
      },
      expect: true,
      info: 'resolveDependencies warns on and skips an unknown node type',
    },
    {
      fn: async () => {
        const app = makeApp()
        // a member accessed twice is only recorded once
        const code = 'actions.go(); actions.go()'
        const ast = await swc.parse(code)
        const usedDeps = resolveDependencies({ parent: ast as unknown as SwcNode, app })
        return usedDeps.actions.length === 1 && usedDeps.actions[0] === 'go'
      },
      expect: true,
      info: 'resolveDependencies records a repeated member access only once',
    },
    {
      fn: () => {
        const app = makeApp()
        // paramless arrow whose body carries a callee
        const ast = {
          type: 'Program',
          body: [
            {
              type: 'VariableDeclaration',
              declarations: [
                {
                  type: 'VariableDeclarator',
                  id: { type: 'Identifier', value: 'a' },
                  init: {
                    type: 'ArrowFunctionExpression',
                    body: { callee: { type: 'Identifier', value: 'Foo' } },
                  },
                },
              ],
            },
          ],
        }
        const usedDeps = resolveDependencies({ parent: ast as unknown as SwcNode, app })
        return is.arr(usedDeps.modules)
      },
      expect: true,
      info: 'resolveDependencies handles a paramless arrow with a callee body',
    },
    {
      fn: () => {
        const app = makeApp()
        // paramless arrow whose body is a stmts list calling a module
        const ast = {
          type: 'Program',
          body: [
            {
              type: 'VariableDeclaration',
              declarations: [
                {
                  type: 'VariableDeclarator',
                  id: { type: 'Identifier', value: 'a' },
                  init: {
                    type: 'ArrowFunctionExpression',
                    body: {
                      stmts: [
                        {
                          type: 'ExpressionStatement',
                          expression: {
                            type: 'CallExpression',
                            callee: { type: 'Identifier', value: 'Foo' },
                            arguments: [],
                          },
                        },
                      ],
                    },
                  },
                },
              ],
            },
          ],
        }
        const usedDeps = resolveDependencies({ parent: ast as unknown as SwcNode, app })
        return usedDeps.modules.includes('Foo')
      },
      expect: true,
      info: 'resolveDependencies handles a paramless arrow with a stmts body',
    },
    {
      fn: () => {
        const app = makeApp()
        // paramless arrow with an empty body hits the warn branch
        const ast = {
          type: 'Program',
          body: [
            {
              type: 'VariableDeclaration',
              declarations: [
                {
                  type: 'VariableDeclarator',
                  id: { type: 'Identifier', value: 'a' },
                  init: { type: 'ArrowFunctionExpression', body: {} },
                },
              ],
            },
          ],
        }
        const usedDeps = resolveDependencies({ parent: ast as unknown as SwcNode, app })
        return is.obj(usedDeps)
      },
      expect: true,
      info: 'resolveDependencies warns on a paramless arrow with an empty body',
    },
    {
      fn: () => {
        const app = makeApp()
        // null holes in arguments and array elements are skipped
        const ast = {
          type: 'Program',
          body: [
            {
              type: 'ExpressionStatement',
              expression: {
                type: 'CallExpression',
                callee: { type: 'Identifier', value: 'Foo' },
                arguments: [null],
              },
            },
            {
              type: 'VariableDeclaration',
              declarations: [
                {
                  type: 'VariableDeclarator',
                  id: { type: 'Identifier', value: 'a' },
                  init: { type: 'ArrayExpression', elements: [null] },
                },
              ],
            },
            {
              type: 'VariableDeclaration',
              declarations: [
                {
                  type: 'VariableDeclarator',
                  id: { type: 'Identifier', value: 't' },
                  init: { type: 'TemplateLiteral', quasis: [null], expressions: [] },
                },
              ],
            },
          ],
        }
        const usedDeps = resolveDependencies({ parent: ast as unknown as SwcNode, app })
        return usedDeps.modules.includes('Foo')
      },
      expect: true,
      info: 'resolveDependencies skips null argument, element and quasi holes',
    },
    {
      fn: async () => {
        const app = makeApp()
        // parsed directly (not via parseAndVisit) so the shared `used`
        // state of the visit group is left untouched
        const ast = await swc.parse('const { p: q = 1 } = obj', {
          syntax: 'ecmascript',
          isModule: true,
        } as unknown as ParseOptions)
        const usedDeps = resolveDependencies({ parent: ast as unknown as SwcNode, app })
        return is.obj(usedDeps) && is.arr(usedDeps.modules)
      },
      expect: true,
      info: 'resolveDependencies traverses renamed object pattern properties',
    },

    {
      fn: () => {
        const app = makeApp()
        const node: Record<string, unknown> = { type: 'VariableDeclaration' }
        resolveDependencies({ parent: { body: [node] } as unknown as SwcNode, app })
        return is.arr(node.declarations) && (node.declarations as unknown[]).length === 0
      },
      expect: true,
      info: 'resolveDependencies handles a VariableDeclaration without declarations',
    },
    {
      fn: () => {
        const app = makeApp()
        const node: Record<string, unknown> = { type: 'ArrowFunctionExpression' }
        resolveDependencies({ parent: { body: [node] } as unknown as SwcNode, app })
        return node.body === undefined
      },
      expect: true,
      info: 'resolveDependencies handles an arrow without a body',
    },
    {
      fn: () => {
        const app = makeApp()
        const node: Record<string, unknown> = { type: 'CallExpression' }
        resolveDependencies({ parent: { body: [node] } as unknown as SwcNode, app })
        return is.arr(node.arguments) && (node.arguments as unknown[]).length === 0
      },
      expect: true,
      info: 'resolveDependencies handles a CallExpression without arguments',
    },
    {
      fn: () => {
        const app = makeApp()
        const node: Record<string, unknown> = { type: 'ObjectExpression' }
        resolveDependencies({ parent: { body: [node] } as unknown as SwcNode, app })
        return is.arr(node.properties) && (node.properties as unknown[]).length === 0
      },
      expect: true,
      info: 'resolveDependencies handles an ObjectExpression without properties',
    },
    {
      fn: () => {
        const app = makeApp()
        // a MemberExpression without an object takes the
        // `parent.object ?? {}` fallback
        const node: Record<string, unknown> = {
          type: 'MemberExpression',
          property: { value: 'x' },
        }
        const usedDeps = resolveDependencies({
          parent: { body: [node] } as unknown as SwcNode,
          app,
        })
        return is.arr(usedDeps.modules) && usedDeps.modules.length === 0
      },
      expect: true,
      info: 'resolveDependencies handles a MemberExpression without an object',
    },
    {
      fn: () => {
        const app = makeApp()
        // a MemberExpression without a property takes the
        // `parent.property ?? {}` fallback and reports an
        // `undefined` member
        const node: Record<string, unknown> = {
          type: 'MemberExpression',
          object: { value: 'Foo' },
        }
        const usedDeps = resolveDependencies({
          parent: { body: [node] } as unknown as SwcNode,
          app,
        })
        return usedDeps.modules.includes('Foo.undefined')
      },
      expect: true,
      info: 'resolveDependencies handles a MemberExpression without a property',
    },
    {
      fn: () => {
        // a member on a known non-module object (lib) is tracked under
        // that object key
        const app = makeApp()
        const node: Record<string, unknown> = {
          type: 'MemberExpression',
          object: { value: 'lib' },
          property: { value: 'mylib' },
        }
        const usedDeps = resolveDependencies({
          parent: { body: [node] } as unknown as SwcNode,
          app,
        })
        return usedDeps.lib.includes('mylib') && usedDeps.modules.length === 0
      },
      expect: true,
      info: 'resolveDependencies tracks members on known non-module objects',
    },
    {
      fn: () => {
        // an empty module name takes the `type[0]?.` fallback and is not
        // tracked as a module
        const app = { modules: { '': {} }, links: [] } as unknown as AppObject
        const node: Record<string, unknown> = {
          type: 'MemberExpression',
          object: { value: '' },
          property: { value: 'x' },
        }
        const usedDeps = resolveDependencies({
          parent: { body: [node] } as unknown as SwcNode,
          app,
        })
        return is.arr(usedDeps.modules) && usedDeps.modules.length === 0
      },
      expect: true,
      info: 'resolveDependencies skips an empty module name',
    },
    {
      fn: () => {
        // an app without a modules key takes the `app.modules ?? {}`
        // fallback
        const app = { links: [] } as unknown as AppObject
        const node: Record<string, unknown> = {
          type: 'MemberExpression',
          object: { value: 'Foo' },
          property: { value: 'x' },
        }
        const usedDeps = resolveDependencies({
          parent: { body: [node] } as unknown as SwcNode,
          app,
        })
        return is.arr(usedDeps.modules) && usedDeps.modules.length === 0
      },
      expect: true,
      info: 'resolveDependencies handles an app without a modules key',
    },
    {
      fn: () => {
        const app = makeApp()
        const node: Record<string, unknown> = { type: 'ArrayExpression' }
        resolveDependencies({ parent: { body: [node] } as unknown as SwcNode, app })
        return is.arr(node.elements) && (node.elements as unknown[]).length === 0
      },
      expect: true,
      info: 'resolveDependencies handles an ArrayExpression without elements',
    },
    {
      fn: () => {
        const app = makeApp()
        const node: Record<string, unknown> = { type: 'ArrayPattern' }
        resolveDependencies({ parent: { body: [node] } as unknown as SwcNode, app })
        return is.arr(node.elements) && (node.elements as unknown[]).length === 0
      },
      expect: true,
      info: 'resolveDependencies handles an ArrayPattern without elements',
    },
    {
      fn: () => {
        const app = makeApp()
        const node: Record<string, unknown> = { type: 'TemplateLiteral' }
        resolveDependencies({ parent: { body: [node] } as unknown as SwcNode, app })
        return is.arr(node.quasis) && (node.quasis as unknown[]).length === 0
      },
      expect: true,
      info: 'resolveDependencies handles a TemplateLiteral without quasis',
    },
    {
      fn: () => {
        const app = makeApp()
        const node: Record<string, unknown> = { type: 'BlockStatement' }
        resolveDependencies({ parent: { body: [node] } as unknown as SwcNode, app })
        return is.arr(node.stmts) && (node.stmts as unknown[]).length === 0
      },
      expect: true,
      info: 'resolveDependencies handles a BlockStatement without stmts',
    },
    {
      fn: () => {
        const app = makeApp()
        const node: Record<string, unknown> = { type: 'FunctionBody' }
        resolveDependencies({ parent: { body: [node] } as unknown as SwcNode, app })
        return is.arr(node.stmts) && (node.stmts as unknown[]).length === 0
      },
      expect: true,
      info: 'resolveDependencies handles a FunctionBody without stmts',
    },
    {
      fn: () => {
        const app = makeApp()
        const node: Record<string, unknown> = { type: 'ObjectPattern' }
        resolveDependencies({ parent: { body: [node] } as unknown as SwcNode, app })
        return node.properties === undefined
      },
      expect: true,
      info: 'resolveDependencies handles an ObjectPattern without properties',
    },
    {
      fn: () => {
        const app = makeApp()
        // a module without a body takes the `m.body ?? []` fallback
        const usedDeps = resolveDependencies({ parent: {} as unknown as SwcNode, app })
        return is.obj(usedDeps) && is.arr(usedDeps.modules) && usedDeps.modules.length === 0
      },
      expect: true,
      info: 'resolveDependencies handles a module without a body',
    },
  ],
}
