/** Tells every open screen what changed. */
export function createBus() {
  const listeners = new Set();
  return {
    emit(type, data) {
      for (const listener of listeners) listener({ type, data });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Runs tasks with the same key one after another, and different keys side by side. */
export function createLanes(onError) {
  const lanes = new Map();
  return {
    add(key, task) {
      const run = (lanes.get(key) ?? Promise.resolve()).then(task).catch(onError);
      lanes.set(key, run);
      run.finally(() => {
        if (lanes.get(key) === run) lanes.delete(key);
      });
      return run;
    },
    async idle() {
      while (lanes.size) await Promise.all(lanes.values());
    },
  };
}
