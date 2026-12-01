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
    jsx: true,
    isModule: true,
    target: 'es2017',
  })) as unknown as Module
  normalizeChildren(ast, known)
  const { code: out } = await swc.print(ast)
  return out
}

const inMagic = (body: string) => `const __MAGIC__ = () => { ${body} }\n__MAGIC__()\n`

/** strip whitespace, so printer formatting does not break assertions */
const strip = (code: string) => code.replace(/\s+/g, '')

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
        return out.includes(strip(`GitBadges({}, '@magic/test')`))
      },
      expect: true,
      info: 'string passed to a known module becomes children',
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
  ],
}
