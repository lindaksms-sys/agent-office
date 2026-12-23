import { resolve } from 'node:path'
import { build, type Plugin } from 'vite'

const ID = 'virtual:sender'

/**
 * Builds the sender in src/sender into one self-contained script and hands it to the app as text, for the app to
 * put in the user's Cloudflare account. Nothing in it may need Node.
 */
export function senderScript(): Plugin {
  return {
    name: 'sender-script',
    resolveId: (id) => (id === ID ? `\0${ID}` : null),
    async load(id) {
      if (id !== `\0${ID}`) return null
      const built = await build({
        configFile: false,
        logLevel: 'error',
        resolve: { alias: { '@shared': resolve('src/shared') } },
        build: {
          write: false,
          target: 'es2022',
          minify: false,
          lib: { entry: resolve('src/sender/index.ts'), formats: ['es'], fileName: 'sender' },
          // The sign-in code that needs Node isn't used by the sender, so its imports go too.
          rollupOptions: { external: [/^node:/], treeshake: { moduleSideEffects: false } }
        }
      })
      const output = Array.isArray(built) ? built[0] : built
      if (!('output' in output) || output.output.length !== 1) throw new Error('The sender should be one file.')
      const { code, imports } = output.output[0] as { code: string; imports: string[] }
      if (imports.length > 0) throw new Error(`The sender can't use ${imports.join(', ')}.`)
      return `export default ${JSON.stringify(code)}`
    }
  }
}
