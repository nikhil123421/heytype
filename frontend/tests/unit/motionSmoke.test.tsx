import { render, screen } from "@testing-library/react";
import { motion } from "motion/react";
import { describe, expect, it } from "vitest";

describe("motion smoke test (React 19)", () => {
  it("renders a motion.div with animate props", () => {
    render(
      <motion.div data-testid="m" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
        hello
      </motion.div>,
    );
    expect(screen.getByTestId("m").textContent).toBe("hello");
  });
});
