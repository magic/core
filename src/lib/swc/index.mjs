import is from '@magic/types'

import swc from '@swc/core'
/** @import { AppObject, Config, SwcNode } from '../../types.mjs' */
/** @import { Module, ParseOptions } from '@swc/core' */
/**
 * A loose SWC BlockStatement-like node, for the dead-code removal helpers.
 *
 * @typedef {{ type: string, stmts: { type: string, declarations: { id?: { type: string, value: string }, [key: string]: unknown }[], [key: string]: unknown }[] }} SwcBlock
 */
import { normalizeChildren } from './normalizeChildren.mjs'
import { visit, used } from './visit.mjs'

// Core magic variables that are not modules - cached in a Set for O(1) lookup
const CORE_VARS = new Set([
  'h',
  'app',
  'C',
  'initialState',
  'helpers',
  'actions',
  'effects',
  'pages',
  'lib',
  'subscriptions',
  'req',
  'res',
  'err',
  'val',
])

/**
 * Count identifier occurrences in a function body.
 *
 * A variable declaration contributes exactly one occurrence of its own
 * name (the declarator id), so a count of two or more means the variable
 * is referenced somewhere in the body and must be kept. Property keys
 * and parameter names also count, which only makes this conservative:
 * it can keep an extra declaration, never drop an in-use one.
 *
 * @param {unknown} block
 * @returns {Map<string, number>}
 */
const collectIdentifierNames = block => {
  /** @type {Map<string, number>} */
  const counts = new Map()

  /**
   * @param {unknown} node
   */
  const traverse = node => {
    /* c8 ignore start */
    if (!is.objectNative(node)) {
      return
    }
    /* c8 ignore stop */

    if (node.type === 'Identifier' && is.string(node.value)) {
      counts.set(node.value, (counts.get(node.value) ?? 0) + 1)
    }

    for (const key of Object.keys(node)) {
      if (key === 'span' || key === 'ctxt') {
        continue
      }
      const child = node[key]
      if (is.array(child)) {
        child.forEach(traverse)
      } else if (is.objectNative(child)) {
        traverse(child)
      }
    }
  }

  traverse(block)
  return counts
}

/**
 * Remove unused module declarations from a function body
 * Handles multi-declarator statements (const a = A, b = B)
 * In-use local variables are kept (a reference count of two or more)
 */
/**
 * @param {unknown} block
 * @param {Set<string>} usedModules
 * @param {Map<string, number>} identifierCounts
 * @returns {void}
 */
const removeUnusedFromBlock = (block, usedModules, identifierCounts) => {
  // SWC 1.16 parses function/arrow block bodies into FunctionBody nodes;
  // older versions emitted BlockStatement
  // the only caller guards the node type and stmts, so this early return
  // is unreachable
  /* c8 ignore start */
  if (
    !is.objectNative(block) ||
    (block.type !== 'BlockStatement' && block.type !== 'FunctionBody') ||
    !block.stmts
  ) {
    return
  }
  /* c8 ignore stop */

  const blockNode = /** @type {SwcBlock} */ (block)
  blockNode.stmts = blockNode.stmts.filter(stmt => {
    // Only process variable declarations
    if (stmt.type !== 'VariableDeclaration') {
      return true
    }

    // Handle each declarator individually
    stmt.declarations = stmt.declarations.filter(decl => {
      if (decl.id?.type !== 'Identifier') {
        return true // Keep non-Identifier patterns (destructuring, etc.)
      }

      const varName = decl.id.value

      // Skip core magic variables
      if (CORE_VARS.has(varName)) {
        return true
      }

      // Keep variables referenced anywhere in the body: a declaration
      // contributes exactly one occurrence (its own id), so two or more
      // means the variable is in use. The name is always present in the
      // counts (at least its own id), so the `?? 0` is unreachable.
      /* c8 ignore start */
      if ((identifierCounts.get(varName) ?? 0) > 1) {
        return true
      }
      /* c8 ignore stop */

      // Keep called modules, drop everything else that is unused
      return usedModules.has(varName)
    })

    // Remove statement entirely if all declarators were removed
    return stmt.declarations.length > 0
  })
}

