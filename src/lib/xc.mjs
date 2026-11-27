import child_process from 'child_process'
import util from 'util'

/**
 * Promisified `child_process.exec`: resolves with `{ stdout, stderr }`
 * on success, rejects on non-zero exit.
 *
 * @type {(command: string, options?: unknown) => Promise<{ stdout: string, stderr: string }>}
 */
export const xc = util.promisify(child_process.exec)
