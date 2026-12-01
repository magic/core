import is from '@magic/types'

/** @import { Module, SwcNode } from '@swc/core' */

// object keys that mark an object literal as a vdom node or a module
// reference rather than a props object
const VDOM_KEYS = new Set(['tag', 'props', 'children', 'View'])

/**
 * Is the expression provably a children value rather than a props object?
 *
 * - string/number/template/boolean/null literals
 * - array literals (a list of children)
 * - object literals carrying only vdom keys
 * - calls to known tags/modules or `h` (they return vdom)
 *
 * Anything else might be a props object and is left alone. Bare identifiers
 * are deliberately excluded even when their name is a known tag or module:
 * user code may declare a local variable with a tag name (eg `const p = {
 * class: {} }`) holding a props object, so an identifier can never be
 * proven to be children. Such calls are left for the runtime tag helpers,
 * which already handle a single children argument of any type.
 *
 * @param {unknown} expr
 * @param {Set<string>} known
 * @returns {boolean}
 */
const isChildrenValue = (expr, known) => {
  if (!is.objectNative(expr)) {
    return false
  }

  const type = /** @type {string} */ (expr.type)

  if (
    type === 'StringLiteral' ||
    type === 'NoSubstitutionTemplateLiteral' ||
    type === 'TemplateLiteral' ||
    type === 'NumericLiteral' ||
    type === 'BooleanLiteral' ||
    type === 'NullLiteral' ||
    type === 'ArrayExpression'
  ) {
    return true
  }

  if (type === 'ObjectExpression') {
    const properties = /** @type {unknown[]} */ (expr.properties ?? [])
    return (
      properties.length > 0 &&
      properties.every(prop => {
        if (!is.objectNative(prop) || prop.type !== 'KeyValueProperty') {
          return false
        }
        const key = /** @type {unknown} */ (prop.key)
        return (
          is.objectNative(key) &&
          (key.type === 'Identifier' || key.type === 'String') &&
          VDOM_KEYS.has(String(key.value))
        )
      })
    )
  }

  if (type === 'CallExpression') {
    const callee = /** @type {unknown} */ (expr.callee)
    return (
      is.objectNative(callee) &&
      callee.type === 'Identifier' &&
      (known.has(String(callee.value)) || callee.value === 'h')
    )
  }

  return false
}

/**
 * @param {unknown} expr
 * @returns {unknown}
 */
const asArg = expr => ({ spread: null, expression: expr })

/**
 * @returns {unknown}
 */
const emptyObject = () => ({
  type: 'ObjectExpression',
  span: { start: 0, end: 2, ctxt: 0 },
  properties: [],
})

/**
 * @param {unknown[]} expressions
 * @returns {unknown}
 */
const arrayOf = expressions => ({
  type: 'ArrayExpression',
  span: { start: 0, end: 1, ctxt: 0 },
  elements: expressions.map(asArg),
})

/**
 * Rewrites calls that pass children in place of the props object:
 * `f('text')` -> `f({}, 'text')`, `f(vnode, 'text')` -> `f({}, [vnode, 'text'])`.
 *
 * `h(tag, props, children)` is treated the same way, with the tag as the
 * first argument.
 *
 * @param {unknown} node
 * @param {Set<string>} known
 * @returns {void}
 */
const normalizeCall = (node, known) => {
  if (!is.objectNative(node)) {
    return
  }

  const callee = /** @type {unknown} */ (node.callee)
  if (!is.objectNative(callee) || callee.type !== 'Identifier') {
    return
  }

  const name = String(callee.value)
  if (name !== 'h' && !known.has(name)) {
    return
  }

  const args = /** @type {unknown[]} */ (node.arguments ?? [])
  if (!args.length || args.some(arg => is.objectNative(arg) && arg.spread)) {
    return
  }

  const first = name === 'h' ? 1 : 0
  const second = name === 'h' ? 2 : 1
  const firstArg = /** @type {unknown} */ (args[first])
  const firstExpr = is.objectNative(firstArg)
    ? /** @type {unknown} */ (firstArg.expression)
    : undefined

  if (args.length === first + 1 && isChildrenValue(firstExpr, known)) {
    args[first] = asArg(emptyObject())
    args[first + 1] = firstArg
  } else if (args.length === second + 1 && isChildrenValue(firstExpr, known)) {
    const secondExpr = /** @type {unknown} */ (args[second])
    args[first] = asArg(emptyObject())
    args[second] = asArg(
      arrayOf([firstExpr, is.objectNative(secondExpr) ? secondExpr.expression : secondExpr]),
    )
  }
}

/**
 * Recursively walk an AST node (or list of nodes), normalizing every
 * qualifying call in place.
 *
 * @param {unknown} node
 * @param {Set<string>} known
 * @returns {void}
 */
const walk = (node, known) => {
  if (is.array(node)) {
    node.forEach(child => walk(child, known))
    return
  }

  if (!is.objectNative(node)) {
    return
  }

  if (node.type === 'CallExpression') {
    normalizeCall(node, known)
  }

  for (const key of Object.keys(node)) {
    if (key === 'span') {
      continue
    }
    walk(/** @type {unknown} */ (node[key]), known)
  }
}

/**
 * Normalize `children in the props position` calls inside the `__MAGIC__`
 * body of the client bundle. The walk is limited to that body so user code
 * from PREPEND_JS/APPEND_JS is never touched.
 *
 * @param {Module} ast
 * @param {Set<string>} known names of tags and modules (plus `h`)
 * @returns {void}
 */
export const normalizeChildren = (ast, known) => {
  // `component` is the tag factory: its first argument is a tag name,
  // not a props object
  const names = new Set(known)
  names.delete('component')

  for (const item of ast.body) {
    if (item.type !== 'VariableDeclaration') {
      continue
    }
    for (const decl of item.declarations ?? []) {
      if (decl.id?.type !== 'Identifier' || decl.id.value !== '__MAGIC__') {
        continue
      }
      if (decl.init?.type !== 'ArrowFunctionExpression') {
        continue
      }
      const body = /** @type {unknown} */ (decl.init.body)
      if (
        is.objectNative(body) &&
        (body.type === 'FunctionBody' || body.type === 'BlockStatement')
      ) {
        walk(body, names)
      }
    }
  }
}
