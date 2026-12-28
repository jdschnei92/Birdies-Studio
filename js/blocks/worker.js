// Runs the modeller away from the screen, so turning the model stays smooth while it works.
import createModule from '../../vendor/occt/occt-wasm.js';
import { init, api } from './engine.js';

async function unpack(b64) {
  const bin = atob(b64), u = new Uint8Array(bin.length);
  for (let i = 0; i < u.length; i++) u[i] = bin.charCodeAt(i);
  return new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
export async function start() { await init(createModule, await unpack((await import('../../vendor/occt/wasm.js')).default)); return api; }

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  const ready = start().then(() => postMessage({ ready: true }), (e) => postMessage({ failed: String(e?.message || e) }));
  onmessage = async ({ data: { id, fn, args } }) => {
    await ready;
    try { postMessage({ id, out: api[fn](...args) }); } catch (e) { postMessage({ id, err: String(e?.message || e) }); }
  };
}