/**
 * Find the __MAGIC__ arrow function and remove unused modules from its body
 */
/**
 * @param {Module} ast
 * @param {Set<string>} usedModules
 * @returns {void}
 */
const filterMagicFunction = (ast, usedModules) => {
  for (const item of ast.body) {
    if (item.type === 'VariableDeclaration') {
      for (const decl of item.declarations) {
        if (
          decl.id?.type === 'Identifier' &&
          decl.id.value === '__MAGIC__' &&
          decl.init?.type === 'ArrowFunctionExpression'
        ) {
          const arrowFn = decl.init
          // The body of a block arrow is a FunctionBody (SWC 1.16+)
          // or BlockStatement (older SWC); concise arrows have no block.
          // Cast loosely since SWC's ArrowFunctionExpression type still
          // only declares BlockStatement for body.
          const arrowBody = /** @type {{ type?: string } | undefined} */ (arrowFn.body)
          if (arrowBody?.type === 'BlockStatement' || arrowBody?.type === 'FunctionBody') {
            // First collect which variables are actually referenced
            const identifierCounts = collectIdentifierNames(arrowBody)
            removeUnusedFromBlock(arrowBody, usedModules, identifierCounts)
          }
        }
      }
    }
  }
}

/**
 * Transform the client code using SWC:
 * 1. Parse the code to AST
 * 2. Visit and transform the AST (tracks used modules)
 * 3. Remove unused module declarations from __MAGIC__ function
 * 4. Generate code from AST
 * 5. Minify the output
 */
/**
 * @param {string | undefined} code
 * @param {AppObject} app
 * @param {Config} config
 * @returns {Promise<string>}
 */
export const transformClient = async (code, app, config) => {
  const fileName = `${config.CLIENT_LIB_NAME}.js`

  // Reset used modules tracking
  used.modules = new Set()
  // Cache modules in a Set for O(1) lookups
  // Guard against app.modules being undefined/null in some build contexts
  used.moduleNames = new Set(is.objectNative(app.modules) ? Object.keys(app.modules) : [])

  // Ensure code is a string for SWC parsing
  // If code is not a string (e.g., undefined), return a minimal valid magic client
  if (!is.string(code)) {
    return 'const __MAGIC__ = () => {};\n__MAGIC__();\n'
  }

  const ast = await swc.parse(
    code,
    /** @type {ParseOptions} */ (
      /** @type {unknown} */ ({
        syntax: 'typescript',
        jsx: true,
        isModule: true,
        target: 'es2017',
      })
    ),
  )
  // Transform the AST - this tracks used modules and removes CHECK_PROPS calls
  // par is unused by visit, but part of its expected shape
  ast.body = /** @type {typeof ast.body} */ (
    ast.body.map(item =>
      visit({
        par: /** @type {SwcNode} */ (item),
        parent: /** @type {SwcNode} */ (item),
        app,
        config,
      }),
    )
  )

  // Normalize calls that pass children in place of the props object:
  // `div('text')` -> `div({}, 'text')`, `h('li', vnode, 'text')` ->
  // `h('li', {}, [vnode, 'text'])`
  const knownChildren = new Set([
    ...Object.keys(is.objectNative(app.modules) ? app.modules : {}),
    'h',
  ])
  normalizeChildren(ast, knownChildren)
  // Filter unused modules from app.modules
  if (is.objectNative(app.modules)) {
    app.modules = Object.fromEntries(
      Object.entries(app.modules).filter(([name]) => used.modules.has(name)),
    )
  }

  // Remove unused module declarations from __MAGIC__ function body
  filterMagicFunction(ast, used.modules)

  // Generate code from AST
  const { code: generated } = await swc.print(ast, {
    filename: fileName,
    isModule: true,
  })

  // Minify the output
  const { code: minified } = await swc.minify(generated, {
    compress: {
      dead_code: true,
      drop_debugger: true,
      drop_console: config.IS_PROD,
      passes: 2,
      unused: true,
    },
    mangle: config.IS_PROD,
    format: {
      comments: false,
    },
  })

  return minified
}
