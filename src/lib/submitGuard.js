/** One in-flight submit per checkout page; always releases on success or failure. */
export function createSubmitGuard() {
  let busy = false;
  return {
    get busy() { return busy; },
    async run(task) {
      if (busy) return false;
      busy = true;
      try {
        await task();
        return true;
      } finally {
        busy = false;
      }
    },
  };
}
