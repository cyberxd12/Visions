import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { App } from "../../frontend/src/App";

test("exibe o nome do aplicativo", () => {
  render(<App />);

  expect(screen.getByRole("heading", { name: "Leitor QrCode" })).toBeInTheDocument();
});
