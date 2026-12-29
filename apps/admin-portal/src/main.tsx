import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AdminApp } from "./app/AdminApp";
import { theController } from "./shared/appearance";
import "../../../packages/studio-theme/tokens.css";
import "../../../packages/studio-theme/fonts.css";
import "./styles.css";

theController();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter basename="/admin">
      <AdminApp />
    </BrowserRouter>
  </StrictMode>,
);
