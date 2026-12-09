// Waits for the loader in the page: it unpacks the bundled engines before anything else runs.
// Imported first, so the PDF engine finds its WebAssembly when it starts.

await (globalThis as any).__incognitoReady;
export {};
