if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
}

if (typeof globalThis.DOMMatrixReadOnly === "undefined") {
  globalThis.DOMMatrixReadOnly = class DOMMatrixReadOnly {
    m22: number;
    m41: number;
    m42: number;

    constructor(init?: string | number[]) {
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
  } as unknown as typeof globalThis.DOMMatrixReadOnly;
}
