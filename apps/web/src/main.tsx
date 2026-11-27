import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@parhelion/ui/tokens.css";
import "@parhelion/ui/base.css";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { boot } from "./lib/core";
import App from "./shell/App";

void boot(location.pathname.startsWith("/kiosk"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
