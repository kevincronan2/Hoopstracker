# Vendored dependencies

`anthropic-sdk.mjs` is the official Anthropic TypeScript SDK (`@anthropic-ai/sdk@0.131.0`) bundled
into one browser ES module, so the app still has no build step and no CDN dependency. To rebuild it:

```bash
npm i @anthropic-ai/sdk@0.131.0 esbuild
echo "export { default } from '@anthropic-ai/sdk';" > entry.mjs
npx esbuild entry.mjs --bundle --format=esm --platform=browser --minify --legal-comments=inline --outfile=vendor/anthropic-sdk.mjs
```
