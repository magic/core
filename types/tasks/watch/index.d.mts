export function registerWatchCleanup(cleanup: () => void): void
export function cleanupWatch(): void
export function watch(files: string[]): Promise<void[]>
export default watch
