import is from '@magic/types'

/** @import { RegisteredModule } from '../../../types.mjs' */

/**
 * Register a module on globalThis under its own name.
 * A function module is registered as is; an object module is registered
 * through its `View` (or a same-named function property).
 * Submodules with a View are attached as properties of the registered module.
 *
 * @param {[string, unknown]} entry
 */
export const registerModule = ([name, mod]) => {
  const globals = /** @type {Record<string, RegisteredModule>} */ (
    /** @type {unknown} */ (globalThis)
  )

  if (is.fn(mod)) {
    globals[name] = /** @type {RegisteredModule} */ (mod)
  } else if (is.objectNative(mod) && is.fn(mod.View)) {
    globals[name] = mod.View
  } else if (is.objectNative(mod) && is.fn(mod[name])) {
    globals[name] = mod[name]
  } else {
    return
  }

  if (!is.objectNative(mod)) {
    return
  }

  const views = Object.entries(mod).filter(
    ([k]) => k !== name && k !== 'View' && is.case.upper(k[0]),
  )

  const registered = /** @type {Record<string, unknown>} */ (globals[name])

  views.forEach(([k, v]) => {
    if (is.fn(v)) {
      registered[k] = v
    } else if (is.objectNative(v) && is.fn(v.View)) {
      registered[k] = v
    }
  })
}
