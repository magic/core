/** @type {{ modules: Set<string>, moduleNames?: Set<string> }} */
export const used: {
  modules: Set<string>
  moduleNames?: Set<string>
}
/**
 * Visit an SWC AST node (or list of nodes) in place:
 * rewrites links in `source`/`img` calls and KeyValueProperties,
 * tracks used modules, and removes CHECK_PROPS calls.
 *
 * @overload
 * @param {{ app: AppObject, config: Config, parent: SwcNode | undefined, par?: SwcNode | (SwcNode | undefined)[] }} params
 * @returns {SwcNode | undefined}
 * @overload
 * @param {{ app: AppObject, config: Config, parent: (SwcNode | undefined)[] | undefined, par?: SwcNode | (SwcNode | undefined)[] }} params
 * @returns {(SwcNode | undefined)[]}
 * @param {{ app: AppObject, config: Config, parent: SwcNode | (SwcNode | undefined)[] | undefined, par?: SwcNode | (SwcNode | undefined)[] }} params
 * @returns {SwcNode | (SwcNode | undefined)[] | undefined}
 */
export function visit(params: {
  app: AppObject
  config: Config
  parent: SwcNode | undefined
  par?: SwcNode | (SwcNode | undefined)[]
}): SwcNode | undefined
/**
 * Visit an SWC AST node (or list of nodes) in place:
 * rewrites links in `source`/`img` calls and KeyValueProperties,
 * tracks used modules, and removes CHECK_PROPS calls.
 *
 * @overload
 * @param {{ app: AppObject, config: Config, parent: SwcNode | undefined, par?: SwcNode | (SwcNode | undefined)[] }} params
 * @returns {SwcNode | undefined}
 * @overload
 * @param {{ app: AppObject, config: Config, parent: (SwcNode | undefined)[] | undefined, par?: SwcNode | (SwcNode | undefined)[] }} params
 * @returns {(SwcNode | undefined)[]}
 * @param {{ app: AppObject, config: Config, parent: SwcNode | (SwcNode | undefined)[] | undefined, par?: SwcNode | (SwcNode | undefined)[] }} params
 * @returns {SwcNode | (SwcNode | undefined)[] | undefined}
 */
export function visit(params: {
  app: AppObject
  config: Config
  parent: (SwcNode | undefined)[] | undefined
  par?: SwcNode | (SwcNode | undefined)[]
}): (SwcNode | undefined)[]
import type { AppObject } from '../../types.mjs'
import type { Config } from '../../types.mjs'
import type { SwcNode } from '../../types.mjs'
