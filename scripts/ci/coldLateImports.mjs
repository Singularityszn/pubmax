/**
 * A Vitest reporter that starts each test file with its late parts uncompiled.
 *
 * Vitest keeps every compiled module in memory for the whole run, and
 * `vitest related` compiles all of them before the first test. A part that
 * loads through `import()` then arrives at once, and a test that forgot to
 * wait for it passes here and fails in the merge queue.
 */
export default class ColdLateImports {
  /**
   * A drop is for files that start later. `vi.importActual` asks for its part again each time, and after a drop
   * the answer tells a file in the middle of its run to throw its copy away. It then holds two, each with its own state.
   * @param {import("vitest/node").Vitest} vitest
   */
  onInit(vitest) {
    for (const { _transformService: parts } of vitest.projects) {
      const fetch = parts.fetch.bind(parts);
      parts.fetch = async (...request) => {
        const part = await fetch(...request);
        return "invalidate" in part ? { ...part, invalidate: false } : part;
      };
    }
  }

  /** @param {import("vitest/node").TestModule} testModule */
  onTestModuleQueued(testModule) {
    for (const { moduleGraph } of Object.values(testModule.project.vite.environments)) {
      const compiled = [...moduleGraph.idToModuleMap.values()].flatMap((node) => node.transformResult ?? []);
      // Spread on purpose: a Vite version that stops listing them must fail the run, not switch this off.
      const late = compiled.flatMap(({ dynamicDeps }) => [...dynamicDeps]);
      for (const url of new Set(late)) {
        const part = moduleGraph.urlToModuleMap.get(url);
        if (part?.transformResult) moduleGraph.invalidateModule(part);
      }
    }
  }
}
