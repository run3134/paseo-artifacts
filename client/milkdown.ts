// Milkdown ships ESM only, so it must be reached through `import`, not `require`. `web.ts` requires
// this module lazily on the web; native never evaluates it.
export * as core from "@milkdown/kit/core";
export { commonmark } from "@milkdown/kit/preset/commonmark";
export { gfm, remarkGFMPlugin } from "@milkdown/kit/preset/gfm";
export { history } from "@milkdown/kit/plugin/history";
export { listener, listenerCtx } from "@milkdown/kit/plugin/listener";
export { clipboard } from "@milkdown/kit/plugin/clipboard";
export { replaceAll } from "@milkdown/kit/utils";
