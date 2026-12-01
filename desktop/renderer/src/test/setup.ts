import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Prevent jsdom console noise when pdfjs preview canvas checks for 2D context.
Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
  value: () => null,
});

afterEach(() => {
  cleanup();
});
