import type { Module } from '@swc/core'

import { is } from '@magic/test'

import swc from '@swc/core'
import { normalizeChildren } from '../../../src/lib/swc/normalizeChildren.mjs'

const KNOWN = new Set(['div', 'li', 'span', 'h', 'Link', 'GitBadges', 'component'])

/**
 * @param {string} code
 * @param {Set<string>} [known]
 * @returns {Promise<string>}
 */
const transform = async (code: string, known = KNOWN) => {
  const ast = (await swc.parse(code, {
    syntax: 'typescript',
    tsx: true,
    target: 'es2017',
  })) as unknown as Module
  normalizeChildren(ast, known)
  const { code: out } = await swc.print(ast)
  return out
}

const inMagic = (body: string) => `const __MAGIC__ = () => { ${body} }\n__MAGIC__()\n`

/** strip whitespace, so printer formatting does not break assertions */
const strip = (code: string) => code.replace(/\s+/g, '')

// Build a hand-rolled __MAGIC__ ast around a statement list, for cases
// that swc.parse cannot express (eg malformed argument expressions)
const magicAst = (stmts: unknown[]): Module =>
  ({
    type: 'Program',
    body: [
      {
        type: 'VariableDeclaration',
        declarations: [
          {
            id: { type: 'Identifier', value: '__MAGIC__' },
            init: { type: 'ArrowFunctionExpression', body: { type: 'FunctionBody', stmts } },
          },
        ],
      },
    ],
  }) as unknown as Module

