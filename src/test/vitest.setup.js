if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

if (typeof globalThis.DOMMatrixReadOnly === "undefined") {
  globalThis.DOMMatrixReadOnly = class DOMMatrixReadOnly {
    constructor(init) {
      this.m22 = 1;
      this.m41 = 0;
      this.m42 = 0;
      if (typeof init === "string") {
        const match = /matrix\(([^)]+)\)/.exec(init);
        if (match) {
          const values = match[1].split(",").map(Number);
          if (values.length === 6 && values.every(Number.isFinite)) {
            this.m22 = values[3];
            this.m41 = values[4];
            this.m42 = values[5];
          }
        }
      }
    }
  };
}
