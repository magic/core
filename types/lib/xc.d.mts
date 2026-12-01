/**
 * Promisified `child_process.exec`: resolves with `{ stdout, stderr }`
 * on success, rejects on non-zero exit.
 *
 * @type {(command: string, options?: unknown) => Promise<{ stdout: string, stderr: string }>}
 */
export const xc: (
  command: string,
  options?: unknown,
) => Promise<{
  stdout: string
  stderr: string
}>