export default {
  normalizeChildren: [
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`div('text')`)))
        return out.includes(strip(`div({}, 'text')`))
      },
      expect: true,
      info: 'string in props position becomes children',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`div(42)`)))
        return out.includes(strip(`div({}, 42)`))
      },
      expect: true,
      info: 'number in props position becomes children',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic('div(`x${y}`)')))
        return out.includes(strip('div({}, `x${y}`)'))
      },
      expect: true,
      info: 'template literal in props position becomes children',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`div(['a', 'b'])`)))
        return out.includes(strip(`div({}, ['a', 'b'])`))
      },
      expect: true,
      info: 'array in props position becomes children',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`div('a', 'b')`)))
        return out.includes(strip(`div({}, ['a', 'b'])`))
      },
      expect: true,
      info: 'children in both positions are wrapped in an array',
    },
    {
      fn: async () => {
        const out = strip(
          await transform(inMagic(`li(Link({ to: '/' }, 'Changelog'), ' - detail')`)),
        )
        return out.includes(strip(`li({}, [Link({ to: '/' }, 'Changelog'), ' - detail'])`))
      },
      expect: true,
      info: 'known module call in props position becomes children',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`GitBadges('@magic/test')`)))
        return out.includes(strip(`GitBadges('@magic/test')`))
      },
      expect: true,
      info: 'string passed to a module stays props, modules are never normalized',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`li(GitBadges('@magic/test'), ' - detail')`)))
        return out.includes(strip(`li({}, [GitBadges('@magic/test'), ' - detail'])`))
      },
      expect: true,
      info: 'module call as a tag child is kept, only the tag call is normalized',
    },
    {
      fn: async () => {
        const out = strip(
          await transform(inMagic(`h('li', Link({ to: '/' }, 'Changelog'), ' - detail')`)),
        )
        return out.includes(strip(`h('li', {}, [Link({ to: '/' }, 'Changelog'), ' - detail'])`))
      },
      expect: true,
      info: 'h normalizes children in the props position',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`h('div', 'text')`)))
        return out.includes(strip(`h('div', {}, 'text')`))
      },
      expect: true,
      info: 'h with a single children argument inserts empty props',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`div({ tag: 'a', props: {}, children: [] })`)))
        return out.includes(strip(`div({}, { tag: 'a', props: {}, children: [] })`))
      },
      expect: true,
      info: 'object literal with only vdom keys becomes children',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`div({ id: 'x' })`)))
        return (
          out.includes(strip(`div({ id: 'x' })`)) && !out.includes(strip(`div({}, { id: 'x' })`))
        )
      },
      expect: true,
      info: 'props object is kept',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`div({})`)))
        return out.includes(strip(`div({})`))
      },
      expect: true,
      info: 'empty props object is kept',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`div(propsVar)`)))
        return out.includes(strip(`div(propsVar)`))
      },
      expect: true,
      info: 'unknown identifier is not converted (might be props)',
    },
    {
      fn: async () => {
        const out = strip(
          await transform(
            inMagic(`const p = { class: {} }
li(p, [Link({ to: '/' }, 'x'), ul([])])`),
          ),
        )
        return (
          out.includes(strip(`li(p, [Link({ to: '/' }, 'x'), ul([])])`)) &&
          !out.includes(strip('li({}'))
        )
      },
      expect: true,
      info: 'local variable with a tag name is not converted (might be props)',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`div(state.props)`)))
        return out.includes(strip(`div(state.props)`))
      },
      expect: true,
      info: 'member expression is not converted (might be props)',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`div(getProps())`)))
        return out.includes(strip(`div(getProps())`))
      },
      expect: true,
      info: 'call to an unknown function is not converted (might be props)',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`div(...arr)`)))
        return out.includes(strip(`div(...arr)`))
      },
      expect: true,
      info: 'spread argument is not converted',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`component('name')`)))
        return out.includes(strip(`component('name')`))
      },
      expect: true,
      info: 'component factory is not converted (first arg is a tag name)',
    },
    {
      fn: async () => {
        const out = strip(await transform(`div('outside')`))
        return out.includes(strip(`div('outside')`))
      },
      expect: true,
      info: 'calls outside __MAGIC__ are not touched',
    },
    {
      fn: async () => {
        const out = strip(
          await transform(`const other = () => { div('outside') }\n` + inMagic(`div('inside')`)),
        )
        return (
          !out.includes(strip(`div({}, 'outside')`)) && out.includes(strip(`div({}, 'inside')`))
        )
      },
      expect: true,
      info: 'only the __MAGIC__ body is normalized',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`Link({ to: '/' }, 'Changelog')`)))
        return is.str(out) && out.includes(strip(`Link({ to: '/' }, 'Changelog')`))
      },
      expect: true,
      info: 'module call with a props object is left alone',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`div({ tag: 'a', ...spread })`)))
        return out.includes(strip(`div({ tag: 'a', ...spread })`))
      },
      expect: true,
      info: 'object literal with a spread property is kept (not provably vdom)',
    },
    {
      fn: async () => {
        const out = strip(await transform(`const __MAGIC__ = function () { div('outside') }\n`))
        return out.includes(strip(`div('outside')`))
      },
      expect: true,
      info: 'non-arrow __MAGIC__ declarations are skipped',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`div({ 'tag': 'a' })`)))
        return out.includes(strip(`div({}, { 'tag': 'a' })`))
      },
      expect: true,
      info: 'quoted vdom keys (swc StringLiteral) are recognized',
    },
    {
      fn: async () => {
        const out = strip(await transform(inMagic(`x.div('text')`)))
        return out.includes(strip(`x.div('text')`))
      },
      expect: true,
      info: 'member expression callee is not converted',
    },
    {
      fn: () => {
        // callee that is not an object node at all
        const call = { type: 'CallExpression', callee: 'str', arguments: [] }
        normalizeChildren(magicAst([call]), new Set(['div']))
        return call.callee === 'str'
      },
      expect: true,
      info: 'non-object callee is skipped without throwing',
    },
    {
      fn: () => {
        // babel-style string key (swc uses StringLiteral, babel uses String)
        const call = {
          type: 'CallExpression',
          callee: { type: 'Identifier', value: 'div' },
          arguments: [
            {
              spread: null,
              expression: {
                type: 'ObjectExpression',
                properties: [
                  {
                    type: 'KeyValueProperty',
                    key: { type: 'String', value: 'tag' },
                    value: { type: 'StringLiteral', value: 'a' },
                  },
                ],
              },
            },
          ],
        }
        normalizeChildren(magicAst([call]), new Set(['div']))
        return (
          call.arguments[0].expression.type === 'ObjectExpression' &&
          call.arguments.length === 2 &&
          call.arguments[1].expression.type === 'ObjectExpression'
        )
      },
      expect: true,
      info: 'babel-style String keys are recognized as vdom keys',
    },
    {
      fn: () => {
        // object literal without a properties key: the `?? []` fallback
        const expr = { type: 'ObjectExpression' }
        const call = {
          type: 'CallExpression',
          callee: { type: 'Identifier', value: 'div' },
          arguments: [{ spread: null, expression: expr }],
        }
        normalizeChildren(magicAst([call]), new Set(['div']))
        return call.arguments[0].expression === expr && call.arguments.length === 1
      },
      expect: true,
      info: 'object literal without properties is kept',
    },
    {
      fn: () => {
        // call without an arguments key: the `?? []` fallback
        const call: Record<string, unknown> = {
          type: 'CallExpression',
          callee: { type: 'Identifier', value: 'div' },
        }
        normalizeChildren(magicAst([call]), new Set(['div']))
        return call.arguments === undefined
      },
      expect: true,
      info: 'call without arguments is left alone',
    },
    {
      fn: () => {
        // first argument is a raw string (not an Argument node)
        const call = {
          type: 'CallExpression',
          callee: { type: 'Identifier', value: 'div' },
          arguments: ['raw'],
        }
        normalizeChildren(magicAst([call]), new Set(['div']))
        return call.arguments[0] === 'raw' && call.arguments.length === 1
      },
      expect: true,
      info: 'raw first argument expression is kept',
    },
    {
      fn: () => {
        // second argument is a raw string, not an Argument node
        const call: Record<string, unknown> = {
          type: 'CallExpression',
          callee: { type: 'Identifier', value: 'div' },
          arguments: [{ spread: null, expression: { type: 'StringLiteral', value: 'a' } }, 'raw'],
        }
        normalizeChildren(magicAst([call]), new Set(['div']))
        const rewritten = (call.arguments as unknown[])[1] as {
          spread: null
          expression: { type: string; elements: { expression?: unknown }[] }
        }
        return (
          rewritten.spread === null &&
          rewritten.expression.type === 'ArrayExpression' &&
          rewritten.expression.elements.length === 2 &&
          rewritten.expression.elements[1].expression === 'raw'
        )
      },
      expect: true,
      info: 'raw second argument is wrapped in the children array as-is',
    },
    {
      fn: () => {
        // VariableDeclaration without declarations: the `?? []` fallback
        normalizeChildren(
          { type: 'Program', body: [{ type: 'VariableDeclaration' }] } as unknown as Module,
          new Set(['div']),
        )
        return true
      },
      expect: true,
      info: 'declaration without declarations is skipped without throwing',
    },
    {
      fn: () => {
        // __MAGIC__ whose body is a BlockStatement (not a FunctionBody)
        const call = {
          type: 'CallExpression',
          callee: { type: 'Identifier', value: 'div' },
          arguments: [{ spread: null, expression: { type: 'StringLiteral', value: 'x' } }],
        }
        const ast = {
          type: 'Program',
          body: [
            {
              type: 'VariableDeclaration',
              declarations: [
                {
                  id: { type: 'Identifier', value: '__MAGIC__' },
                  init: {
                    type: 'ArrowFunctionExpression',
                    body: { type: 'BlockStatement', body: [call] },
                  },
                },
              ],
            },
          ],
        }
        normalizeChildren(ast as unknown as Module, new Set(['div']))
        return call.arguments.length === 2
      },
      expect: true,
      info: 'BlockStatement bodies are walked too',
    },
  ],
}
